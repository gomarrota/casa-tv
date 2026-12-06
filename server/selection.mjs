import { createHash } from "node:crypto";
// Only these viewer-selected services may enter the published catalogue.
// IDs identify services, not individual stream URLs or quality variants.
const channel = (name, ids = [], aliases = []) => ({ name, ids, aliases });
export const requestedChannels = {
  RO: [
    channel('Pro TV', ['PROTV.ro']),
    channel('Antena 1', ['Antena1.ro']),
    channel('Kanal D', ['KanalD.ro']),
    channel('Romania TV', ['RomaniaTV.ro']),
    channel('DigiSport 1', ['DigiSport1.ro'], ['Digi Sport 1']),
    channel('Antena 3 CNN', ['Antena3CNN.ro']),
    channel('Antena Stars', ['AntenaStars.ro']),
    channel('Happy Channel', ['HappyChannel.ro']),
    channel('Realitatea Plus', ['RealitateaPlus.ro']),
    channel('Film Cafe', ['FilmCafe.hu']),
    channel('Pro Cinema'),
    channel('Digi 24', ['Digi24.ro']),
    channel('AMC', ['AMCEurope.uk'], ['AMC Europe Romania']),
    channel('Prima TV', ['PrimaTV.ro']),
    channel('National TV', ['NationalTV.ro']),
    channel('Prima Sport 1', ['PrimaSport1.ro']),
    channel('Diva', ['Diva.ro']),
    channel('TVR 1', ['TVR1.ro']),
    channel('B1TV', ['B1.ro'], ['B1', 'B1 TV']),
    channel('TVR 2', ['TVR2.ro']),
    channel('Cinemaraton', ['CineMaraton.ro']),
    channel('Kanal D2', ['KanalD2.ro']),
    channel('AXN', ['AXNCEE.es'], ['AXN CEE Romania']),
    channel('Favorit TV', ['FavoritTV.ro']),
    channel('Acasa', ['Acasa.ro']),
    channel('Disney Junior', ['DisneyJunior.ro']),
    channel('Minimax', ['Minimax.ro']),
    channel('ETNO', ['EtnoTV.ro'], ['Etno TV']),
    channel('AXN Black', ['AXNBlack.us']),
    channel('DigiSport 2', ['DigiSport2.ro'], ['Digi Sport 2']),
    channel('Film Mania'),
    channel('TraLaLa TV', ['TraLaLaTV.ro']),
    channel('Discovery', ['DiscoveryChannel.ro'], ['Discovery Channel']),
    channel('AXN White', ['AXNWhite.us']),
    channel('Cartoon Network', ['CartoonNetworkCEE.uk']),
    channel('Acasa Gold', ['AcasaGold.ro']),
    channel('Warner TV', ['WarnerTV.ro']),
    channel('History', ['History.ro']),
    channel('TVR Info', ['TVRInfo.ro']),
    channel('DigiSport 3', ['DigiSport3.ro'], ['Digi Sport 3'])
  ],
  ES: [
    channel('Antena 3'),
    channel('La 1', ['La1.es', 'ESBC4100001NZ']),
    channel('Telecinco'),
    channel('Cuatro'),
    channel('laSexta'),
    channel('La Séptima', ['LaSeptima.es']),
    channel('La 2', ['La2.es', 'ESBC4100002AG']),
    channel('FDF', [], ['Factoria de Ficcion']),
    channel('Neox'),
    channel('Nova', ['Nova.es']),
    channel('Energy'),
    channel('TRECE', ['Trece.es']),
    channel('DMAX', ['DMAX.es']),
    channel('Canal 24 Horas', ['24Horas.es'], ['24 Horas']),
    channel('Atreseries'),
    channel('Veo 7'),
    channel('Be Mad'),
    channel('Mega', ['Mega.es']),
    channel('DKISS'),
    channel('Divinity'),
    channel('Squirrel', ['Squirrel.es']),
    channel('Squirrel Dos', ['Squirrel2.es'], ['Squirrel 2']),
    channel('Boing', ['Boing.es']),
    channel('TEN'),
    channel('Teledeporte', ['Teledeporte.es', 'ESBC410000577']),
    channel('Real Madrid TV', ['RealMadridTV.es', 'ES3500003JZ']),
    channel('Clan', ['Clan.es']),
    channel('Aragón TV'),
    channel('Canal Sur'),
    channel('ETB2', ['ETB2.es']),
    channel('Telemadrid', ['Telemadrid.es', 'ES300030ZT']),
    channel('Castilla-La Mancha Media', ['CMMTV.es'], ['CMM TV', 'CMM', 'Castilla La Mancha Television']),
    channel('TPA', [], ['TPA 7']),
    channel('DAZN LaLiga'),
    channel('LaLiga TV por M+', [], ['M+ LaLiga TV', 'LaLiga TV por Movistar Plus+']),
    channel('Movistar Plus+')
  ]
};

