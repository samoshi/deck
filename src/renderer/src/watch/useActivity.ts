import { useEffect, useRef, useState } from "react";
import type { ActivityEvent, ActivityNode } from "../../../shared/activity.js";
import { activityApi, type ReadFileResult } from "./api.js";

const KEEP = 600;

export interface ActivityState {
  events: ActivityEvent[];
  tree: ActivityNode[];
  /** The first load finished (or there is no bridge). */
  ready: boolean;
  available: boolean;
}

function merge(current: ActivityEvent[], fresh: ActivityEvent[]): ActivityEvent[] {
  if (!fresh.length) return current;
  const seen = new Set(current.map((event) => event.seq));
  const added = fresh.filter((event) => !seen.has(event.seq));
  if (!added.length) return current;
  const next = current.concat(added);
  // Pushes arrive in order; sort only when one slipped in behind.
  if (current.length && added.some((event) => event.seq < current[current.length - 1].seq)) next.sort((a, b) => a.seq - b.seq);
  return next.length > KEEP ? next.slice(-KEEP) : next;
}

/** The activity of one tab (or of every tab, for null), kept live. */
export function useActivity(termId: string | null): ActivityState {
  const api = activityApi();
  const [state, setState] = useState<ActivityState>({ events: [], tree: [], ready: !api, available: Boolean(api) });
  const treeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!api) return;
    let alive = true;
    let buffered: ActivityEvent[] = [];
    let loaded = false;
    const refreshTree = () => {
      clearTimeout(treeTimer.current);
      treeTimer.current = setTimeout(() => {
        api.tree().then((tree) => { if (alive) setState((s) => ({ ...s, tree })); }).catch(() => undefined);
      }, 250);
    };
    const off = api.onChanged((fresh) => {
      const mine = termId === null ? fresh : fresh.filter((event) => event.termId === termId);
      if (!loaded) buffered = buffered.concat(mine);
      else if (mine.length) setState((s) => ({ ...s, events: merge(s.events, mine) }));
      refreshTree();
    });
    setState((s) => ({ ...s, events: [], ready: false }));
    Promise.all([api.list(termId).catch(() => []), api.tree().catch(() => [])]).then(([events, tree]) => {
      if (!alive) return;
      loaded = true;
      setState({ events: merge(merge([], events), buffered), tree, ready: true, available: true });
      buffered = [];
    });
    return () => { alive = false; off?.(); clearTimeout(treeTimer.current); };
  }, [api, termId]);

  return state;
}

/** A file's current text, read through the bridge; `key` re-reads it. */
export function useFileText(file: string | undefined, key?: unknown): ReadFileResult | undefined {
  const [result, setResult] = useState<ReadFileResult | undefined>();
  useEffect(() => {
    setResult(undefined);
    const api = activityApi();
    if (!file) return;
    if (!api) { setResult({ ok: false, error: "File reading is not available in this build." }); return; }
    let alive = true;
    api.readFile(file)
      .then((r) => { if (alive) setResult(r); })
      .catch((error: unknown) => { if (alive) setResult({ ok: false, error: String(error) }); });
    return () => { alive = false; };
  }, [file, key]);
  return result;
}

/** Date.now(), refreshed every `ms`, so relative times stay true. */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
