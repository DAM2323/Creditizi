import { describe, expect, it } from "vitest";
import type { LineDatum } from "creditizi-off-chain";

import {
  buildSchedule,
  canClose,
  canCloseWithReceipt,
  closeEndsEarly,
  shorten,
  describeError,
  explorerAddressUrl,
  linePhase,
  owedNow,
  PHASES,
  installmentOf,
  leavesDust,
  durationToMs,
  explorerTxUrl,
  formatAsset,
  formatBps,
  formatDuration,
  formatQuantity,
  lineState,
  parseAmount,
  receiptBlocker,
  releaseBlockReason,
  repaymentBounds,
  repaymentError,
  repaymentSplit,
  suggestedRepayment,
  scheduleStatus,
} from "./format";
import { parseConfig } from "./config";

const DAY = 86_400_000n;

function datum(over: Partial<LineDatum> = {}): LineDatum {
  return {
    lineId: "aa",
    supplier: "s",
    supplierAddress: "addr_test_s",
    merchant: "m",
    merchantAddress: "addr_test_m",
    assetPolicy: "",
    assetName: "",
    trancheAmount: 100_000_000n,
    trancheCount: 3n,
    termMs: 30n * DAY,
    installments: 3n,
    collateralBps: 5000n,
    feeBps: 100n,
    treasury: "addr_test_t",
    collateral: 50_000_000n,
    released: 1n,
    trancheStart: 1_000_000n,
    repaid: 0n,
    deposit: 2_000_000n,
    ...over,
  };
}

describe("amount formatting", () => {
  it("formats lovelace as tADA", () => {
    expect(formatAsset(1_500_000n)).toBe("1.5 tADA");
    expect(formatAsset(1_234_567_890n)).toBe("1,234.56789 tADA");
    expect(formatQuantity(0n)).toBe("0");
  });
  it("parses decimal input and rejects bad input", () => {
    expect(parseAmount("12.5")).toBe(12_500_000n);
    expect(parseAmount("0.000001")).toBe(1n);
    expect(() => parseAmount("1.1234567")).toThrow();
    expect(() => parseAmount("-3")).toThrow();
    expect(() => parseAmount("abc")).toThrow();
  });
  it("formats basis points and durations", () => {
    expect(formatBps(100n)).toBe("1%");
    expect(formatBps(250)).toBe("2.5%");
    expect(formatDuration(durationToMs(2, "days") + 3_600_000)).toBe("2d 1h");
    expect(formatDuration(0)).toBe("0s");
  });
  it("builds explorer links", () => {
    expect(explorerTxUrl("https://x.io/tx/", "ab")).toBe("https://x.io/tx/ab");
    expect(explorerTxUrl("https://x.io/tx", "ab")).toBe("https://x.io/tx/ab");
  });
});

describe("schedule", () => {
  it("lists one row per installment ending at the full tranche", () => {
    const rows = buildSchedule(datum(), null);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.offsetMs).toBe(10n * DAY);
    expect(rows[0]!.required).toBe(33_333_333n);
    expect(rows[2]!.required).toBe(100_000_000n);
    expect(rows.reduce((s, r) => s + r.due, 0n)).toBe(100_000_000n);
    expect(rows[0]!.at).toBeNull();
  });
  it("adds absolute times once released", () => {
    const rows = buildSchedule(datum(), 5_000n);
    expect(rows[1]!.at).toBe(5_000n + 20n * DAY);
  });
  it("reports required, shortfall, next checkpoint and default", () => {
    const d = datum({ trancheStart: 0n });
    const early = scheduleStatus(d, 5n * DAY);
    expect(early.required).toBe(0n);
    expect(early.inDefault).toBe(false);
    expect(early.nextCheckpoint).toBe(10n * DAY);
    const late = scheduleStatus(d, 11n * DAY);
    expect(late.required).toBe(33_333_333n);
    expect(late.shortfall).toBe(33_333_333n);
    expect(late.inDefault).toBe(true);
    expect(late.nextCheckpoint).toBe(20n * DAY);
    const paid = scheduleStatus(datum({ trancheStart: 0n, repaid: 33_333_333n }), 11n * DAY);
    expect(paid.inDefault).toBe(false);
  });
  it("has no default before any release", () => {
    expect(scheduleStatus(datum({ released: 0n }), 99n * DAY).inDefault).toBe(false);
  });
});

