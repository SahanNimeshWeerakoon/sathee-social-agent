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
  const enabled = element => !element.closest('[aria-disabled="true"],[inert]') && !element.matches(':disabled');
  const controlSelector = 'button, a, [role="button"], [role="link"], [tabindex="0"]';
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
  const dialog = dialogs.at(-1);
  const scope = dialog || document;
  const buttons = () => [...scope.querySelectorAll(controlSelector)].filter(element => visible(element) && enabled(element));
  const matches = (element, label) => text(element).toLowerCase() === label.toLowerCase() || element.getAttribute('aria-label')?.trim().toLowerCase() === label.toLowerCase();
  const find = label => buttons().find(element => matches(element, label));
  const click = label => { const button = find(label); if (!button) return false; button.click(); return true; };
  const caption = () => dialog && [...dialog.querySelectorAll('textarea,[contenteditable="true"][role="textbox"],[contenteditable="true"][data-lexical-editor]')].find(element => visible(element) && /caption/i.test(`${element.getAttribute('aria-label')} ${element.getAttribute('placeholder')} ${element.getAttribute('data-placeholder')}`));
  const captionText = field => (field.value ?? field.innerText ?? '').replace(/\r\n/g,'\n');
  const shareButton = () => {
    if (!dialog) return;
    const candidates = buttons().filter(element => element.matches('button,[role="button"]') && matches(element, 'Share'));
    if (candidates.length === 1) return candidates[0];
  };
  const account = () => {
    const candidates = [...document.querySelectorAll('a[href]')].filter(element => {
      const combined = `${text(element)} ${[...element.querySelectorAll('img,svg')].map(item => `${item.getAttribute('alt') || ''} ${item.getAttribute('aria-label') || ''}`).join(' ')}`;
      return visible(element) && /profile|profile picture/i.test(combined);
    });
    for (const candidate of candidates) {
      const pathname = new URL(candidate.href, document.baseURI).pathname;
      const match = /^\/([a-zA-Z0-9._]+)\/$/.exec(pathname);
      if (match && !['accounts','explore','reels','direct'].includes(match[1])) return match[1].toLowerCase();
    }
    return null;
  };
  if (action === 'account') return account();
  if (action === 'state') {
    const pageText = dialog ? text(dialog) : document.body.innerText;
    const uploadInput = !!scope.querySelector('input[type="file"]');
    const field = caption();
    const preview = !!scope.querySelector('img[src^="blob:"], video, canvas');
    const composer = !!dialog && /create (new )?(post|reel)|crop|edit|write a caption/i.test(pageText);
    const fileCount = [...scope.querySelectorAll('input[type="file"]')].reduce((count, input) => count + (input.files?.length || 0), 0);
    // Never take the approved caption or a post in the feed as confirmation.
    const confirmation = /your (post|reel) has been (shared|published)/i;
    const success = !field && ((!!dialog && confirmation.test(pageText)) ||
      [...document.querySelectorAll('[role="alert"],[role="status"]')].some(element => visible(element) && confirmation.test(text(element))));
    return { dialog: !!dialog, composer, uploadInput, fileCount, caption: !!field, next: !!find('Next'), share: !!shareButton(), preview, success, blocked: /try again later|couldn.t share|couldn.t upload|something went wrong|confirm it.s you|suspicious login|enter.*security code/i.test(pageText) };
  }
  if (action === 'sidebar-target') {
    // Moving the actual browser pointer triggers CSS :hover as well as React hover handlers.
    // Prefer Home in the navigation, away from post controls inside the feed.
    const home = [...document.querySelectorAll('a[href="/"], [role="link"], button')].find(element => {
      if (!visible(element)) return false;
      const labels = [element.getAttribute('aria-label') || '', ...[...element.querySelectorAll('svg[aria-label]')].map(icon => icon.getAttribute('aria-label') || '')];
      return labels.some(label => /^home$/i.test(label)) || /^home$/i.test(text(element));
    });
    const navigation = home || [...document.querySelectorAll('nav,[role="navigation"]')].find(visible);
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
      if (!element.closest('nav,[role="navigation"]') && element.closest('main,article,[role="main"],[role="feed"]')) return false;
      const labels = [element.getAttribute('aria-label') || '', element.getAttribute('title') || '', text(element), ...[...element.querySelectorAll('svg[aria-label],svg title')].map(icon => icon.getAttribute('aria-label') || icon.textContent || '')];
      return labels.some(label => creationLabel.test(label.trim())) &&
        (element.closest('nav,[role="navigation"]') || element.querySelector('svg') || !/^post$/i.test(text(element)));
    });
    if (!candidate) return false;
    candidate.click(); return true;
  }
  if (action === 'post-submenu') return click('Post');
  if (action === 'next') return click('Next');
  if (action === 'select-caption') {
    const field = caption();
    if (!field || !enabled(field) || field.readOnly) return false;
    field.focus({ preventScroll: true });
    if (document.activeElement !== field) return false;
    if (field instanceof HTMLTextAreaElement) field.select();
    else document.getSelection().selectAllChildren(field);
    return true;
  }
  if (action === 'blur-caption') {
    const field = caption();
    if (!field) return false;
    field.blur();
    return document.activeElement !== field;
  }
  if (action === 'caption-value') { const field = caption(); return field ? captionText(field) : null; }
  if (action === 'share') {
    // Re-resolve everything after both durable guards. No layout measurement or
    // asynchronous gap between checking the live composer and activating it.
    const field = caption();
    if (!field || captionText(field) !== value.caption || account() !== value.account.toLowerCase()) return false;
    const button = shareButton();
    if (!button) return false;
    button.click();
    return true;
  }
  return false;
}

