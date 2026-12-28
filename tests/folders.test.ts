import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Folders } from '../src/folders';
import { captionTemplate, publishedPlatforms } from '../src/post';
import { draft, StateFile, validPostURL } from '../src/state';
import { Uploads } from '../src/uploads';

const id = 'Salon B - 2025-01-01';
const tied = 'Salon A - 2025-01-01';
const later = 'Another - 2025-02-02';
const empty = 'Empty - 2024-12-01';
const caption = 'A salon post';
const live = () => ({ ...draft(), status: 'published' as const, caption, consent: true, approvedFiles: ['one.jpg'] });
const tiktok = 'https://www.tiktok.com/@example.salon/photo/1234567890';

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-folders-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = await StateFile.load(root);
  const source = path.join(root, 'Pending', id);
  const target = path.join(root, 'Done', id);
  for (const name of [empty, later, tied, id]) {
    const folder = path.join(root, 'Pending', name);
    await fs.mkdir(folder, { recursive: true });
    if (name !== empty) await fs.writeFile(path.join(folder, name === later ? 'clip.mp4' : 'one.jpg'), 'media');
  }
  await fs.writeFile(path.join(root, 'Pending', empty, 'notes.txt'), 'not media');
  await fs.writeFile(path.join(source, 'deselected-unused.png'), 'excluded');
  await fs.writeFile(path.join(source, 'notes.txt'), 'keep');
  state.value.decisions[id] = { 'one.jpg': true };
  state.value.appointments[id] = { instagram: draft(), facebook: live() };
  const uploads = new Uploads(root, state, {
    status: () => ({ connected: false, tabs: [], pairingCode: '' }),
    send: () => assert.fail('Finishing a folder must never dispatch an upload')
  });
  return { root, source, target, state, uploads, folders: uploads.folders };
}

test('Facebook first keeps the same folder and offers its caption without reusing permission', async t => {
  const { state, folders } = await fixture(t);
  const entry = state.value.appointments[id];
  assert.deepEqual(publishedPlatforms(entry), ['facebook']);
  assert.equal(captionTemplate(entry, 'instagram')?.caption, caption);
  assert.equal(captionTemplate(entry, 'tiktok')?.caption, caption);
  assert.equal(entry.instagram.consent, false);
  await folders.afterPublication(id);
  const queue = await folders.queue();
  assert.deepEqual(queue.appointments.map(item => item.id), [id, tied, later]);
  assert.match(queue.warnings.join(' '), /1 folder in Pending has no photos or videos/);
  entry.facebook = draft();
  assert.equal((await folders.queue()).appointments[0].id, tied);
});

test('manual completion preserves all files and publication history, skips remaining platforms and advances', async t => {
  const { root, source, target, folders } = await fixture(t);
  await folders.finish(id);
  await assert.rejects(fs.stat(source), { code: 'ENOENT' });
  assert.deepEqual((await fs.readdir(target)).sort(), ['deselected-unused.png', 'notes.txt', 'one.jpg']);
  assert.equal(await fs.readFile(path.join(target, 'deselected-unused.png'), 'utf8'), 'excluded');
  const state = await StateFile.load(root);
  assert.equal(state.value.appointments[id], undefined);
  assert.equal(state.value.decisions[id], undefined);
  assert.deepEqual(state.value.completed?.[0].decisions, { 'one.jpg': true });
  assert.deepEqual(publishedPlatforms(state.value.completed?.[0].posts), ['facebook']);
  assert.match(state.value.history[0].message, /Moved folder to Done/);
  assert.deepEqual((await folders.queue()).appointments.map(item => item.id), [tied, later]);
  await assert.rejects(folders.finish(id), /Confirm a published post/);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, 'one.jpg'), 'new media');
  const queue = new Folders(root, state);
  await queue.recover();
  assert.equal((await queue.queue()).appointments.find(item => item.id === id)?.media[0].selected, null);
});

