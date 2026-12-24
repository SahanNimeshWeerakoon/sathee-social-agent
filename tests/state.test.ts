import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StateFile, emptyStore, draft, recover, validPostURL, locked } from '../src/state';
test('restart recovery prevents automatic resubmission after Share might have been clicked', () => {
  const store = emptyStore();
  store.appointments.a = { instagram: { ...draft(), status: 'uploading', stage: 'publish-intent' } };
  store.appointments.b = { instagram: { ...draft(), status: 'uploading', stage: 'files' } };
  store.appointments.c = { instagram: { ...draft(), status: 'published' } };
  recover(store);
  assert.equal(store.appointments.a.instagram.status,'uncertain');
  assert.equal(store.appointments.b.instagram.status,'attention');
  assert.equal(store.appointments.c.instagram.status,'published');
  assert.equal(locked(store.appointments.a.instagram),true);
  assert.equal(locked({ ...draft(), status: 'ready' }),false);
});
test('state saves preserve selected media and progress across reloads', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'salon-state-')); t.after(() => fs.rm(root,{recursive:true,force:true}));
  const state = await StateFile.load(root);
  state.value.decisions.a = { 'look.jpg': true };
  await state.save();
  state.value.appointments.a = { instagram: { ...draft(), status:'ready', caption:'Approved text', approvedFiles:['look.jpg'] } };
  await Promise.all([state.save(), state.save()]);
  const reloaded = await StateFile.load(root);
  assert.equal(reloaded.value.decisions.a['look.jpg'],true);
  assert.equal(reloaded.value.appointments.a.instagram.caption,'Approved text');
  assert.equal(reloaded.value.appointments.a.instagram.status,'ready');
});
test('manual confirmation requires a real Instagram post URL', () => {
  assert.equal(validPostURL('https://www.instagram.com/p/AbC_12/'),true);
  assert.equal(validPostURL('https://instagram.com/reel/ABC123/'),true);
  for (const url of ['http://instagram.com/p/abc/','https://instagram.com.evil.test/p/abc/','https://instagram.com/accounts/','https://evil@instagram.com/p/abc/','javascript:alert(1)']) assert.equal(validPostURL(url),false);
});
