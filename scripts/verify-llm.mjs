import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createApp } from '../social/server.mjs';
import { chat, decideAndDraft } from '../social/model.mjs';
import { answer } from '../hardware.mjs';

const app = createApp({ worker: false });
try {
  const agents = app.seed();
  const swiggy = agents.find(a => a.name === 'Swiggy');
  const post = app.store.publish(swiggy.id, { body: '5% off all Swiggy deliveries on Diwali.', expires: '2099-12-31T23:59:59.000Z' }, 'live-smoke');
  await app.tick();
  assert.equal(app.store.db.prepare('SELECT route_mode FROM posts WHERE id=?').get(post.id).route_mode, 'semantic + topics + lexical');
  const notifications = app.store.db.prepare('SELECT * FROM notifications').all();
  assert.deepEqual(notifications.map(n => agents.find(a => a.id === n.agent_id).name).sort(), ['HDFC Bank', 'PhonePe']);
  for (const notification of notifications) {
    const agent = agents.find(a => a.id === notification.agent_id);
    const offer = app.store.db.prepare('SELECT * FROM offers WHERE agent_id=?').get(agent.id);
    const result = await decideAndDraft(agent, post, offer);
    assert.equal(result.engage, true);
    app.store.comment(agent.id, post.id, result.comment, 'live model test');
    console.log(agent.name + ': ' + result.comment);
  }
  const fixtures = JSON.parse(await readFile(new URL('../fixtures/hardware.json', import.meta.url)));
  const history = [];
  for (const [question, pattern] of [
    ['How much RAM do I have?', /15.3|16 GB/],
    ['And what about the GPU?', /Iris Xe/],
    ['Is my SSD NVMe?', /NVMe/],
    ['Can I add more RAM and how much?', /64 GB/],
  ]) {
    const tools = [];
    const reply = await answer(question, history, chat, { read: async name => fixtures[name], onTool: name => tools.push(name) });
    assert.match(reply, pattern);
    console.log(question + '\nTools: ' + tools.join(', ') + '\n' + reply + '\n');
  }
  console.log('PASS: live local embeddings, two LLM agent replies and four hardware conversations.');
} finally { await app.close(); }
