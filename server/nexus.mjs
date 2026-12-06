import { parseM3u } from './playlist.mjs';

export function parseNexus(text, source) {
  const channels = JSON.parse(text);
  if (!Array.isArray(channels)) throw new Error('Invalid channel API response');
  const safe = value => String(value || '').replace(/[\r\n"]/g, '');
  const lines = ['#EXTM3U'];
  for (const channel of channels) {
    if (channel.country !== source.country || !Array.isArray(channel.streams)) continue;
    for (const stream of channel.streams) {
      if (typeof stream.url !== 'string') continue;
      lines.push('#EXTINF:-1 tvg-id="' + safe(channel.id) + '" tvg-logo="' + safe(channel.logo) + '",' + safe(channel.name));
      if (stream.referrer) lines.push('#EXTVLCOPT:http-referrer=' + safe(stream.referrer));
      if (stream.user_agent) lines.push('#EXTVLCOPT:http-user-agent=' + safe(stream.user_agent));
      lines.push(safe(stream.url));
    }
  }
  return parseM3u(lines.join('\n'), source);
}
