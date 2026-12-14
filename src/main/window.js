'use strict';

const path = require('node:path');
const { APP_NAME } = require('./util/constants');

function createMainWindow({ BrowserWindow, rootDir, logger, show = true, width = 1180, height = 780 }) {
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    backgroundColor: '#f5f6f2',
    icon: path.join(rootDir, 'resources', 'icon.ico'),
    show: false,
    webPreferences: {
      preload: path.join(rootDir, 'src', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    if (show) win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\/(movie\.)?douban\.com\//i.test(url)) {
      const { shell } = require('electron');
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(rootDir, 'src', 'renderer', 'dist', 'index.html'));
  }

  if (logger) {
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame) logger.warn('main window load failed', { code, desc, url });
    });
  }

  return win;
}

module.exports = { createMainWindow };
