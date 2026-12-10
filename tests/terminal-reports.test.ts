import { describe, expect, it } from "vitest";
import { isTerminalReport } from "../src/shared/terminalReports.js";

describe("isTerminalReport", () => {
  it("recognises what the terminal sends on its own", () => {
    for (const report of ["\x1b[I", "\x1b[O", "\x1b[12;40R", "\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[?2004;1$y", "\x1b]11;rgb:1e1e/1e1e/1e1e\x07", "\x1b]10;rgb:ffff/ffff/ffff\x1b\\", "\x1bP>|xterm.js(5.5)\x1b\\"]) {
      expect(isTerminalReport(report), JSON.stringify(report)).toBe(true);
    }
    expect(isTerminalReport("\x1b[O\x1b[12;40R")).toBe(true);
  });

  it("treats keystrokes and pastes as typing", () => {
    for (const typed of ["y", "\r", "\x03", "\x1b", "\x1b[A", "\x1b[1;5C", "\x1b[200~hello\x1b[201~", "\x1b[Ix"]) {
      expect(isTerminalReport(typed), JSON.stringify(typed)).toBe(false);
    }
  });
});
