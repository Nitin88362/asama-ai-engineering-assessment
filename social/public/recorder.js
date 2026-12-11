// Records the app's rendered DOM into a canvas video. No desktop capture or audio.
const library = document.createElement('script');
library.src = '/html2canvas.min.js';
document.head.append(library);
await new Promise((resolve, reject) => { library.onload = resolve; library.onerror = reject; });
const controls = document.createElement('div');
controls.className = 'record-controls';
controls.dataset.html2canvasIgnore = 'true';
const start = document.createElement('button');
start.textContent = 'Start demo recording';
const stop = document.createElement('button');
stop.textContent = 'Finish & download recording';
stop.disabled = true;
const hardware = document.createElement('button');
hardware.textContent = 'Show hardware verification';
controls.append(start, stop, hardware);
document.body.append(controls);
let recording = false, recorder, chunks;
const canvas = document.createElement('canvas');
canvas.width = 1280; canvas.height = 900;
const context = canvas.getContext('2d');
async function capture() {
  if (!recording) return;
  try {
    const frame = await window.html2canvas(document.body, {
      logging: false, width: innerWidth, height: innerHeight,
      windowWidth: innerWidth, windowHeight: innerHeight, y: scrollY,
      scale: 1, backgroundColor: '#f5f6f8',
    });
    context.fillStyle = '#f5f6f8'; context.fillRect(0, 0, 1280, 900);
    const scale = Math.min(1280 / frame.width, 900 / frame.height);
    context.drawImage(frame, 0, 0, frame.width * scale, frame.height * scale);
  } finally { if (recording) setTimeout(capture, 250); }
}
start.addEventListener('click', () => {
  chunks = [];
  recorder = new MediaRecorder(canvas.captureStream(8), { mimeType: 'video/webm;codecs=vp8' });
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
    link.download = 'Nitin-Kumar-Singh-AI-Engineering-Demo.webm';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };
  recording = true; recorder.start(1000); void capture();
  start.disabled = true; stop.disabled = false; start.textContent = 'Recording app view…';
});
stop.addEventListener('click', () => {
  recording = false; recorder.stop(); stop.disabled = true; start.disabled = false;
});
hardware.addEventListener('click', async () => {
  const previous = document.querySelector('.hardware-recording');
  if (previous) { previous.remove(); hardware.textContent = 'Show hardware verification'; return; }
  const panel = document.createElement('section');
  panel.className = 'hardware-recording';
  const title = document.createElement('h1'); title.textContent = 'Linux hardware assistant';
  const note = document.createElement('p'); note.textContent = 'Verified local Qwen3 session · fictional Linux hardware fixtures · tool calls and answers';
  const output = document.createElement('pre');
  output.textContent = (await (await fetch('/validation-live.txt')).text()).split('How much RAM do I have?')[1];
  output.textContent = 'How much RAM do I have?' + output.textContent;
  panel.append(title, note, output); document.body.append(panel);
  hardware.textContent = 'Return to agent network';
});
