// Regras de dinheiro. Tudo em centavos inteiros; datas são textos AAAA-MM-DD.
export const CATS = {
  mercado: 'Mercado', comida: 'Comer fora', casa: 'Casa', transporte: 'Transporte', saude: 'Saúde',
  estudo: 'Estudo', lazer: 'Lazer', assinaturas: 'Assinaturas', compras: 'Compras', outros: 'Outros',
  receita: 'Receita', transf: 'Transferência', metas: 'Metas',
};
export const NOT_SPENDING = ['receita', 'transf', 'metas'];
const pad = (n) => String(n).padStart(2, '0');
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
export const plain = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const norm = (s) => plain(s).replace(/[^a-z]+/g, ' ').trim();
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
export const addMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number), k = y * 12 + m - 1 + n;
  return `${Math.floor(k / 12)}-${pad((k % 12) + 1)}`;
};
export const dueDate = (ym, day) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(Math.min(day, lastDay(y, m)))}`; };
export const addMonths = (d, n) => dueDate(addMonth(d.slice(0, 7), n), +d.slice(8));

export function parseMoney(v) {
  let s = String(v ?? '').replace(/R\$|\s/g, '').replace('−', '-');
  if (!/^[+-]?[\d.,]*\d[\d.,]*$/.test(s)) return null;
  const neg = s[0] === '-'; s = s.replace(/^[+-]/, '');
  const i = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const tail = i < 0 ? '' : s.slice(i + 1);
  const mixed = s.includes(',') && s.includes('.');
  const decimal = i >= 0 && (mixed || s[i] === ',' ? tail.length !== 3 || mixed || s[i] === ',' : tail.length < 3) && s.split(s[i]).length === 2;
  const whole = (decimal ? s.slice(0, i) : s).replace(/[.,]/g, '') || '0';
  const cents = Math.round(Number(`${whole}.${decimal ? tail || '0' : '0'}`) * 100);
  return neg ? -cents : cents;
}

export function invoiceMonth(date, card) {
  let ym = date.slice(0, 7);
  if (date >= dueDate(ym, card.close)) ym = addMonth(ym, 1);
  return card.due > card.close ? ym : addMonth(ym, 1);
}

export function makeInstallments(tx, n, card) {
  const abs = Math.abs(tx.cents), base = Math.floor(abs / n), sign = Math.sign(tx.cents);
  const first = card ? invoiceMonth(tx.date, card) : null, group = n > 1 ? uid() : undefined;
  return Array.from({ length: n }, (_, i) => ({
    ...tx, id: uid(), date: addMonths(tx.date, i), cents: sign * (base + (i < abs - base * n ? 1 : 0)),
    ...(card && { invoice: addMonth(first, i) }), ...(group && { group, part: i + 1, parts: n }),
  }));
}

const countsFor = (t, a) => t.acc === a.id && (t.imported ? t.date > a.since : t.date >= a.since);
export const balance = (s, id, until) => {
  const a = s.accounts.find((x) => x.id === id);
  return s.tx.reduce((n, t) => n + (countsFor(t, a) && t.date <= until ? t.cents : 0), a.initial);
};
export const totalBalance = (s, until) => s.accounts.reduce((n, a) => n + balance(s, a.id, until), 0);

export const invoiceTotal = (s, card, month) => -s.tx.reduce((n, t) => n + (t.card === card && t.invoice === month ? t.cents : 0), 0);
export const invoiceLeft = (s, card, month) => invoiceTotal(s, card, month) + s.tx.reduce((n, t) => n + (t.pay && t.pay.card === card && t.pay.month === month ? t.cents : 0), 0);

// Tudo que ainda vai entrar ou sair: contas recorrentes e faturas em aberto.
export function pending(s, until) {
  const out = [], done = new Set(s.tx.filter((t) => t.billId).map((t) => t.billId + t.billMonth));
  for (const b of s.bills) for (let m = b.start; m <= until.slice(0, 7) && (!b.end || m <= b.end); m = addMonth(m, 1)) {
    const date = dueDate(m, b.day);
    if (date <= until && !done.has(b.id + m)) out.push({ kind: 'bill', id: b.id, month: m, date, desc: b.desc, cents: b.cents, cat: b.cat });
  }
  for (const c of s.cards) for (const m of new Set(s.tx.filter((t) => t.card === c.id).map((t) => t.invoice))) {
    const date = dueDate(m, c.due), left = invoiceLeft(s, c.id, m);
    if (date >= c.since && date <= until && left > 0) out.push({ kind: 'invoice', id: c.id, month: m, date, desc: 'Fatura ' + c.name, cents: -left, cat: 'transf' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function project(s, today, days) {
  const end = addDays(today, days), delta = {};
  // Receita atrasada não é presumida; despesa atrasada pesa hoje.
  for (const p of pending(s, end)) {
    if (p.date < today && p.cents > 0) continue;
    const d = p.date < today ? today : p.date; delta[d] = (delta[d] || 0) + p.cents;
  }
  for (const t of s.tx) if (t.acc && t.date > today) delta[t.date] = (delta[t.date] || 0) + t.cents;
  let cents = totalBalance(s, today), low = null; const points = [];
  for (let i = 0; i <= days; i++) {
    const date = addDays(today, i); cents += delta[date] || 0;
    points.push({ date, cents }); if (!low || cents < low.cents) low = { date, cents };
  }
  return { points, low };
}

export function spending(s, month) {
  const byCat = {}; let total = 0;
  for (const t of s.tx) if (t.date.startsWith(month) && !NOT_SPENDING.includes(t.cat)) { byCat[t.cat] = (byCat[t.cat] || 0) - t.cents; total -= t.cents; }
  return { total, byCat };
}

export function parseOFX(text) {
  const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
  return text.split(/<STMTTRN>/i).slice(1).map((b) => {
    b = b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0];
    const g = (k) => unescape((b.match(new RegExp(`<${k}>([^<\\r\\n]*)`, 'i')) || [])[1] || '').trim();
    const d = g('DTPOSTED');
    return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, cents: parseMoney(g('TRNAMT')), desc: g('MEMO') || g('NAME') || 'Sem descrição', fitid: g('FITID') };
  }).filter((r) => isDate(r.date) && r.cents);
}

const isDate = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
const toDate = (v) => {
  let m; v = String(v || '').trim();
  if ((m = v.match(/^(\d{4})-(\d\d)-(\d\d)/))) return m[0];
  if ((m = v.match(/^(\d\d?)[/-](\d\d?)[/-](\d{4}|\d\d)/))) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return '';
};
function splitRows(text, sep) {
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { if (q && text[i + 1] === '"') { cell += '"'; i++; } else q = !q; }
    else if (ch === sep && !q) { rows.at(-1).push(cell); cell = ''; }
    else if (ch === '\n' && !q) { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (ch !== '\r') cell += ch;
  }
  rows.at(-1).push(cell); return rows;
}
export function parseCSV(text, isCard = false) {
  text = text.replace(/^﻿/, '');
  for (const sep of [';', ',', '\t']) {
    const rows = splitRows(text, sep);
    for (let h = 0; h < Math.min(rows.length, 25); h++) {
      const head = rows[h].map((x) => plain(x).trim()), find = (re) => head.findIndex((x) => re.test(x));
      const d = find(/^(data|date|dt)/), v = find(/valor|amount|quantia/), cr = find(/credito|entrada/), db = find(/debito|saida/);
      const n = find(/descricao|historico|title|lancamento|estabelecimento|detalhe|memo/), id = find(/identificador|^id$/);
      if (d < 0 || n < 0 || n === d || (v < 0 && (cr < 0 || db < 0))) continue;
      const out = rows.slice(h + 1).map((r) => ({
        date: toDate(r[d]), desc: (r[n] || '').trim(), ...(id >= 0 && r[id] && { fitid: r[id].trim() }),
        cents: v >= 0 ? parseMoney(r[v]) : Math.abs(parseMoney(r[cr]) || 0) - Math.abs(parseMoney(r[db]) || 0),
      })).filter((r) => isDate(r.date) && r.cents);
      if (isCard && out.filter((r) => r.cents > 0).length > out.length / 2) out.forEach((r) => { r.cents = -r.cents; });
      return out;
    }
  }
  throw new Error('Não encontrei as colunas de data, descrição e valor.');
}

const RULES = [
  ['assinaturas', /netflix|spotify|youtube|prime video|amazon prime|disney|hbo|\bmax\b|icloud|apple com bill|google one|globoplay|chatgpt|openai|claude/],
  ['comida', /ifood|rappi|restaurante|lanch|pizza|burger|mc ?donald|padaria|cafe\b|bar\b|almoco|jantar|acai|sushi|bandejao/],
  ['transporte', /uber|\btaxi|metro\b|onibus|bilhete unico|posto|gasolina|combustivel|estacion|pedagio|sem parar|ipva|\bnove nove/],
  ['mercado', /mercado(?! ?(livre|pago))|supermerc|carrefour|assai|atacad|pao de acucar|hortifruti|feira\b/],
  ['saude', /farmacia|drogaria|drogasil|droga raia|medic|dentista|hospital|academia|smart ?fit|psicolog|plano de saude/],
  ['casa', /aluguel|condominio|energia|\bluz\b|\bagua\b|sabesp|enel|\bgas\b|internet|vivo|claro|\btim\b|iptu/],
  ['estudo', /faculdade|curso|livro|livraria|escola|udemy|alura|mensalidade/],
  ['lazer', /cinema|ingresso|show\b|steam|playstation|xbox|viagem|hotel|airbnb|festa/],
  ['compras', /amazon|mercado ?livre|mercadolivre|shopee|shein|magalu|notebook|celular|roupa|renner|riachuelo|loja|tenis\b/],
  ['transf', /pagamento (de |da |recebido)?.*fatura|pagamento recebido|pagto fatura|aplicacao|resgate/],
];
export function guessCat(desc, cents, learned) {
  const k = norm(desc);
  if (Object.hasOwn(learned, k)) return learned[k];
  if (RULES.at(-1)[1].test(k)) return 'transf';
  if (cents > 0) return 'receita';
  return RULES.find(([, re]) => re.test(k))?.[0] || 'outros';
}

// to: {acc} ou {card}. state: new | dup (já importado) | maybe (parece repetido).
export function planImport(s, rows, to) {
  const key = to.acc ? 'acc' : 'card', dest = to[key], seen = {}, used = new Set();
  const mine = s.tx.filter((t) => t[key] === dest), refs = new Set(mine.map((t) => t.ref).filter(Boolean));
  const card = to.card && s.cards.find((c) => c.id === to.card);
  return rows.map((r) => {
    const sig = `${r.date}|${r.cents}|${norm(r.desc)}`;
    // Alguns bancos repetem o FITID em lançamentos diferentes; por isso ele vai junto da assinatura.
    const base = r.fitid ? `${r.fitid}|${sig}` : sig;
    seen[base] = (seen[base] || 0) + 1;
    const ref = `${base}#${seen[base]}`;
    const tx = { id: uid(), date: r.date, desc: r.desc, cents: r.cents, [key]: dest, cat: guessCat(r.desc, r.cents, s.learned), imported: true, ref, ...(card && { invoice: invoiceMonth(r.date, card) }) };
    if (card && r.cents > 0 && tx.cat === 'receita') tx.cat = guessCat(r.desc, -1, s.learned);
    let state = 'new';
    if (refs.has(ref)) state = 'dup';
    else {
      const twin = mine.find((t) => !t.imported && !used.has(t.id) && t.cents === r.cents && Math.abs(diffDays(t.date, r.date)) <= 3);
      if (twin) { used.add(twin.id); state = 'maybe'; }
      else if (card && tx.cat === 'transf') state = 'maybe';
    }
    return { tx, state };
  });
}

