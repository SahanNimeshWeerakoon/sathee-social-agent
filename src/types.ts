export type Platform = 'instagram' | 'facebook' | 'tiktok';
export type Destination = Exclude<Platform, 'tiktok'>;
export type PostStatus = 'draft' | 'ready' | 'uploading' | 'attention' | 'uncertain' | 'published';
export interface Media { name: string; originalName: string; kind: 'image' | 'video'; supported: boolean; selected: boolean | null; url: string; size: number; modified: number }
export interface Appointment { id: string; date: string; client: string; media: Media[]; warnings: string[] }
export type ServiceId = 'general' | 'makeup' | 'hair' | 'bridal' | 'manicure' | 'pedicure' | 'dressing' | 'straightening' | 'keratin';
export interface TikTokEditor { sound: string; tabId?: number }
export interface Post { status: PostStatus; caption: string; services?: ServiceId[]; stage?: string; message?: string; jobId?: string; tabId?: number; publishedAt?: string; url?: string; approvedFiles: string[]; fingerprints?: Record<string,string>; consent: boolean; account: string; pageName?: string; tiktokEditor?: TikTokEditor }
export interface Settings { salon: string; location: string; booking: string; instagram: string; facebook?: string; facebookName?: string; phone?: string; address?: string; brandHashtag?: string; localHashtags?: string }
export interface FolderPosts { instagram: Post; facebook?: Post; tiktok?: Post }
export interface CompletedFolder { id: string; at: string; posts: FolderPosts; decisions: Record<string,boolean> }
export interface Store { version: 1; settings: Settings; decisions: Record<string, Record<string,boolean>>; appointments: Record<string, FolderPosts>; completed?: CompletedFolder[]; movingToDone?: string; movingToSkipped?: string; history: { at: string; appointment: string; message: string }[] }
export interface BridgeStatus { connected: boolean; extensionId?: string; pairingCode: string; hasTikTokHome?: boolean; tabs: { id: number; title: string; url: string }[] }
export interface Snapshot { root: string; appointments: Appointment[]; warnings: string[]; store: Store; bridge: BridgeStatus; extensionPath: string }
export interface Job { platform: Platform; pageName?: string; id: string; appointmentId: string; tabId: number; files: string[]; caption: string; account: string; stage: string; publishTikTok?: boolean; tiktokEditor?: TikTokEditor }
export interface TikTokUpload { tabId: number; account: string; caption: string; consent: boolean; services: ServiceId[]; media: Pick<Media, 'name' | 'size' | 'modified'>[] }
export interface ReusePost { jobId?: string; status: PostStatus; confirmedNotLive: boolean }
export interface DesktopAPI {
  snapshot(): Promise<Snapshot>;
  select(appointment: string, filename: string, selected: boolean | null, platform?: Platform): Promise<Snapshot>;
  approve(appointment: string, caption: string, consent: boolean, services?: ServiceId[], platform?: Destination): Promise<Snapshot>;
  saveSettings(settings: Settings): Promise<Snapshot>;
  start(appointment: string, tabId: number, platform?: Destination): Promise<Snapshot>;
  resume(appointment: string, platform: Platform, stage: string): Promise<Snapshot>;
  redo(appointment: string, reuse?: ReusePost, platform?: Platform): Promise<Snapshot>;
  confirm(appointment: string, url: string, platform?: Destination): Promise<Snapshot>;
  findTikTokProfile(): Promise<void>;
  startTikTok(appointment: string, upload: TikTokUpload): Promise<Snapshot>;
  confirmTikTok(appointment: string, url: string, caption: string, consent: boolean, services: ServiceId[]): Promise<Snapshot>;
  finishFolder(appointment: string): Promise<Snapshot>;
  skipFolder(appointment: string): Promise<Snapshot>;
  openAppointment(appointment: string): Promise<void>;
  openFolder(which: 'pending' | 'done' | 'skipped' | 'extension'): Promise<void>;
  copyPairingCode(): Promise<void>;
  copyCaption(caption: string): Promise<void>;
  onChange(callback: () => void): () => void;
}
