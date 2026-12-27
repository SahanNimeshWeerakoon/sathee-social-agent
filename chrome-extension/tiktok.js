import { tiktokHome, tiktokProfile } from './platforms.js';
import { soundAction, selectSound } from './tiktok-sound.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// File selection only runs on the empty composer. Resumes verify the open editor.
export function tiktokAction(action, info) {
  if (location.href !== info.url) return false;
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(el).visibility !== 'hidden';
  const clean = text => (text || '').replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const elements = selector => [...document.querySelectorAll(selector)].filter(visible);
  const label = el => clean(el.innerText || el.getAttribute('aria-label')).toLowerCase();
  if (action === 'profile-link') {
    // Only TikTok's own navigation item identifies the signed-in user.
    // The feed also contains many links to other people's profiles.
    const links = elements('a[href]').filter(el =>
      !el.closest('article,main,[role="main"],[role="feed"],[role="dialog"],[data-e2e="recommend-list-item-container"]') &&
      (el.matches('[data-e2e="nav-profile"]') || el.querySelector('[data-e2e="nav-profile"]') ||
        label(el) === 'profile' || clean(el.getAttribute('aria-label')).toLowerCase() === 'profile'));
    const urls = [...new Set(links.map(el => el.href))];
    return urls.length === 1 && urls[0];
  }
  const buttons = elements('button,[role="button"],a');
  if (action === 'owner') {
    return buttons.some(el => label(el) === 'edit profile') &&
      elements('h1,h2,[data-e2e="user-title"],[data-e2e="user-subtitle"],span').some(el =>
        clean(el.innerText).toLowerCase().replace(/^@/, '') === info.account);
  }
  if (elements('[role="dialog"],dialog[open]').length) return false;
  const fields = elements('textarea,[contenteditable="true"]').filter(el =>
    !el.readOnly && !el.disabled && !el.closest('[role="search"]') &&
    !/search|title|location|mention/i.test([el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-placeholder')].join(' ')));
  if (action === 'input') {
    if (fields.length || !buttons.some(el => label(el) === (info.video ? 'select video' : 'select photos'))) return false;
    const inputs = [...document.querySelectorAll('input[type="file"]')];
    if (inputs.some(el => el.files.length)) return false;
    const accepted = info.video ? /video\/|\.mp4/i : /image\/|\.jpe?g|\.png/i;
    const matches = inputs.filter(el => !el.disabled && (el.multiple || info.count === 1) && accepted.test(el.accept));
    if (matches.length !== 1) return false;
    matches[0].setAttribute('data-studio-upload', info.marker);
    window.salonTikTokUpload = info.marker;
    return '[data-studio-upload="' + info.marker + '"]';
  }
  const recovering = action === 'recover-sound' || action === 'recover-review';
  if (fields.length !== 1 || (!recovering && window.salonTikTokUpload !== info.marker)) return false;
  // Studio can render the editor before the last photo has finished uploading.
  if (!info.video) {
    const count = /\b(\d+) photos? uploaded\b/i.exec(clean(document.body.innerText));
    if (Number(count?.[1]) !== info.count) return false;
  }
  const field = fields[0];
  const value = () => clean(field.value ?? field.innerText);
  if (recovering) {
    if (!info.marker || !clean(info.caption) || value() !== clean(info.caption)) return false;
    const hasSound = buttons.some(el => label(el) === 'replace');
    const add = buttons.some(el => label(el).replace(/^[+＋]\s*/, '') === 'add sound');
    if (action === 'recover-sound' ? !add : (!hasSound || add)) return false;
    window.salonTikTokUpload = info.marker;
    return true;
  }
  if (action === 'focus') {
    if (value()) return false;
    field.focus();
    return document.activeElement === field;
  }
  if (action === 'blur') field.blur();
  if (action === 'check-post' || action === 'post') {
    if (!info.marker || !info.caption || value() !== clean(info.caption) || !info.sound || window.salonTikTokSubmitted) return false;
    const matches = buttons.filter(el => label(el) === 'post');
    const submit = matches[0];
    if (matches.length !== 1 || !submit.matches('button,[role="button"]') ||
        submit.matches(':disabled') || submit.closest('[aria-disabled="true"],[aria-busy="true"]')) return false;
    const radios = elements('input[type="radio"],[role="radio"]');
    const checked = el => el.checked || el.getAttribute('aria-checked') === 'true';
    const hasName = (el, name) => {
      if (clean(el.getAttribute('aria-label')).toLowerCase() === name) return true;
      for (let row = el.parentElement; row && row !== document.body; row = row.parentElement) {
        if (row.querySelectorAll('input,[role="radio"],[role="checkbox"]').length > 1) break;
        if (clean(row.innerText).toLowerCase() === name) return true;
      }
      return false;
    };
    const now = radios.filter(el => checked(el) && hasName(el, 'now'));
    const everyone = elements('[role="combobox"],select').filter(el =>
      clean(el.selectedOptions?.[0]?.innerText || el.innerText || el.getAttribute('aria-label')) === 'Everyone');
    const selected = elements('input[type="checkbox"],[role="checkbox"]').filter(checked);
    if (now.length !== 1) return 'time';
    if (everyone.length !== 1) return 'audience';
    if (!selected.some(el => hasName(el, 'your brand')) ||
        selected.some(el => hasName(el, 'branded content') || hasName(el, 'other brand'))) return 'disclosure';
    if (action === 'check-post') return true;
    window.salonTikTokSubmitted = true;
    submit.click();
    return true;
  }
  return value() === clean(info.caption);
}

// Change only the salon's own promotional disclosure. A missing control,
// different sponsorship choice or a TikTok prompt needs attention in Studio.
export function discloseBrand(action, info) {
  if (!info.marker || location.href !== info.url || window.salonTikTokUpload !== info.marker) return false;
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    getComputedStyle(el).visibility !== 'hidden';
  const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  if (all(document, '[role="dialog"],dialog[open],[role="alertdialog"]').length) return false;
  const label = text => text?.replace(/\s+/g, ' ').trim().toLowerCase();
  const leaf = name => {
    const matches = all(document, 'button,div,span,label,p,strong,b,h2,h3,h4,h5,h6').filter(el =>
      label(el.innerText) === name && !el.closest('[contenteditable=true]') &&
      ![...el.children].some(child => label(child.innerText) === name));
    return matches.length === 1 ? matches[0] : null;
  };
  const control = (el, selector) => {
    for (let row = el; row && row !== document.body; row = row.parentElement) {
      if (/ai-generated content|allow users to|when to post/i.test(row.innerText)) break;
      const list = all(row, selector).filter(item => !row.contains(item.parentElement.closest(selector)));
      if (list.length) return list.length === 1 ? list[0] : null;
    }
  };
  const disclosure = leaf('disclose post content');
  const own = leaf('your brand');
  let next, button;
  if (!disclosure && !own) {
    next = 'expand';
    button = leaf('show more');
  } else if (!own) {
    next = 'disclose';
    button = control(disclosure, '[role="switch"],input[type="checkbox"]');
    // Studio also renders the disclosure as an unlabelled pill beside its
    // heading. Stay within that row and exclude the adjacent AI setting.
    for (let row = disclosure; !button && row && row !== document.body; row = row.parentElement) {
      if (/ai-generated content|allow users to|when to post/i.test(row.innerText)) break;
      const candidates = all(row, 'button,div,span').filter(el => {
        if (label(el.innerText) || el.closest('a,button[type="submit"]')) return false;
        const { width, height } = el.getBoundingClientRect();
        return width > height && height >= 12 && height <= 36 && width <= 72 &&
          (getComputedStyle(el).cursor === 'pointer' || /switch|toggle/i.test(el.className));
      });
      const pills = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
      if (pills.length === 1) button = pills[0];
      if (pills.length > 1) break;
    }
  } else {
    next = 'own';
    button = control(own, 'input[type="checkbox"],[role="checkbox"]');
    if (button?.checked || button?.getAttribute('aria-checked') === 'true') return 'ready';
    const other = leaf('branded content') || leaf('other brand');
    const thirdParty = other && control(other, 'input[type="checkbox"],[role="checkbox"]');
    if (thirdParty?.checked || thirdParty?.getAttribute('aria-checked') === 'true') return false;
  }
  if (!button || button.closest('[aria-disabled="true"],:disabled') || button.checked || button.getAttribute('aria-checked') === 'true') return 'missing-' + next;
  if (action === next) button.click();
  return next;
}

// Discovery never dispatches an upload job. The same owner check runs again
// in runTikTok immediately before handling files.
async function readTikTok(tab, action, account) {
  if (tab.status !== 'complete' || tab.discarded || tab.incognito || tab.pendingUrl) return false;
  let timer;
  try {
    const read = chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: tiktokAction, args: [action, { url: tab.url, account }]
    });
    // A frozen tab must not prevent the other platforms from reconnecting.
    const [result] = await Promise.race([read, new Promise(resolve => { timer = setTimeout(() => resolve([]), 2000); })]);
    return result?.result;
  } catch {
    // The tab may have closed, navigated or lost site access.
    return false;
  } finally { clearTimeout(timer); }
}

export async function ownedTikTokTabs(tabs) {
  const profiles = tabs.filter(tab => tiktokProfile(tab.url));
  const verified = await Promise.all(profiles.map(tab => readTikTok(tab, 'owner', tiktokProfile(tab.url))));
  const accounts = new Map();
  profiles.forEach((tab, index) => {
    if (verified[index]) accounts.set(tiktokProfile(tab.url), tab);
  });
  return [...accounts.values()];
}

export async function findTikTokProfile() {
  const tabs = await chrome.tabs.query({});
  const homes = tabs.filter(tab => tiktokHome(tab.url) && !tab.incognito);
  if (!homes.length || (await ownedTikTokTabs(tabs)).length) return;
  let links = await Promise.all(homes.map(tab => readTikTok(tab, 'profile-link')));
  // TikTok mounts its navigation after the browser's load event.
  if (!links.some(Boolean)) {
    await sleep(1500);
    links = await Promise.all(homes.map(tab => readTikTok(tab, 'profile-link')));
  }
  const accounts = new Set(links.map(tiktokProfile).filter(Boolean));
  if (accounts.size !== 1) return;
  const [account] = accounts;
  const source = homes[links.findIndex(link => tiktokProfile(link) === account)];
  const current = await chrome.tabs.query({});
  if (current.some(tab => tiktokProfile(tab.url) === account || tiktokProfile(tab.pendingUrl) === account)) return;
  if (!current.some(tab => tab.id === source.id && tab.url === source.url && !tab.pendingUrl)) return;
  // Keep the feed and any open drafts intact. Never follow a raw page URL.
  await chrome.tabs.create({ windowId: source.windowId, url: 'https://www.tiktok.com/@' + account, active: false });
}

export async function runTikTok(job, progress, markAttempted) {
  const retry = job.stage === 'sound';
  const review = job.stage === 'review';
  const resume = retry || review;
  if ((!resume && job.stage !== 'start') || (review && (!job.publishTikTok || !job.tiktokEditor?.sound))) {
    throw new Error('Check the existing TikTok Studio post before continuing. Do not post twice.');
  }
  const video = /\.mp4$/i.test(job.files[0]);
  const kind = video ? 'video' : 'photo';
  const url = 'https://www.tiktok.com/tiktokstudio/upload?from=webapp&tab=' + kind;
  const editor = 'https://www.tiktok.com/tiktokstudio/upload/post/' + kind;
  const info = { url, video, count: job.files.length, marker: crypto.randomUUID() };
  const act = async (tabId, action, data, func = tiktokAction) => {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func, args: [action, data] });
    return result?.result;
  };
  async function owner() {
    const tab = await chrome.tabs.get(job.tabId);
    if (!job.account || tiktokProfile(tab.url) !== job.account ||
      !await act(tab.id, 'owner', { url: tab.url, account: job.account })) {
      throw new Error('Open @' + job.account + ' in English with Edit profile visible. Use Redo job to try again.');
    }
    return tab;
  }
  const profile = await owner();
  // A retry has no path to the file picker or caption writer. Only reattach
  // to the active matching editor in the verified account's window.
  const studio = resume
    ? (await chrome.tabs.query({ windowId: profile.windowId, active: true }))[0]
    : await chrome.tabs.create({ windowId: profile.windowId, url, active: true });
  if (resume && (studio?.url !== editor || studio.pendingUrl || studio.status !== 'complete' ||
      (review && job.tiktokEditor.tabId != null && studio.id !== job.tiktokEditor.tabId))) {
    throw new Error('Select the existing TikTok Studio draft in Chrome, then retry the sound.');
  }
  const target = { tabId: studio.id };
  const inspect = async (action, data = info, func = tiktokAction) => {
    const tab = await chrome.tabs.get(studio.id);
    if (tab.status === 'loading') return false;
    // The Photos picker switches routes after selection. Keep the same tab,
    // document marker and media type, and never select files on the editor route.
    const publishing = func === discloseBrand || action === 'check-post' || action === 'post';
    if (tab.pendingUrl || ((resume || publishing) && (!tab.active || tab.url !== editor || tab.windowId !== profile.windowId)) ||
        (tab.url !== url && (action === 'input' || tab.url !== editor))) {
      throw new Error('TikTok Studio changed pages. Check the upload in Chrome.');
    }
    return act(studio.id, action, { ...data, url: tab.url }, func);
  };
  async function waitFor(action, message) {
    const deadline = Date.now() + 30000;
    do {
      const result = await inspect(action);
      if (result) return result;
      await sleep(450);
    } while (Date.now() < deadline);
    throw new Error(message);
  }
  if (resume) {
    if (!await inspect(review ? 'recover-review' : 'recover-sound', { ...info, caption: job.caption })) {
      throw new Error(review ? 'Check the original Studio tab, caption, media and selected sound.' :
        'Close the Sounds window and check the caption and media in the original Studio draft. Retry only if Add sound is visible.');
    }
  } else {
    const selector = await waitFor('input', 'Could not find an empty TikTok upload. Select the included files in Studio and paste the caption, or use Redo job.');
    await owner();
    await progress(job, 'working', 'files', 'Adding the selected files to TikTok Studio.');
    await chrome.debugger.attach(target, '1.3');
    const send = (method, params) => chrome.debugger.sendCommand(target, method, params);
    try {
      await send('DOM.enable');
      const { root } = await send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId || await inspect('input') !== selector) throw new Error('The TikTok uploader changed. Check the draft in Chrome.');
      await send('DOM.setFileInputFiles', { nodeId, files: job.files });
      await progress(job, 'working', 'caption', 'Waiting for the TikTok description field.');
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await waitFor('focus', 'Check the uploaded files in TikTok Studio. Use Copy caption and paste it into Description before posting.');
      await send('Input.insertText', { text: job.caption });
      const check = { ...info, caption: job.caption };
      await inspect('blur', check);
      await sleep(900);
      if (!await inspect('verify', check)) throw new Error('Check the description in TikTok Studio. If needed, replace it using Copy caption before posting.');
    } finally {
      try { await send('Emulation.setFocusEmulationEnabled', { enabled: false }); } catch {}
      try { await chrome.debugger.detach(target); } catch {}
    }
  }
  const track = (action, extra) => inspect(action, { ...info, ...extra }, soundAction);
  let sound = job.tiktokEditor?.sound;
  if (!review) {
    await progress(job, 'working', 'sound', 'Choosing a random sound from For You in TikTok Studio.');
    sound = await selectSound(track, (title, format) => progress(job, 'working', 'sound',
      'Checking “' + title + '” in the editor.' + (format.length ? ' Alternate sound layout (' + format.join(', ') + ').' : '')));
    if (!await inspect('verify', { ...info, caption: job.caption })) {
      throw new Error('Check the photos, caption and sound in TikTok Studio before posting. The editor changed.');
    }
    const message = 'Sound selected · ' + sound + '. Checking @' + job.account + ' and the post settings.';
    await progress(job, 'working', 'review', message, undefined, { sound, tabId: studio.id });
    // A sound-only retry or an older desktop cannot authorize Post.
    if (job.publishTikTok !== true) {
      await progress(job, 'attention', 'review', 'Sound selected · ' + sound + '. Review the draft before publishing.');
      return;
    }
  }
  const verify = async () => {
    await owner();
    if (!await inspect('verify', { ...info, caption: job.caption }) || !await track('verify', { title: sound })) {
      throw new Error('The caption, media or sound changed. Check the original draft in TikTok Studio.');
    }
  };
  await verify();
  const brandHint = 'Check Show more → Disclose post content → Your brand in TikTok Studio. Resolve any prompts before publishing.';
  const actions = new Set();
  const deadline = Date.now() + 7000;
  while (true) {
    const next = await inspect('state', info, discloseBrand);
    if (next === 'ready') break;
    if (Date.now() >= deadline) {
      const problem = next?.endsWith('own') ? 'Could not verify Your brand.' :
        next?.endsWith('disclose') ? 'The disclosure switch did not show brand options.' : 'The disclosure settings could not be opened.';
      throw new Error(problem + ' ' + brandHint);
    }
    if (next && !next.startsWith('missing-') && !actions.has(next)) {
      actions.add(next);
      await inspect(next, info, discloseBrand);
    }
    await sleep(300);
  }
  const check = { ...info, caption: job.caption, sound };
  await verify();
  const ready = await inspect('check-post', check);
  if (ready === 'time') throw new Error('Check that When to post is set to Now in TikTok Studio.');
  if (ready === 'audience') throw new Error('Check that TikTok Studio shows Now and Everyone.');
  if (ready === 'disclosure') throw new Error(brandHint);
  if (ready !== true) throw new Error('Check that the original draft is ready and Post is enabled in TikTok Studio.');
  await progress(job, 'working', 'publish-intent', 'Submitting the TikTok post. Do not click Post again.');
  await markAttempted(job);
  await verify();
  if (await inspect('post', check) !== true) {
    throw new Error('The editor changed before submission. Check the post in Studio.');
  }
  await progress(job, 'attention', 'publish-intent', 'Clicked Post once. Complete any TikTok prompts in Studio.');
}
