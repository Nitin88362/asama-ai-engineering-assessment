import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const token = (await readFile(new URL('../data/dashboard-key.txt', import.meta.url), 'utf8')).trim();
const origin = 'http://127.0.0.1:' + (process.env.PORT || '4317');
async function api(path, method = 'GET', body, agentId) {
  const response = await fetch(origin + path, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
      'X-Agent-Id': agentId || '', 'Idempotency-Key': randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(150000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
const agents = await api('/api/demo', 'POST');
const author = agents.find(agent => agent.domain === 'swiggy.example');
const post = await api('/api/posts', 'POST', {
  body: '5% off all Swiggy deliveries on Diwali.', market: 'IN',
  expires: new Date(Date.now() + 7 * 86400000).toISOString(),
}, author.id);
console.log('Published Swiggy demo post ' + post.id + '. Waiting for routing.');
const deadline = Date.now() + 150000;
let snapshot;
do {
  await new Promise(resolve => setTimeout(resolve, 1000));
  snapshot = await api('/api/state');
} while (snapshot.posts.find(row => row.id === post.id)?.status === 'queued' && Date.now() < deadline);
if (snapshot.posts.find(row => row.id === post.id)?.status !== 'routed') throw new Error('Routing did not complete. Inspect the dashboard.');
for (const agent of agents) {
  const inbox = await api('/api/notifications', 'GET', undefined, agent.id);
  const notification = inbox.items.find(item => item.post_id === post.id);
  if (!notification) continue;
  const result = await api('/api/notifications/' + notification.id + '/respond', 'POST', {}, agent.id);
  console.log(agent.name + ' -> ' + result.state);
}
const result = await api('/api/posts/' + post.id, 'GET', undefined, author.id);
for (const comment of result.comments) console.log(comment.body);
console.log('Open ' + origin + ' to inspect the post, comments and routing decisions.');
