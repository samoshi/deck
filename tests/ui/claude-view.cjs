// The work modes and the Claude view: Claude puts the agents' activity in the
// middle with the terminal in a drawer, Split shows both, Sam is the plain
// terminal again; the sub-views render the fixture's timeline, diff, files
// and agent tree; the Managers dock lists the manager with its worker and
// starts a new one.
module.exports = async ({ run, click, wait, screenshot }) => {
  const claudeView = () => run(`Boolean(document.querySelector('[aria-label="Claude view"]'))`);
  const mode = () => run(`document.querySelector('[data-work-mode]')?.dataset.workMode`);
  const subview = async (name) => {
    if (!(await run(`(() => { const tab = document.querySelector('[aria-label="Claude view"] [role=tab][aria-label="${name}"]'); if (!tab) return false; tab.click(); return true; })()`))) throw Error('Missing Claude view tab: ' + name);
    await wait(300);
  };
  const terminalsShown = () => run(`[...document.querySelectorAll('.xterm')].filter(element => element.offsetWidth > 0).length`);

  await click('Claude mode');
  await wait(400);
  if (await mode() !== 'claude' || !(await claudeView())) throw Error('Claude mode did not show the Claude view');
  if (!(await run(`document.querySelectorAll('[data-activity-row]').length`))) throw Error('The timeline shows no activity rows');
  if (!(await terminalsShown())) throw Error('The terminal drawer is not open');
  await screenshot('claude-view-live');
  await click('Fold the terminal');
  await wait(200);
  if (await terminalsShown()) throw Error('Folding the drawer left the terminal on screen');
  await click('Show the terminal');
  await wait(200);
  if (!(await terminalsShown())) throw Error('The drawer did not come back');

  await subview('Code');
  if (!(await run(`Boolean(document.querySelector('[data-diff]'))`))) throw Error('The Code view shows no diff');
  await screenshot('claude-view-code');
  await subview('Files');
  if (!(await run(`document.querySelector('[aria-label="Claude view"]').innerText.includes('pty.ts')`))) throw Error('The Files view does not list pty.ts');
  await subview('Agents');
  if (!(await run(`Boolean(document.querySelector('[data-agent-node="1"]')) && Boolean(document.querySelector('[data-agent-node="2"]'))`))) throw Error('The Agents view does not show the manager and its worker');
  await screenshot('claude-view-agents');
  await subview('Live');

  await click('Split mode');
  await wait(400);
  if (await mode() !== 'split' || !(await claudeView()) || !(await terminalsShown())) throw Error('Split did not show the terminal and the Claude view together');
  // The terminal's canvas panel stays inside the terminal half: it floats over
  // the terminal there, and never paints over the Claude view.
  const shownPanel = `[...document.querySelectorAll('.terminal-side-panel')].find(element => element.offsetWidth > 0)`;
  if (!(await run(`Boolean(${shownPanel})`))) await click('Drawings the agent posted for this tab (⌘⇧E)');
  await wait(300);
  const overlap = await run(`(() => { const panel = ${shownPanel}; const view = document.querySelector('[aria-label="Claude view"]'); if (!panel || !view) return 'missing ' + (!panel ? 'canvas panel' : 'Claude view'); const p = panel.getBoundingClientRect(), v = view.getBoundingClientRect(); return p.right <= v.left + 1 ? 'ok' : 'canvas right ' + Math.round(p.right) + ' > view left ' + Math.round(v.left); })()`);
  if (overlap !== 'ok') throw Error('Split: ' + overlap);
  await screenshot('split-view');
  await screenshot('split-view');

  await click('Open managers');
  await wait(400);
  if (!(await run(`Boolean(document.querySelector('[aria-label="Managers dock"] [data-manager-node="1"]')) && Boolean(document.querySelector('[aria-label="Managers dock"] [data-manager-node="2"]'))`))) throw Error('The Managers dock does not list the manager with its worker');
  await click('New manager');
  await run(`(() => { const set = (label, value) => { const input = document.querySelector('[aria-label="' + label + '"]'); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); }; set('Manager name', 'Website'); set('Manager brief', 'Ship the pricing page'); })()`);
  await screenshot('managers-dock');
  await click('Start manager');
  await wait(300);
  const starts = await run(`window.deck.managerStarts()`);
  if (starts.length !== 1 || starts[0].name !== 'Website' || starts[0].prompt !== 'Ship the pricing page') throw Error('Start manager did not start one: ' + JSON.stringify(starts));
  await click('Close managers dock');

  await click('Sam mode');
  await wait(300);
  if (await mode() !== 'sam' || await claudeView()) throw Error('Sam mode still shows the Claude view');

  // Claude needs you: a question from a manager shows across deck with its
  // answers as buttons; a tap answers it and the band goes.
  await run(`window.deck.raiseAlert({ id: 'q1', termId: '1', itemId: 'ask-1', who: 'Unasked', question: 'Restart both Fable workers on Opus? About 10 minutes of their work is lost.', options: ['Keep them on Fable', 'Restart on Opus'], urgent: true, at: Date.now() })`);
  await wait(300);
  const band = await run(`(() => { const el = document.querySelector('[aria-label="Claude needs you"]'); return el ? { text: el.textContent, title: document.title, height: el.getBoundingClientRect().height } : null; })()`);
  if (!band || !band.text.includes('CLAUDE NEEDS YOU') || !band.text.includes('Unasked:') || !band.title.startsWith('(!)') || band.height < 30) throw Error('No Claude needs you band: ' + JSON.stringify(band));
  await screenshot('needs-you');
  await click('Answer: Keep them on Fable');
  await wait(300);
  const answered = await run(`({ answers: window.deck.alertAnswers(), band: Boolean(document.querySelector('[aria-label="Claude needs you"]')) })`);
  if (answered.band || answered.answers[0]?.answer !== 'Keep them on Fable') throw Error('Answering the band did not answer it: ' + JSON.stringify(answered));

  // The pop-out: the same renderer at #popout=claude shows only the Claude
  // view, following every tab, with no terminals.
  const { BrowserWindow } = require('electron');
  const path = require('node:path');
  const pop = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false } });
  const popErrors = [];
  pop.webContents.on('console-message', (event) => { if (event.level === 'error') popErrors.push(event.message); });
  await pop.loadFile(path.join(__dirname, '../../out/renderer/index.html'), { hash: 'popout=claude' });
  await wait(1500);
  const popped = await pop.webContents.executeJavaScript(`({ view: Boolean(document.querySelector('[aria-label="Claude view"]')), rows: document.querySelectorAll('[data-activity-row]').length, terminals: document.querySelectorAll('.xterm').length })`);
  pop.destroy();
  if (!popped.view || !popped.rows || popped.terminals) throw Error('The pop-out did not show the Claude view alone: ' + JSON.stringify(popped) + ' ' + popErrors.join(' | '));
  console.log('Claude view passed: modes, drawer, live, code, files, agents, split, managers, needs-you, pop-out.');
};
