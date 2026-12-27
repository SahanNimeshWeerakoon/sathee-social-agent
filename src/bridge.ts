import { WebSocketServer, WebSocket } from 'ws';
import { tabPlatform } from '../chrome-extension/platforms';
import type { BridgeStatus, Job } from './types';
export const BRIDGE_PORT = 17843;
export class ChromeBridge {
  private server: WebSocketServer;
  private socket?: WebSocket;
  private extensionId?: string;
  private lastSeen = 0;
  private hasTikTokHome = false;
  tabs: BridgeStatus['tabs'] = [];
  constructor(readonly token: string, private changed: () => void, private event: (message: any) => Promise<void>, port = BRIDGE_PORT, private disconnected?: () => void) {
    this.server = new WebSocketServer({ host: '127.0.0.1', port, maxPayload: 65536, verifyClient: (info: { origin: string }) => /^chrome-extension:\/\/[a-p]{32}$/.test(info.origin) });
    this.server.on('error', error => { console.error('Chrome bridge:', error.message); });
    this.server.on('connection', (socket, request) => {
      let authenticated = false;
      const authTimeout = setTimeout(() => socket.close(), 5000);
      socket.on('error', () => {});
      socket.on('message', async raw => {
        let message: any;
        try { message = JSON.parse(raw.toString()); } catch { socket.close(); return; }
        if (!authenticated) {
          if (message.type !== 'pair' || message.token !== token || (this.extensionId && this.extensionId !== request.headers.origin)) { socket.close(1008); return; }
          authenticated = true; clearTimeout(authTimeout);
          this.hasTikTokHome = false;
          this.extensionId = request.headers.origin;
          if (this.socket) {
            this.socket.close();
            this.tabs = [];
            this.disconnected?.();
          }
          this.socket = socket; this.lastSeen = Date.now();
          socket.send(JSON.stringify({ type: 'paired' })); this.changed(); return;
        }
        if (this.socket !== socket) return;
        this.lastSeen = Date.now();
        if (message.type === 'heartbeat') {
          this.hasTikTokHome = message.hasTikTokHome === true;
          this.tabs = Array.isArray(message.tabs) ? message.tabs.filter((tab: any) => Number.isInteger(tab?.id) && typeof tab.title === 'string' && tabPlatform(tab.url)).slice(0,20) : [];
          socket.send(JSON.stringify({ type: 'heartbeat' })); this.changed(); return;
        }
        if (message.type === 'progress') {
          try { await this.event(message); socket.send(JSON.stringify({ type: 'ack', eventId: message.eventId })); }
          catch (error) { socket.send(JSON.stringify({ type: 'rejected', eventId: message.eventId, message: (error as Error).message })); }
        }
      });
      socket.on('close', () => { clearTimeout(authTimeout); if (this.socket === socket) { this.socket = undefined; this.tabs = []; this.disconnected?.(); this.changed(); } });
    });
  }
  status(): BridgeStatus { return { connected: this.socket?.readyState === WebSocket.OPEN && Date.now() - this.lastSeen < 45000, extensionId: this.extensionId, pairingCode: this.token, tabs: this.tabs, hasTikTokHome: this.hasTikTokHome }; }
  findTikTokProfile(): void {
    if (this.status().connected && this.hasTikTokHome && !this.tabs.some(tab => tabPlatform(tab.url) === 'tiktok')) {
      this.socket!.send(JSON.stringify({ type: 'find-tiktok-profile' }));
    }
  }
  send(job: Job): void {
    if (!this.status().connected) throw new Error('Connect the Chrome extension first.');
    this.socket!.send(JSON.stringify({ type: 'run', job }));
  }
  close(): void { this.socket?.close(); this.server.close(); }
}
