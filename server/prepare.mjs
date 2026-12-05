import { readFile } from 'node:fs/promises';
import { refresh } from './update.mjs';
let ready = false;
try {
  const catalog = JSON.parse(await readFile(new URL('../public/catalog.json', import.meta.url), 'utf8'));
  ready = catalog.version === 1 && Array.isArray(catalog.channels) && catalog.channels.length > 0;
} catch { /* First deployment: build the initial catalogue. */ }
if (!ready) await refresh();
