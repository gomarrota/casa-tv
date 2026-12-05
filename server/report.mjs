import { mkdir, readFile, writeFile } from 'node:fs/promises';
const catalog = JSON.parse(await readFile('public/catalog.json', 'utf8'));
const report = { date: new Date().toISOString().slice(0, 10),
  romania: catalog.channels.filter(c => c.country === 'RO').length,
  spain: catalog.channels.filter(c => c.country === 'ES').length,
  sources: catalog.sources };
await mkdir('status', { recursive: true });
await writeFile('status/channel-counts.json', JSON.stringify(report, null, 2) + '\n');
