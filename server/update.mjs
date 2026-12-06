import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseM3u, makeCatalog } from './playlist.mjs';
import { selectCatalog, publishBackups } from './selection.mjs';
import { parseTdtMarkdown } from './tdt.mjs';
import { parseNexus } from './nexus.mjs';
import { parseAtres } from './atres.mjs';
import { auditCatalog, rankCatalog } from './health.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async path => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
export async function atomicJson(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path + '.tmp', JSON.stringify(data));
  await rename(path + '.tmp', path);
}

export async function refresh({ base = root, fetcher = fetch, config, verifyStreams = false, streamFetcher = fetch } = {}) {
  config ||= await readJson(resolve(base, 'server/sources.json'));
  if (!config?.sources?.length) throw new Error('No sources configured');
  const cachePath = resolve(base, '.state/sources.json');
  const old = await readJson(cachePath) || {};
  const next = {};
  const reports = [];
  let freshCount = 0;
  for (const source of config.sources) {
    try {
      const response = await fetcher(source.url, {
        signal: AbortSignal.timeout(25000),
        headers: { 'User-Agent': 'CasaTV/0.1', ...(old[source.id]?.etag ? { 'If-None-Match': old[source.id].etag } : {}) }
      });
      let text;
      if (response.status === 304 && old[source.id]) text = old[source.id].text;
      else {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (Number(response.headers.get('content-length')) > 20 * 1024 * 1024) throw new Error('Source too large');
        const reader = response.body.getReader();
        const chunks = []; let size = 0;
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          size += value.length;
          if (size > 20 * 1024 * 1024) { await reader.cancel(); throw new Error('Source too large'); }
          chunks.push(value);
        }
        text = Buffer.concat(chunks).toString('utf8');
      }
      const entries = source.format === 'atres-live' ? await parseAtres(text, source, fetcher)
        : source.format === 'nexus-json' ? parseNexus(text, source)
        : source.format === 'tdt-markdown' ? parseTdtMarkdown(text, source) : parseM3u(text, source);
      // Avoid replacing a known country list with an empty or corrupt response.
      if (old[source.id]?.entries?.length && entries.length === 0) throw new Error('Source lost all matching channels');
      next[source.id] = { text, entries, etag: response.status === 304 ? old[source.id]?.etag : response.headers.get('etag') || undefined,
        checkedAt: new Date().toISOString() };
      reports.push({ id: source.id, state: 'fresh', count: entries.length });
      freshCount++;
    } catch (error) {
      if (old[source.id]) next[source.id] = old[source.id];
      reports.push({ id: source.id, state: old[source.id] ? 'cached' : 'unavailable', count: old[source.id]?.entries?.length || 0 });
      // Do not log stream URLs, credentials, or full upstream errors.
    }
  }
  if (!freshCount) throw new Error('No source could be refreshed; keeping the previous catalogue');
  const path = resolve(base, 'public/catalog.json');
  const previous = await readJson(path);
  let catalog = selectCatalog(makeCatalog(Object.values(next).flatMap(s => s.entries), previous), previous);
  if (!catalog.channels.length) throw new Error('No matching channels; previous catalogue preserved');
  catalog.sources = reports;
  if (verifyStreams) {
    const { report, results } = await auditCatalog(catalog, { fetcher: streamFetcher });
    const ranked = rankCatalog(catalog, results);
    if (!ranked.channels.length) throw new Error('Every stream failed playback checks; previous catalogue preserved');
    catalog = publishBackups(ranked);
    await atomicJson(resolve(base, 'status/stream-audit.json'), report);
  }
  await atomicJson(cachePath, next);
  await atomicJson(path, catalog);
  console.log(`Updated ${catalog.channels.length} channels (${reports.map(r => `${r.id}: ${r.state}, ${r.count}`).join('; ')})`);
  return catalog;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  refresh({ verifyStreams: true }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
