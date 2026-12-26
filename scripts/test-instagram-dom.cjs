const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const dataPath = path.join(root, '.local', 'instagram-dom-test');
fs.mkdirSync(dataPath, { recursive: true });
app.setPath('userData', dataPath);
const source = fs.readFileSync(path.join(root,'chrome-extension','instagram.js'),'utf8');
app.whenReady().then(async () => {
  const { pageAction, runInstagram } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const window = new BrowserWindow({ width:1200,height:900,show:false,paintWhenInitiallyHidden:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true} });
  window.webContents.session.setPermissionRequestHandler((_contents,_permission,callback) => callback(false));
  const fixture = body => `<!doctype html><meta charset="utf-8"><style>body{margin:0}nav{position:fixed;left:0;top:60px;width:80px;height:600px;background:#eee}nav:hover{width:220px}.home{display:block;width:60px;height:60px}.post{display:none;width:70px;height:50px;margin-top:300px}nav:hover .post{display:block}.icon{display:block;width:70px;height:50px}svg{width:20px;height:20px}#feed{position:absolute;left:600px;top:100px}</style>${body}<div id="dialogs"></div>`;
  const onClick = "document.getElementById('dialogs').innerHTML='<div role=dialog><h2>Create new post</h2><input type=file multiple><button>Select from computer</button></div>'";
  const load = async html => { await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`); };
  const action = (name,value='') => window.webContents.executeJavaScriptInIsolatedWorld(42, [{
    code: `(${pageAction.toString()})(${JSON.stringify(name)},${JSON.stringify(value)})`
  }]);
  await load(fixture(`<nav><a href="/" class="home" aria-label="Home">Home</a><div class="post" role="link" tabindex="0" onclick="${onClick}"><svg aria-label="Create new post"></svg><span>Post</span></div></nav>`));
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:600,y:300});
  assert.equal(await action('open'),false,'Post must be hidden before hovering');
  const point = await action('sidebar-target');
  assert.ok(point && Number.isFinite(point.x) && Number.isFinite(point.y));
  await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  assert.equal(await action('open'),true,'trusted browser hover must reveal the Post control');
  const state = await action('state');
  assert.equal(state.dialog,true); assert.equal(state.composer,true); assert.equal(state.uploadInput,true); assert.equal(state.fileCount,0);
  assert.equal(await action('open'),false,'an open dialog must prevent another Create click');
  await load(fixture(`<nav><div class="icon" role="link" tabindex="0" onclick="${onClick}"><svg><title>Post</title></svg><span>Post</span></div></nav>`));
  assert.equal(await action('open'),true,'SVG titles and role=link must work even with duplicate text');
  await load(fixture(`<div id="feed"><button>Post</button></div><nav><button disabled>Post</button><div role="link" tabindex="0" aria-disabled="true"><svg aria-label="Create new post"></svg></div></nav>`));
  assert.equal(await action('open'),false,'feed Post buttons and disabled navigation must be ignored');
  await load(fixture(`<main><button>Post</button></main><nav style="left:75%"><button onclick="${onClick}">Post</button></nav>`));
  assert.equal(await action('open'),true);
  assert.equal((await action('state')).uploadInput,true,'responsive navigation can move away from the left edge');
  window.webContents.debugger.detach();

  // Run the actual extension workflow against a hidden Chromium renderer. Only
  // browser API plumbing is simulated. No network requests or live media.
  const contents = window.webContents;
  const read = code => contents.executeJavaScript(code);
  const debuggerApi = contents.debugger;
  global.chrome = {
    tabs: { get: async () => ({ url:'https://www.instagram.com/salon/', active:false }) },
    scripting: { executeScript: async ({args}) => [{ result: await action(...args) }] },
    debugger: {
      attach: (_target, version) => debuggerApi.attach(version),
      sendCommand: (_target, method, params) => debuggerApi.sendCommand(method, params),
      detach: () => debuggerApi.detach()
    }
  };
  const profile = '<a href="https://www.instagram.com/salon/">Profile</a>';
  const caption = 'Makeup in Battaramulla ✨\nCall +94 71 261 0012\n#Koswatta #OccasionMakeup';
  const approved = { account:'salon', caption };
  // Model an editor whose submission state commits on blur, not on a DOM read.
  for (const kind of ['textarea','contenteditable']) {
    const field = kind === 'textarea'
      ? '<textarea aria-label="Write a caption" onblur="window.committed=this.value">Old caption</textarea>'
      : '<div contenteditable="true" role="textbox" aria-label="Write a caption" onblur="window.committed=this.innerText"><div>Old</div><div>caption</div></div>';
    await load(fixture(`${profile}<button onclick="window.wrong=true">Share</button>
      <div role="dialog"><h2>Create new post</h2>${field}
        <div role="button" id="share" tabindex="0" style="position:fixed;right:20px;top:20px" onclick="window.submissions.push(window.committed);this.parentElement.innerText='Your post has been shared.'"><span>Share</span></div>
        <button onclick="window.wrong=true">Share to</button>
      </div><script>window.submissions=[]; window.wrong=false;</script>`));
    const job = { ...approved, stage:'caption', tabId:1 };
    const events = [];
    const progress = async (item,status,stage) => { item.stage = stage; events.push([status,stage]); };
    assert.equal(await read('document.hidden'),true);
    await runInstagram(job,progress,() => assert.fail('must pause for review'));
    assert.deepEqual(events,[['working','review'],['attention','review']]);
    assert.equal(await read('window.committed'),caption,`${kind} must replace the selection and commit on blur`);
    assert.equal(await read('document.hidden'),true,'focus emulation must end at review');
    assert.equal(await action('share',{ ...approved, caption:'different' }),false);
    assert.equal(await action('share',{ ...approved, account:'wrong' }),false);
    await read('share.setAttribute("aria-disabled","true")');
    assert.equal(await action('share',approved),false);
    await read('share.removeAttribute("aria-disabled"); share.after(share.cloneNode(true))');
    assert.equal(await action('share',approved),false,'ambiguous controls must block Share');
    await read('share[1].remove()');
    assert.deepEqual(await read('window.submissions'),[]);
    await runInstagram(job,progress,async () => {
      assert.equal(job.stage,'publish-intent');
      assert.equal(await read('document.hidden'),false);
      const before = await read('share.getBoundingClientRect().x');
      await debuggerApi.sendCommand('Emulation.setDeviceMetricsOverride',{width:1512,height:838,deviceScaleFactor:2,mobile:false});
      await read('share.replaceWith(share.cloneNode(true))');
      assert.notEqual(await read('share.getBoundingClientRect().x'),before);
    });
    assert.deepEqual(await read('window.submissions'),[caption],`${kind} must submit once after reflow`);
    assert.equal(await read('window.wrong'),false);
    assert.deepEqual(events.at(-1),['published','publish-intent']);
    assert.equal(debuggerApi.isAttached(),false);
    assert.equal(window.isFocused(),false);
  }
  await load(fixture('<div role="dialog"><div role="textbox" contenteditable="true" aria-label="Caption">Your post has been shared.</div><button>Share</button></div>'));
  assert.equal((await action('state')).success,false,'caption text cannot confirm publication');
  await load(fixture('<article>Your post has been shared.</article>'));
  assert.equal((await action('state')).success,false,'feed text cannot confirm publication');
  await load(fixture('<div role="status">Your reel has been published.</div>'));
  assert.equal((await action('state')).success,true);
  console.log('Instagram DOM checks passed for responsive menus, background caption replacement, blur, resize, Share guards and confirmation. No real uploads.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
