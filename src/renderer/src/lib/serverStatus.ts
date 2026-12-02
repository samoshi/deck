import { useEffect, useState } from "react";
import type { ServerStatus } from "../../../main/serverSupervisor.js";

/** What to tell the user about deck's local server, or nothing while it is
 *  fine. Hooks, the canvas, review and the agent tools all go through it, so
 *  a server that cannot listen must not look like a quiet deck. */
export function serverNotice(status: ServerStatus | undefined): { label: string; detail: string } | undefined {
  if (!status || status.state !== "retrying") return undefined;
  const why = status.error ? ` (${status.error})` : "";
  return {
    label: "Server down",
    detail: `Deck's local server is not listening${why}, so live status, the canvas, review and the agent tools are off. Deck keeps retrying; click to retry now. Details in deck-main.log.`,
  };
}

export function useServerStatus(): ServerStatus | undefined {
  const [status, setStatus] = useState<ServerStatus>();
  useEffect(() => {
    let live = true;
    void window.deck.server.status().then((next) => { if (live) setStatus(next); });
    const off = window.deck.server.onStatus(setStatus);
    return () => { live = false; off(); };
  }, []);
  return status;
}