// Liga um lançamento importado à conta ou fatura que ele pagou.
export function reconcile(s, tx) {
  const a = s.accounts.find((x) => x.id === tx.acc);
  if (!a || tx.date <= a.since) return tx;
  const near = pending(s, addDays(tx.date, 10)).filter((p) => Math.abs(diffDays(p.date, tx.date)) <= 10 && p.cents === tx.cents);
  const inv = near.find((p) => p.kind === 'invoice');
  if (inv && /fatura|cartao|pagamento|pagto/.test(norm(tx.desc))) { tx.pay = { card: inv.id, month: inv.month }; tx.cat = 'transf'; return tx; }
  const b = near.find((p) => p.kind === 'bill' && Math.abs(diffDays(p.date, tx.date)) <= 5);
  if (b) { tx.billId = b.id; tx.billMonth = b.month; tx.cat = b.cat || tx.cat; }
  return tx;
}

const isExpense = (t) => t.cents < 0 && !NOT_SPENDING.includes(t.cat);
export function findRepeats(s) {
  const xs = s.tx.filter((t) => isExpense(t) && !t.group).sort((a, b) => a.date.localeCompare(b.date)), out = [], last = {};
  for (const t of xs) {
    const k = `${norm(t.desc)}|${t.cents}|${t.acc || t.card}`, p = last[k];
    if (p && diffDays(p.date, t.date) <= 1) out.push([p, t]);
    last[k] = t;
  }
  return out;
}
export function findSubs(s, today) {
  const by = {}, recent = addMonth(today.slice(0, 7), -1);
  for (const t of s.tx) if (isExpense(t) && !t.group && t.date <= today) (by[norm(t.desc)] ||= []).push(t);
  return Object.values(by).flatMap((xs) => {
    xs.sort((a, b) => a.date.localeCompare(b.date));
    const last = xs.at(-1), m = last.date.slice(0, 7);
    const same = [0, 1, 2].map((i) => xs.filter((t) => t.date.startsWith(addMonth(m, -i))));
    const ok = m >= recent && same.every((g) => g.length === 1 && Math.abs(g[0].cents - last.cents) <= Math.abs(last.cents) * 0.1);
    return ok ? [{ desc: last.desc, cents: -last.cents }] : [];
  });
}

