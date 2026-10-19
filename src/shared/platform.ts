// The OS deck runs on, readable from the main process and the renderer alike:
// the renderer has navigator but no process, and main has process (and, on
// recent Node, a navigator that reports the same thing).

const platformName = (globalThis as { process?: { platform?: string } }).process?.platform
  ?? (globalThis as { navigator?: { platform?: string } }).navigator?.platform
  ?? "";

export const isMac = /^(darwin|Mac)/.test(platformName);
export const isWindows = /^(win32|Win)/.test(platformName);

// On Windows the terminals run PowerShell, unless deck runs them in WSL (see
// main/platform.ts), where they run bash as on a Mac. Main reads that from its
// environment, the renderer from the preload, which shares it.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const viaWsl = env ? env.DECK_WSL !== "0" : (globalThis as { deck?: { viaWsl?: boolean } }).deck?.viaWsl === true;

/** Whether deck's terminals run PowerShell rather than a POSIX shell. */
export const powerShellTerminals = isWindows && !viaWsl;

/** Quotes one argument for the shell deck's terminals run: POSIX single
 *  quotes, or PowerShell's, where a quote is escaped by doubling it. */
export function shellQuote(text: string, windows = powerShellTerminals): string {
  return windows ? `'${text.replaceAll("'", "''")}'` : `'${text.replaceAll("'", "'\"'\"'")}'`;
}

/** Like shellQuote, but leaves plain words and paths as they are. */
export function shellArg(text: string, windows = powerShellTerminals): string {
  return (windows ? /[^\w./\\:-]/ : /[^\w./-]/).test(text) ? shellQuote(text, windows) : text;
}

/** The last segment of a path in either separator style. */
export function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}
