import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { contactIssues, SERVICES } from './captions';
import { Folders } from './folders';
import { safeChild, validateUpload, setSelection } from './library';
import { activeUpload, destinations, labels, locked, matchesSettings, matchesTab, pendingUpload, platformFor, platforms, reviewedTikTokEditor } from './post';
import { draft, recover, StateFile, validPostURL } from './state';
import type { ChromeBridge } from './bridge';
import type { Appointment, Destination, Platform, Post, ServiceId, TikTokUpload } from './types';

export class Uploads {
  // The extension cannot grant itself permission by reporting a review stage.
  // A Publish action authorizes one intent. This grant never survives a restart.
  private authorizedJob?: string;

  readonly folders: Folders;
  constructor(private root: string, private state: StateFile, private bridge: Pick<ChromeBridge, 'status' | 'send'>) {
    this.folders = new Folders(root, state);
  }

  private get store() { return this.state.value; }

  async appointment(id: string) {
    const item = (await this.folders.queue()).appointments.find(item => item.id === id);
    if (!item) throw new Error('Appointment folder was not found.');
    return item;
  }

  async select(id: string, platform: Platform, name: string, selected: boolean | null) {
    if (selected !== null && typeof selected !== 'boolean') throw new Error('Invalid decision.');
    const entry = this.store.appointments[id];
    if (locked(entry?.[platform]) || platforms.some(key => pendingUpload(entry?.[key]))) {
      throw new Error('Finish the current upload before changing shared media.');
    }
    const item = await this.appointment(id);
    const file = item.media.find(file => file.name === name);
    if (!file) throw new Error('Media was not found.');
    if (file.selected === selected) return;
    const renamed = await setSelection(this.root, id, name, selected);
    this.store.decisions[id] ??= {};
    delete this.store.decisions[id][name];
    if (selected !== null) this.store.decisions[id][renamed] = selected;
    for (const key of destinations) {
      const post = entry?.[key];
      if (post?.status === 'ready') {
        post.status = 'draft';
        post.consent = false;
        this.state.log(id, `${labels[key]} needs approval again after a media change.`);
      }
    }
    await this.state.save();
  }

  private async reviewedPost(id: string, platform: Platform, account: string, caption: string, consent: boolean, services: ServiceId[]) {
    if (locked(this.store.appointments[id]?.[platform])) throw new Error('This post is already being published or completed.');
    if (typeof caption !== 'string' || !caption.trim() || [...caption].length > 2200) throw new Error('Enter a caption of at most 2,200 characters.');
    if (consent !== true) throw new Error('Confirm client permission before approving.');
    const { settings } = this.store;
    const issues = contactIssues(settings, caption);
    if (issues.length) throw new Error(issues.join(' '));
    if (!Array.isArray(services) || !services.length || services.some(id => !SERVICES.some(service => service.id === id))) throw new Error('Choose the services actually shown in this appointment.');
    const { appointments } = await this.folders.queue();
    const appointment = appointments.find(item => item.id === id);
    if (!appointment) throw new Error('Appointment folder was not found.');
    if (platform === 'tiktok' && appointment !== appointments[0]) throw new Error('Publish the oldest TikTok appointment first.');
    if (appointment.media.some(file => file.selected === null)) throw new Error('Review every photo and video first.');
    const included = appointment.media.filter(file => file.selected === true);
    const approvedFiles = included.map(file => file.name);
    const post: Post = {
      status: 'ready', caption, services, consent, account, approvedFiles,
      ...(platform === 'facebook' && { pageName: settings.facebookName }),
      fingerprints: Object.fromEntries(included.map(file => [file.name, `${file.size}:${file.modified}`]))
    };
    return { appointment, post };
  }

  async approve(id: string, platform: Destination, caption: string, consent: boolean, services: ServiceId[] = ['general']) {
    const account = this.store.settings[platform];
    if (platform === 'facebook' && (!account || !this.store.settings.facebookName)) throw new Error('Save your Facebook Page URL and display name in Setup first.');
    if (!account) throw new Error('Save your Instagram username in Setup first.');
    const { appointment, post } = await this.reviewedPost(id, platform, account, caption, consent, services);
    await validateUpload(this.root, appointment, post.approvedFiles);
    const entry = this.store.appointments[id] ??= { instagram: draft() };
    entry[platform] = post;
    this.state.log(id, `${labels[platform]} post approved. Waiting for Start upload.`);
    await this.state.save();
  }

  async startTikTok(id: string, upload: TikTokUpload) {
    if (activeUpload(this.store)) throw new Error('Resolve the active upload before starting another.');
    const { tabId, account, caption, consent, services, media } = upload;
    const { appointment, post } = await this.reviewedPost(id, 'tiktok', account, caption, consent, services);
    if (!Array.isArray(media) || post.approvedFiles.length !== media.length || post.approvedFiles.some((name, index) => {
      const file = media[index];
      return file?.name !== name || post.fingerprints?.[name] !== `${file.size}:${file.modified}`;
    })) throw new Error('The folder changed. Check the included files again.');
    await this.dispatch(appointment, 'tiktok', post, tabId, true);
  }

