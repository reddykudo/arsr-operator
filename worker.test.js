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
