import { addressToData } from "@contracts-library/meshjs";
import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
  assertOpenParams,
  decodeLineDatum,
  feeOf,
  type LineDatum,
  lineDatumData,
  lineIdOf,
  lineScriptsFor,
  nextDatumData,
  requiredCollateral,
  requiredRepaid,
  seizedOnClaim,
  slotWindow,
} from "./creditLine.js";
import { settingsRefFor } from "./settings.js";

const ADDR = "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";
const key = (n: number) => n.toString(16).padStart(2, "0").repeat(28);
const settings = (i: number) =>
  settingsRefFor({ seedUtxo: { txHash: "00".repeat(32), outputIndex: i }, authKeyHash: key(1), applyDelay: 0 }, 0);

const datum: LineDatum = {
  lineId: "ab".repeat(32),
  supplier: key(2),
  supplierAddress: ADDR,
  merchant: key(3),
  merchantAddress: ADDR,
  assetPolicy: "",
  assetName: "",
  trancheAmount: 1200n,
  trancheCount: 3n,
  termMs: 1200n,
  installments: 4n,
  collateralBps: 4000n,
  feeBps: 100n,
  treasury: ADDR,
  collateral: 0n,
  released: 0n,
  trancheStart: 0n,
  repaid: 0n,
  deposit: 3_000_000n,
};
const addresses = {
  supplierAddress: addressToData(ADDR),
  merchantAddress: addressToData(ADDR),
  treasury: addressToData(ADDR),
};

describe("credit line pure helpers", () => {
  it("mirrors the on-chain arithmetic", () => {
    expect(requiredCollateral(1001n, 4000n)).toBe(401n);
    expect(requiredCollateral(3n, 5000n)).toBe(2n);
    expect(feeOf(999n, 100n)).toBe(10n);
    const d = { ...datum, trancheStart: 0n };
    expect(requiredRepaid(d, 299n)).toBe(0n);
    expect(requiredRepaid(d, 300n)).toBe(300n);
    expect(requiredRepaid(d, 599n)).toBe(300n);
    expect(requiredRepaid(d, 99999n)).toBe(1200n);
    expect(seizedOnClaim({ ...d, collateral: 480n, repaid: 0n })).toBe(480n);
    expect(seizedOnClaim({ ...d, collateral: 480n, repaid: 900n })).toBe(300n);
  });

  it("round trips the datum and only changes the state fields", () => {
    const data = lineDatumData(datum, addresses);
    const cbor = serializeData(data);
    expect(decodeLineDatum(cbor, 0)).toEqual(datum);
    const next = nextDatumData(cbor, { collateral: 480n, released: 1n, trancheStart: 5n, repaid: 7n });
    const decoded = decodeLineDatum(serializeData(next), 0);
    expect(decoded).toEqual({ ...datum, collateral: 480n, released: 1n, trancheStart: 5n, repaid: 7n });
  });

  it("derives a 32 byte line id from the seed", () => {
    const id = lineIdOf({ txHash: "11".repeat(32), outputIndex: 0 });
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(lineIdOf({ txHash: "11".repeat(32), outputIndex: 1 })).not.toBe(id);
  });

  it("rejects open parameters the validator would reject", () => {
    const ok = {
      merchantAddress: ADDR,
      trancheAmount: 1n,
      trancheCount: 1,
      termMs: 1000,
      installments: 4,
      collateralBps: 4000,
    };
    expect(() => assertOpenParams(ok)).not.toThrow();
    expect(() => assertOpenParams({ ...ok, collateralBps: 3999 })).toThrow();
    expect(() => assertOpenParams({ ...ok, termMs: 1001 })).toThrow();
    expect(() => assertOpenParams({ ...ok, trancheCount: 25 })).toThrow();
  });

  it("converts the release window to slots on a custom clock and on preprod", () => {
    const clock = { zeroTime: 1_000_000, zeroSlot: 0, slotLength: 1000, startEpoch: 0, epochLength: 600 };
    const net = { name: "devnet", networkId: 0, slotConfig: clock, magic: 42 } as never;
    const w = slotWindow(net, 1_000_000 + 10_500, 30_000);
    expect(w.invalidBefore).toBe(10);
    expect(w.lower).toBe(1_010_000);
    expect(w.upper - w.lower).toBeLessThanOrEqual(30_000);
    const p = slotWindow("preprod", 1_700_000_000_000, 600_000);
    expect(p.upper - p.lower).toBeLessThanOrEqual(600_000);
    expect(p.upper % 1000).toBe(0);
    expect(() => slotWindow("preprod", 1_700_000_000_000, 3_600_001)).toThrow();
  });
});

(hasBundledBlueprint() ? describe : describe.skip)("credit line script parameters", () => {
  it("applies the settings parameters and yields a script address without stake credential", () => {
    const a = lineScriptsFor(settings(0), 0);
    const b = lineScriptsFor(settings(1), 0);
    expect(a.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(a.policyId).not.toBe(b.policyId);
    expect(a.address.startsWith("addr_test1w")).toBe(true);
  });
});
