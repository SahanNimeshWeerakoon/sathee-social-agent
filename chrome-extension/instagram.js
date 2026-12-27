// Only Instagram's browser controls are operated. No private publishing endpoints are used.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const validOrigin = value => /^https:\/\/(www\.)?instagram\.com\//.test(value || '');

async function inPage(tabId, action, value) {
  const tab = await chrome.tabs.get(tabId);
  if (!validOrigin(tab.url)) throw new Error('Keep the selected tab on Instagram, then continue.');
  const results = await chrome.scripting.executeScript({ target: { tabId }, func: pageAction, args: [action, value ?? ''] });
  return results[0]?.result;
}
// Self-contained because Chrome serializes this function into an isolated content-script world.
export function pageAction(action, value) {
  const visible = element => !!(element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none');
  const text = element => (element.innerText || element.textContent || element.getAttribute('aria-label') || '').trim();
  const enabled = element => element.getAttribute('aria-disabled') !== 'true' && !element.disabled;
  const controlSelector = 'button, a, [role="button"], [role="link"], [tabindex="0"]';
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
  const dialog = dialogs.at(-1);
  const scope = dialog || document;
  const buttons = () => [...scope.querySelectorAll(controlSelector)].filter(element => visible(element) && enabled(element));
  const find = label => buttons().find(element => text(element).toLowerCase() === label.toLowerCase() || element.getAttribute('aria-label')?.toLowerCase() === label.toLowerCase());
  const click = label => { const button = find(label); if (!button) return false; button.click(); return true; };
  const caption = () => [...scope.querySelectorAll('textarea,[contenteditable="true"][role="textbox"],[contenteditable="true"][data-lexical-editor]')].find(element => visible(element) && /caption/i.test(`${element.getAttribute('aria-label')} ${element.getAttribute('placeholder')} ${element.getAttribute('data-placeholder')}`));
  if (action === 'account') {
    const candidates = [...document.querySelectorAll('a[href]')].filter(element => {
      const combined = `${text(element)} ${[...element.querySelectorAll('img,svg')].map(item => `${item.getAttribute('alt') || ''} ${item.getAttribute('aria-label') || ''}`).join(' ')}`;
      return visible(element) && /profile|profile picture/i.test(combined);
    });
    for (const candidate of candidates) {
      const pathname = new URL(candidate.href, location.origin).pathname;
      const match = /^\/([a-zA-Z0-9._]+)\/$/.exec(pathname);
      if (match && !['accounts','explore','reels','direct'].includes(match[1])) return match[1].toLowerCase();
    }
    return null;
  }
  if (action === 'state') {
    const pageText = dialog ? text(dialog) : document.body.innerText;
    const uploadInput = !!scope.querySelector('input[type="file"]');
    const field = caption();
    const preview = !!scope.querySelector('img[src^="blob:"], video, canvas');
    const composer = !!dialog && /create (new )?(post|reel)|crop|edit|write a caption/i.test(pageText);
    const fileCount = [...scope.querySelectorAll('input[type="file"]')].reduce((count, input) => count + (input.files?.length || 0), 0);
    return { dialog: !!dialog, composer, uploadInput, fileCount, caption: !!field, next: !!find('Next'), share: !!find('Share'), preview, success: /your (post|reel) has been shared|your (post|reel) has been published/i.test(pageText), blocked: /try again later|couldn.t share|couldn.t upload|something went wrong|confirm it.s you|suspicious login|enter.*security code/i.test(pageText) };
  }
  if (action === 'sidebar-target') {
    // Moving the actual browser pointer triggers CSS :hover as well as React hover handlers.
    // Prefer Home in the navigation, away from post controls inside the feed.
    const home = [...document.querySelectorAll('a[href="/"], [role="link"], button')].find(element => {
      if (!visible(element)) return false;
      const labels = [element.getAttribute('aria-label') || '', ...[...element.querySelectorAll('svg[aria-label]')].map(icon => icon.getAttribute('aria-label') || '')];
      return labels.some(label => /^home$/i.test(label)) || /^home$/i.test(text(element));
    });
    const navigation = home || [...document.querySelectorAll('nav,[role="navigation"]')].find(element => visible(element) && element.getBoundingClientRect().left < innerWidth / 3);
    if (!navigation) return null;
    const rect = navigation.getBoundingClientRect();
    return { x: Math.max(1, Math.min(innerWidth - 1, rect.left + Math.min(rect.width / 2, 28))), y: Math.max(1, Math.min(innerHeight - 1, rect.top + Math.min(rect.height / 2, 28))) };
  }
  if (action === 'open') {
    if (dialog) return false;
    const creationLabel = /^(?:post|new post|create|create new post|create a post)$/i;
    // A collapsed sidebar can keep its label off-screen, duplicate SVG title text,
    // or use role=link on a div instead of an anchor. Inspect accessible icon labels too.
    const candidate = [...document.querySelectorAll(controlSelector)].find(element => {
      if (!visible(element) || !enabled(element)) return false;
      const rect = element.getBoundingClientRect();
      if (rect.left >= Math.min(360, innerWidth / 3)) return false;
      const labels = [element.getAttribute('aria-label') || '', element.getAttribute('title') || '', text(element), ...[...element.querySelectorAll('svg[aria-label],svg title')].map(icon => icon.getAttribute('aria-label') || icon.textContent || '')];
      return labels.some(label => creationLabel.test(label.trim()));
    });
    if (!candidate) return false;
    candidate.click(); return true;
  }
  if (action === 'post-submenu') return click('Post');
  if (action === 'next') return click('Next');
  if (action === 'focus-caption') { const field = caption(); if (!field) return false; field.focus(); return true; }
  if (action === 'caption-value') { const field = caption(); return field ? (field.value ?? field.innerText ?? '').replace(/\r\n/g,'\n') : null; }
  if (action === 'share-target') {
    const field = caption();
    if (!dialog || !field || (field.value ?? field.innerText ?? '').replace(/\r\n/g,'\n') !== value) return false;
    const button = find('Share');
    if (!button) return false;
    const rect = button.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return false;
}

async function openComposer(tabId, target) {
  // Hover first: this expands sidebar variants whose Post option is not yet mounted.
  const point = await inPage(tabId, 'sidebar-target');
  if (point) {
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await sleep(400);
  }
  if (!await inPage(tabId, 'open')) {
    // A hover transition can mount controls asynchronously.
    await sleep(700);
    if (!await inPage(tabId, 'open')) throw new Error('Cannot find Create or Post. In Chrome, hover over the left menu and click Post. Leave the empty Create new post window open, then click Continue in the app.');
  }
  await sleep(600);
  if (!(await inPage(tabId, 'state')).uploadInput) await inPage(tabId, 'post-submenu');
  await waitFor(tabId, state => state.composer && state.uploadInput);
}

async function waitFor(tabId, test, timeout = 25000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const state = await inPage(tabId, 'state');
    if (state?.blocked) throw new Error('Instagram needs attention. Read the message in Chrome, resolve it, then continue here.');
    if (state && test(state)) return state;
    await sleep(500);
  }
  throw new Error('Instagram did not reach the expected screen. Help with the next step in Chrome, then click Continue in the app.');
}

export async function runInstagram(job, progress, markShareAttempted) {
  const tab = await chrome.tabs.get(job.tabId);
  if (!validOrigin(tab.url)) throw new Error('The selected Instagram tab was closed or navigated away. Restore it before continuing.');
  await chrome.tabs.update(job.tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  if (job.stage === 'publish-intent') throw new Error('Share may already have been clicked. Check your profile and confirm the live post link in the app.');
  const account = await inPage(job.tabId, 'account');
  if (!account || account !== job.account.toLowerCase()) throw new Error(`Could not verify @${job.account}. Open the salon profile in this tab (English interface), make sure its Profile navigation link is visible, and continue.`);
  const target = { tabId: job.tabId };
  let attached = false;
  try {
    await chrome.debugger.attach(target, '1.3'); attached = true;
    if (job.stage === 'start') {
      const state = await inPage(job.tabId, 'state');
      if (state.dialog && !(state.composer && state.uploadInput && !state.preview && !state.next && !state.caption && !state.fileCount)) throw new Error('A different dialog or a draft with media is open. Close it, or open an empty Create new post window, then continue.');
      if (!state.dialog) {
        await progress(job, 'working', 'start', 'Expanding Instagram’s side menu and opening Create new post.');
        await openComposer(job.tabId, target);
      }
      await progress(job, 'working', 'files', 'Selecting the approved media.');
    }
    if (job.stage === 'files') {
      const state = await inPage(job.tabId, 'state');
      if (!(state.preview || state.next || state.caption)) {
        await waitFor(job.tabId, state => state.uploadInput);
        await chrome.debugger.sendCommand(target, 'DOM.enable');
        const doc = await chrome.debugger.sendCommand(target, 'DOM.getDocument', { depth: -1, pierce: true });
        const input = await chrome.debugger.sendCommand(target, 'DOM.querySelector', { nodeId: doc.root.nodeId, selector: '[role="dialog"] input[type="file"]' });
        if (!input.nodeId) throw new Error('Cannot find Instagram’s file upload input. Open Create new post, then continue.');
        await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', { nodeId: input.nodeId, files: job.files });
        await waitFor(job.tabId, state => state.next || state.caption, 60000);
      }
      await progress(job, 'working', 'compose', 'Media loaded. Continuing through Instagram’s crop and edit screens.');
    }
    if (job.stage === 'compose') {
      for (let step = 0; step < 4; step++) {
        const state = await waitFor(job.tabId, state => state.next || state.caption);
        if (state.caption) break;
        if (!await inPage(job.tabId, 'next')) throw new Error('Click Next in Chrome to reach the caption screen, then continue.');
        await sleep(1500);
      }
      await waitFor(job.tabId, state => state.caption && state.share);
      await progress(job, 'working', 'caption', 'Adding your approved caption and hashtags.');
    }
    if (job.stage === 'caption') {
      await waitFor(job.tabId, state => state.caption && state.share);
      if (!await inPage(job.tabId, 'focus-caption')) throw new Error('Select the caption field in Chrome, then continue.');
      const isMac = (await chrome.runtime.getPlatformInfo()).os === 'mac';
      const modifier = isMac ? 4 : 2; // Command on macOS, Control on Windows/Linux.
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: modifier, windowsVirtualKeyCode: 65, ...(isMac ? { commands:['selectAll'] } : {}) });
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: modifier, windowsVirtualKeyCode: 65 });
      await chrome.debugger.sendCommand(target, 'Input.insertText', { text: job.caption });
      // Give controlled/lexical editors a genuine blur and time to commit their model.
      // Reading a matching DOM value while the editor is still focused is insufficient.
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9 });
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9 });
      await sleep(1200);
      if (await inPage(job.tabId, 'caption-value') !== job.caption) throw new Error('The caption did not match the approved text. Check the caption screen, then continue.');
      await progress(job,'working','review','Caption entered. Waiting for your final check in Instagram before Share.');
      await progress(job,'attention','review','Check the photos, caption, hashtags, phone and location in Chrome. Then click Caption checked — publish in the app.');
      return;
    }
    if (job.stage === 'review') {
      await waitFor(job.tabId,state => state.caption && state.share);
      if (await inPage(job.tabId,'caption-value') !== job.caption) throw new Error('Instagram’s caption differs from the approved text. Restore the approved caption in Chrome before continuing, or finish manually and confirm the live post link.');
      // Desktop persists this BEFORE Share. A crash afterward must never trigger another Share.
      await progress(job, 'working', 'publish-intent', 'Submitting the post. If interrupted, check your profile before retrying.');
      await markShareAttempted(job);
      const point = await inPage(job.tabId,'share-target',job.caption);
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('Could not confirm the Share button and caption. Check Instagram; finish manually if needed, then confirm the live post link in the app.');
      // A trusted browser click commits the web app's normal submission handlers.
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',...point});
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
      await waitFor(job.tabId, state => state.success, 120000);
      await progress(job, 'published', 'publish-intent', 'Instagram confirmed that your post was shared.');
    }
  } finally {
    if (attached) { try { await chrome.debugger.detach(target); } catch { /* Tab may have closed. */ } }
  }
}
