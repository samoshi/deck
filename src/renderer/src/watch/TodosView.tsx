import { useMemo } from "react";
import { Card, Empty, TodoList } from "./FocusPane.js";
import { ago, type Row } from "./model.js";

// Todos: the latest list each tab in scope wrote.

export function TodosView({ rows, tabTitle, now }: { rows: Row[]; tabTitle: (termId: string) => string; now: number }) {
  const lists = useMemo(() => {
    const latest = new Map<string, Row>();
    for (const row of rows) if (row.event.todos?.length) latest.set(row.event.termId ?? "", row);
    return [...latest.entries()].sort(([, a], [, b]) => b.at - a.at);
  }, [rows]);
  if (!lists.length) return <Empty icon="checkSquare" title="No todo lists yet">When Claude plans its work with a todo list, the latest one for each tab shows here.</Empty>;
  return (
    <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3 overflow-y-auto p-3">
      {lists.map(([termId, row]) => (
        <div key={termId} className="flex flex-col">
          <div className="flex items-center gap-2 px-1 pb-1 text-[11px]">
            <span className="truncate text-soft">{termId ? tabTitle(termId) : "Unknown tab"}</span>
            <span className="ml-auto text-[10px] text-dim">{ago(row.at, now)}</span>
          </div>
          <Card><TodoList todos={row.event.todos ?? []} /></Card>
        </div>
      ))}
    </div>
  );
}
