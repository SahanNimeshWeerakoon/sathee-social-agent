import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopAPI } from './types';
const api: DesktopAPI = {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  select: (...args) => ipcRenderer.invoke('select', ...args),
  approve: (...args) => ipcRenderer.invoke('approve', ...args),
  saveSettings: settings => ipcRenderer.invoke('settings', settings),
  start: (...args) => ipcRenderer.invoke('start', ...args),
  resume: (...args) => ipcRenderer.invoke('resume', ...args),
  redo: (...args) => ipcRenderer.invoke('redo', ...args),
  confirm: (...args) => ipcRenderer.invoke('confirm', ...args),
  findTikTokProfile: () => ipcRenderer.invoke('find-tiktok-profile'),
  startTikTok: (...args) => ipcRenderer.invoke('start-tiktok', ...args),
  confirmTikTok: (...args) => ipcRenderer.invoke('confirm-tiktok', ...args),
  finishFolder: id => ipcRenderer.invoke('finish-folder', id),
  skipFolder: id => ipcRenderer.invoke('skip-folder', id),
  openAppointment: id => ipcRenderer.invoke('open-appointment', id),
  openFolder: which => ipcRenderer.invoke('open-folder', which),
  copyPairingCode: () => ipcRenderer.invoke('copy-code'),
  copyCaption: caption => ipcRenderer.invoke('copy-caption',caption),
  onChange: callback => { const listener = () => callback(); ipcRenderer.on('changed', listener); return () => ipcRenderer.removeListener('changed', listener); }
};
contextBridge.exposeInMainWorld('salon', api);
