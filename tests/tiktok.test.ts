import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tabPlatform, tiktokHome, tiktokProfile } from '../chrome-extension/platforms';
import { draft, StateFile } from '../src/state';
import { activeUpload, reviewedTikTokEditor } from '../src/post';
import { Uploads } from '../src/uploads';
import type { Job, TikTokUpload } from '../src/types';

test('only desktop TikTok profile tabs identify a possible upload account', () => {
  assert.equal(tiktokProfile('https://www.tiktok.com/@Example.Salon/?lang=en'), 'example.salon');
  for (const url of ['https://www.tiktok.com/', 'https://www.tiktok.com.evil/@account', 'https://www.tiktok.com/@salon/photo/123', 'https://www.tiktok.com/tiktokstudio/upload', 'http://www.tiktok.com/@salon']) {
    assert.equal(tiktokProfile(url), undefined);
  }
});

test('TikTok Home allows discovery only and cannot be selected as a destination', () => {
  for (const path of ['/', '/?lang=en', '/foryou', '/foryou/?lang=en#top']) {
    const url = 'https://www.tiktok.com' + path;
    assert.equal(tiktokHome(url), true);
    assert.equal(tiktokProfile(url), undefined);
    assert.equal(tabPlatform(url), undefined);
  }
  for (const url of ['https://www.tiktok.com/@example', 'https://www.tiktok.com/@example/photo/22',
    'https://www.tiktok.com/tiktokstudio/upload', 'https://www.tiktok.com/following', 'https://www.tiktok.com.evil/',
    'https://www.tiktok.com/login', 'http://www.tiktok.com/', 'https://www.tiktok.com/foryou/other']) {
    assert.equal(tiktokHome(url), false);
  }
});

test('TikTok recovers the selected sound from an older review for the same profile only', () => {
  const post = { ...draft(), stage: 'review', account: 'example', message: 'Sound selected · Sample 2. Check @example, preview the sound and review the post in TikTok Studio.' };
  assert.equal(reviewedTikTokEditor(post)?.sound, 'Sample 2');
  assert.equal(reviewedTikTokEditor({ ...post, account: 'wrong' }), undefined);
});

test('TikTok authorizes one Post after sound verification and requires a matching live link to finish', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-tiktok-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = await StateFile.load(root);
  const id = 'Example - 2026-01-01';
  const folder = path.join(root, 'Pending', id);
  await fs.mkdir(folder, { recursive: true });
  Object.assign(state.value.settings, { location: 'Example Town', phone: '1234567890' });
  const posted = { ...draft(), status: 'published' as const };
  state.value.appointments[id] = { instagram: posted, facebook: posted };
  const names = ['1.jpeg', '2.png', '3.jpg'];
  for (const name of [...names, 'deselected-4.jpg']) {
    await fs.writeFile(path.join(folder, name), name);
    await fs.utimes(path.join(folder, name), 1000, 1000);
  }
  state.value.decisions[id] = Object.fromEntries(names.map(name => [name, true]));
  const sent: Job[] = [];
  const bridge = {
    status: () => ({ connected: true, pairingCode: '', tabs: [{ id: 9, title: 'Example', url: 'https://www.tiktok.com/@example' }] }),
    send: (job: Job) => sent.push(job)
  };
  const uploads = new Uploads(root, state, bridge);
  const upload: TikTokUpload = { tabId: 9, account: 'example', consent: true, caption: 'Example Town 1234567890',
    services: ['hair'], media: (await uploads.appointment(id)).media.filter(file => file.selected) };
  await assert.rejects(uploads.startTikTok(id, { ...upload, consent: false }), /permission/);
  await assert.rejects(uploads.startTikTok(id, { ...upload, account: 'wrong' }), /correct TikTok/);
  await assert.rejects(uploads.startTikTok(id, { ...upload, media: upload.media.slice(1) }), /folder changed/);
  assert.equal(sent.length, 0);
  await uploads.startTikTok(id, upload);
  assert.deepEqual(sent[0].files, names.map(name => path.join(folder, name)));
  assert.equal(sent[0].platform, 'tiktok');
  assert.equal(sent[0].publishTikTok, true);
  assert.equal(sent[0].caption, upload.caption);
  await assert.rejects(uploads.startTikTok(id, upload), /active upload/);
  await assert.rejects(uploads.select(id, 'instagram', names[0], false), /current upload/);
  assert.equal((await StateFile.load(root)).value.appointments[id].tiktok?.status, 'attention');
  const progress = (status: string, stage: string, tiktokEditor?: { sound: string; tabId: number }) => uploads.progress({ platform: 'tiktok', appointmentId: id, jobId: sent[0].id, status, stage, tiktokEditor });
  const confirm = (account: string) => uploads.confirmTikTok(id, 'https://www.tiktok.com/@' + account + '/photo/123', upload.caption, true, upload.services);
  await assert.rejects(progress('working', 'publish-intent'), /draft and sound/);
  await assert.rejects(progress('published', 'review'), /live link/);
  await assert.rejects(confirm('example'), /active upload/);
  await progress('working', 'sound');
  assert.equal(state.value.appointments[id].tiktok?.stage, 'sound');
  await assert.rejects(confirm('example'), /active upload/);
  await progress('attention', 'sound');
  await assert.rejects(uploads.resume(id, 'tiktok', 'start'), /changed/);
  await uploads.resume(id, 'tiktok', 'sound');
  assert.equal(sent[1].stage, 'sound');
  assert.equal(sent[1].id, sent[0].id);
  assert.equal(sent[1].tabId, sent[0].tabId);
  assert.equal(sent[1].publishTikTok, undefined);
  const editor = { sound: 'Sample', tabId: 10 };
  await assert.rejects(progress('working', 'review', { ...editor, sound: '' }), /identify/);
  await progress('working', 'review', editor);
  await assert.rejects(progress('working', 'publish-intent'), /Review the post/);
  await progress('attention', 'review');
  await uploads.resume(id, 'tiktok', 'review');
  assert.equal(sent[2].publishTikTok, true);
  assert.deepEqual(sent[2].tiktokEditor, editor);
  assert.equal(sent[2].id, sent[0].id);
  await progress('working', 'publish-intent');
  await assert.rejects(progress('working', 'publish-intent'), /Check publication/);
  assert.equal((await StateFile.load(root)).value.appointments[id].tiktok?.status, 'uncertain');
  await progress('attention', 'publish-intent');
  assert.equal(state.value.appointments[id].tiktok?.status, 'uncertain');
  await assert.rejects(uploads.resume(id, 'tiktok', 'review'), /changed/);
  await assert.rejects(uploads.resume(id, 'tiktok', 'publish-intent'), /changed/);
  await assert.rejects(progress('published', 'publish-intent'), /live link/);
  assert.equal(activeUpload(state.value)?.platform, 'tiktok');
  await assert.rejects(confirm('wrong'), /@example/);
  await assert.rejects(uploads.confirmTikTok(id, 'https://www.tiktok.com/@example/video/123', upload.caption, true, upload.services), /photo link/);
  assert.equal(state.value.completed?.length ?? 0, 0);
  await confirm('example');
  const archived = state.value.completed![0].posts;
  assert.deepEqual(archived.tiktok?.approvedFiles, names);
  assert.equal(archived.tiktok?.url, 'https://www.tiktok.com/@example/photo/123');
  assert.equal(archived.facebook?.status, 'published');
  assert.equal(archived.instagram.status, 'published');
  assert.equal(sent.length, 3);
});
