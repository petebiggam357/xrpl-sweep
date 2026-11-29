const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('xrplSweepDesktop', {
  isDesktop: true,
  platform: process.platform
});
