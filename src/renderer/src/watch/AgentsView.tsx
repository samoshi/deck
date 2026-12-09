import type { ActivityNode } from "../../../shared/activity.js";
import { Icon } from "../board/icons.js";
import { Empty } from "./FocusPane.js";
import { ago } from "./model.js";

// Agents: each manager with its workers under it, then every other tab, each
// with what it runs now and the subagents it started.

export function statusDot(status: string): string {
  if (status === "working") return "bg-accent animate-pulse";
  if (status === "needs_input") return "bg-orange";
  if (status === "ended") return "bg-edge3";
  return "bg-dim/60";
}

const STATUS_LABEL: Record<string, string> = { working: "working", needs_input: "needs input", idle: "idle", ended: "ended" };

export function AgentsView({ tree, focusTermId, onFocusTerm, tabTitle, now }: {
  tree: ActivityNode[];
  focusTermId: string | null;
  onFocusTerm: (termId: string) => void;
  tabTitle: (termId: string) => string;
  now: number;
}) {
  if (!tree.length) return <Empty icon="sparkle" title="No Claude tabs yet">Start a Claude tab; it shows here with its status, its current tool and its subagents.</Empty>;
  const managers = tree.filter((n) => n.manager);
  const placed = new Set<string>();
  const teams = managers.map((m) => {
    placed.add(m.termId);
    const workers = tree.filter((n) => !n.manager && !placed.has(n.termId) && (n.parent === m.termId || (m.group !== undefined && n.group === m.group)));
    workers.forEach((w) => placed.add(w.termId));
    return { manager: m, workers };
  });
  const others = tree.filter((n) => !placed.has(n.termId));
  const props = { focusTermId, onFocusTerm, tabTitle, now };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      {teams.map(({ manager, workers }) => (
        <div key={manager.termId} className="mb-3 rounded-lg border border-edge2 bg-card/50 p-1.5">
          <AgentNode node={manager} {...props} />
          {workers.length > 0 && (
            <div className="ml-4 mt-0.5 border-l border-edge2 pl-2">
              {workers.map((w) => <AgentNode key={w.termId} node={w} {...props} />)}
            </div>
          )}
        </div>
      ))}
      {others.length > 0 && (
        <>
          {teams.length > 0 && <div className="px-2 pb-1 pt-1 text-[10.5px] uppercase tracking-wide text-dim">Other tabs</div>}
          <div className="flex flex-col gap-0.5">{others.map((n) => <AgentNode key={n.termId} node={n} {...props} />)}</div>
        </>
      )}
    </div>
  );
}

function AgentNode({ node, focusTermId, onFocusTerm, tabTitle, now }: { node: ActivityNode; focusTermId: string | null; onFocusTerm: (termId: string) => void; tabTitle: (termId: string) => string; now: number }) {
  const title = node.title || tabTitle(node.termId);
  const focused = node.termId === focusTermId;
  return (
    <div data-agent-node={node.termId}>
      <button onClick={() => onFocusTerm(node.termId)} title={`Go to ${title}`}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${focused ? "bg-card2 ring-1 ring-edge3" : "hover:bg-card"}`}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot(node.status)}`} title={STATUS_LABEL[node.status] ?? node.status} />
        {node.manager && <Icon name="layers" size={12} className="text-accent" title="Manager" />}
        <span className={`min-w-0 truncate text-[12.5px] ${node.status === "ended" ? "text-dim" : "text-ink"}`}>{title}</span>
        <span className={`shrink-0 text-[10.5px] ${node.status === "needs_input" ? "text-orange" : "text-dim"}`}>{STATUS_LABEL[node.status] ?? node.status}</span>
        <span className="min-w-0 flex-1" />
        {node.current && <span className="min-w-0 max-w-[45%] truncate rounded bg-accent/10 px-1.5 text-[10.5px] text-accent" title={node.current}>{node.current}</span>}
        {node.edits > 0 && <span className="shrink-0 text-[10.5px] text-green/90" title={`${node.edits} edits`}><Icon name="pencil" size={10} /> {node.edits}</span>}
        {node.lastAt > 0 && <span className="w-7 shrink-0 text-right text-[10px] text-dim">{ago(node.lastAt, now)}</span>}
      </button>
      {node.subagents.length > 0 && (
        <div className="ml-5 border-l border-edge pl-2">
          {node.subagents.slice(0, 8).map((s) => (
            <div key={s.id} className="flex items-center gap-2 px-2 py-0.5 text-[11px]">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.running ? "animate-pulse bg-accent" : "bg-edge3"}`} />
              <span className={`min-w-0 flex-1 truncate ${s.running ? "text-soft" : "text-dim"}`}>{s.description ?? s.type ?? "Subagent"}</span>
              {s.type && <span className="shrink-0 text-[10px] text-dim">{s.type}</span>}
              <span className="w-7 shrink-0 text-right text-[10px] text-dim">{ago(s.at, now)}</span>
            </div>
          ))}
          {node.subagents.length > 8 && <div className="px-2 text-[10px] text-dim">{node.subagents.length - 8} more</div>}
        </div>
      )}
    </div>
  );
}
