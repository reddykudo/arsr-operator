import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPair, SignJWT} from 'jose'
import {handle} from './worker.js'

const env = {ACCESS_TEAM:'example', ACCESS_AUD:'admin', OPERATOR_EMAIL:'owner@example.org'}
const {publicKey, privateKey} = await generateKeyPair('RS256')
async function page(overrides = {}, config = env, method = "GET", path = "", load = async () => Response.json({})) {
  const token = await new SignJWT({email:env.OPERATOR_EMAIL, iss:'https://example.cloudflareaccess.com',
    aud:'admin', exp:Math.floor(Date.now()/1000)+60, ...overrides})
    .setProtectedHeader({alg:'RS256'}).sign(privateKey)
  return handle(new Request('https://goat.arsr.shop/' + path, {method, headers:{'Cf-Access-Jwt-Assertion':token}}),
    config, () => publicKey, load)
}
test('owner sees read-only dashboard', async () => {
  const response = await page()
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Cache-Control'), /no-store/)
  assert.match(await response.text(), /Operations overview/)
})
test('deny invalid claims', async () => {
  for (const claims of [{exp:1},{email:'other@example.org'},{aud:'other'},{iss:'other'}])
    assert.equal((await page(claims)).status,403)
})
test('deny missing configuration, missing assertion and writes', async () => {
  assert.equal((await page({},{})).status,403)
  assert.equal((await handle(new Request('https://goat.arsr.shop/'),env)).status,403)
  assert.equal((await page({},env,'POST')).status,405)
})
test('reject alternate hosts, invalid assertions and unknown paths', async () => {
  for (const url of ['https://example.org/', 'https://goat.arsr.shop/internal']) {
    assert.equal((await handle(new Request(url),env)).status,404)
  }
  const request = new Request('https://goat.arsr.shop/', {headers:{'Cf-Access-Jwt-Assertion':'bad'}})
  assert.equal((await handle(request,env,()=>publicKey)).status,403)
})
test('only one valid username is accepted', async () => {
  for (const path of ['?username=<script>', '?username=abc', '?username=abcdefg&username=abcdefg', '?url=x']) {
    assert.equal((await page({},env,'GET',path)).status,400)
  }
})
test('only reads public fields and never forwards operator credentials', async () => {
  const requests = []
  const response = await page({},env,'GET','?username=example1',async (url,options) => {
    requests.push([url,options.headers])
    const data = url.endsWith('example1') ? {username:'example1',fullName:'<script>',private:'hidden-value'} :
      {currency:'INR',items:[{name:'Tea',priceInPaise:10000}]}
    return Response.json({success:true,data})
  })
  assert.deepEqual(requests,['appreciation-items','public/contributors/example1'].map(path =>
    ['https://contributor.arsr.shop/api/v1/'+path,{Accept:'application/json'}]))
  const html = await response.text()
  assert.match(html,/&lt;script&gt;/)
  assert.match(html,/₹100\.00/)
  assert.doesNotMatch(html,/hidden-value|<script>/)
})
test('show failures without raw error messages', async () => {
  const response = await page({},env,'GET','?username=example1',async () => {throw Error('private-error')})
  const html = await response.text()
  assert.match(html,/Catalogue unavailable/)
  assert.match(html,/Could not check/)
  assert.doesNotMatch(html,/private-error/)
})
test('reports upstream failures without logging usernames, tokens, bodies or exception text', async t => {
  const events = []
  t.mock.method(console,'warn',event => events.push(event))
  await page({},env,'GET','?username=example1',async url => {
    if (url.endsWith('example1')) throw Error('private error')
    return new Response('private body',{status:502})
  })
  assert.equal(events.length,2)
  assert.ok(events.some(e => e.operation === 'profile' && e.outcome === 'fetch_failed'))
  assert.ok(events.some(e => e.operation === 'catalogue' && e.status === 502 && e.outcome === 'non_json'))
  for (const event of events) assert.deepEqual(Object.keys(event).sort(),['durationMs','event','operation','outcome','status'])
  assert.doesNotMatch(JSON.stringify(events),/private|example1|owner@example/)
})
test('redirects are not followed and malformed JSON is diagnosed', async t => {
  const events = []
  t.mock.method(console,'warn',event => events.push(event))
  await page({},env,'GET','?username=example1',async (url, options) => {
    if (options.redirect !== 'manual') throw Error()
    if (url.endsWith('example1')) return Response.redirect('https://example.org')
    return new Response('{',{headers:{'Content-Type':'application/json'}})
  })
  assert.ok(events.some(e => e.status === 302 && e.outcome === 'non_json'))
  assert.ok(events.some(e => e.status === 200 && e.outcome === 'invalid_response'))
})

