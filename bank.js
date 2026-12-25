import {styles} from './directory.js'

export function bankPage(token) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><meta name="csrf" content="${token}">
  <title>Bank reviews · ARSR Operator</title>${styles}
  <style>article{border-top:1px solid #dae2db;padding:16px 0}article p{margin:4px 0}
  article button{margin:10px 6px 0 0}dialog{overflow-wrap:anywhere}#notice{overflow-wrap:anywhere}</style>
  <script src="/bank.js" defer></script></head><body>
  <header><strong>ARSR / Operator</strong><a href="/contributors">Contributors</a></header>
  <h1>Bank reviews</h1>
  <p>Confirm ownership privately before verification. Only a verified active account can receive appreciation for an active contributor.</p>
  <section aria-label="Review queue"><form id="search">
  <label>Exact username (optional)<input id="username" maxlength="20" pattern="[a-z0-9]{7,20}" autocapitalize="none"></label>
  <label>Show<select id="filter"><option>PENDING</option><option>ACTIVE</option><option>INACTIVE</option>
  <option>BLOCKED</option><option>REJECTED</option><option value="ALL">All accounts and history</option></select></label>
  <button>Search</button></form>
  <p role="status" id="notice"></p><div id="rows"></div>
  <nav><button id="prev" disabled>Previous</button><span id="page"></span><button id="next" disabled>Next</button></nav></section>
  <dialog aria-labelledby="action"><form id="decision"><h2 id="action"></h2><p id="target"></p>
  <strong id="warning"></strong>
  <label>Reason (required, up to 300 bytes)<textarea id="reason" rows="3" required maxlength="300"></textarea></label>
  <p>Leave out bank and personal details.</p>
  <nav><button class="secondary" id="cancel" type="button">Cancel</button><button>Confirm</button></nav>
  </form></dialog></body></html>`
}

export const bankScript = String.raw`
const byId = id => document.getElementById(id)
const base = '/api/v1/operator'
const dialog = document.querySelector('dialog')
const reason = byId('reason')
let page = 1
let selection
let busy = false
let query

function notice(message, error = false) {
  byId('notice').textContent = message
  byId('notice').className = error ? 'error' : ''
}

async function api(path, options) {
  const response = await fetch(base + path, {cache:'no-store', redirect:'error', ...options})
  const result = await response.json()
  if (!response.ok || !result.success) {
    const message = response.status === 409 ? 'Account changed or transition unavailable. Refresh before deciding.' :
      'Could not confirm the result. Refresh before retrying.'
    throw new Error(message + ' Reference ' + result.requestId)
  }
  return result.data
}

function text(parent, tag, value) {
  const element = document.createElement(tag)
  element.textContent = value
  parent.append(element)
  return element
}

function render(row) {
  const account = row.account
  const article = document.createElement('article')
  const title = '@' + row.username + ' · •••• ' + account.accountNumberLastFour + ' · ' + account.ifscCode
  text(article,'h2',title)
  text(article,'p','Contributor ' + row.contributorStatus + ' · ' +
    (row.paymentEligible ? 'Eligible for payments' : 'Ineligible · ' + row.reason))
  text(article,'strong',account.verificationStatus + ' · ' + account.status)
  text(article,'p','Account reference ' + account.paymentAccountId)
  for (const [field,label] of Object.entries({createdAt:'Submitted',verifiedAt:'Verified',activatedAt:'Activated',
    deactivatedAt:'Deactivated',updatedAt:'Updated'})) {
    if (account[field]) text(article,'p',label + ' · ' + new Date(account[field]).toLocaleString())
  }
  function action(label, verificationStatus, status) {
    const button = text(article,'button',label)
    button.onclick = () => {
      selection = {path:'/contributors/' + row.contributorId + '/payment-accounts/' + account.paymentAccountId,
        body:{verificationStatus,status,revision:row.revision}}
      byId('action').textContent = label
      byId('target').textContent = title + ' · ' + account.paymentAccountId
      byId('warning').textContent = status === 'ACTIVE' && row.activeLastFour ?
        'Activating this account will deactivate the current account ending in ' + row.activeLastFour + '.' :
        account.status === 'ACTIVE' ? 'This will stop new appreciations.' :
        verificationStatus === 'REJECTED' ? 'Rejection is final.' : ''
      reason.setCustomValidity('')
      dialog.showModal()
    }
  }
  const verification = account.verificationStatus
  if (account.status === 'BLOCKED') action('Unblock to inactive',verification,'INACTIVE')
  else if (verification !== 'REJECTED') {
    if (verification === 'PENDING') {
      action('Verify only','VERIFIED','INACTIVE')
      action('Verify and activate','VERIFIED','ACTIVE')
      action('Reject','REJECTED','INACTIVE')
    } else if (account.status === 'ACTIVE') action('Deactivate',verification,'INACTIVE')
    else action('Activate',verification,'ACTIVE')
    action('Block',verification,'BLOCKED')
  }
  const history = text(article,'button','Account history')
  history.className = 'secondary'
  history.onclick = () => {
    byId('username').value = row.username
    byId('filter').value = 'ALL'
    byId('search').requestSubmit()
  }
  byId('rows').append(article)
}

async function load(number, saved = false) {
  if (busy) return
  busy = true
  byId('rows').replaceChildren()
  byId('page').textContent = ''
  byId('prev').disabled = byId('next').disabled = true
  notice('Loading accounts…')
  try {
    const data = await api('/payment-accounts?' + new URLSearchParams({...query,page:number}))
    page = number
    data.accounts.forEach(render)
    byId('page').textContent = 'Page ' + page
    byId('prev').disabled = page === 1
    byId('next').disabled = !data.hasNext
    notice((saved ? 'Decision saved. ' : '') + (data.accounts.length ? 'Showing ' + data.accounts.length + ' accounts.' : 'No matching accounts on this page.'))
  } catch {
    notice((saved ? 'Decision saved. ' : '') + 'Cannot load accounts. Search again to refresh.',true)
  } finally { busy = false }
}

byId('search').onsubmit = event => {
  event.preventDefault()
  if (busy) return
  query = {username:byId('username').value, filter:byId('filter').value}
  load(1)
}
byId('prev').onclick = () => load(page - 1)
byId('next').onclick = () => load(page + 1)
byId('cancel').onclick = () => dialog.close()
dialog.onclose = () => { reason.value = ''; selection = null }
reason.oninput = () => reason.setCustomValidity('')
byId('decision').onsubmit = async event => {
  event.preventDefault()
  if (busy || !selection) return
  const value = reason.value.trim()
  if (!value || new TextEncoder().encode(value).length > 300) {
    reason.setCustomValidity('Enter a reason of up to 300 bytes.')
    reason.reportValidity()
    return
  }
  busy = true
  const {path,body} = selection
  dialog.close()
  byId('rows').replaceChildren()
  byId('prev').disabled = byId('next').disabled = true
  notice('Saving decision…')
  try {
    await api(path,{method:'PATCH',headers:{'Content-Type':'application/json',
      'X-CSRF-TOKEN':document.querySelector('meta[name=csrf]').content},body:JSON.stringify({...body,reason:value})})
  } catch (error) {
    notice(error.message.includes(' Reference ') ? error.message : 'Result unknown. Search again before retrying.',true)
    return
  } finally { busy = false }
  await load(page,true)
}
byId('search').requestSubmit()
`
