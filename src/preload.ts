import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopAPI } from './types';
const api: DesktopAPI = {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  select: (id, name, selected) => ipcRenderer.invoke('select', id, name, selected),
  approve: (id, caption, consent, services) => ipcRenderer.invoke('approve', id, caption, consent, services),
  saveSettings: settings => ipcRenderer.invoke('settings', settings),
  start: (id, tabId) => ipcRenderer.invoke('start', id, tabId),
  resume: id => ipcRenderer.invoke('resume', id),
  confirm: (id, url) => ipcRenderer.invoke('confirm', id, url),
  openFolder: which => ipcRenderer.invoke('open-folder', which),
  copyPairingCode: () => ipcRenderer.invoke('copy-code'),
  copyCaption: caption => ipcRenderer.invoke('copy-caption',caption),
  onChange: callback => { const listener = () => callback(); ipcRenderer.on('changed', listener); return () => ipcRenderer.removeListener('changed', listener); }
};
contextBridge.exposeInMainWorld('salon', api);
