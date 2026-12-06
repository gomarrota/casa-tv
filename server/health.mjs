import { resolveStream } from './worker.mjs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const browserOrigin = 'http://webtv.iptvblinkplayer.com';
const browserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const corsOK = headers => ['*', browserOrigin].includes(headers.get('access-control-allow-origin'));
const attrs = line => Object.fromEntries([...line.matchAll(/([\w-]+)=("[^"]*"|[^,]*)/g)].map(m => [m[1], m[2].replace(/^"|"$/g, '')]));
const mediaBytes = bytes => {
  if (bytes.length < 16) return false;
  const first = new TextDecoder().decode(bytes.slice(0, 100)).trim();
  if (/^(?:<!doctype|<html|<\?xml|\{"|#EXTM3U)/i.test(first)) return false;
  return bytes[0] === 0x47 || /ftyp|styp|moof|sidx|ID3/.test(first) || bytes[0] === 0xff;
};

export async function checkStream(stream, { fetcher = fetch, timeout = 18000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let manifestCors = true, mediaCors = true;
  const customHeaders = Object.keys(stream.headers || {}).some(k => /^(?:referer|origin)$/i.test(k));
  const checkedAt = new Date().toISOString();
  async function get(address, limit = 131072, sample = false) {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('unsupported-address');
    if (/^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(url.hostname)) throw new Error('private-address');
    const response = await fetcher(url.href, { signal: controller.signal, redirect: 'follow',
      headers: { 'User-Agent': browserAgent, Origin: browserOrigin, ...(stream.headers || {}),
        ...(sample ? { Range: 'bytes=0-16383' } : {}) } });
    if (!response.ok) { await response.body?.cancel(); throw new Error(`http-${response.status}`); }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('empty-response');
    const chunks = []; let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value.slice(0, limit - length); chunks.push(chunk); length += chunk.length;
        if (length >= limit) break;
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return { bytes, url: response.url || url.href, headers: response.headers };
  }
  async function inspect(address, depth = 0) {
    if (depth > 4) throw new Error('playlist-depth');
    const response = await get(address);
    manifestCors &&= corsOK(response.headers);
    const text = new TextDecoder().decode(response.bytes).replace(/^\uFEFF/, '').trim();
    if (!text.startsWith('#EXTM3U')) {
      if (mediaBytes(response.bytes)) return { kind: 'mpegts', playbackUrl: response.url };
      throw new Error('not-a-video-playlist');
    }
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const links = lines.filter(l => !l.startsWith('#'));
    if (!links.length) throw new Error('empty-playlist');
    const variants = [];
    for (let i = 0; i < lines.length - 1; i++) if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
      const meta = attrs(lines[i]);
      variants.push({ url: new URL(lines[i + 1], response.url).href,
        unsupported: /(?:hvc1|hev1|av01)/i.test(meta.CODECS || ''), bandwidth: Number(meta.BANDWIDTH) || Infinity });
    }
    if (variants.length) {
      variants.sort((a, b) => Number(a.unsupported) - Number(b.unsupported) || a.bandwidth - b.bandwidth);
      let lastError;
      for (const variant of variants.slice(0, 2)) {
        try { const child = await inspect(variant.url, depth + 1); return { ...child, playbackUrl: response.url }; }
        catch (error) { lastError = error; }
      }
      throw lastError;
    }
    if (!lines.some(l => l.startsWith('#EXT-X-TARGETDURATION:'))) {
      // Some source URLs are single-channel M3U wrappers, not HLS manifests.
      if (links.length !== 1) throw new Error('not-a-single-channel-playlist');
      return inspect(new URL(links[0], response.url).href, depth + 1);
    }
    const keyLine = lines.find(l => l.startsWith('#EXT-X-KEY:') && !l.includes('METHOD=NONE'));
    const key = keyLine ? attrs(keyLine) : null;
    if (key && (key.METHOD !== 'AES-128' || (key.KEYFORMAT && key.KEYFORMAT !== 'identity'))) throw new Error('drm-required');
    if (key?.URI) {
      const data = await get(new URL(key.URI, response.url).href, 32, true);
      mediaCors &&= corsOK(data.headers);
      if (data.bytes.length !== 16) throw new Error('invalid-hls-key');
    }
    const map = lines.find(l => l.startsWith('#EXT-X-MAP:'));
    if (map) {
      const data = await get(new URL(attrs(map).URI, response.url).href, 16384, true);
      mediaCors &&= corsOK(data.headers);
      if (!mediaBytes(data.bytes)) throw new Error('invalid-initialization');
    }
    const segment = await get(new URL(links[Math.max(0, links.length - 2)], response.url).href, 16384, true);
    mediaCors &&= corsOK(segment.headers);
    if (!mediaBytes(segment.bytes) && !(key && segment.bytes.length >= 16)) throw new Error('invalid-media-fragment');
    return { kind: 'hls', playbackUrl: response.url };
  }
  try {
    const address = await resolveStream(stream, { fetcher, signal: controller.signal });
    const result = await inspect(address);
    return { ok: true, reason: 'manifest-and-fragment', ...result, manifestCors, mediaCors,
      browserCompatible: result.kind === 'hls' && manifestCors && mediaCors && !customHeaders,
      customHeaders, checkedAt };
  } catch (error) {
    const reason = controller.signal.aborted ? 'timeout' : /^(?:http-\d+|unsupported-address|private-address|playlist-depth|empty-response|not-a-video-playlist|empty-playlist|not-a-single-channel-playlist|drm-required|invalid-hls-key|invalid-initialization|invalid-media-fragment)$/.test(error.message) ? error.message : 'network-error';
    return { ok: false, reason, manifestCors, mediaCors, browserCompatible: false, customHeaders, checkedAt };
  } finally { clearTimeout(timer); controller.abort(); }
}

export async function auditCatalog(catalog, options = {}) {
  const pending = catalog.channels.flatMap(channel => channel.streams.map((stream, index) => ({ channel, stream, index })));
  const results = new Map(); let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, pending.length) }, async () => {
    for (;;) {
      const task = pending[next++]; if (!task) return;
      const result = await checkStream(task.stream, options);
      results.set(task.stream, result);
      console.log(`${task.channel.country} ${task.channel.name} #${task.index + 1}: ${result.ok ? 'sample-ok' : result.reason}; browser=${result.browserCompatible}`);
    }
  }));
  const report = { checkedAt: new Date().toISOString(), location: 'GitHub Actions runner',
    note: 'Manifest and one media-fragment sample; not a decoder test or a guarantee in another region.',
    channels: catalog.channels.map(c => ({ id: c.id, name: c.name, country: c.country,
      streams: c.streams.map((s, index) => { const { playbackUrl, ...safe } = results.get(s); return { index, ...safe }; }) })) };
  return { report, results };
}

export function rankCatalog(catalog, results) {
  const unavailable = [], nativeOnly = [], unverified = [];
  let sampled = 0, browserSampled = 0;
  const channels = catalog.channels.flatMap(channel => {
    const checked = channel.streams.map(stream => ({ ...stream, health: results.get(stream) }));
    const hardFailure = stream => !stream.health?.ok && /^(?:http-404|http-410|not-a-video-playlist|empty-playlist|not-a-single-channel-playlist|drm-required|invalid-hls-key|invalid-initialization|invalid-media-fragment|unsupported-address|private-address)$/.test(stream.health?.reason || '');
    const usable = checked.filter(s => !hardFailure(s) && (!s.source?.startsWith('extra-') || s.health?.browserCompatible));
    const score = s => s.health?.browserCompatible ? 0 : s.health?.ok ? 1 : 2;
    usable.sort((a, b) => score(a) - score(b));
    if (!usable.length) {
      unavailable.push({ name: channel.name, country: channel.country, reasons: [...new Set(checked.map(s => s.health?.reason))] });
      return [];
    }
    const anySample = usable.some(s => s.health?.ok);
    const anyBrowser = usable.some(s => s.health?.browserCompatible);
    if (anySample) sampled++;
    if (anyBrowser) browserSampled++;
    if (anySample && !anyBrowser) nativeOnly.push({ name: channel.name, country: channel.country });
    if (!anySample) unverified.push({ name: channel.name, country: channel.country,
      reasons: [...new Set(usable.map(s => s.health?.reason))] });
    // Resolved redirect URLs may contain short-lived, location-bound tokens.
    // Keep the original URL and headers; only the preference order changes.
    return [{ ...channel, streams: usable.map(({ health, ...stream }) => {
      const { playbackUrl, ...safe } = health || {};
      return { ...stream, health: safe };
    }) }];
  });
  return { ...catalog, channels, playback: { checkedAt: new Date().toISOString(), sampled, browserSampled,
    published: channels.length, unavailable, nativeOnly, unverified,
    note: 'One fragment sampled from a GitHub runner. Regional restrictions and decoder compatibility may differ on the viewing device.' } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const catalog = JSON.parse(await readFile('public/catalog.json', 'utf8'));
  const { report } = await auditCatalog(catalog);
  await mkdir('status', { recursive: true });
  await writeFile('status/stream-audit.json', JSON.stringify(report, null, 2) + '\n');
  const sampled = report.channels.filter(c => c.streams.some(s => s.ok)).length;
  const browser = report.channels.filter(c => c.streams.some(s => s.browserCompatible)).length;
  console.log(`SUMMARY: ${sampled}/${report.channels.length} have a responsive media sample; ${browser} also passed Blink-origin CORS checks.`);
  const { spawnSync } = await import('node:child_process');
  const ffprobe = spawnSync('ffprobe', ['-version'], { encoding: 'utf8', timeout: 5000 });
  console.log(`FFPROBE_AVAILABLE: ${ffprobe.status === 0}`);
  if (ffprobe.status === 0) for (const name of ['Pro TV', 'AXN', 'TVR 1']) {
    const stream = catalog.channels.find(c => c.name === name)?.streams[0];
    if (!stream) continue;
    const headers = Object.entries(stream.headers || {}).map(([k, v]) => `${k}: ${v}\r\n`).join('');
    const probe = spawnSync('ffprobe', ['-v', 'error', '-rw_timeout', '8000000',
      ...(headers ? ['-headers', headers] : []), '-user_agent', browserAgent,
      '-show_entries', 'stream=codec_name,codec_type,width,height', '-of', 'json', stream.url],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 1048576 });
    let streams = []; try { streams = JSON.parse(probe.stdout).streams || []; } catch {}
    console.log(`CODECS ${name}: ${JSON.stringify({ status: probe.status, streams })}`);
  }
  // Read only the player's public bundle; never execute third-party code here.
  try {
    const response = await fetch('http://webtv.iptvblinkplayer.com/static/js/main.fbeb6aa4.js', { signal: AbortSignal.timeout(15000) });
    const code = await response.text();
    if (response.ok && code.length < 10000000) for (const term of ['direct_source', 'container_extension', 'application/x-mpegURL']) {
      const position = code.indexOf(term);
      console.log(`BLINK_CODE ${term}: ${position < 0 ? 'not found' : code.slice(Math.max(0, position - 250), position + 550)}`);
    }
  } catch { console.log('BLINK_CODE: public bundle could not be retrieved'); }
}
