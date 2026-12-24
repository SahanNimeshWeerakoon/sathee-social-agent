import { app, BrowserWindow, ipcMain, protocol, net, shell, clipboard, nativeImage } from 'electron';
import fs from 'node:fs/promises';
import { mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { ChromeBridge } from './bridge';
import { scan, safeChild, setSelection, validateUpload, plainFile } from './library';
import { StateFile, draft, locked, validPostURL } from './state';
import type { Settings, Snapshot, Job, ServiceId } from './types';
import { SERVICES, normalizeSettings, contactIssues } from './captions';

const projectRoot = path.resolve(__dirname, '..');
const isSmoke = process.argv.includes('--smoke-test');
mkdirSync(path.join(projectRoot, '.local'), { recursive: true });
const root = isSmoke ? mkdtempSync(path.join(projectRoot, '.local', 'smoke-')) : projectRoot;
mkdirSync(path.join(root, '.local', 'electron'), { recursive: true });
mkdirSync(path.join(root, '.local', 'electron-session'), { recursive: true });
app.setPath('userData', path.join(root, '.local', 'electron'));
app.setPath('sessionData', path.join(root, '.local', 'electron-session'));
protocol.registerSchemesAsPrivileged([{ scheme: 'salon-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
let window: BrowserWindow;
let state: StateFile;
let bridge: ChromeBridge;
let operation: Promise<unknown> = Promise.resolve();
function changed() { if (window && !window.isDestroyed()) window.webContents.send('changed'); }
async function snapshot(): Promise<Snapshot> {
  const library = await scan(root, state.value.decisions);
  return { root, ...library, store: state.value, bridge: bridge.status(), extensionPath: path.join(projectRoot, 'chrome-extension') };
}
function postFor(id: string) { return state.value.appointments[id]?.instagram; }
async function appointmentFor(id: string) {
  const item = (await scan(root, state.value.decisions)).appointments.find(item => item.id === id);
  if (!item) throw new Error('Appointment folder was not found.');
  return item;
}
function jobFor(id: string): Job {
  const post = postFor(id)!;
  return { id: post.jobId!, appointmentId: id, tabId: post.tabId!, files: post.approvedFiles.map(name => safeChild(safeChild(path.join(root, 'Pending'), id), name)), caption: post.caption, account: post.account, stage: post.stage ?? 'start' };
}
async function bridgeEvent(message: any) {
  const post = postFor(message.appointmentId);
  if (!post || message.jobId !== post.jobId || post.status === 'published') throw new Error('This upload is no longer active.');
  if (!['uploading','attention','uncertain'].includes(post.status)) throw new Error('Upload is not authorized.');
  const stage = String(message.stage ?? '').slice(0, 50);
  const description = String(message.message ?? '').slice(0, 1000);
  if (message.status === 'published') {
    if (post.stage !== 'publish-intent') throw new Error('No publication was started.');
    post.status = 'published'; post.publishedAt = new Date().toISOString(); post.message = description;
    if (validPostURL(message.url)) post.url = message.url;
  } else if (message.status === 'attention') {
    post.status = post.stage === 'publish-intent' ? 'uncertain' : 'attention'; post.message = description;
  } else if (message.status === 'working' && post.status === 'uploading') {
    if (!['start','files','compose','caption','review','publish-intent'].includes(stage)) throw new Error('Unexpected upload stage.');
    // Persist uncertainty BEFORE the browser can click Share.
    if (post.stage === 'publish-intent' && stage !== 'publish-intent') throw new Error('Check publication before retrying.');
    post.stage = stage; post.message = description;
  } else throw new Error('Unexpected upload event.');
  state.log(message.appointmentId, description);
  await state.save(); changed();
}
function handle(name: string, action: (...args: any[]) => Promise<any>) {
  ipcMain.handle(name, async (event, ...args) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted window.');
    const next = operation.catch(() => {}).then(() => action(...args));
    operation = next; return next;
  });
}

app.whenReady().then(async () => {
  await fs.mkdir(path.join(root, 'Pending'), { recursive: true });
  await fs.mkdir(path.join(root, 'Done'), { recursive: true });
  if (isSmoke) {
    const folder = path.join(root, 'Pending', 'Sample appointment - 2026-01-01');
    await fs.mkdir(folder, { recursive: true });
    const pixels = Buffer.alloc(320 * 400 * 4);
    for (let i = 0; i < pixels.length; i += 4) { pixels[i] = 188; pixels[i+1] = 202; pixels[i+2] = 184; pixels[i+3] = 255; }
    const image = nativeImage.createFromBitmap(pixels, { width: 320, height: 400 }).toPNG();
    for (const name of ['look-01.png','look-02.png']) { const file = path.join(folder,name); await fs.writeFile(file,image); await fs.utimes(file,new Date('2020-01-01'),new Date('2020-01-01')); }
  }
  state = await StateFile.load(root);
  await state.save();
  const pairingPath = path.join(root, '.local', 'pairing-code');
  let token: string;
  try { token = (await fs.readFile(pairingPath, 'utf8')).trim(); } catch { token = randomBytes(24).toString('hex'); await fs.writeFile(pairingPath, token, { mode: 0o600 }); }
  bridge = new ChromeBridge(token, changed, message => {
    const next = operation.catch(() => {}).then(() => bridgeEvent(message)); operation = next; return next;
  }, isSmoke ? 0 : undefined);
  protocol.handle('salon-media', async request => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'library') return new Response('Not found', { status: 404 });
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if (parts.length !== 2) return new Response('Not found', { status: 404 });
      const folder = safeChild(path.join(root, 'Pending'), parts[0]);
      const stat = await fs.lstat(folder);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Invalid directory.');
      const file = safeChild(folder, parts[1]); await plainFile(file);
      return net.fetch(pathToFileURL(file).toString(), { headers: request.headers });
    } catch { return new Response('Media unavailable', { status: 404 }); }
  });
  handle('snapshot', snapshot);
  handle('select', async (id: string, name: string, selected: boolean | null) => {
    if (selected !== null && typeof selected !== 'boolean') throw new Error('Invalid decision.');
    if (locked(postFor(id))) throw new Error('This appointment is locked while publishing or after publication.');
    const item = await appointmentFor(id);
    if (!item.media.some(file => file.name === name)) throw new Error('Media was not found.');
    const renamed = await setSelection(root, id, name, selected);
    state.value.decisions[id] ??= {}; delete state.value.decisions[id][name]; if (selected !== null) state.value.decisions[id][renamed] = selected;
    if (postFor(id)) postFor(id)!.status = 'draft';
    await state.save(); return snapshot();
  });
  handle('settings', async (settings: Settings) => {
    for (const key of ['salon','location','booking','instagram'] as const) if (typeof settings[key] !== 'string' || settings[key].length > 300) throw new Error('Invalid salon settings.');
    settings.instagram = settings.instagram.trim().replace(/^@/, '').toLowerCase();
    if (settings.instagram && !/^[a-z0-9._]{1,30}$/.test(settings.instagram)) throw new Error('Enter an Instagram username, without a URL.');
    for (const key of ['phone','address','brandHashtag','localHashtags'] as const) if (settings[key] !== undefined && (typeof settings[key] !== 'string' || settings[key]!.length > 300)) throw new Error('Invalid contact or hashtag settings.');
    state.value.settings = normalizeSettings(settings); await state.save(); return snapshot();
  });
  handle('approve', async (id: string, caption: string, consent: boolean, services: ServiceId[] = ['general']) => {
    if (locked(postFor(id))) throw new Error('This appointment is already being published or completed.');
    if (typeof caption !== 'string' || !caption.trim() || [...caption].length > 2200) throw new Error('Enter a caption of at most 2,200 characters.');
    if (consent !== true) throw new Error('Confirm client permission before approving.');
    if (!state.value.settings.instagram) throw new Error('Save your Instagram username in Setup first.');
    const issues = contactIssues(state.value.settings,caption); if (issues.length) throw new Error(issues.join(' '));
    if (!Array.isArray(services) || !services.length || services.some(id => !SERVICES.some(service => service.id === id))) throw new Error('Choose the services actually shown in this appointment.');
    const appointment = await appointmentFor(id);
    if (appointment.media.some(file => file.selected === null)) throw new Error('Review every photo and video first.');
    const files = appointment.media.filter(file => file.selected === true).map(file => file.name);
    await validateUpload(root, appointment, files);
    state.value.appointments[id] = { ...state.value.appointments[id], instagram: { ...draft(), status: 'ready', caption, services, consent: true, account: state.value.settings.instagram, approvedFiles: files, fingerprints: Object.fromEntries(appointment.media.filter(file => files.includes(file.name)).map(file => [file.name, `${file.size}:${file.modified}`])) } };
    state.log(id, 'Instagram post approved. Waiting for Start upload.');
    await state.save(); return snapshot();
  });
  handle('start', async (id: string, tabId: number) => {
    const post = postFor(id);
    if (!post || post.status !== 'ready') throw new Error('Approve the post before uploading.');
    if (Object.values(state.value.appointments).some(entry => ['uploading','attention','uncertain'].includes(entry.instagram.status))) throw new Error('Resolve the existing upload before starting another.');
    const library = (await scan(root, state.value.decisions)).appointments;
    const oldest = library.find(item => postFor(item.id)?.status !== 'published');
    if (oldest?.id !== id) throw new Error('Publish the oldest appointment first.');
    const appointment = await appointmentFor(id);
    await validateUpload(root, appointment, post.approvedFiles);
    if (appointment.media.some(file => file.selected === null) || appointment.media.some(file => file.selected === true && !post.approvedFiles.includes(file.name))) throw new Error('The folder changed. Review and approve it again.');
    if (post.approvedFiles.some(name => { const file = appointment.media.find(item => item.name === name); return !file || post.fingerprints?.[name] !== `${file.size}:${file.modified}`; })) throw new Error('Approved files changed. Review and approve again.');
    if (!bridge.status().connected || !bridge.tabs.some(tab => tab.id === tabId)) throw new Error('Choose a connected Instagram tab in Chrome.');
    post.status = 'uploading'; post.stage = 'start'; post.jobId = randomUUID(); post.tabId = tabId; post.message = 'Opening Instagram composer.';
    await state.save();
    try { bridge.send(jobFor(id)); } catch (error) { post.status = 'attention'; post.message = (error as Error).message; await state.save(); }
    changed(); return snapshot();
  });
  handle('resume', async (id: string) => {
    const post = postFor(id);
    if (!post || !['attention','uploading'].includes(post.status) || post.stage === 'publish-intent') throw new Error('Check whether the post was published. Do not submit it twice.');
    if (!bridge.status().connected) throw new Error('Reconnect the Chrome extension.');
    const appointment = await appointmentFor(id); await validateUpload(root, appointment, post.approvedFiles);
    if (post.approvedFiles.some(name => { const file = appointment.media.find(item => item.name === name); return !file || post.fingerprints?.[name] !== `${file.size}:${file.modified}`; })) throw new Error('Approved media changed. Restore the original files before continuing.');
    post.status = 'uploading'; post.message = 'Continuing after your assistance.'; await state.save(); bridge.send(jobFor(id)); return snapshot();
  });
  handle('confirm', async (id: string, url: string) => {
    const post = postFor(id);
    if (!post || !['attention','uncertain','uploading'].includes(post.status)) throw new Error('No upload needs confirmation.');
    if (!validPostURL(url)) throw new Error('Paste the Instagram post or reel URL after checking it is live on your salon account.');
    post.status = 'published'; post.url = url; post.publishedAt = new Date().toISOString(); post.message = 'You confirmed this post is live.';
    state.log(id, 'Publication confirmed by the user.'); await state.save(); return snapshot();
  });
  handle('open-folder', async (which: string) => {
    const folders: Record<string,string> = { pending: path.join(root, 'Pending'), done: path.join(root, 'Done'), extension: path.join(root, 'chrome-extension') };
    if (!folders[which]) throw new Error('Invalid folder.');
    const error = await shell.openPath(folders[which]); if (error) throw new Error(error);
  });
  handle('copy-code', async () => { clipboard.writeText(token); });
  handle('copy-caption', async (caption: string) => { if (typeof caption !== 'string' || !caption.trim() || [...caption].length > 2200) throw new Error('Copy a caption of 1–2,200 characters.'); clipboard.writeText(caption); });
  window = new BrowserWindow({ width: 1380, height: 940, minWidth: 1100, minHeight: 740, backgroundColor: '#f6f4ef', title: 'Salon Social Studio', autoHideMenuBar: true, show: !process.argv.includes('--smoke-test'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  await window.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (isSmoke) {
    const deadline = Date.now() + 15000;
    let result = false;
    while (Date.now() < deadline) {
      result = await window.webContents.executeJavaScript("!!document.querySelector('[data-app-ready]')");
      if (result) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const workflow = await window.webContents.executeJavaScript(`(async () => {
      const first = await window.salon.snapshot(); const id = first.appointments[0].id;
      await window.salon.select(id,'look-01.png',true);
      await window.salon.select(id,'look-02.png',false);
      const excluded = await window.salon.snapshot();
      if (!excluded.appointments[0].media.some(item => item.name === 'deselected-look-02.png' && item.selected === false)) throw new Error('Exclusion did not persist.');
      await window.salon.select(id,'deselected-look-02.png',null);
      const undone = await window.salon.snapshot();
      if (!undone.appointments[0].media.some(item => item.name === 'look-02.png' && item.selected === null)) throw new Error('Undo failed.');
      await window.salon.select(id,'look-02.png',true);
      await window.salon.saveSettings({salon:'Sample salon',location:'Sample town',booking:'DM to book.',instagram:'sample_salon',phone:'+94 71 000 0000'});
      const approved = await window.salon.approve(id,'Sample approved caption. Sample town. +94 71 000 0000',true,['makeup']);
      if (approved.store.appointments[id].instagram.status !== 'ready') throw new Error('Approval failed.');
      document.querySelector('[title="Refresh folders"]').click();
      return { decisions: 'passed', undo: 'passed', approval: 'passed', noUpload: !approved.store.appointments[id].instagram.jobId };
    })()`);
    await new Promise(resolve => setTimeout(resolve, 1000));
    const details = await window.webContents.executeJavaScript("({ title: document.title, text: document.body.innerText.slice(0, 600), nodeExposed: typeof window.require !== 'undefined', mediaLoaded: !!document.querySelector('.media-stage img')?.naturalWidth })");
    await fs.writeFile(path.join(projectRoot, '.local', 'smoke.png'), (await window.webContents.capturePage()).toPNG());
    console.log(JSON.stringify({ smoke: result ? 'passed' : 'failed', ...details, workflow }));
    app.exit(result && !details.nodeExposed && details.mediaLoaded && workflow.noUpload ? 0 : 1);
  }
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => bridge?.close());
if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { window?.show(); window?.focus(); });
