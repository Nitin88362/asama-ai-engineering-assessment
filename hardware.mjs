import { execFile } from 'node:child_process';
import { readFile, readdir, stat, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { chat as localChat } from './social/model.mjs';

const exec = promisify(execFile);
const systemPath = '/usr/sbin:/usr/bin:/sbin:/bin';
const commands = {
  cpu: ['lscpu', '--json'],
  storage: ['lsblk', '--json', '--bytes', '--nodeps', '--output', 'NAME,TYPE,SIZE,ROTA,TRAN,MODEL'],
  gpu: ['lspci', '-mm', '-nn'],
};

async function run(name) {
  const [command, ...args] = commands[name];
  let binary;
  for (const directory of systemPath.split(':')) {
    try { await access(directory + '/' + command, constants.X_OK); binary = directory + '/' + command; break; }
    catch {}
  }
  if (!binary) throw new Error('Inspection utility is missing.');
  return (await exec(binary, args, {
    shell: false, env: { PATH: systemPath, LC_ALL: 'C' }, timeout: 4000, maxBuffer: 256 * 1024,
  })).stdout;
}

const clean = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 160);
const gib = bytes => (bytes / 2 ** 30).toFixed(1);
const scalar = (text, field) => text.match(new RegExp('^\\s*' + field + ': ([^\\r\\n]+)', 'm'))?.[1]?.trim();

export function parseDmi(text) {
  const arrays = new Map();
  const devices = [];
  for (const block of text.split(/(?=^Handle 0x[0-9a-f]+, DMI type )/im)) {
    const header = block.match(/^Handle (0x[0-9a-f]+), DMI type (16|17),/i);
    if (!header) continue;
    if (header[2] === '16' && scalar(block, 'Use') === 'System Memory') {
      arrays.set(header[1].toLowerCase(), {
        max: scalar(block, 'Maximum Capacity'),
        count: scalar(block, 'Number Of Devices'),
        devices: [],
      });
    }
    if (header[2] === '17') {
      devices.push({
        array: scalar(block, 'Array Handle')?.toLowerCase(),
        size: scalar(block, 'Size'),
        locator: clean(scalar(block, 'Locator')),
        form: clean(scalar(block, 'Form Factor')),
      });
    }
  }
  for (const device of devices) arrays.get(device.array)?.devices.push(device);
  return [...arrays.values()].map(({ max, count, devices }) => ({
    maximum: /^(?:[1-9]\d*) (?:kB|MB|GB|TB)$/.test(max ?? '') ? max : null,
    entries: /^\d+$/.test(count ?? '') ? Number(count) : null,
    devices: devices.map(({ size, locator, form }) => ({
      locator, form,
      size: /^\d+ (?:kB|MB|GB|TB)$/.test(size ?? '') ? size : null,
      empty: size === 'No Module Installed',
    })),
  }));
}

export function parseStorage(stdout) {
  return JSON.parse(stdout).blockdevices.filter(disk => disk.type === 'disk').map(disk => ({
    name: clean(disk.name),
    model: clean(disk.model),
    sizeGiB: Number.isSafeInteger(Number(disk.size)) && Number(disk.size) > 0 ? gib(Number(disk.size)) : null,
    transport: clean(disk.tran).toLowerCase(),
    rotating: [true, 1, '1'].includes(disk.rota) ? true
      : [false, 0, '0'].includes(disk.rota) ? false : null,
  }));
}

