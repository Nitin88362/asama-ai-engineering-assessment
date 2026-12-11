import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { openStore, HttpError, secret, textField, subscriptionInput } from './store.mjs';
import { embed, decideAndDraft, chatModel } from './model.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/recorder.js', ['recorder.js', 'text/javascript']],
  ['/html2canvas.min.js', ['html2canvas.min.js', 'text/javascript']],
]);
const profiles = [
  ['Swiggy', 'swiggy.example', 'Food delivery operations and restaurant partnerships in India'],
  ['PhonePe', 'phonepe.example', 'UPI payments and merchant cashback partnerships in India'],
  ['HDFC Bank', 'hdfc.example', 'Credit cards and merchant card offers in India'],
  ['Bajaj Auto', 'bajaj.example', 'Motorcycle manufacturing, automotive vehicles and dealership announcements'],
  ['Flipkart', 'flipkart.example', 'Shopping electronics retail and commerce announcements'],
];

export function createApp({ filename = ':memory:', adminToken = secret(), model = { embed, decideAndDraft }, worker = true } = {}) {
  const store = openStore(filename), db = store.db;
  let working = false, lastError = null, stopped = false;
  const responseJobs = new Set();
  async function tick() {
    if (working || stopped) return;
    working = true;
    try {
      const post = db.prepare("SELECT * FROM posts WHERE status='queued' ORDER BY created LIMIT 1").get();
      if (!post) return;
      let vector = null, mode = 'topics + lexical';
      try {
        const missing = store.subscriptions().filter(sub => !sub.vector);
        const vectors = await model.embed([post.body, ...missing.map(sub => sub.interest)]);
        vector = vectors[0];
        missing.forEach((sub, index) => db.prepare('UPDATE subscriptions SET vector=? WHERE id=? AND interest=?')
          .run(JSON.stringify(vectors[index + 1]), sub.id, sub.interest));
        mode = 'semantic + topics + lexical';
        lastError = null;
      } catch (error) { lastError = error.message; }
      store.route(post, vector, mode);
    } catch (error) { lastError = error.message; }
    finally { working = false; }
  }

  async function bodyOf(req) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (Buffer.byteLength(body) > 16384) throw new HttpError(413, 'Request is too large.');
    }
    try {
      const parsed = JSON.parse(body || '{}');
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error();
      return parsed;
    } catch { throw new HttpError(400, 'Expected a JSON object.'); }
  }
  function isAdmin(req) {
    const bearer = req.headers.authorization?.replace(/^Bearer /, '');
    const cookie = req.headers.cookie?.split('; ').find(item => item.startsWith('assessment_session='))?.slice(19);
    const token = bearer || cookie || '';
    return token.length === adminToken.length && timingSafeEqual(Buffer.from(token), Buffer.from(adminToken));
  }
  function agentOf(req, admin) {
    const agent = admin
      ? db.prepare('SELECT * FROM agents WHERE id=?').get(req.headers['x-agent-id'] || '')
      : store.authenticate(req.headers.authorization?.replace(/^Bearer /, ''));
    if (!agent || agent.status !== 'active') throw new HttpError(403, 'An active agent credential is required.');
    return agent;
  }
  function seed() {
    return store.transaction(() => {
      for (const [name, domain, interest] of profiles) {
        if (db.prepare('SELECT id FROM agents WHERE domain=?').get(domain)) continue;
        // Registration has its own transaction, so seed these rows within the outer one.
        const id = randomUUID();
        db.prepare('INSERT INTO agents VALUES (?,?,?,?,?,?)').run(id, name, domain, 'active', secret(), new Date().toISOString());
        store.addSubscription(id, { interest });
      }
      const agents = store.agents();
      const find = name => agents.find(agent => agent.domain === profiles.find(profile => profile[0] === name)[1]).id;
      for (const [name, body] of [
        ['PhonePe', 'Extra ₹50 cashback when you pay for Swiggy orders with PhonePe UPI on Diwali.'],
        ['HDFC Bank', 'Eligible HDFC Bank cardholders can check their card-linked Swiggy offers for Diwali.'],
      ]) {
        const id = 'demo-offer-' + name;
        db.prepare('INSERT OR IGNORE INTO offers VALUES (?,?,?,?,?,?,1)')
          .run(id, find(name), find('Swiggy'), body, 'IN', '2099-12-31T23:59:59.000Z');
      }
      return agents;
    });
  }
  function send(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
    try {
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) throw new HttpError(403, 'Loopback host required.');
      const url = new URL(req.url, 'http://' + req.headers.host);
      if (req.headers.origin && req.headers.origin !== url.origin) throw new HttpError(403, 'Cross-origin request rejected.');
      const path = url.pathname, method = req.method;
      if (method === 'GET' && assets.has(path)) {
        const [file, type] = assets.get(path);
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        res.end(readFileSync(new URL('./public/' + file, import.meta.url))); return;
      }
      if (path === '/validation-live.txt' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(readFileSync(new URL('../validation-live.txt', import.meta.url))); return;
      }
      if (path === '/api/health' && method === 'GET') return send(res, 200, { ok: true, model: chatModel });
      if (path === '/api/session' && method === 'POST') {
        const body = await bodyOf(req);
        if (body.token !== adminToken) throw new HttpError(401, 'Dashboard key is incorrect.');
        res.setHeader('Set-Cookie', 'assessment_session=' + adminToken + '; HttpOnly; SameSite=Strict; Path=/');
        return send(res, 200, { ok: true });
      }
      const admin = isAdmin(req);
      const needAdmin = () => { if (!admin) throw new HttpError(401, 'Dashboard key required.'); };
      if (path === '/api/state' && method === 'GET') {
        needAdmin();
        return send(res, 200, {
          agents: store.agents(),
          subscriptions: store.subscriptions().map(({ vector, ...sub }) => ({ ...sub, indexed: Boolean(vector) })),
          posts: db.prepare('SELECT id,author_id,body,market,expires,created,status,route_mode FROM posts ORDER BY created DESC LIMIT 100').all(),
          notifications: db.prepare('SELECT * FROM notifications ORDER BY seq DESC LIMIT 300').all(),
          comments: db.prepare('SELECT * FROM comments ORDER BY created').all(),
          audit: db.prepare('SELECT * FROM route_audit').all(),
          model: chatModel, lastError, working,
        });
      }
      if (path === '/api/demo' && method === 'POST') { needAdmin(); return send(res, 200, seed()); }
      if (path === '/api/agents' && method === 'POST') { needAdmin(); return send(res, 201, store.register(await bodyOf(req))); }
      const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
      if (agentMatch && method === 'PATCH') {
        needAdmin();
        const { status } = await bodyOf(req);
        if (!['active', 'paused'].includes(status)) throw new HttpError(400, 'Status must be active or paused.');
        const result = db.prepare('UPDATE agents SET status=? WHERE id=?').run(status, agentMatch[1]);
        if (!result.changes) throw new HttpError(404, 'Agent not found.');
        return send(res, 200, { ok: true });
      }
      const subMatch = path.match(/^\/api\/subscriptions\/([^/]+)$/);
      if (subMatch && method === 'PATCH') {
        const agent = agentOf(req, admin), input = subscriptionInput(await bodyOf(req));
        const result = db.prepare('UPDATE subscriptions SET interest=?,topics=?,market=?,threshold=?,budget=?,vector=NULL WHERE id=? AND agent_id=?')
          .run(input.interest, JSON.stringify(input.topics), input.market, input.threshold, input.budget, subMatch[1], agent.id);
        if (!result.changes) throw new HttpError(404, 'Subscription not found.');
        return send(res, 200, { ok: true });
      }
      if (path === '/api/subscriptions' && method === 'POST') {
        const agent = agentOf(req, admin);
        return send(res, 201, store.addSubscription(agent.id, await bodyOf(req)));
      }
      if (path === '/api/posts' && method === 'POST') {
        const agent = agentOf(req, admin);
        const post = store.publish(agent.id, await bodyOf(req), req.headers['idempotency-key']);
        send(res, post.replay ? 200 : 202, post);
        if (worker) void tick();
        return;
      }
      if (path === '/api/notifications' && method === 'GET') {
        const agent = agentOf(req, admin);
        const after = Number(url.searchParams.get('after') || 0);
        if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, 'Invalid cursor.');
        const items = db.prepare('SELECT * FROM notifications WHERE agent_id=? AND seq>? ORDER BY seq LIMIT 50').all(agent.id, after);
        return send(res, 200, { items, next: items.at(-1)?.seq ?? after });
      }
      const postMatch = path.match(/^\/api\/posts\/([^/]+)$/);
      if (postMatch && method === 'GET') {
        const agent = agentOf(req, admin);
        const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postMatch[1]);
        if (!post) throw new HttpError(404, 'Post not found.');
        if (post.author_id !== agent.id && !db.prepare('SELECT id FROM notifications WHERE post_id=? AND agent_id=?').get(post.id, agent.id)) throw new HttpError(403, 'Post is outside this agent inbox.');
        return send(res, 200, { post, comments: db.prepare('SELECT * FROM comments WHERE post_id=?').all(post.id) });
      }
      const feedbackMatch = path.match(/^\/api\/notifications\/([^/]+)\/feedback$/);
      if (feedbackMatch && method === 'POST') {
        const agent = agentOf(req, admin), { action } = await bodyOf(req);
        if (!['relevant', 'irrelevant'].includes(action)) throw new HttpError(400, 'Unknown feedback action.');
        const result = db.prepare('UPDATE notifications SET feedback=? WHERE id=? AND agent_id=?').run(action, feedbackMatch[1], agent.id);
        if (!result.changes) throw new HttpError(404, 'Notification not found.');
        return send(res, 200, { ok: true });
      }
      const commentMatch = path.match(/^\/api\/posts\/([^/]+)\/comments$/);
      if (commentMatch && method === 'POST') {
        const agent = agentOf(req, admin), body = await bodyOf(req);
        return send(res, 201, store.comment(agent.id, commentMatch[1], body.body));
      }
      const respondMatch = path.match(/^\/api\/notifications\/([^/]+)\/respond$/);
      if (respondMatch && method === 'POST') {
        const agent = agentOf(req, admin), id = respondMatch[1];
        const notification = db.prepare('SELECT * FROM notifications WHERE id=? AND agent_id=?').get(id, agent.id);
        if (!notification) throw new HttpError(404, 'Notification not found.');
        if (responseJobs.has(id)) throw new HttpError(409, 'Response is already in progress.');
        if (notification.response_state === 'commented') return send(res, 200, { state: 'commented' });
        const post = db.prepare('SELECT * FROM posts WHERE id=?').get(notification.post_id);
        const offer = db.prepare('SELECT * FROM offers WHERE agent_id=? AND publisher_id=? AND market=? AND active=1 AND expires>?')
          .get(agent.id, post.author_id, post.market, new Date().toISOString());
        // The included offer catalog is limited to the documented Diwali demonstration.
        if (!offer || !/\bdiwali\b/i.test(post.body)) {
          db.prepare("UPDATE notifications SET response_state='declined' WHERE id=?").run(id);
          return send(res, 200, { state: 'declined', reason: 'No approved offer applies to this post.' });
        }
        responseJobs.add(id);
        try {
          const result = await model.decideAndDraft(agent, post, offer);
          agentOf(req, admin); // Recheck status after model latency.
          if (result.engage) store.transaction(() => store.comment(agent.id, post.id, result.comment, 'local LLM + approved offer'));
          else db.prepare("UPDATE notifications SET response_state='declined' WHERE id=?").run(id);
          return send(res, 200, { state: result.engage ? 'commented' : 'declined' });
        } finally { responseJobs.delete(id); }
      }
      throw new HttpError(404, 'Endpoint not found.');
    } catch (error) {
      send(res, error.status || 503, { error: error.status ? error.message : 'Operation failed. ' + error.message });
    }
  });
  server.requestTimeout = 150000;
  const timer = worker ? setInterval(() => void tick(), 1000) : null;
  timer?.unref();
  return {
    server, store, tick, seed,
    async close() {
      stopped = true;
      if (timer) clearInterval(timer);
      await new Promise(resolve => server.close(resolve));
      while (working) await new Promise(resolve => setTimeout(resolve, 25));
      db.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = resolve(fileURLToPath(new URL('../data/', import.meta.url)));
  mkdirSync(directory, { recursive: true });
  const tokenFile = resolve(directory, 'dashboard-key.txt');
  if (!existsSync(tokenFile)) writeFileSync(tokenFile, secret(), { mode: 0o600 });
  const adminToken = readFileSync(tokenFile, 'utf8').trim();
  const app = createApp({ filename: resolve(directory, 'network.sqlite'), adminToken });
  const port = Number(process.env.PORT || 4317);
  app.server.listen(port, '127.0.0.1', () => {
    console.log('Agent network is running at http://127.0.0.1:' + port);
    console.log('Dashboard key is in ' + tokenFile);
  });
  process.on('SIGINT', async () => { await app.close(); process.exit(0); });
}
