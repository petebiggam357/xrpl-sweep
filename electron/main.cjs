const { app, BrowserWindow, session, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const LEDGER_USB_VENDOR_ID = 0x2c97;

let mainWindow = null;
let localServer = null;

function configureHardwarePermissions() {
  const ses = session.defaultSession;
  // Deny all permissions by default except Ledger USB WebHID
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'hid');
  ses.setDevicePermissionHandler((details) => {
    return (
      details.deviceType === 'hid' &&
      details.device &&
      details.device.vendorId === LEDGER_USB_VENDOR_ID
    );
  });
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const ledger = (details.deviceList || []).find(
      (d) => d.vendorId === LEDGER_USB_VENDOR_ID
    );
    callback(ledger ? ledger.deviceId : '');
  });
}

async function startEmbeddedServer() {
  const serverModuleUrl = pathToFileURL(
    path.join(__dirname, '..', 'dist', 'server', 'index.js')
  ).href;
  const { startLocalServer } = await import(serverModuleUrl);
  // Port 0 binds an ephemeral loopback-only port on 127.0.0.1
  return startLocalServer({ port: 0 });
}

async function createWindow() {
  configureHardwarePermissions();
  const started = await startEmbeddedServer();
  localServer = started.server;

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 860,
    minHeight: 620,
    title: 'XRPL Sweep — Reserve & Dust Sweeper',
    backgroundColor: '#070b14',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  // Lock navigation strictly to our local loopback origin; open external links safely
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(started.url)) {
      event.preventDefault();
      if (url.startsWith('https://')) {
        void shell.openExternal(url);
      }
    }
  });

  await mainWindow.loadURL(started.url);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow).catch((err) => {
  console.error('Failed to launch XRPL Sweep desktop app:', err);
  app.quit();
});

app.on('window-all-closed', () => {
  if (localServer) {
    localServer.close();
    localServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
