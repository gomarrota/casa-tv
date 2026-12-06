import { mkdir, readFile, writeFile } from 'node:fs/promises';
const catalog = JSON.parse(await readFile('public/catalog.json', 'utf8'));
const report = { date: new Date().toISOString().slice(0, 10),
  romania: catalog.channels.filter(c => !c.backupOf && c.country === 'RO').length,
  spain: catalog.channels.filter(c => !c.backupOf && c.country === 'ES').length,
  sources: catalog.sources, selection: catalog.selection, playback: catalog.playback };
await mkdir('status', { recursive: true });
await writeFile('status/channel-counts.json', JSON.stringify(report, null, 2) + '\n');
for (const [country, selection] of Object.entries(catalog.selection?.byCountry || {})) {
  console.log(`${country}: ${selection.available}/${selection.requested} requested channels; missing: ${selection.missing.join(', ') || 'none'}`);
}
if (catalog.playback) console.log(`Media samples: ${catalog.playback.sampled}; Blink CORS samples: ${catalog.playback.browserSampled}; unavailable: ${catalog.playback.unavailable.map(c => c.name).join(', ') || 'none'}`);