test('skip moves untouched and approved folders intact without recording a publication', async t => {
  const { root, source, state, folders } = await fixture(t);
  state.value.appointments[id] = { instagram: { ...draft(), status: 'ready', consent: true, approvedFiles: ['one.jpg'] } };
  await folders.skip(tied);
  assert.equal((await folders.queue()).appointments[0].id, id);
  assert.equal(state.value.appointments[id].instagram.status, 'ready');
  assert.equal(await fs.readFile(path.join(root, 'Skipped', tied, 'one.jpg'), 'utf8'), 'media');

  await fs.mkdir(path.join(source, 'extras'));
  await fs.writeFile(path.join(source, 'extras', 'details.txt'), 'keep');
  await folders.skip(id);
  const target = path.join(root, 'Skipped', id);
  await assert.rejects(fs.stat(source), { code: 'ENOENT' });
  assert.deepEqual((await fs.readdir(target)).sort(), ['deselected-unused.png', 'extras', 'notes.txt', 'one.jpg']);
  assert.equal(await fs.readFile(path.join(target, 'extras', 'details.txt'), 'utf8'), 'keep');
  const saved = (await StateFile.load(root)).value;
  assert.equal(saved.appointments[id], undefined);
  assert.equal(saved.decisions[id], undefined);
  assert.equal(saved.completed, undefined);
  assert.equal(saved.movingToSkipped, undefined);
  assert.equal(saved.history[0].appointment, id);
  assert.match(saved.history[0].message, /Moved folder to Skipped/);
  assert.deepEqual((await folders.queue()).appointments.map(item => item.id), [later]);
  await folders.skip(later);
  assert.equal((await folders.queue()).appointments.length, 0);
  assert.ok((await fs.stat(path.join(root, 'Pending', empty))).isDirectory());
});

test('skip requires the current oldest unpublished folder and no unresolved uploads', async t => {
  const { root, state, folders } = await fixture(t);
  await assert.rejects(folders.skip(id), /published post/);
  await assert.rejects(folders.skip(tied), /oldest/);
  await assert.rejects(folders.skip(later), /oldest/);
  await assert.rejects(folders.skip('../' + id), /oldest|Invalid/);
  delete state.value.appointments[id];
  for (const status of ['uploading', 'attention', 'uncertain'] as const) {
    state.value.appointments[tied] = { instagram: draft(), tiktok: { ...draft(), status } };
    await assert.rejects(folders.skip(tied), /outstanding upload/);
  }
  delete state.value.appointments[tied];
  assert.equal((await folders.queue()).appointments[0].id, tied);
  await fs.writeFile(path.join(root, 'Pending', empty, 'new.jpg'), 'older');
  await assert.rejects(folders.skip(tied), /oldest/);
  assert.equal(state.value.history.length, 0);
  assert.equal((await folders.queue()).appointments.length, 4);
});

test('skip refuses linked destinations and name conflicts without clearing reviews', async t => {
  const { root, state, folders, source } = await fixture(t);
  state.value.appointments[id] = { instagram: draft() };
  const skipped = path.join(root, 'Skipped');
  await fs.symlink(path.join(root, 'Pending'), skipped, 'dir');
  await assert.rejects(folders.skip(tied), /regular folder/);
  await fs.unlink(skipped);
  await folders.skip(tied);
  const target = path.join(skipped, id);
  await fs.mkdir(target);
  await assert.rejects(folders.skip(id), /already exists in Skipped/);
  assert.deepEqual(await fs.readdir(target), []);
  assert.equal(await fs.readFile(path.join(source, 'one.jpg'), 'utf8'), 'media');
  assert.equal(state.value.decisions[id]['one.jpg'], true);
  assert.equal(state.value.appointments[id].instagram.status, 'draft');
  assert.equal((await folders.queue()).appointments[0].id, id);
});

test('restart only finalizes a skip if the rename succeeded, even without a draft', async t => {
  for (const moved of [false, true]) {
    const { root, source, state } = await fixture(t);
    delete state.value.appointments[id];
    state.value.movingToSkipped = id;
    await state.save();
    if (moved) {
      await fs.mkdir(path.join(root, 'Skipped'));
      await fs.rename(source, path.join(root, 'Skipped', id));
    }
    const loaded = await StateFile.load(root);
    const folders = new Folders(root, loaded);
    await folders.recover();
    await folders.recover();
    assert.equal(loaded.value.movingToSkipped, undefined);
    assert.equal(loaded.value.history.length, moved ? 1 : 0);
    assert.equal(loaded.value.decisions[id]?.['one.jpg'], moved ? undefined : true);
    assert.equal((await folders.queue()).appointments.some(item => item.id === id), !moved);
  }
});

