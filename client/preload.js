const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('appInfo', {
  title: 'RetroTalk'
});
