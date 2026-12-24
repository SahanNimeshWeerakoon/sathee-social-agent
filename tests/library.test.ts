import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseFolder, safeChild, scan, setSelection, validateUpload } from '../src/library';
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'salon-test-'));
  await fs.mkdir(path.join(root, 'Pending'));
  return root;
}
async function file(root: string, appointment: string, name: string, data = 'photo') {
  const folder = path.join(root, 'Pending', appointment);
  await fs.mkdir(folder, { recursive: true });
  const filename = path.join(folder, name);
  await fs.writeFile(filename, data);
  await fs.utimes(filename, new Date('2020-01-01'), new Date('2020-01-01'));
}
test('dates are parsed strictly, including leap years, and client names may contain hyphens', () => {
  assert.deepEqual(parseFolder('Client 001 - 2024-11-28'), { date: '2024-11-28', client: 'Client 001' });
  assert.deepEqual(parseFolder('Anna-Marie - 2024-02-29'), { date: '2024-02-29', client: 'Anna-Marie' });
  assert.deepEqual(parseFolder('Anna - bridal makeup - 2024-02-29'), { date: '2024-02-29', client: 'Anna - bridal makeup' });
  for (const name of ['Anna - 2025-02-29','Anna - 2026-13-02','Anna - 23-12-2026',' - 2026-12-23', '    - 2026-12-23', '2026-12-23-Anna','Anna - 2026-12-23 extra']) assert.equal(parseFolder(name), null);
});
test('oldest folder is selected by named appointment date, not creation or file time', async t => {
  const root = await fixture(); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await file(root, 'Anna - 2026-12-22', 'a.jpg');
  await file(root, 'Zara - 2026-01-01', 'b.png');
  await file(root, 'wrong-name', 'c.jpg');
  const result = await scan(root);
  assert.deepEqual(result.appointments.map(item => item.client), ['Zara','Anna']);
  assert.equal(result.appointments[0].media[0].selected, null);
  assert.equal(result.warnings.length, 1);
});
test('appointments on the same date use client folder names to break the tie', async t => {
  const root = await fixture(); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await file(root, 'Client 002 - 2024-11-28', 'a.jpg');
  await file(root, 'Client 001 - 2024-11-28', 'b.jpg');
  await file(root, 'Client 000 - 2024-12-01', 'c.jpg');
  const result = await scan(root);
  assert.deepEqual(result.appointments.map(item => item.id), ['Client 001 - 2024-11-28','Client 002 - 2024-11-28','Client 000 - 2024-12-01']);
});
test('loose files produce one helpful warning and are never treated as appointments', async t => {
  const root = await fixture(); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root,'Pending','loose-01.jpg'),'photo');
  await fs.writeFile(path.join(root,'Pending','loose-02.jpg'),'photo');
  const result = await scan(root);
  assert.equal(result.appointments.length,0);
  assert.equal(result.warnings.length,1);
  assert.match(result.warnings[0],/2 items are directly inside Pending/);
});
test('exclusion renames without destroying the file and undo restores the original name', async t => {
  const root = await fixture(); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const appointment = 'Client - 2026-12-20'; await file(root, appointment, 'look.jpg');
  assert.equal(await setSelection(root, appointment, 'look.jpg', false), 'deselected-look.jpg');
  assert.equal((await scan(root)).appointments[0].media[0].selected, false);
  await setSelection(root, appointment, 'deselected-look.jpg', null);
  const item = (await scan(root)).appointments[0].media[0];
  assert.equal(item.name, 'look.jpg'); assert.equal(item.selected, null);
  assert.equal(await fs.readFile(path.join(root, 'Pending', appointment, 'look.jpg'), 'utf8'), 'photo');
});
test('rename collisions never overwrite originals and traversal is rejected', async t => {
  const root = await fixture(); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = 'Client - 2026-12-20';
  await file(root, id, 'look.jpg', 'keep'); await file(root, id, 'deselected-look.jpg', 'reject');
  await assert.rejects(setSelection(root, id, 'look.jpg', false));
  assert.equal(await fs.readFile(path.join(root,'Pending',id,'look.jpg'),'utf8'), 'keep');
  for (const name of ['..','../outside','a/b','a\\b','C:\\outside','.']) assert.throws(() => safeChild(root, name));
});
test('publishing accepts reviewed photos but rejects mixed media, incomplete copies and unsupported formats', async t => {
  const root = await fixture(); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = 'Client - 2026-12-20';
  for (const name of ['a.jpg','b.png','clip.mp4','raw.heic']) await file(root,id,name);
  const decisions = { [id]: { 'a.jpg': true, 'b.png': true, 'clip.mp4': true, 'raw.heic': true } };
  const appointment = (await scan(root, decisions)).appointments[0];
  await validateUpload(root, appointment, ['a.jpg','b.png']);
  await validateUpload(root, appointment, ['clip.mp4']);
  await assert.rejects(validateUpload(root, appointment, ['a.jpg','clip.mp4']), /Mixed-media/);
  await assert.rejects(validateUpload(root, appointment, ['raw.heic']), /unsupported/);
  await assert.rejects(validateUpload(root, appointment, []), /at least one/);
  await fs.utimes(path.join(root,'Pending',id,'a.jpg'),new Date(),new Date());
  await assert.rejects(validateUpload(root, appointment, ['a.jpg']), /still arriving/);
});
