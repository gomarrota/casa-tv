import { parseM3u } from './playlist.mjs';

// Read the project's published, direct HLS links. Embedded pages, registration,
// DRM, and YouTube URLs are not converted into unofficial stream URLs.
export function parseTdtMarkdown(text, source) {
  if (!text.includes('Canales de Televisi') || !text.includes('M3U8')) throw new Error('Invalid TDTChannels document');
  const rename = { '24h': 'Canal 24 Horas', 'Castilla-La Mancha Media (CMM)': 'Castilla-La Mancha Media',
    'TV Canaria (RTVC)': 'Televisión Canaria' };
  const lines = ['#EXTM3U'];
  for (const row of text.split(/\r?\n/)) {
    let columns = row.split('|').map(s => s.trim());
    if (!columns[0]) columns.shift();
    if (columns.length < 6 || !columns[1].includes('[m3u8')) continue;
    const [rawName, links, , image, , info] = columns;
    if (/(?:^|,)(?:REG|NOEM|REF\w*)(?:,|$)/.test(info)) continue;
    const name = rename[rawName] || rawName;
    const logo = image.match(/\[logo\]\((https?:\/\/[^\s)]+)\)/)?.[1] || '';
    for (const match of links.matchAll(/\[m3u8[^\]]*\]\((https?:\/\/[^\s)]+)\)/gi)) {
      lines.push(`#EXTINF:-1 tvg-logo="${logo.replace(/"/g, '')}",${name}`, match[1]);
    }
  }
  return parseM3u(lines.join('\n'), { ...source, country: 'ES' });
}
