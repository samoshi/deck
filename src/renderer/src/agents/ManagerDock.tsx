import { useCallback, useEffect, useMemo, useState } from "react";
import type { View } from "../App.js";
import type { ActivityNode } from "../../../shared/activity.js";
import { Icon } from "../board/icons.js";
import { useAgentSessions } from "../lib/useSessions.js";
import { useTabs } from "../store.js";
import { useWorkMode } from "../chrome/WorkMode.js";
import { AgentChat } from "./AgentChat.js";
import { useAttentionCount } from "./attention.js";

// The bottom-right corner: your managers. A manager is a Claude tab that runs
// its own group of workers; start as many as you like, each for one stream of
// work. The dock lists them with their workers and subagents, and the old
// "Ask deck" assistant lives in its second tab.

const STATUS_DOT: Record<string, string> = {
  working: "bg-accent animate-pulse",
  needs_input: "bg-orange",
  needs_review: "bg-blue",
  idle: "bg-dim",
  ended: "bg-edge3",
};

function useTree(): ActivityNode[] {
  const [tree, setTree] = useState<ActivityNode[]>([]);
  const sessions = useAgentSessions();
  const refresh = useCallback(() => { void window.deck.activity?.tree().then(setTree).catch(() => {}); }, []);
  useEffect(() => {
    refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = window.deck.activity?.onChanged(() => { clearTimeout(timer); timer = setTimeout(refresh, 300); });
    return () => { clearTimeout(timer); off?.(); };
  }, [refresh]);
  // Status changes come through sessions, not activity.
  useEffect(refresh, [sessions, refresh]);
  return tree;
}

function NodeRow({ node, depth, onOpen, onWatch }: { node: ActivityNode; depth: number; onOpen: (id: string) => void; onWatch: (id: string) => void }) {
  return (
    <div data-manager-node={node.termId} className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-card" style={{ paddingLeft: 8 + depth * 16 }}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[node.status] ?? "bg-dim"}`} title={node.status.replace("_", " ")} />
      <button onClick={() => onOpen(node.termId)} className="min-w-0 flex-1 text-left" title="Open this tab">
        <div className={`truncate text-[12px] ${node.manager ? "font-semibold text-ink" : "text-soft"}`}>{node.title}</div>
        <div className="truncate text-[11px] text-dim">{node.current ?? (node.status === "working" ? "Thinking…" : node.edits ? `${node.edits} edit${node.edits === 1 ? "" : "s"}` : node.status.replace("_", " "))}</div>
      </button>
      <button onClick={() => onWatch(node.termId)} aria-label={`Watch ${node.title}`} title="Watch it in the Claude view" className="rounded p-1 text-dim opacity-0 hover:text-ink group-hover:opacity-100"><Icon name="eye" size={12} /></button>
    </div>
  );
}

