const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = path.join(__dirname, '..', '.local', 'tiktok-dom-test');
fs.mkdirSync(dir, { recursive: true });
app.setPath('userData', dir);

app.whenReady().then(async () => {
  const { runTikTok, findTikTokProfile, ownedTikTokTabs } = await import('../chrome-extension/tiktok.js');
  const { soundAction, selectSound } = await import('../chrome-extension/tiktok-sound.js');
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const page = win.webContents;
  const debug = page.debugger;
  const profile = 'https://www.tiktok.com/@example';
  const home = { id: 7, windowId: 5, url: 'https://www.tiktok.com/?lang=en', status: 'complete' };
  const other = { ...home, id: 8, url: 'https://www.tiktok.com/@another' };
  const existing = [home, other, { ...home, id: 9, url: 'https://www.tiktok.com/tiktokstudio/upload' }];
  const created = [];
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`
    <nav><a href="${profile}?lang=en" id="mine">Profile</a></nav>
    <main><article><a href="${other.url}">Profile</a></article></main>
    <a href="${other.url}" hidden>Profile</a>
    <h2>example</h2><button id="edit" hidden>Edit profile</button>
  `));
  global.chrome = {
    tabs: {
      query: async () => [...existing, ...created],
      create: async options => {
        assert.deepEqual(options, { windowId: 5, url: profile, active: false });
        created.push({ ...options, id: 10, status: 'complete' });
      }
    },
    scripting: { executeScript: async ({ target, func, args }) => {
      const tab = [...existing, ...created].find(tab => tab.id === target.tabId);
      assert.notEqual(target.tabId, 9);
      assert.equal(args[1].url, tab.url);
      assert.equal(args[0], tab.id === 7 ? 'profile-link' : 'owner');
      const result = await page.executeJavaScriptInIsolatedWorld(42, [{
        code: '(' + func + ')(' + JSON.stringify(args[0]) + ',{...' + JSON.stringify(args[1]) + ',url:location.href})'
      }]);
      return [{ result }];
    } }
  };
  await page.executeJavaScript('mine.href="https://www.tiktok.com.evil/@example"');
  await findTikTokProfile();
  assert.equal(created.length, 0);
  await page.executeJavaScript('mine.href="' + profile + '?lang=en";mine.setAttribute("aria-label","Profile");mine.textContent="";mine.style.display="block";mine.style.height="32px"');
  await findTikTokProfile();
  assert.equal(created.length, 1);
  await findTikTokProfile();
  assert.equal(created.length, 1, 'no duplicates while the profile loads');
  assert.deepEqual(await ownedTikTokTabs([...existing, ...created]), [], 'an unverified profile is not a destination');
  await page.executeJavaScript('edit.hidden=false');
  assert.deepEqual(await ownedTikTokTabs([...existing, ...created]), created, 'only report the matching owner');
  await findTikTokProfile();
  assert.equal(created.length, 1, 'reuse an existing salon profile');
  assert.equal(home.url, 'https://www.tiktok.com/?lang=en');
  let url;
  const caption = 'A hairstyle ✨\n\nExample Town\n#hair';
  const files = ['1.jpg', '2.jpg', '3.jpg'].map(name => path.join(dir, name));
  for (const file of files) fs.writeFileSync(file, 'sample');
  const job = { tabId: 1, files, caption, account: 'example', stage: 'start' };
  const events = [];
  const progress = async (_, status, stage, message) => {
    events.push([status,stage,message]);
    if (stage === 'caption') url = 'https://www.tiktok.com/tiktokstudio/upload/post/photo';
  };
  global.chrome = {
    tabs: {
      get: async id => ({ id, windowId: 5, active: id === 2, url: id === 1 ? profile : url, status: 'complete' }),
      create: async options => {
        assert.equal(options.windowId, 5);
        assert.match(options.url, /tiktokstudio\/upload\?from=webapp&tab=photo$/);
        url = options.url;
        return { id: 2 };
      }
    },
    scripting: { executeScript: async ({ target, func, args }) => {
      assert.equal(args[1].url, target.tabId === 1 ? profile : url);
      const result = await page.executeJavaScriptInIsolatedWorld(42, [{
        code: '(' + func + ')(' + JSON.stringify(args[0]) + ',{...' + JSON.stringify(args[1]) + ',url:location.href})'
      }]);
      return [{ result }];
    } },
    debugger: {
      attach: (target, version) => { assert.equal(target.tabId, 2); debug.attach(version); },
      sendCommand: (_, method, params) => debug.sendCommand(method, params),
      detach: () => debug.detach()
    }
  };
  const html = `<!doctype html><h2>example</h2><button hidden id="edit">Edit profile</button>
    <button>Select photos</button><input type="file" accept="image/jpeg,image/png" multiple hidden id="photos">
    <input type="file" accept="video/mp4" hidden id="videos">
    <button onclick="posted=true">Post</button>
    <div><span>Sound</span><button id="add" onclick="picker.hidden=false">Add sound</button>
      <span id="track"></span><button id="replaceSound" hidden>Replace</button></div>
    <div id="picker" hidden>
      <h2>Sounds</h2><input placeholder="Search sounds">
      <div role="tablist">
        <button role="tab" aria-selected="false" aria-controls="suggested" id="forYou">For You</button>
        <button role="tab" aria-selected="true" id="favorites">Favorites</button>
      </div>
      <section role="tabpanel" id="suggested" aria-labelledby="forYou" hidden>
        <ul>
          <li><div>original sound - someone</div><div>00:30 · Someone</div><button onclick="wrong=true">Use</button></li>
          <li><div>First sample</div><div>01:00 · Artist A</div><button onclick="pick('First sample')">Use</button></li>
          <li><div>Disabled</div><div>00:45 · Artist B</div><button disabled>Use</button></li>
          <li hidden><div>Hidden</div><div>00:45 · Artist C</div><button onclick="wrong=true">Use</button></li>
          <li><span>Last sample 2027</span><span>00:30 · Artist D</span><button aria-label="Use" onclick="pick('Last sample 2027')"></button></li>
          <li><div>Personal use only</div><div>00:45 · Artist F</div><button onclick="wrong=true">Use</button></li>
        </ul>
      </section>
      <section role="tabpanel" id="other"><ul><li>Favorite 00:40 · Artist E <button onclick="wrong=true">Use</button></li></ul></section>
    </div>
    <div>For You</div><button onclick="wrong=true">Use</button>
    <script>
      var wrong=false, picks=0;
      forYou.onclick=()=>{
        forYou.setAttribute('aria-selected','true');
        favorites.setAttribute('aria-selected','false');
        suggested.hidden=false;
        other.hidden=true;
      };
      function pick(title) {
        picks++;
        picker.hidden=true;
        add.hidden=true;
        track.innerText=title;
        replaceSound.hidden=false;
      }
    </script>
    <script>var posted=false; photos.onchange=()=>{document.body.insertAdjacentHTML('beforeend',
    '<input placeholder="Add a catchy title"><div contenteditable="true" role="textbox" id="caption"></div><span>Photos 3 photos uploaded. Drag and drop to reorder.</span>')};</script>`;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await assert.rejects(runTikTok(job, progress), /Edit profile/);
  assert.equal(url, undefined);
  await page.executeJavaScript('edit.hidden=false');
  await runTikTok(job, progress);
  assert.deepEqual(await page.executeJavaScript('Array.from(photos.files,f=>f.name)'), ['1.jpg','2.jpg','3.jpg']);
  assert.equal(await page.executeJavaScript('videos.files.length'), 0);
  // A blank contenteditable line is a div with a single br. innerText adds a second newline.
  assert.deepEqual(await page.executeJavaScript('Array.from(caption.childNodes, line => line.textContent)'), caption.split('\n'));
  assert.equal(await page.executeJavaScript('posted'), false);
  assert.ok(events.some(([,stage]) => stage === 'sound'));
  assert.deepEqual(events.at(-1).slice(0,2), ['attention','review']);
  const title = await page.executeJavaScript('track.innerText');
  assert.ok(['First sample','Last sample 2027'].includes(title));
  assert.ok(events.at(-1)[2].includes(title));
  assert.equal(await page.executeJavaScript('picks'), 1);
  const sound = (action, extra = {}, random = 0) => page.executeJavaScriptInIsolatedWorld(42, [{
    code: 'Math.random=()=>'+random+';(' + soundAction + ')(' + JSON.stringify(action) +
      ',{url:location.href,marker:window.salonTikTokUpload,...' + JSON.stringify(extra) + '})'
  }]);
  await assert.rejects(selectSound(sound), /No empty sound/);
  assert.equal(await sound('verify', { title: 'Wrong title' }), false);
  for (const [random, expected] of [[0, 'First sample'], [0.999, 'Last sample 2027']]) {
    await page.executeJavaScript('track.innerText="";add.hidden=false;replaceSound.hidden=true');
    assert.equal(await sound('open', { marker: 'another-draft' }), false);
    assert.equal(await sound('open', { url: 'https://www.tiktok.com/' }), false);
    assert.equal(await sound('open'), true);
    assert.equal((await sound('choose', {}, random)).title, expected);
    assert.equal(await sound('verify', { title: expected }), true);
  }
  await page.executeJavaScript('track.innerText="";caption.innerText="Last sample 2027"');
  assert.equal(await sound('verify', { title: 'Last sample 2027' }), false);
  await page.executeJavaScript('track.append(Object.assign(new Image(),{alt:"Last sample 2027",width:50,height:50}))');
  assert.equal(await sound('verify', { title: 'Last sample 2027' }), true);
  await page.executeJavaScript('track.innerText="";add.hidden=false;picker.hidden=false;forYou.setAttribute("aria-selected","false")');
  assert.equal(await sound('choose'), false);
  await page.executeJavaScript('forYou.setAttribute("aria-selected","true");suggested.hidden=true;other.hidden=false');
  assert.equal(await sound('choose'), false);
  await page.executeJavaScript('forYou.click();suggested.querySelectorAll("button").forEach(b=>b.disabled=true)');
  assert.equal(await sound('choose'), false);
  assert.match(await sound('explain'), /Use buttons/);
  await page.executeJavaScript('forYou.removeAttribute("aria-controls");suggested.setAttribute("aria-labelledby","favorites");suggested.querySelector("[aria-label=Use]").disabled=false');
  assert.equal(await sound('choose'), false);
  assert.equal(await page.executeJavaScript('wrong || posted'), false);
  assert.equal(await page.executeJavaScript('picks'), 3);
  await page.executeJavaScript('suggested.setAttribute("aria-labelledby","forYou")');
  assert.equal((await sound('choose')).title, 'Last sample 2027');
  assert.equal(await page.executeJavaScript('picks'), 4);
  // TikTok may render a scrollable group of divs outside the named tab
  // panel, with the artist and duration in separate elements.
  await page.executeJavaScript(`
    track.innerText="";add.hidden=false;replaceSound.hidden=true;picker.hidden=false;
    forYou.setAttribute("aria-controls", "generated-id");
    suggested.removeAttribute("role");
    suggested.innerHTML = '<div><div><span>Studio sample 2</span><span>00:47</span><span>Artist</span><button id="use">Use</button></div></div>';
    document.getElementById("use").onclick=()=>pick("Studio sample 2"); void 0;
  `);
  assert.equal(await sound('open', { retry:true }), false, 'recovery needs its own draft marker');
  await page.executeJavaScript('picker.querySelector("input").value="someone"');
  assert.equal(await sound('choose'), false);
  assert.match(await sound('explain'), /Clear the sound search/);
  await page.executeJavaScript('picker.querySelector("input").value=""');
  assert.deepEqual(await sound('choose'), {
    title: 'Studio sample 2', format: ['no linked panel', 'ungrouped tracks', 'no duration separator']
  });
  assert.equal(await sound('verify', { title: 'Studio sample 2' }), true);
  assert.equal(await page.executeJavaScript('wrong || posted'), false);
  assert.equal(await page.executeJavaScript('picks'), 5);
  // Studio may group the track list and tab controls together. The old
  // selector silently discarded every Use button in that layout.
  await page.executeJavaScript(`
    track.innerText="";add.hidden=false;replaceSound.hidden=true;picker.hidden=false;
    forYou.removeAttribute('aria-controls');
    picker.querySelector('[role=tablist]').append(suggested);
    suggested.setAttribute('role','list');
  `);
  assert.deepEqual((await sound('choose')).format, ['tracks grouped with the tabs', 'no duration separator']);
  assert.equal(await page.executeJavaScript('picks'), 6);
  const retry = { ...job, stage: 'sound' };
  const uploadTabs = { ...global.chrome.tabs };
  const uploadDebugger = { ...global.chrome.debugger };
  const editorTab = { id: 2, url, status: 'complete', active: true, windowId: 5 };
  global.chrome.tabs.get = async id => id === 1 ? { id: 1, windowId: 5, url: profile } : editorTab;
  global.chrome.tabs.create = async () => assert.fail('A sound retry must not create another upload.');
  global.chrome.debugger.attach = () => assert.fail('A sound retry must never select files.');
  global.chrome.tabs.query = async () => [{ ...editorTab, url: profile }];
  await assert.rejects(runTikTok(retry, progress), /Select the existing/);
  global.chrome.tabs.query = async () => [editorTab];
  await assert.rejects(runTikTok(retry, progress), /Close the Sounds/);
  await page.executeJavaScript('track.innerText="";add.hidden=false;replaceSound.hidden=true');
  await assert.rejects(runTikTok(retry, progress), /Close the Sounds/);
  await page.executeJavaScript('caption.innerText=' + JSON.stringify(caption));
  await assert.rejects(runTikTok({ ...retry, files: files.slice(0, 2) }, progress), /Close the Sounds/);
  // The Studio picker can label the list independently of the selected tab.
  // Reject explicit Favorites ownership above, but accept this separate label.
  await page.executeJavaScript(`
    picker.querySelector('h2').id='sound-heading';
    picker.append(suggested);
    forYou.setAttribute('aria-controls','suggested');
    suggested.setAttribute('role','tabpanel');
    suggested.setAttribute('aria-labelledby','sound-heading');
    suggested.innerHTML='<ul><li><span>Studio sample 2</span><span>00:47 · Artist</span><button>Use</button></li></ul>';
    suggested.querySelector('button').onclick=()=>pick('Studio sample 2'); void 0;
  `);
  const before = events.length;
  await runTikTok(retry, progress);
  assert.deepEqual(events.slice(before).map(e => e[1]), ['sound','sound','review','review']);
  assert.match(events[before+1][2], /separate list label/);
  assert.equal(await sound('verify', { title: 'Studio sample 2' }), true);
  assert.equal(await page.executeJavaScript('wrong || posted'), false);
  assert.equal(await page.executeJavaScript('picks'), 7);
  const addSettings = () => page.executeJavaScript(`
    var submissions=0;
    document.querySelector('button[onclick="posted=true"]').onclick=()=>submissions++;
    document.body.insertAdjacentHTML('beforeend',
      '<label><input type="radio" checked>Now</label><div role="combobox" id="audience">Everyone</div>' +
      '<button id="more">Show more</button><div id="settings" hidden>' +
      '<div><span>Disclose post content</span><div style="cursor:pointer;width:28px;height:16px" id="disclosure"></div></div>' +
      '<div hidden id="options"><label><input id="brand" type="checkbox">Your brand</label>' +
      '<label><input id="otherBrand" type="checkbox">Branded content</label></div></div>');
    more.onclick=()=>{settings.hidden=false;more.hidden=true};
    disclosure.onclick=()=>{options.hidden=false;disclosure.setAttribute('aria-checked','true')};void 0
  `);
  await addSettings();
  const publish = { ...job, stage: 'review', publishTikTok: true, tiktokEditor: { sound: 'Studio sample 2', tabId: 2 } };
  const marks = [];
  const mark = async () => marks.push('attempt');
  await assert.rejects(runTikTok({ ...publish, stage: 'publish-intent' }, progress, mark), /Do not post twice/);
  await assert.rejects(runTikTok({ ...publish, tiktokEditor: { ...publish.tiktokEditor, tabId: 3 } }, progress, mark), /Select the existing/);
  await assert.rejects(runTikTok({ ...publish, tiktokEditor: { sound: 'Wrong' } }, progress, mark), /sound changed/);
  await page.executeJavaScript('audience.innerText="Friends"');
  await assert.rejects(runTikTok(publish, progress, mark), /Now and Everyone/);
  assert.equal(await page.executeJavaScript('brand.checked && !otherBrand.checked'), true);
  await page.executeJavaScript('audience.innerText="Everyone"');
  await page.executeJavaScript('otherBrand.checked=true');
  await assert.rejects(runTikTok(publish, progress, mark), /Your brand/);
  await page.executeJavaScript('otherBrand.checked=false;document.querySelector("input[type=radio]").checked=false');
  await assert.rejects(runTikTok(publish, progress, mark), /When to post/);
  await page.executeJavaScript('document.querySelector("input[type=radio]").checked=true');
  await assert.rejects(runTikTok(publish, async () => { throw new Error('Not acknowledged'); }, mark), /Not acknowledged/);
  assert.equal(marks.length, 0);
  assert.equal(await page.executeJavaScript('submissions'), 0);
  await runTikTok(publish, progress, mark);
  assert.deepEqual(events.slice(-2).map(e => e.slice(0,2)), [['working','publish-intent'],['attention','publish-intent']]);
  assert.equal(await page.executeJavaScript('submissions'), 1);
  assert.equal(await page.executeJavaScript('picks'), 7);
  await assert.rejects(runTikTok(publish, progress, mark), /Post is enabled/);
  assert.equal(marks.length, 1);
  assert.equal(await page.executeJavaScript('submissions'), 1);
  // A fresh Publish action goes from file selection to Post in one run.
  global.chrome.tabs = uploadTabs;
  global.chrome.debugger = uploadDebugger;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await page.executeJavaScript('edit.hidden=false');
  await addSettings();
  const fresh = { ...job, publishTikTok: true };
  const log = [];
  await runTikTok(fresh, async (running, status, stage, message, link, editor) => {
    await progress(running, status, stage, message);
    if (stage === 'review') {
      assert.deepEqual(editor, { sound: await page.executeJavaScript('track.innerText'), tabId: 2 });
    }
    running.stage = stage;
    log.push(status + '/' + stage);
  }, async () => {
    assert.equal(await page.executeJavaScript('submissions'), 0);
    log.push('marked');
  });
  assert.deepEqual(log, ['working/files','working/caption','working/sound','working/sound',
    'working/review','working/publish-intent','marked','attention/publish-intent']);
  assert.deepEqual(await page.executeJavaScript('[picks,submissions,brand.checked,otherBrand.checked,wrong]'), [1,1,true,false,false]);
  console.log('Verified TikTok ownership, photos, caption, sound, disclosure and a single acknowledged Post.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
