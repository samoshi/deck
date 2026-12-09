import { useCallback, useRef } from "react";
import { Icon } from "../board/icons.js";
import { useTabs } from "../store.js";
import { TerminalView } from "../terminal/TerminalView.js";
import { ClaudeView } from "../watch/ClaudeView.js";
import { Divider, useWorkMode } from "./WorkMode.js";

// The middle of the window in the three work modes (see WorkMode.tsx). The
// terminal slot is always the first child, whatever the mode, so switching
// never remounts a terminal; the order on screen comes from the flex
// direction: a row for Split, a reversed column for the Claude drawer.

export function WorkArea({ visible }: { visible: boolean }) {
  const { mode, splitRatio, setSplitRatio, drawerHeight, setDrawerHeight, drawerOpen, setDrawerOpen } = useWorkMode();
  const { tabs, activeId, focusTab } = useTabs();
  const box = useRef<HTMLDivElement>(null);
  const tabTitle = useCallback((termId: string) => tabs.find((tab) => tab.termId === termId)?.title ?? "Tab", [tabs]);
  const activeTitle = activeId ? tabTitle(activeId) : "No tab";

  const claudeMode = mode === "claude";
  const terminalShown = visible && (!claudeMode || drawerOpen);
  const slotStyle = mode === "split" ? { width: `${splitRatio * 100}%` } : claudeMode ? { height: drawerOpen ? drawerHeight : 0 } : undefined;

  const dragSplit = (x: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect?.width) setSplitRatio((x - rect.left) / rect.width);
  };
  const dragDrawer = (y: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect) setDrawerHeight(Math.min(rect.height - 160, rect.bottom - y - 30));
  };

  return (
    <div ref={box} data-work-mode={mode} className={`${visible ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 ${claudeMode ? "flex-col-reverse" : "flex-row"}`}>
      {/* overflow-hidden: nothing of the terminal side (its canvas panel) may
          paint over the Claude view next to it. */}
      <div className={`relative flex min-h-0 min-w-0 overflow-hidden ${mode === "sam" ? "flex-1" : "shrink-0"}`} style={slotStyle}>
        <TerminalView visible={terminalShown} />
      </div>
      {claudeMode && (
        <div className="flex h-[30px] shrink-0 items-center gap-2 border-t border-edge bg-panel px-3 font-sans text-[11px]">
          <button onClick={() => setDrawerOpen(!drawerOpen)} aria-label={drawerOpen ? "Fold the terminal" : "Show the terminal"} aria-expanded={drawerOpen}
            className="flex items-center gap-1.5 text-mut hover:text-ink">
            <Icon name={drawerOpen ? "expandDown" : "expandUp"} size={12} />
            <Icon name="terminal" size={12} />
            <span className="max-w-[360px] truncate">{activeTitle}</span>
          </button>
          <span className="text-dim">Terminal</span>
        </div>
      )}
      {mode === "split" && <Divider axis="x" label="Resize the split" onDrag={dragSplit} />}
      {claudeMode && drawerOpen && <Divider axis="y" label="Resize the terminal drawer" onDrag={dragDrawer} />}
      {mode !== "sam" && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col border-edge bg-bg">
          <ClaudeView focusTermId={activeId ?? null} onFocusTerm={focusTab} tabTitle={tabTitle} onPopOut={() => void window.deck.popout.open("claude")} />
        </div>
      )}
    </div>
  );
}
