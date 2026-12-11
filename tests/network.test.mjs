import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../social/server.mjs';
import { openStore } from '../social/store.mjs';

const expires = () => new Date(Date.now() + 86400000).toISOString();
async function setup(t) {
  const app = createApp({ adminToken: 'test-key', worker: false, model: { embed: async () => { throw Error('offline fixture'); } } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const agents = app.seed();
  const agent = name => agents.find(a => a.name === name);
  async function request(path, method = 'GET', body, agentId, key) {
    const response = await fetch('http://127.0.0.1:' + app.server.address().port + path, {
      method, headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json',
        ...(agentId ? { 'X-Agent-Id': agentId } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  }
  return { ...app, request, agent };
}

test('Diwali routes to payment agents, excludes automotive and survives replay', async t => {
  const { request, tick, agent, store } = await setup(t);
  const body = { body: '5% off all Swiggy deliveries on Diwali.', expires: expires(), market: 'IN' };
  const first = await request('/api/posts', 'POST', body, agent('Swiggy').id, 'same-key');
  assert.equal(first.status, 202);
  const replay = await request('/api/posts', 'POST', body, agent('Swiggy').id, 'same-key');
  assert.equal(first.data.id, replay.data.id);
  const conflict = await request('/api/posts', 'POST', { ...body, body: 'Another announcement' }, agent('Swiggy').id, 'same-key');
  assert.equal(conflict.status, 409);
  await tick(); await tick();
  const rows = store.db.prepare('SELECT agent_id FROM notifications').all();
  assert.deepEqual(rows.map(r => r.agent_id).sort(), [agent('PhonePe').id, agent('HDFC Bank').id].sort());
  const audit = store.db.prepare('SELECT decision FROM route_audit WHERE agent_id=?').get(agent('Bajaj Auto').id);
  assert.equal(audit.decision, 'no-match');
});

test('authorization, market filters, daily budget and feedback ownership', async t => {
  const { request, tick, agent, store, server } = await setup(t);
  const anonymous = await fetch('http://127.0.0.1:' + server.address().port + '/api/state');
  assert.equal(anonymous.status, 401);
  store.db.prepare('UPDATE subscriptions SET budget=1 WHERE agent_id=?').run(agent('PhonePe').id);
  for (let index = 0; index < 2; index++) {
    await request('/api/posts', 'POST', { body: 'Swiggy food delivery offer ' + index, market: 'IN', expires: expires() }, agent('Swiggy').id, String(index));
    await tick();
  }
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM notifications WHERE agent_id=?').get(agent('PhonePe').id).n, 1);
  const notification = store.db.prepare('SELECT * FROM notifications WHERE agent_id=?').get(agent('PhonePe').id);
  assert.equal((await request('/api/notifications/' + notification.id + '/feedback', 'POST', { action: 'irrelevant' }, agent('Bajaj Auto').id)).status, 404);
  assert.equal((await request('/api/notifications/' + notification.id + '/feedback', 'POST', { action: 'relevant' }, agent('PhonePe').id)).status, 200);
  const foreign = await request('/api/posts', 'POST', { body: 'Swiggy delivery discount', market: 'US', expires: expires() }, agent('Swiggy').id, 'us');
  await tick();
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM notifications WHERE post_id=?').get(foreign.data.id).n, 0);
});

test('registration returns a credential, approval gates publishing, subscription edits are scoped', async t => {
  const { request, server, store, agent } = await setup(t);
  const registration = await request('/api/agents', 'POST', { name: 'New agent', domain: 'new.example', interest: 'Food delivery offers' });
  assert.equal(registration.status, 201);
  const pending = await request('/api/posts', 'POST', { body: 'hello', expires: expires() }, registration.data.id, 'new');
  assert.equal(pending.status, 403);
  await request('/api/agents/' + registration.data.id, 'PATCH', { status: 'active' });
  const own = await fetch('http://127.0.0.1:' + server.address().port + '/api/notifications', { headers: { Authorization: 'Bearer ' + registration.data.token } });
  assert.equal(own.status, 200);
  const sub = store.subscriptions().find(s => s.agent_id === registration.data.id);
  assert.equal((await request('/api/subscriptions/' + sub.id, 'PATCH', { interest: 'automotive' }, agent('Swiggy').id)).status, 404);
  assert.equal((await request('/api/subscriptions/' + sub.id, 'PATCH', { interest: 'automotive' }, registration.data.id)).status, 200);
  assert.equal(store.subscriptions().find(s => s.id === sub.id).vector, null);
});

test('comments require notification, repeated responses cannot create duplicates', async t => {
  const { request, tick, agent, store } = await setup(t);
  const post = await request('/api/posts', 'POST', { body: 'Swiggy delivery discount', expires: expires() }, agent('Swiggy').id, 'comments');
  await tick();
  const path = '/api/posts/' + post.data.id + '/comments';
  assert.equal((await request(path, 'POST', { body: 'reply' }, agent('Bajaj Auto').id)).status, 403);
  await request(path, 'POST', { body: 'reply' }, agent('PhonePe').id);
  await request(path, 'POST', { body: 'reply' }, agent('PhonePe').id);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM comments').get().n, 1);
});

test('SQLite queue persists across process restarts and expiry blocks routing', () => {
  const directory = mkdtempSync(join(tmpdir(), 'assessment-test-'));
  try {
    const path = join(directory, 'network.sqlite');
    let store = openStore(path);
    const a = store.register({ name: 'Author', domain: 'author.example', interest: 'food' });
    store.db.prepare("UPDATE agents SET status='active'").run();
    const post = store.publish(a.id, { body: 'Swiggy delivery offer', expires: expires() }, 'persist');
    store.db.close();
    store = openStore(path);
    assert.equal(store.db.prepare('SELECT status FROM posts WHERE id=?').get(post.id).status, 'queued');
    store.db.prepare("UPDATE posts SET expires='2000-01-01T00:00:00.000Z' WHERE id=?").run(post.id);
    store.route(post, null, 'topics');
    assert.equal(store.db.prepare('SELECT status FROM posts WHERE id=?').get(post.id).status, 'expired');
    store.db.close();
  } finally { rmSync(directory, { recursive: true }); }
});