const inspectors = {
  cpu: {
    description: 'CPU model, architecture and reported logical CPU count',
    async read() {
      const flatten = rows => rows.flatMap(row => [[row.field, row.data], ...flatten(row.children || [])]);
      const fields = Object.fromEntries(flatten(JSON.parse(await run('cpu')).lscpu));
      return { model: clean(fields['Model name:']), arch: clean(fields['Architecture:']),
        count: /^\d+$/.test(fields['CPU(s):']) ? Number(fields['CPU(s):']) : null };
    },
    render(data) {
      return `CPU: ${data.model || 'model unknown'}, architecture ${data.arch || 'unknown'}, ${data.count ?? 'unknown number of'} logical CPUs reported [lscpu].`;
    },
  },
  memory: {
    description: 'RAM visible to Linux and currently available RAM. For physical modules or upgrades, also call memory_slots.',
    async read() {
      const text = await readFile('/proc/meminfo', 'utf8');
      const value = key => {
        const match = text.match(new RegExp('^' + key + ':\\s+(\\d+) kB$', 'm'));
        return match ? gib(Number(match[1]) * 1024) : null;
      };
      return { totalGiB: value('MemTotal'), availableGiB: value('MemAvailable') };
    },
    render(data) {
      return `Linux sees ${data.totalGiB ? data.totalGiB + ' GiB of usable RAM' : 'an unknown amount of usable RAM'}${data.availableGiB ? ', with ' + data.availableGiB + ' GiB currently available' : ''} [/proc/meminfo].`;
    },
  },
  memory_slots: {
    description: 'Firmware-reported RAM modules, memory-device entries and array capacity. Use for installed module size, free slots and upgrade questions.',
    async read({ dmiPath }) {
      if (!dmiPath) return { error: 'I don’t know the slot layout or capacity. A firmware snapshot is required (see README.md).' };
      const metadata = await stat(dmiPath);
      if (!metadata.isFile() || metadata.size > 256 * 1024) throw new Error('Firmware snapshot must be a regular file under 256 KiB.');
      const text = await readFile(dmiPath, 'utf8');
      return { arrays: parseDmi(text) };
    },
    render({ arrays }) {
      if (!arrays.length) return 'I don’t know the slot layout or capacity. The snapshot has no system memory array.';
      return arrays.map((array, index) => {
        const modules = array.devices.map(device => {
          const state = device.empty ? 'empty entry' : device.size || 'size unknown';
          return `  - ${device.locator || 'Unnamed entry'}: ${state}${device.form ? ' (' + device.form + ')' : ''}`;
        });
        return [
          `Firmware array ${index + 1} reports ${array.entries ?? 'an unknown number of'} memory-device entries and ${array.maximum ? 'a total maximum of ' + array.maximum : 'an unknown total maximum'} [dmidecode snapshot].`,
          ...modules,
          'I can’t confirm a supported upgrade size from firmware alone. Consult the exact laptop model’s service specifications for socket accessibility and per-slot limits.',
        ].join('\n');
      }).join('\n');
    },
  },
  storage: {
    description: 'Disk model, reported transport (such as NVMe or USB), size, and rotational flag',
    async read() { return parseStorage(await run('storage')); },
    render(disks) {
      if (!disks.length) return 'I don’t know the storage type. lsblk returned no disk rows.';
      return disks.map(disk => {
        const transport = disk.transport === 'nvme' ? 'NVMe' : disk.transport || 'unknown';
        const rotation = disk.rotating === null ? '' : disk.rotating ? ', rotational' : ', non-rotational';
        return `${disk.name || 'Unnamed disk'}${disk.model ? ' (' + disk.model + ')' : ''}: transport ${transport}${disk.sizeGiB ? ', ' + disk.sizeGiB + ' GiB' : ''}${rotation} [lsblk].`;
      }).join('\n');
    },
  },
  gpu: {
    description: 'PCI graphics/display controllers or, if pciutils is unavailable, kernel DRM card PCI IDs',
    async read() {
      try {
        const pci = (await run('gpu')).split('\n').map(line => line.match(/"[^"]*"/g) ?? []);
        return { source: 'lspci', devices: pci.filter(fields => /\[03[0-9a-f]{2}\]/i.test(fields[0] ?? ''))
          .map(fields => fields.slice(1, 3).map(field => clean(field.slice(1, -1))).join(' ')) };
      } catch {
        const cards = (await readdir('/sys/class/drm')).filter(name => /^card\d+$/.test(name));
        const ids = await Promise.allSettled(cards.map(async name => {
          const base = '/sys/class/drm/' + name + '/device/';
          const values = await Promise.all(['vendor', 'device'].map(file => readFile(base + file, 'utf8')));
          if (!values.every(value => /^0x[0-9a-f]{4}$/i.test(value.trim()))) return null;
          return name + ' PCI ID ' + values.map(value => value.trim().slice(2)).join(':');
        }));
        return { source: '/sys/class/drm', devices: ids.flatMap(id => id.status === 'fulfilled' && id.value ? [id.value] : []) };
      }
    },
    render({ source, devices }) {
      if (!devices.length) return `I don’t know the GPU model. No supported graphics entries were found [${source}].`;
      return devices.map(device => `Graphics device: ${device} [${source}].`).join('\n');
    },
  },
};

const tools = Object.entries(inspectors).map(([name, { description }]) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties: {}, additionalProperties: false } },
}));
const system = {
  role: 'system',
  content: 'Select Linux hardware inspection tools for the latest user question. Use prior turns only to resolve references. Every new user question requires fresh tool calls. Call all applicable tools in one batch. For RAM totals call memory. For RAM upgrades or physical modules call memory and memory_slots. For SSD or NVMe questions call storage. Call no tools for unrelated requests. After the latest tool results stop. The host will render the evidence.',
};
const unknown = 'I don’t know from the available hardware evidence.';

