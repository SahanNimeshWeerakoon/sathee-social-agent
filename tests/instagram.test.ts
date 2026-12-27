import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const modulePromise = fs.readFile(path.join(process.cwd(),'chrome-extension','instagram.js'),'utf8').then(source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`));
const job = () => ({ id:'job', appointmentId:'Test - 2026-12-20', tabId:1, files:['C:\\Pending\\a.jpg'], account:'salon', caption:'Approved caption', stage:'caption' });
function chromeMock(account = 'salon', options: { state?: (actions: string[]) => any; sidebarPoint?: { x: number; y: number }; resetOnBlur?: string; os?: 'win' | 'mac' } = {}) {
  const actions: string[] = [];
  let value = 'Approved caption';
  (globalThis as any).chrome = {
    runtime: { getPlatformInfo:async () => ({os:options.os ?? 'win'}) },
    tabs: { get: async () => ({ url:'https://www.instagram.com/',windowId:1 }), update: async () => {} },
    windows: { update: async () => {} },
    scripting: { executeScript: async (request: any) => {
      const action = request.args[0]; actions.push(action);
      if (action === 'state' && options.state) return [{ result: options.state(actions) }];
      if (action === 'sidebar-target') return [{ result: options.sidebarPoint ?? null }];
      if (action === 'share-target') return [{result:{x:700,y:100}}];
      return [{ result: action === 'account' ? account : action === 'state' ? { caption:true,share:true,success:actions.includes('share') } : action === 'caption-value' ? value : true }];
    } },
    debugger: { attach:async () => { actions.push('attach'); }, detach:async () => { actions.push('detach'); }, sendCommand:async (_target: any, method: string, params: any) => { actions.push(method); if (method === 'Input.insertText') value = params.text; if (method === 'Input.dispatchKeyEvent' && params.code === 'KeyA' && params.type === 'keyDown') actions.push(`select-all:${params.modifiers}:${(params.commands ?? []).join(',')}`); if (method === 'Input.dispatchKeyEvent' && params.key === 'Tab' && params.type === 'keyUp') { actions.push('blur'); if (options.resetOnBlur !== undefined) value = options.resetOnBlur; } if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') actions.push('share'); } }
  };
  return actions;
}
test('wrong Instagram account stops before attaching or submitting', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock('wrong-salon');
  await assert.rejects(runInstagram(job(), async () => {}, async () => {}), /Could not verify/);
  assert.equal(actions.includes('attach'),false); assert.equal(actions.includes('share'),false);
});
test('Share is never clicked unless the app persists and acknowledges publication intent', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock();
  await assert.rejects(runInstagram({...job(),stage:'review'}, async () => { actions.push('persist-intent'); throw new Error('disk unavailable'); }, async () => { actions.push('share-guard'); }), /disk unavailable/);
  assert.equal(actions.includes('share'),false); assert.equal(actions.includes('share-guard'),false); assert.equal(actions.at(-1),'detach');
});
test('successful upload records intent and duplicate guard before Share, then verifies success', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock();
  const events: string[] = [];
  await runInstagram({...job(),stage:'review'}, async (item: any,status: string,stage: string) => { actions.push(status === 'published' ? 'confirmed' : 'persist-intent'); item.stage = stage; events.push(status); }, async () => { actions.push('share-guard'); });
  assert.ok(actions.indexOf('persist-intent') < actions.indexOf('share-guard'));
  assert.ok(actions.indexOf('share-guard') < actions.indexOf('share'));
  assert.ok(actions.indexOf('share') < actions.indexOf('confirmed'));
  assert.deepEqual(events,['working','published']); assert.equal(actions.at(-1),'detach');
});
test('resuming an uncertain publication never clicks Share again', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock();
  await assert.rejects(runInstagram({ ...job(),stage:'publish-intent' },async () => {},async () => {}), /already have been clicked/);
  assert.equal(actions.includes('attach'),false); assert.equal(actions.includes('share'),false);
});
test('a manually opened empty composer resumes directly at approved file selection', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock('salon', { state: () => ({ dialog:true,composer:true,uploadInput:true,fileCount:0,preview:false,next:false,caption:false }) });
  const stages: string[] = [];
  await assert.rejects(runInstagram({ ...job(),stage:'start' },async (_job: any,_status: string,stage: string) => { stages.push(stage); throw new Error('stop at file selection'); },async () => {}),/stop at file selection/);
  assert.deepEqual(stages,['files']);
  assert.equal(actions.includes('open'),false); assert.equal(actions.includes('share'),false); assert.equal(actions.at(-1),'detach');
});
test('opening a collapsed sidebar moves the real pointer before searching for Post', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock('salon', { sidebarPoint:{x:28,y:120},state: actions => actions.includes('open') ? {dialog:true,composer:true,uploadInput:true} : {dialog:false} });
  await assert.rejects(runInstagram({ ...job(),stage:'start' },async (item: any,_status: string,stage: string) => { item.stage = stage; if (stage === 'files') throw new Error('stop at file selection'); },async () => {}),/stop at file selection/);
  assert.ok(actions.indexOf('Input.dispatchMouseEvent') < actions.indexOf('open'));
  assert.equal(actions.includes('share'),false); assert.equal(actions.at(-1),'detach');
});
test('resuming never takes over another draft containing media or an unrelated dialog', async () => {
  const { runInstagram } = await modulePromise;
  for (const state of [{dialog:true,composer:true,uploadInput:true,fileCount:1}, {dialog:true,composer:true,uploadInput:true,preview:true}, {dialog:true,composer:false,uploadInput:true}]) {
    const actions = chromeMock('salon',{state:() => state});
    await assert.rejects(runInstagram({ ...job(),stage:'start' },async () => {},async () => {}),/different dialog or a draft/);
    assert.equal(actions.includes('open'),false); assert.equal(actions.includes('share'),false);
  }
});
test('caption entry blurs the editor and pauses for human inspection before Share', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock(); const stages: string[] = [];
  await runInstagram(job(),async(item: any,status: string,stage: string) => { item.stage = stage; stages.push(`${status}:${stage}`); },async () => { actions.push('share-guard'); });
  assert.ok(actions.indexOf('blur') < actions.indexOf('caption-value'));
  assert.deepEqual(stages,['working:review','attention:review']);
  assert.equal(actions.includes('share'),false); assert.equal(actions.includes('share-guard'),false);
});
test('caption disappearing after blur blocks publication instead of trusting the earlier DOM text', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock('salon',{resetOnBlur:''});
  await assert.rejects(runInstagram(job(),async () => {},async () => {}),/caption did not match/);
  assert.equal(actions.includes('share'),false); assert.equal(actions.at(-1),'detach');
});
test('a changed caption at final review never reaches Share', async () => {
  const { runInstagram } = await modulePromise;
  const actions = chromeMock();
  await assert.rejects(runInstagram({...job(),caption:'Changed approved caption',stage:'review'},async () => {},async () => {}),/differs from the approved text/);
  assert.equal(actions.includes('share'),false); assert.equal(actions.includes('share-target'),false);
});
test('caption replacement uses Command+A on Mac and Control+A on Windows', async () => {
  const { runInstagram } = await modulePromise;
  for (const os of ['win','mac'] as const) {
    const actions = chromeMock('salon',{os});
    await runInstagram(job(),async(item: any,_status: string,stage: string) => { item.stage = stage; },async () => {});
    assert.ok(actions.includes(os === 'mac' ? 'select-all:4:selectAll' : 'select-all:2:'));
    assert.equal(actions.includes('share'),false);
  }
});
