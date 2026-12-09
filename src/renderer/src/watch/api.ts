import type { ActivityEvent, ActivityNode } from "../../../shared/activity.js";

// The slice of the preload API the Claude view reads. It is typed here, not in
// preload/api.d.ts, so the view compiles before (and without) the bridge; a
// missing bridge reads as "no activity yet" rather than a crash.

export type ReadFileResult = { ok: true; text: string } | { ok: false; error: string };

export interface ActivityApi {
  /** null = every tab; oldest first. */
  list(termId: string | null): Promise<ActivityEvent[]>;
  tree(): Promise<ActivityNode[]>;
  /** Fresh events, pushed live; returns an unsubscribe. */
  onChanged(cb: (fresh: ActivityEvent[]) => void): () => void;
  readFile(file: string): Promise<ReadFileResult>;
}

export function activityApi(): ActivityApi | undefined {
  return (window as unknown as { deck?: { activity?: ActivityApi } }).deck?.activity;
}
