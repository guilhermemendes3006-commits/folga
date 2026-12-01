// Servidor local só para testar no computador.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
http.createServer(async (q, r) => {
  const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!f.startsWith(root + path.sep)) return r.writeHead(403).end();
  try { const b = await readFile(f); r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain' }).end(b); } catch { r.writeHead(404).end(); }
}).listen(4173, '127.0.0.1', () => console.log('http://localhost:4173'));
