import http from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { portCandidates, superviseServer, type ServerStatus, type Supervisor } from "../src/main/serverSupervisor.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

/** A port that was free a moment ago. */
async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/** Holds a port the way WSL's reservation does as far as listen() can tell. */
async function occupy(port: number): Promise<net.Server> {
  const holder = net.createServer((socket) => socket.end());
  await new Promise<void>((resolve) => holder.listen(port, "127.0.0.1", resolve));
  cleanup.push(() => holder.close());
  return holder;
}

function start(opts: Partial<Parameters<typeof superviseServer>[0]> & { candidates: number[] }) {
  const servers: http.Server[] = [];
  const lines: string[] = [];
  const statuses: ServerStatus[] = [];
  const supervisor: Supervisor = superviseServer({
    create: () => {
      const server = http.createServer((_req, res) => res.end("deck"));
      servers.push(server);
      return server;
    },
    log: (line) => lines.push(line),
    onStatus: (status) => statuses.push(status),
    busyDelayMs: 20,
    backoffMs: 20,
    maxBackoffMs: 40,
    ...opts,
  });
  cleanup.push(() => supervisor.stop());
  return { supervisor, servers, lines, statuses };
}

async function until(check: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function get(port: number): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/`);
  return res.text();
}

describe("portCandidates", () => {
  it("tries the last run's port, the default, two below it, then an OS-assigned port", () => {
    expect(portCandidates(37800, 27800)).toEqual([27800, 37800, 17800, 0]);
    expect(portCandidates(37800)).toEqual([37800, 27800, 17800, 0]);
  });

  it("drops ports that cannot be listened on and keeps each port once", () => {
    expect(portCandidates(47801, 47801)).toEqual([47801, 37801, 27801, 0]);
    expect(portCandidates(12000, 99999)).toEqual([12000, 2000, 0]);
    expect(portCandidates(5000, Number.NaN)).toEqual([5000, 0]);
  });
});

describe("superviseServer", () => {
  it("listens on the first candidate and says so", async () => {
    const port = await freePort();
    const { supervisor, lines } = start({ candidates: [port, 0] });
    await supervisor.ready;
    expect(supervisor.status()).toMatchObject({ state: "listening", port, requestedPort: port, error: undefined });
    expect(await get(port)).toBe("deck");
    expect(lines.at(-1)).toBe(`server: listening on 127.0.0.1:${port}`);
  });

  it("falls back at once from a port that is taken while nothing answers there, and keeps the reason", async () => {
    const port = await freePort();
    await occupy(port);
    let bound = 0;
    const { supervisor, lines } = start({ candidates: [port, 0], answers: async () => false, onListening: (p) => (bound = p) });
    await supervisor.ready;
    const status = supervisor.status();
    expect(status.state).toBe("listening");
    expect(status.port).not.toBe(port);
    expect(bound).toBe(status.port);
    expect(status.error).toBe(`EADDRINUSE on 127.0.0.1:${port}`);
    expect(await get(status.port!)).toBe("deck");
    expect(lines.some((line) => line.includes(`cannot listen, EADDRINUSE on 127.0.0.1:${port}`))).toBe(true);
    expect(lines.at(-1)).toContain(`instead of ${port}`);
  });

  it("waits for a previous owner that still answers to let go, rather than moving", async () => {
    const port = await freePort();
    const holder = await occupy(port);
    setTimeout(() => holder.close(), 60);
    const { supervisor } = start({ candidates: [port, 0] });
    await supervisor.ready;
    expect(supervisor.status()).toMatchObject({ state: "listening", port, error: undefined });
  });

  it("keeps retrying when no candidate binds, logs it once, and recovers when the port frees", async () => {
    const port = await freePort();
    const holder = await occupy(port);
    const { supervisor, lines } = start({ candidates: [port], answers: async () => false });
    await supervisor.ready;
    expect(supervisor.status()).toMatchObject({ state: "retrying", error: `EADDRINUSE on 127.0.0.1:${port}` });
    await until(() => supervisor.status().failures >= 3);
    expect(lines.filter((line) => line.includes("cannot listen")).length).toBe(1);
    await new Promise<void>((resolve) => holder.close(() => resolve()));
    await until(() => supervisor.status().state === "listening");
    expect(supervisor.status()).toMatchObject({ port, failures: 0, error: undefined });
  });

  it("retries at once when asked, instead of waiting out the backoff", async () => {
    const port = await freePort();
    const holder = await occupy(port);
    const { supervisor } = start({ candidates: [port], answers: async () => false, backoffMs: 60_000, maxBackoffMs: 60_000 });
    await supervisor.ready;
    expect(supervisor.status().state).toBe("retrying");
    await new Promise<void>((resolve) => holder.close(() => resolve()));
    supervisor.retryNow();
    await until(() => supervisor.status().state === "listening", 1_000);
    expect(supervisor.status().port).toBe(port);
  });

  it("binds again, on the same port, when the server closes under it", async () => {
    const port = await freePort();
    const { supervisor, servers } = start({ candidates: [port, 0] });
    await supervisor.ready;
    servers.at(-1)!.close();
    await until(() => servers.length >= 2 && supervisor.status().state === "listening");
    expect(supervisor.status().port).toBe(port);
    expect(await get(port)).toBe("deck");
  });

  it("lets go of the port when stopped", async () => {
    const port = await freePort();
    const { supervisor } = start({ candidates: [port] });
    await supervisor.ready;
    supervisor.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const again = net.createServer();
    await new Promise<void>((resolve, reject) => { again.once("error", reject); again.listen(port, "127.0.0.1", resolve); });
    again.close();
  });
});
