import fs from 'node:fs/promises';
import path from 'node:path';
import type { Appointment, Store, Post, ReusePost, Platform } from './types';
import { normalizeSettings } from './captions';
import { setSelection } from './library';
import { canReuse, redoBlocker, platforms, labels, keepSharedMedia } from './post';
export { locked } from './post';
export function emptyStore(): Store {
  return { version: 1, settings: { salon: '', location: '', booking: '', instagram: '' }, decisions: {}, appointments: {}, history: [] };
}
export function draft(): Post { return { status: 'draft', caption: '', approvedFiles: [], consent: false, account: '' }; }
export function recover(store: Store, reason = 'The app stopped during this upload.'): Store {
  for (const entry of Object.values(store.appointments)) {
    for (const platform of platforms) {
      const post = entry[platform];
      if (post?.status !== 'uploading') continue;
      post.status = post.stage === 'publish-intent' ? 'uncertain' : 'attention';
      post.message = `${reason} Check ${labels[platform]} before continuing.`;
    }
  }
  return store;
}
export function validPostURL(value: string, platform: Platform = 'instagram', account?: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    if (platform === 'tiktok') {
      const match = /^\/@([a-z0-9._]+)\/(?:photo|video)\/\d+\/?$/i.exec(url.pathname);
      return ['www.tiktok.com','tiktok.com','m.tiktok.com'].includes(url.hostname) && !!match && (!account || account === match[1].toLowerCase());
    }
    if (platform === 'instagram') return ['www.instagram.com','instagram.com'].includes(url.hostname) && /^\/(p|reel)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
    if (!['facebook.com','www.facebook.com','m.facebook.com'].includes(url.hostname)) return false;
    const post = /^\/([a-z0-9.]+)\/(?:posts|videos)\/(?:\d+|pfbid[a-z0-9]+)\/?$/i.exec(url.pathname);
    if (post) return !account || post[1].toLowerCase() === account || /^\d+$/.test(post[1]) !== /^\d+$/.test(account);
    if (/^\/(?:reel\/\d+|share\/[prv]\/[a-z0-9_-]+)\/?$/i.test(url.pathname)) return true;
    const param = (key: string) => url.searchParams.get(key) ?? '';
    if (/^\/(?:permalink|story)\.php$/.test(url.pathname)) {
      return /^(?:\d+|pfbid[a-z0-9]+)$/i.test(param('story_fbid')) && /^\d+$/.test(param('id')) &&
        (!account || !/^\d+$/.test(account) || account === param('id'));
    }
    if (/^\/photo(?:\.php|\/)?$/.test(url.pathname)) return /^\d+$/.test(param('fbid'));
    return /^\/watch\/?$/.test(url.pathname) && /^\d+$/.test(param('v'));
  } catch { return false; }
}

export class StateFile {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly file: string, public value: Store) {}
  static async load(root: string): Promise<StateFile> {
    const file = path.join(root, '.local', 'state.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    let value = emptyStore();
    try { value = JSON.parse(await fs.readFile(file, 'utf8')); if (value.version !== 1 || !value.appointments || !value.decisions) throw new Error('Unrecognized state file.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Cannot read .local/state.json. Keep the file for recovery; do not delete it to retry an upload.'); }
    value.settings = normalizeSettings(value.settings);
    return new StateFile(file, recover(value));
  }
  async save(): Promise<void> {
    const data = JSON.stringify(this.value, null, 2);
    this.queue = this.queue.catch(() => {}).then(async () => {
      await fs.writeFile(`${this.file}.tmp`, data, { mode: 0o600 });
      await fs.rename(`${this.file}.tmp`, this.file);
    });
    await this.queue;
  }
  async redo(root: string, appointment: Appointment, reuse?: ReusePost, platform: Platform = 'instagram'): Promise<void> {
    const { id, media } = appointment;
    const previous = this.value;
    const entry = previous.appointments[id];
    const post = entry?.[platform];
    const keepMedia = !!reuse || keepSharedMedia(entry, platform);
    const label = labels[platform];
    const next = draft();
    let message = keepMedia ? `Restarted the ${label} job with shared media.` : `Restarted the ${label} job from media review.`;
    if (reuse) {
      if (!canReuse(post) || post.status !== reuse.status || post.jobId !== reuse.jobId) {
        throw new Error('The upload changed. Check its current status before reopening it.');
      }
      if (reuse.confirmedNotLive !== true) throw new Error(`Confirm the post is no longer live on ${label} first.`);
      // Keep only the editable content. A new approval must authorize the files
      // and account, and the next upload must get a new job ID and tab.
      next.caption = post.caption;
      next.services = post.services;
      message = `Reopened the draft after you confirmed the post was not live on ${label}.`;
      if (post.url) message += ` Previous link: ${post.url}`;
    } else {
      const reason = redoBlocker(post, platform);
      if (reason) throw new Error(reason);
    }

    const existing = new Set(media.map(file => file.name));
    const excluded = keepMedia ? [] : media.filter(file => file.name !== file.originalName);
    for (const file of excluded) {
      if (file.originalName.startsWith('.') || file.originalName.startsWith('deselected-')) {
        throw new Error(`Rename ${file.name} in Pending before starting over.`);
      }
      if (existing.has(file.originalName)) {
        throw new Error(`The original name “${file.originalName}” is already in use. Resolve the conflict in Pending before starting over.`);
      }
    }

    // Reuse the no-overwrite rename used by Undo. Reverse completed moves if
    // another file conflicts or the reset cannot be persisted.
    const restored: string[] = [];
    try {
      for (const file of excluded) {
        restored.push(await setSelection(root, id, file.name, null));
      }
      const decisions = { ...previous.decisions };
      if (!keepMedia) delete decisions[id];
      this.value = {
        ...previous, decisions, history: [...previous.history],
        appointments: { ...previous.appointments, [id]: { ...(entry ?? { instagram: draft() }), [platform]: next } }
      };
      this.log(id, message);
      await this.save();
    } catch (error) {
      this.value = previous;
      const failed: string[] = [];
      for (const name of restored.reverse()) {
        try { await setSelection(root, id, name, false); }
        catch { failed.push(name); }
      }
      if (failed.length) {
        throw new Error(`Restart failed. Check ${failed.join(', ')} in Pending before continuing.`);
      }
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error('A file with the original name already exists. Resolve the filename conflict in Pending before starting over.');
      }
      throw error;
    }
  }
  log(appointment: string, message: string): void {
    this.value.history.unshift({ at: new Date().toISOString(), appointment, message });
    this.value.history = this.value.history.slice(0, 300);
  }
}
