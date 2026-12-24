import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Snapshot, DesktopAPI, Settings, ServiceId } from '../types';
import { SERVICES, generateCaption, contactIssues } from '../captions';
import './style.css';
import './captions.css';
declare global { interface Window { salon: DesktopAPI } }
const statusLabel: Record<string,string> = { draft: 'Review needed', ready: 'Ready to upload', uploading: 'Uploading', attention: 'Needs your help', uncertain: 'Check publication', published: 'Published' };
const dateLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function App() {
  const [data, setData] = useState<Snapshot>();
  const [page, setPage] = useState<'queue'|'setup'|'history'>('queue');
  const [selected, setSelected] = useState('');
  const [index, setIndex] = useState(0);
  const [captions, setCaptions] = useState<Record<string,string>>({});
  const [serviceChoices, setServiceChoices] = useState<Record<string,ServiceId[]>>({});
  const [consents, setConsents] = useState<Record<string,boolean>>({});
  const [settings, setSettings] = useState<Settings>();
  const [tabId, setTabId] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [postURL, setPostURL] = useState('');
  const [undo, setUndo] = useState<{ appointment: string; name: string; selected: boolean | null }[]>([]);
  const pointer = useRef<number | null>(null);
  const loading = useRef(false);
  async function refresh() {
    if (loading.current) return;
    loading.current = true;
    try { setData(await window.salon.snapshot()); } catch (e) { setError((e as Error).message); }
    finally { loading.current = false; }
  }
  useEffect(() => { refresh(); const unsubscribe = window.salon.onChange(refresh); const timer = setInterval(refresh, 6000); return () => { unsubscribe(); clearInterval(timer); }; }, []);
  useEffect(() => { if (data && !settings) setSettings(data.store.settings); }, [data]);
  const oldest = data?.appointments.find(item => data.store.appointments[item.id]?.instagram.status !== 'published');
  const appointment = data?.appointments.find(item => item.id === selected) ?? oldest ?? data?.appointments[0];
  const post = appointment && data?.store.appointments[appointment.id]?.instagram;
  const media = appointment?.media[Math.min(index, Math.max(0, (appointment?.media.length ?? 1) - 1))];
  const locked = !!post && ['uploading','attention','uncertain','published'].includes(post.status);
  const included = appointment?.media.filter(file => file.selected === true) ?? [];
  const remaining = appointment?.media.filter(file => file.selected === null).length ?? 0;
  const services: ServiceId[] = appointment ? serviceChoices[appointment.id] ?? post?.services ?? ['general'] : ['general'];
  const caption = appointment ? captions[appointment.id] ?? post?.caption ?? generateCaption(data!.store.settings,services) : '';
  const canCompose = !locked || post?.status === 'published';
  const captionIssues = data ? contactIssues(data.store.settings,caption) : [];
  const consent = appointment ? consents[appointment.id] ?? post?.consent ?? false : false;
  const tabs = data?.bridge.tabs ?? [];
  const chosenTab = tabs.some(tab => tab.id === tabId) ? tabId : tabs[0]?.id ?? 0;
  async function action(fn: () => Promise<Snapshot | void>, success?: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { const result = await fn(); if (result) setData(result); if (success) setNotice(success); }
    catch (e) { setError((e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')); }
    finally { setBusy(false); }
  }
  async function choose(value: boolean) {
    if (!appointment || !media || locked || busy || (value && !media.supported)) return;
    const old = media.selected;
    const newName = value ? media.originalName : `deselected-${media.originalName}`;
    await action(async () => {
      const result = await window.salon.select(appointment.id, media.name, value);
      if (old !== value) setUndo(items => [...items, { appointment: appointment.id, name: newName, selected: old }]);
      setIndex(current => Math.min(current + 1, appointment.media.length - 1));
      return result;
    });
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (['INPUT','TEXTAREA','SELECT'].includes(target.tagName) || target.isContentEditable || page !== 'queue') return;
      if (event.key === 'ArrowRight') { event.preventDefault(); choose(true); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); choose(false); }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  if (!data) return <main className="loading"><div className="brand-mark">S</div><h1>Opening your studio…</h1>{error && <p role="alert">{error}</p>}</main>;
  return <div className="app" data-app-ready>
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">S<span>✦</span></div><div>Social Studio<small>YOUR SALON, IN THE SPOTLIGHT</small></div></div>
      <nav><button className={page === 'queue' ? 'nav active' : 'nav'} onClick={() => setPage('queue')}><span>▧</span> Content queue <b>{data.appointments.length}</b></button><button className={page === 'history' ? 'nav active' : 'nav'} onClick={() => setPage('history')}><span>◷</span> Activity</button><button className={page === 'setup' ? 'nav active' : 'nav'} onClick={() => setPage('setup')}><span>⚙</span> Setup</button></nav>
      <div className="side-label">APPOINTMENTS <button title="Refresh folders" onClick={refresh}>↻</button></div>
      <div className="appointment-list">{data.appointments.length === 0 ? <p className="side-empty">Your next transformation starts with a folder.</p> : data.appointments.map(item => {
        const status = data.store.appointments[item.id]?.instagram.status ?? 'draft';
        return <button key={item.id} className={`appointment ${appointment?.id === item.id ? 'current' : ''}`} onClick={() => { setSelected(item.id); setIndex(0); setPage('queue'); setPostURL(''); }}><span className={`dot ${status}`}/><div><strong>{item.client}</strong><small>{dateLabel(item.date)} · {item.media.length} items</small></div>{item.id === oldest?.id && <span className="oldest">NEXT</span>}</button>;
      })}</div>
      <div className="sidebar-bottom"><span className={`connection-dot ${data.bridge.connected ? 'online' : ''}`}/><div>{data.bridge.connected ? 'Chrome connected' : 'Connect your Chrome'}<small>{data.bridge.connected ? 'Ready when you are' : 'Finish the one-time setup'}</small></div><button onClick={() => setPage('setup')} title="Connection setup">↗</button></div>
    </aside>
    <div className="workspace">
      <header><span>YOUR DAILY CONTENT DESK</span><div className="header-right"><span className="version">FIRST MILESTONE · INSTAGRAM</span><button className="button ghost" onClick={() => action(() => window.salon.openFolder('pending'))}>＋ Open Pending</button></div></header>
      {error && <div className="banner error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}{notice && <div className="banner success" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
      {page === 'setup' ? <div className="page-content"><div className="eyebrow">A LITTLE SETUP. A LOT LESS WORK.</div><h1>Make it yours.</h1><p className="intro">Connect your salon and the Chrome tabs you already use.</p>
        <div className="setup-grid"><section className="panel"><h2>01 <span>Salon details</span></h2><p>Used for captions and to check the Instagram account before uploading.</p>{settings && <form onSubmit={event => { event.preventDefault(); action(() => window.salon.saveSettings(settings), 'Salon details saved.'); }}>
          {([['salon','Salon name','e.g. Sathee Hair and Bridal Studio'],['location','Town or area','e.g. Battaramulla Koswatta'],['phone','Booking phone number','e.g. +94 71 261 0012'],['address','Full street address','Enter the address customers should visit'],['booking','Booking call to action','e.g. Call or message us to book your appointment.'],['brandHashtag','Your salon hashtag','e.g. #SatheeHairAndBridalStudio'],['localHashtags','Local hashtags (up to two)','e.g. #Battaramulla #Koswatta'],['instagram','Instagram username','Your username, without @']] as const).map(([key,label,placeholder]) => <label className="field" key={key}>{label}<input value={settings[key] ?? ''} placeholder={placeholder} maxLength={300} onChange={event => setSettings({ ...settings, [key]: event.target.value })}/></label>)}<p className="footnote">Captions use your full address when supplied, otherwise your town or area. Choose services per appointment so hashtags match the actual work.</p><button className="button primary" disabled={busy}>Save details</button></form>}</section>
        <section className="panel"><h2>02 <span>Connect Chrome</span></h2><ol className="instructions"><li>Open <strong>chrome://extensions</strong> in your Chrome profile and enable <strong>Developer mode</strong>.</li><li>Click <strong>Load unpacked</strong> and select the extension folder below.</li><li>Open the <strong>Salon Social Studio</strong> extension. Paste the pairing code, then click <strong>Connect</strong>.</li><li>Keep your salon’s Instagram tab open and signed in.</li></ol><div className="path">{data.extensionPath}</div><div className="button-row"><button className="button secondary" onClick={() => action(() => window.salon.openFolder('extension'))}>Open extension folder</button><button className="button primary" onClick={() => action(() => window.salon.copyPairingCode(), 'Pairing code copied. Paste it in the Chrome extension. Keep it private.')}>Copy pairing code</button></div><p className="footnote">Chrome shows a debugging banner during upload. This connection lets the app choose your approved files and operate Instagram.</p><div className="connection-card"><span className={`connection-dot ${data.bridge.connected ? 'online' : ''}`}/>{data.bridge.connected ? `${tabs.length} Instagram tab${tabs.length === 1 ? '' : 's'} connected` : 'Waiting for your extension'}</div></section></div>
        <section className="panel compact"><h2>03 <span>Add your first appointment</span></h2><p>Create a folder in Pending named <code>Client name - YYYY-MM-DD</code>, such as <code>Client 001 - 2024-11-28</code>. Copy in your photos and videos, wait for copying to finish, then open Content queue. Use JPG/PNG photos or one MP4 for this milestone. Use an already edited video; automatic video creation comes later.</p><p>Your media stays on this computer until you click Start upload. Instagram receives the included files during upload.</p></section>
      </div> : page === 'history' ? <div className="page-content"><div className="eyebrow">EVERY STEP, ACCOUNTED FOR</div><h1>Your activity.</h1><p className="intro">Approvals, uploads, and moments that need your attention.</p><section className="panel">{data.store.history.length ? data.store.history.map((entry, i) => <div className="history" key={`${entry.at}-${i}`}><time>{new Date(entry.at).toLocaleString()}</time><div><strong>{entry.appointment}</strong><p>{entry.message}</p></div></div>) : <div className="empty-inline">No uploads yet. Your first post will start the story.</div>}</section></div> : !appointment ? <div className="empty-state"><div className="empty-art">▧<span>✦</span></div><div className="eyebrow">FROM CAMERA ROLL TO CLIENT BOOKINGS</div><h1>Beautiful work deserves<br/>to be seen.</h1><p>Add an appointment folder to Pending.<br/>We’ll bring the oldest appointment here for review.</p><div className="folder-example">Pending / <strong>Client 001 - 2024-11-28</strong></div><div className="button-row"><button className="button primary" onClick={() => action(() => window.salon.openFolder('pending'))}>Open Pending folder ↗</button><button className="button secondary" onClick={() => setPage('setup')}>Set up Chrome</button></div><small>You choose the media. You start the upload. We handle the steps.</small></div> : <div className="page-content queue-content">
        <div className="title-row"><div><div className="eyebrow">{appointment.id === oldest?.id ? 'OLDEST APPOINTMENT · FIRST IN LINE' : 'APPOINTMENT PREVIEW'}</div><h1>{appointment.client}<span className="title-dot">.</span></h1><p className="intro">{dateLabel(appointment.date)} <span> / </span> {appointment.media.length} photos & videos</p></div><span className={`status-pill ${post?.status ?? 'draft'}`}>{statusLabel[post?.status ?? 'draft']}</span></div>
        {data.warnings.map(text => <div className="banner warning" key={text}>{text}</div>)}
        <div className="steps"><div className="step current"><b>1</b><span>Choose the moments</span></div><i/><div className={`step ${remaining === 0 && included.length ? 'current' : ''}`}><b>2</b><span>Review your post</span></div><i/><div className={`step ${post?.status === 'published' ? 'current' : ''}`}><b>3</b><span>Upload together</span></div></div>
        <div className="review-grid"><section className="review-panel"><div className="section-title"><h2>Keep the best.</h2><span>{remaining} left to review</span></div>
          <div className="media-stage" onPointerDown={event => { pointer.current = event.clientX; }} onPointerUp={event => { if (pointer.current === null) return; const delta = event.clientX - pointer.current; pointer.current = null; if (Math.abs(delta) > 85) choose(delta > 0); }} onPointerCancel={() => { pointer.current = null; }}>
            {media ? <><div className="media-top"><span>{media.kind === 'video' ? 'VIDEO' : 'PHOTO'} {Math.min(index + 1, appointment.media.length)} / {appointment.media.length}</span>{media.selected !== null && <span className={media.selected ? 'kept' : 'rejected'}>{media.selected ? '✓ INCLUDED' : '× EXCLUDED'}</span>}</div>{media.kind === 'image' ? <img src={media.url} alt={media.originalName} draggable={false} onError={event => { event.currentTarget.style.opacity = '0.2'; }}/> : <video src={media.url} controls preload="metadata" key={media.url}/>}<div className="media-name">{media.originalName}{!media.supported && <small>Convert this format before including it</small>}</div></> : <div className="empty-inline">Add photos or videos to this appointment folder.</div>}
          </div>
          <div className="media-nav"><button aria-label="Previous media" disabled={index === 0} onClick={() => setIndex(value => Math.max(0,value - 1))}>←</button><div>{appointment.media.map((file,i) => <button aria-label={`View ${file.originalName}`} title={file.originalName} key={file.name} className={`media-dot ${file.selected === true ? 'yes' : file.selected === false ? 'no' : ''} ${index === i ? 'viewing' : ''}`} onClick={() => setIndex(i)}/>)}</div><button aria-label="Next media" disabled={index >= appointment.media.length - 1} onClick={() => setIndex(value => value + 1)}>→</button></div>
          <div className="decision-row"><button className="decision exclude" disabled={locked || busy || !media} onClick={() => choose(false)}><span>×</span> Exclude <kbd>←</kbd></button><button className="undo" title="Undo last decision" disabled={locked || busy || !undo.length || undo.at(-1)?.appointment !== appointment.id} onClick={() => { const last = undo.at(-1); if (last) action(async () => { const result = await window.salon.select(last.appointment,last.name,last.selected); setUndo(items => items.slice(0,-1)); return result; }); }}>↶</button><button className="decision include" disabled={locked || busy || !media?.supported} onClick={() => choose(true)}><span>✓</span> Include <kbd>→</kbd></button></div><p className="review-hint">Swipe or use the arrow keys. Excluded files get a “deselected-” prefix.</p>
          {appointment.warnings.length > 0 && <details className="file-notes"><summary>{appointment.warnings.length} file note{appointment.warnings.length === 1 ? '' : 's'}</summary>{appointment.warnings.map(text => <p key={text}>{text}</p>)}</details>}
        </section><section className="compose-panel"><div className="section-title"><h2>Ready for the spotlight.</h2><span>{included.length} included</span></div><div className="platforms"><div className="platform instagram"><span className="platform-icon">◎</span><div><strong>Instagram</strong><small>{included.some(file => file.kind === 'video') ? 'Video post' : included.length > 1 ? 'Photo carousel' : 'Photo post'}</small></div><span className="platform-check">✓</span></div><div className="platform later"><span className="platform-icon">f</span><div><strong>Facebook</strong><small>Next milestone</small></div></div><div className="platform later"><span className="platform-icon">♪</span><div><strong>TikTok</strong><small>Next milestone</small></div></div></div>
          <fieldset className="service-picker" disabled={!canCompose}><legend>Services shown in this post</legend><div>{SERVICES.map(service => <label key={service.id}><input type="checkbox" checked={services.includes(service.id)} onChange={event => { const chosen = event.target.checked ? [...services.filter(id => id !== 'general'),service.id] : services.filter(id => id !== service.id); setServiceChoices({ ...serviceChoices,[appointment.id]:service.id === 'general' && event.target.checked ? ['general'] : chosen.length ? chosen : ['general'] }); }}/>{service.label}</label>)}</div></fieldset>
          <button className="button secondary full generate-caption" disabled={!canCompose || busy} onClick={() => { setCaptions({ ...captions,[appointment.id]:generateCaption(data.store.settings,services) }); setNotice('Caption drafted with your contact details and up to five relevant hashtags. Review the text before approving or copying.'); }}>Generate caption & hashtags</button>
          {post?.status === 'published' && <p className="published-note">This post is already live. You can draft and copy a replacement caption here, then use Edit on the existing Instagram post. Drafting here does not update Instagram.</p>}
          <label className="field caption-label">{post?.status === 'published' ? 'Replacement caption draft' : 'Caption & hashtags'} <span>{[...caption].length}/2,200</span><textarea value={caption} rows={9} disabled={!canCompose} onChange={event => setCaptions({ ...captions, [appointment.id]: event.target.value })}/></label><p className="footnote">Use only the services shown. Hashtags support discovery; they do not guarantee reach. Client names are not added automatically.</p>
          {captionIssues.map(issue => <p className="caption-issue" key={issue}>{issue}</p>)}
          <button className="button secondary full" disabled={busy || !caption.trim()} onClick={() => action(() => window.salon.copyCaption(caption),'Caption copied. Paste it into Instagram’s Edit caption field for the existing post.')}>Copy caption</button>
          <label className="consent"><input type="checkbox" checked={consent} disabled={locked} onChange={event => setConsents({ ...consents, [appointment.id]: event.target.checked })}/><span>I have permission to publish the included client photos and videos.</span></label>
          {!locked && <button className="button secondary full" disabled={busy || remaining > 0 || !included.length || !consent || captionIssues.length > 0} onClick={() => action(() => window.salon.approve(appointment.id, caption, consent, services), 'Post approved. Start upload prepares it in Chrome; you will check the caption before Share.')}>{post?.status === 'ready' ? 'Update approved post' : 'Approve Instagram post'}</button>}
          <div className="upload-box"><div className="upload-heading"><span className={`connection-dot ${data.bridge.connected ? 'online' : ''}`}/><strong>{post?.status === 'published' ? 'Instagram published' : 'You’re in control.'}</strong></div><p>{post?.status === 'published' ? 'This folder stays in Pending until Facebook and TikTok are also published in later milestones.' : 'Stay nearby during upload. If anything gets in the way, help in Chrome and continue here.'}</p>
            {!locked && <><label className="field">Instagram tab<select value={chosenTab} onChange={event => setTabId(Number(event.target.value))}><option value={0}>Select a connected tab</option>{tabs.map(tab => <option key={tab.id} value={tab.id}>{tab.title || tab.url}</option>)}</select></label><button className="button primary full" disabled={busy || post?.status !== 'ready' || !data.bridge.connected || !chosenTab || appointment.id !== oldest?.id || caption !== post.caption || consent !== post.consent || services.join(',') !== (post.services ?? ['general']).join(',') || captionIssues.length > 0} onClick={() => action(() => window.salon.start(appointment.id, chosenTab))}>Start Instagram upload <span>↗</span></button></>}
            {post && ['uploading','attention','uncertain'].includes(post.status) && <><div className="upload-progress"><span className={post.status === 'uploading' ? 'pulse' : ''}/><strong>{statusLabel[post.status]}</strong><p>{post.message}</p></div>{post.stage !== 'publish-intent' && <button className="button primary full" disabled={busy || !data.bridge.connected} onClick={() => action(() => window.salon.resume(appointment.id))}>{post.stage === 'review' ? 'Caption checked — publish' : 'I fixed it in Chrome — continue'}</button>}<details className="confirm-details"><summary>I published it manually / check a completed post</summary><p>Check that the post is live on the correct salon account, then paste its link. Confirm only after checking.</p><input aria-label="Published Instagram post URL" placeholder="https://www.instagram.com/p/…/" value={postURL} onChange={event => setPostURL(event.target.value)}/><button className="button secondary full" disabled={busy || !postURL} onClick={() => action(() => window.salon.confirm(appointment.id, postURL))}>Confirm this post is live</button></details></>}
            {!data.bridge.connected && !locked && <button className="text-button" onClick={() => setPage('setup')}>Connect Chrome to upload →</button>}{post?.url && <p className="published-link">{post.url}</p>}
          </div>
        </section></div>
        <footer><span>✦ One appointment. Beautiful content. Less daily work.</span><span>Review ahead · Upload when you’re ready</span></footer>
      </div>}
      {page === 'queue' && !appointment && data.warnings.length > 0 && <div className="page-content">{data.warnings.map(text => <div className="banner warning" key={text}>{text}</div>)}</div>}
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
