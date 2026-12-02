import { describe, expect, it } from "vitest";
import { serverNotice } from "../src/renderer/src/lib/serverStatus.js";

describe("serverNotice", () => {
  it("says nothing while the server listens or is still starting", () => {
    expect(serverNotice(undefined)).toBeUndefined();
    expect(serverNotice({ state: "starting", requestedPort: 37800, failures: 0, since: 0 })).toBeUndefined();
    // A fallback port is not trouble: terminals get the port deck really has.
    expect(serverNotice({ state: "listening", port: 27800, requestedPort: 37800, error: "EADDRINUSE on 127.0.0.1:37800", failures: 0, since: 0 })).toBeUndefined();
  });

  it("names what is off and why once the server cannot listen", () => {
    const notice = serverNotice({ state: "retrying", requestedPort: 37800, error: "EADDRINUSE on 127.0.0.1:37800", failures: 2, since: 0 });
    expect(notice?.label).toBe("Server down");
    expect(notice?.detail).toContain("(EADDRINUSE on 127.0.0.1:37800)");
    expect(notice?.detail).toContain("live status, the canvas, review and the agent tools are off");
  });
});