import {csrf} from './management.js'
const origin = 'https://goat.arsr.shop'
const managementEnv = {...env, MANAGEMENT_ENABLED:'true', MANAGER_TO_CONTRIBUTOR_KEY:'m'.repeat(43)}
async function operator(method, path, upstream, changes = {}, config = managementEnv) {
  const token = await new SignJWT({email:env.OPERATOR_EMAIL,iss:'https://example.cloudflareaccess.com',
    aud:'admin',exp:Math.floor(Date.now()/1000)+60}).setProtectedHeader({alg:'RS256'}).sign(privateKey)
  const headers = {'Cf-Access-Jwt-Assertion':token,Origin:origin,'X-CSRF-TOKEN':await csrf(token),
    'Content-Type':'application/json',Cookie:'private','X-Internal-API-Key':'forged',...changes}
  const request = new Request(origin + path,{method,headers,body:method === 'GET' ? null : '{}'})
  return handle(request,{...config, OPERATOR_ORIGIN:{fetch:upstream}},() => publicKey)
}

async function envelope(response,status) {
  assert.equal(response.status,status)
  const body = await response.json()
  assert.deepEqual(Object.keys(body).sort(),['code','data','errors','message','requestId','success','timestamp'])
  assert.equal(body.requestId,response.headers.get('X-Request-ID'))
  assert.match(response.headers.get('Cache-Control'),/no-store/)
  assert.equal(body.success,status < 300)
  if (!body.success) {
    assert.equal(body.data,null)
    assert.deepEqual(body.errors,[{field:null,code:body.code,message:body.message}])
  }
  return body
}

test('operator denials use the API envelope before reaching the private binding', async () => {
  const upstream = () => assert.fail('no upstream expected')
  const path = '/api/v1/operator/contributors'
  for (const headers of [{'X-CSRF-TOKEN':''},{Origin:'https://example.com'},{'Cf-Access-Jwt-Assertion':'invalid'}]) {
    await envelope(await operator('POST',path,upstream,headers),403)
  }
  await envelope(await operator('POST',path,upstream,{'Content-Type':'text/plain'}),415)
  await envelope(await operator('GET',path+'?key=invalid',upstream),400)
  await envelope(await operator('GET','/api/v1/operator/payments',upstream),404)
  await envelope(await operator('DELETE',path,upstream),405)
  await envelope(await handle(new Request(origin+path),env),403)
})

test('operator preserves correlated backend success and conflict with no browser credentials',async () => {
  for (const status of [201,409]) {
    const response = await operator('POST','/api/v1/operator/contributors',async request => {
      assert.equal(request.url,'https://contributor.arsr.shop/api/v1/operator/contributors')
      assert.equal(request.headers.get('X-Manager-Key'),managementEnv.MANAGER_TO_CONTRIBUTOR_KEY)
      for (const header of ['Cookie','Cf-Access-Jwt-Assertion','X-Internal-API-Key','X-CSRF-TOKEN']) {
        assert.equal(request.headers.has(header),false)
      }
      assert.equal(await request.text(),'{}')
      const success = status === 201
      const code = success ? 'CONTRIBUTOR_CREATED' : 'CONFLICT'
      const message = success ? 'Contributor created.' : 'Conflict'
      return Response.json({success,code,message,data:success ? {contributorId:'example'} : null,
        errors:success ? [] : [{field:null,code,message}],requestId:request.headers.get('X-Request-ID'),
        timestamp:new Date().toISOString()},{status})
    })
    await envelope(response,status)
  }
})

test('operator suppresses malformed and uncorrelated upstream data', async () => {
  const response = await operator('GET','/api/v1/operator/categories',async () => Response.json({private:'secret'}))
  const body = await envelope(response,502)
  assert.doesNotMatch(JSON.stringify(body),/secret/)
})

test('method and ingress rate-limit errors carry standard retry and method headers', async () => {
  const path = '/api/v1/operator/categories'
  const upstream = () => new Response('limited',{status:429})
  const method = await operator('POST',path,upstream)
  assert.equal(method.headers.get('Allow'),'GET')
  await envelope(method,405)
  const limited = await operator('GET',path,upstream)
  const body = await limited.json()
  assert.equal(body.code,'RATE_LIMITED')
  assert.equal(body.metadata.retryAfterSeconds,Number(limited.headers.get('Retry-After')))
  assert.equal(body.data,null)
})

