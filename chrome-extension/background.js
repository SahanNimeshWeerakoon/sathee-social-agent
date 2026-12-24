import { runInstagram } from './instagram.js';
let socket;
let connected = false;
let statusMessage = '';
let running = false;
let runningJob;
const acknowledgements = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function heartbeat() {
  if (!connected || socket?.readyState !== WebSocket.OPEN) return;
  const tabs = (await chrome.tabs.query({})).filter(tab => /^https:\/\/(www\.)?instagram\.com\//.test(tab.url || '')).map(tab => ({ id: tab.id, title: tab.title || '', url: tab.url }));
  socket.send(JSON.stringify({ type: 'heartbeat', tabs }));
}
async function connect() {
  if (socket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(socket.readyState)) return;
  const { token } = await chrome.storage.local.get('token');
  if (!token) { statusMessage = 'Paste a pairing code to connect.'; return; }
  socket = new WebSocket('ws://127.0.0.1:17843');
  const current = socket;
  current.onopen = () => current.send(JSON.stringify({ type: 'pair', token }));
  current.onmessage = async event => {
    let message; try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'paired') { connected = true; statusMessage = ''; await heartbeat(); return; }
    if (message.type === 'ack' || message.type === 'rejected') {
      const item = acknowledgements.get(message.eventId);
      if (item) { clearTimeout(item.timer); acknowledgements.delete(message.eventId); message.type === 'ack' ? item.resolve() : item.reject(new Error(message.message)); }
      return;
    }
    if (message.type === 'run') {
      if (running) { statusMessage = 'An upload is already running. Finish that upload before continuing.'; return; }
      const job = message.job;
      if (!job || typeof job.id !== 'string' || !Number.isInteger(job.tabId) || !Array.isArray(job.files) || job.files.some(file => typeof file !== 'string') || !job.files.length || job.files.length > 10 || typeof job.caption !== 'string' || typeof job.account !== 'string') return;
      running = true; runningJob = job;
      try {
        const saved = await chrome.storage.local.get('activeJob');
        if (saved.activeJob?.id === job.id && saved.activeJob.shareAttempted) throw new Error('Share may already have been clicked. Check the post on Instagram, then confirm its link in the app.');
        await chrome.storage.local.set({ activeJob: { id: job.id, shareAttempted: false } });
        await runInstagram(job, progress, markShareAttempted);
      } catch (error) {
        statusMessage = error.message;
        try { await progress(job, 'attention', job.stage, error.message); } catch { /* The desktop app will recover from its persisted stage. */ }
      } finally { running = false; runningJob = undefined; }
    }
  };
  current.onclose = () => {
    if (socket !== current) return;
    connected = false; socket = undefined; statusMessage = 'Open the desktop app, then reconnect. If pairing changed, paste the new code.';
    for (const [key, item] of acknowledgements) { clearTimeout(item.timer); item.reject(new Error('Desktop connection lost. Pause and check the app before continuing.')); acknowledgements.delete(key); }
  };
  current.onerror = () => { statusMessage = 'Cannot reach the desktop app. Keep it open and retry.'; };
}
async function progress(job, status, stage, message, url) {
  if (!connected || socket?.readyState !== WebSocket.OPEN) throw new Error('Desktop connection lost. No further upload steps will run.');
  const eventId = crypto.randomUUID();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { acknowledgements.delete(eventId); reject(new Error('The app did not acknowledge this step. Check its status before continuing.')); }, 12000);
    acknowledgements.set(eventId, { resolve, reject, timer });
    socket.send(JSON.stringify({ type: 'progress', eventId, jobId: job.id, appointmentId: job.appointmentId, status, stage, message, url }));
  });
  job.stage = stage;
}
async function markShareAttempted(job) {
  await chrome.storage.local.set({ activeJob: { id: job.id, shareAttempted: true } });
}
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message.type === 'status') { respond({ connected, message: statusMessage, running: !!runningJob }); return; }
  if (message.type === 'connect') {
    if (!/^[a-f0-9]{48}$/.test(message.token)) { respond({ ok: false }); return; }
    (async () => {
      await chrome.storage.local.set({ token: message.token });
      socket?.close(); socket = undefined; connected = false;
      await connect(); respond({ ok: true });
    })();
    return true;
  }
});
chrome.tabs.onUpdated.addListener(() => heartbeat());
chrome.tabs.onRemoved.addListener(() => heartbeat());
chrome.alarms.create('reconnect', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(() => { if (!connected) connect(); else heartbeat(); });
setInterval(() => { if (connected) heartbeat(); else connect(); }, 20000);
connect();
