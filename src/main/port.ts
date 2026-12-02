// deck's local HTTP port, where agent hooks report and deck's own assistants
// reach their MCP tools. A dev run listens one port up, so it never collides
// with the installed app.
//
// Electron sets defaultApp when it was started with a script instead of from
// a packaged bundle — the same signal as app.isPackaged, but without pulling
// electron into the modules that need the port (the tests import them
// directly, outside Electron).
export const DEFAULT_SERVER_PORT = 47800;

// On Windows, WSL's mirrored networking reserves a block of 4096 Windows ports
// for Linux's ephemeral range (44620-48715 on the machine this was found on),
// and 47800 lands inside it: listen() fails with EADDRINUSE although nothing
// shows as listening, so hooks and MCP never reach deck. 37800 sits below that
// block and below Windows' own dynamic range (49152+). DECK_SERVER_PORT
// overrides both, for a machine where WSL picks a different block.
const WINDOWS_SERVER_PORT = 37800;
const basePort = Number(process.env.DECK_SERVER_PORT) || (process.platform === "win32" ? WINDOWS_SERVER_PORT : DEFAULT_SERVER_PORT);

// Terminals are handed this as DECK_PORT, so hooks follow it wherever it is.
export const SERVER_PORT = process.defaultApp ? basePort + 1 : basePort;
