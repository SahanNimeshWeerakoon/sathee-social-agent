const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const dataPath = path.join(root, '.local', 'facebook-dom-test');
fs.mkdirSync(dataPath, { recursive: true });
app.setPath('userData', dataPath);

app.whenReady().then(async () => {
  const { facebookAction, runFacebook } = await import('../chrome-extension/facebook.js');
  const window = new BrowserWindow({ width: 1100, height: 740, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
  const contents = window.webContents;
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const debuggerApi = contents.debugger;
  const read = code => contents.executeJavaScript(code);
  const page = 'https://www.facebook.com/Example.Salon/';
  let tabURL = page;
  const files = ['test.png','test-2.png'].map(name => path.join(dataPath, name));
  for (const file of files) fs.writeFileSync(file, 'synthetic test image');
  const caption = 'Makeup in Example Town ✨\n\nCall +94 71 000 0000\n#Salon #Makeup';
  const job = () => ({ id: crypto.randomUUID(), tabId: 7, platform: 'facebook', stage: 'start', files, caption, pageName: 'Example Salon', account: 'example.salon' });
  const events = [];
  const progress = async (item, status, stage) => { item.stage = stage; events.push(status + '/' + stage); };
  const fail = () => assert.fail('Cannot authorize Post before user review');
  global.chrome = {
    tabs: { get: async id => { assert.equal(id, 7); return { url: tabURL, active: false }; } },
    scripting: { executeScript: async ({ target, func, args }) => {
      assert.equal(target.tabId, 7);
      assert.equal(args[1].url, page);
      if (['open','next','post'].includes(args[0])) {
        assert.equal(await read('document.hasFocus()'), true, args[0] + ' must work with Chrome in the background');
      }
      // Only a local data URL is loaded. Replace the mock tab URL with it for
      // the live document check, then run the serialized content script.
      const result = await contents.executeJavaScriptInIsolatedWorld(42, [{
        code: '(' + func + ')(' + JSON.stringify(args[0]) + ',{...' + JSON.stringify(args[1]) + ',url:location.href})'
      }]).catch(error => { console.error('Action failed', args[0]); throw error; });
      return [{ result }];
    } },
    debugger: {
      attach: (_target, version) => debuggerApi.attach(version),
      sendCommand: (_target, method, params) => debuggerApi.sendCommand(method, params),
      detach: () => debuggerApi.detach()
    }
  };

  async function load(next = false, field = '<div role="textbox" contenteditable="true" data-lexical-editor="true" aria-label="What’s on your mind?"></div>') {
    const html = `<!doctype html><meta charset="utf-8">
      <article><button onclick="wrong=true">Create post</button><div role="status">Your post was published.</div></article>
      <button onclick="wrong=true">Post</button><input type="file" id="wrongInput" multiple>
      <div role="button" onclick="composer.hidden=false">What's on your mind, Example Salon?</div>
      <div role="dialog" id="composer" hidden>
        <h2>Create post</h2><span id="author">Example Salon</span><span>Public</span>
        ${field}
        <button aria-label="Photo/video" onclick="addFiles()">Media</button>
        <div role="button" id="submit" aria-disabled="true" onclick="${next ? 'settings()' : 'publish()'}">${next ? 'Next' : 'Post'}</div>
      </div>
      <div role="alert">Your post was published.</div>
      <script>
        var wrong=false, submissions=[], committed=null, selected=[], originalClicks=0;
        var field=document.querySelector('[role=textbox],textarea');
        // Simulate an editor that commits logical lines only after blur.
        field.onblur=()=>committed=field.value ?? Array.from(field.childNodes,node=>node.textContent).join('\\n');
        function addFiles(){
          const input=document.createElement('input');
          input.type='file'; input.multiple=true; input.accept='image/*,video/*'; input.hidden=true;
          input.onchange=()=>{
            selected.push(...Array.from(input.files,f=>f.name));
            input.remove();
            const preview=document.createElement('canvas');
            composer.append(preview);
            submit.removeAttribute('aria-disabled');
          };
          composer.append(input);
        }
        function settings(){
          (composer.parentElement.closest('[role=dialog]') || composer).remove();
          document.body.insertAdjacentHTML('beforeend','<div role="dialog" aria-label="Create post" id="options">' +
            '<div role="dialog" aria-label="Post settings"><h2>Post settings</h2><button>Back</button></div>' +
            '<button id="schedule">Scheduling options<br>Publish now</button><button id="sharing">Share to Instagram<br>Off</button>' +
            '<button onclick="publish()">Post</button></div>');
        }
        function eventSuggestion() {
          document.body.insertAdjacentHTML('beforeend',
            '<section aria-hidden="true" id="suggestion" style="position:fixed;inset:0;overflow:auto;background:white">' +
            '<h2>Hosting an event?</h2><p>Get the word out to more people.</p><div style="height:1200px"></div>' +
            '<button onclick="finishOriginal()">Publish Original Post</button><button onclick="wrong=true">Continue</button></section>');
        }
        function finishOriginal(){
          originalClicks++;
          if (originalClicks===1) setTimeout(()=>{
            suggestion.remove();
            publish();
          },700);
        }
        function publish(){
          submissions.push(committed);
          document.querySelector('[role=dialog]').remove();
          document.body.insertAdjacentHTML('beforeend','<div role="status">Your post was published. View post</div>');
        }
      </script>`;
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  }

  await load();
  const inspect = async () => (await chrome.scripting.executeScript({
    target: { tabId: 7 }, func: facebookAction,
    args: ['state', { ...job(), url: page, count: files.length }]
  }))[0].result;
  // Facebook can expose the composer and its header as nested dialogs.
  // A separate dialog, or a different dialog over the composer, must block it.
  await read(`composer.hidden=false;
    composer.setAttribute('aria-label','Create post');
    document.querySelector('h2').outerHTML='<div role="dialog" aria-label="Create post"><h2>Create post</h2><button aria-label="Close composer dialogue"></button></div>'`);
  assert.equal((await inspect()).empty, true);
  await read(`composer.insertAdjacentHTML('afterend','<div role="dialog" id="extra">Another draft</div>')`);
  assert.ok(!(await inspect()).empty);
  await read(`extra.remove(); composer.querySelector('[role=dialog]').setAttribute('aria-label','Discard draft')`);
  assert.ok(!(await inspect()).empty);
  await read(`composer.setAttribute('role','form');composer.querySelector('[role=dialog]').removeAttribute('role')`);
  assert.equal((await inspect()).empty, true);
  await read(`composer.querySelector('button').remove()`);
  assert.ok(!(await inspect()).empty);
  await read(`composer.innerHTML='<h2>Post settings</h2><button>Back</button><button>Post</button>'`);
  assert.equal((await inspect()).settings, true);
  await assert.rejects(runFacebook({ ...job(), stage: 'settings' }, progress, fail), /original Page/);
  await load();
  tabURL = 'https://www.facebook.com/OtherSalon/';
  await assert.rejects(runFacebook(job(), progress, fail), /saved Facebook Page/);
  tabURL = page;
  await read("composer.hidden=false; author.innerText='Personal account';field.innerText='Example Salon'");
  await assert.rejects(runFacebook(job(), progress, fail), /Could not verify/);
  await read("author.innerText='Example Salon';field.hidden=true");
  await assert.rejects(runFacebook(job(), progress, fail), /What’s on your mind/);
  await read("field.hidden=false");
  await assert.rejects(runFacebook(job(), progress, fail), /draft with text or media/);
  await read("field.innerText='';composer.append(document.createElement('video'))");
  await assert.rejects(runFacebook(job(), progress, fail), /draft with text or media/);
  await read("document.querySelector('h2').innerText='Edit post'");
  await assert.rejects(runFacebook(job(), progress, fail), /empty Create post/);
  assert.equal(debuggerApi.isAttached(), false);
  assert.deepEqual(await read('selected'), []);

  for (const next of [false, true]) {
    events.length = 0;
    const item = job();
    await load(next, next ? '<textarea></textarea>' : undefined);
    // Facebook can paint the title before the editor. On resume, an already
    // open dialog can also be waiting for the Page identity to appear.
    if (next) {
      await read(`composer.hidden=false;addFiles();author.hidden=true;
        const shell=document.createElement('div');
        shell.setAttribute('role','dialog'); shell.setAttribute('aria-label','Create post');
        composer.before(shell); shell.append(composer);setTimeout(()=>author.hidden=false,600)`);
    } else {
      await read(`field.hidden=true;
        document.querySelector('[role=button]').addEventListener('click',()=>setTimeout(()=>field.hidden=false,600))`);
    }
    await runFacebook(item, progress, fail);
    assert.deepEqual(await read('selected'), files.map(file => path.basename(file)));
    assert.equal(await read('wrongInput.files.length'), 0);
    assert.equal(await read('committed'), caption);
    assert.equal(debuggerApi.isAttached(), false);
    assert.deepEqual(await read('submissions'), []);
    assert.equal(events.at(-1), next ? 'attention/review-next' : 'attention/review');
    if (next) {
      await runFacebook(item, progress, fail);
      assert.equal(events.at(-1), 'attention/settings');
      assert.equal(debuggerApi.isAttached(), false);
      assert.deepEqual(await read('submissions'), []);
      await read("options.insertAdjacentHTML('beforeend','<input type=checkbox checked>')");
      await assert.rejects(runFacebook(item, progress, fail), /boosting/);
      await read("options.querySelector('input').remove()");
      await read("sharing.innerText='Share to Instagram On'");
      await assert.rejects(runFacebook(item, progress, fail), /cross-posting/);
      await read("sharing.innerText='Share to Instagram Off'; schedule.innerText='Scheduling options Tomorrow'");
      await assert.rejects(runFacebook(item, progress, fail), /original Page/);
      await read("schedule.innerText='Scheduling options Publish now'");
      await read("options.lastElementChild.onclick=eventSuggestion;void 0");
    } else {
      await read("field.innerText='Different caption'");
      await assert.rejects(runFacebook(item, progress, fail), /approved caption/);
      await read("field.innerText=committed;author.innerText='Someone else'");
      await assert.rejects(runFacebook(item, progress, fail), /original Page/);
      await read("author.innerText='Example Salon';submit.after(submit.cloneNode(true))");
      await assert.rejects(runFacebook(item, progress, fail), /Post button/);
      await read("document.querySelectorAll('#submit')[1].remove()");
      await read("window.preview=document.querySelector('canvas');preview.replaceWith(preview.cloneNode());");
      await assert.rejects(runFacebook(item, progress, fail), /original Page/);
      await read("document.querySelector('canvas').replaceWith(window.preview)");
      await assert.rejects(runFacebook(item, async () => { throw new Error('save failed'); }, fail), /save failed/);
    }
    await runFacebook(item, progress, async () => {
      assert.equal(events.at(-1), 'working/publish-intent');
      assert.deepEqual(await read('submissions'), []);
      window.setSize(1300, 900);
      events.push('guard');
    });
    assert.deepEqual(events.slice(-3), ['working/publish-intent', 'guard', 'published/publish-intent']);
    await assert.rejects(runFacebook(item, progress, fail), /already have been clicked/);
    assert.deepEqual(await read('submissions'), [caption]);
    assert.equal(await read('originalClicks'), next ? 1 : 0);
    assert.equal(await read('wrong'), false);
  }

  // The follow-up is valid only after this job's own Post click. A
  // pre-existing prompt or an unrelated modal must never be confirmed.
  await load();
  const pending = job();
  await runFacebook(pending, progress, fail);
  const step = async (action, item = pending) => (await chrome.scripting.executeScript({
    target: { tabId: 7 }, func: facebookAction,
    args: [action, { ...item, url: page, count: files.length }]
  }))[0].result;
  await read("submit.onclick=()=>{};eventSuggestion()");
  assert.equal(await step('publish-original'), false);
  assert.equal(await step('post'), true);
  assert.equal(await step('publish-original'), false);
  await read("suggestion.remove();eventSuggestion()");
  assert.equal(await step('publish-original', job()), false);
  await read("suggestion.querySelector('h2').innerText='Other settings'");
  assert.equal(await step('publish-original'), false);
  assert.equal(await read('originalClicks'), 0);
  assert.deepEqual(await read('submissions'), []);

  await load();
  const changed = job();
  await runFacebook(changed, progress, fail);
  await assert.rejects(runFacebook(changed, progress, async () => {
    await read("field.innerText='Edited during acknowledgement'");
  }), /changed before submission/);
  assert.deepEqual(await read('submissions'), []);
  await load();
  await read("field.onblur=()=>field.innerText='';void 0");
  await assert.rejects(runFacebook(job(), progress, fail), /did not match/);
  assert.equal(debuggerApi.isAttached(), false);
  assert.deepEqual(await read('submissions'), []);
  console.log('Facebook DOM checks passed for Page verification, media, captions, review, Post settings, duplicate prevention and confirmation. No real uploads.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
