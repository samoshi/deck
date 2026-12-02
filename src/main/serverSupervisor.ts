import type { Server } from "node:http";
import net from "node:net";

// Keeps deck's local HTTP server listening, and says so when it cannot.
//
// The server used to try its one port ten times, on EADDRINUSE only, and then
// give up without a word: hooks, the canvas, review and the MCP tools all went
// dead while deck looked fine. On Windows with WSL's mirrored networking that
// is not rare. WSL reserves a block of 4096 Windows ports for Linux's
// ephemeral range (net.ipv4.ip_local_port_range inside WSL), the block moves
// each time the WSL VM boots, and a Windows listen() on a port inside it fails
// with EADDRINUSE although nothing is listening there and netsh lists no
// exclusion. No fixed port is safe from that, so this tries a short list of
// candidates and ends on an OS-assigned port, which always binds, and it keeps
// retrying with backoff if even that fails.
//
// Kept free of Electron so the tests can run it against real sockets.

export type ServerState = "starting" | "listening" | "retrying";

export interface ServerStatus {
  state: ServerState;
  /** The port deck listens on, while listening. */
  port?: number;
  /** The first port tried: the one the last run used, else the channel's default. */
  requestedPort: number;
  /** The last bind failure, as "EADDRINUSE on 127.0.0.1:37800". While
   *  listening it is set only when deck had to fall back to another port. */
  error?: string;
  /** Rounds through every candidate that failed since deck last listened. */
  failures: number;
  /** When the state last changed, in ms since the epoch. */
  since: number;
}

export interface SuperviseOptions {
  /** A fresh, unbound server; a failed bind leaves its server unusable. */
  create: () => Server;
  host?: string;
  /** Ports in the order to try; 0 lets the OS pick one. */
  candidates: number[];
  log?: (line: string) => void;
  onStatus?: (status: ServerStatus) => void;
  onListening?: (port: number) => void;
  /** Something answering on a busy port is likely the previous deck letting
   *  go of it (a dev restart, a relaunch): wait for it this many times. */
  busyRetries?: number;
  busyDelayMs?: number;
  /** First and largest pause between rounds once every candidate failed. */
  backoffMs?: number;
  maxBackoffMs?: number;
  /** Whether something accepts connections on the port. */
  answers?: (host: string, port: number) => Promise<boolean>;
}

export interface Supervisor {
  /** Settles once the first round is over, listening or not. */
  ready: Promise<void>;
  status(): ServerStatus;
  /** Cuts the current pause short, when not listening. */
  retryNow(): void;
  stop(): void;
}

/** The ports to try: the one the last run listened on (its terminals carry it
 *  as DECK_PORT, and a relaunch keeps them running), the channel's default,
 *  two below it, then whatever the OS hands out. */
export function portCandidates(preferred: number, sticky?: number): number[] {
  const valid = (port: number | undefined): port is number =>
    port !== undefined && Number.isInteger(port) && (port === 0 || (port >= 1024 && port <= 65535));
  return [...new Set([sticky, preferred, preferred - 10_000, preferred - 20_000, 0].filter(valid))];
}

export function answersOn(host: string, port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (yes: boolean) => {
      socket.destroy();
      resolve(yes);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

function listenOn(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

const errorCode = (err: unknown) => (err as NodeJS.ErrnoException)?.code ?? (err instanceof Error ? err.message : String(err));

export function superviseServer(opts: SuperviseOptions): Supervisor {
  const host = opts.host ?? "127.0.0.1";
  const busyRetries = opts.busyRetries ?? 10;
  const busyDelayMs = opts.busyDelayMs ?? 500;
  const backoffMs = opts.backoffMs ?? 1_000;
  const maxBackoffMs = opts.maxBackoffMs ?? 30_000;
  const answers = opts.answers ?? answersOn;
  const log = (line: string) => opts.log?.(line);

  let status: ServerStatus = { state: "starting", requestedPort: opts.candidates[0] ?? 0, failures: 0, since: Date.now() };
  let server: Server | undefined;
  let lastPort: number | undefined;
  let stopped = false;
  let wake: (() => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  // One line per distinct failure until deck listens again, not one a second.
  const logged = new Set<string>();
  let settleReady!: () => void;
  const ready = new Promise<void>((resolve) => (settleReady = resolve));

  const set = (patch: Partial<ServerStatus>) => {
    const changed = patch.state !== undefined && patch.state !== status.state;
    status = { ...status, ...patch, since: changed ? Date.now() : status.since };
    opts.onStatus?.(status);
  };
  const pause = (ms: number) => new Promise<void>((resolve) => {
    wake = () => {
      clearTimeout(timer);
      wake = undefined;
      resolve();
    };
    timer = setTimeout(wake, ms);
  });

  async function round(): Promise<{ server: Server; port: number; error?: string } | { error: string }> {
    let error: string | undefined;
    const candidates = [...new Set([...(lastPort === undefined ? [] : [lastPort]), ...opts.candidates])];
    for (const port of candidates) {
      for (let attempt = 0; ; attempt++) {
        if (stopped) return { error: "stopped" };
        const candidate = opts.create();
        try {
          return { server: candidate, port: await listenOn(candidate, port, host), error };
        } catch (err) {
          candidate.close(() => {});
          const code = errorCode(err);
          error = `${code} on ${host}:${port}`;
          if (code === "EADDRINUSE" && port !== 0 && attempt < busyRetries && (await answers(host, port))) {
            await pause(busyDelayMs);
            continue;
          }
          if (!logged.has(error)) {
            logged.add(error);
            log(`server: cannot listen, ${error}${code === "EADDRINUSE" ? " (nothing answers there: a reserved port, such as WSL's mirrored block)" : ""}`);
          }
          break;
        }
      }
    }
    return { error: error ?? "no port to try" };
  }

  async function run(): Promise<void> {
    let delay = backoffMs;
    while (!stopped) {
      const result = await round();
      if (stopped) {
        if ("server" in result) result.server.close();
        return;
      }
      if ("server" in result) {
        const current = result.server;
        server = current;
        lastPort = result.port;
        logged.clear();
        const fellBack = result.port !== status.requestedPort;
        set({ state: "listening", port: result.port, error: fellBack ? result.error : undefined, failures: 0 });
        log(`server: listening on ${host}:${result.port}${fellBack ? ` instead of ${status.requestedPort} (${result.error})` : ""}`);
        opts.onListening?.(result.port);
        current.on("error", (err) => log(`server: ${errorCode(err)}`));
        current.once("close", () => {
          if (stopped || server !== current) return;
          server = undefined;
          log(`server: stopped listening on ${host}:${result.port}; binding again`);
          set({ state: "retrying", port: undefined, error: "closed unexpectedly" });
          void run();
        });
        settleReady();
        return;
      }
      set({ state: "retrying", port: undefined, error: result.error, failures: status.failures + 1 });
      if (status.failures === 1 || status.failures % 20 === 0)
        log(`server: not listening after ${status.failures} round(s), last ${result.error}; next try in ${Math.round(delay / 1000)}s`);
      settleReady();
      await pause(delay);
      delay = Math.min(delay * 2, maxBackoffMs);
    }
  }

  void run();

  return {
    ready,
    status: () => status,
    retryNow: () => {
      if (status.state === "retrying") wake?.();
    },
    stop: () => {
      stopped = true;
      wake?.();
      server?.close();
      server = undefined;
    },
  };
}
