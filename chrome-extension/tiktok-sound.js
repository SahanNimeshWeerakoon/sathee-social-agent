// Serialized by chrome.scripting. Only use TikTok Studio's own picker for this
// draft. No media URLs, playback controls or external audio files are needed.
export function soundAction(action, info) {
  if (!info.marker || location.href !== info.url || window.salonTikTokUpload !== info.marker) return false;
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(el).visibility !== 'hidden';
  const enabled = el => !el.matches(':disabled') && !el.closest('[aria-disabled="true"]');
  const clean = text => (text || '').replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const named = (el, name) => [el.innerText, el.getAttribute('aria-label')].some(text =>
    clean(text).toLowerCase().replace(/^[+＋]\s*/, '') === name);
  const all = (el, selector) => [...el.querySelectorAll(selector)].filter(visible);
  const only = items => items.length === 1 ? items[0] : null;
  const control = 'button,[role="button"]';
  const add = all(document, control).filter(el => named(el, 'add sound'));
  const tab = only(all(document, '[role="tab"]').filter(el => named(el, 'for you')));
  if (action === 'open') {
    if (tab || add.length !== 1 || !enabled(add[0]) || all(document, '[role="dialog"],dialog[open]').length) return false;
    add[0].click();
    return true;
  }
  if (action === 'verify') {
    if (tab || add.length || !info.title) return false;
    // The applied track replaces Add sound with a title, cover and Replace.
    // A title in the recommendations or caption isn't proof of selection.
    for (const replace of all(document, control).filter(el => named(el, 'replace'))) {
      for (let block = replace.parentElement; block && block !== document.body; block = block.parentElement) {
        if (block.querySelector('[contenteditable="true"],textarea,[role="tablist"]') ||
            all(block, control).filter(el => named(el, 'replace')).length > 1) break;
        if (all(block, 'img[alt]').some(img => clean(img.alt) === info.title) ||
            all(block, 'span,p,div,strong,[title]').some(el => clean(el.innerText) === info.title ||
              clean(el.getAttribute('title')) === info.title)) return true;
      }
    }
    return false;
  }
  if (!tab || !enabled(tab)) return false;
  const selected = tab.getAttribute('aria-selected') === 'true';
  if (action === 'tab') {
    if (!selected) tab.click();
    return true;
  }
  const problem = message => action === 'explain' ? message : false;
  if (!selected) return problem('For You did not become the selected tab.');
  if (action !== 'choose' && action !== 'explain') return false;
  // Some pickers render recommendations in a scrollable group next to the
  // tabs, without a list role or a matching aria-controls target. Anchor to
  // the selected tab and Sounds search, never to the feed preview.
  const target = tab.getAttribute('aria-controls');
  const linked = target && document.getElementById(target);
  if (linked && !visible(linked)) return problem('The For You sound panel is hidden.');
  const useButtons = root => all(root, control).filter(el => named(el, 'use'));
  const search = 'input[placeholder*="search sound" i],input[aria-label*="search sound" i]';
  const tabGroup = tab.closest('[role="tablist"]') || tab.parentElement;
  const panel = linked && useButtons(linked).length ? linked : null;
  let picker = panel || tabGroup?.parentElement;
  while (!panel && picker && picker !== document.body) {
    if (picker.querySelector('[contenteditable="true"]')) break;
    const isSounds = all(picker, search).length || all(picker, 'ul,[role="list"]').length;
    if (isSounds && useButtons(picker).length) break;
    picker = picker.parentElement;
  }
  if (!picker || picker === document.body || picker.querySelector('[contenteditable="true"]')) return problem('For You is open, but its sound list could not be located.');
  if (all(document, search).some(field => field.value.trim())) return problem('Clear the sound search to use For You recommendations.');
  const choices = [];
  let useCount = 0;
  let rowCount = 0;
  const buttons = useButtons(picker);
  const otherTabs = all(tabGroup, '[role="tab"]').filter(el => el !== tab);
  for (const button of buttons) {
    if (!enabled(button) || button.closest('[role="tab"]')) continue;
    const owner = button.closest('[role="tabpanel"]');
    const labelledBy = owner?.getAttribute('aria-labelledby');
    if (owner && otherTabs.some(el => (owner.id && el.getAttribute('aria-controls') === owner.id) ||
      (el.id && labelledBy?.split(/\s+/).includes(el.id)))) continue;
    if (owner && !panel && target && owner.id && owner.id !== target) continue;
    useCount++;
    for (let row = button.parentElement; row && row !== picker; row = row.parentElement) {
      if (row.matches('ul,[role="list"],[role="tabpanel"]') || useButtons(row).length !== 1) break;
      // The separator between duration and artist may be drawn with CSS.
      const text = clean(row.innerText);
      const match = /^(.+?)\s*\d{1,2}:[0-5]\d/.exec(text);
      if (!match) continue;
      rowCount++;
      const title = clean(match[1]);
      if (title && enabled(row) && !/^original sound\s*[-–—]|unavailable|not (?:available|licensed|cleared)|personal use only/i.test(text)) {
        const format = [];
        if (target && !panel) format.push(linked ? 'tracks outside the linked panel' : 'no linked panel');
        if (button.closest('[role="tablist"]')) format.push('tracks grouped with the tabs');
        if (labelledBy && !labelledBy.split(/\s+/).includes(tab.id)) format.push('separate list label');
        if (!row.closest('ul,[role="list"]')) format.push('ungrouped tracks');
        if (!/\d{1,2}:\d{2}\s*·/.test(text)) format.push('no duration separator');
        choices.push({ button, title, format });
      }
      break;
    }
  }
  if (!useCount) return problem(buttons.length ? 'The visible Use buttons are disabled or belong to another tab.' : 'The For You list has no available Use buttons.');
  if (!rowCount) return problem('Found ' + useCount + ' Use buttons but could not read their track details.');
  if (!choices.length) return problem('None of the loaded For You tracks qualified.');
  if (action === 'explain') return 'The sound list changed during selection.';
  const choice = choices[Math.floor(Math.random() * choices.length)];
  choice.button.click();
  return { title: choice.title, format: choice.format };
}

export async function selectSound(act, onChoice) {
  const hint = 'Choose a sound in Add sound → For You and check its title before posting.';
  async function waitFor(action, extra) {
    const deadline = Date.now() + (action === 'choose' ? 20000 : 12000);
    do {
      const value = await act(action, extra);
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 350));
    } while (Date.now() < deadline);
    if (action === 'tab') throw new Error('Add sound opened, but the For You tab was unavailable. ' + hint);
    if (action === 'choose') {
      const reason = await act('explain');
      throw new Error((reason || 'The For You picker closed before selection.') + ' ' + hint);
    }
    throw new Error('Clicked Use for “' + extra.title + '” but could not confirm its title in Sound. Check the preview before posting.');
  }
  if (!await act('open')) throw new Error('No empty sound picker found. Check the current sound in TikTok Studio. ' + hint);
  await waitFor('tab');
  const { title, format } = await waitFor('choose');
  await onChoice?.(title, format);
  await waitFor('verify', { title });
  return title;
}
