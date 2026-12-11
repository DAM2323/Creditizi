import { describe, expect, it } from "vitest";

import { holdsOutputOf, waitFor } from "./confirm";

const noSleep = async () => {};

describe("waitFor", () => {
  it("returns true as soon as the check passes", async () => {
    let calls = 0;
    const ok = await waitFor(async () => ++calls === 3, { timeoutMs: 60_000, pollMs: 3_000 }, noSleep);
    expect(ok).toBe(true);
    expect(calls).toBe(3);
  });

  it("gives up after the timeout and treats errors as not ready", async () => {
    let calls = 0;
    const ok = await waitFor(
      async () => {
        calls += 1;
        throw new Error("wallet busy");
      },
      { timeoutMs: 9_000, pollMs: 3_000 },
      noSleep,
    );
    expect(ok).toBe(false);
    expect(calls).toBe(4);
  });
});

describe("holdsOutputOf", () => {
  // Found on preprod: Lace still offered 840a7fe1...#2 after Accept spent it.
  it("sees the wallet's change from the new transaction", () => {
    const stale = [{ input: { txHash: "840a7fe1" } }];
    expect(holdsOutputOf(stale, "09fab659")).toBe(false);
    expect(holdsOutputOf([...stale, { input: { txHash: "09fab659" } }], "09fab659")).toBe(true);
  });
});
