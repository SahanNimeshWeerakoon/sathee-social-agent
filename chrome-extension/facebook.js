import { facebookPage } from './platforms.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const changed = 'The Facebook draft changed. Check the Page and draft in Chrome. If you closed the original draft, use Redo job before starting again.';

// Chrome serializes this function into the extension's isolated world. Keep
// references there so an unrelated draft cannot inherit a paused upload.
export function facebookAction(action, job) {
  if (location.href !== job.url) return false;
  const clean = text => (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(el).visibility === 'visible';
  const all = (scope, selector) => [...scope.querySelectorAll(selector)].filter(visible);
  const only = list => list.length === 1 ? list[0] : null;
  const enabled = el => !el.matches(':disabled') && !el.closest('[aria-disabled="true"]');
  const controls = scope => all(scope, 'button,[role="button"]').filter(el => enabled(el) && !el.closest('[contenteditable="true"]'));
  const label = el => clean(el.getAttribute('aria-label') || el.innerText);
  // During submission Facebook can overlay "Hosting an event?" while
  // the underlying composer still says Posting. Only finish the original
  // submission. The adjacent Continue button starts a different flow.
  const originalButtons = () => [...document.querySelectorAll('button,[role="button"]')].filter(el =>
    !el.closest('article,[role="article"],[role="feed"],[contenteditable="true"]') &&
    clean(el.getAttribute('aria-label') || el.textContent) === 'publish original post');
  if (action === 'publish-original') {
    const submission = window.studioSubmission;
    if (submission?.id !== job.id || submission.confirmedOriginal || !submission.dialog.isConnected) return false;
    const button = only(originalButtons());
    if (!button || !enabled(button) || submission.existing.includes(button)) return false;
    // This overlay can be absent from the accessibility tree. Require
    // the precise prompt and a real, unobstructed button in the viewport.
    for (let frame = button.parentElement; frame && frame !== document.body; frame = frame.parentElement) {
      const text = clean(frame.innerText);
      if (!/^hosting an event\?\s*get the word out to more people\./.test(text)) continue;
      if (![...frame.querySelectorAll('button,[role="button"]')].some(el => label(el) === 'continue')) return false;
      button.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rect = button.getBoundingClientRect();
      if (!button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) return false;
      submission.confirmedOriginal = true;
      button.click();
      return true;
    }
    return false;
  }
  const isCreate = title => /^create (?:a |new )?post$/.test(title);
  const headings = scope => all(scope, 'h1,h2,h3,h4,[role="heading"]')
    .filter(el => !el.closest('[contenteditable="true"]')).map(label);
  const dialogSelector = '[role="dialog"],[aria-modal="true"],dialog[open]';
  const dialogs = all(document, dialogSelector);
  // Some Page layouts use a form instead of a dialog role. The Close
  // control becomes Back on the second screen.
  if (!dialogs.length) {
    dialogs.push(...all(document, 'form,[role="form"]').filter(el => {
      if (el.closest('article,[role="article"],[role="feed"]')) return false;
      const titles = headings(el);
      if (!titles.length) return false;
      const buttons = controls(el).map(label);
      if (titles.includes('post settings')) return buttons.includes('back') && buttons.includes('post');
      return titles.some(isCreate) && buttons.some(name => /^close composer dialog(?:ue)?$/.test(name));
    }));
  }
  // Facebook can give both the outer composer and its header a dialog
  // role. Keep one scope for the author, editor, file input and actions.
  // Never pick one of two independent dialogs or act through a popup.
  const dialog = dialogs.every(el => el.contains(dialogs.at(-1))) ? dialogs[0] : null;
  const notices = () => all(document, '[role="alert"],[role="status"]').filter(el =>
    !el.closest('article,[role="article"],[role="feed"],[contenteditable="true"]') &&
    /^(?:your )?(?:post|video|reel) (?:has been |was |is now )?(?:published|shared|posted|live)(?: successfully)?[.!]?(?: (?:view|see) (?:your )?post)?$/.test(clean(el.innerText)));
  if (action === 'success') {
    const submission = window.studioSubmission;
    if (dialogs.length || submission?.id !== job.id || !notices().some(el => !submission.previous.includes(el))) return false;
    delete window.studioSubmission;
    return true;
  }
  if (action === 'open') {
    if (dialogs.length) return false;
    const candidates = controls(document).filter(el => !el.closest('article,[role="article"],[role="feed"],[role="comment"]'));
    const button = only(candidates.filter(el => /^what['’]s on your mind(?:, .+)?\??$/.test(label(el)))) ||
      only(candidates.filter(el => /^create (?:a |new )?post$/.test(label(el))));
    if (!button) return false;
    button.click();
    return true;
  }
  const unavailable = action === 'state' ? { dialog: !!dialogs.length, ambiguous: dialogs.length > 1 } : false;
  if (!dialog) return unavailable;
  const titles = [clean(dialog.getAttribute('aria-label')), ...headings(dialog)];
  const settings = titles.includes('post settings');
  const composer = !settings && titles.some(isCreate);
  if (dialogs.slice(1).some(el => {
    const name = clean(el.getAttribute('aria-label'));
    const matches = settings ? title => title === 'post settings' : isCreate;
    return name ? !matches(name) : !headings(el).some(matches);
  })) return unavailable;
  const find = name => only(controls(dialog).filter(el => label(el) === name));
  const editor = only(all(dialog, 'textarea,[contenteditable="true"][role="textbox"],[contenteditable="true"][data-lexical-editor]')
    .filter(el => !el.closest('[role="search"]') && !/search|comment|reply/i.test(el.getAttribute('aria-label') || '')));
  // Only match the visible author above the editor, never feed text, the Page
  // title behind the dialog, or the caption (which often names the salon).
  const author = !!editor && all(dialog, 'a,span,bdi,strong,div,h2,h3').some(el =>
    !el.contains(editor) && !el.closest('[contenteditable="true"]') &&
    (el.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING) &&
    clean(el.innerText) === clean(job.pageName));
  const caption = () => {
    if (!editor) return null;
    if (editor instanceof HTMLTextAreaElement) return editor.value;
    // Chromium adds extra newlines between paragraphs and around empty
    // <div><br></div> lines. Read each editor block as one logical line.
    const lines = [...editor.childNodes];
    if (lines.length && lines.every(el => el.nodeType === Node.TEXT_NODE || el.matches?.('p,div'))) {
      return lines.map(el => {
        if (el.nodeType === Node.TEXT_NODE) return el.textContent;
        return el.innerText === '\n' ? '' : el.innerText;
      }).join('\n');
    }
    return editor.innerText.replace(/\r\n/g, '\n');
  };
  const inputs = [...dialog.querySelectorAll('input[type="file"]')];
  const input = only(inputs.filter(el => enabled(el) && (job.count === 1 || el.multiple) &&
    (!el.accept || (job.video ? /video\/|\.mp4/i : /image\/|\.jpe?g|\.png/i).test(el.accept))));
  const previews = all(dialog, 'img[src^="blob:"],img[src^="data:image/jpeg"],img[src^="data:image/png"],video,canvas,[style*="blob:"]');
  const preview = previews.length > 0 || all(dialog, '[aria-label^="Remove photo" i],[aria-label^="Remove video" i]').length > 0 ||
    controls(dialog).some(el => /^(edit all|remove all|edit photos?|edit video)$/.test(label(el)));
  const hasMedia = preview || inputs.some(el => el.files.length);
  const empty = composer && author && !hasMedia && !caption().trim();
  const owned = dialog.studioJob === job.id;
  const post = find('post');
  const next = find('next');
  const ready = composer && author && owned && preview && dialog.studioFiles === job.id && enabled(editor);
  const media = previews.map(el => el.src || el.style.backgroundImage || el);
  const reviewed = ready && caption() === job.caption && dialog.studioReview?.length === media.length &&
    media.every((item, index) => item === dialog.studioReview[index]);
  const blocked = all(dialog, '[role="alert"]').some(el => /couldn.t|failed|try again|went wrong|can.t post/i.test(el.innerText));
  if (action === 'state') {
    return { dialog: true, composer, settings, editor: !!editor, author, empty, hasMedia, preview, owned, blocked,
      input: !!input, ready, post: !!post, next: !!next, matches: caption() === job.caption };
  }
  if (blocked) return false;
  if (action === 'photo') {
    const button = find('photo/video') || find('photo/video media');
    if (!empty || !button) return false;
    button.click();
    return true;
  }
  if (action === 'bind-input') {
    if (!empty || !input) return false;
    // Record the selection before the site clears the input. A subsequent
    // selection, including one made while paused, invalidates this draft.
    dialog.studioJob = job.id;
    dialog.studioFiles = null;
    dialog.studioReview = null;
    let selected = false;
    dialog.addEventListener('input', event => {
      if (!event.target.matches('input[type="file"]')) return;
      dialog.studioFiles = !selected && event.target === input && input.files.length === job.count ? job.id : null;
      selected = true;
    }, true);
    const marker = job.marker;
    input.setAttribute('data-studio-input', marker);
    return 'input[type="file"][data-studio-input="' + marker + '"]';
  }
  if (action === 'select') {
    if (!ready || caption().trim() || editor.readOnly) return false;
    editor.focus({ preventScroll: true });
    if (document.activeElement !== editor) return false;
    if (editor instanceof HTMLTextAreaElement) editor.select();
    else document.getSelection().selectAllChildren(editor);
    return true;
  }
  if (action === 'blur') {
    if (!ready) return false;
    editor.blur();
    return document.activeElement !== editor;
  }
  if (action === 'review') {
    if (!ready || caption() !== job.caption) return false;
    dialog.studioReview = media;
    return true;
  }
  if (action === 'next') {
    if (!reviewed || !next || post) return false;
    window.studioNext = job.id;
    next.click();
    return true;
  }
  if (action === 'bind-settings') {
    if (!settings || !post || next || window.studioNext !== job.id) return false;
    delete window.studioNext;
    dialog.studioSettings = job.id;
    return true;
  }
  if (action === 'check' || action === 'post') {
    if (job.settings) {
      if (!settings || dialog.studioSettings !== job.id || (editor && (!author || caption() !== job.caption))) return false;
    } else if (!reviewed) return false;
    if (!post || next) return false;
    // Never authorize a boost, paid promotion, or cross-post as part of a Page post.
    const extras = all(dialog, '[role="switch"][aria-checked="true"],[role="checkbox"][aria-checked="true"],input:checked');
    if (extras.length) return false;
    // Page sharing and scheduling can be buttons with a text value,
    // rather than checkboxes or switches.
    if (settings && controls(dialog).some(el => {
      const option = label(el);
      if (/^share to (groups|instagram|story)\b/.test(option)) return !option.endsWith(' off');
      return option.startsWith('scheduling options') && !option.endsWith(' publish now');
    })) return false;
    if (action === 'check') return true;
    window.studioSubmission = { id: job.id, dialog, previous: notices(), existing: originalButtons() };
    post.click();
    return true;
  }
  return false;
}

async function pageURL(job) {
  const { url } = await chrome.tabs.get(job.tabId);
  if (!job.account || facebookPage(url) !== job.account) throw new Error('Open the saved Facebook Page timeline in the selected tab, then continue.');
  return url;
}

async function inPage(job, action, settings = false) {
  const url = await pageURL(job);
  const info = {
    url, id: job.id, pageName: job.pageName, count: job.files.length,
    video: /\.mp4$/i.test(job.files[0]), caption: job.caption, settings
  };
  if (action === 'bind-input') info.marker = crypto.randomUUID();
  const [result] = await chrome.scripting.executeScript({ target: { tabId: job.tabId }, func: facebookAction, args: [action, info] });
  return result?.result;
}

async function waitFor(job, test, hint, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let state;
  do {
    state = await inPage(job, 'state');
    if (state?.blocked) throw new Error('Facebook reported a problem. Check the message in Chrome before continuing.');
    if (state && test(state)) return state;
    await sleep(400);
  } while (Date.now() < deadline);
  throw new Error(typeof hint === 'function' ? hint(state) : hint);
}

async function loadMedia(job, target) {
  const state = await inPage(job, 'state');
  if (state?.owned && state.hasMedia) return;
  if (!state?.empty) throw new Error(changed);
  const hint = 'In the empty Facebook Create post dialog, select Photo/video, leave the upload area open and continue.';
  if (!state.input) {
    if (!await inPage(job, 'photo')) throw new Error(hint);
    await waitFor(job, s => s.empty && s.input, hint);
  }
  const send = (method, args) => chrome.debugger.sendCommand(target, method, args);
  await send('DOM.enable');
  const { root } = await send('DOM.getDocument', { depth: 0 });
  const selector = await inPage(job, 'bind-input');
  if (!selector) throw new Error(changed);
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(hint);
  await send('DOM.setFileInputFiles', { nodeId, files: job.files });
}

export async function runFacebook(job, progress, markAttempted) {
  if (job.stage === 'publish-intent') throw new Error('Post may already have been clicked. Check your Facebook Page and confirm the live link.');
  if (!job.pageName?.trim()) throw new Error('Set your exact Facebook Page display name in Setup.');
  await pageURL(job);
  const target = { tabId: job.tabId };
  // The user reviews in the desktop app, so Chrome can be in the
  // background when Facebook renders either Create post or Post settings.
  await chrome.debugger.attach(target, '1.3');
  try {
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    await runInTab(target, job, progress, markAttempted);
  } finally {
    try { await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: false }); } catch {}
    try { await chrome.debugger.detach(target); } catch {}
  }
}

async function runInTab(target, job, progress, markAttempted) {
  const working = (stage, message) => progress(job, 'working', stage, message);
  const pause = async (stage, message) => {
    await working(stage, message);
    await progress(job, 'attention', stage, message);
  };
  if (job.stage === 'start') {
    const hint = 'Open an empty Create post dialog on your Facebook Page in English, then continue.';
    const dialogHint = state => state?.ambiguous
      ? 'More than one Facebook dialog is open. Close any other popup and leave only Create post open, then continue.'
      : hint;
    const initial = await inPage(job, 'state');
    if (!initial?.dialog) {
      await working('start', 'Opening Create post on your Facebook Page.');
      if (!await inPage(job, 'open')) throw new Error(hint);
    }
    // The heading can appear before the editor or Page name, even on resume.
    // Require all three in the same snapshot before inspecting the draft.
    const state = await waitFor(job, s => s.composer && s.editor && s.author, s => {
      if (!s?.composer) return dialogHint(s);
      if (!s.editor) return 'Click inside “What’s on your mind?” in the Facebook Create post dialog, leave it empty and continue.';
      return 'Could not verify “' + job.pageName + '” as the author. Switch into your Page and check the display name in Setup.';
    });
    if (!state.empty) throw new Error('A Facebook draft with text or media is open. Save or close it before starting a new post.');
    await working('files', 'Selecting the approved media for Facebook.');
  }
  if (['files', 'compose', 'caption'].includes(job.stage)) {
    if (job.stage === 'files') {
      await loadMedia(job, target);
      await working('compose', 'Waiting for Facebook to load the media preview.');
    }
    const state = await waitFor(job, s => s.ready, 'Check the Facebook preview. If Facebook switched to a reel editor, finish manually and confirm the live link.', 60000);
    if (job.stage === 'compose') await working('caption', 'Adding your approved Facebook caption and hashtags.');
    if (!state.matches) {
      if (!await inPage(job, 'select')) throw new Error('The Facebook caption field changed. Restore the approved caption or clear the field and continue.');
      await chrome.debugger.sendCommand(target, 'Input.insertText', { text: job.caption });
    }
    if (!await inPage(job, 'blur')) throw new Error(changed);
    await sleep(1200);
    const final = await waitFor(job, s => s.ready && (s.post || s.next), 'Wait for the upload to finish and check the Post or Next button in Chrome.', 60000);
    if (!final.matches) throw new Error('The Facebook caption did not match after leaving the editor. Paste the approved caption in Chrome and continue.');
    if (final.post && final.next) throw new Error('More than one Facebook action is available. Check the draft and finish manually.');
    if (!await inPage(job, 'review')) throw new Error(changed);
    await pause(final.next ? 'review-next' : 'review', 'Check the Page, media, caption and audience in Chrome. Leave boosts and cross-posting off. Then confirm the caption here.');
    return;
  }
  if (job.stage === 'review-next') {
    if (!await inPage(job, 'next')) throw new Error(changed);
    await waitFor(job, s => s.settings && s.post && !s.next, state => {
      if (state?.composer && state.next) return 'Facebook is still showing Create post. Bring Chrome forward, close any suggestions and try Next again here.';
      return 'Check the Facebook Post settings screen. If it differs, finish manually and confirm the live link.';
    }, 30000);
    if (!await inPage(job, 'bind-settings')) throw new Error(changed);
    await pause('settings', 'Review the audience and posting options in Chrome. Turn off boosts, scheduling and cross-posting before publishing.');
    return;
  }
  const settings = job.stage === 'settings';
  if (!settings && job.stage !== 'review') throw new Error(changed);
  if (!await inPage(job, 'check', settings)) throw new Error('Check the original Page, draft, approved caption and Post button. Turn off extra options such as boosting and cross-posting.');
  await working('publish-intent', 'Submitting the Facebook post. Check your Page if interrupted.');
  await markAttempted(job);
  if (!await inPage(job, 'post', settings)) throw new Error('The Facebook draft changed before submission. Check the Page before posting manually.');
  const deadline = Date.now() + 60000;
  let confirmedOriginal = false;
  do {
    if (await inPage(job, 'success')) {
      await progress(job, 'published', 'publish-intent', 'Facebook confirmed publication.');
      return;
    }
    if (!confirmedOriginal) confirmedOriginal = await inPage(job, 'publish-original');
    await sleep(500);
  } while (Date.now() < deadline);
  throw new Error('Facebook did not confirm publication. Check your Page in another tab and confirm the live post link. Do not post again.');
}