export async function answer(question, history, chat, options = {}) {
  const messages = [system, ...history, { role: 'user', content: question }];
  const evidence = new Map();
  const read = options.read ?? (name => inspectors[name].read(options));
  for (let round = 0; round < 3; round += 1) {
    let message;
    try {
      message = await chat(messages, tools);
    } catch (error) {
      if (!evidence.size) throw error;
      break;
    }
    const calls = Array.isArray(message?.tool_calls) ? message.tool_calls.slice(0, 10) : [];
    if (!calls.length) break;
    messages.push({ role: 'assistant', content: '', tool_calls: calls });
    for (const call of calls) {
      const name = call?.function?.name;
      const args = call?.function?.arguments;
      let data = { error: 'Invalid tool call. Select an available inspection tool with no arguments.' };
      if (typeof name === 'string' && Object.hasOwn(inspectors, name)
          && args && typeof args === 'object' && !Array.isArray(args) && !Object.keys(args).length) {
        if (!evidence.has(name)) {
          try {
            options.onTool?.(name);
            evidence.set(name, await read(name));
          } catch {
            evidence.set(name, { error: `I don’t know the ${name.replace('_', ' ')} details. The inspection source was unavailable or unreadable.` });
          }
        }
        data = evidence.get(name);
      }
      messages.push({ role: 'tool', tool_name: typeof name === 'string' ? name : 'invalid', content: JSON.stringify(data) });
    }
  }
  const reply = [...evidence].map(([name, data]) => data.error || inspectors[name].render(data)).join('\n') || unknown;
  history.push({ role: 'user', content: question }, { role: 'assistant', content: reply });
  if (history.length > 12) history.splice(0, history.length - 12);
  return reply;
}

export async function cli() {
  const demo = process.argv.includes('--demo');
  if (!demo && process.platform !== 'linux') throw new Error('Live hardware inspection requires Linux. Use --demo for labeled sample data.');
  if (!demo && process.getuid?.() === 0) throw new Error('Run the assistant as a regular user. Supply an optional DMI snapshot for privileged information.');
  const sample = demo ? JSON.parse(await readFile(new URL('./fixtures/hardware.json', import.meta.url), 'utf8')) : null;
  const options = {
    dmiPath: process.env.HARDWARE_DMI_FILE,
    read: demo ? async name => sample[name] : undefined,
    onTool: process.argv.includes('--trace') ? name => console.error('[tool] ' + name) : undefined,
  };
  const terminal = createInterface({ input: process.stdin, output: process.stdout, prompt: 'hardware> ' });
  const history = [];
  if (demo) console.log('DEMO MODE - answers use fictional hardware fixtures.');
  console.log('Ask about this Linux machine’s CPU, RAM, disks or GPU. Type /exit to quit.');
  terminal.prompt();
  for await (const line of terminal) {
    const question = line.trim();
    if (question === '/exit') break;
    if (question.length > 1000) console.log('Please use up to 1,000 characters.');
    else if (question) {
      try {
        console.log(await answer(question, history, localChat, options));
      } catch (error) {
        console.error('Local model unavailable. Check the loopback Ollama service. ' + clean(error.message));
      }
    }
    terminal.prompt();
  }
  terminal.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
