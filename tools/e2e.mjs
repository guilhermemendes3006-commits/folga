// Percorre o app num Chrome sem janela, com perfil temporário. Uso: node tools/e2e.mjs <pasta-para-capturas>
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const out = path.resolve(process.argv[2]); mkdirSync(out, { recursive: true });
const root = path.resolve(import.meta.dirname, '..');
const srv = spawn(process.execPath, [path.join(root, 'tools/serve.mjs')], { stdio: 'inherit' });
const ch = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${path.join(tmpdir(), 'fg' + process.pid)}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
try {
  let page;
  for (let i = 0; i < 60 && !page; i++) { await wait(250); try { page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((x) => x.type === 'page'); } catch { /* ainda abrindo */ } }
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let n = 0; const cb = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) cb[d.id]?.(d); else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description); else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(d.params.entry.text + ' ' + (d.params.entry.url || '')); };
  const cmd = (method, params = {}) => new Promise((r, no) => { const id = ++n; setTimeout(() => no(new Error('sem resposta: ' + method + ' ' + (params.expression || ''))), 10000).unref(); cb[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const js = async (x) => { const r = (await cmd('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(x + ' => ' + r.exceptionDetails.exception?.description); return r.result.value; };
  const click = async (q) => { await js(`document.querySelector(${JSON.stringify(q)}).click()`); await wait(80); };
  const fill = async (o) => { await js(`for(const [k,v] of Object.entries(${JSON.stringify(o)})){const e=document.querySelector('form [name="'+k+'"]'); if(e.type==='radio')document.querySelector('form [name="'+k+'"][value="'+v+'"]').checked=true; else e.value=v}; document.querySelector('form').requestSubmit()`); await wait(150); };
  const shot = async (f) => { await wait(350); writeFileSync(path.join(out, f), Buffer.from((await cmd('Page.captureScreenshot')).result.data, 'base64')); };
  const P1 = 'uma senha bem longa';
  let PASS = P1;
  const state = async () => { await wait(250); return js("(async()=>{const V=await import('/js/vault.js');const e=JSON.parse(localStorage.getItem('folga-v2'));return V.unseal(await V.openKey(" + JSON.stringify(PASS) + ",e),e)})()"); };
  const until = async (x) => { for (let i = 0; i < 60; i++) { if (await js(x)) return; await wait(150); } throw new Error('esperei por: ' + x + ' toast=' + await js("document.querySelector('#toast').textContent+' err='+document.querySelector('.err')?.textContent") + ' puts=' + repo.puts + ' erros=' + errors.join(';') + ' | tela: ' + await js('document.body.innerText.slice(0,400)')); };
  // GitHub de mentira, em memória
  const repo = { sha: null, content: null, n: 0, puts: 0, auth: new Set() };
  const onMsg = ws.onmessage;
  const gh = (m) => {
    const d = JSON.parse(m.data); if (d.method !== 'Fetch.requestPaused') return;
    const q = d.params.request; let code = 200, body = { private: true };
    if (q.method !== 'OPTIONS') repo.auth.add(q.headers.Authorization);
    if (q.method === 'OPTIONS') code = 204; else if (q.url.endsWith('/publico')) body = { private: false };
    else if (q.url.includes('/contents/')) {
      if (q.method === 'PUT') { const b = JSON.parse(q.postData); if ((b.sha || null) !== repo.sha) code = 409; else { repo.sha = 'sha' + ++repo.n; repo.content = b.content; repo.puts++; } body = { content: { sha: repo.sha } }; }
      else if (!repo.sha) code = 404; else body = { sha: repo.sha, content: repo.content };
    }
    cmd('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: code, responseHeaders: [['Access-Control-Allow-Origin', '*'], ['Access-Control-Allow-Headers', 'authorization,content-type'], ['Access-Control-Allow-Methods', 'GET,PUT']].map(([name, value]) => ({ name, value })), body: Buffer.from(JSON.stringify(body)).toString('base64') }).catch(() => {});
  };
  ws.addEventListener('message', gh);
  await cmd('Fetch.enable', { patterns: [{ urlPattern: 'https://api.github.com/*' }] });
  const vault = await import('../js/vault.js');
  for (const m of ['Page', 'Runtime', 'Log']) await cmd(m + '.enable');
  // Ícones PNG a partir do SVG
  for (const z of [192, 512]) {
    await cmd('Emulation.setDeviceMetricsOverride', { width: z, height: z, deviceScaleFactor: 1, mobile: false });
    await cmd('Page.navigate', { url: 'http://localhost:4173/icons/icon.svg' }); await wait(500);
    writeFileSync(path.join(root, `icons/icon-${z}.png`), Buffer.from((await cmd('Page.captureScreenshot')).result.data, 'base64'));
  }
  errors.length = 0;
  await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cmd('Page.navigate', { url: 'http://localhost:4173/' }); await wait(1200); await shot('1-inicio.png');
  await fill({ name: '', bal: '1' }); await fill({ name: 'a', bal: '1', pass: '123', pass2: '123' }); assert.match(await js(`document.querySelector('.err').textContent`), /10 caracteres/); await fill({ name: '', bal: '1' }); assert.match(await js(`document.querySelector('.err').textContent`), /nome/);
  await fill({ name: 'Itaú <b>x</b>', bal: '2.500,00', pass: P1, pass2: P1 }); await until("!!document.querySelector('.accs')");
  assert.equal(await js(`document.querySelectorAll('.accs b').length`), 2, 'nome com HTML é escapado');
  const iso = (d) => js(`(()=>{const d=new Date();d.setDate(d.getDate()+(${d}));return d.toLocaleDateString('sv')})()`);
  const bill = async (kind, desc, cents, d, cat) => { await click('[data-act=tab][data-id=contas]'); await click('.top [data-act=bill]'); await fill({ kind, desc, cents, date: await iso(d), rep: 'm', cat }); };
  await bill('-', 'Aluguel', '1.200', 5, 'casa'); await bill('+', 'Salário', '3.000', 12, 'casa'); await bill('-', 'Internet', '99,90', 8, 'casa');
  await click('[data-act=tab][data-id=hoje]'); await click('[data-act=newplace]'); await click('[data-act=cardnew]'); await fill({ name: 'Nubank', close: '28', due: '5', openv: '' });
  await click('[data-act=add]'); await fill({ q: 'sem valor' }); assert.match(await js(`document.querySelector('.err').textContent`), /valor/);
  await fill({ q: 'notebook 900 em 3x no nubank' }); await shot('2-lancar.png'); await fill({});
  let st = await state(); assert.deepEqual(st.tx.map((t) => t.cents), [-30000, -30000, -30000]); assert.ok(st.tx.every((t) => t.card && t.invoice));
  await click('[data-act=add]'); await fill({ q: 'mercado 180,50' }); await fill({});
  await click('[data-act=add]'); await fill({ q: 'ifood 45 hoje' }); await fill({});
  await click('[data-act=tab][data-id=hoje]'); await shot('3-hoje.png');
  await click('[data-act=pay]'); await fill({}); st = await state(); assert.ok(st.tx.some((t) => t.billId || t.pay), 'pagamento ligado à conta');
  const len = st.tx.length; await click('[data-act=undo]'); assert.equal((await state()).tx.length, len - 1, 'desfazer');
  // Importação pelo seletor de arquivo real
  const ofx = path.join(out, 'x.ofx'), day = (await iso(0)).replaceAll('-', ''), next = (await iso(5)).replaceAll('-', '');
  writeFileSync(ofx, Buffer.from(`<OFX><STMTTRN><DTPOSTED>${day}<TRNAMT>-45.00<FITID>a<MEMO>IFOOD</STMTTRN><STMTTRN><DTPOSTED>${next}<TRNAMT>-1200.00<FITID>b<MEMO>Pagto José</STMTTRN></OFX>`, 'latin1'));
  const load = async () => {
    await cmd('Page.setInterceptFileChooserDialog', { enabled: true });
    const got = new Promise((r) => { const old = ws.onmessage; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Page.fileChooserOpened') { ws.onmessage = old; r(d.params.backendNodeId); } else old(m); }; });
    await click('[data-act=tab][data-id=extrato]'); await click('[data-act=import]');
    await cmd('Runtime.evaluate', { expression: `document.querySelector('form').requestSubmit()`, userGesture: true });
    const node = await Promise.race([got, wait(4000)]); assert.ok(node, 'seletor de arquivo abriu');
    await cmd('DOM.setFileInputFiles', { files: [ofx], backendNodeId: node }); await wait(400);
  };
  await load(); assert.match(await js(`sheet.textContent`), /1 novos, 1 em dúvida/); assert.match(await js(`sheet.textContent`), /José/); await shot('4-importar.png');
  await fill({}); st = await state(); assert.ok(st.tx.find((t) => t.desc === 'Pagto José').billId, 'aluguel conciliado');
  await load(); assert.match(await js(`sheet.textContent`), /0 novos, 1 em dúvida, 1 já/); await click('[data-act=close]'); await shot('5-extrato.png');
  await click('[data-act=tab][data-id=planos]'); await click('[data-act=budget]'); await fill({ cat: 'mercado', v: '600' });
  await click('[data-act=goalnew]'); await fill({ name: 'Viagem', target: '2000', saved: '100' });
  await click('[data-act=goal]'); await fill({ kind: '+', v: '150' }); assert.equal((await state()).goals[0].saved, 25000); await shot('6-planos.png');
  await click('[data-act=tab][data-id=contas]'); await shot('7-contas.png');
  // Senha, nuvem, conflito e recuperação
  const rawStore = await js('JSON.stringify(Object.entries(localStorage))'); assert.ok(!/Aluguel|notebook|Viagem/.test(rawStore), 'nada legível no aparelho');
  const cloudOn = async (r) => { await click('[data-act=tab][data-id=hoje]'); await click('[data-act=settings]'); await shot('9-ajustes.png'); await click('[data-act=cloudform]'); await fill({ repo: r, token: 'chave-teste' }); };
  await cloudOn('eu/publico'); await until("/público/.test(document.querySelector('.err')?.textContent)"); assert.equal(repo.puts, 0); await click('[data-act=close]');
  await cloudOn('eu/folga-dados'); await until("/ligada/.test(document.querySelector('#toast').textContent)"); assert.equal(repo.puts, 1);
  assert.ok(!/Aluguel|notebook/.test(atob(repo.content)), 'nada legível na nuvem'); assert.ok(!(await js('JSON.stringify(Object.entries(localStorage))')).includes('chave-teste'), 'chave do GitHub cifrada');
  await click('[data-act=add]'); await fill({ q: 'padaria 12' }); await fill({}); for (let i = 0; i < 30 && repo.puts < 2; i++) await wait(150); assert.equal(repo.puts, 2, 'envia sozinho');
  // Outro aparelho grava na nuvem
  const other = async (desc, pass = PASS) => { const e = JSON.parse(atob(repo.content)), k = await vault.openKey(pass, e), o = await vault.unseal(k, e); o.tx.push({ ...o.tx[0], id: 'o' + desc, desc, cents: -100 }); repo.content = btoa(JSON.stringify(await vault.seal(k, o))); repo.sha = 'sha' + ++repo.n; };
  await wait(400); await other('vindodooutro'); await click('[data-act=settings]'); await js("document.querySelector('[data-act=close]').click()"); await js("dispatchEvent(new Event('online'))"); await until("/atualizados/.test(document.querySelector('#toast').textContent)");
  assert.ok((await state()).tx.some((t) => t.desc === 'vindodooutro'), 'recebe do outro aparelho');
  errors.length = 0; await other('remoto'); await click('[data-act=add]'); await fill({ q: 'localsozinho 7' }); await fill({}); await until("/Duas versões/.test(document.querySelector('#main').textContent)"); await shot('10-conflito.png');
  await click('[data-act=uselocal]'); await wait(600); let cl = JSON.parse(atob(repo.content)); cl = await vault.unseal(await vault.openKey(PASS, cl), cl); assert.ok(cl.tx.some((t) => t.desc === 'localsozinho') && !cl.tx.some((t) => t.desc === 'remoto'), 'escolha local vale');
  // Trocar senha, travar, destravar
  await click('[data-act=settings]'); await click('[data-act=passform]'); const P2 = 'outra frase comprida'; await fill({ cur: P1, pass: P2, pass2: P2 }); await until("/Senha trocada/.test(document.querySelector('#toast').textContent)"); PASS = P2; await state(); for (let i = 0; i < 30; i++) { if (JSON.parse(atob(repo.content)).salt === await js("JSON.parse(localStorage.getItem('folga-v2')).salt")) break; await wait(150); }
  await click('[data-act=settings]'); await click('[data-act=lock]'); await until("/Travado/.test(document.querySelector('#main').textContent)"); await shot('11-travado.png'); assert.ok(!(await js('document.body.innerText')).includes('Aluguel'));
  await fill({ pass: P1 }); await until("/incorreta/.test(document.querySelector('.err').textContent)"); await fill({ pass: P2 }); await until("!!document.querySelector('.accs')");
  // Celular perdido: apaga tudo e recupera
  await js('localStorage.clear(); location.reload()'); await until("!!document.querySelector('[data-act=cloudin]')"); await click('[data-act=cloudin]');
  await js("sheet.querySelector('form').dataset.x=1"); const inSheet = async (o) => js("for(const [k,v] of Object.entries(" + JSON.stringify(o) + "))sheet.querySelector('[name='+k+']').value=v; sheet.querySelector('form').requestSubmit()");
  await inSheet({ repo: 'eu/folga-dados', token: 'chave-teste', pass: P2 }); await until("/recuperados/.test(document.querySelector('#toast').textContent)"); assert.ok((await state()).tx.some((t) => t.desc === 'localsozinho'), 'recuperou tudo');
  // Versão antiga sem senha é migrada e o texto aberto some
  const plainState = await state(); await js("localStorage.clear(); localStorage.setItem('folga-v1'," + JSON.stringify(JSON.stringify(plainState)) + "); location.reload()"); await until("/Proteja/.test(document.querySelector('#main').textContent)"); await fill({ pass: P2, pass2: P2 }); await until("!!document.querySelector('.accs')"); assert.equal(await js("localStorage.getItem('folga-v1')"), null); assert.deepEqual(await state(), plainState);
  // Backup cifrado volta com a senha
  const bkp = path.join(out, 'b.json'); writeFileSync(bkp, JSON.stringify(await vault.seal(await vault.newKey('senha do backup'), plainState)));
  await js('localStorage.clear(); location.reload()'); await until("!!document.querySelector('[data-act=restore]')"); await cmd('Page.setInterceptFileChooserDialog', { enabled: true });
  const chooser = new Promise((r) => ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method === 'Page.fileChooserOpened') r(d.params.backendNodeId); }));
  await cmd('Runtime.evaluate', { expression: "document.querySelector('[data-act=restore]').click()", userGesture: true }); await cmd('DOM.setFileInputFiles', { files: [bkp], backendNodeId: await chooser }); await until('sheet.open');
  await inSheet({ pass: 'errada errada' }); await until("/incorreta/.test(sheet.querySelector('.err').textContent)"); await inSheet({ pass: 'senha do backup' }); await until("!!document.querySelector('.accs')"); PASS = 'senha do backup'; assert.deepEqual(await state(), plainState);
  // Aviso de instalação no iPhone
  await cmd('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }); const keep = await js("localStorage.getItem('folga-v2')"); await js('localStorage.clear(); location.reload()'); await until("/Instale primeiro/.test(document.querySelector('#main').textContent)"); await js("localStorage.setItem('folga-v2'," + JSON.stringify(keep) + "); location.reload()"); await until("/Travado/.test(document.querySelector('#main').textContent)"); await fill({ pass: PASS }); await until("!!document.querySelector('.accs')");
  errors.splice(0, errors.length, ...errors.filter((e) => !/api\.github\.com/.test(e)));
  for (const w of [320, 390]) { await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: true }); for (const t of ['hoje', 'extrato', 'contas', 'planos']) { await click(`[data-act=tab][data-id=${t}]`); assert.ok(await js('document.documentElement.scrollWidth<=innerWidth'), `${t} cabe em ${w}px`); } }
  await cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await click('[data-act=tab][data-id=hoje]'); await shot('8-escuro.png');
  assert.ok(await js('navigator.serviceWorker.ready.then(()=>true)')); srv.kill(); await wait(400);
  await cmd('Page.reload'); await until("/Travado/.test(document.querySelector('#main')?.textContent)"); await fill({ pass: PASS }); await until("!!document.querySelector('.accs')"); assert.ok(await js(`!!document.querySelector('#curve')`), 'abre offline com os dados');
  assert.deepEqual(errors, []);
  console.log('E2E OK');
} finally { srv.kill(); ch.kill(); }
