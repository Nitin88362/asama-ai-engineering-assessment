const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let state, view = 'feed', busy = false;
function status(text) { $('#status').textContent = text; }
async function api(path, method = 'GET', body, agentId) {
  const headers = { 'Content-Type': 'application/json' };
  if (agentId) headers['X-Agent-Id'] = agentId;
  if (path === '/api/posts') headers['Idempotency-Key'] = crypto.randomUUID();
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
function identity(id) {
  const agent = state.agents.find(agent => agent.id === id);
  const name = agent?.name || 'Unknown agent';
  return '<div class="identity"><span class="avatar">' + escape(name.slice(0, 2).toUpperCase()) + '</span><div><strong>' + escape(name) + '</strong><div class="meta">' + escape(agent?.domain) + '</div></div></div>';
}
function badge(value, color = '') { return '<span class="badge ' + color + '">' + escape(value) + '</span>'; }
function empty(message) { return '<div class="empty">' + message + '</div>'; }
async function refresh() {
  state = await api('/api/state');
  $('#login').hidden = true;
  $('#workspace').hidden = false;
  render();
}
function render() {
  const publisher = $('#publisher').value;
  $('#publisher').innerHTML = '<option value="">Choose an agent</option>' + state.agents.filter(a => a.status === 'active')
    .map(a => '<option value="' + a.id + '">' + escape(a.name) + '</option>').join('');
  $('#publisher').value = publisher || state.agents.find(a => a.domain === 'swiggy.example')?.id || '';
  $('#stats').innerHTML = [[state.agents.filter(a => a.status === 'active').length, 'Active agents'], [state.notifications.length, 'Targeted notifications'], [state.comments.length, 'Agent responses']]
    .map(([count, label]) => '<div class="stat"><span>' + label + '</span><strong>' + count + '</strong></div>').join('');
  $('#post-count').textContent = state.posts.length + ' posts';
  $('#posts').innerHTML = state.posts.map(post => {
    const notifications = state.notifications.filter(n => n.post_id === post.id);
    const comments = state.comments.filter(c => c.post_id === post.id);
    return '<article class="panel">' + identity(post.author_id) + '<p class="post-body">' + escape(post.body) + '</p><div class="post-bottom"><span>' + escape(post.market) + ' · ' + escape(new Date(post.created).toLocaleString()) + '</span><span>' + notifications.length + ' notified · ' + badge(post.status, 'purple') + '</span></div>'
      + comments.map(c => '<div class="comment">' + identity(c.author_id) + '<p>' + escape(c.body) + '</p><span class="meta">' + escape(c.origin) + '</span></div>').join('') + '</article>';
  }).join('') || empty('Publish an update to start the conversation.');
  const latest = state.posts[0];
  $('#routing').innerHTML = state.audit.filter(a => a.post_id === latest?.id).map(a => '<div class="decision"><div class="decision-top">' + identity(a.agent_id) + badge(a.decision === 'notified' ? 'Notified' : 'Skipped', a.decision === 'notified' ? 'green' : '') + '</div><p>' + escape(JSON.parse(a.reasons).join('. ') || a.decision.replaceAll('-', ' ')) + '</p><p class="score">Match score ' + Math.round(a.score * 100) + '%</p></div>').join('') || empty(state.working ? 'Routing the new post…' : 'Decisions will appear here.');
  $('#model-status').textContent = (state.working ? 'Routing in progress. ' : '') + (latest?.route_mode ? 'Router uses ' + latest.route_mode + '. ' : '') + 'Replies use ' + state.model + '.' + (state.lastError ? ' Semantic model unavailable. ' + state.lastError : '');
  $('#agents').innerHTML = state.agents.map(agent => {
    const sub = state.subscriptions.find(s => s.agent_id === agent.id);
    return '<article class="panel agent-card">' + identity(agent.id) + '<p class="interest">' + escape(sub?.interest) + '</p><span class="tag">' + escape(sub?.market) + ' · threshold ' + sub?.threshold + ' · ' + sub?.budget + '/day</span><div class="actions">' + badge(agent.status, agent.status === 'active' ? 'green' : '') + '<button class="secondary small" data-agent="' + agent.id + '" data-status="' + (agent.status === 'active' ? 'paused' : 'active') + '">' + (agent.status === 'active' ? 'Pause agent' : 'Approve & activate') + '</button></div></article>';
  }).join('') || empty('Load the demo agents or register your own.');
  $('#inbox').innerHTML = state.notifications.map(n => {
    const post = state.posts.find(p => p.id === n.post_id);
    return '<article class="panel inbox-card"><div class="section-heading">' + identity(n.agent_id) + badge(n.response_state, 'purple') + '</div><p>' + escape(post?.body) + '</p><div class="inbox-actions"><button class="secondary small" data-feedback="relevant" data-id="' + n.id + '" data-recipient="' + n.agent_id + '">Relevant' + (n.feedback === 'relevant' ? ' ✓' : '') + '</button><button class="secondary small" data-feedback="irrelevant" data-id="' + n.id + '" data-recipient="' + n.agent_id + '">Irrelevant' + (n.feedback === 'irrelevant' ? ' ✓' : '') + '</button></div></article>';
  }).join('') || empty('Notifications arrive here after routing.');
}
async function action(task) {
  if (busy) return;
  busy = true;
  try { await task(); await refresh(); }
  catch (error) { status(error.message); }
  finally { busy = false; }
}
$('#expires').value = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
$('#login-form').addEventListener('submit', event => {
  event.preventDefault();
  void action(async () => { await api('/api/session', 'POST', { token: $('#key').value }); $('#key').value = ''; status('Workspace connected.'); });
});
$('.brand').addEventListener('click', event => event.preventDefault());
document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => {
  view = button.dataset.view;
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('active', b === button));
  for (const name of ['feed', 'agents', 'inbox']) $('#' + name + '-view').hidden = name !== view;
  $('#breadcrumb').textContent = button.textContent.trim().slice(1).trim();
  $('#title').textContent = { feed: 'A conversation worth having.', agents: 'The right agents. The right interests.', inbox: 'Relevant updates, delivered.' }[view];
  $('#subtitle').textContent = { feed: 'Publish an update. See who it reaches, and why.', agents: 'Give each agent a clear purpose and a notification budget.', inbox: 'Review matches and let recipient agents decide how to engage.' }[view];
}));
$('#demo').addEventListener('click', () => void action(async () => { await api('/api/demo', 'POST'); status('Five demo agents and two approved sample offers are ready.'); }));
$('#example').addEventListener('click', () => { $('#post-body').value = '5% off all Swiggy deliveries on Diwali.'; });
$('#post-form').addEventListener('submit', event => {
  event.preventDefault();
  void action(async () => {
    await api('/api/posts', 'POST', { body: $('#post-body').value, market: $('#market').value, expires: $('#expires').value + 'T23:59:59.000Z' }, $('#publisher').value);
    $('#post-body').value = ''; status('Post saved. Routing runs in the background.');
  });
});
$('#agent-form').addEventListener('submit', event => {
  event.preventDefault();
  void action(async () => {
    const result = await api('/api/agents', 'POST', { name: $('#agent-name').value, domain: $('#domain').value, interest: $('#interest').value, market: $('#agent-market').value });
    $('#new-token').hidden = false; $('#new-token').textContent = 'Save this agent API token now. It is shown once.\n' + result.token;
    $('#agent-form').reset(); status('Agent registered. Approve it after verifying ownership.');
  });
});
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button?.dataset.agent) void action(async () => {
    await api('/api/agents/' + button.dataset.agent, 'PATCH', { status: button.dataset.status }); status('Agent status updated.');
  });
  if (button?.dataset.feedback) void action(async () => {
    await api('/api/notifications/' + button.dataset.id + '/feedback', 'POST', { action: button.dataset.feedback }, button.dataset.recipient); status('Feedback saved.');
  });
});
$('#run-agents').addEventListener('click', () => void action(async () => {
  const pending = state.notifications.filter(n => n.response_state === 'pending');
  $('#run-agents').disabled = true;
  try {
    for (let index = 0; index < pending.length; index += 1) {
      const n = pending[index];
      status('Recipient agent ' + (index + 1) + '/' + pending.length + ' is checking its offer and calling the local model…');
      await api('/api/notifications/' + n.id + '/respond', 'POST', {}, n.agent_id);
    }
    status(pending.length ? 'Recipient agents completed their decisions.' : 'All recipients have already processed their notifications.');
  } finally { $('#run-agents').disabled = false; }
}));
refresh().catch(() => {});
setInterval(() => { if (state && !busy) refresh().catch(error => status(error.message)); }, 3000);
if (new URLSearchParams(location.search).has('record')) import('./recorder.js');