function NewManager({ onStarted, onCancel }: { onStarted: (termId: string) => void; onCancel: () => void }) {
  const { tabs, activeId } = useTabs();
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState(() => tabs.find((tab) => tab.termId === activeId)?.cwd ?? "");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const { termId } = await window.deck.managers.start({ name, cwd: cwd || undefined, prompt });
      onStarted(termId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  const input = "w-full rounded-md border border-edge bg-bg px-2.5 py-1.5 text-[12px] text-ink outline-none placeholder:text-dim focus:border-edge3";
  return (
    <form aria-label="New manager" className="flex flex-col gap-2 border-b border-edge p-3" onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <input autoFocus aria-label="Manager name" placeholder="Name, e.g. Website or Infra" value={name} onChange={(e) => setName(e.target.value)} className={input} />
      <input aria-label="Manager folder" placeholder="Folder it starts in" value={cwd} onChange={(e) => setCwd(e.target.value)} className={`${input} font-mono`} />
      <textarea aria-label="Manager brief" placeholder="What should it get done? (optional; you can tell it later)" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} className={`${input} resize-none`} />
      {error && <div className="text-[11px] text-red">{error}</div>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md px-2.5 py-1 text-[12px] text-mut hover:text-ink">Cancel</button>
        <button type="submit" disabled={busy} className="rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-bg disabled:opacity-50">{busy ? "Starting…" : "Start manager"}</button>
      </div>
    </form>
  );
}

export function ManagerDock({ onView }: { onView: (view: View) => void }) {
  const [open, setOpen] = useState(() => localStorage.getItem("deck.manager.dock") === "open");
  const [tab, setTab] = useState<"managers" | "ask">(() => (localStorage.getItem("deck.manager.tab") === "ask" ? "ask" : "managers"));
  const [creating, setCreating] = useState(false);
  const sessions = useAgentSessions();
  const attention = useAttentionCount();
  const tree = useTree();
  const { focusTab } = useTabs();
  const { setMode } = useWorkMode();
  const toggle = (next: boolean) => { localStorage.setItem("deck.manager.dock", next ? "open" : "closed"); setOpen(next); };
  const pickTab = (next: "managers" | "ask") => { localStorage.setItem("deck.manager.tab", next); setTab(next); };

  // Managers first, each with the tabs it started or that sit in its group;
  // everything else after, under "Other agents".
  const { managers, others } = useMemo(() => {
    const managerNodes = tree.filter((node) => node.manager);
    const claimed = new Set<string>(managerNodes.map((m) => m.termId));
    const withWorkers = managerNodes.map((manager) => {
      const workers = tree.filter((node) => !node.manager && (node.parent === manager.termId || (manager.group && node.group === manager.group)));
      for (const worker of workers) claimed.add(worker.termId);
      return { manager, workers };
    });
    return { managers: withWorkers, others: tree.filter((node) => !claimed.has(node.termId)) };
  }, [tree]);
  const working = tree.filter((node) => node.status === "working").length;

  const openTab = (termId: string) => { onView("terminal"); focusTab(termId); };
  const watch = (termId: string) => { onView("terminal"); focusTab(termId); setMode("claude"); };

  if (!open) {
    return (
      <button onClick={() => toggle(true)} aria-label="Open managers" title="Your managers and their agents"
        className="fixed font-sans bottom-4 right-4 z-40 flex items-center gap-2 rounded-full border border-edge2 bg-panel px-3.5 py-2 text-[12px] text-ink shadow-[0_8px_30px_#0008] hover:border-edge3">
        <Icon name="sparkle" size={14} className="text-accent" />
        Managers
        {managers.length > 0 && <span className="text-dim">{managers.length}</span>}
        {working > 0 && <span className="h-2 w-2 animate-pulse rounded-full bg-accent" title={`${working} working`} />}
        {attention > 0 && <span className="rounded-full bg-orange px-1.5 text-[10px] font-bold text-bg">{attention}</span>}
      </button>
    );
  }

  return (
    <section aria-label="Managers dock" className="fixed font-sans bottom-4 right-4 z-40 flex h-[600px] max-h-[calc(100vh-6rem)] w-[440px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-edge2 bg-panel shadow-[0_12px_40px_#000a]">
      <div className="flex items-center gap-1 border-b border-edge px-3 py-2">
        {(["managers", "ask"] as const).map((id) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => pickTab(id)}
            className={`rounded-md px-2.5 py-1 text-[12px] ${tab === id ? "bg-card2 font-semibold text-ink" : "text-mut hover:text-soft"}`}>
            {id === "managers" ? "Managers" : "Ask deck"}
          </button>
        ))}
        {tab === "managers" && <button onClick={() => setCreating((c) => !c)} aria-label="New manager" title="Start a manager session" className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-accent hover:bg-card"><Icon name="plus" size={12} />New</button>}
        {tab === "ask" && <button onClick={() => { toggle(false); onView("agent"); }} aria-label="Open agent page" title="Open the agent page" className="ml-auto rounded p-1 text-dim hover:text-ink"><Icon name="expand" size={12} /></button>}
        <button onClick={() => toggle(false)} aria-label="Close managers dock" className="rounded p-1 text-dim hover:text-ink"><Icon name="x" size={12} /></button>
      </div>
      {tab === "ask" ? <AgentChat compact sessions={sessions.filter((s) => s.status !== "ended")} /> : (
        <div className="flex min-h-0 flex-1 flex-col">
          {creating && <NewManager onCancel={() => setCreating(false)} onStarted={(termId) => { setCreating(false); openTab(termId); }} />}
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {!managers.length && !creating && (
              <div className="m-2 rounded-lg border border-dashed border-edge2 p-4 text-[12px] leading-relaxed text-mut">
                <div className="mb-1 font-semibold text-soft">No managers yet</div>
                A manager is a Claude session that runs its own group of worker agents for one stream of work, and keeps your canvas up to date. Start one per project or goal.
                <button onClick={() => setCreating(true)} className="mt-3 block rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-bg">Start a manager</button>
              </div>
            )}
            {managers.map(({ manager, workers }) => (
              <div key={manager.termId} className="mb-2 rounded-lg border border-edge bg-bg/40 py-1">
                <NodeRow node={manager} depth={0} onOpen={openTab} onWatch={watch} />
                {workers.map((worker) => (
                  <div key={worker.termId}>
                    <NodeRow node={worker} depth={1} onOpen={openTab} onWatch={watch} />
                    {worker.subagents.filter((s) => s.running).map((sub) => <div key={sub.id} className="truncate py-0.5 text-[11px] text-dim" style={{ paddingLeft: 48 }}>↳ {sub.description ?? sub.type ?? "subagent"}</div>)}
                  </div>
                ))}
                {manager.subagents.filter((s) => s.running).map((sub) => <div key={sub.id} className="truncate py-0.5 text-[11px] text-dim" style={{ paddingLeft: 32 }}>↳ {sub.description ?? sub.type ?? "subagent"}</div>)}
                {!workers.length && <div className="px-3 pb-1 text-[11px] text-dim" style={{ paddingLeft: 26 }}>No workers yet</div>}
              </div>
            ))}
            {others.length > 0 && <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-dim">Other agents</div>}
            {others.map((node) => <NodeRow key={node.termId} node={node} depth={0} onOpen={openTab} onWatch={watch} />)}
          </div>
        </div>
      )}
    </section>
  );
}
