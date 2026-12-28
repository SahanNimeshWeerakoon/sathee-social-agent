// Executed in the hidden Electron smoke renderer using its temporary media library.
(async () => {
  const find = selector => document.querySelector(selector);
  async function waitFor(selector) {
    for (let i = 0; i < 100; i++) {
      if (find(selector)) return find(selector);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Missing ' + selector + ' ' + (find('.banner.error')?.innerText || ''));
  }
  const click = async selector => (await waitFor(selector)).click();
  const initial = await window.salon.snapshot();
  if (initial.appointments.length !== 5 || initial.appointments[0].client !== 'Sample appointment') throw new Error('Incorrect folder order');
  await click('.platform.facebook');
  await waitFor('.folder-actions .finish-folder:enabled');
  if (find('.skip-folder')) throw new Error('Published folders should use Move to Done');
  if (document.querySelectorAll('.continue-platform').length !== 2) throw new Error('Missing remaining platforms');
  for (const button of document.querySelectorAll('.folder-buttons button')) {
    const rect = button.getBoundingClientRect();
    if (!button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) throw new Error('Offscreen ' + button.textContent);
  }
  await click('.continue-platform');
  await waitFor('.platform.instagram[aria-pressed="true"]');
  if (find('textarea').value !== 'Sample Facebook post' || find('.consent input').checked || !find('h1[title="Sample appointment"]')) {
    throw new Error('Continue failed to carry the same folder and caption to Instagram');
  }
  await click('.title-row .finish-folder');
  await click('dialog[open] button[type=button]');
  await click('.platform.facebook');
  await click('.folder-buttons .finish-folder');
  const warning = await waitFor('dialog[open] .dialog-warning');
  if (!warning.textContent.includes('Instagram') || !warning.textContent.includes('TikTok')) throw new Error('Missing skipped platforms');
  await click('dialog[open] button[type=submit]');
  await waitFor('h1[title="Second appointment"]');
  await click('.continue-platform:enabled');
  await waitFor('.platform.tiktok[aria-pressed="true"]');
  const start = await waitFor('.start-tiktok');
  const record = await waitFor('.confirm-tiktok');
  if (!start.disabled || !record.disabled || !start.textContent.includes('Publish on TikTok') ||
      record.textContent !== 'Record live link' || find('dialog[open]')) {
    throw new Error('TikTok must separate upload and recording and require fresh permission.');
  }
  await click('.consent input');
  await click('.confirm-tiktok:enabled');
  const input = await waitFor('dialog[open] input[type=url]');
  if (!start.disabled || !find('dialog[open] button[type=submit]').disabled || !input.placeholder.includes('/photo/')) {
    throw new Error('A disconnected test must allow manual links only and wait for a live post URL.');
  }
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://www.tiktok.com/@example/photo/123456');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await click('dialog[open] button[type=submit]:enabled');
  await waitFor('h1[title="Third appointment"]');
  const after = await window.salon.snapshot();
  if (after.store.completed?.length !== 2 || after.appointments.length !== 3 ||
      find('.consent input').checked || !find('[aria-label="Previous media"]').disabled) throw new Error('Did not reset on completion');
  // Confirm the third appointment manually and finish it early.
  await click('.platform.tiktok');
  await click('.decision.include:enabled');
  await waitFor('.undo:enabled');
  await click('.consent input');
  await click('.confirm-tiktok:enabled');
  const lastInput = await waitFor('dialog[open] input[type=url]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(lastInput, 'https://www.tiktok.com/@example/video/789');
  lastInput.dispatchEvent(new Event('input', { bubbles: true }));
  await click('dialog[open] button[type=submit]:enabled');
  await click('.folder-buttons .finish-folder:enabled');
  await click('dialog[open] button[type=submit]');
  await waitFor('h1[title="Skip sample"]');
  await click('.appointment:last-child');
  await waitFor('h1[title="Last appointment"]');
  if (find('.skip-folder')) throw new Error('Only the oldest appointment can be skipped');
  await click('.appointment:first-child');
  await waitFor('h1[title="Skip sample"]');
  await click('.decision.include:enabled');
  await waitFor('.undo:enabled');
  await click('.consent input');
  await click('.skip-folder:enabled');
  const details = await waitFor('dialog[open] #job-details');
  if (!details.textContent.includes('Skip sample') || find('dialog input')) throw new Error('Skip must identify the folder without requiring a post');
  await click('dialog[open] button[type=button]');
  if ((await window.salon.snapshot()).appointments.length !== 2) throw new Error('Cancel moved a folder');
  await click('.skip-folder:enabled');
  await click('dialog[open] button[type=submit]:enabled');
  await waitFor('h1[title="Last appointment"]');
  const skipped = await window.salon.snapshot();
  if (skipped.appointments.length !== 1 || skipped.store.completed.length !== 3 || !find('.banner.success')?.textContent.includes('Skipped') ||
      find('.consent input').checked || !find('.undo').disabled || !find('[aria-label="Previous media"]').disabled) throw new Error('Skip did not open a fresh review');
  await click('.skip-folder:enabled');
  await click('dialog[open] button[type=submit]:enabled');
  const done = await waitFor('.empty-state h1');
  if (done.textContent !== 'All caught up.' || (await window.salon.snapshot()).appointments.length) throw new Error('Queue should be empty');
})()
