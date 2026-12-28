import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFolder, safeChild, scan } from './library';
import { labels, pendingUpload, platforms, publishedPlatforms } from './post';
import type { StateFile } from './state';

type FolderDestination = 'Done' | 'Skipped';

async function statIfPresent(file: string) {
  try { return await fs.lstat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function requireDirectory(folder: string) {
  const stat = await statIfPresent(folder);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`Expected a regular folder at ${folder}. Check its location and try again.`);
  }
}

export class Folders {
  private errors = new Map<string, string>();

  constructor(private root: string, private state: StateFile) {}

  async queue() {
    const { appointments, warnings } = await scan(this.root, this.state.value.decisions);
    const items = appointments.filter(item => item.media.length > 0);
    // Finish partly posted appointments first within a date. A platform change
    // must never change the order of folders.
    const count = (id: string) => publishedPlatforms(this.state.value.appointments[id]).length;
    items.sort((a, b) => a.date.localeCompare(b.date) || count(b.id) - count(a.id) || a.id.localeCompare(b.id));
    const empty = appointments.length - items.length;
    if (empty) warnings.push(`${empty} ${empty === 1 ? 'folder in Pending has' : 'folders in Pending have'} no photos or videos.`);
    for (const item of items) {
      const error = this.errors.get(item.id);
      if (error && count(item.id) === platforms.length) warnings.push(error);
    }
    return { appointments: items, warnings };
  }

  async pendingPath(id: string) {
    if (!parseFolder(id)) throw new Error('Invalid appointment folder.');
    const pending = path.join(this.root, 'Pending');
    const folder = safeChild(pending, id);
    await requireDirectory(pending);
    await requireDirectory(folder);
    return folder;
  }

  private archive(id: string, destination: FolderDestination) {
    const store = this.state.value;
    if (destination === 'Done') {
      const posts = store.appointments[id];
      const published = publishedPlatforms(posts).map(key => labels[key]);
      store.completed ??= [];
      store.completed.push({ id, at: new Date().toISOString(), posts, decisions: store.decisions[id] ?? {} });
      this.state.log(id, `Moved folder to Done. Published on ${published.join(', ')}.`);
    } else {
      this.state.log(id, 'Moved folder to Skipped without posting.');
    }
    delete store.appointments[id];
    delete store.decisions[id];
    delete store[`movingTo${destination}`];
    this.errors.delete(id);
  }

  async finish(id: string) {
    if (!publishedPlatforms(this.state.value.appointments[id]).length) {
      throw new Error('Confirm a published post before moving this folder to Done.');
    }
    await this.move(id, 'Done');
  }

  async skip(id: string) {
    if (publishedPlatforms(this.state.value.appointments[id]).length) {
      throw new Error('This folder already has a published post. Use Move to Done instead.');
    }
    const [oldest] = (await this.queue()).appointments;
    if (!oldest || oldest.id !== id) {
      throw new Error('Only the oldest pending folder can be skipped. Refresh the queue and try again.');
    }
    await this.move(id, 'Skipped');
  }

  private async move(id: string, destination: FolderDestination) {
    const store = this.state.value;
    const posts = store.appointments[id];
    if (platforms.some(key => pendingUpload(posts?.[key]))) {
      throw new Error(`Resolve the outstanding upload before moving this folder to ${destination}.`);
    }
    const source = await this.pendingPath(id);
    const parent = path.join(this.root, destination);
    await fs.mkdir(parent, { recursive: true });
    await requireDirectory(parent);
    const target = safeChild(parent, id);
    const checkTarget = async () => {
      if (await statIfPresent(target)) throw new Error(`“${id}” already exists in ${destination}. Rename the existing item in ${destination} before retrying.`);
    };
    await checkTarget();

    // Record the intent so a crash after rename can be recovered on restart.
    const marker = `movingTo${destination}` as const;
    store[marker] = id;
    try {
      await this.state.save();
      await requireDirectory(source);
      await checkTarget();
      await fs.rename(source, target);
    } catch (error) {
      delete store[marker];
      await this.state.save();
      throw error;
    }
    this.archive(id, destination);
    await this.state.save();
  }

  async afterPublication(id: string) {
    if (publishedPlatforms(this.state.value.appointments[id]).length !== platforms.length) return;
    try { await this.finish(id); }
    catch (error) {
      // A filing error must never cause the extension to retry a live post.
      if (!this.state.value.appointments[id]) throw error;
      const message = `All posts are live for ${id}. Could not move to Done. ${(error as Error).message}`;
      this.errors.set(id, message);
      this.state.log(id, message);
      await this.state.save();
    }
  }

  async recover() {
    const store = this.state.value;
    for (const destination of ['Done', 'Skipped'] as const) {
      const marker = `movingTo${destination}` as const;
      const id = store[marker];
      // An untouched folder can be skipped before any drafts exist.
      if (!id || !parseFolder(id) || (destination === 'Done' && !store.appointments[id])) continue;
      const source = safeChild(path.join(this.root, 'Pending'), id);
      const target = safeChild(path.join(this.root, destination), id);
      if (!await statIfPresent(source) && (await statIfPresent(target))?.isDirectory()) {
        this.archive(id, destination);
      } else {
        // Keep unfinished moves in Pending. Only fully posted folders retry below.
        delete store[marker];
      }
      await this.state.save();
    }
    for (const item of (await this.queue()).appointments) await this.afterPublication(item.id);
  }
}
