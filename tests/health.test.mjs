import { parseAtres } from '../server/atres.mjs';
import { parseNexus } from '../server/nexus.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkStream, rankCatalog } from '../server/health.mjs';
import { parseTdtMarkdown } from '../server/tdt.mjs';

const cors = { 'Access-Control-Allow-Origin': '*' };
const ts = new Uint8Array(376); ts[0] = ts[188] = 0x47;
test('health checks a nested HLS playlist and a media sample rather than trusting HTTP 200', async () => {
  const seen = [];
  const result = await checkStream({ url: 'https://media.example/master', headers: {} }, { fetcher: async url => {
    seen.push(url);
    if (url.endsWith('master')) return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,CODECS="avc1.4d001f,mp4a.40.2"\nvideo.m3u8\n', { headers: cors });
    if (url.endsWith('video.m3u8')) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\npart.ts\n', { headers: cors });
    return new Response(ts, { headers: cors });
  } });
  assert.equal(result.ok, true);
  assert.equal(result.browserCompatible, true);
  assert.equal(result.playbackUrl, 'https://media.example/master');
  assert.deepEqual(seen, ['https://media.example/master', 'https://media.example/video.m3u8', 'https://media.example/part.ts']);
});
test('playback ranking promotes browser alternatives, drops definite failures and preserves region-dependent links', () => {
  const failing = { url: 'https://media.example/dead' }, native = { url: 'https://media.example/native' };
  const browser = { url: 'https://media.example/browser' }, geo = { url: 'https://media.example/geo' };
  const results = new Map([[failing, { ok: false, reason: 'http-404' }], [native, { ok: true, browserCompatible: false }],
    [browser, { ok: true, browserCompatible: true }], [geo, { ok: false, reason: 'http-403' }]]);
  const result = rankCatalog({ channels: [
    { id: 1, name: 'AXN', country: 'RO', streams: [failing, native, browser] },
    { id: 2, name: 'Geo restricted', country: 'ES', streams: [geo] },
    { id: 3, name: 'Offline', country: 'ES', streams: [failing] }
  ] }, results);
  assert.deepEqual(result.channels.map(c => c.id), [1, 2]);
  assert.equal(result.channels[0].streams[0].url, browser.url);
  assert.equal(result.playback.unavailable[0].name, 'Offline');
  assert.equal(result.playback.unverified[0].name, 'Geo restricted');
  assert.equal(result.playback.browserSampled, 1);
});
test('official catalogue parser imports direct HLS links and excludes web-only, registration and unrelated columns', () => {
  const text = '# Canales de Televisión\nCanal | M3U8 | Web | Logo | EPG ID | Info\n' +
    '| La 1 | [m3u8 # 1](https://media.example/la1.m3u8) | [web](https://station.example) | [logo](https://station.example/logo.png) | La1.TV | GEO |\n' +
    '24h | [m3u8](https://media.example/24h.m3u8) | web | logo | 24Horas.TV | GEO\n' +
    'Aragón TV | [m3u8](https://media.example/registered.m3u8) | web | logo | Aragon.TV | REG\n' +
    'Telecinco | - | [web](https://station.example/watch) | logo | Telecinco.TV | EXTA,GEO\n';
  const entries = parseTdtMarkdown(text, { id: 'tdtchannels' });
  assert.deepEqual(entries.map(c => c.name), ['La 1', 'Canal 24 Horas']);
  assert.ok(entries.every(c => c.country === 'ES'));
  assert.equal(entries[0].logo, 'https://station.example/logo.png');
});
test('HTML disguised as a playlist or fragment fails and missing media CORS is reported separately', async () => {
  const html = await checkStream({ url: 'https://media.example/live' }, { fetcher: async () => new Response('<html>unavailable</html>') });
  assert.equal(html.ok, false);
  assert.equal(html.reason, 'not-a-video-playlist');
  for (const fragment of [new Response('<html>error</html>'), new Response(ts)]) {
    const result = await checkStream({ url: 'https://media.example/live' }, { fetcher: async url => url.endsWith('live')
      ? new Response('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\np.ts\n', { headers: cors }) : fragment });
    assert.equal(result.browserCompatible, false);
    assert.equal(result.ok, fragment.headers.get('content-type') !== 'text/plain;charset=UTF-8');
  }
});
test('single-channel M3U wrappers are resolved and native-only headers are not marked Blink compatible', async () => {
  const result = await checkStream({ url: 'https://media.example/wrapper.m3u8', headers: { Referer: 'https://station.example/' } }, { fetcher: async url => {
    if (url.endsWith('wrapper.m3u8')) return new Response('#EXTM3U\n#EXTINF:-1,Station\nreal.m3u8\n', { headers: cors });
    if (url.endsWith('real.m3u8')) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\np.ts\n', { headers: cors });
    return new Response(ts, { headers: cors });
  } });
  assert.equal(result.ok, true);
  assert.equal(result.playbackUrl, 'https://media.example/real.m3u8');
  assert.equal(result.browserCompatible, false);
});

