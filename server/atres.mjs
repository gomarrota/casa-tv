import { parseM3u } from './playlist.mjs';

// The public discovery sequence is also supported by Streamlink's Atresplayer plugin.
const services = {
  antena3: ['Antena 3', 'Antena3.es', '5a6a165a7ed1a834493ebf6a'],
  lasexta: ['laSexta', 'LaSexta.es', '5a6a172c7ed1a834493ebf6b'],
  neox: ['Neox', 'Neox.es', '5a6a17da7ed1a834493ebf6d'],
  nova: ['Nova', 'Nova.es', '5a6a180b7ed1a834493ebf6e'],
  mega: ['Mega', 'Mega.es', '5a6a18357ed1a834493ebf6f']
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
  const entries = await Promise.all(Object.keys(services).map(async slug => {
    const row = rows.find(item => item.link?.url === '/directos/' + slug + '/');
    // The row is region-dependent. These five stable IDs were confirmed on the official Spanish pages.

    try {
      const page = row ? await api(row.link.href, fetcher)
        : { urlVideo: 'https://api.atresplayer.com/player/v1/live/' + services[slug][2] };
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
