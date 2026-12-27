import fs from 'node:fs/promises';
import path from 'node:path';
import type { Appointment, Media } from './types';

export function parseFolder(name: string): { date: string; client: string } | null {
  const match = /^(.+) - (\d{4}-\d{2}-\d{2})$/.exec(name);
  if (!match || !match[1].trim()) return null;
  const date = new Date(`${match[2]}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[2]) return null;
  return { date: match[2], client: match[1].trim() };
}

export function safeChild(root: string, name: string): string {
  if (!name || name === '.' || name === '..' || /[\\/:\0]/.test(name)) throw new Error('Invalid file or folder name.');
  const result = path.resolve(root, name);
  if (path.dirname(result) !== path.resolve(root)) throw new Error('Path is outside the media library.');
  return result;
}

export async function plainFile(file: string): Promise<void> {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Only ordinary files inside Pending are supported.');
}

export async function scan(root: string, decisions: Record<string, Record<string, boolean>> = {}): Promise<{ appointments: Appointment[]; warnings: string[] }> {
  const pending = path.join(root, 'Pending');
  const warnings: string[] = [];
  const appointments: Appointment[] = [];
  let looseItems = 0;
  for (const entry of await fs.readdir(pending, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() || entry.isSymbolicLink()) { looseItems++; continue; }
    const parsed = parseFolder(entry.name);
    if (!parsed) { warnings.push(`Rename ${entry.name} to Client name - YYYY-MM-DD.`); continue; }
    const folder = safeChild(pending, entry.name);
    const media: Media[] = [];
    const notes: string[] = [];
    for (const file of await fs.readdir(folder, { withFileTypes: true })) {
      if (file.name.startsWith('.')) continue;
      if (!file.isFile() || file.isSymbolicLink()) { notes.push(`Ignored ${file.name}: nested folders and links are not supported.`); continue; }
      const ext = path.extname(file.name).toLowerCase();
      const kind = ['.jpg','.jpeg','.png','.webp','.heic','.heif'].includes(ext) ? 'image' : ['.mp4','.mov','.m4v','.webm'].includes(ext) ? 'video' : null;
      if (!kind) continue;
      const stat = await fs.stat(safeChild(folder, file.name));
      const rejected = file.name.startsWith('deselected-');
      const originalName = rejected ? file.name.slice('deselected-'.length) : file.name;
      const supported = ['.jpg','.jpeg','.png','.mp4'].includes(ext);
      const selected = rejected ? false : (decisions[entry.name]?.[file.name] ?? null);
      if (!supported) notes.push(`${file.name}: review is available when your system supports this format. Convert to JPG/PNG or MP4 before uploading.`);
      if (Date.now() - stat.mtimeMs < 5000) notes.push(`${file.name}: recently changed. Wait until copying finishes, then refresh.`);
      media.push({ name: file.name, originalName, kind, supported, selected, size: stat.size, modified: stat.mtimeMs, url: `salon-media://library/${encodeURIComponent(entry.name)}/${encodeURIComponent(file.name)}` });
    }
    media.sort((a,b) => a.originalName.localeCompare(b.originalName));
    if (!media.length) notes.push('No photos or videos found.');
    appointments.push({ id: entry.name, ...parsed, media, warnings: notes });
  }
  appointments.sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (looseItems) warnings.push(`${looseItems} item${looseItems === 1 ? ' is' : 's are'} directly inside Pending. Put photos and videos inside Client name - YYYY-MM-DD folders to review them.`);
  return { appointments, warnings };
}

export async function setSelection(root: string, appointment: string, filename: string, selected: boolean | null): Promise<string> {
  if (!parseFolder(appointment)) throw new Error('Invalid appointment folder.');
  const folder = safeChild(path.join(root, 'Pending'), appointment);
  const folderStat = await fs.lstat(folder);
  if (!folderStat.isDirectory() || folderStat.isSymbolicLink()) throw new Error('Invalid appointment directory.');
  const source = safeChild(folder, filename);
  await plainFile(source);
  const original = filename.startsWith('deselected-') ? filename.slice(11) : filename;
  const targetName = selected !== false ? original : `deselected-${original}`;
  const target = safeChild(folder, targetName);
  if (source !== target) {
    // Link first prevents overwriting an existing file even if another program creates it concurrently.
    await fs.link(source, target);
    try { await fs.unlink(source); }
    catch (error) {
      // A file in use can prevent removal on Windows. Undo the new link.
      await fs.unlink(target);
      throw error;
    }
  }
  return targetName;
}

export async function validateUpload(root: string, appointment: Appointment, names: string[]): Promise<void> {
  if (!names.length) throw new Error('Include at least one photo or video.');
  if (names.length > 10) throw new Error('Choose up to 10 photos per post.');
  const selected = names.map(name => appointment.media.find(item => item.name === name));
  if (selected.some(item => !item || !item.supported || item.selected !== true)) throw new Error('Review the selected files and convert unsupported formats first.');
  const videos = selected.filter(item => item?.kind === 'video');
  if (videos.length && names.length !== 1) throw new Error('For this milestone choose photos, or one MP4 video. Mixed-media editing comes later.');
  for (const name of names) {
    const folder = safeChild(path.join(root, 'Pending'), appointment.id);
    const stat = await fs.lstat(safeChild(folder, name));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) throw new Error(`${name} is empty or unavailable.`);
    if (Date.now() - stat.mtimeMs < 5000) throw new Error('Files are still arriving. Wait until copying finishes, then try again.');
  }
}
