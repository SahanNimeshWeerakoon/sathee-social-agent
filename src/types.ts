export type Platform = 'instagram' | 'facebook' | 'tiktok';
export type PostStatus = 'draft' | 'ready' | 'uploading' | 'attention' | 'uncertain' | 'published';
export interface Media { name: string; originalName: string; kind: 'image' | 'video'; supported: boolean; selected: boolean | null; url: string; size: number; modified: number }
export interface Appointment { id: string; date: string; client: string; media: Media[]; warnings: string[] }
export type ServiceId = 'general' | 'makeup' | 'hair' | 'bridal' | 'manicure' | 'pedicure' | 'dressing' | 'straightening' | 'keratin';
export interface Post { status: PostStatus; caption: string; services?: ServiceId[]; stage?: string; message?: string; jobId?: string; tabId?: number; publishedAt?: string; url?: string; approvedFiles: string[]; fingerprints?: Record<string,string>; consent: boolean; account: string }
export interface Settings { salon: string; location: string; booking: string; instagram: string; phone?: string; address?: string; brandHashtag?: string; localHashtags?: string }
export interface Store { version: 1; settings: Settings; decisions: Record<string, Record<string,boolean>>; appointments: Record<string, { instagram: Post; facebook?: Post; tiktok?: Post }>; history: { at: string; appointment: string; message: string }[] }
export interface BridgeStatus { connected: boolean; extensionId?: string; pairingCode: string; tabs: { id: number; title: string; url: string }[] }
export interface Snapshot { root: string; appointments: Appointment[]; warnings: string[]; store: Store; bridge: BridgeStatus; extensionPath: string }
export interface Job { id: string; appointmentId: string; tabId: number; files: string[]; caption: string; account: string; stage: string }
export interface DesktopAPI {
  snapshot(): Promise<Snapshot>;
  select(appointment: string, filename: string, selected: boolean | null): Promise<Snapshot>;
  approve(appointment: string, caption: string, consent: boolean, services?: ServiceId[]): Promise<Snapshot>;
  saveSettings(settings: Settings): Promise<Snapshot>;
  start(appointment: string, tabId: number): Promise<Snapshot>;
  resume(appointment: string): Promise<Snapshot>;
  confirm(appointment: string, url: string): Promise<Snapshot>;
  openFolder(which: 'pending' | 'done' | 'extension'): Promise<void>;
  copyPairingCode(): Promise<void>;
  copyCaption(caption: string): Promise<void>;
  onChange(callback: () => void): () => void;
}
