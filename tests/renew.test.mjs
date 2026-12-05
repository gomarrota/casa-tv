import test from 'node:test';
import assert from 'node:assert/strict';
import { renewDomain } from '../server/renew.mjs';

const now = Date.parse('2027-07-01T00:00:00Z');
const env = { DNSHE_API_KEY: 'test-key', DNSHE_API_SECRET: 'test-secret' };
const item = extra => ({ id: 5411491843, full_domain: 'telecasa.us.ci', status: 'active', expires_at: '2027-12-06 00:24:00', never_expires: 0, ...extra });
function mock(items, renewal = { success: true, charged_amount: 0 }) {
  const calls = [];
  let reads = 0;
  return { calls, fetcher: async (url, options) => {
    calls.push({ action: url.searchParams.get('action'), options });
    assert.equal(url.origin, 'https://api005.dnshe.com');
    assert.equal(url.searchParams.has('api_key'), false);
    assert.equal(options.headers['X-API-Secret'], 'test-secret');
    return Response.json(options.method === 'POST' ? renewal : { success: true, subdomains: [items[Math.min(reads++, items.length - 1)]] });
  } };
}
test('renews only the exact domain and verifies a free extension of expiry', async () => {
  const api = mock([item(), item({ expires_at: '2028-12-06 00:24:00' })]);
  assert.equal((await renewDomain({ env, now, fetcher: api.fetcher })).state, 'renewed');
  assert.deepEqual(api.calls.map(c => c.action), ['list', 'renew', 'list']);
  assert.deepEqual(JSON.parse(api.calls[1].options.body), { subdomain_id: 5411491843 });
});
test('permanent and not-yet-due domains cause no write', async () => {
  for (const value of [item({ never_expires: 1 }), item({ expires_at: '2028-12-06 00:24:00' })]) {
    const api = mock([value]);
    await renewDomain({ env, now, fetcher: api.fetcher });
    assert.equal(api.calls.length, 1);
  }
});
test('wrong domain, unknown expiry, inactive or expiring domains cannot be renewed', async () => {
  for (const extra of [{ full_domain: 'other.us.ci' }, { id: 2 }, { expires_at: null }, { status: 'suspended' }, { expires_at: '2027-07-10 00:00:00' }, { expires_at: '2026-07-10 00:00:00' }]) {
    const api = mock([item(extra)]);
    await assert.rejects(renewDomain({ env, now, fetcher: api.fetcher }));
    assert.equal(api.calls.length, 1);
  }
});
test('unverified cost or expiry does not report a successful renewal', async () => {
  for (const result of [{ success: true }, { success: true, charged_amount: 2 }, { success: true, charged_amount: 0 }]) {
    const api = mock([item()], result);
    await assert.rejects(renewDomain({ env, now, fetcher: api.fetcher }));
  }
});
