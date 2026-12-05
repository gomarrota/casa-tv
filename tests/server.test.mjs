import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseM3u, makeCatalog } from '../server/playlist.mjs';
import { refresh } from '../server/update.mjs';
import { handle } from '../server/worker.mjs';

const playlist = '#EXTM3U\n#EXTINF:-1 tvg-id="TVR1.ro" group-title="Mixed",TVR 1\n#EXTVLCOPT:http-user-agent=CasaTest\nhttps://media.example/ro.m3u8\n#EXTINF:-1 tvg-id="La1.es" group-title="Mixed",La 1\nhttps://media.example/es.m3u8\n';
const entries = () => parseM3u(playlist, { id: 'test' });
test('mixed filtering uses identity, not logo location or language guesses', () => {
  const parsed = parseM3u(playlist + '#EXTINF:-1 tvg-id="ESPN.us" tvg-logo="https://example/spain/amc.png",ESPN\nhttps://media.example/us\n#EXTINF:-1 channel-id="ES10001",Spain channel\nhttps://media.example/extra\n', { id: 'test' });
  assert.deepEqual(parsed.map(e => e.country), ['RO', 'ES', 'ES']);
  assert.equal(parsed[0].headers['User-Agent'], 'CasaTest');
});
test('quoted commas, header options, invalid URLs, and country-list fallback', () => {
  const parsed = parseM3u('#EXTM3U\n#EXTINF:-1 tvg-name="News, live",News, live\nhttps://media.example/live|Referer=https%3A%2F%2Fexample.com\n#EXTINF:-1,Bad\nfile:///private\n', { id: 'ro', country: 'RO' });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, 'News, live');
  assert.equal(parsed[0].headers.Referer, 'https://example.com');
});
test('deduplicates alternative URLs while keeping stable Xtream IDs', () => {
  const a = entries();
  const first = makeCatalog([...a, ...a, { ...a[0], url: 'https://other.example/live' }]);
  assert.equal(first.channels.length, 2);
  const ro = first.channels.find(c => c.country === 'RO');
  assert.equal(ro.streams.length, 2);
  const next = makeCatalog([...a].reverse(), first);
  assert.equal(next.channels.find(c => c.key === ro.key).id, ro.id);
});
test('failed or corrupt refresh preserves last good data and reports stale source', async () => {
  const base = await mkdtemp(join(tmpdir(), 'casa-tv-test-'));
  const config = { sources: [{ id: 'a', url: 'https://a.example/list' }, { id: 'b', country: 'ES', url: 'https://b.example/list' }] };
  try {
    await refresh({ base, config, fetcher: async () => new Response(playlist) });
    const old = await readFile(join(base, 'public/catalog.json'), 'utf8');
    await assert.rejects(refresh({ base, config, fetcher: async () => new Response('<html>error</html>') }));
    assert.equal(await readFile(join(base, 'public/catalog.json'), 'utf8'), old);
    const result = await refresh({ base, config, fetcher: async u => u.includes('a.example') ? new Response('bad', { status: 502 }) : new Response(playlist) });
    assert.equal(result.sources[0].state, 'cached');
    assert.ok(result.channels.some(c => c.country === 'RO'));
  } finally { await rm(base, { recursive: true, force: true }); }
});
const catalog = makeCatalog(entries());
const env = { XTREAM_USERNAME: 'viewer', XTREAM_PASSWORD: 'test-only-password',
  ASSETS: { fetch: async () => Response.json(catalog) } };
const request = (path, query = '') => new Request(`https://casa.example${path}?username=viewer&password=test-only-password${query}`);
test('dashboard-deployed Worker reads and caches the published catalogue', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async address => {
    calls++;
    assert.equal(address, 'https://raw.githubusercontent.com/gomarrota/casa-tv/main/public/catalog.json');
    return Response.json(catalog);
  };
  try {
    const remoteEnv = { XTREAM_USERNAME: env.XTREAM_USERNAME, XTREAM_PASSWORD: env.XTREAM_PASSWORD };
    const first = await handle(request('/player_api.php', '&action=get_live_streams'), remoteEnv);
    assert.equal(first.status, 200);
    assert.equal((await first.json()).length, 2);
    assert.equal((await handle(request('/player_api.php'), remoteEnv)).status, 200);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});
test('requires authentication and does not expose raw static assets', async () => {
  assert.equal((await handle(new Request('https://casa.example/player_api.php'), env)).status, 401);
  assert.equal((await handle(new Request('https://casa.example/catalog.json'), env)).status, 401);
  assert.equal((await handle(request('/catalog.json'), env)).status, 404);
  assert.equal((await handle(request('/player_api.php'), {})).status, 503);
});
test('Xtream account, categories, filtering, redirect and M3U export agree', async () => {
  const account = await (await handle(request('/player_api.php'), env)).json();
  assert.equal(account.user_info.auth, 1);
  assert.deepEqual(account.user_info.allowed_output_formats, ['m3u8']);
  assert.equal((await (await handle(request('/player_api.php', '&action=get_live_categories'), env)).json()).length, 2);
  const streams = await (await handle(request('/player_api.php', '&action=get_live_streams&category_id=1'), env)).json();
  assert.equal(streams.length, 1);
  const redir = await handle(new Request(`https://casa.example/live/viewer/test-only-password/${streams[0].stream_id}.m3u8`), env);
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get('Location'), 'https://media.example/ro.m3u8');
  const exported = await (await handle(request('/get.php'), env)).text();
  assert.match(exported, /group-title="Romania"/);
  assert.match(exported, new RegExp(`${streams[0].stream_id}\\.m3u8`));
});
