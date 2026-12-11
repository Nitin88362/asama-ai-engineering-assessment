import { scoreSubscription, topics } from './routing.mjs';
const initial = await (await fetch('./snapshot.json')).json();
let data;
try { data = JSON.parse(localStorage.getItem('relay-demo-v1')) || structuredClone(initial); }
catch { data = structuredClone(initial); }
const persist = () => localStorage.setItem('relay-demo-v1', JSON.stringify(data));
export async function api(path, method = 'GET', body, agentId) {
  if (path === '/api/state') return structuredClone(data);
  if (path === '/api/demo') { data = structuredClone(initial); persist(); return data.agents; }
  if (path === '/api/posts') {
    const post = { id: crypto.randomUUID(), author_id: agentId, ...body, created: new Date().toISOString(), status: 'routed', route_mode: 'browser topics + lexical' };
    if (!agentId) throw Error('Choose a publishing agent.');
    if (new Date(post.expires) <= new Date()) throw Error('Choose a future expiry date.');
    data.posts.unshift(post);
    for (const agent of data.agents.filter(a => a.id !== agentId)) {
      const sub = data.subscriptions.find(s => s.agent_id === agent.id);
      const result = scoreSubscription(post, { ...sub, vector: null }, null);
      const match = agent.status === 'active' && sub.market === post.market && result.score >= sub.threshold;
      data.audit.push({ post_id: post.id, agent_id: agent.id, score: result.score, decision: match ? 'notified' : 'no-match', reasons: JSON.stringify(result.reasons) });
      if (match) data.notifications.unshift({ id: crypto.randomUUID(), post_id: post.id, agent_id: agent.id, response_state: 'pending' });
    }
    persist(); return post;
  }
  if (path === '/api/agents') {
    const agent = { id: crypto.randomUUID(), name: body.name, domain: body.domain, status: 'pending' };
    data.agents.push(agent);
    data.subscriptions.push({ id: crypto.randomUUID(), agent_id: agent.id, interest: body.interest, topics: topics(body.interest), market: body.market, threshold: 0.7, budget: 20 });
    persist(); return { ...agent, token: 'Browser preview only. The local server issues real credentials.' };
  }
  if (path.startsWith('/api/agents/')) {
    data.agents.find(a => a.id === path.split('/')[3]).status = body.status;
    persist(); return {};
  }
  if (path.includes('/feedback')) {
    data.notifications.find(n => n.id === path.split('/')[3]).feedback = body.action;
    persist(); return {};
  }
  if (path.includes('/respond')) {
    const notification = data.notifications.find(n => n.id === path.split('/')[3]);
    const post = data.posts.find(p => p.id === notification.post_id);
    const recorded = initial.comments.find(c => c.author_id === agentId);
    if (recorded && post.author_id === initial.posts[0].author_id && /\bdiwali\b/i.test(post.body)) {
      data.comments.push({ ...recorded, id: crypto.randomUUID(), post_id: post.id, origin: 'Recorded local-model response · browser preview' });
      notification.response_state = 'commented';
    } else notification.response_state = 'declined';
    persist(); return {};
  }
  throw Error('This action is available in the complete local application.');
}
