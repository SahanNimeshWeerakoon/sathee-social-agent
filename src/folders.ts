import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFolder, safeChild, scan } from './library';
import { labels, pendingUpload, platforms, publishedPlatforms } from './post';
import type { StateFile } from './state';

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
    if (empty) warnings.push(`Skipped ${empty} ${empty === 1 ? 'folder' : 'folders'} without photos or videos.`);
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

  private archive(id: string) {
    const store = this.state.value;
    const posts = store.appointments[id];
    const published = publishedPlatforms(posts).map(key => labels[key]);
    store.completed ??= [];
    store.completed.push({ id, at: new Date().toISOString(), posts, decisions: store.decisions[id] ?? {} });
    delete store.appointments[id];
    delete store.decisions[id];
    delete store.movingToDone;
    this.errors.delete(id);
    this.state.log(id, `Moved folder to Done. Published on ${published.join(', ')}.`);
  }

  async finish(id: string) {
    const store = this.state.value;
    const posts = store.appointments[id];
    if (!publishedPlatforms(posts).length) throw new Error('Confirm a published post before moving this folder to Done.');
    if (platforms.some(key => pendingUpload(posts[key]))) {
      throw new Error('Resolve the outstanding upload before moving this folder to Done.');
    }
    const source = await this.pendingPath(id);
    const done = path.join(this.root, 'Done');
    await fs.mkdir(done, { recursive: true });
    await requireDirectory(done);
    const target = safeChild(done, id);
    const checkTarget = async () => {
      if (await statIfPresent(target)) throw new Error(`“${id}” already exists in Done. Rename the existing item in Done before retrying.`);
    };
    await checkTarget();

    // Save publication records and the intended move before touching the folder.
    // A crash after rename can then be recovered without posting again.
    store.movingToDone = id;
    try {
      await this.state.save();
      await requireDirectory(source);
      await checkTarget();
      await fs.rename(source, target);
    } catch (error) {
      delete store.movingToDone;
      await this.state.save();
      throw error;
    }
    this.archive(id);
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
    const id = store.movingToDone;
    if (id && parseFolder(id) && store.appointments[id]) {
      const source = safeChild(path.join(this.root, 'Pending'), id);
      const target = safeChild(path.join(this.root, 'Done'), id);
      if (!await statIfPresent(source) && (await statIfPresent(target))?.isDirectory()) {
        this.archive(id);
      } else {
        // The move did not complete. Keep partial publications in Pending for
        // the user to finish, and retry fully published folders below.
        delete store.movingToDone;
      }
      await this.state.save();
    }
    for (const item of (await this.queue()).appointments) await this.afterPublication(item.id);
  }
}
