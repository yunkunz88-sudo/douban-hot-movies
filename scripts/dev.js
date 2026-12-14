'use strict';

/**
 * 开发模式：先启动 Vite（渲染层 HMR），等端口就绪后再启动 Electron 主进程。
 * 不需要额外依赖 concurrently / wait-on。
 */

const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PORT = 5173;
const URL = `http://localhost:${PORT}`;

const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--config', path.join(ROOT, 'src', 'renderer', 'vite.config.js')], {
  cwd: ROOT,
  stdio: 'inherit',
});

let electronProc = null;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electronProc && !electronProc.killed) {
    try {
      electronProc.kill();
    } catch {
      /* ignore */
    }
  }
  if (!vite.killed) {
    try {
      vite.kill();
    } catch {
      /* ignore */
    }
  }
  process.exit(code);
}

function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('Vite dev server 启动超时'));
        else setTimeout(tryOnce, 300);
      });
      req.setTimeout(1000, () => req.destroy());
    };
    tryOnce();
  });
}

vite.on('exit', (code) => {
  if (!shuttingDown) shutdown(code || 0);
});

waitForServer(URL)
  .then(() => {
    if (shuttingDown) return;
    const electronBin = require('electron');
    electronProc = spawn(electronBin, ['.'], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, VITE_DEV_SERVER_URL: URL },
    });
    electronProc.on('exit', (code) => shutdown(code || 0));
  })
  .catch((err) => {
    console.error(err.message);
    shutdown(1);
  });

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