test('all three confirmed by TikTok link, Instagram link or Facebook event move automatically', async t => {
  for (const last of ['tiktok','instagram','facebook']) {
    const { state, target, uploads, folders } = await fixture(t);
    const entry = state.value.appointments[id];
    entry.instagram = live();
    if (last !== 'tiktok') entry.tiktok = live();
    if (last === 'tiktok') {
      await assert.rejects(uploads.confirmTikTok(id, tiktok, caption, false, ['hair']), /permission/);
      await assert.rejects(uploads.confirmTikTok(id, 'https://example.com', caption, true, ['hair']), /full TikTok/);
      await uploads.confirmTikTok(id, tiktok, caption, true, ['hair']);
    } else if (last === 'instagram') {
      entry.instagram = { ...draft(), status: 'uncertain', stage: 'publish-intent' };
      await uploads.confirm(id, 'instagram', 'https://instagram.com/p/xyz/');
    } else {
      entry.facebook = { ...draft(), jobId: 'job', status: 'uploading', stage: 'publish-intent' };
      await uploads.progress({ platform: 'facebook', appointmentId: id, jobId: 'job', status: 'published' });
    }
    assert.ok((await fs.stat(target)).isDirectory());
    assert.deepEqual(publishedPlatforms(state.value.completed?.[0].posts), ['instagram','facebook','tiktok']);
    assert.equal((await folders.queue()).appointments[0].id, tied);
  }
});

test('manual finish rejects drafts, interrupted and uncertain jobs, path traversal and links', async t => {
  const { root, source, state, folders } = await fixture(t);
  await assert.rejects(folders.finish(tied), /Confirm a published post/);
  const posts = state.value.appointments[id];
  for (const status of ['attention', 'uncertain', 'uploading'] as const) {
    posts.instagram.status = status;
    await assert.rejects(folders.finish(id), /outstanding upload/);
  }
  posts.instagram.status = 'ready';
  await folders.afterPublication(id);
  await assert.rejects(folders.pendingPath('../' + id), /Invalid/);
  assert.ok((await fs.stat(source)).isDirectory());
  await fs.symlink(path.join(root, 'Pending'), path.join(root, 'Done'), 'dir');
  await assert.rejects(folders.finish(id), /regular folder/);
  assert.ok((await fs.stat(source)).isDirectory());
});

test('a Done name conflict preserves live records and original files and permits a move-only retry', async t => {
  const { root, source, target, state, folders } = await fixture(t);
  await fs.mkdir(target, { recursive: true });
  await assert.rejects(folders.finish(id), /already exists/);
  await fs.writeFile(path.join(target, 'one.jpg'), 'previous');
  Object.assign(state.value.appointments[id], { instagram: live(), tiktok: live() });
  await folders.afterPublication(id);
  assert.equal(await fs.readFile(path.join(target, 'one.jpg'), 'utf8'), 'previous');
  assert.equal(await fs.readFile(path.join(source, 'one.jpg'), 'utf8'), 'media');
  assert.match((await folders.queue()).warnings.join(' '), /already exists/);
  assert.equal(publishedPlatforms((await StateFile.load(root)).value.appointments[id]).length, 3);
  await fs.rename(target, target + ' old');
  await folders.finish(id);
  assert.equal(await fs.readFile(path.join(target, 'one.jpg'), 'utf8'), 'media');
  assert.equal(state.value.completed?.length, 1);
});

test('restart handles a crash before an automatic move and between rename and the final save', async t => {
  for (const afterRename of [false, true]) {
    const { root, source, target, state } = await fixture(t);
    if (afterRename) {
      state.value.movingToDone = id;
      await fs.mkdir(path.join(root, 'Done'));
      await fs.rename(source, target);
    } else Object.assign(state.value.appointments[id], { instagram: live(), tiktok: live() });
    await state.save();
    const loaded = await StateFile.load(root);
    const folders = new Folders(root, loaded);
    await folders.recover();
    await folders.recover();
    assert.ok((await fs.stat(target)).isDirectory());
    assert.equal(loaded.value.completed?.length, 1);
    assert.equal(loaded.value.movingToDone, undefined);
  }
});

test('only direct TikTok photo and video post links can confirm publication', () => {
  assert.ok(validPostURL(tiktok, 'tiktok'));
  assert.ok(validPostURL('https://www.tiktok.com/@salon/video/123?source=test', 'tiktok'));
  for (const url of ['https://www.tiktok.com/@salon', 'https://tiktok.com.example.com/@salon/video/123', 'https://user@tiktok.com/@salon/video/123', 'https://instagram.com/p/abc/', 'https://tiktok.com/@salon/video/wrong']) {
    assert.equal(validPostURL(url, 'tiktok'), false);
  }
});
