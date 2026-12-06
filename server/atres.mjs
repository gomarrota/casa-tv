import { parseM3u } from './playlist.mjs';

// The public discovery sequence is also supported by Streamlink's Atresplayer plugin.
const services = {
  antena3: ['Antena 3', 'Antena3.es'],
  lasexta: ['laSexta', 'LaSexta.es'],
  neox: ['Neox', 'Neox.es'],
  nova: ['Nova', 'Nova.es'],
  mega: ['Mega', 'Mega.es']
};
const types = new Set(['application/vnd.apple.mpegurl', 'application/hls+legacy', 'application/hls+ssai']);
const safe = value => String(value || '').replace(/[\r\n"]/g, '');

async function api(address, fetcher) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.hostname !== 'api.atresplayer.com') throw new Error('Unexpected API address');
  const response = await fetcher(url.href, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Official live API unavailable');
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
      const video = await api(page.urlVideo, fetcher);
      if (video.error || !Array.isArray(video.sourcesLive)) return [];
      const [name, id] = services[slug];
      const lines = ['#EXTM3U'];
      for (const stream of video.sourcesLive) {
        if (!types.has(stream.type) || typeof stream.src !== 'string') continue;
        lines.push('#EXTINF:-1 tvg-id="' + id + '",' + name, safe(stream.src));
      }
      return parseM3u(lines.join('\n'), source);
    } catch { return []; }
  }));
  return entries.flat();
}
