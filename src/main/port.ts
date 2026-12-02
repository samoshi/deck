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
// for Linux's ephemeral range, and a listen() inside it fails with EADDRINUSE
// although nothing shows as listening. The block moves each time the WSL VM
// boots: 44620-48715 when 47800 was first lost to it, 36430-40525 on 2 Dec
// 2026, which took 37800 too. So this is only the first port tried; the
// server falls back to others (serverSupervisor.ts) and terminals are handed
// the port it actually got. DECK_SERVER_PORT overrides the first choice.
const WINDOWS_SERVER_PORT = 37800;
const basePort = Number(process.env.DECK_SERVER_PORT) || (process.platform === "win32" ? WINDOWS_SERVER_PORT : DEFAULT_SERVER_PORT);

/** The channel's first choice of port. */
export const SERVER_PORT = process.defaultApp ? basePort + 1 : basePort;

let boundPort: number | undefined;

/** The port the server listens on, or will try first while it starts.
 *  Terminals are handed this as DECK_PORT, so hooks follow it wherever it is. */
export function serverPort(): number {
  return boundPort ?? SERVER_PORT;
}

export function setServerPort(port: number): void {
  boundPort = port;
}
