// A realistic activity stream for the Claude view tests: tab '1' (a manager)
// works through a hooks change with a subagent, tab '2' (its worker) reads and
// edits. Times count back from now so relative times read naturally.
const now = Date.now();
const root = '/home/sam/deck';
let seq = 100;
const at = (secondsAgo) => now - secondsAgo * 1000;
const ev = (secondsAgo, fields) => ({ seq: ++seq, at: at(secondsAgo), termId: '1', sessionId: 'sess-1', ...fields });
const call = (secondsAgo, id, tool, category, title, extra = {}, post = {}, duration = 2) => [
  ev(secondsAgo, { kind: 'tool', phase: 'pre', toolUseId: id, tool, category, title, ...extra }),
  ev(secondsAgo - duration, { kind: 'tool', phase: 'post', toolUseId: id, tool, category, title, ...extra, ...post }),
];

const ptyBefore = `export function spawnPty(opts: PtyOptions) {
  const proc = pty.spawn(opts.shell, opts.args, {
    cwd: opts.cwd,
    env: process.env,
    cols: opts.cols,
    rows: opts.rows,
  });
  proc.onData((data) => opts.onData(data));
  return proc;
}`;
const ptyAfter = `export function spawnPty(opts: PtyOptions) {
  const env = { ...process.env, DECK_TERM_ID: opts.termId, DECK_HOOKS: hooksDir() };
  const proc = pty.spawn(opts.shell, opts.args, {
    cwd: opts.cwd,
    env,
    cols: opts.cols,
    rows: opts.rows,
  });
  proc.onData((data) => opts.onData(data));
  proc.onExit(({ exitCode }) => opts.onExit?.(exitCode));
  return proc;
}`;

const subagent = { id: 'sub-1', type: 'Explore', description: 'Explore the hooks' };

const events = [
  ev(600, { kind: 'start', title: 'Session started' }),
  ev(590, { kind: 'prompt', title: 'Wire the activity hooks into pty.ts so every tab reports its tool calls, then run the tests.' }),
  ...call(580, 'tu-1', 'Read', 'read', 'Read src/main/pty.ts', { file: `${root}/src/main/pty.ts` }, { output: '212 lines' }, 1),
  ...call(570, 'tu-2', 'Grep', 'search', 'Grep "DECK_TERM_ID"', {}, { output: 'src/main/hooks.ts:14\nsrc/main/pty.ts:3' }, 1),
  ...call(560, 'tu-3', 'Task', 'agent', 'Task: Explore the hooks', { subagent }, { output: 'The hooks live in src/main/hooks.ts and post to /activity.' }, 80),
  ...call(555, 'tu-4', 'Read', 'read', 'Read src/main/hooks.ts', { file: `${root}/src/main/hooks.ts`, subagent }, {}, 1),
  ...call(540, 'tu-5', 'Glob', 'search', 'Glob src/main/**/*.ts', { subagent }, { output: '18 files' }, 1),
  ...call(520, 'tu-6', 'Read', 'read', 'Read src/shared/activity.ts', { file: `${root}/src/shared/activity.ts`, subagent }, {}, 1),
  ...call(470, 'tu-7', 'TodoWrite', 'todo', 'Update todos', {
    todos: [
      { content: 'Pass DECK_TERM_ID into the pty env', status: 'in_progress' },
      { content: 'Report exit codes', status: 'pending' },
      { content: 'Run npm test', status: 'pending' },
    ],
  }, {}, 0),
  ...call(440, 'tu-8', 'Edit', 'edit', 'Edit src/main/pty.ts', { file: `${root}/src/main/pty.ts` }, { diffs: [{ before: ptyBefore, after: ptyAfter }] }, 1),
  ...call(400, 'tu-9', 'Bash', 'run', 'npm test', {}, {
    output: '> deck@0.1.4 test\n> vitest run\n\n ✓ tests/pty.test.ts (6)\n ✓ tests/activity.test.ts (11)\n ✗ tests/hooks.test.ts (4)\n   → expected exit code 0, got 1\n\n Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 20 passed (21)',
    failed: true,
  }, 12),
  ...call(360, 'tu-10', 'Bash', 'run', 'npx tsc --noEmit -p tsconfig.node.json', {}, {
    output: "src/main/pty.ts(42,23): error TS2339: Property 'onExit' does not exist on type 'PtyOptions'.",
    failed: true,
  }, 6),
  ev(300, { kind: 'stop', title: 'Turn ended' }),
  ev(120, { kind: 'prompt', title: 'Add onExit to PtyOptions and rerun.' }),
  ev(30, { kind: 'tool', phase: 'pre', toolUseId: 'tu-11', tool: 'Bash', category: 'run', title: 'npm test' }),
];

// Tab '2', the worker.
const two = (secondsAgo, fields) => ({ seq: ++seq, at: at(secondsAgo), termId: '2', sessionId: 'sess-2', ...fields });
events.push(
  two(200, { kind: 'prompt', title: 'Document the activity contract in docs/activity.md.' }),
  two(190, { kind: 'tool', phase: 'post', toolUseId: 'w-1', tool: 'Read', category: 'read', title: 'Read src/shared/activity.ts', file: `${root}/src/shared/activity.ts` }),
  two(150, { kind: 'tool', phase: 'post', toolUseId: 'w-2', tool: 'Write', category: 'write', title: 'Write docs/activity.md', file: `${root}/docs/activity.md`, diffs: [{ before: '', after: '# Activity\n\nDeck records each agent\'s tool calls from its hooks.\n' }] }),
);
events.sort((a, b) => a.seq - b.seq);

const tree = [
  {
    termId: '1', title: 'Manager: hooks work', status: 'working', manager: true, group: 'hooks',
    current: 'Bash: npm test', edits: 1, lastAt: at(30),
    subagents: [{ id: 'sub-2', type: 'general-purpose', description: 'Check the exit code path', running: true, at: at(20) }, { id: 'sub-1', type: 'Explore', description: 'Explore the hooks', running: false, at: at(560) }],
  },
  { termId: '2', title: 'Worker: docs', status: 'idle', parent: '1', manager: false, group: 'hooks', edits: 1, lastAt: at(150), subagents: [] },
];

module.exports = { events, tree };
