// Exercises the built renderer with delayed settings and recovery IPC, without
// touching the user's profile or starting real terminals.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'deck-recovery-')));
const root = path.resolve(__dirname, '../..');
let saved = [{ id: 'saved', title: 'Recovery session', layer: 'main', cwd: '/repo', agent: 'codex', sessionId: 'codex:saved' }];
const writes = [];
let restoreMode = 'paused';
ipcMain.on('test:recovery-mode', event => { event.returnValue = restoreMode; });
ipcMain.on('test:recovery-load', event => { event.returnValue = saved; });
ipcMain.on('test:recovery-save', (_event, tabs, workspace) => { saved = tabs; writes.push({ tabs, workspace }); });
ipcMain.handle('test:catalog', () => ({ themes: [], plugins: [], errors: [] }));
ipcMain.on('test:activity-fixture', (event) => { event.returnValue = require('./activity-fixture.cjs'); });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), additionalArguments: ['--deck-recovery-test'] } });
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const run = async script => { try { return await win.webContents.executeJavaScript(script); } catch (error) { console.error("Renderer script failed:", script, errors); throw error; } };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async condition => {
    for (let i = 0; i < 100; i++) { if (await condition()) return; await wait(50); }
    throw Error('Timed out waiting for recovery');
  };
  await win.loadFile(path.join(root, 'out/renderer/index.html'));
  await until(() => writes.length > 0);
  assert(writes.every(write => write.workspace === 'default' && write.tabs.some(tab => tab.id === 'saved')), 'Startup overwrote the saved session before recovery finished');
  assert(await run(`document.body.innerText.includes('Recovery session')`), 'Saved tab did not appear');
  const meta = await run(`window.deck.term.create({cwd:'/repo',agent:'codex',sessionId:'codex:exited'})`);
  await until(() => saved.some(tab => tab.id === meta.id));
  await run(`window.deck.simulateTerminalExit(${JSON.stringify(meta.id)})`);
  await wait(150);
  assert(saved.some(tab => tab.id === meta.id && tab.sessionId === 'codex:exited'), 'Terminal exit erased its recovery tab');
  const beforeReload = saved.map(tab => tab.id);
  const writeCount = writes.length;
  const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await reloaded;
  await until(() => writes.length > writeCount);
  // Paused agents fold under an "N idle" row in the sidebar.
  await until(() => run(`(() => { const idle = [...document.querySelectorAll('aside button[aria-expanded="false"]')].find(b => / idle$/.test(b.textContent.trim())); idle?.click(); return !!document.querySelector('button[aria-label="Close Recovery session"]'); })()`));
  assert.deepEqual(saved.map(tab => tab.id), beforeReload, 'Cold renderer restart lost saved tabs');
  await run(`document.querySelector('button[aria-label="Close Recovery session"]').click()`);
  await until(() => !saved.some(tab => tab.id === 'saved'));
  assert.equal(saved.length, 1, 'Explicit close removed another tab');
  const ended = await run(`window.deck.term.create({cwd:'/repo'})`);
  await until(() => saved.some(tab => tab.id === ended.id));
  await run(`window.deck.simulateTerminalExit(${JSON.stringify(ended.id)}, 0, true)`);
  await until(() => !saved.some(tab => tab.id === ended.id));
  const closed = await run(`window.deck.term.create({cwd:'/repo'})`);
  await until(() => saved.some(tab => tab.id === closed.id));
  await run(`window.deck.term.kill(${JSON.stringify(closed.id)})`);
  await until(() => !saved.some(tab => tab.id === closed.id));
  restoreMode = 'all';
  const resumed = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await resumed;
  await until(() => saved.length === 1 && saved[0].id !== meta.id);
  assert.equal(saved[0].sessionId, 'codex:exited', 'Auto-resume lost the original agent session');
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('Recovery passed: delayed startup, terminal cut off, clean exit, cold restart, explicit close, and automatic session resume.');
  win.destroy();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
