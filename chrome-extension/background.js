import { runFacebook } from './facebook.js';
import { facebookPage, tabPlatform, tiktokHome, tiktokProfile } from './platforms.js';
import { runInstagram } from './instagram.js';
import { findTikTokProfile, ownedTikTokTabs, runTikTok } from './tiktok.js';
let socket;
let connected = false;
let statusMessage = '';
let running = false;
let runningJob;
let findingProfile = false;
let heartbeatId = 0;
const acknowledgements = new Map();

async function heartbeat() {
  if (!connected || socket?.readyState !== WebSocket.OPEN) return;
  const id = ++heartbeatId;
  const current = socket;
  const open = await chrome.tabs.query({});
  const profiles = await ownedTikTokTabs(open);
  if (id !== heartbeatId || socket !== current || current.readyState !== WebSocket.OPEN) return;
  const tabs = [...profiles, ...open.filter(tab => tabPlatform(tab.url) === 'instagram' || facebookPage(tab.url))]
    .map(tab => ({ id: tab.id, title: tab.title || '', url: tab.url }));
  const hasTikTokHome = open.some(tab => tiktokHome(tab.url) && !tab.incognito && tab.status === 'complete');
  current.send(JSON.stringify({ type: 'heartbeat', tabs, hasTikTokHome }));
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
    if (message.type === 'find-tiktok-profile') {
      if (current !== socket || !connected || running || findingProfile) return;
      findingProfile = true;
      try { await findTikTokProfile(); }
      catch { statusMessage = 'Open your own TikTok profile in Chrome and check site access.'; }
      finally { findingProfile = false; await heartbeat(); }
      return;
    }
    if (message.type === 'ack' || message.type === 'rejected') {
      const item = acknowledgements.get(message.eventId);
      if (item) { clearTimeout(item.timer); acknowledgements.delete(message.eventId); message.type === 'ack' ? item.resolve() : item.reject(new Error(message.message)); }
      return;
    }
    if (message.type === 'run') {
      if (running) { statusMessage = 'An upload is already running. Finish that upload before continuing.'; return; }
      const job = message.job;
      if (!job || typeof job.id !== 'string' || !Number.isInteger(job.tabId) || !Array.isArray(job.files) || job.files.some(file => typeof file !== 'string') || !job.files.length || job.files.length > 10 || typeof job.caption !== 'string' || typeof job.account !== 'string') return;
      const platform = job.platform ?? 'instagram';
      if (!['instagram', 'facebook', 'tiktok'].includes(platform)) return;
      running = true; runningJob = job;
      try {
        const saved = await chrome.storage.local.get('activeJob');
        if (saved.activeJob?.id === job.id && saved.activeJob.shareAttempted) throw new Error('This post may already have been submitted. Check the salon account, then confirm its link in the app.');
        await chrome.storage.local.set({ activeJob: { id: job.id, shareAttempted: false } });
        const run = platform === 'tiktok' ? runTikTok : platform === 'facebook' ? runFacebook : runInstagram;
        await run(job, progress, markShareAttempted);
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
async function progress(job, status, stage, message, url, tiktokEditor) {
  if (!connected || socket?.readyState !== WebSocket.OPEN) throw new Error('Desktop connection lost. No further upload steps will run.');
  const eventId = crypto.randomUUID();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { acknowledgements.delete(eventId); reject(new Error('The app did not acknowledge this step. Check its status before continuing.')); }, 12000);
    acknowledgements.set(eventId, { resolve, reject, timer });
    socket.send(JSON.stringify({ type: 'progress', eventId, platform: job.platform, jobId: job.id, appointmentId: job.appointmentId, status, stage, message, url, tiktokEditor }));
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
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (!change.url && !change.status && !change.title) return;
  heartbeat();
  // The profile and sidebar can hydrate after Chrome finishes loading.
  if (change.status === 'complete' && (tiktokProfile(tab.url) || tiktokHome(tab.url))) {
    setTimeout(heartbeat, 1500);
  }
});
chrome.tabs.onRemoved.addListener(() => heartbeat());
chrome.alarms.create('reconnect', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(() => { if (!connected) connect(); else heartbeat(); });
setInterval(() => { if (connected) heartbeat(); else connect(); }, 20000);
connect();
