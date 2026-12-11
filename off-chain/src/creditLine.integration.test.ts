import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  type BuiltTx,
  MeshWallet,
  mConStr,
  output,
  spend,
  TxBuilder,
  YaciProvider,
} from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
  CreditLineContract,
  feeOf,
  type ReceiptView,
  receiptNameOf,
  type LineView,
  nextDatumData,
  minRepayment,
  requiredCollateral,
} from "./creditLine.js";
import { CreditSettings, launchCreditSettings } from "./creditSettings.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";

// End-to-end test of the credit_line validator on a local Yaci devnet: the
// happy path, the default path, the pause switch and the attack transactions
// that must be rejected. Gated like contract.integration.test.ts: it runs only
// when INDEXER_URL points at a devnet and the blueprint is bundled.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const ADA = 1_000_000n;
const A = 300n * ADA; // tranche amount
const FEE_BPS = 100;
const TERM_MS = 20_000;
const INSTALLMENTS = 4;
const WINDOW_MS = 25_000;

const lovelaceOf = (l: LineView) =>
  BigInt(l.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 90, ms = 1000): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

function newWallet(provider: YaciProvider): MeshWallet {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  return new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
}

/** Rejected while building: script evaluation (or the build) fails. */
async function expectRejected(build: () => Promise<unknown>, label: string) {
  let error: unknown;
  try {
    await build();
  } catch (err) {
    error = err;
  }
  expect(error, `${label} must be rejected`).toBeDefined();
  const text = JSON.stringify(error, Object.getOwnPropertyNames(error as object)) + String(error);
  // The rejection must come from the script, not from a funding or format error.
  expect(text, `${label}: unexpected failure kind: ${String(error).slice(0, 300)}`).toMatch(
    /EVALUATION_FAILED|ScriptFailure|script|validator|Trace|Expect/i,
  );
}

