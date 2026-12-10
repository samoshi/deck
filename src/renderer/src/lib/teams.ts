import { useEffect, useState } from "react";
import type { ActivityNode } from "../../../shared/activity.js";

// A team is a manager and the tabs that work for it: the ones it started,
// and the ones in its group (which survives a restart, unlike the link). Each
// team keeps its own list of things for the user on the canvas; tabs with no
// manager share one.

export const LOOSE = "";

export function teamOf(termId: string | undefined, nodes: ActivityNode[], groupOf: (termId: string) => string | undefined): string {
  if (!termId) return LOOSE;
  const byId = new Map(nodes.map((node) => [node.termId, node]));
  const node = byId.get(termId);
  if (node?.manager) return termId;
  if (node?.parent && byId.get(node.parent)?.manager) return node.parent;
  const group = groupOf(termId);
  if (group) {
    const manager = nodes.find((other) => other.manager && groupOf(other.termId) === group);
    if (manager) return manager.termId;
  }
  return LOOSE;
}

/** Which tabs are managers and who started whom, kept fresh. */
export function useTeams(): ActivityNode[] {
  const [nodes, setNodes] = useState<ActivityNode[]>([]);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => void window.deck.activity.tree().then((tree) => { if (!cancelled) setNodes(tree); }).catch(() => {});
    load();
    // New workers and managers show up as activity; a slow poll covers the rest.
    const off = window.deck.activity.onChanged(() => { clearTimeout(timer); timer = setTimeout(load, 800); });
    const poll = setInterval(load, 10_000);
    return () => { cancelled = true; off(); clearTimeout(timer); clearInterval(poll); };
  }, []);
  return nodes;
}
