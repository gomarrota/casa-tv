import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseM3u, makeCatalog } from '../server/playlist.mjs';
import { refresh } from '../server/update.mjs';
import { handle, resolveStream } from '../server/worker.mjs';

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
    const url = new URL(address);
    assert.equal(url.origin + url.pathname, 'https://raw.githubusercontent.com/gomarrota/casa-tv/main/public/catalog.json');
    assert.equal(Number(url.searchParams.get('_casa_refresh')), Math.floor(Date.now() / 120000));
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
  assert.equal(streams[0].direct_source, `https://casa.example/live/viewer/test-only-password/${streams[0].stream_id}.m3u8`);
  const redir = await handle(new Request(`https://casa.example/live/viewer/test-only-password/${streams[0].stream_id}.m3u8`), env);
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get('Location'), 'https://media.example/ro.m3u8');
  const exported = await (await handle(request('/get.php'), env)).text();
  assert.match(exported, /group-title="Romania"/);
  assert.match(exported, new RegExp(`${streams[0].stream_id}\\.m3u8`));
});

test('HTTP login and playlist preserve HTTP with port 80, without a TLS redirect', async () => {
  const httpRequest = path => new Request(`http://casa.example${path}?username=viewer&password=test-only-password`);
  const login = await handle(httpRequest('/player_api.php'), env);
  assert.equal(login.status, 200);
  assert.equal(login.headers.get('Location'), null);
  const account = await login.json();
  assert.equal(account.user_info.auth, 1);
  assert.equal(account.server_info.server_protocol, 'http');
  assert.equal(account.server_info.port, '80');
  const exported = await (await handle(httpRequest('/get.php'), env)).text();
  assert.match(exported, /http:\/\/casa\.example\/live\//);
  assert.doesNotMatch(exported, /https:\/\/casa\.example/);
});

test('web player preflight and API errors have CORS without bypassing authentication', async () => {
  const preflight = await handle(new Request('http://casa.example/player_api.php', {
    method: 'OPTIONS', headers: { Origin: 'http://watch.web4player.com', 'Access-Control-Request-Method': 'GET' }
  }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(preflight.headers.get('Access-Control-Allow-Methods'), /GET/);
  const denied = await handle(new Request('http://casa.example/player_api.php'), env);
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), '*');
  const success = await handle(request('/player_api.php'), env);
  assert.equal(success.status, 200);
  assert.equal(success.headers.get('Access-Control-Allow-Origin'), '*');
  const head = await handle(new Request(request('/player_api.php'), { method: 'HEAD' }), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('country prefixes in fallback lists preserve the requested channel name', () => {
  const parsed = parseM3u('#EXTM3U\n#EXTINF:-1,RO: KANAL D\nhttps://media.example/kanal.m3u8\n', { id: 'fallback', country: 'RO' });
  assert.equal(parsed[0].name, 'KANAL D');
  assert.equal(parsed[0].key, 'RO:kanal d');
});

test('official live sources resolve on authenticated playback and expose stable alternatives', async () => {
  const official = { ...catalog.channels[0], streams: [
    { url: 'https://api.atresplayer.com/player/v1/live/5a6a165a7ed1a834493ebf6a', resolver: { provider: 'atresplayer', format: 'application/vnd.apple.mpegurl' } },
    { url: 'https://api.atresplayer.com/player/v1/live/5a6a165a7ed1a834493ebf6a', resolver: { provider: 'atresplayer', format: 'application/hls+legacy' } }
  ] };
  const officialEnv = { ...env, ASSETS: { fetch: async () => Response.json({ ...catalog, channels: [official] }) } };
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ sourcesLive: [
    { type: 'application/vnd.apple.mpegurl', src: 'https://live.example/current.m3u8' },
    { type: 'application/hls+legacy', src: 'https://live.example/current-legacy.m3u8' }
  ] }); };
  try {
    const listed = await (await handle(request('/player_api.php', '&action=get_live_streams'), officialEnv)).json();
    assert.match(listed[0].casa_streams[1].url, /\?source=1$/);
    assert.equal(calls, 0);
    const path = '/live/viewer/test-only-password/' + official.id + '.m3u8?source=1';
    const played = await handle(new Request('https://casa.example' + path), officialEnv);
    assert.equal(played.status, 302);
    assert.equal(played.headers.get('Location'), 'https://live.example/current-legacy.m3u8');
    assert.equal(calls, 1);
    globalThis.fetch = async () => new Response('', { status: 403 });
    assert.equal((await handle(new Request('https://casa.example' + path), officialEnv)).status, 403);
    await assert.rejects(resolveStream({ url: 'https://private.example/player', resolver: { provider: 'atresplayer' } }), /unsupported-address/);
  } finally { globalThis.fetch = originalFetch; }
});
