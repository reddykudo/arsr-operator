export const styles = `<style>
  *{box-sizing:border-box}body{margin:auto;max-width:1080px;padding:3vw;background:#f5f7f4;color:#142c23;font:16px/1.5 system-ui}
  header,nav,.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between}
  header,.row{border-bottom:1px solid #dae2db;padding:16px 0}
  h1{letter-spacing:-.04em}h2{margin:0 0 1rem;font-size:1.3rem}
  main{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start}
  section,dialog{background:white;border:1px solid #dae2db;border-radius:14px;padding:clamp(16px,3vw,28px);min-width:0;overflow-wrap:anywhere}
  dialog{max-width:min(430px,94vw)}dialog::backdrop{background:#10281f88}
  input,textarea,button,select{font:inherit;padding:10px;border-radius:7px;border:1px solid #789486;max-width:100%}
  input,textarea,select,label{display:block;width:100%}label{margin-bottom:12px}
  button{background:#126a4b;color:white;cursor:pointer;padding-inline:18px}button:disabled{opacity:.55;cursor:default}
  button.secondary{color:#126a4b;background:white}p,small{color:#465e54}a{color:#126a4b}
  .row button{text-align:left;background:none;border:none;color:#126a4b;padding:0;text-decoration:underline;overflow-wrap:anywhere}
  nav{margin-top:16px}#notice{font-weight:600;min-height:24px}#notice.error{color:#9f2121}
  code{display:block;padding:12px;background:#edf5f0;margin:12px 0;user-select:all}
  @media(max-width:760px){main{grid-template-columns:100%}}
  </style>`

export function directory(token, bank = false, pricing = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><meta name="csrf" content="${token}">
  <title>Contributors · ARSR Operator</title>
  ${styles}<script src="/directory.js" defer></script></head><body>
  <header><strong>ARSR / Operator</strong><a href="/">Operations overview</a>${pricing ? '<a href="/pricing">Items and commission</a>' : ''}${bank ? '<a href="/bank-accounts">Bank reviews</a>' : ''}</header>
  <nav><h1>Contributors</h1><button id="new" disabled>Add contributor</button></nav>
  <p role="status" id="notice">Loading contributors…</p>
  <main><section><h2>Directory</h2>
  <form id="search"><label>Username starts with<input name="username" maxlength="20" pattern="[a-z0-9]{0,20}" autocapitalize="none"></label>
  <button>Search</button></form><div id="results"></div>
  <nav><button class="secondary" id="previous" disabled>Previous</button><button class="secondary" id="next" disabled>Next</button></nav></section>
  <section id="panel"><h2 id="title" tabindex="-1">Account management</h2>
  <p id="hint">Select a contributor or add a new account.</p>
  <form id="create" hidden autocomplete="off">
  <label>Full name<input name="fullName" maxlength="150" required></label>
  <label>Username<input name="username" required pattern="[a-z0-9]{7,20}" maxlength="20" autocapitalize="none"></label>
  <small>Use 7–20 lowercase letters or digits. Check the suggestion before saving.</small>
  <label>Email<input type="email" name="email" maxlength="254" required></label>
  <label>Primary phone<input type="tel" name="primaryPhone" placeholder="+91…" pattern="[+]91[6-9][0-9]{9}" required></label>
  <label>Secondary phone (optional)<input type="tel" name="secondaryPhone" placeholder="+91…" pattern="[+]91[6-9][0-9]{9}"></label>
  <label>Category<select name="categoryId" required></select></label>
  <label>Biography (optional)<textarea name="biography" maxlength="100"></textarea></label>
  <label>Profile picture (JPEG, PNG or WebP, up to 5 MiB)<input name="picture" type="file" accept="image/png,image/jpeg,image/webp" required></label>
  <label>Onboarding reason<input name="reason" required maxlength="200"></label>
  <button>Create inactive account</button></form>
  <form id="manage" hidden autocomplete="off">
  <label>Action<select name="action" id="action"></select></label>
  <fieldset id="edit"><legend>Contributor details</legend>
  <label>Full name<input name="fullName" maxlength="150" required></label>
  <label>Category<select name="categoryId" required></select></label></fieldset>
  <label>Reason<input name="reason" required maxlength="200"></label>
  <button>Review and confirm</button></form></section></main>
  <dialog id="credentials" aria-labelledby="password-title"><h2 id="password-title">Password created</h2>
  <p id="recipient"></p><p>Share securely now. You cannot retrieve this password again.</p>
  <code id="password"></code><form method="dialog"><button>Clear and close</button></form></dialog></body></html>`
}

export const clientScript = String.raw`
const byId = id => document.getElementById(id)
const create = byId('create')
const manage = byId('manage')
const action = byId('action')
let current
let page = 0
let prefix = ''
let busy = false

function notify(message, error = false) {
  byId('notice').textContent = message
  byId('notice').className = error ? 'error' : ''
}

async function run(work) {
  if (busy) return
  busy = true
  document.querySelector('main').inert = true
  notify('Working…')
  try {
    await work()
  } catch (error) {
    notify(error.message, true)
  } finally {
    busy = false
    document.querySelector('main').inert = false
  }
}

async function api(path, method = 'GET', input) {
  const headers = {Accept:'application/json'}
  if (input) {
    headers['Content-Type'] = 'application/json'
    headers['X-CSRF-TOKEN'] = document.querySelector('meta[name=csrf]').content
  }
  let response, body
  try {
    response = await fetch('/api/v1/operator/' + path, {method, headers, body:JSON.stringify(input),
      redirect:'error', cache:'no-store'})
    body = await response.json()
  } catch {
    throw Error('Connection interrupted. Refresh and check the account before retrying.')
  }
  if (!response.ok || body.success !== true) {
    const message = response.status === 409 ? 'Duplicate, stale or conflicting change. Reload the contributor.' :
      response.status === 403 ? 'Access denied. Refresh and sign in again.' : body.message
    throw Error(message + ' Reference ' + body.requestId)
  }
  return body.data
}

async function list(index) {
  const result = await api('contributors?username=' + encodeURIComponent(prefix) + '&page=' + index)
  page = index
  const rows = byId('results')
  rows.replaceChildren()
  for (const item of result.contributors) {
    const row = document.createElement('div')
    row.className = 'row'
    const button = document.createElement('button')
    button.textContent = item.fullName + ' · @' + item.username
    button.onclick = () => run(async () => {
      display(await api('contributors/' + item.contributorId))
      notify('Account loaded.')
    })
    const status = document.createElement('small')
    status.textContent = item.status
    row.append(button,status)
    rows.append(row)
  }
  if (!rows.children.length) rows.textContent = 'No matching contributors.'
  byId('previous').disabled = !index
  byId('next').disabled = !result.hasMore
  notify('Page ' + (index + 1))
}

byId('previous').onclick = () => run(() => list(page-1))
byId('next').onclick = () => run(() => list(page+1))
byId('search').onsubmit = event => {
  event.preventDefault()
  run(() => {
    prefix = event.target.elements.username.value
    return list(0)
  })
}

function display(item) {
  current = item
  create.reset()
  manage.reset()
  create.hidden = !!item
  manage.hidden = !item
  byId('title').textContent = item ? item.fullName : 'Add contributor'
  byId('hint').textContent = item ? '@' + item.username + ' · ' + item.status : 'New accounts start inactive.'
  if (item) {
    manage.elements.fullName.value = item.fullName
    manage.elements.categoryId.value = item.categoryId
    action.replaceChildren(new Option('Edit details','edit'))
    if (item.status === 'INACTIVE') action.add(new Option('Activate','ACTIVE'))
    else action.add(new Option(item.status === 'BLOCKED' ? 'Unblock to inactive' : 'Deactivate','INACTIVE'))
    if (item.status !== 'BLOCKED') action.add(new Option('Block and revoke sessions','BLOCKED'))
    action.add(new Option('Reset password and revoke sessions','reset'))
    action.onchange()
  }
  byId('title').scrollIntoView({block:'nearest'})
}

byId('new').onclick = () => { if (!busy) display(null) }
create.elements.fullName.onchange = event => {
  if (!create.elements.username.value) {
    create.elements.username.value = event.target.value.toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,20)
  }
}
action.onchange = () => {
  byId('edit').hidden = byId('edit').disabled = action.value !== 'edit'
}

