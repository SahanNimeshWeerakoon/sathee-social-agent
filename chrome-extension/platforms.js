// Shared by the desktop queue and the extension. Only desktop tabs are eligible.
export function tabPlatform(value) {
  if (typeof value !== 'string') return;
  if (/^https:\/\/(www\.)?instagram\.com\//.test(value)) return 'instagram';
  if (/^https:\/\/(www\.)?facebook\.com\//.test(value)) return 'facebook';
  if (tiktokProfile(value)) return 'tiktok';
}

// A profile identifies a destination. A Studio, feed or individual post URL doesn't.
export function tiktokProfile(value) {
  if (typeof value !== 'string') return;
  return /^https:\/\/www\.tiktok\.com\/@([a-z0-9._]+)\/?(?:[?#].*)?$/i.exec(value)?.[1].toLowerCase();
}

// A signed-in home feed can lead to the profile, but is never an upload target.
export function tiktokHome(value) {
  return typeof value === 'string' && /^https:\/\/www\.tiktok\.com\/(?:foryou\/?)?(?:[?#].*)?$/i.test(value);
}

export function facebookPage(value) {
  if (tabPlatform(value) !== 'facebook') return;
  let url;
  try { url = new URL(value); } catch { return; }
  const path = url.pathname.replace(/\/$/, '');
  if (path === '/profile.php') {
    const ids = url.searchParams.getAll('id');
    if (ids.length === 1 && /^\d+$/.test(ids[0])) return ids[0];
    return;
  }
  const people = /^\/people\/[^/]+\/(\d+)$/.exec(path);
  if (people) return people[1];
  if (!/^\/[a-z0-9.]+$/i.test(path) || /\.php$/i.test(path)) return;
  const slug = path.slice(1).toLowerCase();
  if (!['groups','watch','marketplace','events','pages','friends','reels','reel','login','settings','messages','notifications','share','posts','feed','home','gaming','stories','search'].includes(slug)) return slug;
}
