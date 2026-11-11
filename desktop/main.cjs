const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const origin = 'http://127.0.0.1:3000';
let window, server;
app.setName('VRP Desktop');
app.setAppUserModelId('local.vrp.desktop');
if (process.argv.includes('--test-profile')) app.setPath('userData', path.join(root, '.ua', 'desktop-profile'));
const ownsLock = app.requestSingleInstanceLock();
if (!ownsLock) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('VRP Desktop could not start', error.message);
    app.quit();
  });
}

async function probe() {
  try {
    const response = await fetch(`${origin}/desktop`, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    return response.ok && (await response.text()).includes('VRP Desktop');
  } catch { return false; }
}
async function start() {
  if (!await probe()) {
    const frontend = path.join(root, 'vrp-claude');
    const next = path.join(frontend, 'node_modules', 'next', 'dist', 'bin', 'next');
    if (!fs.existsSync(next)) throw new Error('Frontend dependencies are missing. Run npm install in vrp-claude first.');
    const production = fs.existsSync(path.join(frontend, '.next', 'BUILD_ID'));
    server = spawn(process.execPath, [next, production ? 'start' : 'dev', '-H', '127.0.0.1', '-p', '3000'], {
      cwd: frontend, windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', chunk => process.stdout.write(chunk));
    server.stderr.on('data', chunk => process.stderr.write(chunk));
    let failure;
    server.on('error', error => { failure = error; });
    server.on('exit', code => { failure = new Error(`Frontend exited (${code}). Port 3000 may be occupied or the build needs updating. Run npm run build in vrp-claude.`); });
    const deadline = Date.now() + 90000;
    while (!await probe()) {
      if (failure) throw failure;
      if (Date.now() > deadline) throw new Error('The desktop page did not become ready. Check the frontend on port 3000.');
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  window = new BrowserWindow({
    title: 'VRP Desktop', width: 1440, height: 900, minWidth: 800, minHeight: 600,
    frame: false, backgroundColor: '#000000', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const allowed = url => { try { const u = new URL(url); return u.origin === origin && u.pathname === '/desktop'; } catch { return false; } };
  window.webContents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
  window.webContents.on('will-redirect', (event, url) => { if (!allowed(url)) event.preventDefault(); });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  ipcMain.handle('vrp-window', (event, action) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !allowed(event.senderFrame.url)) throw new Error('Invalid window request');
    if (action === 'minimize') window.minimize();
    else if (action === 'maximize') { if (window.isMaximized()) window.unmaximize(); else window.maximize(); }
    else if (action === 'close') window.close();
    else throw new Error('Unknown window action');
  });
  await window.loadURL(`${origin}/desktop`);
  window.show();
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  if (server?.pid && server.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else server.kill();
  }
});
