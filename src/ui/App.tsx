import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Snapshot, DesktopAPI, Settings, ServiceId, ReusePost, Destination, Platform, Post } from '../types';
import { SERVICES, generateCaption, contactIssues } from '../captions';
import { activeUpload, canReuse, captionTemplate, keepSharedMedia, labels, locked as isLocked, matchesSettings, matchesTab, pendingUpload, platforms, publishedPlatforms, redoBlocker, reviewedTikTokEditor } from '../post';
import { JobDialog, type JobDialogKind } from './JobDialog';
import { tiktokProfile } from '../../chrome-extension/platforms';
import './style.css';
import './captions.css';
import './queue.css';
declare global { interface Window { salon: DesktopAPI } }
const statusLabel: Record<string,string> = { draft: 'Review needed', ready: 'Ready to upload', uploading: 'Uploading', attention: 'Needs your help', uncertain: 'Check publication', published: 'Published' };
const postLabel = (platform: Platform, post?: Post) => platform === 'tiktok' && post?.status === 'attention' && post.stage === 'review'
  ? 'Review TikTok post' : statusLabel[post?.status ?? 'draft'];
const dateLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function withoutAppointment<T>(values: Record<string, T>, id: string) {
  const next = { ...values };
  delete next[id];
  return next;
}

function App() {
  const [data, setData] = useState<Snapshot>();
  const [page, setPage] = useState<'queue'|'setup'|'history'>('queue');
  const [platform, setPlatform] = useState<Platform>('instagram');
  const [selected, setSelected] = useState('');
  const [index, setIndex] = useState(0);
  const [captions, setCaptions] = useState<Record<string,string>>({});
  const [serviceChoices, setServiceChoices] = useState<Record<string,ServiceId[]>>({});
  const [consents, setConsents] = useState<Record<string,boolean>>({});
  const [settings, setSettings] = useState<Settings>();
  const [tabId, setTabId] = useState(0);
  const [profileLookup, setProfileLookup] = useState<'idle' | 'checking' | 'finished'>('idle');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ kind: JobDialogKind; id: string }>();
  const composePanel = useRef<HTMLElement>(null);
  const [undo, setUndo] = useState<{ appointment: string; name: string; selected: boolean | null }[]>([]);
  const pointer = useRef<number | null>(null);
  const loading = useRef(false);
  const completedCount = useRef<number | undefined>(undefined);
  async function refresh() {
    if (loading.current) return;
    loading.current = true;
    try { setData(await window.salon.snapshot()); } catch (e) { setError((e as Error).message); }
    finally { loading.current = false; }
  }
  useEffect(() => { refresh(); const unsubscribe = window.salon.onChange(refresh); const timer = setInterval(refresh, 6000); return () => { unsubscribe(); clearInterval(timer); }; }, []);
  useEffect(() => {
    if (!data || settings) return;
    setSettings(data.store.settings);
    const active = activeUpload(data.store);
    if (active) {
      setSelected(active.id);
      setPlatform(active.platform);
    } else {
      const first = data.appointments[0];
      const published = first && publishedPlatforms(data.store.appointments[first.id]);
      if (published?.length) setPlatform(published[0]);
      else if (data.store.settings.facebook && !data.store.settings.instagram) setPlatform('facebook');
    }
  }, [data, settings]);
  useEffect(() => {
    if (!data) return;
    const completed = data.store.completed ?? [];
    const previous = completedCount.current;
    completedCount.current = completed.length;
    if (previous === undefined || previous >= completed.length) return;
    advanceQueue(data, completed[completed.length - 1].id, 'Done');
  }, [data]);
  function advanceQueue(snapshot: Snapshot, id: string, destination: 'Done' | 'Skipped') {
    const next = snapshot.appointments[0];
    setDialog(undefined);
    setSelected(next?.id ?? '');
    setIndex(0);
    setTabId(0);
    setError('');
    setUndo(items => items.filter(item => item.appointment !== id));
    for (const key of platforms.map(p => p + ':' + id)) {
      setCaptions(values => withoutAppointment(values, key));
      setServiceChoices(values => withoutAppointment(values, key));
      setConsents(values => withoutAppointment(values, key));
    }
    const published = next && publishedPlatforms(snapshot.store.appointments[next.id]);
    if (published?.length) setPlatform(published[0]);
    setNotice(`Moved ${id} to ${destination}. ${next ? 'Next up is ' + next.id + '.' : 'No more folders with media in Pending.'}`);
  }
  const label = labels[platform];
  const active = data && activeUpload(data.store);
  const oldest = data?.appointments[0];
  const appointment = data?.appointments.find(item => item.id === selected) ?? oldest;
  const entry = appointment && data?.store.appointments[appointment.id];
  const post = entry?.[platform];
  const published = publishedPlatforms(entry);
  const outstanding = platforms.filter(key => !published.includes(key));
  const otherActive = platforms.find(key => key !== platform && pendingUpload(entry?.[key]));
  const otherReady = platforms.find(key => key !== platform && entry?.[key]?.status === 'ready');
  const keepMedia = keepSharedMedia(entry, platform);
  const key = `${platform}:${appointment?.id}`;
  const configured = platform !== 'tiktok' ? data?.store.settings[platform] : undefined;
  const template = captionTemplate(entry, platform);
  const media = appointment?.media[Math.min(index, Math.max(0, (appointment?.media.length ?? 1) - 1))];
  const locked = isLocked(post);
  const mediaLocked = locked || !!otherActive;
  const showSkip = !!appointment && appointment.id === oldest?.id && published.length === 0;
  const redoReason = canReuse(post) ? undefined : redoBlocker(post, platform);
  const ready = post?.status === 'ready';
  const included = appointment?.media.filter(file => post?.status === 'published' ? post.approvedFiles.includes(file.originalName) : file.selected === true) ?? [];
  const mediaChoice = media && post?.status === 'published' ? included.includes(media) : media?.selected;
  const remaining = appointment?.media.filter(file => file.selected === null).length ?? 0;
  const services: ServiceId[] = appointment ? serviceChoices[key] ?? template?.services ?? ['general'] : ['general'];
  const caption = appointment ? captions[key] ?? (template?.caption || generateCaption(data!.store.settings,services)) : '';
  const canCompose = !locked || post?.status === 'published';
  const captionIssues = data ? contactIssues(data.store.settings,caption) : [];
  const consent = appointment ? consents[key] ?? post?.consent ?? false : false;
  const tabs = data?.bridge.tabs.filter(tab => platform === 'tiktok' ? tiktokProfile(tab.url) : matchesTab(platform, tab.url, configured ?? '')) ?? [];
  function switchPlatform(next: Platform, id: string) {
    if (busy || (platform === next && appointment?.id === id)) return;
    setSelected(id);
    setPlatform(next);
    setTabId(0);
    setError('');
    setNotice('');
    setIndex(0);
    composePanel.current?.scrollTo(0, 0);
  }
  const chosenTab = tabs.some(tab => tab.id === tabId) ? tabId : tabs.length === 1 ? tabs[0].id : 0;
  const tiktokAccount = tiktokProfile(tabs.find(tab => tab.id === chosenTab)?.url);
  const tiktokReady = !busy && consent && !remaining && included.length > 0;
  const tiktokReview = platform === 'tiktok' && post?.status === 'attention' && reviewedTikTokEditor(post);
  const hasHome = !!(page === 'queue' && platform === 'tiktok' && appointment && !locked && !active &&
    data?.bridge.connected && data.bridge.hasTikTokHome);
  const discoverProfile = hasHome && !tabs.length;
  useEffect(() => {
    // Only once per review. Closing the profile should not cause the extension
    // to continually reopen it on subsequent Chrome heartbeats.
    if (!hasHome) setProfileLookup('idle');
    else if (!discoverProfile) setProfileLookup('finished');
    else if (profileLookup === 'idle') {
      setProfileLookup('checking');
      void window.salon.findTikTokProfile().catch(() => setProfileLookup('finished'));
    } else if (profileLookup === 'checking') {
      const timeout = setTimeout(() => setProfileLookup('finished'), 12000);
      return () => clearTimeout(timeout);
    }
  }, [hasHome, discoverProfile, profileLookup]);
  const approved = platform !== 'tiktok' && ready && matchesSettings(platform, post, data!.store.settings) && caption === post.caption && consent === post.consent && services.join(',') === (post.services ?? ['general']).join(',');
  useEffect(() => {
    if (dialog && (dialog.id !== appointment?.id || (dialog.kind === 'confirm' && post?.status === 'published') ||
      (dialog.kind === 'skip' && (!showSkip || mediaLocked)))) {
      setDialog(undefined);
    }
  }, [dialog, appointment?.id, post?.status, showSkip, mediaLocked]);
  function tabPrompt(platform: Destination, available: number) {
    if (available) return 'Choose a tab in Chrome';
    return platform === 'facebook' ? 'Open your saved Page in Chrome' : 'Open an Instagram tab in Chrome';
  }
  async function action(fn: () => Promise<Snapshot | void>, success?: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { const result = await fn(); if (result) setData(result); if (success) setNotice(success); }
    catch (e) { setError((e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')); }
    finally { setBusy(false); }
  }
  async function choose(value: boolean) {
    if (!appointment || !media || mediaLocked || busy || (value && !media.supported)) return;
    const old = media.selected;
    const newName = value ? media.originalName : `deselected-${media.originalName}`;
    await action(async () => {
      const result = await window.salon.select(appointment.id, media.name, value, platform);
      if (old !== value) {
        setUndo(items => [...items, { appointment: appointment.id, name: newName, selected: old }]);
        clearConsent(appointment.id);
      }
      setIndex(current => Math.min(current + 1, appointment.media.length - 1));
      return result;
    });
  }
  function clearConsent(id: string) {
    setConsents(values => platforms.reduce((next, key) => withoutAppointment(next, key + ':' + id), values));
  }
  function redo(id: string, reuse?: ReusePost) {
    action(async () => {
      const result = await window.salon.redo(id, reuse, platform);
      setSelected(id);
      setIndex(0);
      setTabId(0);
      setUndo(items => items.filter(item => item.appointment !== id));
      if (!reuse) {
        setCaptions(values => withoutAppointment(values, key));
        setServiceChoices(values => withoutAppointment(values, key));
      }
      setConsents(values => withoutAppointment(values, key));
      composePanel.current?.scrollTo(0, 0);
      return result;
    }, reuse ? 'Draft reopened. Review your media and caption, confirm client permission and approve again.' : keepMedia ? `${label} draft reset. Shared media kept.` : 'Job restarted. Review the files from the beginning.');
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (dialog || ['INPUT','TEXTAREA','SELECT','VIDEO'].includes(target.tagName) || target.isContentEditable || page !== 'queue') return;
      if (event.key === 'ArrowRight') { event.preventDefault(); choose(true); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); choose(false); }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  if (!data) return <main className="loading"><div className="brand-mark">S</div><h1>Opening your studio…</h1>{error && <p role="alert">{error}</p>}</main>;
  const caughtUp = !appointment && (data.store.completed?.length || data.store.history.length);
  const openPending = <button className="button ghost" onClick={() => action(() => window.salon.openFolder('pending'))}>＋ Open Pending</button>;
  const copyCaption = <button className="button secondary"
    disabled={busy || !caption.trim()} onClick={() => action(() => window.salon.copyCaption(caption), 'Caption copied.')}>Copy caption</button>;
  const finishFolder = appointment && published.length > 0 && <button className="button primary finish-folder"
    disabled={busy || active?.id === appointment.id} title={active?.id === appointment.id ? 'Resolve the current upload first.' : 'Move this entire folder from Pending to Done'}
    onClick={() => setDialog({ kind: 'finish', id: appointment.id })}>Move to Done <span aria-hidden="true">→</span></button>;
  return <div className="app" data-app-ready>
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">S<span>✦</span></div><div>Social Studio<small>YOUR SALON, IN THE SPOTLIGHT</small></div></div>
      <nav><button className={page === 'queue' ? 'nav active' : 'nav'} onClick={() => setPage('queue')}><span>▧</span> Content queue <b>{data.appointments.length}</b></button><button className={page === 'history' ? 'nav active' : 'nav'} onClick={() => setPage('history')}><span>◷</span> Activity</button><button className={page === 'setup' ? 'nav active' : 'nav'} onClick={() => setPage('setup')}><span>⚙</span> Setup</button>
        <button className="nav" onClick={() => action(() => window.salon.openFolder('done'))}><span>✓</span> Open Done</button>
        <button className="nav" onClick={() => action(() => window.salon.openFolder('skipped'))}><span>↷</span> Open Skipped</button></nav>
      <div className="side-label">APPOINTMENTS <button title="Refresh folders" onClick={refresh}>↻</button></div>
      <div className="appointment-list">{data.appointments.length === 0 ? <p className="side-empty">Your next transformation starts with a folder.</p> : data.appointments.map(item => {
        const posts = data.store.appointments[item.id];
        const count = publishedPlatforms(posts).length;
        const status = posts?.[platform]?.status ?? 'draft';
        return <button key={item.id} className={`appointment ${appointment?.id === item.id ? 'current' : ''}`} onClick={() => { setSelected(item.id); setIndex(0); setPage('queue'); }}><span className={`dot ${status}`}/><div><strong>{item.client}</strong><small>{dateLabel(item.date)} · {count ? count + '/3 posted' : item.media.length + ' items'}</small></div>{item.id === oldest?.id && <span className="oldest">NEXT</span>}</button>;
      })}</div>
      <div className="sidebar-bottom"><span className={`connection-dot ${data.bridge.connected ? 'online' : ''}`}/><div>{data.bridge.connected ? 'Chrome connected' : 'Connect your Chrome'}<small>{data.bridge.connected ? 'Ready when you are' : 'Finish the one-time setup'}</small></div><button onClick={() => setPage('setup')} title="Connection setup">↗</button></div>
    </aside>
    <div className={page === 'queue' && appointment ? 'workspace has-appointment' : 'workspace'}>
      {(page !== 'queue' || !appointment) && <header><span>YOUR DAILY CONTENT DESK</span><div className="header-right"><span className="version">INSTAGRAM · FACEBOOK · TIKTOK</span>{openPending}</div></header>}
      {error && <div className="banner error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}{notice && <div className="banner success" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
      {page === 'setup' ? <div className="page-content"><div className="eyebrow">A LITTLE SETUP. A LOT LESS WORK.</div><h1>Make it yours.</h1><p className="intro">Connect your salon and the Chrome tabs you already use.</p>
        <div className="setup-grid"><section className="panel"><h2>01 <span>Salon details</span></h2><p>Save the details for each account you use. Leave unused accounts blank.</p>{settings && <form onSubmit={event => { event.preventDefault(); action(async () => {
            const saved = await window.salon.saveSettings(settings);
            setSettings(saved.store.settings);
            return saved;
          }, 'Salon details saved.'); }}>
          {([['salon','Salon name','e.g. Sathee Hair and Bridal Studio'],['location','Town or area','e.g. Battaramulla Koswatta'],['phone','Booking phone number','e.g. +94 71 261 0012'],['address','Full street address','Enter the address customers should visit'],['booking','Booking call to action','e.g. Call or message us to book your appointment.'],['brandHashtag','Your salon hashtag','e.g. #SatheeHairAndBridalStudio'],['localHashtags','Local hashtags (up to two)','e.g. #Battaramulla #Koswatta'],['instagram','Instagram username','Your username, without @'],['facebook','Facebook Page URL, username or ID','https://www.facebook.com/YourSalon'],['facebookName','Facebook Page display name','Exact name shown in Create post']] as const).map(([key,label,placeholder]) => <label className="field" key={key}>{label}<input value={settings[key] ?? ''} placeholder={placeholder} maxLength={300} onChange={event => setSettings({ ...settings, [key]: event.target.value })}/></label>)}<p className="footnote">Captions use your full address when supplied, otherwise your town or area. Choose services per appointment so hashtags match the actual work.</p><button className="button primary" disabled={busy}>Save details</button></form>}</section>
        <section className="panel"><h2>02 <span>Connect Chrome</span></h2><ol className="instructions"><li>Open <strong>chrome://extensions</strong> in your Chrome profile and enable <strong>Developer mode</strong>.</li><li>Click <strong>Load unpacked</strong> and select the extension folder below.</li><li>Open the <strong>Salon Social Studio</strong> extension. Paste the pairing code, then click <strong>Connect</strong>.</li><li>Open Instagram, your Facebook Page timeline, TikTok Home or your own TikTok profile in English.</li></ol><div className="path">{data.extensionPath}</div><div className="button-row"><button className="button secondary" onClick={() => action(() => window.salon.openFolder('extension'))}>Open extension folder</button><button className="button primary" onClick={() => action(() => window.salon.copyPairingCode(), 'Pairing code copied. Paste it in the Chrome extension. Keep it private.')}>Copy pairing code</button></div><p className="footnote">Already paired? Reload the extension and allow access to the platforms you use. Chrome shows a debugging banner while the app selects approved files and fills the post.</p><div className="connection-card"><span className={`connection-dot ${data.bridge.connected ? 'online' : ''}`}/>{data.bridge.connected ? `${data.bridge.tabs.length} social media tabs connected` : 'Waiting for your extension'}</div></section></div>
        <section className="panel compact"><h2>03 <span>Add your first appointment</span></h2><p>Create a folder in Pending named <code>Client name - YYYY-MM-DD</code>, such as <code>Client 001 - 2024-11-28</code>. Copy in your photos and videos, wait for copying to finish, then open Content queue. Choose up to 10 JPG/PNG photos or one edited MP4 video.</p><p>Your media stays on this computer until you click Start upload. Only the selected platform receives the included files.</p></section>
      </div> : page === 'history' ? <div className="page-content"><div className="eyebrow">EVERY STEP, ACCOUNTED FOR</div><h1>Your activity.</h1><p className="intro">Approvals, uploads, and moments that need your attention.</p><section className="panel">{data.store.history.length ? data.store.history.map((entry, i) => <div className="history" key={`${entry.at}-${i}`}><time>{new Date(entry.at).toLocaleString()}</time><div><strong>{entry.appointment}</strong><p>{entry.message}</p></div></div>) : <div className="empty-inline">No uploads yet. Your first post will start the story.</div>}</section></div> : caughtUp ? <div className="empty-state">
        <div className="empty-art">✓</div>
        <div className="eyebrow">CONTENT QUEUE</div>
        <h1>All caught up.</h1>
        <p>No folders with photos or videos are waiting in Pending.</p>
        <div className="button-row">
          {openPending}
          <button className="button secondary" onClick={() => action(() => window.salon.openFolder('skipped'))}>Open Skipped</button>
          <button className="button primary" onClick={() => action(() => window.salon.openFolder('done'))}>Open Done</button>
        </div>
      </div> : !appointment ? <div className="empty-state"><div className="empty-art">▧<span>✦</span></div><div className="eyebrow">FROM CAMERA ROLL TO CLIENT BOOKINGS</div><h1>Beautiful work deserves<br/>to be seen.</h1><p>Add an appointment folder to Pending.<br/>We’ll bring the oldest appointment here for review.</p><div className="folder-example">Pending / <strong>Client 001 - 2024-11-28</strong></div><div className="button-row"><button className="button primary" onClick={() => action(() => window.salon.openFolder('pending'))}>Open Pending folder ↗</button><button className="button secondary" onClick={() => setPage('setup')}>Set up Chrome</button></div><small>You choose the media. You start the upload. We handle the steps.</small></div> : <div className="page-content queue-content">
        <div className="title-row">
          <div className="job-title">
            <div className="eyebrow">{appointment.id === oldest?.id ? 'NEXT IN LINE' : 'APPOINTMENT'} · {dateLabel(appointment.date)} · {appointment.media.length} {appointment.media.length === 1 ? 'item' : 'items'}</div>
            <h1 title={appointment.client}>{appointment.client}<span className="title-dot">.</span></h1>
          </div>
          <span className={`status-pill ${post?.status ?? 'draft'}`}>{postLabel(platform, post)}</span>
          <button className="button secondary redo-job" disabled={busy || !!redoReason} title={redoReason ?? (canReuse(post) ? 'Reopen this post if it is no longer live' : keepMedia ? 'Reset draft and keep shared media' : 'Restart from the first file')}
            onClick={() => setDialog({ kind: 'redo', id: appointment.id })}>
            <span aria-hidden="true">↻</span> Redo job
          </button>
          {showSkip && <button className="button secondary skip-folder" disabled={busy || mediaLocked}
            title={mediaLocked ? 'Resolve the current upload first.' : 'Move this entire folder to Skipped without posting'}
            onClick={() => setDialog({ kind: 'skip', id: appointment.id })}>Skip folder</button>}
          {published.length > 0 && post?.status !== 'published' ? finishFolder : openPending}
        </div>
        {data.warnings.length > 0 && <div className="queue-warnings">{data.warnings.map(text => <div className="banner warning" key={text}>{text}</div>)}</div>}
        <div className="review-grid" key={key}>
          <section className="review-panel">
            <div className="section-title"><h2>{locked ? 'Post media' : 'Choose media'}</h2><span>{locked ? `${included.length} included` : `${remaining} left to review`}</span></div>
            <div className="media-stage" onPointerDown={event => { pointer.current = event.clientX; }} onPointerUp={event => {
              if (pointer.current === null) return;
              const delta = event.clientX - pointer.current;
              pointer.current = null;
              if (Math.abs(delta) > 85) choose(delta > 0);
            }} onPointerCancel={() => { pointer.current = null; }}>
              {media ? <>
                <div className="media-top">
                  <span>{media.kind === 'video' ? 'VIDEO' : 'PHOTO'} {Math.min(index + 1, appointment.media.length)} / {appointment.media.length}</span>
                  {mediaChoice !== null && <span className={mediaChoice ? 'kept' : 'rejected'}>{mediaChoice ? '✓ INCLUDED' : '× EXCLUDED'}</span>}
                </div>
                {media.kind === 'image'
                  ? <img key={media.url} src={media.url} alt={media.originalName} draggable={false} onError={event => { event.currentTarget.style.opacity = '0.2'; }}/>
                  : <video src={media.url} controls preload="metadata" key={media.url}/>}
                <div className="media-name">{media.originalName}{!media.supported && <small>Convert this format before including it</small>}</div>
              </> : <div className="empty-inline">Add photos or videos to this appointment folder.</div>}
            </div>
            <div className="media-nav">
              <button aria-label="Previous media" disabled={index === 0} onClick={() => setIndex(value => Math.max(0, value - 1))}>←</button>
              <div>{appointment.media.map((file, i) =>
                <button aria-label={`View ${file.originalName}`} title={file.originalName} key={file.name} aria-current={index === i}
                  className={`media-dot ${included.includes(file) ? 'yes' : file.selected === false || post?.status === 'published' ? 'no' : ''} ${index === i ? 'viewing' : ''}`} onClick={() => setIndex(i)}/>
              )}</div>
              <button aria-label="Next media" disabled={index >= appointment.media.length - 1} onClick={() => setIndex(value => value + 1)}>→</button>
            </div>
            {appointment.warnings.length > 0 && <details className="file-notes">
              <summary>{appointment.warnings.length} file note{appointment.warnings.length === 1 ? '' : 's'}</summary>
              {appointment.warnings.map(text => <p key={text}>{text}</p>)}
            </details>}
          </section>
          <section className="compose-panel" ref={composePanel} aria-label="Post details">
            <div className="section-title"><h2>Review your post</h2><span>{included.some(file => file.kind === 'video') ? 'Video post' : `${included.length} ${included.length === 1 ? 'photo' : 'photos'}`}</span></div>
            <div className="platforms" role="group" aria-label="Publishing platform">
              {platforms.map(option => <button key={option} type="button" className={`platform ${option}`}
                aria-pressed={option === platform} disabled={busy} onClick={() => switchPlatform(option, appointment.id)}>
                <span aria-hidden="true" className="platform-icon">{option === 'instagram' ? '◎' : option === 'facebook' ? 'f' : '♪'}</span>
                <span><strong>{labels[option]}</strong><small>{postLabel(option, entry?.[option])}</small></span>
                {platform === option && <span aria-hidden="true" className="platform-check">✓</span>}
              </button>)}
            </div>
            <fieldset className="service-picker" disabled={!canCompose}>
              <legend>Services shown in this post</legend>
              <div>{SERVICES.map(service => <label key={service.id}>
                <input type="checkbox" checked={services.includes(service.id)} onChange={event => {
                  const chosen = event.target.checked ? [...services.filter(id => id !== 'general'), service.id] : services.filter(id => id !== service.id);
                  setServiceChoices({ ...serviceChoices, [key]: service.id === 'general' && event.target.checked ? ['general'] : chosen.length ? chosen : ['general'] });
                }}/>{service.label}
              </label>)}</div>
            </fieldset>
            <div className="caption-actions">
              {platform === 'tiktok' && !locked && <button className="button secondary" disabled={busy} onClick={() => action(() => window.salon.openAppointment(appointment.id))}>Open media folder</button>}
              {canCompose && <button className="button secondary" disabled={busy} onClick={() => {
                setCaptions({ ...captions, [key]: generateCaption(data.store.settings, services) });
                setNotice('Caption drafted. Review the text and contact details before approving or copying.');
              }}>Generate caption & hashtags</button>}
              {copyCaption}
            </div>
            <label className="field caption-label">{post?.status === 'published' ? 'Replacement caption draft' : 'Caption & hashtags'}
              <span>{[...caption].length}/2,200</span>
              <textarea value={caption} rows={9} readOnly={!canCompose} onChange={event => setCaptions({ ...captions, [key]: event.target.value })}/>
            </label>
            {captionIssues.map(issue => <p className="caption-issue" key={issue}>{issue}</p>)}
            {canCompose && <p className="footnote">Use only the services shown. Client names are not added automatically.</p>}
          </section>
        </div>

        <div className="queue-actions" role="group" aria-label="Job actions">
          {!locked ? <>
            <div className="media-actions">
              <div className="decision-row">
                <button className="decision exclude" disabled={busy || mediaLocked || !media} onClick={() => choose(false)} aria-keyshortcuts="ArrowLeft">
                  <span aria-hidden="true">×</span> Exclude <kbd aria-hidden="true">←</kbd>
                </button>
                <button className="button secondary undo" title="Undo last decision" disabled={busy || mediaLocked || undo.at(-1)?.appointment !== appointment.id} onClick={() => {
                  const last = undo.at(-1);
                  if (last) action(async () => {
                    const result = await window.salon.select(last.appointment, last.name, last.selected, platform);
                    setUndo(items => items.slice(0, -1));
                    clearConsent(last.appointment);
                    setIndex(Math.max(0, appointment.media.findIndex(file => file.name === last.name)));
                    return result;
                  });
                }}><span aria-hidden="true">↶</span> Undo</button>
                <button className="decision include" disabled={busy || mediaLocked || !media?.supported} onClick={() => choose(true)} aria-keyshortcuts="ArrowRight">
                  <span aria-hidden="true">✓</span> Include <kbd aria-hidden="true">→</kbd>
                </button>
              </div>
              <p className="review-hint">{otherActive ? `Finish the ${labels[otherActive]} upload before editing shared media.` :
                otherReady ? 'Changing shared media resets all pending approvals.' :
                'Swipe or use the arrow keys. Media choices apply to all platforms.'}</p>
            </div>
            <div className="post-actions">
              <label className="consent">
                <input type="checkbox" checked={consent} onChange={event => setConsents({ ...consents, [key]: event.target.checked })}/>
                <span>I have client permission to publish this media on {label}.</span>
              </label>
              {platform === 'tiktok' ? <>
                {tabs.length > 1 && <label className="field tab-picker">TikTok profile
                  <select value={chosenTab} onChange={event => setTabId(Number(event.target.value))}>
                    <option value={0}>Choose your salon profile</option>
                    {tabs.map(tab => <option key={tab.id} value={tab.id}>@{tiktokProfile(tab.url)}</option>)}
                  </select>
                </label>}
                <p className="manual-tip" role="status">{!data.bridge.connected ? 'Connect Chrome to upload, or record a post that’s already live.' :
                  discoverProfile && profileLookup !== 'finished' ? 'Checking the signed-in TikTok profile in Chrome…' :
                  discoverProfile ? <>Check that you’re signed in to the salon account in Chrome. <button className="text-button" onClick={() => setProfileLookup('idle')}>Find profile again</button></> :
                  !tabs.length ? 'Open TikTok Home in Chrome or open your salon profile with Edit profile visible.' :
                  tiktokAccount ? `Post publicly to @${tiktokAccount} now with a random For You sound and the Your brand disclosure.` :
                  'Select your profile to prepare a post in TikTok Studio.'}</p>
                <div className="post-buttons">
                  <button className="button secondary confirm-tiktok" disabled={!tiktokReady || !!active}
                    onClick={() => setDialog({ kind: 'confirm', id: appointment.id })}>Record live link</button>
                  {active ? <button className="button secondary" onClick={() => switchPlatform(active.platform, active.id)}>View {labels[active.platform]} upload</button> :
                  <button className="button primary start-tiktok"
                    disabled={!tiktokReady || !data.bridge.connected || !tiktokAccount || captionIssues.length > 0 || appointment.id !== oldest?.id}
                    title={appointment.id !== oldest?.id ? 'Finish or skip the oldest appointment first.' : undefined}
                    onClick={() => action(() => window.salon.startTikTok(appointment.id, {
                      account: tiktokAccount!, tabId: chosenTab, caption, consent, services,
                      media: included.map(({ name, size, modified }) => ({ name, size, modified }))
                    }))}>Publish on TikTok ↗</button>}
                </div>
              </> : <>
              {ready && data.bridge.connected && platform === 'facebook' && !tabs.length &&
                <p className="caption-issue">Open the timeline for {data.store.settings.facebookName} in Chrome. Reload the extension if you just updated it.</p>}
              {ready && data.bridge.connected && <label className="field tab-picker">{label} tab
                <select value={chosenTab} onChange={event => setTabId(Number(event.target.value))}>
                  <option value={0}>{tabPrompt(platform, tabs.length)}</option>
                  {tabs.map(tab => <option key={tab.id} value={tab.id}>{tab.title || tab.url}</option>)}
                </select>
              </label>}
              <div className="post-buttons">
                {!configured ? <button className="button primary" onClick={() => setPage('setup')}>Set up {label} {platform === 'facebook' ? 'Page' : 'account'}</button> :
                  <button className={`button ${approved ? 'secondary' : 'primary'}`}
                  disabled={busy || remaining > 0 || !included.length || !consent || captionIssues.length > 0}
                  onClick={() => action(() => window.salon.approve(appointment.id, caption, consent, services, platform), `${label} post approved. Start upload prepares it in Chrome for your final check.`)}>
                  {ready ? 'Update approval' : `Approve ${label} post`}
                </button>}
                {active ? <button className="button secondary" onClick={() => switchPlatform(active.platform, active.id)}>View {labels[active.platform]} upload</button> :
                ready && configured && (data.bridge.connected
                  ? <button className={`button ${approved ? 'primary' : 'secondary'}`}
                      title={appointment.id !== oldest?.id ? 'Finish or skip the oldest appointment first.' : undefined}
                      disabled={busy || !approved || !chosenTab || appointment.id !== oldest?.id || captionIssues.length > 0 || remaining > 0}
                      onClick={() => { setSelected(appointment.id); action(() => window.salon.start(appointment.id, chosenTab, platform)); }}>Start {label} upload <span aria-hidden="true">↗</span></button>
                  : <button className="button primary" onClick={() => setPage('setup')}>Connect Chrome to upload</button>)}
              </div>
              </>}
            </div>
          </> : post?.status === 'published' ? <div className="folder-actions">
            <div className="folder-status" role="status">
              <strong>Published on {label}</strong>
              <p>{published.length} of {platforms.length} platforms posted</p>
              {post.url && <p className="published-link" title={post.url}>{post.url}</p>}
            </div>
            <div className="folder-buttons">
              {outstanding.map(key => <button className="button secondary continue-platform" key={key}
                disabled={busy} onClick={() => switchPlatform(key, appointment.id)}>Continue on {labels[key]}</button>)}
              {finishFolder}
            </div>
          </div> : post && <>
            <div className="upload-progress" role="status">
              <strong>{post.status === 'uploading' && <span className="pulse"/>}{label} · {postLabel(platform, post)}</strong>
              <p>{tiktokReview
                ? <>{!post.message?.startsWith('Sound selected · ') && post.message} Publish the open draft to @{post.account} with “{tiktokReview.sound}”, Everyone and Your brand.</>
                : platform === 'tiktok' && post.status === 'uncertain'
                ? <>{post.message} Check @{post.account} before posting again. Once live, record the link here.</>
                : post.status === 'uncertain'
                ? 'Check the salon profile in a new tab. If the post is live, use Confirm live post and paste its link.'
                : post.message}</p>
            </div>
            <div className="upload-actions">
                  {platform === 'tiktok' && post.status === 'attention' && post.stage === 'sound'
                    ? <button className="button secondary" disabled={busy || !data.bridge.connected}
                        title="Close the Sounds panel and leave the original TikTok Studio editor selected in Chrome."
                        onClick={() => action(() => window.salon.resume(appointment.id, 'tiktok', 'sound'))}>Retry sound</button>
                    : platform === 'tiktok' && !tiktokReview && <button className="button secondary" disabled={busy} onClick={() => action(() => window.salon.openAppointment(appointment.id))}>Open media folder</button>}
                  <button className={platform === 'tiktok' ? `button ${tiktokReview ? 'secondary' : 'primary'} confirm-tiktok` : 'button secondary'} disabled={busy || (platform === 'tiktok' && post.status === 'uploading')} onClick={() => setDialog({ kind: 'confirm', id: appointment.id })}>{platform === 'tiktok' ? 'Record live link' : 'Confirm live post'}</button>
                  {tiktokReview && <button className="button primary publish-tiktok" disabled={busy || !data.bridge.connected || !post.consent}
                    onClick={() => action(() => window.salon.resume(appointment.id, 'tiktok', 'review'))}>Publish on TikTok ↗</button>}
                  {platform !== 'tiktok' && post.status === 'attention' && post.stage && post.stage !== 'publish-intent' &&
                    <button className="button primary" disabled={busy || !data.bridge.connected} onClick={() => action(() => window.salon.resume(appointment.id, platform, post.stage!))}>
                      {post.stage === 'review' ? 'Caption checked — publish' :
                        post.stage === 'review-next' ? 'Caption checked — next' :
                        post.stage === 'settings' ? 'Settings checked — publish' : 'I fixed it in Chrome — continue'}
                    </button>}
            </div>
          </>}
        </div>
        {dialog?.id === appointment.id && <JobDialog key={post?.jobId + '-' + post?.status} kind={dialog.kind} published={published} platform={platform} keepMedia={keepMedia} appointment={dialog.id} post={post}
          onCancel={() => setDialog(undefined)} onSubmit={(url, reuse) => {
            setDialog(undefined);
            if (dialog.kind === 'redo') redo(dialog.id, reuse);
            else if (dialog.kind === 'finish') action(() => window.salon.finishFolder(dialog.id));
            else if (dialog.kind === 'skip') action(async () => {
              const result = await window.salon.skipFolder(dialog.id);
              advanceQueue(result, dialog.id, 'Skipped');
              return result;
            });
            else if (platform === 'tiktok') action(() => window.salon.confirmTikTok(dialog.id, url, caption, consent, services));
            else action(() => window.salon.confirm(dialog.id, url, platform));
          }}/>}
      </div>}
      {page === 'queue' && !appointment && data.warnings.length > 0 && <div className="page-content">{data.warnings.map(text => <div className="banner warning" key={text}>{text}</div>)}</div>}
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
