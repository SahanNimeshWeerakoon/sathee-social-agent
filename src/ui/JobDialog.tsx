import React, { useLayoutEffect, useRef, useState } from 'react';
import type { Post, ReusePost, Platform } from '../types';
import { canReuse, labels, platforms, redoBlocker } from '../post';

export type JobDialogKind = 'redo' | 'confirm' | 'finish' | 'skip';

interface JobDialogProps {
  kind: JobDialogKind;
  published: Platform[];
  appointment: string;
  platform: Platform;
  keepMedia: boolean;
  post?: Post;
  onCancel(): void;
  onSubmit(url: string, reuse?: ReusePost): void;
}

export function JobDialog({ kind, appointment, published, platform, keepMedia, post, onCancel, onSubmit }: JobDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [confirmedNotLive, setConfirmedNotLive] = useState(false);
  const [startOver, setStartOver] = useState(false);
  const redo = kind === 'redo';
  const moveTo = kind === 'finish' ? 'Done' : kind === 'skip' ? 'Skipped' : undefined;
  const skipped = platforms.filter(key => !published.includes(key)).map(key => labels[key]);
  const placeholders = {
    instagram: 'https://www.instagram.com/p/…/',
    facebook: 'https://www.facebook.com/YourPage/posts/…',
    tiktok: `https://www.tiktok.com/@${post?.account || 'salon'}/photo/…`
  };
  const previous = redo && canReuse(post) ? post : undefined;
  const reuse = previous && !startOver;
  const label = labels[platform];
  const resetText = keepMedia ? `Reset the ${label} caption, services, permission and approval. The other post, shared media choices and filenames will stay as they are.` : 'Review every file again from the start. This restores excluded filenames and clears your selections, services, caption, permission and approval. Your media and activity history are kept.';

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="job-dialog" aria-labelledby="job-title" aria-describedby="job-details" onCancel={onCancel}>
    <form onSubmit={event => {
      event.preventDefault();
      onSubmit(url.trim(), previous && reuse ? { jobId: previous.jobId, status: previous.status, confirmedNotLive } : undefined);
    }}>
      <h2 id="job-title">{moveTo ? `Move this folder to ${moveTo}?` : previous ? `Redo this ${label} post?` : redo ? `Reset the ${label} draft?` : `Confirm the ${label} post is live`}</h2>
      <div id="job-details">
        <strong>{appointment}</strong>
        {moveTo ? <>
          {kind === 'skip' ? <p>Nothing will be uploaded. Any drafts and approvals for this folder will be cleared.</p> : <>
            <p>Published on {published.map(key => labels[key]).join(', ')}.</p>
            {skipped.length > 0 && <p className="dialog-warning">This finishes the folder without posting to {skipped.join(' or ')}.</p>}
          </>}
          <p>All files, including excluded media, will move together. The next oldest folder with photos or videos will open.</p>
        </> : previous ? <>
          {!redoBlocker(previous, platform) && <div className="redo-options">
            <label><input type="radio" name="redo" checked={!startOver} onChange={() => setStartOver(false)}/>Reuse photos &amp; caption</label>
            <label><input type="radio" name="redo" checked={startOver} onChange={() => setStartOver(true)}/>{keepMedia ? 'Reset draft' : 'Start from the beginning'}</label>
          </div>}
          <p>{reuse ? 'Keep your media selections, services and caption. You’ll need to approve the draft again before uploading.' : resetText}</p>
          <p className="dialog-warning">If this draft is still open in Chrome, discard it before uploading again. Nothing is posted when you reopen the job.</p>
          <label className="confirm-removed">
            <input type="checkbox" required checked={confirmedNotLive} onChange={event => setConfirmedNotLive(event.target.checked)}/>
            I checked {label} and this post is no longer live.
          </label>
        </> : <p>{redo ? resetText : platform === 'tiktok' ?
          `Open the published photo or video on ${post?.account ? '@' + post.account : 'your salon profile'} and paste its direct link. This step only records an existing post.` :
          `Check that the post is live on the correct salon account, then paste its ${label} link.`}</p>}
      </div>
      {kind === 'confirm' && published.length === platforms.length - 1 &&
        <p className="dialog-warning">This is the last platform. Confirming the post will move this folder to Done and open the next folder.</p>}
      {kind === 'confirm' && <label className="field">Published {label} post URL
        <input type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder={placeholders[platform]}/>
      </label>}
      <div className="button-row">
        <button type="button" className="button secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="button primary" disabled={redo ? !!previous && !confirmedNotLive : kind === 'confirm' && !url.trim()}>
          {moveTo ? `Move to ${moveTo}` : reuse ? 'Reopen draft' : redo ? keepMedia ? 'Reset draft' : 'Start over' : 'Confirm this post is live'}
        </button>
      </div>
    </form>
  </dialog>;
}
