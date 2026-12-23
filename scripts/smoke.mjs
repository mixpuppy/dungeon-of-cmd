// Smoke test against a running server: node scripts/smoke.mjs [baseUrl]
// Covers static pages, solo run (create -> class -> combat turns) and a 2-player co-op flow.
const BASE = process.argv[2] ?? 'http://localhost:8088';

async function req(method, path, body, token) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers['x-player-token'] = token;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}
function check(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
  console.log('ok  ', msg);
}

// Static pages
for (const p of ['/', '/job/cmd/ABC123/console']) {
  const r = await req('GET', p);
  check(r.status === 200 && String(r.data).includes('<div id="root">'), `GET ${p} serves the client`);
}
check((await req('GET', '/api/health')).data.ok === true, 'GET /api/health');

// Solo run
const solo = await req('POST', '/api/rooms', { nickname: 'kim', solo: true, difficulty: 'NORMAL' });
check(solo.status === 200 && solo.data.code, `solo room created (${solo.data.code})`);
const { code, token } = solo.data;
let r = await req('POST', `/api/rooms/${code}/lobby`, { cls: 'dealer', ready: true }, token);
check(r.status === 200, 'solo: class dealer + ready starts the run');
let v = (await req('GET', `/api/rooms/${code}/state`, undefined, token)).data;
check(v.room.status === 'running' && v.state.phase === 'vote', `solo: run started, phase=${v.state.phase}`);
check((await req('GET', `/api/rooms/${code}/state`, undefined, 'bad-token')).status === 401, 'invalid token is rejected');

// Play until the first combat ends or 40 steps pass.
let sawCombat = false;
for (let i = 0; i < 40; i++) {
  v = (await req('GET', `/api/rooms/${code}/state`, undefined, token)).data;
  const s = v.state;
  let action;
  if (s.phase === 'vote') action = { type: 'vote', choice: 1 };
  else if (s.phase === 'combat') {
    sawCombat = true;
    const e = s.enemies.find((x) => x.alive);
    action = { type: 'atk', target: e.uid };
  } else if (s.phase === 'reward') action = { type: 'pick', choice: 1 };
  else if (s.phase === 'shop') action = { type: 'leave' };
  else if (s.phase === 'event') action = { type: 'choose', choice: 1 };
  else if (s.phase === 'campfire') action = { type: 'rest' };
  else break;
  const before = s.version;
  r = await req('POST', `/api/rooms/${code}/act`, { action }, token);
  check(r.status === 200 && r.data.resolved === true, `solo step ${i + 1}: ${s.phase} ${JSON.stringify(action)} resolved instantly`);
  const after = (await req('GET', `/api/rooms/${code}/state`, undefined, token)).data.state;
  if (after.version <= before) check(false, 'state version did not advance');
  if (sawCombat && after.phase !== 'combat') break;
}
check(sawCombat, 'solo: played combat turns');
r = await req('POST', `/api/rooms/${code}/act`, { action: { type: 'atk', target: 'e99' } }, token);
check(r.status === 400, `invalid action rejected: ${r.data.error}`);

// Co-op: 2 players
const host = (await req('POST', '/api/rooms', { nickname: 'lee', solo: false, maxPlayers: 2, timeout: '1h' })).data;
const guest = (await req('POST', `/api/rooms/${host.code}/join`, { nickname: 'park' })).data;
check(!!guest.token, `co-op: guest joined ${host.code}`);
check((await req('POST', `/api/rooms/${host.code}/join`, { nickname: 'choi' })).status === 409, 'co-op: room full is rejected');
await req('POST', `/api/rooms/${host.code}/lobby`, { cls: 'tank', ready: true }, host.token);
await req('POST', `/api/rooms/${host.code}/lobby`, { cls: 'healer', ready: true }, guest.token);
v = (await req('GET', `/api/rooms/${host.code}/state`, undefined, host.token)).data;
check(v.room.status === 'running', 'co-op: run auto-starts when everyone is ready');
check(v.deadline !== null, 'co-op: turn deadline is set');
r = await req('POST', `/api/rooms/${host.code}/act`, { action: { type: 'vote', choice: 1 } }, host.token);
check(r.data.resolved === false, 'co-op: first vote waits for the party');
v = (await req('GET', `/api/rooms/${host.code}/state`, undefined, guest.token)).data;
check(v.submitted.length === 1 && v.mySubmission === null, 'co-op: guest sees 1 submission but not its content');
r = await req('POST', `/api/rooms/${host.code}/act`, { action: { type: 'vote', choice: 1 } }, guest.token);
check(r.data.resolved === true, 'co-op: second vote resolves the phase');
v = (await req('GET', `/api/rooms/${host.code}/state`, undefined, guest.token)).data;
check(v.state.phase !== 'vote', `co-op: moved on to ${v.state.phase}`);

// SSE stream answers with an event
const ctrl = new AbortController();
const sse = await fetch(`${BASE}/api/rooms/${host.code}/events?token=${encodeURIComponent(host.token)}`, { signal: ctrl.signal });
const reader = sse.body.getReader();
const { value } = await reader.read();
check(sse.headers.get('content-type')?.includes('text/event-stream') && new TextDecoder().decode(value).includes('retry'), 'SSE stream opens');
ctrl.abort();

check(Array.isArray((await req('GET', '/api/hall')).data), 'GET /api/hall');
console.log('\nSMOKE TEST PASSED');
