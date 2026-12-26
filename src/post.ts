import type { Destination, FolderPosts, Platform, Post, Settings, Store } from './types';
import { facebookPage, tabPlatform, tiktokProfile } from '../chrome-extension/platforms';

export const destinations = ['instagram', 'facebook'] as const;
export const platforms = [...destinations, 'tiktok'] as const;
export const labels = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };

export function reviewedTikTokEditor(post: Post) {
  if (post.stage !== 'review') return;
  if (post.tiktokEditor) return post.tiktokEditor;
  // 0.3.4 saved the selected title only in its review message.
  const legacy = /^Sound selected · (.+)\. Check @([\w.]+), preview the sound /.exec(post.message ?? '');
  if (legacy && legacy[2] === post.account) return { sound: legacy[1] };
}

export function platformFor(value: unknown): Platform {
  return value === 'tiktok' ? value : destination(value);
}
export function publishedPlatforms(posts?: FolderPosts) {
  return platforms.filter(platform => posts?.[platform]?.status === 'published');
}
export function keepSharedMedia(posts: FolderPosts | undefined, current: Platform) {
  return platforms.some(key => key !== current && posts?.[key] && posts[key]?.status !== 'draft');
}
export function captionTemplate(posts: FolderPosts | undefined, current: Platform) {
  if (!posts || posts[current]?.caption) return posts?.[current];
  const published = publishedPlatforms(posts).map(key => posts[key]!)
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  return published[0] ?? platforms.map(key => posts[key]).find(post => post?.status === 'ready');
}

export function destination(value: unknown = 'instagram'): Destination {
  if (value !== 'instagram' && value !== 'facebook') throw new Error('Unsupported upload platform.');
  return value;
}

export function pageIdentifier(input: string): string {
  const value = input.trim().replace(/^@/, '');
  if (!value) return '';
  const url = /^(?:www\.)?facebook\.com\//i.test(value) ? `https://${value}` : value;
  const page = facebookPage(/^[a-z0-9.]+$/i.test(url) ? `https://www.facebook.com/${url}` : url);
  if (!page) throw new Error('Enter the Facebook Page username, numeric ID or full Facebook Page URL.');
  return page;
}

export function matchesTab(platform: Platform, url: string, account: string): boolean {
  if (platform === 'tiktok') return !!account && tiktokProfile(url) === account;
  return tabPlatform(url) === platform && (platform !== 'facebook' || (!!account && facebookPage(url) === account));
}

export function matchesSettings(platform: Destination, post: Post, settings: Settings): boolean {
  return post.account === settings[platform] && (platform !== 'facebook' || post.pageName === settings.facebookName);
}

export function pendingUpload(post?: Post): boolean {
  return !!post && ['uploading', 'attention', 'uncertain'].includes(post.status);
}

export function activeUpload(store: Store) {
  for (const [id, entry] of Object.entries(store.appointments)) {
    for (const platform of platforms) {
      if (pendingUpload(entry[platform])) return { id, platform };
    }
  }
}

export function locked(post?: Post): boolean {
  return pendingUpload(post) || post?.status === 'published';
}

export function canReuse(post?: Post): post is Post & { status: 'attention' | 'uncertain' | 'published' } {
  return !!post && ['attention', 'uncertain', 'published'].includes(post.status);
}

export function redoBlocker(post?: Post, platform: Platform = 'instagram'): string | undefined {
  if (post?.status === 'published') return `This post is already live. Edit it on ${labels[platform]}.`;
  if (post?.status === 'uncertain' || post?.stage === 'publish-intent') {
    return `${platform === 'instagram' ? 'Share' : 'Post'} may have been clicked. Check ${labels[platform]} and confirm the live post.`;
  }
  if (post?.status === 'uploading') return 'Wait for the upload to pause before starting over.';
}
