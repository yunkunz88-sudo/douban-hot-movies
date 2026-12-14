'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, protocol, session, shell } = require('electron');
const { APP_ID } = require('./util/constants');
const { registerImageScheme } = require('./image/protocol');
const { initMain } = require('./bootstrap');
const { createMainWindow } = require('./window');

const ROOT = path.resolve(__dirname, '..', '..');

let mainWindow = null;

registerImageScheme(protocol);
app.setAppUserModelId(APP_ID);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const ctx = initMain({ app, BrowserWindow, ipcMain, protocol, session, shell, rootDir: ROOT });
    mainWindow = createMainWindow({ BrowserWindow, rootDir: ROOT, logger: ctx.logger, show: true });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow({ BrowserWindow, rootDir: ROOT, logger: ctx.logger, show: true });
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
