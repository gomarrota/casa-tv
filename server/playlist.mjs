import { createHash } from 'node:crypto';

export const COUNTRIES = { RO: { id: '1', name: 'Romania' }, ES: { id: '2', name: 'Spain' } };
export const cleanName = name => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/\b(uhd|fhd|hd|sd|4k|1080p|720p)\b/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = new Map(Object.entries({
  'tvr 1': 'RO', 'tvr 2': 'RO', 'tvr 3': 'RO', 'tvr international': 'RO',
  'pro tv': 'RO', 'protv': 'RO', 'digi 24': 'RO', 'digi24': 'RO', 'romania tv': 'RO',
  'antena 1': 'RO', 'antena 3 cnn': 'RO', 'b1 tv': 'RO', 'trinitas tv': 'RO',
  'la 1': 'ES', 'la 2': 'ES', 'antena 3': 'ES', 'telecinco': 'ES', 'lasexta': 'ES',
  'cuatro': 'ES', 'canal 24 horas': 'ES', 'teledeporte': 'ES'
}));

function displayPart(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (line[i] === ',' && !quoted) return line.slice(i + 1).trim();
  }
  return '';
}

export function countryFor(attrs, name, forcedCountry, channelCountries = {}) {
  if (COUNTRIES[forcedCountry]) return forcedCountry;
  const explicit = (attrs['tvg-country'] || attrs.country || '').toUpperCase();
  if (COUNTRIES[explicit]) return explicit;
  const id = (attrs['tvg-id'] || '').split('@')[0];
  if (channelCountries[id]) return channelCountries[id];
  const suffix = id.match(/\.(ro|es)$/i);
  if (suffix) return suffix[1].toUpperCase();
  const group = attrs['group-title'] || '';
  if (/^(RO|Romania|România|Romanian)$/i.test(group)) return 'RO';
  if (/^(ES|Spain|España|Espana)$/i.test(group)) return 'ES';
  // Samsung's market IDs distinguish Spain from ESPN and Spanish-language US feeds.
  if (/^ES\d/.test(attrs['channel-id'] || id)) return 'ES';
  return aliases.get(cleanName(name)) || null;
}

export function parseM3u(text, source, channelCountries = {}) {
  if (!/^\s*#EXTM3U/m.test(text)) throw new Error('Source is not an M3U playlist');
  const entries = [];
  let pending;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      const attrs = Object.fromEntries([...line.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
      const name = displayPart(line) || attrs['tvg-name'] || '';
      pending = { attrs, name, headers: {} };
    } else if (pending && line.startsWith('#EXTVLCOPT:')) {
      const match = line.match(/^#EXTVLCOPT:http-(user-agent|referrer|referer)=(.*)$/i);
      if (match) pending.headers[match[1].toLowerCase() === 'user-agent' ? 'User-Agent' : 'Referer'] = match[2];
    } else if (pending && line && !line.startsWith('#')) {
      const [address, options = ''] = line.split('|', 2);
      for (const [key, val] of new URLSearchParams(options)) {
        if (/^(User-Agent|Referer|Origin)$/i.test(key)) pending.headers[key] = val;
      }
      const country = countryFor(pending.attrs, pending.name, source.country, channelCountries);
      let url;
      try { url = new URL(address); } catch { pending = undefined; continue; }
      if (country && pending.name && ['http:', 'https:'].includes(url.protocol)) {
        const tvgId = (pending.attrs['tvg-id'] || '').split('@')[0];
        // This entry is mislabeled in a source list. PRO TV News is a separate service.
        if (tvgId.toLowerCase() === 'protv.ro' && url.pathname.includes('/cme-ro-voyo-news/')) {
          pending = undefined;
          continue;
        }
        const name = pending.name.replace(/^(RO|ES)\s*[:|]\s*/i,
          (prefix, tag) => tag.toUpperCase() === country ? '' : prefix);
        const identity = tvgId || cleanName(name);
        entries.push({ key: `${country}:${identity}`, tvgId, country, name,
          logo: /^https?:\/\//i.test(pending.attrs['tvg-logo'] || '') ? pending.attrs['tvg-logo'] : '',
          url: url.href, headers: pending.headers, source: source.id });
      }
      pending = undefined;
    }
  }
  return entries;
}

export function makeCatalog(entries, previous = null) {
  const grouped = new Map();
  const ids = new Map((previous?.channels || []).map(c => [c.key, c.id]));
  const used = new Set(ids.values());
  for (const entry of entries) {
    let c = grouped.get(entry.key);
    if (!c) {
      let id = ids.get(entry.key);
      if (!id) {
        id = (createHash('sha256').update(entry.key).digest().readUInt32BE(0) & 0x7fffffff) || 1;
        while (used.has(id)) id = (id % 0x7fffffff) + 1;
        used.add(id);
      }
      c = { id, key: entry.key, name: entry.name, country: entry.country, categoryId: COUNTRIES[entry.country].id,
        tvgId: entry.tvgId, logo: entry.logo, streams: [] };
      grouped.set(entry.key, c);
    }
    if (!c.streams.some(s => s.url === entry.url && JSON.stringify(s.headers) === JSON.stringify(entry.headers) && JSON.stringify(s.resolver) === JSON.stringify(entry.resolver))) {
      c.streams.push({ url: entry.url, headers: entry.headers, source: entry.source, ...(entry.resolver ? { resolver: entry.resolver } : {}) });
    }
  }
  return { version: 1, updatedAt: new Date().toISOString(),
    channels: [...grouped.values()].sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name)) };
}