async function openComposer(tabId, target) {
  // Only hover for menus that haven't mounted Post yet. A resize can move
  // Home during expansion, so refresh the tab-relative hover point on retry.
  let opened = await inPage(tabId, 'open');
  for (let attempt = 0; !opened && attempt < 3; attempt++) {
    const point = await inPage(tabId, 'sidebar-target');
    if (point) await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await sleep(500);
    opened = await inPage(tabId, 'open');
  }
  if (!opened) throw new Error('Cannot find Create or Post. In Chrome, hover over the left menu and click Post. Leave the empty Create new post window open, then click Continue in the app.');
  await sleep(600);
  if (!(await inPage(tabId, 'state')).uploadInput) await inPage(tabId, 'post-submenu');
  await waitFor(tabId, state => state.composer && state.uploadInput);
}

async function waitFor(tabId, test, { timeout = 25000, afterShare = false } = {}) {
  const end = Date.now() + timeout;
  let state;
  while (Date.now() < end) {
    state = await inPage(tabId, 'state');
    if (state?.blocked) throw new Error(afterShare
      ? 'Instagram reported a problem after Share. Check the salon profile before sharing again.'
      : 'Instagram needs attention. Read the message in Chrome, resolve it, then continue here.');
    if (state && test(state)) return state;
    await sleep(500);
  }
  if (afterShare) {
    const detail = state?.caption && state.share ? 'The composer is still open.' : 'Instagram did not confirm publication.';
    throw new Error(`${detail} Check the salon profile in a new tab before sharing again. If the post is live, confirm its link in the app.`);
  }
  throw new Error('Instagram did not reach the expected screen. Help with the next step in Chrome, then click Continue in the app.');
}

export async function runInstagram(job, progress, markShareAttempted) {
  const tab = await chrome.tabs.get(job.tabId);
  if (!validOrigin(tab.url)) throw new Error('The selected Instagram tab was closed or navigated away. Restore it before continuing.');
  if (job.stage === 'publish-intent') throw new Error('Share may already have been clicked. Check your profile and confirm the live post link in the app.');
  const account = await inPage(job.tabId, 'account');
  if (!account || account !== job.account.toLowerCase()) throw new Error(`Could not verify @${job.account}. Open the salon profile in this tab (English interface), make sure its Profile navigation link is visible, and continue.`);
  const target = { tabId: job.tabId };
  let attached = false;
  try {
    await chrome.debugger.attach(target, '1.3'); attached = true;
    // Keep the document active for Instagram's editor even if Chrome is in
    // the background. This affects only this debugger session, not OS focus.
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    if (job.stage === 'start') {
      const state = await inPage(job.tabId, 'state');
      if (state.dialog && !(state.composer && state.uploadInput && !state.preview && !state.next && !state.caption && !state.fileCount)) throw new Error('A different dialog or a draft with media is open. Close it, or open an empty Create new post window, then continue.');
      if (!state.dialog) {
        await progress(job, 'working', 'start', 'Opening Create new post in Instagram.');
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
        await waitFor(job.tabId, state => state.next || state.caption, { timeout: 60000 });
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
      if (!await inPage(job.tabId, 'select-caption')) throw new Error('Select the caption field in Chrome, then continue.');
      await chrome.debugger.sendCommand(target, 'Input.insertText', { text: job.caption });
      // Give controlled/lexical editors a genuine blur and time to commit their model.
      // Reading a matching DOM value while the editor is still focused is insufficient.
      if (!await inPage(job.tabId, 'blur-caption')) throw new Error('The caption editor changed. Check the caption screen, then continue.');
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
      const clicked = await inPage(job.tabId, 'share', { caption: job.caption, account: job.account });
      if (!clicked) throw new Error('The account, caption or Share button changed before submission. Check the salon profile before sharing manually.');
      await waitFor(job.tabId, state => state.success, { timeout: 120000, afterShare: true });
      await progress(job, 'published', 'publish-intent', 'Instagram confirmed that your post was shared.');
    }
  } finally {
    if (attached) {
      try { await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: false }); } catch { /* Tab may have closed. */ }
      try { await chrome.debugger.detach(target); } catch { /* Tab may have closed. */ }
    }
  }
}
