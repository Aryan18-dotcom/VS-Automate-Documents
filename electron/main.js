const { app, BrowserWindow, Tray, Menu, Notification, nativeImage, shell, dialog } = require('electron');
const path = require('path');
let mainWindow, tray, server;
const iconPath = path.join(__dirname, '../public/assets/icon.png');
const hasInstanceLock = app.requestSingleInstanceLock();

function notify(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body, icon: iconPath }).show();
  } catch (error) {
    console.error('Unable to show desktop notification:', error);
  }
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1080, minHeight: 700,
    title: 'Vahan Saathi Desk', backgroundColor: '#f5f7f5',
    icon: iconPath,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  mainWindow.loadURL(`http://127.0.0.1:${server.port}`);
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
function createTray() {
  const image = nativeImage.createFromPath(iconPath);
  tray = new Tray(image);
  tray.setToolTip('Vahan Saathi Desk — monitoring vehicle documents');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Vahan Saathi Desk', click: () => { mainWindow.show(); mainWindow.focus(); } },
    { label: 'Check reminders now', click: async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${server.port}/api/reminders/run`, { method: 'POST' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Reminder check failed.');
        notify('Reminder check complete', `${data.created} new reminder(s) generated.`);
      } catch (error) {
        console.error('Unable to run reminders from the system tray:', error);
        dialog.showErrorBox('Reminder check failed', error.message || 'Unable to check reminders.');
      }
    } },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', () => mainWindow.show());
}
if (!hasInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(async () => {
    const { startServer } = require('../server');
    server = await startServer({ onReminder: (r) => notify(r.title, r.body) });
    createWindow();
    createTray();
    app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true });
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); else mainWindow.show(); });
  }).catch((error) => {
    console.error('Unable to start Vahan Saathi Desk:', error);
    dialog.showErrorBox('Vahan Saathi Desk could not start', error.message || 'An unexpected startup error occurred.');
    app.quit();
  });
}
app.on('before-quit', () => { app.isQuitting = true; if (server?.close) server.close(); });
app.on('window-all-closed', (e) => { /* Keep the tray resident on Windows. */ });
