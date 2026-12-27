import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { StateFile, draft, validPostURL } from '../src/state';
import { destination, matchesTab, pageIdentifier } from '../src/post';
import { Uploads } from '../src/uploads';
import type { Job } from '../src/types';

const first = 'First - 2026-01-01';
const second = 'Second - 2026-01-02';
const caption = 'Makeup in Example Town, call +94 71 000 0000.';
const page = 'https://www.facebook.com/Example.Salon/';
const link = page + 'posts/pfbidTest123';

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'salon-facebook-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = await StateFile.load(root);
  for (const id of [first, second]) {
    const folder = path.join(root, 'Pending', id);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'look.jpg'), 'sample');
    await fs.utimes(path.join(folder, 'look.jpg'), 1000, 1000);
    state.value.decisions[id] = { 'look.jpg': true };
  }
  Object.assign(state.value.settings, {
    facebook: pageIdentifier(page), facebookName: 'Example Salon',
    instagram: 'salon', location: 'Example Town', phone: '+94710000000'
  });
  const sent: Job[] = [];
  const tabs = [
    { id: 1, title: 'Instagram', url: 'https://instagram.com/salon/' },
    { id: 2, title: 'Facebook', url: page },
    { id: 3, title: 'Facebook', url: 'https://www.facebook.com/OtherPage' }
  ];
  const uploads = new Uploads(root, state, {
    status: () => ({ connected: true, tabs, pairingCode: '' }),
    send: job => sent.push(job)
  });
  const event = (status: string, stage: string, platform = 'facebook') => uploads.progress({
    platform, appointmentId: first, jobId: sent.at(-1)?.id, stage, status, message: 'Test'
  });
  return { root, state, uploads, sent, tabs, event };
}

test('Facebook target accepts Page username, ID and Page URLs and excludes other tabs', () => {
  for (const input of [page, 'www.facebook.com/Example.Salon/', '@Example.Salon', 'example.salon', page + '?ref=profile']) assert.equal(pageIdentifier(input), 'example.salon');
  for (const input of ['12345', 'https://facebook.com/profile.php?id=12345', 'https://www.facebook.com/people/Example-Salon/12345/']) assert.equal(pageIdentifier(input), '12345');
  for (const input of ['https://facebook.com/', 'https://facebook.com.evil.test/Salon', 'https://facebook.com/groups/name', 'http://facebook.com/salon', 'https://facebook.com/profile.php', 'https://instagram.com/salon', 'https://facebook.com/messages/']) {
    assert.throws(() => pageIdentifier(input), /Facebook Page/);
  }
  assert.throws(() => destination('tiktok'), /Unsupported/);
  assert.equal(matchesTab('instagram', page, 'salon'), false);
  assert.equal(matchesTab('facebook', page, 'other'), false);
  assert.equal(matchesTab('facebook', page, 'example.salon'), true);
});

test('manual confirmation rejects unrelated, off-site and wrong-Page links', () => {
  for (const url of [link, 'https://www.facebook.com/Example.Salon/videos/123', 'https://facebook.com/share/p/Abcdef123/?ref=abc', 'https://www.facebook.com/reel/123/', 'https://m.facebook.com/photo.php?fbid=123', 'https://www.facebook.com/permalink.php?story_fbid=pfbidABC123&id=123']) {
    assert.equal(validPostURL(url, 'facebook', 'example.salon'), true, url);
    assert.equal(validPostURL(url, 'instagram'), false);
  }
  for (const url of [page, 'https://facebook.com/other/posts/123', 'https://facebook.com/permalink.php?id=123', 'https://facebook.com.evil.test/a/posts/123', 'https://foo@facebook.com/reel/123', 'http://facebook.com/reel/123', 'https://instagram.com/p/abc/']) {
    assert.equal(validPostURL(url, 'facebook', 'example.salon'), false, url);
  }
});

