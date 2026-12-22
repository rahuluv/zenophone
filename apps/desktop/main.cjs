const { app, BrowserWindow, ipcMain, shell, session, net } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PORT = Number(process.env.ZENOPHONE_PORT || 3000);
const PROXY_PORT = Number(process.env.ZENOPHONE_PROXY_PORT || 3001);
const HUB_URL = `http://127.0.0.1:${PORT}`;
const PARTITION = 'persist:zenophone';

let mainWindow = null;
let serverProc = null;
let proxyServer = null;
const popoutWindows = new Map();

// Authenticated loopback proxy so the embedded Control Plane can reach
// PRIVATE GitHub Codespace ports (-3000.app.github.dev) using Electron's GitHub cookies!
function startAuthProxy() {
  return new Promise((resolve) => {
    proxyServer = http.createServer(async (req, res) => {
      try {
        const parsed = new URL(req.url || '/', `http://127.0.0.1:${PROXY_PORT}`);
        const target = parsed.searchParams.get('url');
        if (!target || !/^https?:\/\//i.test(target)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid target url' }));
          return;
        }
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const bodyBuf = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
        const headers = {};
        if (req.headers['content-type']) headers['content-type'] = String(req.headers['content-type']);
        if (req.headers['authorization']) headers['authorization'] = String(req.headers['authorization']);
        if (req.headers['accept']) headers['accept'] = String(req.headers['accept']);

        const ses = session.fromPartition(PARTITION);
        const upstream = await net.fetch(target, {
          method: req.method || 'GET',
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyBuf,
          session: ses,
        });
        const outBuf = Buffer.from(await upstream.arrayBuffer());
        const ct = upstream.headers.get('content-type') || 'application/octet-stream';
        res.writeHead(upstream.status, { 'Content-Type': ct });
        res.end(outBuf);
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
    });
    proxyServer.listen(PROXY_PORT, '127.0.0.1', () => resolve());
    proxyServer.on('error', () => resolve());
  });
}

async function waitForHealth(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function ensureControlPlane() {
  if (await waitForHealth(HUB_URL, 1200)) {
    return;
  }

  const entry = path.join(ROOT_DIR, 'apps', 'control-plane', 'dist', 'server.js');
  const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
  serverProc = spawn(nodeBin, [entry], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      ZENOPHONE_PORT: String(PORT),
      ZENOPHONE_HOST: '127.0.0.1',
      ZENOPHONE_ELECTRON_PROXY: `http://127.0.0.1:${PROXY_PORT}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProc.stdout.on('data', (d) => process.stdout.write(`[Hub] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[Hub:err] ${d}`));

  const ok = await waitForHealth(HUB_URL, 20000);
  if (!ok) {
    throw new Error(`Embedded ZenoPhone Control Plane failed to start on ${HUB_URL}`);
  }
}

function createMainWindow() {
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(
    ses.getUserAgent().replace(/Electron\/[\d.]+\s*/i, ''),
  );

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    frame: false,
    backgroundColor: '#0A0A0C',
    title: 'ZenoPhone Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      partition: PARTITION,
    },
  });

  const targetUrl = process.env.ZENOPHONE_DEV === '1' ? 'http://localhost:5173' : HUB_URL;
  mainWindow.loadURL(targetUrl);

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized', false);
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// --- IPC Handlers ---
ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:toggleMaximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle('window:close', () => mainWindow?.close());
ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));
ipcMain.handle('shell:openExternal', (_e, url) => shell.openExternal(String(url)));

// Open an official GitHub Login sheet sharing persist:zenophone cookies
// so private GitHub Codespace ports (-3000 & -8000.app.github.dev) work natively!
ipcMain.handle('github:openLogin', async () => {
  return new Promise((resolve) => {
    const loginWin = new BrowserWindow({
      width: 540,
      height: 740,
      parent: mainWindow || undefined,
      modal: false,
      backgroundColor: '#0D1117',
      title: 'Sign in to GitHub — ZenoPhone Desktop',
      autoHideMenuBar: true,
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    loginWin.loadURL('https://github.com/login');

    const checkUrl = (url) => {
      if (
        url === 'https://github.com/' ||
        url.startsWith('https://github.com/?') ||
        url.startsWith('https://github.com/dashboard')
      ) {
        setTimeout(() => {
          if (!loginWin.isDestroyed()) loginWin.close();
          resolve({ signedIn: true });
        }, 700);
      }
    };

    loginWin.webContents.on('did-navigate', (_ev, url) => checkUrl(url));
    loginWin.webContents.on('did-navigate-in-page', (_ev, url) => checkUrl(url));
    loginWin.on('closed', () => resolve({ signedIn: true }));
  });
});

// Authenticated fetch using Electron's persist:zenophone session cookies
// (lets Desktop read private Codespace -3000.app.github.dev APIs directly!)
ipcMain.handle('session:fetch', async (_ev, url, options = {}) => {
  try {
    const ses = session.fromPartition(PARTITION);
    const res = await net.fetch(String(url), {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body,
      session: ses,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-json response
    }
    return {
      ok: res.ok,
      status: res.status,
      url: res.url,
      json,
      text: json ? undefined : text.slice(0, 600),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

// Pop out any local or remote Codespace phone into a floating desktop window
ipcMain.handle('phone:popout', (_ev, opts) => {
  const key = String(opts.id || opts.url);
  const existing = popoutWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return { ok: true };
  }

  const win = new BrowserWindow({
    width: 410,
    height: 840,
    minWidth: 320,
    minHeight: 600,
    alwaysOnTop: Boolean(opts.alwaysOnTop),
    backgroundColor: '#0A0A0C',
    title: opts.title || 'ZenoPhone Device',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      partition: PARTITION,
    },
  });

  win.loadURL(String(opts.url));
  popoutWindows.set(key, win);
  win.on('closed', () => popoutWindows.delete(key));
  return { ok: true };
});

app.whenReady().then(async () => {
  await startAuthProxy();
  await ensureControlPlane();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (proxyServer) {
    try { proxyServer.close(); } catch {}
    proxyServer = null;
  }
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
    serverProc = null;
  }
});
