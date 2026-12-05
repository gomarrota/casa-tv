import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from './worker.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const user = process.env.XTREAM_USERNAME, password = process.env.XTREAM_PASSWORD;
if (!user || !password) throw new Error('Set XTREAM_USERNAME and XTREAM_PASSWORD before starting');
const env = { XTREAM_USERNAME: user, XTREAM_PASSWORD: password, ASSETS: { async fetch() {
  try { return new Response(await readFile(resolve(root, 'public/catalog.json')), { headers: { 'Content-Type': 'application/json' } }); }
  catch { return new Response('Catalogue unavailable', { status: 404 }); }
} } };
const server = http.createServer(async (req, res) => {
  try {
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method });
    const response = await handle(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(500); res.end('Server error'); }
});
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8787);
server.listen(port, host, () => console.log(`Casa TV API listening on ${host}:${port}`));
