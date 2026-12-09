import { describe, expect, it } from "vitest";
import { isWindows } from "../src/shared/platform.js";
import { shellArgs, userShell } from "../src/main/userShell.js";

describe.skipIf(isWindows)("shell arguments", () => {
  it("drops back to a shell after a command unless the tab should close with it", () => {
    expect(shellArgs()).toEqual(["-l"]);
    expect(shellArgs("claude")).toEqual(["-l", "-i", "-c", `claude; exec ${userShell} -l`]);
    expect(shellArgs("claude", { keepShell: false })).toEqual(["-l", "-i", "-c", "claude"]);
  });
});
