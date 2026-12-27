import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scan } from '../src/library';
import { StateFile, draft } from '../src/state';
import type { Post } from '../src/types';

const id = 'First - 2026-01-01';
const other = 'Next - 2026-01-02';

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'salon-redo-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'Pending', id);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'deselected-a.jpg'), 'first');
  await fs.writeFile(path.join(folder, 'b.png'), 'second');
  await fs.writeFile(path.join(folder, 'deselected-c.mov'), 'third');
  const state = await StateFile.load(root);
  state.value.settings.instagram = 'salon';
  state.value.decisions[id] = { 'deselected-a.jpg': false, 'b.png': true };
  state.value.decisions[other] = { 'next.jpg': true };
  state.value.appointments[other] = { instagram: { ...draft(), status: 'ready' } };
  state.value.appointments[id] = {
    instagram: {
      status: 'attention', stage: 'review', caption: 'Previous caption', services: ['hair'],
      account: 'salon', consent: true, approvedFiles: ['b.png'], fingerprints: { 'b.png': '1:2' },
      jobId: 'previous', tabId: 10, message: 'Check the caption'
    },
    facebook: { ...draft(), caption: 'Separate draft' }
  };
  state.log(id, 'Previous activity');
  await state.save();
  const appointment = (await scan(root, state.value.decisions)).appointments[0];
  return { root, folder, state, appointment };
}

test('redo restores every excluded file and resets only this Instagram job, even after relaunch', async t => {
  const { root, folder, state, appointment } = await fixture(t);
  const before = structuredClone(state.value);
  await state.redo(root, appointment);
  const saved = (await StateFile.load(root)).value;
  assert.deepEqual(saved.appointments[id].instagram, draft());
  assert.equal(saved.decisions[id], undefined);
  assert.deepEqual(saved.appointments[id].facebook, before.appointments[id].facebook);
  assert.deepEqual(saved.appointments[other], before.appointments[other]);
  assert.deepEqual(saved.decisions[other], before.decisions[other]);
  assert.deepEqual(saved.settings, before.settings);
  assert.match(saved.history[0].message, /Restarted/);
  assert.deepEqual(saved.history.slice(1), before.history);
  const { media } = (await scan(root, saved.decisions)).appointments[0];
  assert.deepEqual(media.map(file => [file.name, file.selected]), [['a.jpg', null], ['b.png', null], ['c.mov', null]]);
  assert.deepEqual(await Promise.all(media.map(file => fs.readFile(path.join(folder, file.name), 'utf8'))), ['first', 'second', 'third']);
});

test('redo works before approval when only media decisions exist', async t => {
  const { root, state, appointment } = await fixture(t);
  delete state.value.appointments[id];
  await state.redo(root, appointment);
  assert.deepEqual(state.value.appointments[id].instagram, draft());
  assert.equal(state.value.decisions[id], undefined);
});

test('redo rejects active and potentially shared jobs before touching media or state', async t => {
  const { root, folder, state, appointment } = await fixture(t);
  const blocked: [Post['status'], string][] = [
    ['uploading', 'files'], ['uploading', 'publish-intent'], ['attention', 'publish-intent'],
    ['uncertain', 'review'], ['published', 'review']
  ];
  const names = await fs.readdir(folder);
  for (const [status, stage] of blocked) {
    Object.assign(state.value.appointments[id].instagram, { status, stage });
    const before = structuredClone(state.value);
    await assert.rejects(state.redo(root, appointment), /pause|Share|already live/);
    assert.deepEqual(state.value, before);
    assert.deepEqual(await fs.readdir(folder), names);
  }
});

test('redo rolls back earlier renames on a collision or a failed save', async t => {
  for (const failure of ['collision', 'save']) {
    const { root, folder, state, appointment } = await fixture(t);
    if (failure === 'collision') await fs.writeFile(path.join(folder, 'c.mov'), 'keep');
    else state.save = async () => { throw new Error('disk full'); };
    const before = structuredClone(state.value);
    const names = await fs.readdir(folder);
    await assert.rejects(state.redo(root, appointment), failure === 'collision' ? /original name/ : /disk full/);
    assert.deepEqual(state.value, before);
    assert.deepEqual((await StateFile.load(root)).value, before);
    assert.deepEqual(await fs.readdir(folder), names);
    assert.equal(await fs.readFile(path.join(folder, 'deselected-a.jpg'), 'utf8'), 'first');
    if (failure === 'collision') assert.equal(await fs.readFile(path.join(folder, 'c.mov'), 'utf8'), 'keep');
  }
});

test('reopen keeps the existing content, requires fresh approval and drops the old upload identity', async t => {
  for (const status of ['attention', 'uncertain', 'published'] as const) {
    const { root, folder, state, appointment } = await fixture(t);
    const post = state.value.appointments[id].instagram;
    post.status = status;
    if (status !== 'attention') post.stage = 'publish-intent';
    if (status === 'published') {
      post.url = 'https://www.instagram.com/p/previous/';
      post.publishedAt = new Date().toISOString();
    }
    const names = await fs.readdir(folder);
    const decisions = structuredClone(state.value.decisions);
    await state.redo(root, appointment, { status, jobId: post.jobId, confirmedNotLive: true });
    const saved = (await StateFile.load(root)).value;
    assert.deepEqual(saved.appointments[id].instagram, { ...draft(), caption: post.caption, services: post.services });
    assert.deepEqual(saved.decisions, decisions);
    assert.deepEqual(await fs.readdir(folder), names);
    assert.match(saved.history[0].message, /confirmed the post was not live/);
    if (post.url) assert.ok(saved.history[0].message.includes(post.url));
    await assert.rejects(state.redo(root, appointment, { status, jobId: post.jobId, confirmedNotLive: true }), /upload changed/);
  }
});

test('reopen rejects stale, running or unconfirmed requests', async t => {
  const { root, state, appointment } = await fixture(t);
  const post = state.value.appointments[id].instagram;
  post.status = 'published';
  const before = structuredClone(state.value);
  await assert.rejects(state.redo(root, appointment, { status: 'published', jobId: post.jobId, confirmedNotLive: false }), /no longer live/);
  await assert.rejects(state.redo(root, appointment, { status: 'published', jobId: 'stale', confirmedNotLive: true }), /upload changed/);
  await assert.rejects(state.redo(root, appointment, { status: 'attention', jobId: post.jobId, confirmedNotLive: true }), /upload changed/);
  assert.deepEqual(state.value, before);
  post.status = 'uploading';
  await assert.rejects(state.redo(root, appointment, { status: 'uploading', jobId: post.jobId, confirmedNotLive: true }), /upload changed/);
  assert.equal(post.status, 'uploading');
});
