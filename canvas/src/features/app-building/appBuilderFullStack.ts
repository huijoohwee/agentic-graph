import { UI_FONT_SANS } from 'grph-shared/ui/typography'
import type { AppBuilderDraftFile } from './appBuilderTypes'
import type { AppBuilderField, AppBuilderSpec } from './appBuilderSpec'

const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
const titleCase = (value: string): string => value.slice(0, 1).toUpperCase() + value.slice(1)
const htmlEscapeMap: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (value: string): string => value.replace(/[&<>"']/gu, character => htmlEscapeMap[character])

function appHtml(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#123b35">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'self'; worker-src 'self'; manifest-src 'self'">
  <link rel="manifest" href="./manifest.webmanifest">
  <link rel="icon" href="./icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="./app.css">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <main>
    <header><p class="eyebrow">Private on this device</p><h1>${escapeHtml(title)}</h1><p>Local profile · IndexedDB records · Offline backend</p></header>
    <p id="runtime-status" role="status" class="notice">Starting the local app…</p>
    <section id="auth-panel" aria-labelledby="auth-heading"><h2 id="auth-heading">Create a local profile</h2>
      <form id="auth-form"><label for="username">Profile name</label><input id="username" name="username" autocomplete="username" required minlength="3" maxlength="48">
        <label for="password">Passphrase</label><input id="password" name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="128">
        <button id="auth-submit" type="submit">Create profile</button></form>
      <button id="auth-switch" type="button" class="quiet">Already have a profile? Sign in</button>
    </section>
    <details class="workflow"><summary>Accepted app workflow</summary><ol id="workflow"></ol></details>
    <section id="records-panel" hidden aria-labelledby="records-heading"><div class="row"><div><p class="eyebrow" id="identity"></p><h2 id="records-heading"></h2></div><button id="logout" type="button" class="quiet">Sign out</button></div>
      <form id="record-form"><div id="record-fields"></div><div class="row"><button id="save-record" type="submit">Save record</button><button id="cancel-edit" type="button" class="quiet" hidden>Cancel edit</button></div></form>
      <h3>Saved on this device</h3><ul id="record-list"></ul></section>
    <footer>Device-local authentication is a prototype gate, not remote account security. No provider or external service is used.</footer>
  </main>
  <script type="module" src="./app.js"></script>
</body>
</html>
`
}

function appCss(): string {
  return `:root{color-scheme:light;--ink:#17342f;--muted:#57706a;--paper:#f4f8f5;--accent:#176b58;--line:#d8e5de;font:16px/1.5 ${UI_FONT_SANS}}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink)}main{width:min(100% - 32px,720px);margin:0 auto;padding:22px 0 48px}header{padding:22px;border-radius:20px;background:#123b35;color:white}h1,h2,h3,p{margin:0 0 10px}h1{font-size:clamp(1.7rem,7vw,2.5rem);line-height:1.1}h2{font-size:1.2rem}h3{margin-top:24px}.eyebrow{font-size:.8rem;text-transform:uppercase;color:#c7ead8}.notice{margin:16px 0;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:white;color:var(--muted)}section{margin-top:16px;padding:18px;border:1px solid var(--line);border-radius:16px;background:white}label{display:block;margin:12px 0 4px;font-weight:600}input,select,button{width:100%;min-height:48px;border:1px solid #a8c0b3;border-radius:10px;padding:10px 12px;background:white;color:var(--ink);font:inherit}input[type=checkbox]{width:22px;min-height:22px}button{margin-top:12px;background:var(--accent);border-color:var(--accent);color:white;font-weight:650;cursor:pointer}.quiet{background:white;color:var(--ink);border-color:var(--line)}.row{display:flex;align-items:center;justify-content:space-between;gap:12px}.row>*{min-width:0}.row button{width:auto;min-width:112px}ul{display:grid;gap:10px;padding:0;list-style:none}li{padding:12px;border:1px solid var(--line);border-radius:12px}li strong{display:block}li p{margin:4px 0;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere}li button{width:auto;min-width:96px;margin:8px 8px 0 0}footer{margin-top:20px;color:var(--muted);font-size:.82rem} [hidden]{display:none!important}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
` + '.workflow{margin-top:16px;padding:12px 16px;border:1px solid var(--line);border-radius:12px;background:white}.workflow ol{display:grid;gap:6px;margin-bottom:0;padding-inline-start:22px}'
}

function inputMarkup(field: AppBuilderField): string {
  const id = `field-${field.key}`
  const required = field.required ? ' required' : ''
  if (field.type === 'choice') return `<label for="${id}">${escapeHtml(field.label)}</label><select id="${id}" name="${field.key}"${required}><option value="">Choose one</option>${field.options!.map(option => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`).join('')}</select>`
  const type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'
  if (field.type === 'boolean') return `<label class="check" for="${id}"><input id="${id}" name="${field.key}" type="checkbox"> ${escapeHtml(field.label)}</label>`
  return `<label for="${id}">${escapeHtml(field.label)}</label><input id="${id}" name="${field.key}" type="${type}"${required}${field.type === 'text' ? ' maxlength="240"' : ''}>`
}

function appClient(spec: AppBuilderSpec, steps: readonly string[]): string {
  const fields = JSON.stringify(spec.fields.map(inputMarkup).join(''))
  return `const SPEC=${safeJson(spec)};
const WORKFLOW=${safeJson(steps)};
const $=selector=>document.querySelector(selector),authForm=$('#auth-form'),recordForm=$('#record-form'),authPanel=$('#auth-panel'),recordsPanel=$('#records-panel'),status=$('#runtime-status');
let mode='register',token='',editingId='',backend=null;const memory={users:new Map(),records:[]};
const memoryCall=async(op,data={})=>{if(op==='register'){const name=String(data.username||'').trim().toLowerCase();if(memory.users.has(name))throw Error('That local profile already exists.');memory.users.set(name,String(data.password||''));return{token:'preview-'+name,username:name}}if(op==='login'){const name=String(data.username||'').trim().toLowerCase();if(memory.users.get(name)!==String(data.password||''))throw Error('Profile or passphrase is incorrect.');return{token:'preview-'+name,username:name}}if(op==='logout'){token='';return{ok:true}}if(!token)throw Error('Sign in to continue.');if(op==='list')return memory.records.filter(row=>row.owner===token);if(op==='create'){const row={id:crypto.randomUUID(),owner:token,values:data.values};memory.records.push(row);return row}if(op==='update'){const row=memory.records.find(item=>item.id===data.id&&item.owner===token);if(!row)throw Error('Record not found.');row.values=data.values;return row}if(op==='delete'){memory.records=memory.records.filter(row=>!(row.id===data.id&&row.owner===token));return{ok:true}}throw Error('Unsupported operation.')};
const call=async(op,data={})=>{if(!backend)return memoryCall(op,data);return new Promise((resolve,reject)=>{const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('Local backend timed out.'))},5000);channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();event.data?.ok?resolve(event.data.value):reject(Error(event.data?.error||'Local backend rejected the operation.'))};backend.postMessage({op,data,token},[channel.port2])})};
function setMode(next){mode=next;$('#auth-heading').textContent=mode==='register'?'Create a local profile':'Sign in';$('#auth-submit').textContent=mode==='register'?'Create profile':'Sign in';$('#password').autocomplete=mode==='register'?'new-password':'current-password';$('#auth-switch').textContent=mode==='register'?'Already have a profile? Sign in':'Need a profile? Create one'}
function fieldValues(){const values={};for(const field of SPEC.fields){const input=recordForm.elements.namedItem(field.key);if(field.type==='boolean')values[field.key]=Boolean(input.checked);else if(field.type==='number')values[field.key]=input.value===''?null:Number(input.value);else values[field.key]=String(input.value||'').trim()}return values}
function fieldDisplay(field,value){return field.type==='boolean'?(value?'Yes':'No'):value==null?'':String(value)}
function resetRecordForm(){editingId='';recordForm.reset();$('#save-record').textContent='Save record';$('#cancel-edit').hidden=true}
function renderRows(rows){const list=$('#record-list');list.replaceChildren();if(!rows.length){const empty=document.createElement('li');empty.textContent='No records yet.';list.append(empty);return}for(const row of rows){const item=document.createElement('li'),title=document.createElement('strong'),actions=document.createElement('div');title.textContent=row.values[SPEC.fields[0].key]||SPEC.entityName;item.append(title);for(const field of SPEC.fields.slice(1)){const p=document.createElement('p');p.textContent=field.label+': '+fieldDisplay(field,row.values[field.key]);item.append(p)}const edit=document.createElement('button');edit.type='button';edit.textContent='Edit';edit.addEventListener('click',()=>{editingId=row.id;for(const field of SPEC.fields){const input=recordForm.elements.namedItem(field.key);if(field.type==='boolean')input.checked=Boolean(row.values[field.key]);else input.value=row.values[field.key]==null?'':String(row.values[field.key])}$('#save-record').textContent='Update record';$('#cancel-edit').hidden=false;recordForm.scrollIntoView({block:'nearest'})});const remove=document.createElement('button');remove.type='button';remove.className='quiet';remove.textContent='Delete';remove.addEventListener('click',async()=>{try{await call('delete',{id:row.id});await refreshRows()}catch(error){status.textContent=error.message}});actions.append(edit,remove);item.append(actions);list.append(item)}}
async function refreshRows(){renderRows(await call('list'))}
function showRecords(username){$('#identity').textContent='Signed in as '+username;$('#records-heading').textContent=SPEC.entityName+' records';authPanel.hidden=true;recordsPanel.hidden=false;status.textContent=backend?'Local backend active · data stored on this device':'Sandbox preview · data stays in memory for this preview';void refreshRows()}
authForm.addEventListener('submit',async event=>{event.preventDefault();const data={username:$('#username').value,password:$('#password').value};try{const result=await call(mode,data);token=result.token;showRecords(result.username)}catch(error){status.textContent=error.message}});
$('#auth-switch').addEventListener('click',()=>setMode(mode==='register'?'login':'register'));
recordForm.addEventListener('submit',async event=>{event.preventDefault();try{const values=fieldValues();await call(editingId?'update':'create',editingId?{id:editingId,values}:{values});resetRecordForm();await refreshRows();status.textContent=backend?'Saved to the local database.':'Saved in preview memory.'}catch(error){status.textContent=error.message}});
$('#cancel-edit').addEventListener('click',resetRecordForm);
$('#logout').addEventListener('click',async()=>{try{await call('logout');token='';recordsPanel.hidden=true;authPanel.hidden=false;setMode('login');status.textContent='Signed out.'}catch(error){status.textContent=error.message}});
$('#record-fields').innerHTML=${fields};for(const step of WORKFLOW){const item=document.createElement('li');item.textContent=step;$('#workflow').append(item)}
`
}

function completeClient(spec: AppBuilderSpec, steps: readonly string[]): string {
  return `${appClient(spec, steps)}
let backendIssue='';if(location.origin!=='null'&&'serviceWorker'in navigator){try{await navigator.serviceWorker.register('./sw.js',{scope:'./'});const registration=await navigator.serviceWorker.ready;backend=registration.active||navigator.serviceWorker.controller;if(backend){status.textContent='Local backend ready · IndexedDB is on this device';}}catch(error){backendIssue=String(error);}}
if(!backend)status.textContent=backendIssue?'Local backend unavailable · '+backendIssue:'Sandbox preview · local backend and persistent storage are disabled.';
setMode('register');
`
}

function backendWorker(spec: AppBuilderSpec, slug: string, runtimeId: string): string {
  return `const SPEC=${safeJson(spec)},DB='agentic-app-${slug}-${runtimeId}';let databasePromise;const sessions=new Map();
function db(){if(databasePromise)return databasePromise;databasePromise=new Promise((resolve,reject)=>{const request=indexedDB.open(DB,1);request.onupgradeneeded=()=>{const db=request.result;db.createObjectStore('users',{keyPath:'username'});const records=db.createObjectStore('records',{keyPath:'id'});records.createIndex('owner','owner');db.createObjectStore('sessions',{keyPath:'token'})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||Error('IndexedDB unavailable.'))});return databasePromise}
function run(store,mode,action){return db().then(database=>new Promise((resolve,reject)=>{const tx=database.transaction(store,mode),object=tx.objectStore(store);let value;try{value=action(object)}catch(error){reject(error);return}tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error||Error('Local database transaction failed.'));tx.onabort=()=>reject(tx.error||Error('Local database transaction aborted.'))}))}
const bytes=value=>new Uint8Array(value);const hex=value=>Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,'0')).join('');
async function passwordHash(password,salt){const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);return crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes(salt),iterations:210000,hash:'SHA-256'},material,256)}
function get(store,key){return run(store,'readonly',object=>new Promise((resolve,reject)=>{const request=object.get(key);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)}))}
function put(store,value){return run(store,'readwrite',object=>object.put(value))}function remove(store,key){return run(store,'readwrite',object=>object.delete(key))}
async function issueSession(username){const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');const session={token,username,expiresAt:Date.now()+43200000};await put('sessions',session);sessions.set(token,{username,expiresAt:session.expiresAt});return{token,username}}
async function account(data,create){const username=String(data.username||'').trim().toLowerCase(),password=String(data.password||'');if(!/^[a-z0-9._-]{3,48}$/u.test(username)||password.length<8||password.length>128)throw Error('Use a 3–48 character profile name and an 8–128 character passphrase.');let user=await get('users',username);if(create){if(user)throw Error('That local profile already exists.');const salt=crypto.getRandomValues(new Uint8Array(16));user={username,salt:Array.from(salt),passwordHash:hex(await passwordHash(password,salt))};try{await run('users','readwrite',store=>store.add(user))}catch(error){if(error?.name==='ConstraintError')throw Error('That local profile already exists.');throw error}}else if(!user||hex(await passwordHash(password,user.salt))!==user.passwordHash)throw Error('Profile or passphrase is incorrect.');return issueSession(username)}
async function owner(token){const cached=sessions.get(token);if(cached&&cached.expiresAt>Date.now())return cached.username;sessions.delete(token);const session=await get('sessions',token);if(session&&session.expiresAt>Date.now()){sessions.set(token,{username:session.username,expiresAt:session.expiresAt});return session.username}if(session)await remove('sessions',token);throw Error('Sign in again to continue.')}
function cleanValues(values){if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!SPEC.fields.some(field=>field.key===key)))throw Error('Record fields do not match this app schema.');const clean={};for(const field of SPEC.fields){const value=values[field.key];if(field.required&&(value===undefined||value===null||value===''))throw Error(field.label+' is required.');if(field.type==='text'){const text=String(value||'');if(text.length>240)throw Error(field.label+' is too long.');clean[field.key]=text}else if(field.type==='number'){if(value!==null&&value!==undefined&&(!Number.isFinite(value)||Math.abs(value)>1000000000))throw Error(field.label+' must be a bounded number.');clean[field.key]=value??null}else if(field.type==='boolean'){if(typeof value!=='boolean')throw Error(field.label+' must be true or false.');clean[field.key]=value}else if(field.type==='choice'){if(value!==''&&!field.options.includes(value))throw Error(field.label+' is not an allowed option.');clean[field.key]=String(value||'')}else{const text=String(value||''),date=Date.parse(text+'T00:00:00Z');if(text&&(!/^\d{4}-\d{2}-\d{2}$/u.test(text)||!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==text))throw Error(field.label+' must be a date.');clean[field.key]=text}}return clean}
async function operate(op,data,token){if(op==='register')return account(data,true);if(op==='login')return account(data,false);if(op==='logout'){await remove('sessions',token);sessions.delete(token);return{ok:true}}const username=await owner(token);if(op==='list'){const rows=await run('records','readonly',store=>new Promise((resolve,reject)=>{const request=store.index('owner').getAll(username);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)}));return rows.map(({id,values,createdAt,updatedAt})=>({id,values,createdAt,updatedAt}))}if(op==='create'){const record={id:crypto.randomUUID(),owner:username,values:cleanValues(data.values),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};await put('records',record);return record}if(op==='update'){const record=await get('records',data.id);if(!record||record.owner!==username)throw Error('Record not found.');record.values=cleanValues(data.values);record.updatedAt=new Date().toISOString();await put('records',record);return record}if(op==='delete'){const record=await get('records',data.id);if(record?.owner===username)await remove('records',data.id);return{ok:true}}throw Error('Unsupported local operation.')}
const CACHE='agentic-app-${slug}-${runtimeId}',ASSETS=['./','./index.html','./app.js','./app.css','./manifest.webmanifest','./icon.svg'];
const APP_ROOT=new URL('./',self.registration.scope).href;
const APP_CLIENT_URLS=new Set([APP_ROOT,new URL('index.html',APP_ROOT).href]);
const APP_ASSET_URLS=new Set(ASSETS.map(asset=>new URL(asset,APP_ROOT).href));
self.addEventListener('message',event=>{
  const port=event.ports[0],source=event.source;
  if(!port||!source||!source.url||new URL(source.url).origin!==self.location.origin)return;
  const sourceUrl=new URL(source.url);sourceUrl.search='';sourceUrl.hash='';
  if(!APP_CLIENT_URLS.has(sourceUrl.href))return;
  const message=event.data;if(!message||typeof message.op!=='string'||message.op.length>16)return;
  event.waitUntil(operate(message.op,message.data||{},String(message.token||'')).then(value=>port.postMessage({ok:true,value}),error=>port.postMessage({ok:false,error:error instanceof Error?error.message:'Local backend failed.'})));
});
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS))));
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!APP_ASSET_URLS.has(request.url))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE),hit=await cache.match(request);
    if(hit)return hit;
    try{
      const response=await fetch(request);
      if(response.ok)await cache.put(request,response.clone());
      return response;
    }catch(error){
      if(request.mode==='navigate'&&request.url===APP_ROOT){
        const fallback=await cache.match(new URL('index.html',APP_ROOT).href);
        if(fallback)return fallback;
      }
      throw error;
    }
  })());
});
`
}

export function buildAppBuilderFullStackFiles({ spec, title, slug, runtimeId, steps }: { spec: AppBuilderSpec; title: string; slug: string; runtimeId: string; steps: readonly string[] }): Array<Pick<AppBuilderDraftFile, 'path' | 'text'>> {
  const manifest = { name: title, short_name: title.slice(0, 24), start_url: './', display: 'standalone',
    background_color: '#f4f8f5', theme_color: '#123b35', icons: [{ src: './icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }] }
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#123b35"/><path d="M124 256h264M256 124v264" stroke="#c7ead8" stroke-width="38" stroke-linecap="round"/></svg>\n'
  const headers = `/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; worker-src 'self'; manifest-src 'self'\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n/sw.js\n  Content-Security-Policy: default-src 'none'; script-src 'self'; connect-src 'self'\n`
  return [
    { path: 'index.html', text: appHtml(title) },
    { path: 'app.css', text: appCss() },
    { path: 'app.js', text: completeClient(spec, steps) },
    { path: 'sw.js', text: backendWorker(spec, slug, runtimeId) },
    { path: 'manifest.webmanifest', text: `${JSON.stringify(manifest, null, 2)}\n` },
    { path: 'icon.svg', text: icon },
    { path: '_headers', text: headers },
  ]
}
