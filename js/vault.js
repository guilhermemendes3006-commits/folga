// Cifra tudo com AES-256-GCM; a chave vem da senha (PBKDF2) e nunca é gravada.
const ITER = 600000, te = new TextEncoder(), td = new TextDecoder();
export const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const pipe = async (u8, t) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(t)).arrayBuffer());

export const goodPass = (p) => p.length >= 10 && new Set(p).size >= 5;
export const isEnvelope = (e) => !!e && e.app === 'folga' && e.enc === 1 && ['salt', 'iv', 'data'].every((k) => typeof e[k] === 'string') && Number.isInteger(e.iter) && e.iter >= 100000 && e.iter <= 5000000;
async function derive(pass, salt, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return { salt, iter, key: await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) };
}
export const newKey = (pass) => derive(pass, b64(rand(16)), ITER);
export const openKey = (pass, env) => derive(pass, env.salt, env.iter);
export async function seal(k, obj) {
  const iv = rand(12), raw = await pipe(te.encode(JSON.stringify(obj)), new CompressionStream('gzip'));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k.key, raw));
  return { app: 'folga', enc: 1, iter: k.iter, salt: k.salt, iv: b64(iv), data: b64(data) };
}
export async function unseal(k, env) {
  let raw;
  try { raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, k.key, unb64(env.data)); } catch { throw new Error('Senha incorreta ou arquivo danificado.'); }
  return JSON.parse(td.decode(await pipe(new Uint8Array(raw), new DecompressionStream('gzip'))));
}
