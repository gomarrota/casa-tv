import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { requestedChannels, selectCatalog, publishBackups } from '../server/selection.mjs';
import { parseM3u } from '../server/playlist.mjs';
import { refresh } from '../server/update.mjs';

const item = (id, country, tvgId, name = tvgId) => ({ id, key: `${country}:${tvgId}`, country, tvgId,
  categoryId: country === 'RO' ? '1' : '2', name, streams: [{ url: `https://media.example/${id}.m3u8`, headers: {} }] });
const catalog = channels => ({ version: 1, updatedAt: 'test', channels });

test('only requested services survive, with exact country and ID instead of similar names', () => {
  const result = selectCatalog(catalog([
    item(1, 'RO', 'PROTV.ro', 'PRO TV HD (1080p)'),
    item(2, 'RO', 'PROTVInternational.ro', 'Pro TV'),
    item(3, 'RO', 'DigiSport4.ro'),
    item(4, 'RO', 'AXNCEE.es'),
    item(5, 'ES', 'AXNWhite.us'),
    item(6, 'ES', 'Antena3Internacional.es', 'Antena 3'),
    item(7, 'ES', 'La1Canarias.es', 'La 1'),
    item(8, 'ES', 'CanalSurAndalucia.es', 'Canal Sur'),
    item(9, 'ES', 'RealMadridTVEnglish.es', 'Real Madrid TV'),
    item(10, 'ES', 'Squirrel2.es', 'Squirrel 2 (576p)'),
    item(11, 'RO', 'AMCEurope.uk', 'AMC Europe Romania (576i)')
  ]));
  assert.deepEqual(result.channels.map(c => c.name), ['Pro TV', 'AMC', 'AXN', 'Squirrel Dos']);
  assert.equal(result.selection.requested, 76);
  assert.equal(result.selection.byCountry.RO.requested, 40);
  assert.equal(result.selection.byCountry.ES.requested, 36);
  assert.ok(result.selection.byCountry.ES.missing.includes('Antena 3'));
  assert.ok(result.selection.byCountry.RO.missing.includes('Pro Cinema'));
  assert.equal(new Set(Object.values(requestedChannels).flat().map(c => c.name)).size, 76);
});

test('quality/source duplicates become alternatives while existing IDs stay stable after source changes', () => {
  const primary = item(30, 'ES', 'La1.es', 'La 1 (1080p)');
  const alternate = item(31, 'ES', 'ESBC4100001NZ', 'La 1');
  const first = selectCatalog(catalog([alternate, primary, primary]));
  assert.equal(first.channels.length, 1);
  assert.equal(first.channels[0].id, 30);
  assert.equal(first.channels[0].streams.length, 2);
  const second = selectCatalog(catalog([alternate]), first);
  assert.equal(second.channels[0].id, 30);
  assert.equal(second.channels[0].key, primary.key);
  assert.equal(second.channels[0].streams[0].url, alternate.streams[0].url);
});

test('a previously missing requested channel appears when a source supplies its exact identity', () => {
  const first = selectCatalog(catalog([]));
  const next = selectCatalog(catalog([item(20, 'RO', 'ProCinema.ro'), item(21, 'ES', 'Antena3.es')]), first);
  assert.deepEqual(next.channels.map(c => c.name), ['Pro Cinema', 'Antena 3']);
  assert.ok(!next.selection.byCountry.RO.missing.includes('Pro Cinema'));
  assert.ok(!next.selection.byCountry.ES.missing.includes('Antena 3'));
});

test('successive automatic refreshes and cached fallback keep the requested-only catalogue', async () => {
  const base = await mkdtemp(join(tmpdir(), 'casa-selection-'));
  const ro = '#EXTM3U\n#EXTINF:-1 tvg-id="PROTV.ro",Pro TV HD\nhttps://media.example/pro\n#EXTINF:-1 tvg-id="DigiSport4.ro",Digi Sport 4\nhttps://media.example/extra\n';
  const es = '#EXTM3U\n#EXTINF:-1 tvg-id="La1.es",La 1\nhttps://media.example/la1\n#EXTINF:-1 tvg-id="La1Canarias.es",La 1\nhttps://media.example/canarias\n';
  const config = { sources: [{ id: 'ro', country: 'RO', url: 'https://ro.example' }, { id: 'es', country: 'ES', url: 'https://es.example' }] };
  try {
    const first = await refresh({ base, config, fetcher: async u => new Response(u.includes('ro.example') ? ro : es) });
    const second = await refresh({ base, config, fetcher: async u => u.includes('ro.example') ? new Response('down', { status: 502 }) : new Response(es) });
    assert.deepEqual(second.channels.map(c => c.name), ['Pro TV', 'La 1']);
    assert.deepEqual(second.channels.map(c => c.id), first.channels.map(c => c.id));
    assert.equal(second.sources[0].state, 'cached');
    const published = JSON.parse(await readFile(join(base, 'public/catalog.json'), 'utf8'));
    assert.deepEqual(published.channels.map(c => c.name), ['Pro TV', 'La 1']);
    assert.ok(published.selection.byCountry.RO.missing.includes('Film Mania'));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('backups use distinct checked feeds and keep primary IDs stable', () => {
  const original = item(30, 'ES', 'La2.es', 'La 2');
  original.streams = [
    { url: 'https://one.example/live.m3u8?token=first' },
    { url: 'https://one.example/live.m3u8?token=other', health: { browserCompatible: true } },
    { url: 'https://blocked.example/live.m3u8', health: { browserCompatible: false } },
    { url: 'https://two.example/live.m3u8', health: { browserCompatible: true } }
  ];
  const result = publishBackups(catalog([original]));
  assert.equal(result.channels[0], original);
  assert.equal(result.channels[1].backupOf, 30);
  assert.equal(result.channels[1].streams[0].url, 'https://two.example/live.m3u8');
  assert.equal(result.channels[1].name, 'La 2 (Backup)');
  assert.equal(publishBackups(catalog([original])).channels[1].id, result.channels[1].id);
  const single = publishBackups(catalog([item(40, 'RO', 'PROTV.ro')]));
  assert.equal(single.channels.length, 1);
  assert.deepEqual(single.playback.withoutBackup, [{ country: 'RO', name: 'PROTV.ro' }]);
});

test('a mislabeled PRO TV News feed cannot become a main PRO TV backup', () => {
  const text = '#EXTM3U\n#EXTINF:-1 tvg-id="PROTV.ro",Pro TV\nhttps://cmero-ott-live.ssl.cdn.cra.cz/channels/cme-ro-voyo-news/playlist.m3u8\n';
  assert.equal(parseM3u(text, { id: 'test', country: 'RO' }).length, 0);
});

test('unverified backups remain labeled for owner review after checked feeds are preferred', () => {
  const channel = item(50, 'RO', 'KanalD.ro', 'Kanal D');
  channel.streams.push({ url: 'https://other.example/live.m3u8', health: { ok: false, reason: 'http-403' } });
  const result = publishBackups(catalog([channel]));
  assert.equal(result.channels.length, 2);
  assert.equal(result.playback.withBackup[0].verification, 'unverified');
});
