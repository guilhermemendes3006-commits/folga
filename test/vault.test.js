import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../js/vault.js';
import { sync, github, Conflict } from '../js/sync.js';
const P = 'minha senha longa';

test('cifra e decifra', async () => { const k = await V.newKey(P); const e = await V.seal(k, { a: 'ção' }); assert.deepEqual(await V.unseal(k, e), { a: 'ção' }); });
test('texto cifrado não revela o conteúdo', async () => assert.ok(!JSON.stringify(await V.seal(await V.newKey(P), { x: 'Aluguel' })).includes('Aluguel')));
test('abre em outro aparelho só com a senha', async () => { const e = await V.seal(await V.newKey(P), { a: 1 }); assert.deepEqual(await V.unseal(await V.openKey(P, e), e), { a: 1 }); });
test('senha errada é recusada', async () => { const e = await V.seal(await V.newKey(P), { a: 1 }); const k = await V.openKey('outra senha longa', e); await assert.rejects(V.unseal(k, e), /Senha incorreta/); });
test('arquivo adulterado é recusado', async () => { const k = await V.newKey(P), e = await V.seal(k, { a: 1 }); const c = e.data[5] === 'A' ? 'B' : 'A'; await assert.rejects(V.unseal(k, { ...e, data: e.data.slice(0, 5) + c + e.data.slice(6) })); });
test('cada gravação usa IV novo', async () => { const k = await V.newKey(P); assert.notEqual((await V.seal(k, 1)).iv, (await V.seal(k, 1)).iv); });
test('reconhece envelope e recusa custo abusivo', async () => { const e = await V.seal(await V.newKey(P), 1); assert.equal(V.isEnvelope(e), true); assert.equal(V.isEnvelope({ v: 1 }), false); assert.equal(V.isEnvelope({ ...e, iter: 1e12 }), false); assert.equal(V.isEnvelope({ ...e, iter: 1 }), false); });
test('senha curta é recusada', () => { assert.equal(V.goodPass('123456'), false); assert.equal(V.goodPass('aaaaaaaaaaaa'), false); assert.equal(V.goodPass(P), true); });

const remote = (cur = null) => ({ cur, n: 0, puts: 0, async get() { return this.cur; }, async put(env, sha) { if ((this.cur?.sha || null) !== (sha || null)) throw new Conflict(); this.puts++; this.cur = { sha: 's' + ++this.n, env }; return this.cur.sha; } });
const env = (iv) => ({ iv });
const run = (r, meta, e = env('novo')) => sync(r, meta, async () => e, () => {});

test('primeira cópia sobe', async () => { const r = remote(); assert.deepEqual(await run(r, { dirty: true }), { action: 'pushed', sha: 's1' }); });
test('sem mudança não faz nada', async () => { const r = remote({ sha: 'x', env: env('a') }); assert.equal((await run(r, { sha: 'x' })).action, 'same'); assert.equal(r.puts, 0); });
test('mudança local sobe', async () => assert.equal((await run(remote({ sha: 'x', env: env('a') }), { sha: 'x', dirty: true })).action, 'pushed'));
test('mudança remota desce', async () => assert.deepEqual(await run(remote({ sha: 'y', env: env('b') }), { sha: 'x' }), { action: 'pull', sha: 'y', env: env('b') }));
test('os dois mudaram: conflito e nada é sobrescrito', async () => { const r = remote({ sha: 'y', env: env('b') }); assert.equal((await run(r, { sha: 'x', dirty: true })).action, 'conflict'); assert.equal(r.puts, 0); });
test('nuvem já tem dados na primeira ligação: conflito', async () => { const r = remote({ sha: 'y', env: env('b') }); assert.equal((await run(r, { dirty: true })).action, 'conflict'); assert.equal(r.puts, 0); });
test('corrida entre ler e gravar vira conflito', async () => { const r = remote({ sha: 'x', env: env('a') }); const put = r.put; r.put = async function (...a) { this.cur = { sha: 'z', env: env('c') }; this.put = put; return put.apply(this, a); }; assert.equal((await run(r, { sha: 'x', dirty: true })).action, 'conflict'); });
test('resposta perdida do próprio envio não vira conflito', async () => assert.equal((await run(remote({ sha: 'y', env: env('meu') }), { sha: 'x', dirty: true, sentIv: 'meu' })).action, 'pushed'));
test('avisa o IV antes de enviar', async () => { const r = remote(); let iv, before; const put = r.put; r.put = function (...a) { before = iv; return put.apply(this, a); }; await sync(r, { dirty: true }, async () => env('k'), (x) => { iv = x; }); assert.equal(before, 'k'); });

test('github: lê, grava e envia a chave só no cabeçalho', async () => {
  const calls = [];
  const f = async (u, o) => { calls.push([u, o]); return o.method === 'PUT' ? new Response('{"content":{"sha":"n"}}') : new Response(JSON.stringify({ sha: 'q', content: btoa('{"iv":"a"}') })); };
  const g = github('eu/dados', 'tok', f);
  assert.deepEqual(await g.get(), { sha: 'q', env: { iv: 'a' } });
  assert.equal(await g.put({ iv: 'b' }, 'q'), 'n');
  assert.ok(calls.every(([u, o]) => u.startsWith('https://api.github.com/repos/eu/dados/') && !u.includes('tok') && o.headers.Authorization === 'Bearer tok'));
  assert.equal(JSON.parse(atob(JSON.parse(calls[1][1].body).content)).iv, 'b');
});
test('github: ainda sem arquivo', async () => assert.equal(await github('e/d', 't', async (u) => (u.includes('/contents/') ? new Response('', { status: 404 }) : new Response('{"private":true}'))).get(), null));
test('github: recusa repositório público', async () => assert.rejects(github('e/d', 't', async () => new Response('{"private":false}')).check(), /público/));
test('github: aceita repositório privado', async () => { await github('e/d', 't', async () => new Response('{"private":true,"permissions":{"push":true}}')).check(); });
test('github: chave inválida', async () => assert.rejects(github('e/d', 't', async () => new Response('', { status: 401 })).get(), /chave/));
test('github: 409 vira conflito', async () => assert.rejects(github('e/d', 't', async () => new Response('', { status: 409 })).put({}, 'x'), Conflict));
test('github: nome de repositório inválido', () => assert.throws(() => github('../x', 't', fetch), /usuário\/repositório/));
test('github: arquivo grande vem pelo blob', async () => assert.deepEqual(await github('e/d', 't', async (u) => (u.includes('/git/blobs/q') ? new Response(JSON.stringify({ content: btoa('{"iv":"g"}') })) : new Response('{"sha":"q","content":""}'))).get(), { sha: 'q', env: { iv: 'g' } }));
