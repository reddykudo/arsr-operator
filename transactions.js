import {styles} from './directory.js'

export function transactionsPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>Transactions · ARSR Operator</title>${styles}
  <style>
    main{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}
    article{padding:14px 0;border-top:1px solid #dae2db}article p{margin:4px 0}
    #detail p{margin:6px 0}.warning{padding:12px;background:#fff2d8;color:#66370b}
    @media(max-width:760px){main{grid-template-columns:100%}}
  </style><script defer src="/transactions.js"></script></head><body>
  <header><strong>ARSR / Operator</strong><a href="/">Operations overview</a></header>
  <h1>Transactions</h1><p>Read only · Sandbox · All times in India Standard Time</p>
  <main><section><h2>Find an order</h2>
  <form id="filters" autocomplete="off">
  <label>Order reference<input name="orderId" placeholder="Receipt UUID" maxlength="36"></label>
  <label>Contributor ID<input name="contributorId" placeholder="Optional UUID" maxlength="36"></label>
  <label>Order status<select name="status"><option value="ALL">All statuses</option>
  <option>CREATED</option><option>PAYMENT_PENDING</option><option>SUCCESSFUL</option><option>EXPIRED</option></select></label>
  <button>Search</button> <button type="button" class="secondary" id="clear">Reset</button></form>
  <p id="notice" role="status"></p><div id="orders"></div>
  <nav><button id="prev" disabled>Previous</button><button id="next" disabled>Next</button></nav>
  </section><section id="detail" tabindex="-1" aria-label="Order investigation">
  <h2>Order details</h2>Select an order to inspect payment activity.</section></main></body></html>`
}

export const transactionsScript = String.raw`
const field = id => document.getElementById(id)
const detail = field('detail')
const notice = field('notice')
const money = value => Number.isSafeInteger(value) ? '₹' + (value/100).toFixed(2) : 'Unavailable'
const date = value => new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
let page = 1
let query = new URLSearchParams()
let sequence = 0

function add(parent,tag,value) {
  const node = document.createElement(tag)
  node.textContent = value
  parent.append(node)
  return node
}

async function read(path) {
  const response = await fetch('/api/v1/operator/' + path,{cache:'no-store',redirect:'error'})
  const body = await response.json()
  if (!response.ok || !body.success) {
    const error = new Error()
    error.missing = response.status === 404 && body.code === 'NOT_FOUND'
    error.reference = uuid.test(body.requestId) ? body.requestId : ''
    throw error
  }
  return body.data
}

function warning(message) {
  add(detail,'p',message).className = 'warning'
}

function renderPayment(order,report) {
  add(detail,'h3','Payment · ' + report.status)
  add(detail,'p','Provider order · ' + (report.providerOrderId || 'Not recorded'))
  add(detail,'p','Payment amount · ' + money(report.amountInPaise))
  add(detail,'p','Payment revision ' + report.revision + ' · Order applied ' + order.appliedRevision)
  add(detail,'p','Accepted captures ' + report.acceptedCaptures + ' · Ledger captures ' + report.ledgerCaptures)
  if (report.status === 'UNKNOWN') warning('Provider order creation is uncertain. Investigate before requesting another payment.')
  if (report.timingHold) warning('Payment timing needs review. Check provider evidence before any further action.')
  if (report.unexpectedCaptures) warning('Unexpected captures recorded · ' + report.unexpectedCaptures)
  if (order.totalInPaise !== report.amountInPaise) warning('Order and payment amounts differ.')
  if ((report.status === 'PAID') !== (order.status === 'SUCCESSFUL')) warning('Order and payment states differ. Check event delivery and refresh.')
  const expected = report.status === 'PAID' ? 1 : 0
  if (report.ledgerCaptures !== expected || report.acceptedCaptures !== expected) warning('Capture evidence needs review.')
  add(detail,'h3','Activity · newest first')
  if (report.truncated) warning('Only the latest 100 records are shown. Capture counts cover all records.')
  if (!report.events.length) add(detail,'p','No activity recorded yet.')
  for (const event of report.events) {
    const article = add(detail,'article','')
    add(article,'strong',event.source + ' · ' + event.type)
    if (event.state) add(article,'p',event.state)
    if (event.reference) add(article,'p',event.reference)
    if (event.amountInMinorUnits != null) add(article,'p',event.currency === 'INR' ?
      money(event.amountInMinorUnits) : event.amountInMinorUnits + ' minor units · ' + event.currency)
    if (event.attempts != null) add(article,'p','Attempts · ' + event.attempts)
    if (event.errorCode) add(article,'p',event.errorCode).className = 'warning'
    add(article,'p','Recorded · ' + date(event.recordedAt))
    const label = {'Webhook':'Processed','Delivery':'Delivered','Timing hold':'Resolved','Attempt':'Captured'}[event.source]
    if (event.occurredAt) add(article,'p',(label || 'Occurred') + ' · ' + date(event.occurredAt))
  }
}

async function inspect(order) {
  const ticket = ++sequence
  detail.replaceChildren()
  add(detail,'h2',order.itemName + ' · ' + order.status)
  add(detail,'code',order.orderId)
  add(detail,'p','Contributor · ' + order.contributorId)
  add(detail,'p','Created · ' + date(order.createdAt))
  add(detail,'p',order.completedAt ? 'Completed · ' + date(order.completedAt) : 'Expiry · ' + date(order.expiresAt))
  add(detail,'p','Appreciation · ' + money(order.priceInPaise))
  add(detail,'p','Estimated fee · ' + money(order.feeInPaise) + ' · Tax · ' + money(order.taxInPaise))
  add(detail,'strong','Total payable · ' + money(order.totalInPaise))
  add(detail,'p','Commission (' + order.commissionRateBps/100 + '%) · ' + money(order.commissionInPaise))
  add(detail,'p','Contributor entitlement · ' + money(order.entitlementInPaise))
  const loading = add(detail,'p','Checking payment records…')
  detail.focus()
  try {
    const report = await read('payment-investigations/' + order.orderId)
    if (ticket !== sequence) return
    if (report.orderId !== order.orderId || !Array.isArray(report.events)) throw new Error()
    loading.remove()
    renderPayment(order,report)
  } catch (error) {
    if (ticket !== sequence) return
    loading.remove()
    warning((error.missing ? 'No matching payment record was returned.' : 'Payment records unavailable. Status is unconfirmed.') +
      (error.reference ? ' Request ' + error.reference : ''))
  }
  add(detail,'button','Refresh order and payment').onclick = () => search(order.orderId)
}

async function load(number) {
  const ticket = ++sequence
  field('prev').disabled = field('next').disabled = true
  field('orders').replaceChildren()
  detail.textContent = 'Select an order to inspect payment activity.'
  notice.textContent = 'Loading orders…'
  query.set('page',number)
  try {
    const data = await read('transactions?' + query)
    if (ticket !== sequence) return
    page = data.page
    notice.textContent = data.orders.length ? 'Page ' + page + ' · Newest first' : 'No matching orders.'
    for (const order of data.orders) {
      const article = add(field('orders'),'article','')
      const button = add(article,'button',order.itemName + ' · ' + money(order.totalInPaise))
      button.onclick = () => inspect(order)
      add(article,'p',order.status + ' · ' + date(order.createdAt))
      add(article,'small',order.orderId)
    }
    field('prev').disabled = page <= 1
    field('next').disabled = !data.hasNext
    if (query.has('orderId') && data.orders.length === 1) inspect(data.orders[0])
  } catch (error) {
    if (ticket === sequence) notice.textContent = 'Cannot load orders. Try again. ' + (error.reference || '')
  }
}

function search(id) {
  if (id) {
    field('filters').reset()
    field('filters').elements.orderId.value = id
  }
  const params = new URLSearchParams()
  for (const [name,value] of new FormData(field('filters'))) {
    if (!value.trim()) continue
    if (name !== 'status' && !uuid.test(value.trim())) {
      notice.textContent = 'Enter a valid UUIDv4 reference.'
      return
    }
    params.set(name,value.trim())
  }
  query = params
  load(1)
}
field('filters').onsubmit = event => {event.preventDefault();search()}
field('clear').onclick = () => {field('filters').reset();search()}
field('prev').onclick = () => load(page-1)
field('next').onclick = () => load(page+1)
search()
`
