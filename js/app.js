import * as C from './core.js';
import * as V from './vault.js';
import { sync, github } from './sync.js';

const KEY = 'folga-v2', OLD = 'folga-v1', META = 'folga-sync', $ = (q, el = document) => el.querySelector(q);
const COLORS = { mercado: '#2b7a8c', comida: '#c8483b', casa: '#1d4f9f', transporte: '#8a5a33', saude: '#17805a', estudo: '#6b4fa0', lazer: '#d08a00', assinaturas: '#a0417e', compras: '#b06a2c', outros: '#6f7f93', receita: '#17805a', transf: '#8d9aab', metas: '#d08a00' };
const ICON = {
  hoje: '<path d="M3 16c4 0 5-9 9-9s4 6 9 6M3 21h18"/>', extrato: '<path d="M5 6h14M5 12h14M5 18h9"/>', contas: '<path d="M5 5h14v15H5zM5 10h14M9 3v4M15 3v4"/>',
  planos: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>', add: '<path d="M12 4v16M4 12h16"/>', ajustes: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>',
  x: '<path d="M5 5l14 14M19 5L5 19"/>', prev: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (c) => fmt.format(c / 100);
const raw = (c) => (c / 100).toFixed(2).replace('.', ',');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dm = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
const monthName = (m) => new Date(m + '-15T12:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

let s = null, broken = false, tab = 'hoje', month = today().slice(0, 7), query = '', undoSnap = null, staged = null;
// O estado só existe decifrado na memória, enquanto o app está destravado.
let key = null, box = null, legacy = null, ver = 0, queue = Promise.resolve(), cloud = null, cloudMsg = '', conflict = null, installOk = false;
const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
{
  const v = localStorage.getItem(KEY), o = localStorage.getItem(OLD);
  if (v) { box = readJSON(KEY); if (!V.isEnvelope(box)) { box = null; broken = true; } } else if (o) { legacy = readJSON(OLD); if (!C.validBackup(legacy)) { legacy = null; broken = true; } }
}
let meta = readJSON(META) || {};
const setMeta = (m) => { meta = { ...meta, ...m }; localStorage.setItem(META, JSON.stringify(meta)); };

// Gravações em fila: a última versão sempre vence.
function save() {
  const text = JSON.stringify(s), k = key; ver++;
  queue = queue.then(async () => {
    const env = await V.seal(k, JSON.parse(text));
    localStorage.setItem(KEY, JSON.stringify(env)); box = env;
    if (meta.env) setMeta({ dirty: true });
    soon();
  }).catch(() => toast('Não deu para salvar: o armazenamento está cheio ou bloqueado. Faça um backup agora.'));
  return queue;
}
const snap = () => { undoSnap = JSON.stringify(s); };
async function commit(msg, undo) { close(); render(); if (msg) toast(msg, undo); await save(); }

let syncTimer, syncing = null;
const soon = () => { clearTimeout(syncTimer); if (cloud) syncTimer = setTimeout(doSync, 1500); };
function doSync() { return (syncing ||= runSync().finally(() => { syncing = null; })); }
async function runSync() {
  if (!cloud || !key || !s || conflict) return;
  const me = key;
  try {
    await queue; let at = ver;
    const r = await sync(cloud, meta, async () => { at = ver; return V.seal(key, s); }, (iv) => setMeta({ sentIv: iv }));
    if (key !== me) return;
    if (r.action === 'pushed') { setMeta({ sha: r.sha, dirty: ver !== at, at: Date.now() }); if (ver !== at) soon(); }
    if (r.action === 'same') setMeta({ sha: r.sha, at: Date.now() });
    if (r.action === 'pull') { if (ver !== at) { soon(); return; } if (!V.isEnvelope(r.env)) throw new Error('O arquivo na nuvem não é do Folga.'); if (sheet.open) { cloudMsg = 'Há uma versão mais nova na nuvem.'; syncTimer = setTimeout(doSync, 5000); return; } await adopt(r, at); }
    if (r.action === 'conflict') { if (!V.isEnvelope(r.env)) throw new Error('O arquivo na nuvem não é do Folga.'); conflict = r; render(); }
    cloudMsg = '';
  } catch (e) { cloudMsg = e.message; }
  const b = $('#cloud'); if (b) b.textContent = cloudText();
}
// Troca os dados daqui pelos da nuvem. Se a senha de lá for outra, pede essa senha.
async function adopt(r, at) {
  if (r.env.salt !== key.salt) { conflict = { ...r, pull: true }; render(); return; }
  const o = await V.unseal(key, r.env); if (!C.validBackup(o)) throw new Error('A cópia na nuvem está inválida.');
  if (at !== undefined && ver !== at) { soon(); return; }
  localStorage.setItem(KEY, JSON.stringify(r.env)); box = r.env; s = o; undoSnap = null; conflict = null;
  setMeta({ sha: r.sha, dirty: false, at: Date.now() }); render(); toast('Dados atualizados pela nuvem');
}
const cloudText = () => cloudMsg || (conflict ? 'Esperando sua escolha.' : meta.dirty ? 'Enviando alterações.' : meta.at ? 'Em dia desde ' + new Date(meta.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + '.' : 'Conectando.');
async function linkCloud(repo, token) { const env = await V.seal(key, { repo, token }); cloud = github(repo, token); setMeta({ env }); }
async function unlocked(k, o) {
  key = k; s = o; cloud = null; cloudMsg = ''; conflict = null;
  if (meta.env) try { const c = await V.unseal(k, meta.env); cloud = github(c.repo, c.token); } catch { cloudMsg = 'Conecte a nuvem de novo em Ajustes.'; }
  close(); render(); soon();
}
async function lock() {
  if (!key) return;
  clearTimeout(syncTimer); await queue; s = key = cloud = undoSnap = staged = conflict = null; query = ''; sheet.innerHTML = ''; $('#toast').innerHTML = ''; close(); render();
}
let timer;
function toast(msg, undo) {
  $('#toast').innerHTML = `<div><span>${esc(msg)}</span>${undo ? '<button data-act="undo">Desfazer</button>' : ''}</div>`;
  clearTimeout(timer); timer = setTimeout(() => { $('#toast').innerHTML = ''; }, 6000);
}
const sheet = $('#sheet');
function open(title, body) {
  sheet.innerHTML = `<div class="head"><h2 id="st">${esc(title)}</h2><button class="icon" data-act="close" aria-label="Fechar">${svg('x')}</button></div>${body}`;
  sheet.setAttribute('aria-labelledby', 'st'); if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0;
}
const close = () => { if (sheet.open) sheet.close(); staged = null; };
const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const money = (label, name, cents, req = 'required') => field(label, name, cents == null ? '' : raw(cents), `inputmode="decimal" autocomplete="off" placeholder="0,00" ${req}`);
const select = (label, name, opts, cur) => `<label>${label}<select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const form = (act, body, btn, extra = '') => `<form data-form="${act}" class="stack" novalidate>${body}<p class="err" role="alert"></p><button class="btn main">${btn}</button>${extra}</form>`;
const catOpts = Object.entries(C.CATS), spendCats = catOpts.filter(([k]) => !C.NOT_SPENDING.includes(k));
const accOpts = () => s.accounts.map((a) => [a.id, a.name]);
const placeOpts = () => [...s.accounts.map((a) => ['acc:' + a.id, a.name]), ...s.cards.map((c) => ['card:' + c.id, 'Cartão ' + c.name])];
const place = (t) => (t.card ? s.cards : s.accounts).find((x) => x.id === (t.card || t.acc))?.name || '';

const txItem = (t) => `<li><button class="item" data-act="tx" data-id="${esc(t.id)}"><i class="dot" style="background:${COLORS[t.cat]}"></i><span class="t"><b>${esc(t.desc)}${t.parts ? ` ${+t.part}/${+t.parts}` : ''}</b><span class="soft small">${C.CATS[t.cat]}, ${esc(place(t))}</span></span><span class="v ${t.cents > 0 ? 'green' : ''}">${brl(t.cents)}</span></button></li>`;
const pendItem = (p) => {
  const late = p.date < today(), verb = p.cents > 0 ? 'Recebi' : 'Paguei';
  return `<li class="item"><button class="t" data-act="${p.kind === 'bill' ? 'bill' : 'card'}" data-id="${esc(p.id)}" style="text-align:left;min-height:44px"><b>${esc(p.desc)}</b><span class="small ${late ? 'red' : 'soft'}">${late ? 'Atrasada desde ' : p.date === today() ? 'Hoje, ' : ''}${dm(p.date)}</span></button><span class="v ${p.cents > 0 ? 'green' : ''}">${brl(p.cents)}</span><button class="btn mini" data-act="pay" data-kind="${p.kind}" data-id="${esc(p.id)}" data-m="${p.month}" aria-label="${verb} ${esc(p.desc)}">${verb}</button></li>`;
};

function scale(p) {
  const vs = p.points.map((x) => x.cents), hi = Math.max(...vs, 1), lo = Math.min(...vs, 0);
  return { vs, X: (i) => i / (vs.length - 1) * 340, Y: (v) => 8 + (1 - (v - lo) / (hi - lo)) * 104 };
}
function curve(p) {
  const { vs, X, Y } = scale(p), line = vs.map((v, i) => (i ? `H${X(i).toFixed(1)}V${Y(v).toFixed(1)}` : `M0 ${Y(v).toFixed(1)}`)).join('');
  const k = p.points.findIndex((x) => x.date === p.low.date), vec = 'vector-effect="non-scaling-stroke"';
  return `<svg id="curve" viewBox="0 0 340 120" preserveAspectRatio="none" role="img" aria-label="Saldo previsto para 30 dias. Menor valor: ${brl(p.low.cents)} em ${dm(p.low.date)}"><path d="${line}V${Y(0)}H0Z" fill="#fff" opacity=".12"/><path d="M0 ${Y(0)}H340" stroke="#fff" opacity=".4" stroke-dasharray="3 5" ${vec}/><path d="${line}" fill="none" stroke="#fff" stroke-width="2.5" ${vec}/><path id="cur" d="M${X(k)} 0V120" stroke="#ffc845" stroke-width="2" ${vec}/><path id="pt" d="M${X(k)} ${Y(p.low.cents)}h.01" stroke="#ffc845" stroke-width="12" stroke-linecap="round" ${vec}/></svg>`;
}
function bindCurve(p) {
  const el = $('#curve'); if (!el) return;
  const { vs, X, Y } = scale(p);
  const move = (e) => {
    const r = el.getBoundingClientRect(), i = Math.max(0, Math.min(vs.length - 1, Math.round((e.clientX - r.left) / r.width * (vs.length - 1))));
    $('#cur').setAttribute('d', `M${X(i)} 0V120`); $('#pt').setAttribute('d', `M${X(i)} ${Y(vs[i])}h.01`);
    $('.read').textContent = `${dm(p.points[i].date)}: ${brl(vs[i])}`;
  };
  el.addEventListener('pointerdown', move); el.addEventListener('pointermove', move);
}

const views = {
  hoje() {
    const t = today(), p = C.project(s, t, 30), neg = p.low.cents < 0, pend = C.pending(s, C.addDays(t, 14));
    const days = Math.max(1, C.diffDays(t, p.low.date)), sp = C.spending(s, t.slice(0, 7)), cats = Object.entries(sp.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const stale = !cloud && s.tx.length > 10 && (!s.backupAt || C.diffDays(s.backupAt, t) > 30);
    setTimeout(() => bindCurve(p));
    return `<section class="hero"><div class="row"><h1>${neg ? 'Vai faltar' : 'Sua folga'}</h1><button class="icon" data-act="settings" aria-label="Ajustes">${svg('ajustes')}</button></div>
    <div class="big">${brl(Math.abs(p.low.cents))}</div><p>${neg ? `O pior dia é ${dm(p.low.date)}. Adie ou corte algo até lá.` : days > 1 ? `Dá para gastar até ${brl(Math.floor(p.low.cents / days))} por dia até ${dm(p.low.date)}, com as contas previstas pagas.` : 'É o que sobra com as contas dos próximos 30 dias previstas.'}</p>
    ${curve(p)}<div class="read">Ponto mais apertado: ${dm(p.low.date)}</div></section>
    <h2 class="wrap">Contas e cartões</h2><div class="accs">${s.accounts.map((a) => `<button data-act="acc" data-id="${esc(a.id)}"><span class="small soft">${esc(a.name)}</span><b>${brl(C.balance(s, a.id, t))}</b></button>`).join('')}${s.cards.map((c) => { const m = C.invoiceMonth(t, c); return `<button data-act="card" data-id="${esc(c.id)}"><span class="small soft">Fatura ${esc(c.name)}, ${dm(C.dueDate(m, c.due))}</span><b>${brl(C.invoiceLeft(s, c.id, m))}</b></button>`; }).join('')}<button data-act="newplace"><b>Adicionar</b><span class="small soft">Conta ou cartão</span></button></div>
    <div class="wrap">${stale ? '<div class="note">Seus dados estão só neste aparelho. <button class="btn mini" data-act="settings">Ligar a cópia na nuvem</button></div>' : ''}
    <h2>Próximas contas</h2>${pend.length ? `<ul class="list">${pend.map(pendItem).join('')}</ul>` : '<p class="soft">Nada para pagar nos próximos 14 dias. Cadastre salário e contas fixas na aba Contas.</p>'}
    <h2>Gastos do mês: ${brl(sp.total)}</h2>${cats.length ? cats.map(([k, v]) => `<div class="item"><span class="t">${C.CATS[k]}<div class="bar"><i style="width:${v / cats[0][1] * 100}%;background:${COLORS[k]}"></i></div></span><span class="v">${brl(v)}</span></div>`).join('') : '<p class="soft">Toque no + e escreva algo como “mercado 80”.</p>'}</div>`;
  },
  extrato() {
    const xs = s.tx.filter((t) => t.date.startsWith(month) && (!query || C.plain(`${t.desc} ${C.CATS[t.cat]} ${place(t)}`).includes(C.plain(query)))).sort((a, b) => b.date.localeCompare(a.date));
    let last = '';
    return `<div class="top"><h1>Extrato</h1><div class="month"><button class="icon" data-act="prev" aria-label="Mês anterior">${svg('prev')}</button><span>${monthName(month)}</span><button class="icon" data-act="next" aria-label="Próximo mês">${svg('next')}</button></div></div>
    <div class="wrap stack"><input id="q" type="search" placeholder="Buscar" aria-label="Buscar no extrato" value="${esc(query)}"><button class="btn" data-act="import">Importar extrato do banco</button></div>
    <div class="wrap">${xs.length ? `<ul class="list">${xs.map((t) => { const h = t.date !== last ? `<li class="day">${dm(t.date)}</li>` : ''; last = t.date; return h + txItem(t); }).join('')}</ul>` : '<p class="soft" style="padding-top:20px">Nenhum lançamento aqui. Importe um extrato ou toque no +.</p>'}</div>`;
  },
  contas() {
    const p = C.pending(s, C.addDays(today(), 45)), sum = (f) => p.filter(f).reduce((n, x) => n + x.cents, 0);
    return `<div class="top"><h1>Contas</h1><button class="btn mini" data-act="bill">Nova conta</button></div><div class="wrap">
    <p class="soft">Em 45 dias saem ${brl(Math.abs(sum((x) => x.cents < 0)))} e entram ${brl(sum((x) => x.cents > 0))}.</p>
    ${p.length ? `<ul class="list">${p.map(pendItem).join('')}</ul>` : '<p style="margin-top:16px">Cadastre aluguel, luz, internet e também o salário. É com isso que a folga é calculada.</p>'}
    ${s.bills.length ? `<h2>Cadastradas</h2><ul class="list">${s.bills.map((b) => `<li><button class="item" data-act="bill" data-id="${esc(b.id)}"><span class="t"><b>${esc(b.desc)}</b><span class="soft small">${b.end === b.start ? 'Uma vez' : 'Todo mês'}, dia ${b.day}</span></span><span class="v ${b.cents > 0 ? 'green' : ''}">${brl(b.cents)}</span></button></li>`).join('')}</ul>` : ''}</div>`;
  },
  planos() {
    const m = today().slice(0, 7), sp = C.spending(s, m).byCat, rep = C.findRepeats(s).filter(([, t]) => C.diffDays(t.date, today()) <= 45), subs = C.findSubs(s, today());
    const b = Object.entries(s.budgets).filter(([k]) => C.CATS[k]);
    return `<div class="top"><h1>Planos</h1></div><div class="wrap"><h2>Limites de ${monthName(m)}</h2>
    ${b.map(([k, v]) => { const used = sp[k] || 0; return `<button class="item" data-act="budget" data-id="${k}"><span class="t">${C.CATS[k]}<span class="bar" style="display:block"><i style="width:${Math.max(0, Math.min(100, used / v * 100))}%;background:${used > v ? 'var(--red)' : COLORS[k]}"></i></span><span class="small ${used > v ? 'red' : 'soft'}">${used > v ? `Passou ${brl(used - v)}` : `Restam ${brl(v - used)}`}</span></span><span class="v">${brl(v)}</span></button>`; }).join('')}<button class="btn" data-act="budget">Definir limite</button>
    <h2>Metas</h2>${s.goals.map((g) => `<button class="item" data-act="goal" data-id="${esc(g.id)}"><span class="t"><b>${esc(g.name)}</b><span class="bar" style="display:block"><i style="width:${Math.min(100, g.saved / g.target * 100)}%;background:${COLORS.metas}"></i></span><span class="soft small">${brl(g.saved)} de ${brl(g.target)}</span></span></button>`).join('')}<button class="btn" data-act="goalnew">Nova meta</button>
    <h2>Vale conferir</h2>${rep.map(([, t]) => `<div class="note">${esc(t.desc)} aparece duas vezes por ${brl(-t.cents)} perto de ${dm(t.date)}. <button class="btn mini" data-act="tx" data-id="${esc(t.id)}">Ver</button></div>`).join('')}${subs.length ? `<p style="margin-top:12px">Cobranças que se repetem todo mês, total de ${brl(subs.reduce((n, x) => n + x.cents, 0))}:</p><ul class="list">${subs.map((x) => `<li class="item"><span class="t"><b>${esc(x.desc)}</b></span><span class="v">${brl(x.cents)}</span></li>`).join('')}</ul>` : ''}${!rep.length && !subs.length ? '<p class="soft">Cobranças repetidas e assinaturas aparecem aqui. Para achar assinaturas, importe pelo menos três meses de extrato.</p>' : ''}</div>`;
  },
};

const passFields = (label = 'Crie uma senha') => field(label, 'pass', '', 'type="password" autocomplete="new-password" minlength="10" required') + field('Repita a senha', 'pass2', '', 'type="password" autocomplete="new-password" required') + '<p class="small soft">Pelo menos 10 caracteres. Uma frase funciona bem. Sem a senha ninguém abre seus dados, nem você: guarde no gerenciador de senhas do celular.</p>';
const askPass = (label = 'Senha') => field(label, 'pass', '', 'type="password" autocomplete="current-password" required');
const gate = (title, sub, body) => '<section class="hero" style="padding-bottom:28px"><h1>Folga</h1><div class="big" style="font-size:40px">' + title + '</div><p style="margin-top:12px">' + sub + '</p></section><div class="wrap" style="padding-top:20px">' + body + '</div>';
const iosTab = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) && !navigator.standalone;
function locked() {
  if (box) return gate('Travado', 'Digite sua senha para ver seus dados.', form('unlock', '<input type="text" name="username" autocomplete="username" value="Folga" hidden>' + askPass(), 'Destravar', '<button type="button" class="btn" data-act="rescue">Baixar cópia cifrada</button><button type="button" class="btn" data-act="cloudin">Recuperar da nuvem</button>'));
  if (legacy) return gate('Proteja seus dados', 'Seus dados atuais estão sem senha. Crie uma para cifrá-los.', form('protect', passFields(), 'Proteger'));
  if (iosTab() && !installOk) return gate('Instale primeiro', 'No iPhone, o app da tela inicial guarda os dados separado do Safari.', '<div class="stack"><p>1. Toque em Compartilhar.<br>2. Escolha Adicionar à Tela de Início.<br>3. Abra o Folga pelo ícone novo e cadastre lá.</p><button class="btn" data-act="installok">Usar no Safari mesmo assim</button></div>');
  return null;
}
function render() {
  const nav = $('#nav');
  if (!s) {
    nav.hidden = true;
    const g = locked(); if (g) { $('#main').innerHTML = g; return; }
    $('#main').innerHTML = `<section class="hero" style="padding-bottom:28px"><h1>Folga</h1><div class="big" style="font-size:40px">Quanto dá para gastar de verdade</div><p style="margin-top:12px">O saldo menos tudo que já está prometido: contas, faturas e parcelas.</p></section><div class="wrap" style="padding-top:20px">${broken ? '<div class="note" style="margin-bottom:16px">Os dados salvos não puderam ser lidos. Baixe uma cópia antes de recomeçar, porque começar de novo os substitui. <button class="btn mini" data-act="rescue">Baixar cópia</button></div>' : ''}${form('start', field('Nome da sua conta principal', 'name', '', 'placeholder="Ex.: Nubank" required') + money('Saldo de agora', 'bal') + passFields(), 'Começar')}<p class="soft small" style="margin:16px 0">Tudo fica cifrado com a sua senha.</p><div class="stack"><button class="btn" data-act="cloudin">Recuperar da nuvem</button><button class="btn" data-act="restore">Restaurar backup</button></div></div>`;
    return;
  }
  if (conflict) { nav.hidden = true; close(); $('#main').innerHTML = conflictView(); return; }
  $('#main').innerHTML = views[tab]();
  nav.hidden = false;
  nav.innerHTML = [['hoje', 'Hoje'], ['extrato', 'Extrato'], ['add', 'Lançar'], ['contas', 'Contas'], ['planos', 'Planos']].map(([k, n]) => k === 'add' ? `<button class="add" data-act="add" aria-label="Lançar">${svg('add')}</button>` : `<button data-act="tab" data-id="${k}" ${k === tab ? 'aria-current="page"' : ''}>${svg(k)}${n}</button>`).join('');
}

const conflictView = () => conflict.pull
  ? gate('A senha mudou', 'A senha foi trocada em outro aparelho. Digite a senha nova para continuar.', form('usecloud', askPass('Senha nova'), 'Continuar'))
  : gate('Duas versões', 'Este aparelho e a nuvem mudaram separadamente. Escolha qual vale. A outra é baixada antes, como backup cifrado.', form('usecloud', conflict.env.salt === key.salt ? '' : askPass('Senha da cópia na nuvem'), 'Usar a versão da nuvem', '<button type="button" class="btn" data-act="uselocal">Usar a deste aparelho</button>'));
const cloudForm = (extra = '') => '<ol class="small" style="padding-left:20px"><li>Crie um repositório <b>privado</b> no GitHub, por exemplo folga-dados.</li><li>Em Settings, Developer settings, Fine-grained tokens, crie uma chave só para esse repositório, com Contents em Read and write.</li><li>Cole os dois aqui.</li></ol>' + field('Repositório', 'repo', '', 'placeholder="usuario/folga-dados" autocapitalize="off" autocomplete="off" required') + field('Chave', 'token', '', 'type="password" autocomplete="off" required') + extra;
const kindSeg = (a, b, second) => `<div class="seg" role="radiogroup" aria-label="Tipo"><label><input type="radio" name="kind" value="${a[0]}" ${second ? '' : 'checked'}><span>${a[1]}</span></label><label><input type="radio" name="kind" value="${b[0]}" ${second ? 'checked' : ''}><span>${b[1]}</span></label></div>`;
const hid = (n, v) => `<input type="hidden" name="${n}" value="${esc(v)}">`;
function txForm(t = {}) {
  open(t.id ? 'Editar lançamento' : 'Lançar', form('tx', `${hid('id', t.id)}${kindSeg(['-', 'Gasto'], ['+', 'Entrada'], t.cents > 0)}
  ${money('Valor', 'cents', t.cents == null ? null : Math.abs(t.cents))}${field('Descrição', 'desc', t.desc, 'required')}
  <div class="two">${field('Data', 'date', t.date || today(), 'type="date" required')}${select('Categoria', 'cat', catOpts, t.cat || 'outros')}</div>
  <div class="two">${select('Onde', 'place', placeOpts(), t.card ? 'card:' + t.card : 'acc:' + (t.acc || s.accounts[0].id))}${t.id ? '' : field('Parcelas (cartão)', 'n', t.n || 1, 'type="number" min="1" max="48" inputmode="numeric"')}</div>`, 'Salvar',
  t.id ? `<div class="two"><button type="button" class="btn danger" data-act="deltx" data-id="${esc(t.id)}">Apagar</button>${t.group ? `<button type="button" class="btn danger" data-act="delgroup" data-id="${esc(t.group)}">Apagar todas</button>` : ''}</div>` : ''));
}
const cardForm = (c = {}) => form('card', `${hid('id', c.id)}${field('Nome', 'name', c.name, 'placeholder="Ex.: Nubank" required')}<div class="two">${field('Dia do fechamento', 'close', c.close, 'type="number" min="1" max="31" required')}${field('Dia do vencimento', 'due', c.due, 'type="number" min="1" max="31" required')}</div>${c.id ? '' : money('Fatura em aberto hoje (opcional)', 'openv', null, '')}`, 'Salvar cartão', c.id ? '' : '<p class="small soft">Se for importar a fatura, deixe esse valor vazio para não contar duas vezes.</p>');
function cardSheet(c) {
  const t = today(), ms = [...new Set([C.invoiceMonth(t, c), ...s.tx.filter((x) => x.card === c.id).map((x) => x.invoice)])].filter((m) => C.dueDate(m, c.due) >= c.since).sort();
  open('Cartão ' + c.name, `<ul class="list">${ms.map((m) => { const left = C.invoiceLeft(s, c.id, m), tot = C.invoiceTotal(s, c.id, m); return `<li class="item"><span class="t"><b>Fatura de ${dm(C.dueDate(m, c.due))}</b><span class="soft small">Total ${brl(tot)}</span></span><span class="v">${left > 0 ? brl(left) : tot > 0 ? 'Paga' : 'Vazia'}</span>${left > 0 ? `<button class="btn mini" data-act="pay" data-kind="invoice" data-id="${esc(c.id)}" data-m="${m}">Paguei</button>` : ''}</li>`; }).join('')}</ul><h2>Dados do cartão</h2>${cardForm(c)}`);
}
function previewImport() {
  const { plan } = staged, n = (k) => plan.filter((p) => p.state === k).length;
  open('Conferir importação', form('import', `<p>${n('new')} novos, ${n('maybe')} em dúvida, ${n('dup')} já importados.</p>${n('maybe') ? '<p class="small soft">Os em dúvida vêm desmarcados: parecem repetir um lançamento seu ou um pagamento de fatura.</p>' : ''}<ul class="list">${plan.map((p, i) => p.state === 'dup' ? '' : `<li><label class="item"><input type="checkbox" name="i" value="${i}" ${p.state === 'new' ? 'checked' : ''}><span class="t"><b>${esc(p.tx.desc)}</b><span class="soft small">${dm(p.tx.date)}, ${p.state === 'maybe' ? 'em dúvida' : C.CATS[p.tx.cat]}</span></span><span class="v">${brl(p.tx.cents)}</span></label></li>`).join('')}</ul>`, 'Importar marcados'));
}
function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const pick = (accept) => new Promise((ok) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => ok(i.files[0]); i.click(); });
async function readText(f) {
  const b = await f.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

const act = {
  close, undo() { if (undoSnap) { s = JSON.parse(undoSnap); undoSnap = null; commit('Desfeito'); } },
  tab(d) { tab = d.id; render(); scrollTo(0, 0); },
  prev() { month = C.addMonth(month, -1); render(); }, next() { month = C.addMonth(month, 1); render(); },
  add() { open('Lançar', form('quick', '<input class="quick" name="q" aria-label="Escreva o lançamento" placeholder="ifood 32,50 ontem" autocomplete="off" enterkeyhint="next" required><p class="soft small">Também entende “notebook 3.600 em 10x no nubank” e “recebi 500 freela”.</p>', 'Continuar', '<button type="button" class="btn" data-act="txnew">Preencher campos</button>')); $('.quick').focus(); },
  txnew() { txForm(); },
  tx(d) { const t = s.tx.find((x) => x.id === d.id); if (t) txForm(t); },
  deltx(d) {
    snap(); const t = s.tx.find((x) => x.id === d.id), g = t.goal && s.goals.find((x) => x.id === t.goal);
    if (g) g.saved = Math.max(0, g.saved + t.cents);
    s.tx = s.tx.filter((x) => x.id !== d.id); commit('Lançamento apagado', true);
  },
  delgroup(d) { snap(); s.tx = s.tx.filter((x) => x.group !== d.id); commit('Parcelas apagadas', true); },
  bill(d) {
    const b = s.bills.find((x) => x.id === d.id) || {};
    open(b.id ? 'Editar conta' : 'Nova conta', form('bill', `${hid('id', b.id)}${kindSeg(['-', 'A pagar'], ['+', 'A receber'], b.cents > 0)}${field('Descrição', 'desc', b.desc, 'placeholder="Ex.: Aluguel ou Salário" required')}${money('Valor', 'cents', b.cents == null ? null : Math.abs(b.cents))}<div class="two">${field(b.id ? 'Começa em' : 'Próxima data', 'date', b.id ? C.dueDate(b.start, b.day) : today(), 'type="date" required')}${select('Repete', 'rep', [['m', 'Todo mês'], ['1', 'Só uma vez']], b.id && b.end === b.start ? '1' : 'm')}</div>${select('Categoria', 'cat', catOpts, b.cat || 'casa')}`, 'Salvar conta', b.id ? `<button type="button" class="btn danger" data-act="delbill" data-id="${esc(b.id)}">Apagar conta</button>` : ''));
  },
  delbill(d) { snap(); s.bills = s.bills.filter((x) => x.id !== d.id); commit('Conta apagada', true); },
  pay(d) {
    const p = C.pending(s, C.addDays(today(), 1500)).find((x) => x.kind === d.kind && x.id === d.id && x.month === d.m); if (!p) return;
    open(p.cents > 0 ? 'Recebi' : 'Paguei', form('pay', `${hid('kind', p.kind)}${hid('id', p.id)}${hid('m', p.month)}${hid('sign', Math.sign(p.cents))}${hid('cat', p.cat)}${hid('desc', p.desc)}<p>${esc(p.desc)}, ${dm(p.date)}</p>${money('Valor', 'cents', Math.abs(p.cents))}${field('Data', 'date', today(), 'type="date" required')}${select('Conta', 'acc', accOpts(), s.accounts[0].id)}`, 'Confirmar'));
  },
  newplace() { open('Adicionar', '<div class="stack"><button class="btn" data-act="accnew">Conta</button><button class="btn" data-act="cardnew">Cartão de crédito</button></div>'); },
  accnew() { act.acc({}); },
  acc(d) { const a = s.accounts.find((x) => x.id === d.id); open(a ? a.name : 'Nova conta bancária', form('acc', `${hid('id', a?.id)}${field('Nome', 'name', a?.name, 'required')}${money(a ? 'Saldo de agora (corrija se preciso)' : 'Saldo de agora', 'bal', a ? C.balance(s, a.id, today()) : null)}`, 'Salvar')); },
  cardnew() { open('Novo cartão', cardForm()); },
  card(d) { cardSheet(s.cards.find((x) => x.id === d.id)); },
  budget(d) { open('Limite mensal', form('budget', select('Categoria', 'cat', spendCats, d.id) + money('Limite por mês (0 remove)', 'v', s.budgets[d.id] ?? null), 'Salvar limite')); },
  goalnew() { open('Nova meta', form('goal', field('Nome', 'name', '', 'placeholder="Ex.: Viagem" required') + money('Quanto quer juntar', 'target') + money('Já guardado', 'saved', 0), 'Criar meta')); },
  goal(d) { const g = s.goals.find((x) => x.id === d.id); open(g.name, form('save', `${hid('id', g.id)}<p>${brl(g.saved)} de ${brl(g.target)}</p>${kindSeg(['+', 'Guardar'], ['-', 'Resgatar'])}${money('Valor', 'v')}${select('Conta', 'acc', accOpts(), s.accounts[0].id)}`, 'Confirmar', `<button type="button" class="btn danger" data-act="delgoal" data-id="${esc(g.id)}">Apagar meta</button>`)); },
  delgoal(d) { snap(); s.goals = s.goals.filter((x) => x.id !== d.id); commit('Meta apagada', true); },
  import() { open('Importar extrato', form('file', `<p>No app do banco, exporte o extrato em OFX (melhor) ou CSV e escolha o arquivo aqui.</p>${select('Esse extrato é de', 'place', placeOpts(), '')}`, 'Escolher arquivo')); },
  settings() {
    open('Ajustes', '<div class="stack">' + (meta.env && cloud
      ? '<p><b>Cópia na nuvem ligada</b><br><span id="cloud" class="soft small">' + esc(cloudText()) + '</span></p><button class="btn" data-act="syncnow">Sincronizar agora</button><button class="btn" data-act="cloudform">Trocar a chave</button><button class="btn" data-act="cloudoff">Desligar neste aparelho</button>'
      : '<p class="small">Sem a nuvem, perder o celular ou limpar o navegador apaga seus dados. ' + esc(cloudMsg) + '</p><button class="btn main" data-act="cloudform">Ligar cópia na nuvem</button>')
      + '<button class="btn" data-act="lock">Travar agora</button><button class="btn" data-act="passform">Trocar senha</button><button class="btn" data-act="backup">Baixar backup cifrado</button><button class="btn" data-act="restore">Restaurar backup</button></div>');
  },
  lock, installok() { installOk = true; render(); },
  cloudform() { open('Cópia na nuvem', form('cloud', cloudForm(), 'Ligar')); },
  cloudin() { open('Recuperar da nuvem', form('cloudin', cloudForm(askPass('Sua senha do Folga')), 'Recuperar')); },
  async syncnow() { $('#cloud').textContent = 'Sincronizando.'; await doSync(); },
  cloudoff() { clearTimeout(syncTimer); cloud = null; cloudMsg = ''; meta = {}; localStorage.removeItem(META); close(); toast('Nuvem desligada neste aparelho. Apague a chave no GitHub se não for mais usar.'); },
  passform() { open('Trocar senha', form('passwd', askPass('Senha atual') .replace('name="pass"', 'name="cur"') + passFields('Senha nova'), 'Trocar senha')); },
  async uselocal() {
    const c = conflict; download('folga-nuvem-' + today() + '.json', JSON.stringify(c.env)); conflict = null; setMeta({ sha: c.sha, dirty: true }); render(); await doSync();
  },
  async backup() { s.backupAt = today(); const env = await V.seal(key, s); download('folga-' + today() + '.json', JSON.stringify(env)); await commit('Backup baixado'); },
  rescue() { download('folga-recuperado.json', localStorage.getItem(KEY) || localStorage.getItem(OLD) || ''); },
  async restore() {
    const f = await pick('.json,application/json'); if (!f) return;
    let o; try { o = JSON.parse(await f.text()); } catch { /* tratado abaixo */ }
    const enc = V.isEnvelope(o);
    if (!enc && !C.validBackup(o)) { close(); toast('Esse arquivo não é um backup válido do Folga. Nada foi alterado.'); return; }
    open('Restaurar backup', form('restore', enc ? askPass('Senha do backup') : key ? '<p>Esse backup não tem senha. Ele será cifrado com a sua.</p>' : passFields(), 'Restaurar')); staged = { file: o, enc };
  },
};

class Invalid extends Error {}
const need = (v, msg) => { if (!v) throw new Invalid(msg); return v; };
const amt = (v, zero) => { const c = C.parseMoney(v); if (c == null || (!zero && c <= 0)) throw new Invalid('Informe um valor, como 45,90.'); return c; };
const unplace = (p) => { const i = p.indexOf(':'); return { [p.slice(0, i)]: p.slice(i + 1) }; };
const newPass = (f) => { need(V.goodPass(f.pass), 'Use pelo menos 10 caracteres variados.'); need(f.pass === f.pass2, 'As senhas não são iguais.'); return f.pass; };
async function decrypt(pass, env) { try { const k = await V.openKey(pass, env), o = await V.unseal(k, env); return [k, o]; } catch (e) { throw new Invalid(e.message); } }
const friendly = async (p) => { try { return await p(); } catch (e) { throw new Invalid(e.message); } };
const submit = {
  async unlock(f) { const [k, o] = await decrypt(f.pass, box); need(C.validBackup(o), 'Os dados estão danificados. Recupere da nuvem ou de um backup.'); await unlocked(k, o); },
  async protect(f) {
    const k = await V.newKey(newPass(f)), env = await V.seal(k, legacy), back = await V.unseal(k, env);
    need(JSON.stringify(back) === JSON.stringify(legacy), 'A conferência falhou e nada foi alterado.');
    localStorage.setItem(KEY, JSON.stringify(env)); localStorage.removeItem(OLD); box = env; const o = legacy; legacy = null; await unlocked(k, o); toast('Dados protegidos');
  },
  async cloud(f) {
    const repo = f.repo.trim(), token = need(f.token.trim(), 'Cole a chave.');
    await friendly(() => github(repo, token).check());
    const old = meta.env && await V.unseal(key, meta.env).catch(() => null);
    if (!old || old.repo !== repo) { setMeta({ sha: null, sentIv: null, dirty: true, at: 0 }); }
    await linkCloud(repo, token); cloudMsg = ''; close(); await doSync(); if (!conflict) toast(cloudMsg || 'Cópia na nuvem ligada');
  },
  async cloudin(f) {
    const repo = f.repo.trim(), token = need(f.token.trim(), 'Cole a chave.');
    const r = await friendly(async () => { const g = github(repo, token); await g.check(); return g.get(); });
    need(r && V.isEnvelope(r.env), 'Não há cópia do Folga nesse repositório.');
    const [k, o] = await decrypt(f.pass, r.env); need(C.validBackup(o), 'A cópia na nuvem está inválida.');
    // O que havia aqui é baixado antes de ser trocado.
    const had = localStorage.getItem(KEY); if (had && box && had !== JSON.stringify(r.env)) download('folga-anterior-' + today() + '.json', had);
    localStorage.setItem(KEY, JSON.stringify(r.env)); box = r.env; meta = {}; key = k; await linkCloud(repo, token); setMeta({ sha: r.sha, dirty: false, at: Date.now() });
    navigator.storage?.persist?.(); await unlocked(k, o); toast('Dados recuperados');
  },
  async usecloud(f) {
    const c = conflict; let k = key; const o = c.env.salt === key.salt ? await friendly(() => V.unseal(key, c.env)) : ([k] = await decrypt(f.pass, c.env), await V.unseal(k, c.env));
    need(C.validBackup(o), 'A cópia na nuvem está inválida.');
    if (!c.pull) download('folga-aparelho-' + today() + '.json', JSON.stringify(await V.seal(key, s)));
    const link = meta.env && await V.unseal(key, meta.env);
    await queue; key = k; s = o; box = c.env; localStorage.setItem(KEY, JSON.stringify(c.env)); undoSnap = null; conflict = null; ver++;
    if (link) await linkCloud(link.repo, link.token);
    setMeta({ sha: c.sha, dirty: false, at: Date.now() }); render(); toast('Usando a versão da nuvem');
  },
  async passwd(f) {
    await decrypt(f.cur, box); const pass = newPass(f), link = meta.env && await V.unseal(key, meta.env).catch(() => null);
    if (syncing) await syncing; await queue; key = await V.newKey(pass); if (link) await linkCloud(link.repo, link.token); await commit('Senha trocada. Backups antigos continuam com a senha antiga.');
  },
  async restore(f) {
    const { file, enc } = staged; let k = key, o = file;
    if (enc) { const [bk, bo] = await decrypt(f.pass, file); o = bo; k ||= bk; } else if (!k) k = await V.newKey(newPass(f));
    need(C.validBackup(o), 'O backup está inválido. Nada foi alterado.');
    const had = !!s; if (had) snap(); key = k; s = o; await commit('Backup restaurado', had);
  },
  async start(f) { const name = need(f.name.trim(), 'Dê um nome para a conta.'), initial = amt(f.bal, true), pass = newPass(f); key = await V.newKey(pass); s = { v: 1, accounts: [{ id: C.uid(), name, initial, since: today() }], cards: [], tx: [], bills: [], budgets: {}, goals: [], learned: {} }; navigator.storage?.persist?.(); commit('Pronto. Agora cadastre suas contas fixas na aba Contas.'); },
  quick(f) { const t = C.parseQuick(f.q, s, today()); need(t, 'Faltou o valor. Exemplo: mercado 80'); txForm(t); },
  tx(f) {
    const cents = amt(f.cents) * (f.kind === '+' ? 1 : -1), desc = need(f.desc.trim(), 'Escreva uma descrição.'), date = need(f.date, 'Escolha a data.');
    const p = unplace(f.place), card = p.card && s.cards.find((c) => c.id === p.card), old = s.tx.find((t) => t.id === f.id);
    let cat = f.cat; if (!old && !card && cents > 0 && cat === 'outros') cat = 'receita';
    snap();
    if (cat !== 'transf' && cat !== 'metas' && C.guessCat(desc, cents, s.learned) !== cat) s.learned[C.norm(desc)] = cat;
    if (old) {
      const g = old.goal && s.goals.find((x) => x.id === old.goal); if (g) g.saved = Math.max(0, g.saved + old.cents - cents);
      const next = { ...old, cents, desc, date, cat }; delete next.acc; delete next.card; delete next.invoice;
      const same = old.card === p.card && old.date === date;
      s.tx[s.tx.indexOf(old)] = { ...next, ...p, ...(card && { invoice: same ? old.invoice : C.invoiceMonth(date, card) }) };
    } else s.tx.push(...C.makeInstallments({ date, cents, desc, cat, ...p }, card ? Math.max(1, Math.min(48, parseInt(f.n, 10) || 1)) : 1, card));
    commit('Lançamento salvo', true);
  },
  bill(f) {
    const cents = amt(f.cents) * (f.kind === '+' ? 1 : -1), desc = need(f.desc.trim(), 'Escreva uma descrição.'), date = need(f.date, 'Escolha a data.');
    const old = s.bills.find((b) => b.id === f.id), start = date.slice(0, 7), cat = cents > 0 && !C.NOT_SPENDING.includes(f.cat) ? 'receita' : f.cat;
    // Mantém o dia original (31 não vira 28) quando a data não mudou.
    const day = old && date === C.dueDate(old.start, old.day) ? old.day : +date.slice(8);
    const b = { id: old?.id || C.uid(), desc, cents, day, cat, start, ...(f.rep === '1' && { end: start }) };
    snap(); if (old) s.bills[s.bills.indexOf(old)] = b; else s.bills.push(b);
    commit('Conta salva', true);
  },
  pay(f) {
    const cents = amt(f.cents) * +f.sign; need(f.date, 'Escolha a data.'); snap();
    s.tx.push({ id: C.uid(), date: f.date, desc: f.desc, cents, acc: f.acc, cat: f.cat, ...(f.kind === 'bill' ? { billId: f.id, billMonth: f.m } : { pay: { card: f.id, month: f.m } }) });
    commit(+f.sign > 0 ? 'Recebimento salvo' : 'Pagamento salvo', true);
  },
  acc(f) {
    const name = need(f.name.trim(), 'Dê um nome.'), bal = amt(f.bal, true), a = s.accounts.find((x) => x.id === f.id); snap();
    if (a) { a.name = name; a.initial += bal - C.balance(s, a.id, today()); } else s.accounts.push({ id: C.uid(), name, initial: bal, since: today() });
    commit('Conta salva', true);
  },
  card(f) {
    const name = need(f.name.trim(), 'Dê um nome.'), close = +f.close, due = +f.due, ok = (n) => Number.isInteger(n) && n >= 1 && n <= 31;
    need(ok(close) && ok(due), 'Os dias vão de 1 a 31.'); const v = f.openv ? amt(f.openv, true) : 0, old = s.cards.find((c) => c.id === f.id); snap();
    if (old) Object.assign(old, { name, close, due });
    else {
      const c = { id: C.uid(), name, close, due, since: today() }; s.cards.push(c);
      if (v > 0) s.tx.push({ id: C.uid(), date: today(), desc: 'Fatura em aberto', cents: -v, card: c.id, invoice: C.invoiceMonth(today(), c), cat: 'transf' });
    }
    commit('Cartão salvo', true);
  },
  budget(f) { const v = amt(f.v, true); need(v >= 0, 'O limite não pode ser negativo.'); snap(); if (v) s.budgets[f.cat] = v; else delete s.budgets[f.cat]; commit('Limite salvo', true); },
  goal(f) { const name = need(f.name.trim(), 'Dê um nome.'), target = amt(f.target), saved = Math.max(0, amt(f.saved || '0', true)); snap(); s.goals.push({ id: C.uid(), name, target, saved }); commit('Meta criada', true); },
  save(f) {
    const g = s.goals.find((x) => x.id === f.id), v = amt(f.v) * (f.kind === '+' ? 1 : -1); need(g.saved + v >= 0, `Só há ${brl(g.saved)} guardados.`); snap();
    g.saved += v; s.tx.push({ id: C.uid(), date: today(), desc: 'Meta ' + g.name, cents: -v, acc: f.acc, cat: 'metas', goal: g.id }); commit(v > 0 ? 'Valor guardado' : 'Valor resgatado', true);
  },
  async file(f) {
    const file = await pick('*/*'); if (!file) return;
    const text = await readText(file), to = unplace(f.place); let rows;
    try { rows = /<STMTTRN>/i.test(text) ? C.parseOFX(text) : C.parseCSV(text, !!to.card); } catch (e) { throw new Invalid(e.message + ' Tente exportar em OFX.'); }
    need(rows.length, 'O arquivo não tem lançamentos.'); staged = { plan: C.planImport(s, rows, to) }; previewImport();
  },
  import(f, el) {
    const xs = [...el.querySelectorAll('[name=i]:checked')].map((i) => staged.plan[+i.value].tx); need(xs.length, 'Marque pelo menos um lançamento.'); snap();
    for (const t of xs.sort((a, b) => a.date.localeCompare(b.date))) { C.reconcile(s, t); s.tx.push(t); }
    month = xs.at(-1).date.slice(0, 7); tab = 'extrato'; commit(`${xs.length} lançamentos importados`, true);
  },
};

document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) act[b.dataset.act]?.(b.dataset); else if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) close(); });
document.addEventListener('submit', async (e) => {
  e.preventDefault(); const el = e.target, btn = $('.btn.main', el); if (btn.disabled) return; btn.disabled = true;
  try { await submit[el.dataset.form](Object.fromEntries(new FormData(el)), el); } catch (x) { if (!(x instanceof Invalid)) console.error(x); const m = $('.err', el); if (m) m.textContent = x instanceof Invalid ? x.message : 'Algo deu errado. Tente de novo.'; } finally { btn.disabled = false; }
});
document.addEventListener('input', (e) => { if (e.target.id === 'q') { query = e.target.value; const at = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(at, at); } });
// Outra aba salvou: recarrega para não sobrescrever.
addEventListener('storage', (e) => { if (e.key === KEY) location.reload(); });
addEventListener('online', () => soon());
let seenDay = today();
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); if (cloud && meta.dirty) doSync(); } else if (hiddenAt && Date.now() - hiddenAt > 120000) lock(); else soon();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && seenDay !== today()) { seenDay = today(); render(); } });
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
