// Cópia cifrada num repositório privado do GitHub. O GitHub nunca recebe a senha.
export class Conflict extends Error {}

// meta: {sha, dirty, sentIv}. Nunca sobrescreve a nuvem sem ter visto a versão dela.
export async function sync(remote, meta, getEnv, onSend) {
  let { sha, sentIv } = meta;
  for (let i = 0; i < 2; i++) {
    const r = await remote.get();
    // Um envio nosso cuja resposta se perdeu conta como versão conhecida.
    if (r && r.sha !== sha && sentIv && r.env.iv === sentIv) sha = r.sha;
    if (r && r.sha !== sha) return { action: meta.dirty ? 'conflict' : 'pull', sha: r.sha, env: r.env };
    if (r && !meta.dirty) return { action: 'same', sha };
    const env = await getEnv(); onSend(env.iv); sentIv = env.iv;
    try { return { action: 'pushed', sha: await remote.put(env, r ? r.sha : null) }; } catch (e) { if (!(e instanceof Conflict) || i) throw e; }
  }
}

export function github(repo, token, fetcher = (...a) => fetch(...a)) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(repo)) throw new Error('Escreva o repositório como usuário/repositório.');
  const base = `https://api.github.com/repos/${repo}`, file = '/contents/folga.json';
  const call = async (path, o = {}) => {
    let r;
    try { r = await fetcher(base + path, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...o, headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' } }); } catch { throw new Error('Sem internet. A cópia sobe quando a conexão voltar.'); }
    if (r.status === 401) throw new Error('O GitHub recusou a chave. Ela pode ter vencido: crie outra.');
    if (r.status === 403 || r.status === 429) throw new Error('A chave não tem permissão ou o GitHub pediu para esperar.');
    if (r.status === 409 || r.status === 422) throw new Conflict('A nuvem mudou.');
    if (!r.ok && r.status !== 404) throw new Error('O GitHub respondeu com erro ' + r.status + '.');
    return r;
  };
  const check = async () => {
    const r = await call('');
    if (r.status === 404) throw new Error('Repositório não encontrado, ou a chave não dá acesso a ele.');
    if ((await r.json()).private !== true) throw new Error('Esse repositório é público. Use um privado.');
  };
  const decode = (c) => JSON.parse(atob(c.replace(/\s/g, '')));
  return {
    check,
    async get() {
      const r = await call(file);
      if (r.status === 404) { await check(); return null; }
      const j = await r.json();
      const content = j.content || (await (await call('/git/blobs/' + j.sha)).json()).content;
      return { sha: j.sha, env: decode(content) };
    },
    async put(env, sha) {
      const r = await call(file, { method: 'PUT', body: JSON.stringify({ message: 'Cópia do Folga', content: btoa(JSON.stringify(env)), ...(sha && { sha }) }) });
      if (!r.ok) throw new Error('Não deu para gravar. Confira a permissão Contents: Read and write.');
      return (await r.json()).content.sha;
    },
  };
}