  async start(id: string, platform: Destination, tabId: number) {
    const post = this.store.appointments[id]?.[platform];
    if (!post || post.status !== 'ready') throw new Error('Approve the post before uploading.');
    const active = activeUpload(this.store);
    if (active) throw new Error(`Resolve the ${labels[active.platform]} upload for ${active.id} before starting another.`);
    const { appointments } = await this.folders.queue();
    const oldest = appointments[0];
    if (oldest?.id !== id) throw new Error(`Publish the oldest ${labels[platform]} appointment first.`);
    if (oldest.media.some(file => file.selected === null || (file.selected && !post.approvedFiles.includes(file.name)))) {
      throw new Error('The folder changed. Review and approve it again.');
    }
    if (!matchesSettings(platform, post, this.store.settings)) throw new Error('The account changed in Setup. Approve this post again.');
    await this.dispatch(oldest, platform, post, tabId, true);
  }

  async resume(id: string, platform: Platform, stage: string) {
    const post = this.store.appointments[id]?.[platform];
    if (!post || post.status !== 'attention' || post.stage !== stage || stage === 'publish-intent') {
      throw new Error('The upload changed. Check its current status before continuing.');
    }
    if (platform === 'tiktok') {
      if (!post.consent || !post.jobId || !post.tabId || (stage !== 'sound' && !reviewedTikTokEditor(post))) {
        throw new Error('Check the original TikTok draft and its selected sound before publishing.');
      }
      if (stage === 'review') post.tiktokEditor = reviewedTikTokEditor(post);
    } else if (!matchesSettings(platform, post, this.store.settings)) throw new Error('The approved account changed. Restore the original details in Setup or reopen this draft.');
    await this.dispatch(await this.appointment(id), platform, post, post.tabId!, false);
  }

  private async dispatch(appointment: Appointment, platform: Platform, post: Post, tabId: number, start: boolean) {
    const { id } = appointment;
    await validateUpload(this.root, appointment, post.approvedFiles);
    if (post.approvedFiles.some(name => {
      const file = appointment.media.find(item => item.name === name);
      return !file || post.fingerprints?.[name] !== `${file.size}:${file.modified}`;
    })) throw new Error(start ? 'Approved files changed. Review and approve again.' : 'Approved media changed. Restore the original files before continuing.');
    const { connected, tabs } = this.bridge.status();
    if (!connected) throw new Error('Reconnect the Chrome extension.');
    if (!tabs.some(tab => tab.id === tabId && matchesTab(platform, tab.url, post.account))) {
      throw new Error(`Open the correct ${labels[platform]} ${platform === 'facebook' ? 'Page ' : ''}in the selected Chrome tab.`);
    }
    if (start) {
      post.stage = 'start';
      post.jobId = randomUUID();
      post.tabId = tabId;
      if (platform === 'tiktok') {
        const entry = this.store.appointments[id] ??= { instagram: draft() };
        entry.tiktok = post;
        this.state.log(id, `Publishing to @${post.account} with a For You sound and Your brand disclosure.`);
      }
    }
    post.status = 'uploading';
    post.message = start ? `Opening ${labels[platform]} composer.` :
      platform === 'tiktok' ? 'Checking the open TikTok Studio draft.' : 'Continuing after your assistance.';
    await this.state.save();
    try {
      const folder = safeChild(path.join(this.root, 'Pending'), id);
      const publishTikTok = platform === 'tiktok' && (start || post.stage === 'review');
      const authorize = publishTikTok || (!start && (post.stage === 'review' || post.stage === 'settings'));
      this.authorizedJob = authorize ? post.jobId : undefined;
      this.bridge.send({
        platform, id: post.jobId!, appointmentId: id, tabId, stage: post.stage!,
        ...(publishTikTok && { publishTikTok, tiktokEditor: post.tiktokEditor }),
        files: post.approvedFiles.map(name => safeChild(folder, name)),
        caption: post.caption, account: post.account, pageName: post.pageName
      });
    } catch (error) {
      this.authorizedJob = undefined;
      post.status = 'attention';
      post.message = (error as Error).message;
      await this.state.save();
    }
  }

  async disconnected() {
    this.authorizedJob = undefined;
    if (!activeUpload(this.store)) return;
    recover(this.store, 'Chrome disconnected.');
    await this.state.save();
  }

