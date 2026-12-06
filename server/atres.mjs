import { parseM3u } from './playlist.mjs';

// The public discovery sequence is also supported by Streamlink's Atresplayer plugin.
const services = {
  antena3: ['Antena 3', 'Antena3.es'],
  lasexta: ['laSexta', 'LaSexta.es'],
  neox: ['Neox', 'Neox.es'],
  nova: ['Nova', 'Nova.es'],
  mega: ['Mega', 'Mega.es']
};
const safe = value => String(value || '').replace(/[\r\n"]/g, '');

async function api(address, fetcher) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.hostname !== 'api.atresplayer.com') throw new Error('Unexpected API address');
  const response = await fetcher(url.href, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } });
  if (!response.ok) {
    let code = '';
    try { code = String((await response.json()).error || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0,60); } catch {}
    throw new Error('HTTP ' + response.status + (code ? ' ' + code : ''));
  }
  return response.json();
}

export async function parseAtres(text, source, fetcher = fetch) {
  const rows = JSON.parse(text).itemRows;
  if (!Array.isArray(rows)) throw new Error('Invalid live channel discovery response');
  const entries = await Promise.all(rows.map(async row => {
    const slug = row.link?.url?.match(/^\/directos\/([^/]+)\/$/)?.[1];
    if (!services[slug]) return [];
    try {
      const page = await api(row.link.href, fetcher);
      const [name, id] = services[slug];
      const lines = ['#EXTM3U', '#EXTINF:-1 tvg-id="' + id + '",' + name, safe(page.urlVideo)];
      const entry = parseM3u(lines.join('\n'), source)[0];
      if (!entry || !/^https:\/\/api\.atresplayer\.com\/player\/v1\/live\/[a-f0-9]{24}$/.test(entry.url)) return [];
      // Resolve at playback time. The official API chooses the viewer's region and expiry.
      return ['application/vnd.apple.mpegurl', 'application/hls+legacy'].map(format => ({
        ...entry, resolver: { provider: 'atresplayer', format }
      }));
    } catch (error) {
      console.log('Official Atresplayer ' + slug + ': ' + (/^HTTP \d/.test(error.message) ? error.message : 'discovery failed'));
      return [];
    }
  }));
  return entries.flat();
}
