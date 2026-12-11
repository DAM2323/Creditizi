import { addressToData } from "@contracts-library/meshjs";
import { resolveDataHash, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { blake2b256, bytesToHex, hexToBytes } from "./blake2b.js";
import { hasBundledBlueprint } from "./contract.js";
import {
  assertOpenParams,
  decodeLineDatum,
  decodeReceiptDatum,
  merchantKeyOf,
  parseReceipt,
  receiptDatumData,
  receiptNameOf,
  receiptsNeededFor,
  tierMinBps,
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

describe("receipt helpers", () => {
  it("hashes with blake2b-256", () => {
    expect(bytesToHex(blake2b256(new TextEncoder().encode("abc")))).toBe(
      "bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319",
    );
    // Mesh hashes the CBOR of a data value with blake2b-256: a 40 byte string is 0x5828 ++ bytes.
    const body = "cd".repeat(40);
    expect(bytesToHex(blake2b256(hexToBytes("5828" + body)))).toBe(resolveDataHash(body));
    // Inputs longer than one 128 byte block.
    // Plutus encodes byte strings over 64 bytes as an indefinite chunked string (5f, 64 byte chunks, ff).
    const long = "ef".repeat(300);
    const cbor = "5f" + ("5840" + "ef".repeat(64)).repeat(4) + "582c" + "ef".repeat(44) + "ff";
    expect(bytesToHex(blake2b256(hexToBytes(cbor)))).toBe(resolveDataHash(long));
  });

  it("derives the receipt name from the line id", () => {
    const id = "ab".repeat(32);
    const name = receiptNameOf(id);
    expect(name).toMatch(/^[0-9a-f]{64}$/);
    expect(name).not.toBe(id);
    const prefix = new TextEncoder().encode("creditizi.receipt");
    const input = new Uint8Array([...prefix, ...hexToBytes(id)]);
    expect(name).toBe(bytesToHex(blake2b256(input)));
    expect(receiptNameOf("cd".repeat(32))).not.toBe(name);
    // Same value as line.receipt_name_of on-chain for this line id.
    expect(name).toBe("947cecf45236109f71edea6087f5b623d9bb74d0e8c5a8128bab7c46f33deb61");
  });

  it("round trips the receipt datum", () => {
    const d = {
      lineId: "ab".repeat(32),
      merchant: key(3),
      supplier: key(2),
      assetPolicy: "",
      assetName: "",
      volume: 3600n,
    };
    expect(decodeReceiptDatum(serializeData(receiptDatumData(d)))).toEqual(d);
    expect(() => decodeReceiptDatum(serializeData(lineDatumData(datum, addresses)))).toThrow();
  });

  it("maps receipt counts to the collateral tiers", () => {
    expect([0, 1, 2, 3, 4, 10].map(tierMinBps)).toEqual([5000, 4500, 4500, 4000, 4000, 4000]);
    expect(receiptsNeededFor(5000)).toBe(0);
    expect(receiptsNeededFor(4999)).toBe(1);
    expect(receiptsNeededFor(4500)).toBe(1);
    expect(receiptsNeededFor(4499)).toBe(3);
    expect(receiptsNeededFor(4000)).toBe(3);
    expect(receiptsNeededFor(3999)).toBeUndefined();
  });

  it("parses only well formed receipt UTxOs", () => {
    const policy = "11".repeat(28);
    const d = {
      lineId: "ab".repeat(32),
      merchant: key(3),
      supplier: key(2),
      assetPolicy: "",
      assetName: "",
      volume: 3600n,
    };
    const utxo = (units: string[], plutusData = serializeData(receiptDatumData(d))) =>
      ({
        input: { txHash: "00".repeat(32), outputIndex: 0 },
        output: {
          address: ADDR,
          amount: [{ unit: "lovelace", quantity: "2000000" }, ...units.map((unit) => ({ unit, quantity: "1" }))],
          plutusData,
        },
      }) as never;
    const unit = policy + receiptNameOf(d.lineId);
    expect(parseReceipt(utxo([unit]), policy)?.supplier).toBe(key(2));
    expect(parseReceipt(utxo([policy + "00"]), policy)).toBeUndefined();
    expect(parseReceipt(utxo([unit, policy + "01"]), policy)).toBeUndefined();
    expect(parseReceipt(utxo([unit], serializeData(lineDatumData(datum, addresses))), policy)).toBeUndefined();
    expect(merchantKeyOf(key(3).toUpperCase())).toBe(key(3));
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
