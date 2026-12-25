const base = '/api/v1/operator'
const member = /^\/contributors\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(\/status|\/password-reset)?$/i

export function enabled(env) {
  return env.MANAGEMENT_ENABLED === 'true' && !!env.OPERATOR_ORIGIN &&
    /^[A-Za-z0-9_-]{43,128}$/.test(env.MANAGER_TO_CONTRIBUTOR_KEY || '')
}

const queue = '/payment-accounts'
const decision = /^\/contributors\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\/payment-accounts\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function bankEnabled(env) {
  return enabled(env) && env.BANK_REVIEW_ENABLED === 'true' &&
    /^[A-Za-z0-9_-]{43,128}$/.test(env.OPERATOR_TO_CONTRIBUTOR_KEY || '') &&
    env.OPERATOR_TO_CONTRIBUTOR_KEY !== env.MANAGER_TO_CONTRIBUTOR_KEY
}

export async function csrf(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('operator:' + token))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
}

function headers(requestId) {
  return {'X-Request-ID':requestId, 'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer'}
}

export function failure(status, code, message, requestId = crypto.randomUUID()) {
  return Response.json({success:false, code, message, data:null, errors:[{field:null,code,message}],
    requestId, timestamp:new Date().toISOString()}, {status, headers:headers(requestId)})
}