function credentials(result, username) {
  byId('recipient').textContent = '@' + username
  byId('password').textContent = result.initialPassword
  byId('credentials').showModal()
}
byId('credentials').onclose = () => { byId('password').textContent = '' }
addEventListener('pagehide', () => { byId('password').textContent = ''; create.reset() })

create.onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const input = Object.fromEntries(new FormData(create))
    if (input.picture.size > 5242880) throw Error('Choose a picture under 5 MiB.')
    if (!input.secondaryPhone) delete input.secondaryPhone
    if (!input.biography) delete input.biography
    input.picture = await new Promise((resolve,reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = () => reject(Error('Could not read the image.'))
      reader.readAsDataURL(input.picture)
    })
    const result = await api('contributors','POST',input)
    create.reset()
    create.hidden = true
    credentials(result,input.username)
    await list(0)
    display(await api('contributors/' + result.contributorId))
    notify('Inactive contributor created.')
  })
}

manage.onsubmit = event => {
  event.preventDefault()
  const label = action.selectedOptions[0].text
  if (!confirm(label + ' for @' + current.username + '?')) return
  run(async () => {
    const path = 'contributors/' + current.contributorId
    const input = {version:current.version,reason:manage.elements.reason.value}
    if (action.value === 'reset') {
      const result = await api(path+'/password-reset','POST',input)
      credentials(result,current.username)
      display(await api(path))
    } else if (action.value === 'edit') {
      input.fullName = manage.elements.fullName.value
      input.categoryId = manage.elements.categoryId.value
      display(await api(path,'PATCH',input))
    } else {
      input.status = action.value
      display(await api(path+'/status','PATCH',input))
    }
    await list(page)
    notify('Account updated.')
  })
}

run(async () => {
  const {categories} = await api('categories')
  for (const select of document.querySelectorAll('select[name=categoryId]')) {
    select.add(new Option('Choose a category',''))
    for (const category of categories) select.add(new Option(category.name,category.categoryId))
  }
  byId('new').disabled = false
  await list(0)
})
`
