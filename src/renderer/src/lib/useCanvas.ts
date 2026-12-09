import { useEffect, useState } from "react";
import type { CanvasFrame } from "../../../main/canvas.js";
import type { Board, BoardItem } from "../../../main/canvasBoard.js";

/** The drawings an agent posted for one terminal, kept current as new ones land. */
export function useCanvas(termId: string | undefined): CanvasFrame[] {
  const [frames, setFrames] = useState<CanvasFrame[]>([]);
  useEffect(() => {
    setFrames([]);
    if (!termId) return;
    let cancelled = false;
    void window.deck.canvas.get(termId).then((frames) => { if (!cancelled) setFrames(frames); }).catch(() => {});
    const off = window.deck.canvas.onChanged((id, frames) => { if (id === termId) setFrames(frames); });
    return () => { cancelled = true; off(); };
  }, [termId]);
  return frames;
}

const EMPTY: Board = { items: [], state: "idle", updatedAt: 0, agentAt: 0 };

/** The shared board of one terminal, kept current as either side changes it. */
export function useBoard(termId: string | undefined): Board {
  const [board, setBoard] = useState<Board>(EMPTY);
  useEffect(() => {
    setBoard(EMPTY);
    if (!termId) return;
    let cancelled = false;
    void window.deck.canvas.board(termId).then((board) => { if (!cancelled) setBoard(board); }).catch(() => {});
    const off = window.deck.canvas.onBoardChanged((id, board) => { if (id === termId) setBoard(board); });
    return () => { cancelled = true; off(); };
  }, [termId]);
  return board;
}

/** The person's open tasks and decisions across every terminal. */
export function useUserItems(): BoardItem[] {
  const [items, setItems] = useState<BoardItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    void window.deck.canvas.userItems().then((items) => { if (!cancelled) setItems(items); }).catch(() => {});
    const off = window.deck.canvas.onUserItemsChanged(setItems);
    return () => { cancelled = true; off(); };
  }, []);
  return items;
}
