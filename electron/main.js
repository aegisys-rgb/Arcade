// Electron wrapper: runs TRINARY as a full-screen Windows app for LaunchBox / BigBox.
//   TRINARY.exe               start normally
//   TRINARY.exe --start=5     start at mission 5
//   TRINARY.exe --nolock      do not capture the trackball pointer
//   TRINARY.exe --windowed    run in a window (for testing)
const { app, BrowserWindow } = require('electron');
const path = require('path');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); // sound without a click first
// The cabinet runs the game straight off a network share so it can be updated remotely.
// Chromium's sandbox refuses to start its GPU and renderer processes from a network path,
// so the app quits with no window. The game only loads its own local files, so it can run unsandboxed.
app.commandLine.appendSwitch('no-sandbox');

const args = process.argv.slice(1);
const query = {};
for (const a of args) {
  const m = /^--start=(\d+)$/.exec(a);
  if (m) query.start = m[1];
  if (a === '--nolock') query.nolock = '1';
}
const windowed = args.includes('--windowed');

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280, height: 720,
    fullscreen: !windowed, kiosk: !windowed, autoHideMenuBar: true,
    backgroundColor: '#000000', show: false, title: 'TRINARY',
    webPreferences: { contextIsolation: true, backgroundThrottling: false },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '..', 'index.html'), { query });
  win.once('ready-to-show', () => { win.show(); win.focus(); });
  // Esc quits straight away (the game also asks the window to close on Esc)
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') app.quit();
  });
});
app.on('window-all-closed', () => app.quit());