test('the channel API imports all alternatives with country identity and required headers', () => {
  const entries = parseNexus(JSON.stringify([
    { id: 'La1.es', name: 'La 1', country: 'ES', streams: [
      { url: 'https://one.example/live.m3u8' },
      { url: 'https://two.example/live.m3u8', referrer: 'https://tv.example/', user_agent: 'Example UA' }
    ] },
    { id: 'TVR1.ro', name: 'TVR 1', country: 'RO', streams: [{ url: 'https://other.example/live.m3u8' }] }
  ]), { id: 'extra-api', country: 'ES' });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].tvgId, 'La1.es');
  assert.equal(entries[1].headers.Referer, 'https://tv.example/');
  assert.equal(entries[1].headers['User-Agent'], 'Example UA');
  assert.throws(() => parseNexus('{}', { country: 'ES' }), /Invalid channel API/);
});

test('official live discovery imports HLS alternatives and excludes errors and unsupported formats', async () => {
  const text = JSON.stringify({ itemRows: [{ link: { url: '/directos/antena3/', href: 'https://api.atresplayer.com/page' } }] });
  const result = await parseAtres(text, { id: 'atresplayer', country: 'ES' }, async url =>
    Response.json(url.endsWith('/page') ? { urlVideo: 'https://api.atresplayer.com/player/v1/live/5a6a165a7ed1a834493ebf6a' } : { sourcesLive: [
      { type: 'application/vnd.apple.mpegurl', src: 'https://cdn.example/main.m3u8' },
      { type: 'application/hls+legacy', src: 'https://cdn.example/legacy.m3u8' },
      { type: 'application/dash+xml', src: 'https://cdn.example/main.mpd' }
    ] }));
  assert.equal(result.length, 10);
  assert.equal(result[0].tvgId, 'Antena3.es');
  assert.equal(result[1].resolver.format, 'application/hls+legacy');
  const unavailable = await parseAtres(text, { id: 'atresplayer', country: 'ES' }, async () => Response.json({ error: 'required_registered' }));
  assert.ok(!unavailable.some(entry => entry.tvgId === 'Antena3.es'));
});

test('current official resolvers take priority over unresponsive unverified links', () => {
  const unknown = { url: 'https://old.example/live.m3u8' };
  const official = { url: 'https://api.atresplayer.com/player/v1/live/5a6a165a7ed1a834493ebf6a', resolver: { provider: 'atresplayer', format: 'application/vnd.apple.mpegurl' } };
  const result = rankCatalog({ channels: [{ name: 'Antena 3', country: 'ES', streams: [unknown, official] }] }, new Map([
    [unknown, { ok: false, reason: 'network-error' }],
    [official, { ok: false, reason: 'http-403' }]
  ]));
  assert.equal(result.channels[0].streams[0].resolver.provider, 'atresplayer');
});
