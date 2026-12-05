import assert from 'node:assert/strict';

for (const scheme of ['http', 'https']) {
  const base = `${scheme}://telecasa.us.ci`;
  const options = { redirect: 'manual', signal: AbortSignal.timeout(20000) };
  const root = await fetch(base, options);
  assert.equal(root.status, 200, `${scheme}: root must answer directly without a redirect`);
  assert.equal((await root.json()).service, 'Casa TV');
  const denied = await fetch(`${base}/player_api.php`, { ...options, signal: AbortSignal.timeout(20000) });
  assert.equal(denied.status, 401, `${scheme}: API must require credentials`);
  assert.equal(denied.headers.get('access-control-allow-origin'), '*');
  assert.equal((await denied.json()).user_info.auth, 0);
  const preflight = await fetch(`${base}/player_api.php`, {
    ...options, signal: AbortSignal.timeout(20000), method: 'OPTIONS',
    headers: { Origin: 'http://watch.web4player.com', 'Access-Control-Request-Method': 'GET' }
  });
  assert.equal(preflight.status, 204, `${scheme}: web-player preflight`);
  console.log(`${scheme}: Casa TV answers directly, rejects unauthenticated access, and permits web-player preflight`);
}
