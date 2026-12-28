import { app, BrowserWindow, ipcMain, protocol, net, shell, clipboard, nativeImage } from 'electron';
import fs from 'node:fs/promises';
import { mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { ChromeBridge } from './bridge';
import { safeChild, plainFile } from './library';
import { draft, StateFile } from './state';
import type { Settings, Snapshot, ServiceId, ReusePost, Destination, Platform, TikTokUpload } from './types';
import { normalizeSettings } from './captions';
import { activeUpload, destination, pageIdentifier, platformFor } from './post';
import { Uploads } from './uploads';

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
let uploads: Uploads;
let operation: Promise<unknown> = Promise.resolve();
function changed() { if (window && !window.isDestroyed()) window.webContents.send('changed'); }
async function snapshot(): Promise<Snapshot> {
  const library = await uploads.folders.queue();
  return { root, ...library, store: state.value, bridge: bridge.status(), extensionPath: path.join(projectRoot, 'chrome-extension') };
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
  await fs.mkdir(path.join(root, 'Skipped'), { recursive: true });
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
    const next = operation.catch(() => {}).then(() => uploads.progress(message)).then(changed); operation = next; return next;
  }, isSmoke ? 0 : undefined, () => {
    operation = operation.catch(() => {}).then(() => uploads.disconnected()).then(changed).catch(console.error);
  });
  uploads = new Uploads(root, state, bridge);
  await uploads.folders.recover();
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
  handle('redo', async (id: string, reuse?: ReusePost, platform?: Platform) => {
    await state.redo(root, await uploads.appointment(id), reuse, platformFor(platform));
    return snapshot();
  });
  handle('select', async (id: string, name: string, selected: boolean | null, platform?: Platform) => {
    await uploads.select(id, platformFor(platform), name, selected);
    return snapshot();
  });
  handle('settings', async (settings: Settings) => {
    for (const key of ['salon','location','booking','instagram'] as const) if (typeof settings[key] !== 'string' || settings[key].length > 300) throw new Error('Invalid salon settings.');
    settings.instagram = settings.instagram.trim().replace(/^@/, '').toLowerCase();
    if (settings.instagram && !/^[a-z0-9._]{1,30}$/.test(settings.instagram)) throw new Error('Enter an Instagram username, without a URL.');
    for (const key of ['phone','address','brandHashtag','localHashtags','facebook','facebookName'] as const) if (settings[key] !== undefined && (typeof settings[key] !== 'string' || settings[key]!.length > 300)) throw new Error('Invalid contact or hashtag settings.');
    settings.facebook = pageIdentifier(settings.facebook ?? '');
    settings.facebookName = settings.facebookName?.trim() ?? '';
    if (!!settings.facebook !== !!settings.facebookName) throw new Error('Enter both the Facebook Page URL and its exact display name, or leave both blank.');
    state.value.settings = normalizeSettings(settings); await state.save(); return snapshot();
  });
  handle('approve', async (id: string, caption: string, consent: boolean, services?: ServiceId[], platform?: Destination) => {
    await uploads.approve(id, destination(platform), caption, consent, services);
    return snapshot();
  });
  handle('start', async (id: string, tabId: number, platform?: Destination) => {
    await uploads.start(id, destination(platform), tabId);
    return snapshot();
  });
  handle('resume', async (id: string, platform: Platform, stage: string) => {
    await uploads.resume(id, platformFor(platform), stage);
    return snapshot();
  });
  handle('confirm', async (id: string, url: string, platform?: Destination) => {
    await uploads.confirm(id, destination(platform), url);
    return snapshot();
  });
  handle('find-tiktok-profile', async () => {
    if (!activeUpload(state.value)) bridge.findTikTokProfile();
  });
  handle('start-tiktok', async (id: string, upload: TikTokUpload) => {
    await uploads.startTikTok(id, upload);
    return snapshot();
  });
  handle('confirm-tiktok', async (id: string, url: string, caption: string, consent: boolean, services: ServiceId[]) => {
    await uploads.confirmTikTok(id, url, caption, consent, services);
    return snapshot();
  });
  handle('finish-folder', async (id: string) => {
    await uploads.folders.finish(id);
    return snapshot();
  });
  handle('skip-folder', async (id: string) => {
    await uploads.folders.skip(id);
    return snapshot();
  });
  handle('open-appointment', async (id: string) => {
    const error = await shell.openPath(await uploads.folders.pendingPath(id));
    if (error) throw new Error(error);
  });
  handle('open-folder', async (which: string) => {
    const folders: Record<string,string> = { pending: path.join(root, 'Pending'), done: path.join(root, 'Done'), skipped: path.join(root, 'Skipped'), extension: path.join(root, 'chrome-extension') };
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
      await window.salon.saveSettings({salon:'Sample salon',location:'Sample town',booking:'DM to book.',instagram:'sample_salon',facebook:'https://www.facebook.com/Example.Salon/',facebookName:'Sample salon',phone:'+94 71 000 0000'});
      const approved = await window.salon.approve(id,'Sample approved caption. Sample town. +94 71 000 0000',true,['makeup']);
      if (approved.store.appointments[id].instagram.status !== 'ready') throw new Error('Approval failed.');
      document.querySelector('[title="Refresh folders"]').click();
      return { decisions: 'passed', undo: 'passed', approval: 'passed', noUpload: !approved.store.appointments[id].instagram.jobId };
    })()`);
    await new Promise(resolve => setTimeout(resolve, 1000));
    const details = await window.webContents.executeJavaScript("({ title: document.title, text: document.body.innerText.slice(0, 600), nodeExposed: typeof window.require !== 'undefined', mediaLoaded: !!document.querySelector('.media-stage img')?.naturalWidth })");
    await fs.writeFile(path.join(projectRoot, '.local', 'smoke.png'), (await window.webContents.capturePage()).toPNG());
    window.setSize(1100, 740);
    const queue = await window.webContents.executeJavaScript(`(async () => {
      const find = selector => document.querySelector(selector);
      async function waitFor(selector) {
        for (let i = 0; i < 100; i++) {
          if (find(selector)) return find(selector);
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('Missing ' + selector);
      }
      await waitFor('.status-pill.ready');
      for (const button of document.querySelectorAll('.title-row button, .queue-actions button, .caption-actions button')) {
        const rect = button.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > innerHeight || !button.contains(document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2))) {
          throw new Error('Action out of view: ' + button.textContent);
        }
      }
      const initial = find('textarea').value;
      find('.platform.facebook').click();
      await waitFor('.platform.facebook[aria-pressed="true"]');
      if (find('textarea').value !== initial || find('.consent input').checked || !find('.post-buttons button').disabled) throw new Error('Facebook must reuse the caption but require separate consent.');
      find('.consent input').click();
      (await waitFor('.post-buttons button:enabled')).click();
      await waitFor('.status-pill.ready');
      const approved = await window.salon.snapshot();
      const entry = approved.store.appointments[approved.appointments[0].id];
      if (entry.instagram.status !== 'ready' || entry.facebook?.account !== 'example.salon' || entry.facebook.jobId || entry.facebook.caption !== initial) throw new Error('Facebook approval was not independent.');
      find('.redo-job').click();
      (await waitFor('dialog[open] button[type="submit"]')).click();
      await waitFor('.status-pill.draft');
      if (find('.consent input').checked || find('.media-dot.yes') === null) throw new Error('Facebook reset lost shared media or retained consent.');
      find('.platform.instagram').click();
      await waitFor('.platform.instagram[aria-pressed="true"]');
      if (find('textarea').value !== initial || !find('.consent input').checked) throw new Error('Facebook reset changed Instagram.');
      find('.redo-job').click();
      (await waitFor('dialog[open] button[type="button"]')).click();
      await waitFor('.status-pill.ready');
      find('.exclude').click();
      await waitFor('.undo:enabled');
      find('.caption-actions button').click();
      find('.redo-job').click();
      (await waitFor('dialog[open] button[type="submit"]')).click();
      await waitFor('.banner.success');
      await waitFor('.redo-job:enabled');
      const snapshot = await window.salon.snapshot();
      const item = snapshot.appointments[0];
      const post = snapshot.store.appointments[item.id].instagram;
      if (post.status !== 'draft' || post.jobId || post.consent || post.caption || item.media.some(file => file.selected !== null || file.name !== file.originalName)) throw new Error('Redo did not clear the job.');
      if (!find('.undo').disabled || !find('[aria-label="Previous media"]').disabled || find('.consent input').checked || !find('.service-picker input').checked || !/salon styling/i.test(find('textarea').value)) throw new Error('Redo did not reset the editor.');
      return { redo: 'passed', facebook: 'passed' };
    })()`);
    // Simulate an existing Facebook publication and a second appointment
    // awaiting its last platform. These live only under the smoke-test root.
    const first = 'Sample appointment - 2026-01-01';
    const second = 'Second appointment - 2026-01-02';
    const third = 'Third appointment - 2026-01-02';
    const toSkip = 'Skip sample - 2026-01-03';
    const last = 'Last appointment - 2026-01-04';
    const published = { ...draft(), status: 'published' as const, caption: 'Sample Facebook post', consent: true, approvedFiles: ['look-01.png'] };
    await fs.mkdir(path.join(root, 'Pending', 'Empty - 2025-01-01'));
    for (const id of [second, third, toSkip, last]) {
      await fs.mkdir(path.join(root, 'Pending', id));
      await fs.copyFile(path.join(root, 'Pending', first, 'look-01.png'), path.join(root, 'Pending', id, 'look-01.png'));
    }
    await fs.copyFile(path.join(root, 'Pending', first, 'look-02.png'), path.join(root, 'Pending', toSkip, 'look-02.png'));
    state.value.appointments[first] = { instagram: draft(), facebook: published };
    state.value.appointments[second] = { instagram: published, facebook: published };
    state.value.decisions[first] = { 'look-01.png': true, 'look-02.png': false };
    state.value.decisions[second] = { 'look-01.png': true };
    await state.save();
    changed();
    const folderChecks = await fs.readFile(path.join(projectRoot, 'scripts', 'test-folder-queue.js'), 'utf8');
    await window.webContents.executeJavaScript(folderChecks);
    for (const id of [first, second, third]) await plainFile(path.join(root, 'Done', id, 'look-01.png'));
    for (const id of [toSkip, last]) await plainFile(path.join(root, 'Skipped', id, 'look-01.png'));
    console.log(JSON.stringify({ smoke: result ? 'passed' : 'failed', ...details, workflow, ...queue, folders: 'passed' }));
    app.exit(result && !details.nodeExposed && details.mediaLoaded && workflow.noUpload ? 0 : 1);
  }
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => bridge?.close());
if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { window?.show(); window?.focus(); });