const item = /^\/items\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function pricingEnabled(env) {
  const key = env.OPERATOR_TO_ORDER_KEY
  return enabled(env) && env.PRICING_ENABLED === 'true' && /^[A-Za-z0-9_-]{43,128}$/.test(key || '') &&
    key !== env.MANAGER_TO_CONTRIBUTOR_KEY && key !== env.OPERATOR_TO_CONTRIBUTOR_KEY
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function paymentReport(path) {
  return path.startsWith('/payment-investigations/') && uuid.test(path.slice('/payment-investigations/'.length))
}

export function investigationsEnabled(env) {
  const keys = [env.INVESTIGATION_TO_ORDER_KEY,env.INVESTIGATION_TO_PAYMENT_KEY]
  const existing = [env.MANAGER_TO_CONTRIBUTOR_KEY,env.OPERATOR_TO_CONTRIBUTOR_KEY,env.OPERATOR_TO_ORDER_KEY]
  return enabled(env) && env.INVESTIGATIONS_ENABLED === 'true' && keys[0] !== keys[1] &&
    keys.every(key => /^[A-Za-z0-9_-]{43,128}$/.test(key || '') && !existing.includes(key))
}

function validSearch(params) {
  return [...params].every(([key,value]) => {
    if (params.getAll(key).length !== 1) return false
    if (key === 'page') return /^[1-9][0-9]{0,4}$/.test(value)
    if (key === 'status') return /^(ALL|CREATED|PAYMENT_PENDING|SUCCESSFUL|EXPIRED)$/.test(value)
    return (key === 'orderId' || key === 'contributorId') && uuid.test(value)
  })
}

function methods(path) {
  if (path === '/transactions' || paymentReport(path)) return ['GET']
  if (path === '/pricing') return ['GET']
  if (path === '/items' || path === '/commissions') return ['POST']
  if (item.test(path)) return ['PATCH']
  if (path === queue) return ['GET']
  if (decision.test(path)) return ['PATCH']
  if (path === '/categories') return ['GET']
  if (path === '/contributors') return ['GET','POST']
  const match = member.exec(path)
  if (!match || path !== path.toLowerCase()) return []
  if (match[1] === '/password-reset') return ['POST']
  return match[1] ? ['PATCH'] : ['GET','PATCH']
}

function validEnvelope(body, requestId, ok) {
  return body?.requestId === requestId && body.success === ok && typeof body.code === 'string' &&
    typeof body.message === 'string' && typeof body.timestamp === 'string' &&
    Array.isArray(body.errors) && (ok ? body.errors.length === 0 && body.data != null :
      body.errors.length > 0 && body.data === null)
}

export async function management(request, env, token) {
  const url = new URL(request.url)
  const path = url.pathname.slice(base.length).replace(/[A-F0-9-]{36}/gi, id => id.toLowerCase())
  const allowed = methods(path)
  if (!allowed.length) return failure(404,'NOT_FOUND','Not Found')
  if (!allowed.includes(request.method)) {
    const response = failure(405,'METHOD_NOT_ALLOWED','Method not allowed.')
    response.headers.set('Allow', allowed.join(', '))
    return response
  }
  const investigation = path === '/transactions' || paymentReport(path)
  if (investigation && !investigationsEnabled(env)) return failure(403,'FORBIDDEN','Forbidden')
  const bank = path === queue || decision.test(path)
  const pricing = ['/pricing','/items','/commissions'].includes(path) || item.test(path)
  if (pricing && !pricingEnabled(env)) return failure(403,'FORBIDDEN','Forbidden')
  if (bank ? !bankEnabled(env) : !enabled(env)) return failure(403,'FORBIDDEN','Forbidden')
  const write = request.method !== 'GET'
  if (!write && request.body) return failure(400,'INVALID_REQUEST','Bad Request')
  if (path === '/transactions' && !validSearch(url.searchParams)) return failure(400,'INVALID_REQUEST','Bad Request')
  if (path !== '/transactions' && url.search && (write || (path !== '/contributors' && path !== queue) || [...url.searchParams].some(([key,value]) =>
      url.searchParams.getAll(key).length !== 1 ||
      !(path === queue && key === 'filter' && /^(ALL|PENDING|ACTIVE|INACTIVE|BLOCKED|REJECTED)$/.test(value) ||
        key === 'username' && /^[a-z0-9]{0,20}$/.test(value) || key === 'page' && /^\d{1,5}$/.test(value))))) {
    return failure(400,'INVALID_REQUEST','Bad Request')
  }
  if (write && (request.headers.get('Origin') !== url.origin ||
      request.headers.get('X-CSRF-TOKEN') !== await csrf(token))) {
    return failure(403,'FORBIDDEN','Forbidden')
  }
  if (write && !/^application\/json(;|$)/i.test(request.headers.get('Content-Type') || '')) {
    return failure(415,'UNSUPPORTED_MEDIA_TYPE','Unsupported Media Type')
  }
  const requestId = crypto.randomUUID()
  const upstreamHeaders = {'X-Request-ID':requestId, 'X-Manager-Key':bank ? env.OPERATOR_TO_CONTRIBUTOR_KEY : env.MANAGER_TO_CONTRIBUTOR_KEY,
    Accept:'application/json'}
  if (investigation) upstreamHeaders['X-Manager-Key'] = paymentReport(path) ?
    env.INVESTIGATION_TO_PAYMENT_KEY : env.INVESTIGATION_TO_ORDER_KEY
  if (pricing) upstreamHeaders['X-Manager-Key'] = env.OPERATOR_TO_ORDER_KEY
  if (write) upstreamHeaders['Content-Type'] = 'application/json'
  let status
  try {
    const origin = 'https://contributor.arsr.shop/api/v1/operator'
    const response = await env.OPERATOR_ORIGIN.fetch(new Request(origin + path + url.search, {
      method:request.method, body:request.body, headers:upstreamHeaders, redirect:'manual', duplex:'half'
    }))
    status = response.status
    if (!response.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
      if (status === 413) return failure(413,'PAYLOAD_TOO_LARGE','Payload Too Large',requestId)
      if (status === 429) {
        // The NGINX ingress budget replenishes at two requests per second.
        const limited = failure(429,'RATE_LIMITED','Too many requests.',requestId)
        const body = await limited.json()
        body.metadata = {retryAfterSeconds:1}
        return Response.json(body,{status,headers:{...headers(requestId),'Retry-After':'1'}})
      }
      throw new Error()
    }
    const body = await response.json()
    if (!validEnvelope(body,requestId,response.ok)) throw new Error()
    const output = headers(requestId)
    if (response.headers.has('Allow')) output.Allow = response.headers.get('Allow')
    if (response.headers.has('Retry-After')) output['Retry-After'] = response.headers.get('Retry-After')
    console.info({event:'operator_request',requestId,status,method:request.method})
    return Response.json(body,{status,headers:output})
  } catch {
    console.warn({event:'operator_upstream_failure',requestId,status})
    return failure(502,'INVALID_UPSTREAM_RESPONSE','Could not confirm the result. Refresh before retrying.',requestId)
  }
}
