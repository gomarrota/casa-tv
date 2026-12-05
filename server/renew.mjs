import { pathToFileURL } from 'node:url';

const endpoint = 'https://api005.dnshe.com/index.php';
const domain = 'telecasa.us.ci';
const domainId = '5411491843';
const day = 86400000;

function expiryTime(value) {
  if (typeof value !== 'string') return NaN;
  // DNSHE's examples omit the timezone. The ten-day margin below keeps the
  // renewal away from the boundary even if the account renders local time.
  return Date.parse(value.replace(' ', 'T') + (/Z$|[+-]\d\d:\d\d$/.test(value) ? '' : 'Z'));
}

export async function renewDomain({ env = process.env, fetcher = fetch, now = Date.now() } = {}) {
  if (!env.DNSHE_API_KEY || !env.DNSHE_API_SECRET) throw new Error('DNSHE renewal credentials are missing');
  async function api(action, params = {}, write = false) {
    const url = new URL(endpoint);
    url.searchParams.set('m', 'domain_hub');
    url.searchParams.set('endpoint', 'subdomains');
    url.searchParams.set('action', action);
    if (!write) for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const response = await fetcher(url, {
      method: write ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { 'X-API-Key': env.DNSHE_API_KEY, 'X-API-Secret': env.DNSHE_API_SECRET, 'Content-Type': 'application/json' },
      ...(write ? { body: JSON.stringify(params) } : {})
    });
    // Never log provider error bodies, headers, or credentials.
    if (!response.ok) throw new Error(`DNSHE request failed (HTTP ${response.status}); review manually`);
    const data = await response.json();
    if (data.success !== true) throw new Error('DNSHE did not confirm success; review manually');
    return data;
  }
  async function readDomain() {
    const data = await api('list', { search: 'telecasa', rootdomain: 'us.ci', per_page: 100, fields: 'all' });
    const match = data.subdomains?.find(d => String(d.id) === domainId &&
      (d.full_domain || `${d.subdomain}.${d.rootdomain}`) === domain);
    if (!match) throw new Error('Configured DNSHE domain and ID were not found together');
    return match;
  }
  const before = await readDomain();
  if (before.never_expires === true || String(before.never_expires) === '1') return { domain, state: 'permanent' };
  if (before.status !== 'active') throw new Error('Domain is not active; automatic renewal refused');
  const expires = expiryTime(before.expires_at);
  if (!Number.isFinite(expires)) throw new Error('Unknown domain expiry; automatic renewal refused');
  const daysLeft = Math.floor((expires - now) / day);
  if (daysLeft > 170) return { domain, state: 'not-due', daysLeft };
  if (daysLeft < 30) throw new Error('Domain is near or past expiry; review manually to avoid recovery charges');
  const result = await api('renew', { subdomain_id: Number(domainId) }, true);
  if (result.charged_amount === undefined || !Number.isFinite(Number(result.charged_amount)) || Number(result.charged_amount) !== 0)
    throw new Error('Provider did not confirm a zero-cost renewal; review manually');
  const after = await readDomain();
  if (!(expiryTime(after.expires_at) > expires)) throw new Error('Domain expiry did not advance; review manually');
  return { domain, state: 'renewed', expiresAt: after.expires_at, charged: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await renewDomain())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