describe("repayment", () => {
  it("splits the fee rounding up", () => {
    const d = datum({ feeBps: 100n });
    expect(repaymentSplit(d, 33_333_333n)).toEqual({ fee: 333_334n, supplier: 32_999_999n });
    expect(repaymentSplit(datum({ feeBps: 0n }), 10n)).toEqual({ fee: 0n, supplier: 10n });
  });
  it("bounds and validates amounts", () => {
    const d = datum({ repaid: 90_000_000n });
    expect(repaymentBounds(d)).toEqual({ min: 10_000_000n, max: 10_000_000n });
    expect(repaymentError(d, 10_000_000n)).toBeNull();
    expect(repaymentError(d, 1n)).toMatch(/Minimum/);
    expect(repaymentError(datum(), 200_000_000n)).toMatch(/At most/);
    expect(repaymentError(datum({ released: 0n }), 1n)).toMatch(/released/);
  });

  // Found on preprod: 100 tADA in 3 installments, the default 33.333333 paid
  // three times left 1 lovelace owed.
  it("never suggests an amount that leaves dust", () => {
    const d = datum({ trancheAmount: 100_000_000n, installments: 3n });
    expect(installmentOf(d)).toBe(33_333_333n);
    let repaid = 0n;
    const paid: bigint[] = [];
    while (repaid < d.trancheAmount) {
      const next = suggestedRepayment({ ...d, repaid });
      expect(repaymentError({ ...d, repaid }, next)).toBeNull();
      paid.push(next);
      repaid += next;
    }
    expect(paid).toEqual([33_333_333n, 33_333_333n, 33_333_334n]);
    expect(repaid).toBe(d.trancheAmount);
  });

  it("suggests the exact balance when it is below one installment", () => {
    expect(suggestedRepayment(datum({ repaid: 99_999_999n }))).toBe(1n);
    expect(repaymentError(datum({ repaid: 99_999_999n }), 1n)).toBeNull();
    expect(suggestedRepayment(datum({ repaid: 50_000_000n }))).toBe(50_000_000n);
  });

  it("refuses a payment that leaves less than one installment owed", () => {
    const d = datum({ repaid: 33_333_333n * 2n });
    expect(leavesDust(d, 33_333_333n)).toBe(true);
    expect(repaymentError(d, 33_333_333n)).toMatch(/would leave 0\.000001 tADA owed.*full balance of 33\.333334 tADA/);
    expect(leavesDust(d, 33_333_334n)).toBe(false);
    expect(leavesDust(datum(), 50_000_000n)).toBe(false);
    expect(leavesDust(datum(), 80_000_000n)).toBe(true);
    expect(repaymentError(datum(), 80_000_000n)).toMatch(/full balance/);
  });

  it("works for any split of the tranche", () => {
    for (const [a, m] of [[100_000_000n, 3n], [10n, 3n], [7n, 7n], [1_000_001n, 6n], [99n, 10n]] as const) {
      const d = datum({ trancheAmount: a, installments: m });
      let repaid = 0n;
      let steps = 0n;
      while (repaid < a) {
        const next = suggestedRepayment({ ...d, repaid });
        expect(repaymentError({ ...d, repaid }, next)).toBeNull();
        repaid += next;
        steps += 1n;
      }
      expect(repaid).toBe(a);
      // Exactly m payments when the rounding remainder is below one
      // installment (A >= m^2); one more otherwise, never a dust payment.
      if (a >= m * m) expect(steps).toBe(m);
      else expect(steps).toBe(m + (a % m) / (a / m));
    }
  });
});