test('a published Instagram appointment can be approved, posted, and reopened independently on Facebook', async t => {
  const { root, state, uploads, sent, event } = await fixture(t);
  const published = { ...draft(), status: 'published' as const, jobId: 'original', caption: 'Live Instagram', url: 'https://instagram.com/p/abc/' };
  state.value.appointments[first] = { instagram: structuredClone(published) };
  await uploads.approve(second, 'facebook', caption, true);
  await assert.rejects(uploads.start(second, 'facebook', 2), /oldest Facebook/);
  await assert.rejects(uploads.approve(first, 'facebook', caption, false), /permission/);
  await uploads.approve(first, 'facebook', caption, true, ['hair']);
  await assert.rejects(uploads.start(first, 'facebook', 1), /correct Facebook/);
  await assert.rejects(uploads.start(first, 'facebook', 3), /correct Facebook/);
  assert.equal(sent.length, 0);
  await uploads.start(first, 'facebook', 2);
  assert.equal(sent[0].platform, 'facebook');
  assert.equal(sent[0].pageName, 'Example Salon');
  assert.equal(sent[0].caption, caption);
  assert.deepEqual(sent[0].files, [path.join(root, 'Pending', first, 'look.jpg')]);
  await assert.rejects(event('working', 'caption', 'instagram'), /no longer active/);
  await assert.rejects(event('published', 'publish-intent'), /No publication/);
  await event('working', 'review-next');
  await event('attention', 'review-next');
  await assert.rejects(uploads.resume(first, 'facebook', 'review'), /changed/);
  await uploads.resume(first, 'facebook', 'review-next');
  await event('working', 'settings');
  await assert.rejects(event('working', 'publish-intent'), /Review/);
  await event('attention', 'settings');
  await uploads.resume(first, 'facebook', 'settings');
  await event('working', 'publish-intent');
  await assert.rejects(event('working', 'publish-intent'), /Check publication/);
  await event('published', 'publish-intent');
  const saved = (await StateFile.load(root)).value.appointments[first];
  assert.deepEqual(saved.instagram, published);
  assert.equal(saved.facebook?.status, 'published');
  assert.ok(saved.facebook?.publishedAt);
  await assert.rejects(uploads.start(first, 'facebook', 2), /Approve/);
  await state.redo(root, await uploads.appointment(first), { jobId: sent[0].id, status: 'published', confirmedNotLive: true }, 'facebook');
  assert.equal(state.value.appointments[first].facebook?.caption, caption);
  assert.equal(state.value.appointments[first].facebook?.consent, false);
  assert.deepEqual(state.value.appointments[first].instagram, published);
  await uploads.select(first, 'facebook', 'look.jpg', false);
  await state.redo(root, await uploads.appointment(first), undefined, 'facebook');
  assert.deepEqual(state.value.appointments[first].instagram, published);
  assert.equal(state.value.decisions[first]['deselected-look.jpg'], false);
});

test('Facebook-only setup, interrupted review and submission recovery do not repeat a click', async t => {
  const { root, uploads, state, sent, event } = await fixture(t);
  state.value.settings.instagram = '';
  state.value.settings.facebookName = '';
  await assert.rejects(uploads.approve(first, 'facebook', caption, true), /display name/);
  state.value.settings.facebookName = 'Example Salon';
  await uploads.approve(first, 'facebook', caption, true);
  state.value.settings.facebookName = 'A different name';
  await assert.rejects(uploads.start(first, 'facebook', 2), /account changed/);
  state.value.settings.facebookName = 'Example Salon';
  await uploads.start(first, 'facebook', 2);
  await event('working', 'review');
  await uploads.disconnected();
  assert.equal(state.value.appointments[first].facebook?.status, 'attention');
  await uploads.resume(first, 'facebook', 'review');
  await event('working', 'publish-intent');
  const restored = (await StateFile.load(root)).value.appointments[first];
  assert.equal(restored.facebook?.status, 'uncertain');
  assert.equal(restored.instagram.status, 'draft');
  await event('attention', 'publish-intent');
  await assert.rejects(uploads.resume(first, 'facebook', 'publish-intent'), /changed/);
  await assert.rejects(uploads.confirm(first, 'facebook', 'https://instagram.com/p/xyz'), /Facebook/);
  await uploads.confirm(first, 'facebook', link);
  assert.equal(state.value.appointments[first].facebook?.url, link);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].id, sent[1].id);
});

test('shared media edits invalidate approvals and an active upload protects both platforms', async t => {
  const { uploads, state, event, tabs, sent } = await fixture(t);
  await uploads.approve(first, 'instagram', caption, true);
  await uploads.approve(first, 'facebook', caption, true);
  await uploads.select(first, 'facebook', 'look.jpg', false);
  const entry = state.value.appointments[first];
  assert.equal(entry.instagram.status, 'draft');
  assert.equal(entry.facebook?.status, 'draft');
  await uploads.select(first, 'instagram', 'deselected-look.jpg', true);
  await uploads.approve(first, 'instagram', caption, true);
  await uploads.approve(first, 'facebook', caption, true);
  await uploads.start(first, 'facebook', 2);
  await event('working', 'review');
  await event('attention', 'review');
  await assert.rejects(uploads.start(first, 'instagram', 1), /Resolve the Facebook upload/);
  await assert.rejects(uploads.select(first, 'instagram', 'look.jpg', false), /current upload/);
  tabs[1].url = 'https://www.instagram.com/';
  await assert.rejects(uploads.resume(first, 'facebook', 'review'), /correct Facebook/);
  assert.equal(sent.length, 1);
  await uploads.confirm(first, 'facebook', link);
  await uploads.start(first, 'instagram', 1);
  assert.equal(sent.at(-1)?.platform, 'instagram');
});
