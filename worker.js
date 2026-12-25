import {bankPage, bankScript} from './bank.js'
import {pricingPage, pricingScript} from './pricing.js'
import {transactionsPage, transactionsScript} from './transactions.js'
import {investigationsEnabled, pricingEnabled, bankEnabled, csrf, enabled, failure, management} from './management.js'
import {directory, clientScript} from './directory.js'
import { createRemoteJWKSet, jwtVerify } from 'jose'

const keys = new Map()
function accessKeys(issuer) {
  if (!keys.has(issuer)) {
    keys.set(issuer, createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)))
  }
  return keys.get(issuer)
}

function respond(status, body) {
  return new Response(body, {status, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }})
}

export async function handle(request, env, resolveKeys = accessKeys, load = fetch) {
  const url = new URL(request.url)
  const api = url.pathname === '/api' || url.pathname.startsWith('/api/')
  const deny = () => api ? failure(403,'FORBIDDEN','Forbidden') : respond(403,'Access denied')
  if (url.origin !== 'https://goat.arsr.shop') return api ? failure(404,'NOT_FOUND','Not Found') : respond(404,'Not found')
  if (!api && !['/','/contributors','/directory.js','/bank-accounts','/bank.js','/pricing','/pricing.js','/transactions','/transactions.js'].includes(url.pathname)) return respond(404,'Not found')
  if (!api && request.method !== 'GET') return respond(405,'Method unavailable')
  const token = request.headers.get('Cf-Access-Jwt-Assertion')
  const {ACCESS_TEAM, ACCESS_AUD, OPERATOR_EMAIL} = env
  if (!token || !ACCESS_AUD || !OPERATOR_EMAIL || !/^[a-z0-9-]{1,63}$/.test(ACCESS_TEAM || '')) {
    return deny()
  }
  const issuer = 'https://' + ACCESS_TEAM + '.cloudflareaccess.com'
  try {
    const {payload} = await jwtVerify(token, resolveKeys(issuer), {
      issuer, audience: ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'email']
    })
    if (payload.email !== OPERATOR_EMAIL) return deny()
  } catch {
    return deny()
  }
  if (api) {
    if (!url.pathname.startsWith('/api/v1/operator/')) return failure(404,'NOT_FOUND','Not Found')
    return management(request, env, token)
  }
  if (url.pathname === '/transactions' && investigationsEnabled(env)) return respond(200, transactionsPage())
  if (url.pathname === '/transactions.js' && investigationsEnabled(env)) {
    return new Response(transactionsScript, {headers:{'Content-Type':'text/javascript; charset=utf-8',
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }
  if (url.pathname === '/pricing' && pricingEnabled(env)) return respond(200, pricingPage(await csrf(token)))
  if (url.pathname === '/pricing.js' && pricingEnabled(env)) {
    return new Response(pricingScript, {headers:{'Content-Type':'text/javascript; charset=utf-8',
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }
  if (url.pathname === '/bank-accounts' && bankEnabled(env)) return respond(200, bankPage(await csrf(token)))
  if (url.pathname === '/bank.js' && bankEnabled(env)) {
    return new Response(bankScript, {headers:{'Content-Type':'text/javascript; charset=utf-8',
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }
  if (url.pathname === '/directory.js' && enabled(env)) {
    return new Response(clientScript, {headers:{'Content-Type':'text/javascript; charset=utf-8',
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }
  if (url.pathname === '/contributors' && enabled(env)) return respond(200, directory(await csrf(token), bankEnabled(env), pricingEnabled(env)))
  if (url.pathname !== '/') return deny()
  const fields = [...url.searchParams.keys()]
  const username = url.searchParams.get('username')
  if (fields.length && (fields.length !== 1 || !username || !/^[a-z0-9]{7,20}$/.test(username))) {
    return respond(400, 'Enter a public username of 7–20 lowercase letters or digits.')
  }
  const [items, profile] = await Promise.all([
    readPublic('/api/v1/appreciation-items', load),
    username && readPublic('/api/v1/public/contributors/' + username, load)
  ])
  return respond(200, dashboard(username, profile, items, enabled(env), investigationsEnabled(env)))
}

export default {fetch: (request, env) => handle(request, env)}

const origin = 'https://contributor.arsr.shop'
async function readPublic(path, load) {
  const operation = path === '/api/v1/appreciation-items' ? 'catalogue' : 'profile'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  const started = Date.now()
  let status = null
  let outcome = 'fetch_failed'
  try {
    const response = await load(origin + path, {
      headers: {Accept:'application/json'}, redirect:'manual', signal:controller.signal
    })
    status = response.status
    outcome = 'invalid_response'
    if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
      outcome = 'non_json'
      return {}
    }
    const body = await response.json()
    if (status === 404 && body?.code === 'NOT_FOUND') {
      outcome = 'not_found'
      return {missing:true}
    }
    if (!response.ok || body?.success !== true) {
      outcome = 'upstream_error'
      return {}
    }
    const data = body.data
    if (operation === 'catalogue' ? !Array.isArray(data?.items) || data.currency !== 'INR'
        : typeof data?.fullName !== 'string' || data.username !== path.split('/').pop()) return {}
    outcome = 'success'
    return {data}
  } catch {
    if (controller.signal.aborted) outcome = 'timeout'
    return {}
  } finally {
    clearTimeout(timer)
    const event = {event:'operator_public_read', operation, status, outcome, durationMs:Date.now()-started}
    if (outcome === 'success' || outcome === 'not_found') console.info(event)
    else console.warn(event)
  }
}

function escapeText(value) {
  return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}

function contributor(username, result) {
  if (!username) return '<p>Check whether a contributor’s public page is available.</p>'
  if (result.missing) return '<p>No public page available for this username.</p>'
  const profile = result.data
  if (profile?.username !== username || typeof profile.fullName !== 'string') {
    return '<p>Could not check the public profile. Try again later.</p>'
  }
  return `<h3>${escapeText(profile.fullName)}</h3>
    <p>${escapeText(profile.category?.name ?? '')}</p>
    <a href="${origin}/${username}" target="_blank" rel="noopener noreferrer">Open public page ↗</a>
    <p>Page visibility alone does not confirm payment eligibility.</p>`
}

function catalogue(result) {
  const {currency, items} = result.data ?? {}
  if (currency !== 'INR' || !Array.isArray(items) || items.some(item =>
      typeof item?.name !== 'string' || !Number.isSafeInteger(item.priceInPaise) || item.priceInPaise <= 0)) {
    return '<p>Catalogue unavailable. Refresh to retry.</p>'
  }
  if (!items.length) return '<p>No active items.</p>'
  const money = new Intl.NumberFormat('en-IN', {style:'currency',currency})
  return items.map(item => `<div><span>${escapeText(item.name)}</span>
    <strong>${money.format(item.priceInPaise / 100)}</strong></div>`).join('')
}

function dashboard(username, profile, items, manage, investigations) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><title>ARSR · Operator</title>
  <style>
  *{box-sizing:border-box}body{margin:auto;padding:4vw;max-width:1050px;background:#f5f7f4;color:#142c23;font:16px/1.55 system-ui}
  header,div,form{display:flex;gap:12px;justify-content:space-between;align-items:center;flex-wrap:wrap}
  header{letter-spacing:.08em;padding-bottom:18px;border-bottom:1px solid #cddad2}
  small{color:#126a4b;font-weight:650}h1{font-size:clamp(2rem,5vw,3rem);letter-spacing:-.045em}
  h2{font-size:1.2rem;margin-top:0}main{display:grid;grid-template-columns:3fr 2fr;gap:20px}
  section{background:white;border:1px solid #dae2db;border-radius:14px;padding:clamp(16px,3vw,32px);overflow-wrap:anywhere}
  div,details{padding:14px 0;border-top:1px solid #dae2db}summary{cursor:pointer;font-weight:600}
  section:last-child{grid-column:1/-1}input,button{font:inherit;padding:10px;border-radius:7px;border:1px solid #789486}
  input{min-width:0;flex:1 1 180px}label{width:100%}button{background:#126a4b;color:white;cursor:pointer;padding-inline:20px}
  p{color:#465e54}a{color:#126a4b}@media(max-width:760px){main{grid-template-columns:100%}}
  </style></head><body><header><strong>ARSR / Operator</strong>${investigations ? '<a href="/transactions">Transactions</a>' : ''}${manage ? '<a href="/contributors">Manage contributors</a>' : '<small>Sandbox · Read only</small>'}</header>
  <h1>Operations overview</h1><main>
  <section><h2>Contributor lookup</h2>
  <form action="/" method="get"><label for="username">Public username</label>
  <input id="username" name="username" value="${username ?? ''}" required pattern="[a-z0-9]{7,20}" maxlength="20" autocapitalize="none" autocomplete="off">
  <button>Check page</button></form>${contributor(username,profile)}</section>
  <section><h2>Appreciation items</h2>${catalogue(items)}</section>
  <section><h2>Manual review guide</h2>
  <details><summary>Contributor onboarding</summary><p>Review the applicant, assigned username and category privately. Confirm approval before activation and share initial credentials through a secure channel.</p></details>
  <details><summary>Bank account review</summary><p>Confirm ownership through the private review process. Record a reason for each decision. Keep the existing account active while a replacement is pending unless it must be blocked.</p></details>
  <details><summary>Payment incidents</summary><p>Check the order reference against the provider record, ledger and event delivery history privately. Escalate inconsistent results before requesting another payment.</p></details>
  </section></main></body></html>`
}
