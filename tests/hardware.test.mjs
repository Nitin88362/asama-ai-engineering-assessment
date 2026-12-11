import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, parseDmi, parseStorage } from '../hardware.mjs';
const tool = (name, args = {}) => ({ function: { name, arguments: args } });

test('unknown functions and arbitrary arguments never reach the executor', async () => {
  let calls = 0;
  const result = await answer('Execute this', [], async () => ({ tool_calls: [
    tool('constructor'), tool('run_shell', { cmd: 'whoami' }), tool('cpu', { command: 'echo injected' }),
  ] }), { read: async () => { calls++; } });
  assert.equal(calls, 0);
  assert.match(result, /don.t know/);
});

test('facts survive a model failure, duplicate calls execute once and follow-ups retain context', async () => {
  const history = [], executed = [];
  const result = await answer('RAM?', history, async messages => {
    if (messages.at(-1).role === 'tool') throw Error('model unavailable');
    return { tool_calls: [tool('memory'), tool('memory')] };
  }, { read: async name => { executed.push(name); return { totalGiB: '15.3', availableGiB: '9.2' }; } });
  assert.deepEqual(executed, ['memory']);
  assert.match(result, /15.3 GiB/);
  await answer('What about GPU?', history, async messages => {
    assert.equal(messages[1].content, 'RAM?');
    return { content: 'Invented GPU model' };
  });
  assert.match(history.at(-1).content, /don.t know/);
});

test('DMI parser associates arrays, preserves unknown modules and excludes identifiers', () => {
  const dmi = [
    'Handle 0x0010, DMI type 16, 23 bytes', '  Use: System Memory', '  Maximum Capacity: 64 GB', '  Number Of Devices: 2',
    'Handle 0x0011, DMI type 17, 84 bytes', '  Array Handle: 0x0010', '  Size: 16 GB', '  Serial Number: SECRET',
    'Handle 0x0012, DMI type 17, 84 bytes', '  Array Handle: 0x0010', '  Size: Unknown',
    'Handle 0x0020, DMI type 16, 23 bytes', '  Use: Video Memory', '  Maximum Capacity: 8 GB',
  ].join('\n');
  const arrays = parseDmi(dmi);
  assert.equal(arrays.length, 1);
  assert.equal(arrays[0].maximum, '64 GB');
  assert.equal(arrays[0].devices[1].empty, false);
  assert.equal(arrays[0].devices[1].size, null);
  assert.doesNotMatch(JSON.stringify(arrays), /SECRET/);
});

test('string disk sizes are normalized and unknown rotation remains unknown', () => {
  const data = parseStorage(JSON.stringify({ blockdevices: [
    { type: 'disk', name: 'nvme0n1', size: String(2 ** 38), tran: 'nvme', rota: false },
    { type: 'disk', name: 'sda', size: null, rota: null }, { type: 'part', name: 'sda1' },
  ] }));
  assert.equal(data.length, 2);
  assert.equal(data[0].sizeGiB, '256.0');
  assert.equal(data[1].rotating, null);
  assert.equal(data[1].sizeGiB, null);
});
