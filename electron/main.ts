import { app, BrowserWindow, Tray, Menu, ipcMain } from 'electron';
import { spawn, type ChildProcess } from 'child_process';
import net from 'net';
import path from 'path';

let mainWindow: BrowserWindow | null = null;
let serverProcess: ChildProcess | null = null;
let tray: Tray | null = null;

const LOCAL_PORT = Number(process.env.PORT || 3000);

function startEmbeddedLocalServer() {
  const serverEntry = path.resolve(app.getAppPath(), 'server.ts');
  serverProcess = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(LOCAL_PORT),
      SQLITE_DB_PATH: path.join(app.getPath('userData'), 'mymenuos.db'),
    },
    stdio: 'inherit',
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'MyMenuOS Desktop POS — ATH Innovations',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${LOCAL_PORT}`);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Native raw ESC/POS TCP dispatch exposed via IPC for LAN thermal printers
ipcMain.handle('escpos:send-tcp', async (_event, args: { host: string; port: number; base64: string }) => {
  return new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(3000);
    socket.connect(args.port || 9100, args.host, () => {
      socket.write(Buffer.from(args.base64, 'base64'), (err) => {
        socket.end();
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    });
    socket.on('error', (err) => resolve({ ok: false, error: err.message }));
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ ok: false, error: 'Printer TCP timeout' });
    });
  });
});

app.whenReady().then(() => {
  // Launch automatically when POS computer boots
  app.setLoginItemSettings({ openAtLogin: true });
  startEmbeddedLocalServer();
  setTimeout(createWindow, 1200);

  tray = new Tray(path.resolve(app.getAppPath(), 'public/pwa-192x192.png'));
  tray.setToolTip('MyMenuOS Local POS Server');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open MyMenuOS POS', click: () => (mainWindow ? mainWindow.focus() : createWindow()) },
      { type: 'separator' },
      { label: 'Quit MyMenuOS Server', click: () => app.quit() },
    ])
  );
});

app.on('before-quit', () => {
  if (serverProcess) serverProcess.kill();
});