  async progress(message: any): Promise<void> {
    const platform = platformFor(message.platform);
    const post = this.store.appointments[message.appointmentId]?.[platform];
    if (!post?.jobId || message.jobId !== post.jobId || !pendingUpload(post)) throw new Error('This upload is no longer active.');
    const stage = String(message.stage ?? '');
    const description = String(message.message ?? '').slice(0, 1000);
    if (platform === 'tiktok' && message.status === 'published') {
      throw new Error('Confirm TikTok publication with a live link.');
    }
    if (message.status === 'published') {
      if (post.stage !== 'publish-intent') throw new Error('No publication was started.');
      post.status = 'published';
      post.publishedAt = new Date().toISOString();
      if (validPostURL(message.url, platform, post.account)) post.url = message.url;
    } else if (message.status === 'attention') {
      this.authorizedJob = undefined;
      post.status = post.stage === 'publish-intent' ? 'uncertain' : 'attention';
    } else if (message.status === 'working' && post.status === 'uploading') {
      const stages = ['start','files','compose','caption','review','publish-intent'];
      if (platform === 'facebook') stages.push('review-next','settings');
      if (platform === 'tiktok') stages.push('sound');
      if (!stages.includes(stage)) throw new Error('Unexpected upload stage.');
      // Acknowledging this event authorizes one click. Never acknowledge a repeat.
      if (post.stage === 'publish-intent') throw new Error('Check publication before retrying.');
      if (platform === 'tiktok' && stage === 'review' && message.tiktokEditor) {
        const { sound, tabId } = message.tiktokEditor;
        if (post.stage !== 'sound' || typeof sound !== 'string' || !sound.trim() || sound.length > 500 || !Number.isInteger(tabId) || tabId < 0 || tabId === post.tabId) {
          throw new Error('Could not identify the TikTok editor and sound.');
        }
        post.tiktokEditor = { sound, tabId };
      }
      if (stage === 'publish-intent') {
        if (platform === 'tiktok' && (post.stage !== 'review' || !post.tiktokEditor?.sound || !post.consent)) {
          throw new Error('Check the TikTok draft and sound before publishing.');
        }
        if (this.authorizedJob !== post.jobId) throw new Error('Review the post before publishing.');
        this.authorizedJob = undefined;
      }
      post.stage = stage;
    } else throw new Error('Unexpected upload event.');
    post.message = description;
    this.state.log(message.appointmentId, `${labels[platform]} · ${description}`);
    await this.state.save();
    if (message.status === 'published') await this.folders.afterPublication(message.appointmentId);
  }

  async confirm(id: string, platform: Destination, url: string) {
    const post = this.store.appointments[id]?.[platform];
    if (!post || !pendingUpload(post)) throw new Error('No upload needs confirmation.');
    if (!validPostURL(url, platform, post.account)) throw new Error(`Paste the ${labels[platform]} post or reel URL after checking it is live on your salon account.`);
    post.status = 'published';
    post.url = url;
    post.publishedAt = new Date().toISOString();
    post.message = 'You confirmed this post is live.';
    this.state.log(id, `${labels[platform]} publication confirmed by the user.`);
    await this.state.save();
    await this.folders.afterPublication(id);
  }

  async confirmTikTok(id: string, url: string, caption: string, consent: boolean, services: ServiceId[]) {
    const active = activeUpload(this.store);
    const current = this.store.appointments[id]?.tiktok;
    if (active && (active.id !== id || active.platform !== 'tiktok' || (current?.status !== 'attention' && current?.status !== 'uncertain'))) throw new Error('Resolve the active upload before confirming a TikTok post.');
    if (current?.status === 'published') throw new Error('This TikTok post is already recorded.');
    if (!validPostURL(url, 'tiktok', current?.account)) throw new Error('Paste the full TikTok photo or video link from ' + (current?.account ? '@' + current.account : 'your salon profile') + '.');
    if (consent !== true) throw new Error('Confirm client permission first.');
    if (typeof caption !== 'string' || [...caption].length > 2200 || !Array.isArray(services) ||
      services.some(id => !SERVICES.some(service => service.id === id))) throw new Error('Invalid caption or services.');
    const appointment = await this.appointment(id);
    const approvedFiles = appointment.media.filter(file => file.selected).map(file => file.name);
    if (!approvedFiles.length || appointment.media.some(file => file.selected === null)) throw new Error('Review the media and include the files posted on TikTok first.');
    if (active && (approvedFiles.length !== current?.approvedFiles.length || approvedFiles.some((file, i) => file !== current.approvedFiles[i]))) {
      throw new Error('The included files changed. Check the original TikTok upload before confirming.');
    }
    if (active) {
      const type = appointment.media.some(file => file.selected && file.kind === 'video') ? 'video' : 'photo';
      if (!new URL(url).pathname.includes('/' + type + '/')) throw new Error(`Paste the live TikTok ${type} link for this upload.`);
    }
    const entry = this.store.appointments[id] ??= { instagram: draft() };
    entry.tiktok = {
      status: 'published', caption, services, consent, approvedFiles, url,
      account: new URL(url).pathname.split('/')[1].slice(1), publishedAt: new Date().toISOString()
    };
    this.state.log(id, `TikTok publication confirmed by the user. ${url}`);
    await this.state.save();
    await this.folders.afterPublication(id);
  }
}