export function parseQuick(text, s, today) {
  let w = ` ${text.trim()} `, date = today, n = 1, card, acc;
  const take = (re, fn) => { const m = w.match(re); if (m) { w = w.replace(m[0], ' '); fn(m); } return !!m; };
  take(/\santeontem\s/i, () => { date = addDays(today, -2); }) || take(/\sontem\s/i, () => { date = addDays(today, -1); }) || take(/\shoje\s/i, () => {});
  take(/\s(\d\d?)\/(\d\d?)(?:\/(\d{4}))?\s/, (m) => { const d = `${m[3] || today.slice(0, 4)}-${pad(m[2])}-${pad(m[1])}`; if (isDate(d)) date = d; });
  take(/\s(?:em\s)?(\d\d?)x\s/i, (m) => { n = Math.min(48, Math.max(1, +m[1])); });
  const named = (x) => new RegExp(`\\s(?:n[oa]\\s|d[oa]\\s)?${plain(x.name).replace(/[^a-z0-9]+/g, '.')}(?=\\s)`);
  const cut = (x) => { const m = plain(w).match(named(x)); if (!m) return false; w = w.slice(0, m.index) + ' ' + w.slice(m.index + m[0].length); return true; };
  card = s.cards.find(cut); if (!card) acc = s.accounts.find(cut);
  const income = take(/\s(recebi|ganhei|entrou)\s/i, () => {});
  let cents = null;
  take(/\s(?:R\$\s?)?(\d[\d.,]*)(?:\s+reais)?(?=\s)/i, (m) => { cents = parseMoney(m[1].replace(/[.,]$/, '')); });
  if (!cents) return null;
  if (n > 1 && !card && !income) card = s.cards[0];
  const desc = w.replace(/\s+/g, ' ').trim().replace(/^(gastei|paguei|comprei)\s+/i, '').replace(/^(no|na|de|com|em)\s+/i, '') || (income ? 'Receita' : 'Gasto');
  if (income) { cents = Math.abs(cents); card = undefined; n = 1; acc ||= s.accounts[0]; } else { cents = -cents; if (!card) acc ||= s.accounts[0]; }
  if (!card) n = 1;
  return { desc, cents, date, n, cat: guessCat(desc, cents, s.learned), ...(card ? { card: card.id } : { acc: acc?.id }) };
}

export function validBackup(o) {
  const arr = (k) => Array.isArray(o?.[k]), str = (v) => typeof v === 'string', int = Number.isInteger, ym = (v) => /^\d{4}-\d\d$/.test(v), day = (v) => int(v) && v >= 1 && v <= 31;
  return !!o && o.v === 1 && ['accounts', 'cards', 'tx', 'bills', 'goals'].every(arr) && !!o.budgets && !!o.learned
    && o.accounts.length > 0 && o.accounts.every((a) => str(a.id) && str(a.name) && int(a.initial) && isDate(a.since))
    && o.cards.every((c) => str(c.id) && str(c.name) && day(c.close) && day(c.due) && isDate(c.since))
    && o.tx.every((t) => str(t.id) && str(t.desc) && int(t.cents) && isDate(t.date) && Object.hasOwn(CATS, t.cat) && (o.accounts.some((a) => a.id === t.acc) || (o.cards.some((c) => c.id === t.card) && ym(t.invoice))))
    && o.bills.every((b) => str(b.id) && str(b.desc) && int(b.cents) && day(b.day) && ym(b.start) && Object.hasOwn(CATS, b.cat))
    && o.goals.every((g) => str(g.id) && str(g.name) && int(g.target) && int(g.saved));
}