(canRun ? describe : describe.skip)("credit_line on a Yaci devnet", () => {
  const provider = new YaciProvider(indexerUrl, adminUrl);
  let network: Awaited<ReturnType<typeof resolveNetwork>>;
  let admin: MeshWallet, supplier: MeshWallet, merchant: MeshWallet, treasury: MeshWallet, stranger: MeshWallet;
  let addr: Record<"admin" | "supplier" | "merchant" | "treasury" | "stranger", string>;
  let settings: CreditSettings;
  let asSupplier: CreditLineContract, asMerchant: CreditLineContract, asStranger: CreditLineContract;

  const wallets = () => ({ admin, supplier, merchant, treasury, stranger });

  async function send(built: BuiltTx): Promise<string> {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash);
    return built.txHash;
  }

  /** The outputs of a tx tagged with `lineId`, summed in lovelace per address. */
  async function taggedPayments(txHash: string, lineId: string): Promise<Record<string, bigint>> {
    const sums: Record<string, bigint> = {};
    for (const u of await provider.fetchUTxOs(txHash)) {
      if (u.output.plutusData === undefined) continue;
      if (!u.output.plutusData.toLowerCase().endsWith(lineId)) continue;
      const lovelace = BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);
      sums[u.output.address] = (sums[u.output.address] ?? 0n) + lovelace;
    }
    return sums;
  }

  const newLine = async (
    collateralBps: number,
    trancheCount: number,
    termMs = TERM_MS,
  ): Promise<string> => {
    const opened = await asSupplier.open({
      merchantAddress: addr.merchant,
      trancheAmount: A,
      trancheCount,
      termMs,
      installments: INSTALLMENTS,
      collateralBps,
    });
    await send(opened.built);
    return opened.lineId;
  };

  const line = async (c: CreditLineContract, id: string, ok: (l: LineView) => boolean = () => true) => {
    return poll(
      async () => c.getLine(id),
      (l) => l !== undefined && ok(l),
    ) as Promise<LineView>;
  };

  const accepted = async (id: string) => {
    const l = await line(asMerchant, id);
    await send(await asMerchant.accept(l));
    return line(asMerchant, id, (x) => x.datum.collateral > 0n);
  };

  const released = async (id: string, count: bigint) => {
    const l = await line(asSupplier, id);
    const { built, trancheStart } = await asSupplier.release(l, { windowMs: WINDOW_MS });
    await send(built);
    const next = await line(asSupplier, id, (x) => x.datum.released === count);
    expect(next.datum.trancheStart).toBe(BigInt(trancheStart));
    return next;
  };

  beforeAll(async () => {
    admin = newWallet(provider);
    supplier = newWallet(provider);
    merchant = newWallet(provider);
    treasury = newWallet(provider);
    stranger = newWallet(provider);
    for (const w of Object.values(wallets())) await w.init();
    addr = {
      admin: await admin.getChangeAddress(),
      supplier: await supplier.getChangeAddress(),
      merchant: await merchant.getChangeAddress(),
      treasury: await treasury.getChangeAddress(),
      stranger: await stranger.getChangeAddress(),
    };
    for (const a of [addr.admin, addr.supplier, addr.merchant, addr.stranger]) {
      // The faucet can fail while its own UTxOs are in flight: retry.
      for (const ada of ["10", "10000", "10000"]) {
        for (let attempt = 0; ; attempt++) {
          try {
            // A hung faucet call must not stall the whole suite.
            await Promise.race([
              provider.addressTopup(a, ada),
              new Promise((_, reject) => setTimeout(() => reject(new Error("faucet timeout")), 30_000)),
            ]);
            break;
          } catch (err) {
            if (attempt >= 12) throw err;
            console.log(`faucet retry ${attempt + 1} for ${a.slice(0, 16)}: ${String(err).slice(0, 80)}`);
            await wait(3000);
          }
        }
      }
    }
    for (const a of [addr.admin, addr.supplier, addr.merchant, addr.stranger]) {
      await poll(() => provider.fetchAddressUTxOs(a), (u) => u.length >= 3);
    }

    network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: [],
      },
      provider,
    );

    const launch = await launchCreditSettings({
      provider,
      wallet: admin,
      network,
      params: { feeBps: FEE_BPS, treasury: addr.treasury, paused: false },
      applyDelay: 0,
    });
    await send(launch.built);
    settings = new CreditSettings({ provider, wallet: admin, network, deployment: launch.deployment });
    const make = (wallet: MeshWallet) =>
      new CreditLineContract({ provider, network, wallet, settings: settings.ref });
    asSupplier = make(supplier);
    asMerchant = make(merchant);
    asStranger = make(stranger);
  }, 600_000);

  it("reads fee, treasury and pause from Settings", async () => {
    const state = await settings.read();
    expect(state.params.feeBps).toBe(FEE_BPS);
    expect(state.params.treasury).toBe(addr.treasury);
    expect(state.params.paused).toBe(false);
    expect(state.pending).toBeNull();
  }, 60_000);

  it("happy path: open, accept, release, repay in parts, release, repay, close", async () => {
    const C = requiredCollateral(A, 5000n);
    const id = await newLine(5000, 2);
    let l = await line(asSupplier, id);
    expect(l.datum.feeBps).toBe(BigInt(FEE_BPS));
    expect(l.datum.treasury).toBe(addr.treasury);
    expect(l.datum.collateral).toBe(0n);

    l = await accepted(id);
    expect(l.datum.collateral).toBe(C);

    l = await released(id, 1n);

    // Repay 60% as the merchant: fee to the treasury, the rest to the supplier.
    const first = (A * 6n) / 10n;
    const tx1 = await send(await asMerchant.repay(l, first));
    let paid = await taggedPayments(tx1, id);
    expect(paid[addr.treasury]).toBe(feeOf(first, BigInt(FEE_BPS)));
    expect(paid[addr.supplier]).toBe(first - feeOf(first, BigInt(FEE_BPS)));
    l = await line(asMerchant, id, (x) => x.datum.repaid === first);

    // The rest as a third party: anyone may repay.
    const second = A - first;
    const tx2 = await send(await asStranger.repay(l, second));
    paid = await taggedPayments(tx2, id);
    expect(paid[addr.treasury]).toBe(feeOf(second, BigInt(FEE_BPS)));
    expect(paid[addr.supplier]).toBe(second - feeOf(second, BigInt(FEE_BPS)));
    l = await line(asMerchant, id, (x) => x.datum.repaid === A);

    // Release 2 is allowed now that tranche 1 is settled.
    l = await released(id, 2n);
    expect(l.datum.repaid).toBe(0n);

    const tx3 = await send(await asMerchant.repay(l, A));
    paid = await taggedPayments(tx3, id);
    expect(paid[addr.treasury]).toBe(feeOf(A, BigInt(FEE_BPS)));
    expect(paid[addr.supplier]).toBe(A - feeOf(A, BigInt(FEE_BPS)));
    l = await line(asMerchant, id, (x) => x.datum.repaid === A);

    // All tranches released and repaid: the merchant closes alone and gets the collateral back.
    const closeTx = await send(await asMerchant.close(l));
    paid = await taggedPayments(closeTx, id);
    expect(paid[addr.merchant]).toBe(lovelaceOf(l) - l.datum.deposit);
    expect(paid[addr.supplier]).toBe(l.datum.deposit); // the deposit goes back to the supplier
    expect(paid[addr.merchant]).toBeGreaterThanOrEqual(C);
    await poll(() => asMerchant.getLine(id), (x) => x === undefined);
  }, 420_000);

  it("merchant-only early Close after a fully repaid tranche (released < N)", async () => {
    const id = await newLine(5000, 2);
    await accepted(id);
    let l = await released(id, 1n);
    await send(await asMerchant.repay(l, A));
    l = await line(asMerchant, id, (x) => x.datum.repaid === A);
    expect(l.datum.released).toBeLessThan(l.datum.trancheCount);
    const closeTx = await send(await asMerchant.close(l));
    const closed = await taggedPayments(closeTx, id);
    expect(closed[addr.merchant]).toBeGreaterThanOrEqual(requiredCollateral(A, 5000n));
    expect(closed[addr.supplier]).toBe(l.datum.deposit);
    await poll(() => asMerchant.getLine(id), (x) => x === undefined);
  }, 300_000);

  it("cancel ends a line with no collateral", async () => {
    const id = await newLine(5000, 1);
    const l = await line(asSupplier, id);
    // An unaccepted line can only end through Cancel: the merchant cannot Close it.
    await expectRejected(() => asMerchant.close(l), "close of an unaccepted line");
    expect(l.datum.deposit).toBe(lovelaceOf(l));
    await send(await asSupplier.cancel(l));
    await poll(() => asSupplier.getLine(id), (x) => x === undefined);
  }, 120_000);


  // ---------------------------------------------------------- history tiers

  /** Open at 5000 bps, accept, release, repay in full: a completed line, ready to close. */
  const completed = async (bps = 5000): Promise<LineView> => {
    const id = await newLine(bps, 1);
    await accepted(id);
    const l = await released(id, 1n);
    await send(await asMerchant.repay(l, A));
    return line(asMerchant, id, (x) => x.datum.repaid === A);
  };

  const merchantReceipts = () => asSupplier.listReceipts({ merchant: addr.merchant, minVolume: A });

  const openWith = (bps: number, extra: Partial<Parameters<CreditLineContract["open"]>[0]> = {}) =>
    asSupplier.open({
      merchantAddress: addr.merchant,
      trancheAmount: A,
      trancheCount: 1,
      termMs: TERM_MS,
      installments: INSTALLMENTS,
      collateralBps: bps,
      ...extra,
    });

  it("history tiers: 0 receipts need 5000, a receipt on Close, plain Close mints nothing", async () => {
    expect(await merchantReceipts()).toHaveLength(0);

    // 4999 bps with no receipt: a clear client error, and the validator rejects it too.
    await expect(openWith(4999)).rejects.toThrow(/below the 5000 bps minimum/);
    await expectRejected(() => openWith(4999, { skipTierCheck: true }), "4999 bps without receipts");
    // 5000 bps is accepted.
    const base = await newLine(5000, 1);
    await line(asSupplier, base);

    // A plain close of a completed line keeps working and mints no receipt.
    const plain = await completed();
    const plainTx = await send(await asMerchant.close(plain));
    await poll(() => asMerchant.getLine(plain.datum.lineId), (x) => x === undefined);
    expect(await merchantReceipts()).toHaveLength(0);
    const plainUtxos = await provider.fetchUTxOs(plainTx);
    expect(plainUtxos.some((u) => u.output.address === asMerchant.scripts.address)).toBe(false);

    // Close with receipt: the line token is burned, the receipt is locked at the script address.
    const first = await completed();
    const txHash = await send(await asMerchant.closeWithReceipt(first));
    await poll(() => asMerchant.getLine(first.datum.lineId), (x) => x === undefined);
    const paid = await taggedPayments(txHash, first.datum.lineId);
    expect(paid[addr.supplier]).toBe(first.datum.deposit);
    expect(paid[addr.merchant]).toBe(lovelaceOf(first) - first.datum.deposit);
    const found = await poll(merchantReceipts, (r) => r.length === 1);
    const r = found[0]!;
    expect(r.lineId).toBe(first.datum.lineId);
    expect(r.supplier).toBe(first.datum.supplier);
    expect(r.datum.volume).toBe(A);
    expect(r.receiptUnit).toBe(asMerchant.scripts.policyId + receiptNameOf(first.datum.lineId));
    // Receipts are public: another merchant has none.
    expect(await asSupplier.listReceipts({ merchant: addr.stranger })).toHaveLength(0);

    // A receipt on an incomplete line is refused by the validator: forge the datum the
    // builder checks, so the transaction reaches script evaluation.
    const incomplete = await newLine(5000, 1);
    await accepted(incomplete);
    const open1 = await released(incomplete, 1n);
    const forged: LineView = { ...open1, datum: { ...open1.datum, repaid: A } };
    await expect(asMerchant.closeWithReceipt(open1)).rejects.toThrow(/completed line/);
    await expectRejected(() => asMerchant.closeWithReceipt(forged), "receipt on an incomplete line");
    await send(await asMerchant.repay(open1, A));
  }, 600_000);

  it("history tiers: 1 receipt allows 4500, 3 receipts allow 4000, foreign receipts do not count", async () => {
    let receipts = await poll(merchantReceipts, (r) => r.length === 1);

    // 4499 bps needs 3 receipts; 4500 needs 1.
    await expect(openWith(4499)).rejects.toThrow(/below the 4500 bps minimum/);
    await expectRejected(() => openWith(4499, { skipTierCheck: true }), "4499 bps with 1 receipt");
    const o1 = await openWith(4500);
    expect(o1.receipts).toHaveLength(1);
    await send(o1.built);
    const tier1 = await line(asSupplier, o1.lineId);
    expect(tier1.datum.collateralBps).toBe(4500n);

    // 4000 bps with 1 receipt: client error, and the validator rejects it with the receipt attached.
    await expect(openWith(4000)).rejects.toThrow(/below the 4500 bps minimum/);
    await expectRejected(
      () => openWith(4000, { skipTierCheck: true, receipts }),
      "4000 bps with 1 receipt",
    );

    // A receipt of another merchant does not count: the stranger as merchant, same receipt attached.
    await expectRejected(
      () =>
        openWith(4500, {
          merchantAddress: addr.stranger,
          skipTierCheck: true,
          receipts,
        }),
      "receipt of another merchant",
    );

    // The same receipt twice counts once: 2 listed copies cannot reach the 3 receipt tier.
    await expectRejected(
      () => openWith(4000, { skipTierCheck: true, receipts: [receipts[0]!, receipts[0]!, receipts[0]!] }),
      "one receipt repeated",
    );

    // Complete the 4500 line and earn a second receipt, then a third from a 5000 line.
    await accepted(o1.lineId);
    const l1 = await released(o1.lineId, 1n);
    await send(await asMerchant.repay(l1, A));
    const done1 = await line(asMerchant, o1.lineId, (x) => x.datum.repaid === A);
    await send(await asMerchant.closeWithReceipt(done1));
    receipts = await poll(merchantReceipts, (r) => r.length === 2);

    // 2 receipts still give 4500, not 4000.
    await expectRejected(
      () => openWith(4000, { skipTierCheck: true, receipts }),
      "4000 bps with 2 receipts",
    );

    const done2 = await completed();
    await send(await asMerchant.closeWithReceipt(done2));
    receipts = await poll(merchantReceipts, (r) => r.length === 3);
    const names = new Set(receipts.map((x: ReceiptView) => x.lineId));
    expect(names.size).toBe(3);

    const o3 = await openWith(4000);
    expect(o3.receipts).toHaveLength(3);
    await send(o3.built);
    const tier3 = await line(asSupplier, o3.lineId);
    expect(tier3.datum.collateralBps).toBe(4000n);
    // Below the floor is still refused, receipts or not.
    await expect(openWith(3999)).rejects.toThrow(/collateralBps/);
  }, 900_000);

  // Lines shared by the default, attack and pause scenarios.
  let d1 = ""; // never repaid
  let d2 = ""; // 70% repaid
  let fresh = ""; // accepted, nothing released
  let spareId = ""; // accepted, nothing released, used for the paused Release
  let d1Line: LineView, d2Line: LineView;

  it("default path setup: two released lines", async () => {
    d1 = await newLine(5000, 1);
    d2 = await newLine(5000, 1);
    fresh = await newLine(5000, 1);
    spareId = await newLine(5000, 1);
    await accepted(d1);
    await accepted(d2);
    await accepted(fresh);
    await accepted(spareId);

    // Wrong signer: the stranger tries to release a line it does not supply.
    const target = await line(asStranger, d1);
    await expectRejected(() => asStranger.release(target, { windowMs: WINDOW_MS }), "wrong signer");

    d1Line = await released(d1, 1n);
    d2Line = await released(d2, 1n);
    const repay = (A * 7n) / 10n;
    await send(await asMerchant.repay(d2Line, repay));
    d2Line = await line(asMerchant, d2, (x) => x.datum.repaid === repay);
  }, 420_000);

  it("rejects the attack transactions", async () => {
    const builder = new TxBuilder({ network, provider });
    const script = { code: asMerchant.scripts.code, version: "V3" } as const;

    // Release while the previous tranche is unpaid (needs a second tranche).
    const two = await newLine(5000, 2);
    await accepted(two);
    const twoLine = await released(two, 1n);
    await expectRejected(
      () => asSupplier.release(twoLine, { windowMs: WINDOW_MS }),
      "release with the previous tranche unpaid",
    );

    // Merchant-only Close with an outstanding balance.
    await expectRejected(() => asMerchant.close(twoLine), "close with outstanding balance");

    // Claim before the first checkpoint: d1 was just released, its start is in the future.
    await expectRejected(() => asSupplier.claim(d1Line), "claim before checkpoint");

    // Two line inputs in one transaction (a repay on each).
    const lineParts = (l: LineView, amount: bigint) => {
      const next = nextDatumData(l.utxo.output.plutusData!, { repaid: l.datum.repaid + amount });
      return [
        spend.plutus({
          utxo: l.utxo,
          script,
          redeemer: { data: mConStr(2, [amount]) },
          label: `in ${l.datum.lineId.slice(0, 6)}`,
        }),
        output({
          address: asMerchant.scripts.address,
          value: Object.fromEntries(l.utxo.output.amount.map((a) => [a.unit, BigInt(a.quantity)])),
          datum: { type: "inline", data: next },
        }),
      ];
    };
    const payments = (l: LineView, amount: bigint, tagged: boolean, treasuryPays?: bigint) => {
      const fee = feeOf(amount, l.datum.feeBps);
      const datum = tagged ? ({ type: "inline", data: l.datum.lineId } as const) : undefined;
      return [
        output({ address: addr.treasury, value: { lovelace: treasuryPays ?? fee }, datum }),
        output({ address: addr.supplier, value: { lovelace: amount - (treasuryPays ?? fee) }, datum }),
      ];
    };
    const one = 150n * ADA;
    await expectRejected(
      () =>
        builder.build(
          [
            ...lineParts(d1Line, one),
            ...lineParts(twoLine, one),
            ...payments(d1Line, one, true),
            ...payments(twoLine, one, true),
          ],
          { payer: merchant },
        ),
      "two line inputs",
    );

    // Untagged payment outputs on an otherwise valid repay.
    const amt = 200n * ADA;
    const full = 300n * ADA; // the whole tranche
    await expectRejected(
      () => builder.build([...lineParts(twoLine, amt), ...payments(twoLine, amt, false)], { payer: merchant }),
      "untagged payment",
    );

    // Fee underpaid: the treasury gets 2 ada where 3 are due; the total is right.
    expect(feeOf(full, 100n)).toBe(3n * ADA);
    expect(minRepayment(twoLine.datum)).toBe(75n * ADA);
    await expectRejected(
      () =>
        builder.build(
          [...lineParts(twoLine, full), ...payments(twoLine, full, true, 2n * ADA)],
          { payer: merchant },
        ),
      "fee underpaid",
    );

    // Sanity: the same repay with the right split is accepted by the validator.
    const ok = await builder.build(
      [...lineParts(twoLine, amt), ...payments(twoLine, amt, true)],
      { payer: merchant },
    );
    expect(ok.txHash).toMatch(/^[0-9a-f]{64}$/);
  }, 420_000);

  it("pause blocks open and release but not repay or claim", async () => {
    // Pause through the library's propose and apply flow (short window for tests).
    const proposal = await settings.proposePaused(true, { ttlMs: 15_000 });
    await send(proposal.built);
    await waitUntil(provider, proposal.applyAfter);
    await send(await settings.apply());
    expect((await settings.read()).params.paused).toBe(true);

    await expectRejected(
      () =>
        asSupplier.open({
          merchantAddress: addr.merchant,
          trancheAmount: A,
          trancheCount: 1,
          termMs: TERM_MS,
          installments: INSTALLMENTS,
          collateralBps: 5000,
        }),
      "open while paused",
    );
    const freshLine = await line(asSupplier, fresh);
    const spare = await line(asSupplier, spareId);
    await expectRejected(
      () => asSupplier.release(spare, { windowMs: WINDOW_MS }),
      "release while paused",
    );

    // Merchant-only Close before any release still works while paused.
    const closeFresh = await send(await asMerchant.close(freshLine));
    const freshPaid = await taggedPayments(closeFresh, fresh);
    expect(freshPaid[addr.merchant]).toBeGreaterThanOrEqual(requiredCollateral(A, 5000n));
    expect(freshPaid[addr.supplier]).toBe(freshLine.datum.deposit);
    await poll(() => asMerchant.getLine(fresh), (x) => x === undefined);

    // Repay still works.
    const l = await line(asMerchant, d2);
    const part = 75n * ADA; // the minimum repayment, A / installments
    await send(await asMerchant.repay(l, part));
    d2Line = await line(asMerchant, d2, (x) => x.datum.repaid === l.datum.repaid + part);
  }, 420_000);

  it("default path: claim pays the supplier min(collateral, owed) and the merchant the rest", async () => {
    const C = requiredCollateral(A, 5000n);

    // d1 (nothing repaid): after the first checkpoint, owed 300 > collateral 150.
    const start1 = Number(d1Line.datum.trancheStart);
    await waitUntil(provider, start1 + TERM_MS / INSTALLMENTS + 3_000);
    const before1 = await line(asSupplier, d1);
    const claim1 = await send(await asSupplier.claim(before1));
    const paid1 = await taggedPayments(claim1, d1);
    expect(paid1[addr.supplier]).toBe(C + before1.datum.deposit);
    // The supplier takes the collateral and its deposit: nothing is left for the merchant.
    expect(paid1[addr.merchant]).toBeUndefined();

    // d2 (80% repaid by now): after the due date, owed = A - repaid < collateral.
    const start2 = Number(d2Line.datum.trancheStart);
    await waitUntil(provider, start2 + TERM_MS + 3_000);
    const current = await line(asSupplier, d2);
    const owed = A - current.datum.repaid;
    expect(owed).toBeLessThan(C);
    const claim2 = await send(await asSupplier.claim(current));
    const paid2 = await taggedPayments(claim2, d2);
    expect(paid2[addr.supplier]).toBe(owed + current.datum.deposit);
    expect(paid2[addr.merchant]).toBe(lovelaceOf(current) - current.datum.deposit - owed);
    await poll(() => asSupplier.getLine(d2), (x) => x === undefined);
  }, 420_000);
});
