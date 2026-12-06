export async function resolveStream(stream, { fetcher = fetch, signal = AbortSignal.timeout(15000) } = {}) {
  if (!stream.resolver) return stream.url;
  const api = new URL(stream.url);
  if (stream.resolver.provider !== 'atresplayer' || !['application/vnd.apple.mpegurl', 'application/hls+legacy'].includes(stream.resolver.format) || api.protocol !== 'https:' ||
      api.hostname !== 'api.atresplayer.com' || !/^\/player\/v1\/live\/[a-f0-9]{24}$/.test(api.pathname)) {
    throw new Error('unsupported-address');
  }
  const response = await fetcher(api.href, { signal,
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } });
  if (!response.ok) throw new Error('http-' + response.status);
  const data = await response.json();
  if (data.error) throw new Error('http-403');
  const source = data.sourcesLive?.find(s => s.type === stream.resolver.format);
  if (!source || !/^https:\/\//.test(source.src)) throw new Error('not-a-video-playlist');
  return source.src;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const categories = [{ category_id: '1', category_name: 'Romania', parent_id: 0 },
  { category_id: '2', category_name: 'Spain', parent_id: 0 }];

let lastCatalog = null;
let nextRefresh = 0;
async function loadCatalog(env, origin) {
  if (env.ASSETS) {
    const asset = await env.ASSETS.fetch(new Request(new URL('/catalog.json', origin)));
    if (!asset.ok) throw new Error('Catalogue unavailable');
    return asset.json();
  }
  if (lastCatalog && Date.now() < nextRefresh) return lastCatalog;
  try {
    const catalogUrl = new URL(env.CATALOG_URL || 'https://raw.githubusercontent.com/gomarrota/casa-tv/main/public/catalog.json');
    // Match the refresh interval so upstream CDN caches cannot keep an older list.
    catalogUrl.searchParams.set('_casa_refresh', String(Math.floor(Date.now() / 120000)));
    const response = await fetch(catalogUrl.href, {
      signal: AbortSignal.timeout(15000), cf: { cacheTtl: 120, cacheEverything: true }
    });
    if (!response.ok) throw new Error('Catalogue unavailable');
    const catalog = await response.json();
    if (catalog.version !== 1 || !Array.isArray(catalog.channels) || !catalog.channels.length) throw new Error('Invalid catalogue');
    lastCatalog = catalog;
    nextRefresh = Date.now() + 120000;
    return catalog;
  } catch (error) {
    if (lastCatalog) { nextRefresh = Date.now() + 30000; return lastCatalog; }
    throw error;
  }
}

async function equalSecret(a, b) {
  const encoder = new TextEncoder();
  const [aa, bb] = await Promise.all([a, b].map(x => crypto.subtle.digest('SHA-256', encoder.encode(x))));
  const av = new Uint8Array(aa), bv = new Uint8Array(bb);
  let diff = 0; for (let i = 0; i < av.length; i++) diff |= av[i] ^ bv[i];
  return diff === 0;
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method)) return json({ error: 'Method not allowed' }, 405);
  if (url.pathname === '/') return json({ service: 'Casa TV', api: 'Xtream-compatible live TV API' });
  if (!env.XTREAM_USERNAME || !env.XTREAM_PASSWORD) return json({ error: 'Server credentials have not been configured' }, 503);
  const route = url.pathname.match(/^\/live\/([^/]+)\/([^/]+)\/(\d+)\.(m3u8|ts)$/);
  let username = url.searchParams.get('username') || '', password = url.searchParams.get('password') || '';
  try { if (route) { username = decodeURIComponent(route[1]); password = decodeURIComponent(route[2]); } } catch { return json({ error: 'Invalid path' }, 400); }
  const [userOK, passOK] = await Promise.all([equalSecret(username, env.XTREAM_USERNAME), equalSecret(password, env.XTREAM_PASSWORD)]);
  if (!userOK || !passOK) return json({ user_info: { auth: 0, status: 'Disabled' } }, 401);
  // Every path, including the static catalogue, passes authentication. Credentials are secrets, never bundled assets.
  if (!['/player_api.php', '/get.php', '/xmltv.php'].includes(url.pathname) && !route) return json({ error: 'Not found' }, 404);
  let catalog;
  try { catalog = await loadCatalog(env, url); }
  catch { return json({ error: 'No channel catalogue available yet' }, 503); }
  const channels = catalog.channels || [];
  if (route) {
    const channel = channels.find(c => c.id === Number(route[3]));
    if (!channel?.streams?.length) return json({ error: 'Channel not found' }, 404);
    const index = Number(url.searchParams.get('source') || 0);
    if (!Number.isInteger(index) || index < 0 || !channel.streams[index]) return json({ error: 'Stream option not found' }, 404);
    try {
      const target = await resolveStream(channel.streams[index]);
      return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } });
    } catch (error) {
      return json({ error: 'Upstream live source is unavailable in this region' }, error.message === 'http-403' ? 403 : 502);
    }
  }
  const playUrl = (c, index = 0) => `${url.origin}/live/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${c.id}.m3u8${index ? '?source=' + index : ''}`;
  if (url.pathname === '/xmltv.php') return new Response('<?xml version="1.0" encoding="UTF-8"?><tv generator-info-name="Casa TV"></tv>', {
    headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'no-store' } });
  if (url.pathname === '/get.php') {
    const safe = s => String(s || '').replace(/["\r\n]/g, '');
    const lines = ['#EXTM3U'];
    for (const c of channels) {
      lines.push(`#EXTINF:-1 tvg-id="${safe(c.tvgId)}" tvg-logo="${safe(c.logo)}" group-title="${c.country === 'RO' ? 'Romania' : 'Spain'}",${safe(c.name)}`);
      lines.push(playUrl(c));
    }
    return new Response(lines.join('\n') + '\n', { headers: { 'Content-Type': 'audio/x-mpegurl', 'Cache-Control': 'no-store' } });
  }
  const action = url.searchParams.get('action');
  if (!action) return json({ user_info: { username, password, message: `Updated ${catalog.updatedAt}`, auth: 1, status: 'Active',
    exp_date: null, is_trial: '0', active_cons: '0', created_at: '0', max_connections: '1', allowed_output_formats: ['m3u8'] },
    server_info: { url: url.hostname, port: url.port || (url.protocol === 'https:' ? '443' : '80'), https_port: '443',
      server_protocol: url.protocol.slice(0, -1), rtmp_port: '0', timezone: 'UTC', timestamp_now: Math.floor(Date.now() / 1000),
      time_now: new Date().toISOString().slice(0, 19).replace('T', ' ') },
    casa_info: { updated_at: catalog.updatedAt, source_status: catalog.sources || [] } });
  if (action === 'get_live_categories') return json(categories);
  if (action === 'get_live_streams') {
    const category = url.searchParams.get('category_id');
    return json(channels.filter(c => !category || c.categoryId === category).map((c, i) => ({
      num: i + 1, name: c.name, stream_type: 'live', stream_id: c.id, stream_icon: c.logo || '',
      epg_channel_id: c.tvgId || '', added: '0', category_id: c.categoryId, category_ids: [Number(c.categoryId)],
      custom_sid: '', tv_archive: 0, direct_source: playUrl(c), tv_archive_duration: 0,
      container_extension: 'm3u8', casa_key: c.key, casa_streams: c.streams.map((stream, index) => stream.resolver ? { ...stream, url: playUrl(c, index) } : stream)
    })));
  }
  if (action === 'get_short_epg' || action === 'get_simple_data_table') return json({ epg_listings: [] });
  if (['get_vod_categories', 'get_vod_streams', 'get_series_categories', 'get_series'].includes(action)) return json([]);
  return json({ error: 'Unsupported action' }, 400);
}

// Web players call the API from their own origin. Keep authentication in the
// handler; CORS only makes its existing responses readable by those players.
export async function handle(request, env) {
  const response = request.method === 'OPTIONS'
    ? new Response(null, { status: 204 })
    : await handleRequest(request, env);
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Accept, Content-Type');
  headers.set('Cache-Control', 'no-store');
  if (response.status === 405) headers.set('Allow', 'GET, HEAD, OPTIONS');
  return new Response(request.method === 'HEAD' ? null : response.body, {
    status: response.status, statusText: response.statusText, headers
  });
}

export default { fetch: handle };
