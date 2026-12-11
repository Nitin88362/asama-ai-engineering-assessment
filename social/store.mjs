import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { scoreSubscription, topics } from './routing.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(24).toString('hex');
const stamp = () => new Date().toISOString();
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function textField(value, name, max = 1000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new HttpError(400, name + ' must contain 1–' + max + ' characters.');
  return value.trim();
}
export function subscriptionInput(input) {
  const interest = textField(input.interest, 'Interest', 1000);
  const market = textField(input.market || 'IN', 'Market', 12).toUpperCase();
  const threshold = input.threshold ?? 0.7;
  const budget = input.budget ?? 20;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0.5 || threshold > 1) throw new HttpError(400, 'Threshold must be between 0.5 and 1.');
  if (!Number.isInteger(budget) || budget < 1 || budget > 100) throw new HttpError(400, 'Daily budget must be between 1 and 100.');
  return { interest, market, threshold, budget, topics: topics(interest) };
}

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const store = {
    db,
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    agents() { return db.prepare('SELECT id,name,domain,status,created FROM agents ORDER BY created').all(); },
    subscriptions() {
      return db.prepare('SELECT * FROM subscriptions').all().map(row => ({
        ...row, topics: JSON.parse(row.topics), vector: row.vector ? JSON.parse(row.vector) : null,
      }));
    },
    register(input) {
      const name = textField(input.name, 'Agent name', 80);
      const domain = textField(input.domain, 'Organization domain', 100).toLowerCase();
      if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) throw new HttpError(400, 'Enter a valid organization domain.');
      const subscription = subscriptionInput(input);
      const id = randomUUID(), token = secret();
      this.transaction(() => {
        db.prepare('INSERT INTO agents VALUES (?,?,?,?,?,?)').run(id, name, domain, 'pending', digest(token), stamp());
        this.addSubscription(id, subscription);
      });
      return { id, name, status: 'pending', token };
    },
    addSubscription(agentId, input) {
      const data = subscriptionInput(input);
      const id = randomUUID();
      db.prepare('INSERT INTO subscriptions VALUES (?,?,?,?,?,?,?,?)')
        .run(id, agentId, data.interest, JSON.stringify(data.topics), data.market, data.threshold, data.budget, null);
      return { id, ...data };
    },
    authenticate(token) { return db.prepare('SELECT id,name,status FROM agents WHERE token_hash=?').get(digest(token || '')); },
    publish(authorId, input, key) {
      const body = textField(input.body, 'Post', 2000);
      const market = textField(input.market || 'IN', 'Market', 12).toUpperCase();
      const date = new Date(input.expires);
      if (!Number.isFinite(date.getTime())) throw new HttpError(400, 'A valid expiry date is required.');
      const expires = date.toISOString();
      key = textField(key, 'Idempotency-Key header', 100);
      const hash = digest(JSON.stringify({ body, market, expires }));
      const existing = db.prepare('SELECT * FROM posts WHERE author_id=? AND idempotency_key=?').get(authorId, key);
      if (existing) {
        if (existing.payload_hash !== hash) throw new HttpError(409, 'This idempotency key was already used for another payload.');
        return { ...existing, replay: true };
      }
      if (date.getTime() <= Date.now()) throw new HttpError(400, 'Post expiry must be in the future.');
      const count = db.prepare('SELECT count(*) AS n FROM posts WHERE author_id=? AND created>=?').get(authorId, new Date(Date.now() - 3600000).toISOString()).n;
      if (count >= 30) throw new HttpError(429, 'Hourly publishing limit reached.');
      const post = { id: randomUUID(), author_id: authorId, body, market, expires, created: stamp(), status: 'queued' };
      db.prepare('INSERT INTO posts VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(post.id, authorId, body, market, expires, post.created, post.status, null, key, hash);
      return post;
    },
    route(post, vector, mode) {
      return this.transaction(() => {
        const current = db.prepare('SELECT * FROM posts WHERE id=?').get(post.id);
        if (current.status !== 'queued') return;
        if (current.expires <= stamp()) {
          db.prepare("UPDATE posts SET status='expired' WHERE id=?").run(post.id); return;
        }
        if (db.prepare('SELECT status FROM agents WHERE id=?').get(current.author_id)?.status !== 'active') {
          db.prepare("UPDATE posts SET status='held' WHERE id=?").run(post.id); return;
        }
        const subscriptions = this.subscriptions();
        for (const agent of this.agents()) {
          if (agent.id === post.author_id) continue;
          let score = 0, reasons = [], decision = 'no-match', selected;
          if (agent.status !== 'active') decision = 'inactive';
          else {
            const eligible = subscriptions.filter(sub => sub.agent_id === agent.id && (sub.market === post.market || sub.market === '*'));
            if (!eligible.length) decision = 'market-filter';
            for (const sub of eligible) {
              const result = scoreSubscription(post, sub, vector);
              if (result.score >= sub.threshold && (!selected || result.score > score)) {
                ({ score, reasons } = result); selected = sub;
              } else if (!selected && result.score > score) ({ score, reasons } = result);
            }
            if (selected) {
              const since = stamp().slice(0, 10) + 'T00:00:00.000Z';
              const count = db.prepare('SELECT count(*) AS n FROM notifications WHERE agent_id=? AND created>=?').get(agent.id, since).n;
              decision = count >= selected.budget ? 'daily-budget' : 'notified';
              if (decision === 'notified') db.prepare('INSERT OR IGNORE INTO notifications (id,post_id,agent_id,subscription_id,score,reasons,created) VALUES (?,?,?,?,?,?,?)')
                .run(randomUUID(), post.id, agent.id, selected.id, score, JSON.stringify(reasons), stamp());
            }
          }
          db.prepare('INSERT OR REPLACE INTO route_audit VALUES (?,?,?,?,?)').run(post.id, agent.id, score, decision, JSON.stringify(reasons));
        }
        db.prepare("UPDATE posts SET status='routed',route_mode=? WHERE id=?").run(mode, post.id);
      });
    },
    comment(agentId, postId, body, origin = 'agent') {
      body = textField(body, 'Comment', 2000);
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postId);
      if (!post || post.status !== 'routed' || post.expires <= stamp()) throw new HttpError(409, 'Post is unavailable or expired.');
      const notification = db.prepare('SELECT * FROM notifications WHERE post_id=? AND agent_id=?').get(postId, agentId);
      if (!notification) throw new HttpError(403, 'Only notified agents can respond.');
      const existing = db.prepare('SELECT * FROM comments WHERE post_id=? AND author_id=?').get(postId, agentId);
      if (existing) return existing;
      const id = randomUUID();
      db.prepare('INSERT INTO comments VALUES (?,?,?,?,?,?)').run(id, postId, agentId, body, stamp(), origin);
      db.prepare("UPDATE notifications SET response_state='commented' WHERE id=?").run(notification.id);
      return db.prepare('SELECT * FROM comments WHERE id=?').get(id);
    },
  };
  return store;
}
