import fs from 'node:fs/promises';
import path from 'node:path';
import type { Store, Post } from './types';
import { normalizeSettings } from './captions';
export function emptyStore(): Store {
  return { version: 1, settings: { salon: '', location: '', booking: '', instagram: '' }, decisions: {}, appointments: {}, history: [] };
}
export function draft(): Post { return { status: 'draft', caption: '', approvedFiles: [], consent: false, account: '' }; }
export function locked(post?: Post): boolean { return !!post && ['uploading','attention','uncertain','published'].includes(post.status); }
export function recover(store: Store): Store {
  for (const entry of Object.values(store.appointments)) {
    const post = entry.instagram;
    if (post.status === 'uploading') {
      post.status = post.stage === 'publish-intent' ? 'uncertain' : 'attention';
      post.message = 'The app stopped during this upload. Check Instagram before continuing.';
    }
  }
  return store;
}
export function validPostURL(value: string): boolean {
  try { const url = new URL(value); return url.protocol === 'https:' && ['www.instagram.com','instagram.com'].includes(url.hostname) && !url.username && !url.password && /^\/(p|reel)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname); } catch { return false; }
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
  log(appointment: string, message: string): void {
    this.value.history.unshift({ at: new Date().toISOString(), appointment, message });
    this.value.history = this.value.history.slice(0, 300);
  }
}