test('bank review requires separate configuration, CSRF and exact routes', async () => {
  const queue = '/api/v1/operator/payment-accounts'
  const decision = '/api/v1/operator/contributors/'+crypto.randomUUID()+'/payment-accounts/'+crypto.randomUUID()
  const config = {...managementEnv,BANK_REVIEW_ENABLED:'true',OPERATOR_TO_CONTRIBUTOR_KEY:'b'.repeat(43)}
  let calls = 0
  async function backend(request) {
    calls++
    assert.equal(request.headers.get('X-Manager-Key'),config.OPERATOR_TO_CONTRIBUTOR_KEY)
    assert.equal(request.headers.get('Cookie'),null)
    assert.equal(request.headers.get('X-Internal-API-Key'),null)
    return Response.json({requestId:request.headers.get('X-Request-ID'),timestamp:new Date().toISOString(),
      code:'OK',message:'OK',success:true,errors:[],data:{}})
  }
  await envelope(await operator('GET',queue,backend),403)
  await envelope(await operator('GET',queue,backend,{},{...config,OPERATOR_TO_CONTRIBUTOR_KEY:'m'.repeat(43)}),403)
  await envelope(await operator('PATCH',decision,backend,{'X-CSRF-TOKEN':''},config),403)
  await envelope(await operator('GET',queue+'?filter=invalid',backend,{},config),400)
  await envelope(await operator('POST',decision,backend,{},config),405)
  assert.equal(calls,0)
  await envelope(await operator('GET',queue+'?filter=PENDING&page=1&username=',backend,{},config),200)
  await envelope(await operator('PATCH',decision,backend,{},config),200)
  assert.equal(calls,2)
})

test('pricing needs its own key, allowlisted routes and CSRF',async () => {
  const config = {...managementEnv,PRICING_ENABLED:'true',OPERATOR_TO_ORDER_KEY:'o'.repeat(43)}
  let calls = 0
  async function upstream(request) {
    calls++
    assert.equal(request.headers.get('X-Manager-Key'),config.OPERATOR_TO_ORDER_KEY)
    assert.equal(request.headers.get('Cookie'),null)
    return Response.json({requestId:request.headers.get('X-Request-ID'),timestamp:new Date().toISOString(),
      code:'OK',message:'OK',success:true,errors:[],data:{}})
  }
  const base = '/api/v1/operator/'
  await envelope(await operator('GET',base+'pricing',upstream),403)
  await envelope(await operator('POST',base+'commissions',upstream,{'X-CSRF-TOKEN':''},config),403)
  await envelope(await operator('DELETE',base+'items/'+crypto.randomUUID(),upstream,{},config),405)
  await envelope(await operator('POST',base+'items?active=true',upstream,{},config),400)
  assert.equal(calls,0)
  for (const [method,path] of [['GET','pricing'],['POST','items'],['PATCH','items/'+crypto.randomUUID()],['POST','commissions']]) {
    await envelope(await operator(method,base+path,upstream,{},config),200)
  }
  assert.equal(calls,4)
})

test('investigation routes are scoped, opt-in and read-only',async () => {
  const config = {...managementEnv,INVESTIGATIONS_ENABLED:'true',
    INVESTIGATION_TO_ORDER_KEY:'o'.repeat(43),INVESTIGATION_TO_PAYMENT_KEY:'p'.repeat(43)}
  const list = '/api/v1/operator/transactions'
  const payment = '/api/v1/operator/payment-investigations/'+crypto.randomUUID()
  let calls = 0
  async function upstream(request) {
    calls++
    assert.equal(request.method,'GET')
    assert.equal(request.headers.get('X-Manager-Key'),request.url.includes('payment-investigations') ?
      config.INVESTIGATION_TO_PAYMENT_KEY : config.INVESTIGATION_TO_ORDER_KEY)
    assert.equal(request.headers.get('Cookie'),null)
    assert.equal(request.headers.get('X-Internal-API-Key'),null)
    return Response.json({requestId:request.headers.get('X-Request-ID'),timestamp:new Date().toISOString(),
      code:'OK',message:'OK',success:true,errors:[],data:{}})
  }
  await envelope(await operator('GET',list,upstream),403)
  await envelope(await operator('GET',list,upstream,{},{...config,INVESTIGATION_TO_ORDER_KEY:config.INVESTIGATION_TO_PAYMENT_KEY}),403)
  for (const path of [list+'?page=0',list+'?orderId=invalid',list+'?page=1&page=1',list+'?email=x',payment+'?raw=true']) {
    await envelope(await operator('GET',path,upstream,{},config),400)
  }
  for (const path of [list,payment]) await envelope(await operator('POST',path,upstream,{},config),405)
  assert.equal(calls,0)
  await envelope(await operator('GET',list+'?page=1&status=SUCCESSFUL',upstream,{},config),200)
  await envelope(await operator('GET',payment,upstream,{},config),200)
  assert.equal(calls,2)
})