const identity = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\[[^\]]*\]/g, '')
  .replace(/\((?:\d{3,4}[pi]|hd|sd|fhd|uhd|4k|spain|romania)\)/g, '')
  .replace(/\b(?:uhd|fhd|hd|sd|4k|\d{3,4}[pi])\b/g, '')
  .replace(/[^a-z0-9+]/g, '');

export function selectCatalog(catalog, previous = null) {
  const channels = [];
  const byCountry = {};
  for (const [country, wanted] of Object.entries(requestedChannels)) {
    const missing = [];
    let available = 0;
    for (const spec of wanted) {
      const names = new Set([spec.name, ...spec.aliases].map(identity));
      const ids = spec.ids.map(id => id.toLowerCase());
      const selectionKey = `${country}:${identity(spec.name)}`;
      const matches = catalog.channels.filter(c => {
        if (c.country !== country || !c.streams?.length) return false;
        const id = (c.tvgId || '').split('@')[0].toLowerCase();
        if (ids.includes(id)) return true;
        // A structured ID takes precedence over a potentially ambiguous name.
        // This excludes e.g. La1Canarias.es even if its display name is "La 1".
        if (/\.[a-z]{2,}$/.test(id)) return names.has(identity(id.replace(/\.[^.]+$/, '')));
        return names.has(identity(c.name));
      });
      if (!matches.length) { missing.push(spec.name); continue; }
      matches.sort((a, b) => {
        const rank = c => { const i = ids.indexOf((c.tvgId || '').toLowerCase()); return i < 0 ? ids.length : i; };
        return rank(a) - rank(b);
      });
      const anchor = previous?.channels?.find(c => c.selectionKey === selectionKey);
      const primary = matches.find(c => c.key === anchor?.key) || matches[0];
      const streams = [], seen = new Set();
      for (const candidate of [primary, ...matches.filter(c => c !== primary)]) for (const stream of candidate.streams) {
        const signature = JSON.stringify([stream.url, Object.entries(stream.headers || {}).sort(), stream.resolver]);
        if (!seen.has(signature)) { seen.add(signature); streams.push(stream); }
      }
      channels.push({ ...primary, ...(anchor ? { id: anchor.id, key: anchor.key } : {}),
        name: spec.name, selectionKey, streams });
      available++;
    }
    byCountry[country] = { requested: wanted.length, available, missing };
  }
  return { ...catalog, channels, selection: {
    requested: Object.values(requestedChannels).reduce((sum, list) => sum + list.length, 0),
    available: channels.length, byCountry
  } };
}

export function publishBackups(catalog) {
  const occupied = new Set(catalog.channels.map(c => c.id));
  const channels = [], withBackup = [], withoutBackup = [];
  for (const channel of catalog.channels) {
    channels.push(channel);
    const primary = new URL(channel.streams[0].url);
    const candidates = channel.streams.slice(1).filter(stream => {
      // This feed passed the media probe but repeatedly stalled in Blink.
      if (channel.name === 'Clan' && stream.url === 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=15620') return false;
      const url = new URL(stream.url);
      return url.host !== primary.host || url.pathname !== primary.pathname || JSON.stringify(stream.resolver) !== JSON.stringify(channel.streams[0].resolver);
    });
    const score = stream => stream.health?.browserCompatible ? 0 : stream.health?.ok ? 1 : stream.resolver?.provider === 'atresplayer' ? 2 : 3;
    candidates.sort((a, b) => score(a) - score(b));
    const preferred = candidates.filter(stream => score(stream) === score(candidates[0]));
    const broadcaster = preferred.find(s => {
      const url = new URL(s.url);
      if (channel.name === 'Real Madrid TV') return url.hostname === 'rmtv.akamaized.net' && url.pathname.includes('/rmtv-es-web/');
      if (channel.name === 'La 2') return url.hostname === 'rtvelivestream.rtve.es';
      return false;
    });
    const backup = broadcaster || preferred.find(s => new URL(s.url).host !== primary.host) || preferred[0];
    const label = { country: channel.country, name: channel.name };
    if (!backup) { withoutBackup.push(label); continue; }
    const key = channel.key + ':backup';
    let id = (createHash('sha256').update(key).digest().readUInt32BE(0) & 0x7fffffff) || 1;
    while (occupied.has(id)) id = id % 0x7fffffff + 1;
    occupied.add(id);
    channels.push({ ...channel, key, selectionKey: channel.selectionKey + ':backup',
      id, name: channel.name + ' (Backup)', streams: [backup], backupOf: channel.id });
    withBackup.push({ ...label, ...(backup.health?.browserCompatible ? {} : { verification: backup.health?.ok ? 'native player required' : 'unverified' }) });
  }
  return { ...catalog, channels, playback: { ...catalog.playback, withBackup, withoutBackup } };
}
