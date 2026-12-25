import {styles} from './directory.js'

export function pricingPage(token) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><meta name="csrf" content="${token}">
  <title>Items and commission · ARSR Operator</title>${styles}
  <style>input[type=checkbox]{width:auto;display:inline}input[type=checkbox]+span{margin-left:8px}
  section{overflow-wrap:anywhere}#notice{overflow-wrap:anywhere}li{margin-bottom:1rem}</style>
  <script src="/pricing.js" defer></script></head><body>
  <header><strong>ARSR / Operator</strong><a href="/contributors">Contributors</a><a href="/">Operations overview</a></header>
  <h1>Items and commission</h1>
  <p>Changes apply to new orders across all contributors. Existing orders keep their original amounts.</p>
  <p role="status" id="notice">Loading pricing…</p>
  <main hidden id="content" style="display:none">
  <section><h2>Appreciation items</h2><p id="count"></p><button id="add">Add item</button><div id="items"></div></section>
  <section><h2>Platform commission</h2><p id="current"></p>
  <form id="commission"><label>New percentage (0–20%)<input id="rate" type="number" min="0" max="20" step="0.01" required></label>
  <p id="example" aria-live="polite"></p>
  <label>Reason (no personal information)<input id="why" maxlength="300" required pattern=".*\\S.*"></label>
  <button>Change commission</button></form>
  <h3>Rate history</h3><ol id="history"></ol></section></main>
  <dialog aria-labelledby="title"><form id="item"><h2 id="title"></h2>
  <label>Name<input id="name" maxlength="25" required></label>
  <label>Icon (one emoji)<input id="icon" required></label>
  <label>Price in whole rupees<input id="price" type="number" min="1" step="1" required></label>
  <label><input type="checkbox" id="active"><span>Available on public pages</span></label>
  <label>Reason (no personal information)<input id="reason" maxlength="300" required pattern=".*\\S.*"></label>
  <nav><button type="button" class="secondary" id="cancel">Cancel</button><button>Save item</button></nav>
  </form></dialog></body></html>`
}

export const pricingScript = String.raw`
const field = id => document.getElementById(id)
const dialog = document.querySelector('dialog')
const percent = rate => (rate/100).toFixed(2) + '%'
const date = value => new Date(value).toLocaleString()
let current
let editing
let busy = false

function notice(message,error = false) {
  field('notice').textContent = message
  field('notice').className = error ? 'error' : ''
}

function edit(item) {
  editing = item
  field('title').textContent = item ? 'Edit item' : 'Add item'
  field('name').value = item?.name || ''
  field('icon').value = item?.icon || ''
  field('price').value = item ? item.priceInPaise / 100 : ''
  field('active').checked = !!item?.active
  field('reason').value = ''
  dialog.showModal()
}

function render(data) {
  field('items').replaceChildren()
  field('count').textContent = data.items.filter(item => item.active).length + ' of 20 active'
  for (const item of data.items) {
    const row = document.createElement('div')
    row.className = 'row'
    const button = document.createElement('button')
    button.textContent = item.icon + ' ' + item.name + ' · ₹' + (item.priceInPaise/100)
    button.onclick = () => edit(item)
    row.append(button, item.active ? 'Active' : 'Inactive')
    field('items').append(row)
  }
  current = data.commissions.find(rate => !rate.effectiveUntil)
  field('current').textContent = current ? 'Current rate ' + percent(current.commissionRateBps) : 'No active rate'
  field('history').replaceChildren()
  for (const rate of data.commissions) {
    const entry = document.createElement('li')
    entry.textContent = percent(rate.commissionRateBps) + ' · ' + date(rate.effectiveFrom) + ' – ' +
      (rate.effectiveUntil ? date(rate.effectiveUntil) : 'present')
    field('history').append(entry)
  }
  field('commission').reset()
  field('example').textContent = ''
  field('content').hidden = false
  field('content').style.display = ''
}

async function load(saved = false) {
  try {
    const response = await fetch('/api/v1/operator/pricing',{cache:'no-store',redirect:'error'})
    const result = await response.json()
    if (!response.ok || !result.success) throw new Error()
    render(result.data)
    notice(saved ? 'Changes saved.' : 'Select an item to edit its details or availability.')
  } catch {
    notice((saved ? 'Changes saved. ' : '') + 'Cannot load pricing. Reload this page.',true)
  }
}

async function save(path, method, body) {
  if (busy) return
  busy = true
  notice('Saving…')
  field('content').style.display = 'none'
  try {
    const response = await fetch('/api/v1/operator/' + path,{method,redirect:'error',
      headers:{'Content-Type':'application/json','X-CSRF-TOKEN':document.querySelector('meta[name=csrf]').content},
      body:JSON.stringify(body)})
    const result = await response.json()
    if (response.status === 409 || response.status === 400) {
      await load()
      notice((response.status === 409 ? 'Check for stale or unchanged values, duplicate names or the active item limit.' :
        'Check the name, single emoji, amount or rate and reason.') + ' Reference ' + result.requestId,true)
      return
    }
    if (!response.ok || !result.success) throw new Error()
    await load(true)
  } catch {
    notice('Result unknown. Reload and check the current values before retrying.',true)
  } finally { busy = false }
}

field('add').onclick = () => edit(null)
field('cancel').onclick = () => dialog.close()
field('item').onsubmit = event => {
  event.preventDefault()
  const priceInPaise = field('price').valueAsNumber * 100
  if (!Number.isSafeInteger(priceInPaise)) return alert('Enter a whole rupee amount within browser precision.')
  const body = {name:field('name').value.trim(),icon:field('icon').value.trim(),priceInPaise,
    active:field('active').checked,version:editing?.version,reason:field('reason').value.trim()}
  if (!confirm('Save ' + body.name + ' at ₹' + priceInPaise/100 + ' as ' + (body.active ? 'active' : 'inactive') + '?')) return
  dialog.close()
  save(editing ? 'items/' + editing.id : 'items',editing ? 'PATCH' : 'POST',body)
}
field('rate').oninput = () => {
  const rate = field('rate')
  field('example').textContent = rate.validity.valid ? 'On ₹100, contributor earnings are ₹' +
    (100-rate.valueAsNumber).toFixed(2) + '. Gateway charges are excluded.' : ''
}
field('commission').onsubmit = event => {
  event.preventDefault()
  const commissionRateBps = Math.round(field('rate').valueAsNumber * 100)
  if (commissionRateBps === current?.commissionRateBps) return notice('Choose a different rate.',true)
  if (!confirm('Apply ' + percent(commissionRateBps) + ' to all new orders immediately?')) return
  save('commissions','POST',{commissionRateBps,expectedId:current?.id,reason:field('why').value.trim()})
}
load()
`
