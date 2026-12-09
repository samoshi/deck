import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

// Who the middle of the window is for. Sam: the terminals, as deck always
// was. Claude: what the agents are doing (the Claude view), with the terminal
// tucked in a drawer below. Split: both side by side, for working together.

export type WorkMode = "sam" | "claude" | "split";

export const WORK_MODES: { id: WorkMode; label: string; hint: string }[] = [
  { id: "sam", label: "Sam", hint: "Your terminals and canvas" },
  { id: "split", label: "Split", hint: "Terminals and the Claude view side by side" },
  { id: "claude", label: "Claude", hint: "What the agents are doing, with the terminal in a drawer" },
];

interface WorkModeState {
  mode: WorkMode;
  setMode: (mode: WorkMode) => void;
  cycle: () => void;
  /** Split: the terminal's share of the width. */
  splitRatio: number;
  setSplitRatio: (ratio: number) => void;
  /** Claude: the terminal drawer's height in px, and whether it is folded. */
  drawerHeight: number;
  setDrawerHeight: (height: number) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
}

const Ctx = createContext<WorkModeState | null>(null);

const stored = <T,>(key: string, fallback: T, parse: (raw: string) => T | undefined): T => {
  const raw = localStorage.getItem(key);
  return (raw === null ? undefined : parse(raw)) ?? fallback;
};
const number = (min: number, max: number) => (raw: string) => {
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;
};

export function WorkModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeRaw] = useState<WorkMode>(() => stored("deck.workMode", "sam", (raw) => (WORK_MODES.some((m) => m.id === raw) ? (raw as WorkMode) : undefined)));
  const [splitRatio, setSplitRaw] = useState(() => stored("deck.workMode.split", 0.5, number(0.2, 0.8)));
  const [drawerHeight, setDrawerRaw] = useState(() => stored("deck.workMode.drawer", 260, number(120, 2000)));
  const [drawerOpen, setDrawerOpenRaw] = useState(() => localStorage.getItem("deck.workMode.drawerOpen") !== "closed");
  const setMode = useCallback((next: WorkMode) => { localStorage.setItem("deck.workMode", next); setModeRaw(next); }, []);
  const cycle = useCallback(() => setModeRaw((current) => {
    const next = WORK_MODES[(WORK_MODES.findIndex((m) => m.id === current) + 1) % WORK_MODES.length].id;
    localStorage.setItem("deck.workMode", next);
    return next;
  }), []);
  const setSplitRatio = useCallback((ratio: number) => { const r = Math.min(0.8, Math.max(0.2, ratio)); localStorage.setItem("deck.workMode.split", String(r)); setSplitRaw(r); }, []);
  const setDrawerHeight = useCallback((height: number) => { const h = Math.max(120, Math.round(height)); localStorage.setItem("deck.workMode.drawer", String(h)); setDrawerRaw(h); }, []);
  const setDrawerOpen = useCallback((open: boolean) => { localStorage.setItem("deck.workMode.drawerOpen", open ? "open" : "closed"); setDrawerOpenRaw(open); }, []);
  return <Ctx.Provider value={{ mode, setMode, cycle, splitRatio, setSplitRatio, drawerHeight, setDrawerHeight, drawerOpen, setDrawerOpen }}>{children}</Ctx.Provider>;
}

export function useWorkMode(): WorkModeState {
  const state = useContext(Ctx);
  if (!state) throw new Error("useWorkMode outside WorkModeProvider");
  return state;
}

/** The Sam / Split / Claude switch in the titlebar. */
export function WorkModeSwitch({ onPick }: { onPick?: () => void }) {
  const { mode, setMode } = useWorkMode();
  return (
    <div role="radiogroup" aria-label="Work mode" className="no-drag flex h-7 items-center rounded-md bg-card p-0.5 text-[11px]">
      {WORK_MODES.map((m) => (
        <button key={m.id} role="radio" aria-checked={mode === m.id} aria-label={`${m.label} mode`} title={m.hint}
          onClick={() => { setMode(m.id); onPick?.(); }}
          className={`h-6 rounded px-2.5 ${mode === m.id ? "bg-card2 font-semibold text-ink shadow-[0_1px_0_#0006]" : "text-mut hover:text-soft"}`}>
          {m.label}
        </button>
      ))}
    </div>
  );
}

/** A bar the user drags to resize; reports the pointer's position. */
export function Divider({ axis, onDrag, label }: { axis: "x" | "y"; onDrag: (clientPos: number) => void; label: string }) {
  return (
    <div role="separator" aria-orientation={axis === "x" ? "vertical" : "horizontal"} aria-label={label}
      onPointerDown={(event) => {
        event.preventDefault();
        const target = event.currentTarget;
        target.setPointerCapture(event.pointerId);
        const move = (e: PointerEvent) => onDrag(axis === "x" ? e.clientX : e.clientY);
        const up = () => { target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", up); };
        target.addEventListener("pointermove", move);
        target.addEventListener("pointerup", up);
      }}
      className={`${axis === "x" ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"} shrink-0 bg-edge transition-colors hover:bg-accent/60`} />
  );
}