describe("line state and actions", () => {
  // Found on preprod: a 3-tranche line closed after 1 tranche cannot mint a receipt.
  it("explains when a closable line cannot get a receipt", () => {
    const partial = datum({ trancheCount: 3n, released: 1n, repaid: 100_000_000n });
    expect(canClose(partial)).toBe(true);
    expect(canCloseWithReceipt(partial)).toBe(false);
    expect(receiptBlocker(partial)).toMatch(/only 1 of 3 tranches were released/);
    const done = datum({ trancheCount: 3n, released: 3n, repaid: 100_000_000n });
    expect(canCloseWithReceipt(done)).toBe(true);
    expect(receiptBlocker(done)).toBeNull();
    expect(receiptBlocker(datum({ collateral: 0n, released: 0n }))).toMatch(/never accepted/);
    expect(receiptBlocker(datum({ released: 3n, repaid: 1n }))).toMatch(/not fully repaid/);
    // Found on preprod: Close was one click away right after Accept.
    expect(closeEndsEarly(datum({ trancheCount: 1n, released: 0n }))).toBe(true);
    expect(closeEndsEarly(partial)).toBe(true);
    expect(closeEndsEarly(done)).toBe(false);
    expect(closeEndsEarly(datum({ collateral: 0n, released: 0n }))).toBe(false);
  });

  it("derives state and close permission", () => {
    expect(lineState(datum({ collateral: 0n, released: 0n }))).toBe("awaiting-acceptance");
    expect(lineState(datum({ released: 0n }))).toBe("ready");
    expect(lineState(datum())).toBe("active");
    expect(lineState(datum({ repaid: 100_000_000n }))).toBe("settled");
    expect(canClose(datum())).toBe(false);
    expect(canClose(datum({ released: 0n }))).toBe(true);
    expect(canClose(datum({ repaid: 100_000_000n }))).toBe(true);
  });
  it("offers a receipt only for a completed line", () => {
    const full = datum({ released: 3n, trancheCount: 3n, repaid: 100_000_000n });
    expect(canCloseWithReceipt(full)).toBe(true);
    expect(canCloseWithReceipt({ ...full, repaid: 1n })).toBe(false);
    expect(canCloseWithReceipt({ ...full, released: 2n })).toBe(false);
    expect(canCloseWithReceipt({ ...full, collateral: 0n })).toBe(false);
  });
  it("shortens long identifiers only", () => {
    expect(shorten("abc")).toBe("abc");
    expect(shorten("a".repeat(56))).toBe("aaaaaaaaaa...aaaaaa");
  });
  it("blocks Release when paused or not ready", () => {
    expect(releaseBlockReason(datum({ released: 0n }), true)).toMatch(/paused/);
    expect(releaseBlockReason(datum({ released: 0n, collateral: 0n }), false)).toMatch(/Collateral/);
    expect(releaseBlockReason(datum(), false)).toMatch(/not repaid/);
    expect(releaseBlockReason(datum({ released: 3n, repaid: 100_000_000n }), false)).toMatch(/All tranches/);
    expect(releaseBlockReason(datum({ released: 0n }), false)).toBeNull();
  });
  it("tolerates a datum with an extra deposit field", () => {
    const withDeposit = { ...datum(), deposit: 2_000_000n } as LineDatum;
    expect(buildSchedule(withDeposit, null)).toHaveLength(3);
    expect(lineState(withDeposit)).toBe("active");
  });
});

describe("config and errors", () => {
  it("reports missing values and accepts either provider key", () => {
    expect(parseConfig({}).missing.length).toBe(2);
    const policy = "ab".repeat(28);
    const bf = parseConfig({ blockfrostProjectId: "preprodXYZ", settingsPolicyId: policy, settingsTokenName: "" });
    expect(bf.missing).toEqual([]);
    expect(bf.provider).toEqual({ kind: "blockfrost", projectId: "preprodXYZ" });
    const ko = parseConfig({ koiosApiKey: "k", settingsPolicyId: policy, settingsTokenName: "00" });
    expect(ko.provider).toEqual({ kind: "koios", token: "k" });
    const pub = parseConfig({ koiosPublic: "TRUE", settingsPolicyId: policy, settingsTokenName: "00" });
    expect(pub.missing).toEqual([]);
    expect(pub.provider).toEqual({ kind: "koios" });
    expect(parseConfig({ settingsPolicyId: "zz" }).settings).toBeNull();
  });
  it("describes thrown values", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
    expect(describeError({ info: "wallet refused" })).toBe("wallet refused");
    expect(describeError(42)).toBe("Unknown error");
    // Mesh's submit error keeps the node's reason in `cause`.
    const refused = new Error("the ledger refused the transaction", { cause: { info: "OutputTooSmallUTxO" } });
    expect(describeError(refused)).toBe("the ledger refused the transaction Reason: OutputTooSmallUTxO");
    expect(describeError(new Error("boom", { cause: new Error("boom") }))).toBe("boom");
  });
});

describe("card display helpers", () => {
  it("maps each line state to its phase", () => {
    expect(PHASES[linePhase(datum({ collateral: 0n, released: 0n }))]).toBe("Opened");
    expect(PHASES[linePhase(datum({ released: 0n }))]).toBe("Accepted");
    expect(PHASES[linePhase(datum({ released: 1n, repaid: 10n }))]).toBe("Released");
    expect(PHASES[linePhase(datum({ released: 1n, repaid: 100_000_000n }))]).toBe("Repaid");
  });

  it("reports what is owed on the current tranche", () => {
    expect(owedNow(datum({ released: 0n }))).toBe(0n);
    expect(owedNow(datum({ released: 1n, repaid: 40_000_000n }))).toBe(60_000_000n);
  });

  it("builds explorer address links from the tx prefix", () => {
    expect(explorerAddressUrl("https://preprod.cexplorer.io/tx/", "addr_test1x")).toBe(
      "https://preprod.cexplorer.io/address/addr_test1x",
    );
    expect(explorerAddressUrl("https://preprod.cexplorer.io/tx", "addr_test1x")).toBe(
      "https://preprod.cexplorer.io/address/addr_test1x",
    );
    expect(explorerAddressUrl("https://example.org/transaction?id=", "a")).toBeNull();
  });
});
