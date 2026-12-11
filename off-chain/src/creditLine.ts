import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeDatum,
  getUtxoMinLovelace,
  guard,
  type IFetcher,
  type ISubmitter,
  mConStr,
  mConStr0,
  mConStr1,
  mint,
  networkConfig,
  type NetworkInput,
  output,
  referenceInput,
  resolveDataHash,
  resolveScriptHash,
  scriptAddress,
  serializeAddressObj,
  serializeData,
  slotToBeginUnixTime,
  spend,
  TxBuilder,
  type TxPart,
  type TxWallet,
  unixTimeToEnclosingSlot,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { addressToData } from "@contracts-library/meshjs";

import {
  type Blueprint,
  bundledBlueprint,
  findSettingsUtxo,
  LANGUAGE_VERSION,
  type SettingsRef,
} from "./contract.js";
import {
  addressDataToBech32,
  type CreditParamsOnChain,
  jsonToData,
  paymentKeyHash,
  readCreditSettings,
} from "./creditSettings.js";
import { chainTime } from "./settings.js";
import { blake2b256, bytesToHex, hexToBytes } from "./blake2b.js";

// Transaction builders for the Creditizi `credit_line` validator
// (docs/design.md section 3, on-chain/lib/creditizi/line.ak). One builder per
// transition: open, accept, cancel, release, repay, close, claim. The script
// comes from the bundled blueprint (blueprint/plutus.json) with the Settings
// instance applied as validator parameters. Like ./contract.ts this module has
// no Node-only dependencies, so a browser frontend can import it with a CIP-30
// wallet.
//
// The wallet given to the contract is the actor: it pays, signs, and its
// payment key is added to the transaction's required signers. The validator
// decides whether that key may perform the transition; the builders do not
// second-guess it, so a wrong actor fails at script evaluation while building.

// ------------------------------------------------------------------ constants

/** Widest Release validity range the validator accepts (1 hour), in ms. */
export const MAX_RELEASE_WINDOW_MS = 3_600_000;

/** Default width of the Release validity range (10 minutes), in ms. */
export const DEFAULT_RELEASE_WINDOW_MS = 600_000;

/** Hard collateral floor of the validator, in basis points. */
export const COLLATERAL_FLOOR_BPS = 4000;

const BPS_BASE = 10_000n;

/** Lovelace added on top of the minimum when a line UTxO is created. */
const LINE_LOVELACE_MARGIN = 1_000_000n;

/** The validator title suffix of the credit line mint and spend handlers. */
const MINT_TITLE = "credit_line.mint";
const SPEND_TITLE = "credit_line.spend";

/** Spend redeemer constructor indexes (types.ak `SpendAction`). */
const SPEND = {
  accept: 0,
  release: 1,
  repay: 2,
  close: 3,
  claim: 4,
  cancel: 5,
  closeWithReceipt: 6,
} as const;

/** Mint redeemer constructor of `MintReceipt` (types.ak `MintAction`: Open 0, Burn 1, MintReceipt 2). */
const MINT_RECEIPT = 2;

/** Domain separator of receipt token names (line.ak `receipt_prefix`). */
export const RECEIPT_PREFIX = "creditizi.receipt";

/** Receipts counted at Open at most (schedule.ak `max_counted_receipts`). */
export const MAX_COUNTED_RECEIPTS = 3;

/** Minimum collateral of the history tiers, in basis points (schedule.ak). */
export const TIER0_MIN_BPS = 5000;
export const TIER1_MIN_BPS = 4500;

// ---------------------------------------------------------------------- types

/** Where the builders read the chain and submit. Every Mesh provider fits. */
export type CreditProvider = IFetcher & ISubmitter;

/** The line datum, with the integers as bigint and addresses as bech32. */
export type LineDatum = {
  lineId: string;
  supplier: string;
  supplierAddress: string;
  merchant: string;
  merchantAddress: string;
  /** Policy id of the line asset; "" for ada. */
  assetPolicy: string;
  /** Hex asset name of the line asset; "" for ada. */
  assetName: string;
  trancheAmount: bigint;
  trancheCount: bigint;
  termMs: bigint;
  installments: bigint;
  collateralBps: bigint;
  feeBps: bigint;
  treasury: string;
  collateral: bigint;
  released: bigint;
  trancheStart: bigint;
  repaid: bigint;
  /** Lovelace the supplier locked at Open; goes back to the supplier on Close and Claim. */
  deposit: bigint;
};

/** Plutus `Data` of the three addresses of a datum, kept byte for byte. */
export type LineDatumData = { supplierAddress: Data; merchantAddress: Data; treasury: Data };

/** A line UTxO with its decoded datum. */
export type LineView = {
  utxo: UTxO;
  datum: LineDatum;
  /** Unit (policy id + hex name) of the line asset: "lovelace" for ada. */
  assetUnit: string;
  /** Unit of the line token. */
  lineUnit: string;
};

/** What the supplier chooses when opening a line. */
export type OpenParams = {
  /** Merchant's address; must be a key address (its key authorizes the merchant steps). */
  merchantAddress: string;
  /** Line asset: "lovelace" (default) or policy id + hex asset name. */
  asset?: string;
  /** A, amount of one tranche. */
  trancheAmount: bigint;
  /** N, number of tranches (1..=24). */
  trancheCount: number;
  /** Time to fully repay one tranche, in ms. Must be a multiple of `installments`. */
  termMs: number;
  /** m, checkpoints per tranche (1..=12). */
  installments: number;
  /** Collateral in basis points of A (4000..=10000). */
  collateralBps: number;
  /** Address that receives repayments; defaults to the wallet's change address. */
  supplierAddress?: string;
  /** Lovelace held by the new line UTxO, at least the minimum plus a margin. */
  lineLovelace?: bigint;
  /** Seed UTxO to spend; defaults to a pure ada UTxO of the wallet. */
  seed?: { txHash: string; outputIndex: number };
  /**
   * Receipts to attach as reference inputs. By default the merchant's valid
   * receipts are looked up at the script address and, when the requested
   * collateral is below 50%, as many as the tier needs (at most 3) are attached.
   */
  receipts?: ReceiptView[];
  /** Skip the client-side tier check and let the validator decide (tests, attack transactions). */
  skipTierCheck?: boolean;
};

/** The inline datum of a receipt of completion (types.ak `ReceiptDatum`). */
export type ReceiptDatum = {
  /** Line token name of the completed line. */
  lineId: string;
  /** Payment key hash of the merchant. */
  merchant: string;
  /** Payment key hash of the supplier that issued the credit. */
  supplier: string;
  /** Policy id of the line asset; "" for ada. */
  assetPolicy: string;
  /** Hex asset name of the line asset; "" for ada. */
  assetName: string;
  /** Total credit of the line, `tranche_amount * tranche_count`. */
  volume: bigint;
};

/** A valid receipt UTxO at the script address. */
export type ReceiptView = {
  utxo: UTxO;
  datum: ReceiptDatum;
  /** Unit (policy id + hex name) of the receipt token. */
  receiptUnit: string;
  /** Line id of the completed line. */
  lineId: string;
  /** Key hash of the supplier that issued the credit. */
  supplier: string;
  /** Unit of the line asset: "lovelace" for ada. */
  assetUnit: string;
};

/** Which receipts `listReceipts` returns. */
export type ReceiptQuery = {
  /** Merchant as a bech32 key address or a 56 hex payment key hash. */
  merchant: string;
  /** Line asset: "lovelace" (default) or policy id + hex asset name. */
  asset?: string;
  /** Smallest `volume` to accept (the new line's tranche amount). Default 0. */
  minVolume?: bigint;
};

/** The merchant's history tier as shown to the supplier before opening. */
export type MerchantTier = {
  /** Distinct valid receipts found, capped at 3. */
  receipts: ReceiptView[];
  /** Minimum `collateral_bps` the validator accepts for those receipts. */
  minBps: number;
};

/** The result of building an Open transaction. */
export type OpenResult = {
  built: BuiltTx;
  /** Line token name (hex), `blake2b_256(cbor(seed))`. */
  lineId: string;
  /** Unit of the line token. */
  lineUnit: string;
  seed: { txHash: string; outputIndex: number };
  datum: LineDatum;
  /** Receipts attached as reference inputs. */
  receipts: ReceiptView[];
};

export type SignerOptions = {
  /** Extra key hashes that must sign (Close by two parties). Signing them is up to the caller. */
  cosigners?: string[];
};

export type ReleaseOptions = SignerOptions & {
  /** The chain's "now" in POSIX ms, the start of the validity range. Defaults to the chain tip time. */
  now?: number;
  /** Width of the validity range in ms (at most 1 hour). Its end becomes `tranche_start`. */
  windowMs?: number;
};

export type ClaimOptions = SignerOptions & {
  /** The chain's "now" in POSIX ms, used as the validity lower bound. Defaults to the chain tip time. */
  now?: number;
};

export type CreditLineInput = {
  /** Reads chain state (UTxOs, protocol parameters, cost models) and submits. */
  provider: CreditProvider;
  /** "preprod", "preview", "mainnet" or a devnet's `customNetwork(...)`. */
  network: NetworkInput;
  /** The actor: pays, signs, and is the required signer. */
  wallet: TxWallet;
  /** The Settings instance the line validator is parameterised with. */
  settings: SettingsRef;
  /** Blueprint to read; defaults to the bundled one. */
  blueprint?: Blueprint | null;
};

// ---------------------------------------------------------------- pure helpers

/** Split a unit into policy id and asset name; "lovelace" is ("", ""). */
export function splitUnit(unit: string): { policy: string; name: string } {
  if (unit === "lovelace" || unit === "") return { policy: "", name: "" };
  if (unit.length < 56) throw new Error(`Invalid asset unit "${unit}"`);
  return { policy: unit.slice(0, 56), name: unit.slice(56) };
}

/** The unit of a datum's line asset. */
export function assetUnitOf(datum: Pick<LineDatum, "assetPolicy" | "assetName">): string {
  return datum.assetPolicy === "" ? "lovelace" : datum.assetPolicy + datum.assetName;
}

/**
 * The line token name for a seed: `blake2b_256` of the CBOR of the seed
 * `OutputReference` (`Constr 0 [tx id, index]`), as `line.line_id_of` computes it.
 */
export function lineIdOf(seed: { txHash: string; outputIndex: number }): string {
  return resolveDataHash(seedData(seed));
}

function seedData(seed: { txHash: string; outputIndex: number }): Data {
  return mConStr0([seed.txHash, seed.outputIndex]);
}

/** Required collateral, `ceil(A * collateral_bps / 10000)`. */
export function requiredCollateral(trancheAmount: bigint, collateralBps: bigint): bigint {
  return (trancheAmount * collateralBps + BPS_BASE - 1n) / BPS_BASE;
}

/** Protocol fee on a repayment, `ceil(amount * fee_bps / 10000)`. */
export function feeOf(amount: bigint, feeBps: bigint): bigint {
  return (amount * feeBps + BPS_BASE - 1n) / BPS_BASE;
}

/** Smallest repayment the validator accepts: `min(A - repaid, A / installments)`. */
export function minRepayment(datum: LineDatum): bigint {
  const left = datum.trancheAmount - datum.repaid;
  const step = datum.trancheAmount / datum.installments;
  return left < step ? left : step;
}

/**
 * Minimum cumulative repayment due at `now` (schedule.ak `required_repaid`):
 * the linear vesting curve of the tranche, sampled at the last checkpoint.
 */
export function requiredRepaid(datum: LineDatum, now: bigint): bigint {
  const start = datum.trancheStart;
  const end = start + datum.termMs;
  let at = start;
  if (now > start) {
    const period = datum.termMs / datum.installments;
    at = start + ((now - start) / period) * period;
  }
  if (at <= start) return 0n;
  if (at >= end) return datum.trancheAmount;
  return (datum.trancheAmount * (at - start)) / (end - start);
}

/** What a Claim pays the supplier: `min(collateral, A - repaid)`. */
export function seizedOnClaim(datum: LineDatum): bigint {
  const owed = datum.trancheAmount - datum.repaid;
  return datum.collateral < owed ? datum.collateral : owed;
}

// ------------------------------------------------------------- receipt helpers

/** Minimum `collateral_bps` at Open for `receipts` distinct valid receipts (schedule.ak `tier_min_bps`). */
export function tierMinBps(receipts: number): number {
  if (receipts >= MAX_COUNTED_RECEIPTS) return COLLATERAL_FLOOR_BPS;
  if (receipts >= 1) return TIER1_MIN_BPS;
  return TIER0_MIN_BPS;
}

/** Fewest receipts that make `collateralBps` acceptable, or undefined when even 3 do not. */
export function receiptsNeededFor(collateralBps: number): number | undefined {
  for (let n = 0; n <= MAX_COUNTED_RECEIPTS; n++) {
    if (collateralBps >= tierMinBps(n)) return n;
  }
  return undefined;
}

/** Receipt token name of a line: `blake2b_256(utf8("creditizi.receipt") ++ line_id)`, hex. */
export function receiptNameOf(lineId: string): string {
  const prefix = new TextEncoder().encode(RECEIPT_PREFIX);
  const id = hexToBytes(lineId);
  const input = new Uint8Array(prefix.length + id.length);
  input.set(prefix);
  input.set(id, prefix.length);
  return bytesToHex(blake2b256(input));
}

/** Encode a receipt datum as Plutus data (field order of types.ak `ReceiptDatum`). */
export function receiptDatumData(d: ReceiptDatum): Data {
  return mConStr0([d.lineId, d.merchant, d.supplier, d.assetPolicy, d.assetName, d.volume]);
}

/** Decode the inline datum (CBOR hex) of a receipt UTxO. */
export function decodeReceiptDatum(datumCbor: string): ReceiptDatum {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const f = json.fields ?? [];
  if (Number(json.constructor) !== 0 || f.length !== 6) throw new Error("Not a Creditizi receipt datum");
  return {
    lineId: bytesField(f[0]),
    merchant: bytesField(f[1]),
    supplier: bytesField(f[2]),
    assetPolicy: bytesField(f[3]),
    assetName: bytesField(f[4]),
    volume: intField(f[5]),
  };
}

/**
 * The receipt a UTxO at the script address represents, or undefined. Mirrors the
 * validator: an inline ReceiptDatum and exactly one token of the script's
 * policy, named after the datum's line id. Matching a merchant, asset or
 * volume is up to the caller.
 */
export function parseReceipt(utxo: UTxO, policyId: string): ReceiptView | undefined {
  const cbor = utxo.output.plutusData;
  if (cbor === undefined) return undefined;
  let datum: ReceiptDatum;
  try {
    datum = decodeReceiptDatum(cbor);
  } catch {
    return undefined;
  }
  const own = utxo.output.amount.filter((a) => a.unit.startsWith(policyId) && a.unit !== "lovelace");
  const receiptUnit = policyId + receiptNameOf(datum.lineId);
  if (own.length !== 1 || own[0]!.unit !== receiptUnit || BigInt(own[0]!.quantity) !== 1n) return undefined;
  return {
    utxo,
    datum,
    receiptUnit,
    lineId: datum.lineId,
    supplier: datum.supplier,
    assetUnit: assetUnitOf(datum),
  };
}

/** The 56 hex payment key hash of a key address, or the input itself when it already is one. */
export function merchantKeyOf(merchant: string): string {
  return /^[0-9a-fA-F]{56}$/.test(merchant) ? merchant.toLowerCase() : paymentKeyHash(merchant);
}

/** Check the datum ranges the validator enforces at Open, before building. */
export function assertOpenParams(p: OpenParams): void {
  const fail = (what: string): never => {
    throw new Error(`Invalid credit line: ${what}`);
  };
  if (p.trancheAmount <= 0n) fail("trancheAmount must be positive");
  if (!Number.isInteger(p.trancheCount) || p.trancheCount < 1 || p.trancheCount > 24) {
    fail("trancheCount must be an integer from 1 to 24");
  }
  if (!Number.isInteger(p.installments) || p.installments < 1 || p.installments > 12) {
    fail("installments must be an integer from 1 to 12");
  }
  if (!Number.isInteger(p.termMs) || p.termMs <= 0) fail("termMs must be a positive integer");
  if (p.termMs % p.installments !== 0) fail("termMs must be a multiple of installments");
  if (
    !Number.isInteger(p.collateralBps) ||
    p.collateralBps < COLLATERAL_FLOOR_BPS ||
    p.collateralBps > 10_000
  ) {
    fail(`collateralBps must be an integer from ${COLLATERAL_FLOOR_BPS} to 10000`);
  }
}

// ------------------------------------------------------------------- the datum

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

/** Encode a line datum as Plutus data (field order of types.ak `LineDatum`). */
export function lineDatumData(
  d: Omit<LineDatum, "supplierAddress" | "merchantAddress" | "treasury">,
  addresses: LineDatumData,
): Data {
  return mConStr0([
    d.lineId,
    d.supplier,
    addresses.supplierAddress,
    d.merchant,
    addresses.merchantAddress,
    d.assetPolicy,
    d.assetName,
    d.trancheAmount,
    d.trancheCount,
    d.termMs,
    d.installments,
    d.collateralBps,
    d.feeBps,
    addresses.treasury,
    d.collateral,
    d.released,
    d.trancheStart,
    d.repaid,
    d.deposit,
  ]);
}

/** Positions of the fields a transition changes. */
const FIELD = { collateral: 14, released: 15, trancheStart: 16, repaid: 17 } as const;

/**
 * The inline datum of a line UTxO with some state fields replaced. Everything
 * else, addresses included, is carried over from the input unchanged, as the
 * validator compares the continuing datum with the input datum as `Data`.
 */
export function nextDatumData(
  datumCbor: string,
  changes: Partial<Record<keyof typeof FIELD, bigint>>,
): Data {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const fields = (json.fields ?? []).map(jsonToData);
  if (fields.length !== 19) throw new Error("Not a Creditizi line datum");
  for (const [name, value] of Object.entries(changes)) {
    fields[FIELD[name as keyof typeof FIELD]] = value;
  }
  return mConStr0(fields);
}

function intField(json: PlutusJson | undefined): bigint {
  if (json?.int === undefined) throw new Error("Not a Creditizi line datum");
  return BigInt(json.int);
}

function bytesField(json: PlutusJson | undefined): string {
  if (json?.bytes === undefined) throw new Error("Not a Creditizi line datum");
  return json.bytes;
}

/** Decode the inline datum of a line UTxO. */
export function decodeLineDatum(datumCbor: string, networkId: number): LineDatum {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const f = json.fields ?? [];
  if (f.length !== 19) throw new Error("Not a Creditizi line datum");
  const address = (value: PlutusJson | undefined) =>
    addressDataToBech32(jsonToData(value!), networkId);
  return {
    lineId: bytesField(f[0]),
    supplier: bytesField(f[1]),
    supplierAddress: address(f[2]),
    merchant: bytesField(f[3]),
    merchantAddress: address(f[4]),
    assetPolicy: bytesField(f[5]),
    assetName: bytesField(f[6]),
    trancheAmount: intField(f[7]),
    trancheCount: intField(f[8]),
    termMs: intField(f[9]),
    installments: intField(f[10]),
    collateralBps: intField(f[11]),
    feeBps: intField(f[12]),
    treasury: address(f[13]),
    collateral: intField(f[14]),
    released: intField(f[15]),
    trancheStart: intField(f[16]),
    repaid: intField(f[17]),
    deposit: intField(f[18]),
  };
}

// ----------------------------------------------------------------------- time

/**
 * A validity range as slots, with the POSIX times the validator will see:
 * the lower bound is the start of `invalidBefore`, the upper bound the start of
 * `invalidHereafter`. Works with any slot clock (devnet or public network).
 */
export type SlotWindow = {
  invalidBefore: number;
  invalidHereafter: number;
  /** Lower bound the script sees, POSIX ms. */
  lower: number;
  /** Upper bound the script sees, POSIX ms. Becomes `tranche_start` on Release. */
  upper: number;
};

/** Convert `[from, from + windowMs]` to slots on the network's clock. */
export function slotWindow(network: NetworkInput, from: number, windowMs: number): SlotWindow {
  if (windowMs > MAX_RELEASE_WINDOW_MS) {
    throw new Error("The Release validity range cannot exceed 1 hour");
  }
  const clock = networkConfig(network).slotConfig;
  const invalidBefore = unixTimeToEnclosingSlot(from, clock);
  let invalidHereafter = unixTimeToEnclosingSlot(from + windowMs, clock);
  if (invalidHereafter <= invalidBefore) invalidHereafter = invalidBefore + 1;
  const lower = slotToBeginUnixTime(invalidBefore, clock);
  const upper = slotToBeginUnixTime(invalidHereafter, clock);
  if (upper - lower > MAX_RELEASE_WINDOW_MS) {
    throw new Error("The Release validity range cannot exceed 1 hour");
  }
  return { invalidBefore, invalidHereafter, lower, upper };
}

/** The start (POSIX ms) of the slot containing `time`, on the network's clock. */
export function slotStartOf(network: NetworkInput, time: number): number {
  const clock = networkConfig(network).slotConfig;
  return slotToBeginUnixTime(unixTimeToEnclosingSlot(time, clock), clock);
}

// -------------------------------------------------------------------- scripts

/** The parameterised credit line script and its identifiers. */
export type LineScripts = {
  /** Applied script code (hex CBOR). */
  code: string;
  /** Script hash: the line token policy id and the payment credential of the line address. */
  policyId: string;
  /** Line address: the script, no stake credential. */
  address: string;
};

/**
 * Apply `settings_policy` and `settings_token_name` to the blueprint's
 * `credit_line` validator. The mint and spend handlers share one script hash.
 */
export function lineScriptsFor(
  settings: SettingsRef,
  networkId: number,
  blueprint: Blueprint | null | undefined = bundledBlueprint,
): LineScripts {
  if (blueprint === null || blueprint === undefined) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the off-chain `just build`.",
    );
  }
  const mintCode = validatorCode(blueprint, MINT_TITLE);
  const spendCode = validatorCode(blueprint, SPEND_TITLE);
  if (mintCode !== spendCode) {
    throw new Error("The credit_line mint and spend handlers differ; expected one shared script");
  }
  const code = applyParamsToScript(mintCode, [settings.policyId, settings.tokenName]);
  const policyId = resolveScriptHash(code, LANGUAGE_VERSION);
  return {
    code,
    policyId,
    address: serializeAddressObj(scriptAddress(policyId), networkId),
  };
}

function validatorCode(blueprint: Blueprint, suffix: string): string {
  const found = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (found === undefined) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return found.compiledCode;
}

// ------------------------------------------------------------------- the class

function amountsOf(utxo: UTxO): Record<string, bigint> {
  const value: Record<string, bigint> = {};
  for (const asset of utxo.output.amount) {
    value[asset.unit] = (value[asset.unit] ?? 0n) + BigInt(asset.quantity);
  }
  return value;
}

/** The transaction builders for credit lines, bound to one wallet and one Settings instance. */
export class CreditLineContract {
  readonly scripts: LineScripts;
  readonly networkId: number;
  private readonly provider: CreditProvider;
  private readonly network: NetworkInput;
  private readonly wallet: TxWallet;
  private readonly settings: SettingsRef;
  private readonly builder: TxBuilder;

  constructor(input: CreditLineInput) {
    this.provider = input.provider;
    this.network = input.network;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.networkId = networkConfig(input.network).networkId;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.scripts = lineScriptsFor(
      input.settings,
      this.networkId,
      input.blueprint === undefined ? bundledBlueprint : input.blueprint,
    );
  }

  private get script() {
    return { code: this.scripts.code, version: LANGUAGE_VERSION } as const;
  }

  // ---------------------------------------------------------------- reading

  /** Fee, treasury and pause switch read from the Settings instance. */
  async readParams(): Promise<CreditParamsOnChain> {
    return (await readCreditSettings(this.provider, this.settings, this.networkId)).state.params;
  }

  /** Decode a line UTxO. */
  view(utxo: UTxO): LineView {
    const datumCbor = utxo.output.plutusData;
    if (datumCbor === undefined) throw new Error("The UTxO has no inline datum");
    const datum = decodeLineDatum(datumCbor, this.networkId);
    return {
      utxo,
      datum,
      assetUnit: assetUnitOf(datum),
      lineUnit: this.scripts.policyId + datum.lineId,
    };
  }

  /** The line UTxO holding the token `lineId`, or undefined. */
  async getLine(lineId: string): Promise<LineView | undefined> {
    const utxos = await this.provider.fetchAddressUTxOs(
      this.scripts.address,
      this.scripts.policyId + lineId,
    );
    const utxo = utxos.find((u) => u.output.plutusData !== undefined);
    return utxo === undefined ? undefined : this.view(utxo);
  }

  /** Every line UTxO at the script address. Entries that do not decode are skipped. */
  async listLines(): Promise<LineView[]> {
    const utxos = await this.provider.fetchAddressUTxOs(this.scripts.address);
    const lines: LineView[] = [];
    for (const utxo of utxos) {
      try {
        lines.push(this.view(utxo));
      } catch {
        // Not a line UTxO.
      }
    }
    return lines;
  }

  /**
   * Valid receipts at the script address for a merchant, asset and minimum
   * volume, one per distinct line id, each with the supplier that issued it.
   */
  async listReceipts(query: ReceiptQuery): Promise<ReceiptView[]> {
    const key = merchantKeyOf(query.merchant);
    const { policy, name } = splitUnit(query.asset ?? "lovelace");
    const minVolume = query.minVolume ?? 0n;
    const utxos = await this.provider.fetchAddressUTxOs(this.scripts.address);
    const seen = new Set<string>();
    const found: ReceiptView[] = [];
    for (const utxo of utxos) {
      const r = parseReceipt(utxo, this.scripts.policyId);
      if (r === undefined || seen.has(r.lineId)) continue;
      const d = r.datum;
      if (d.merchant !== key || d.assetPolicy !== policy || d.assetName !== name || d.volume < minVolume) {
        continue;
      }
      seen.add(r.lineId);
      found.push(r);
    }
    return found;
  }

  /** The merchant's history tier for a new line: counted receipts (at most 3) and the minimum collateral. */
  async merchantTier(query: ReceiptQuery): Promise<MerchantTier> {
    const receipts = (await this.listReceipts(query)).slice(0, MAX_COUNTED_RECEIPTS);
    return { receipts, minBps: tierMinBps(receipts.length) };
  }

  // ---------------------------------------------------------------- internals

  private async actor(): Promise<{ keyHash: string; changeAddress: string; utxos: Awaited<ReturnType<TxBuilder["readPayer"]>>["utxos"] }> {
    const { utxos, changeAddress } = await this.builder.readPayer(this.wallet);
    return { keyHash: paymentKeyHash(changeAddress), changeAddress, utxos };
  }

  private signers(actorKey: string, extra: string[] = []) {
    const keys = [actorKey, ...extra.filter((k) => k !== actorKey)];
    return keys.map((keyHash) => guard.pubKey({ keyHash, label: `signer ${keyHash.slice(0, 8)}` }));
  }

  /** The "now" to build a validity range from: the chain tip's time. */
  private async tipTime(): Promise<number> {
    try {
      return await chainTime(this.provider);
    } catch {
      // A provider without a latest-block endpoint: the local clock, a little behind.
      return Date.now() - 30_000;
    }
  }

  private async settingsUtxo(): Promise<UTxO> {
    const utxo = await findSettingsUtxo(this.provider, this.settings);
    if (utxo === undefined) {
      throw new Error(`Settings UTxO not found at ${this.settings.address}. Deploy it first.`);
    }
    return utxo;
  }

  /**
   * A payment output tagged with the line id as inline datum. Lovelace is
   * added up to the minimum for the output (paid from the wallet, never taken
   * from another party's share); the validated amounts are never changed.
   */
  private payment(address: string, value: Record<string, bigint>, lineId: string, label: string) {
    const datum = { type: "inline", data: lineId } as const;
    const min = getUtxoMinLovelace({
      address,
      amount: Object.entries({ lovelace: 0n, ...value }).map(([unit, q]) => ({
        unit,
        quantity: (unit === "lovelace" ? 0n : q).toString(),
      })),
      plutusData: serializeData(lineId),
    });
    const lovelace = value.lovelace ?? 0n;
    return output({
      address,
      value: { ...value, lovelace: lovelace > min ? lovelace : min },
      datum,
      label,
    });
  }

  /**
   * Everything in the line UTxO except the line token, less `takes` (unit and
   * amount pairs, paid to someone else). The merchant gets this on Close and
   * Claim (after the deposit and the seized amount), the supplier on Cancel.
   */
  private residual(line: LineView, takes: [string, bigint][] = []): Record<string, bigint> {
    const value = amountsOf(line.utxo);
    delete value[line.lineUnit];
    for (const [unit, q] of takes) value[unit] = (value[unit] ?? 0n) - q;
    for (const [unit, q] of Object.entries(value)) if (q <= 0n) delete value[unit];
    return value;
  }

  /** The continuing line output: the input's value plus `delta` of the line asset. */
  private continuing(line: LineView, datum: Data, delta = 0n, label = "line") {
    const value = amountsOf(line.utxo);
    value[line.assetUnit] = (value[line.assetUnit] ?? 0n) + delta;
    return output({
      address: this.scripts.address,
      value,
      datum: { type: "inline", data: datum },
      label,
    });
  }

  private spendLine(line: LineView, redeemer: Data) {
    return spend.plutus({
      utxo: line.utxo,
      script: this.script,
      redeemer: { data: redeemer },
      label: "line",
    });
  }

  private burn(line: LineView) {
    return mint.plutus({
      script: this.script,
      redeemer: { data: mConStr1([]) },
      assets: { [line.datum.lineId]: -1n },
      label: "burn",
    });
  }

  // ------------------------------------------------------------ transitions

  /**
   * Open a line (supplier). Spends a seed UTxO, mints the line token and locks
   * it in a new line UTxO. Fee and treasury are copied from Settings, which is
   * attached as a reference input. Fails script evaluation while paused.
   */
  async open(p: OpenParams): Promise<OpenResult> {
    assertOpenParams(p);
    const { keyHash, changeAddress, utxos } = await this.actor();
    const seedUtxo =
      p.seed !== undefined
        ? utxos.find((u) => u.txHash === p.seed!.txHash && u.outputIndex === p.seed!.outputIndex)
        : (utxos.find((u) => Object.keys(u.value).every((unit) => unit === "lovelace")) ?? utxos[0]);
    if (seedUtxo === undefined) throw new Error("No usable seed UTxO in the wallet");
    const seed = { txHash: seedUtxo.txHash, outputIndex: seedUtxo.outputIndex };

    const merchantKey = paymentKeyHash(p.merchantAddress);
    const supplierAddress = p.supplierAddress ?? changeAddress;
    const settings = await readCreditSettings(this.provider, this.settings, this.networkId);
    const params = settings.state.params;
    const lineId = lineIdOf(seed);
    const lineUnit = this.scripts.policyId + lineId;
    const { policy, name } = splitUnit(p.asset ?? "lovelace");

    // History tier: below 50% collateral the validator needs distinct valid
    // receipts of this merchant as reference inputs.
    const needed = receiptsNeededFor(p.collateralBps);
    let receipts: ReceiptView[] = [];
    if (p.receipts !== undefined) {
      receipts = p.receipts.slice(0, MAX_COUNTED_RECEIPTS);
    } else if (p.collateralBps < TIER0_MIN_BPS) {
      const tier = await this.merchantTier({
        merchant: p.merchantAddress,
        asset: p.asset,
        minVolume: p.trancheAmount,
      });
      if (!p.skipTierCheck && tier.receipts.length < (needed ?? MAX_COUNTED_RECEIPTS)) {
        throw new Error(
          `Collateral of ${p.collateralBps} bps is below the ${tier.minBps} bps minimum for this merchant ` +
            `(${tier.receipts.length} valid receipt${tier.receipts.length === 1 ? "" : "s"} found; ` +
            `4500 bps needs 1, 4000 bps needs 3, otherwise 5000 bps).`,
        );
      }
      receipts = tier.receipts.slice(0, needed ?? MAX_COUNTED_RECEIPTS);
    }
    if (!p.skipTierCheck && p.collateralBps < tierMinBps(receipts.length)) {
      throw new Error(
        `Collateral of ${p.collateralBps} bps is below the ${tierMinBps(receipts.length)} bps minimum ` +
          `for the ${receipts.length} receipt(s) given.`,
      );
    }

    const datum: LineDatum = {
      lineId,
      supplier: keyHash,
      supplierAddress,
      merchant: merchantKey,
      merchantAddress: p.merchantAddress,
      assetPolicy: policy,
      assetName: name,
      trancheAmount: p.trancheAmount,
      trancheCount: BigInt(p.trancheCount),
      termMs: BigInt(p.termMs),
      installments: BigInt(p.installments),
      collateralBps: BigInt(p.collateralBps),
      feeBps: BigInt(params.feeBps),
      treasury: params.treasury,
      collateral: 0n,
      released: 0n,
      trancheStart: 0n,
      repaid: 0n,
      deposit: 0n,
    };
    const addresses = {
      supplierAddress: addressToData(supplierAddress),
      merchantAddress: addressToData(p.merchantAddress),
      // Copied from Settings byte for byte: the validator compares them as Data.
      treasury: params.treasuryData,
    };

    // The line UTxO must keep enough ada for its datum as it grows (the state
    // fields get longer) and, for an ada line, for the collateral to be added.
    const sized = getUtxoMinLovelace({
      address: this.scripts.address,
      amount: [
        { unit: "lovelace", quantity: "0" },
        { unit: lineUnit, quantity: "1" },
        ...(policy === "" ? [] : [{ unit: policy + name, quantity: p.trancheAmount.toString() }]),
      ],
      plutusData: datumCborOf(
        lineDatumData(
          {
            ...datum,
            collateral: p.trancheAmount,
            released: 24n,
            trancheStart: 2n ** 62n,
            repaid: p.trancheAmount,
            deposit: 2n ** 62n,
          },
          addresses,
        ),
      ),
    });
    const lovelace = p.lineLovelace ?? sized + LINE_LOVELACE_MARGIN;
    // The deposit is exactly the lovelace of the line output and never changes.
    datum.deposit = lovelace;
    const data = lineDatumData(datum, addresses);

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seedUtxo, label: "seed" }),
        mint.plutus({
          script: this.script,
          redeemer: { data: mConStr0([seedData(seed)]) },
          assets: { [lineId]: 1n },
          label: "open",
        }),
        output({
          address: this.scripts.address,
          value: { lovelace, [lineUnit]: 1n },
          datum: { type: "inline", data },
          label: "line",
        }),
        referenceInput({ utxo: settings.utxo, label: "settings" }),
        ...receipts.map((r) =>
          referenceInput({ utxo: r.utxo, label: `receipt ${r.lineId.slice(0, 6)}` }),
        ),
        ...this.signers(keyHash),
      ],
      { payer: this.wallet },
    );
    return { built, lineId, lineUnit, seed, datum, receipts };
  }

  /** Accept (merchant): lock the required collateral in the line UTxO. */
  async accept(line: LineView, options: SignerOptions = {}): Promise<BuiltTx> {
    const { keyHash } = await this.actor();
    const d = line.datum;
    const c = requiredCollateral(d.trancheAmount, d.collateralBps);
    const next = nextDatumData(line.utxo.output.plutusData!, { collateral: c });
    return this.builder.build(
      [
        this.spendLine(line, mConStr(SPEND.accept, [])),
        this.continuing(line, next, c),
        ...this.signers(keyHash, options.cosigners),
      ],
      { payer: this.wallet },
    );
  }

  /** Cancel (supplier): end a line that has no collateral yet; the supplier gets the whole line UTxO back. */
  async cancel(line: LineView, options: SignerOptions = {}): Promise<BuiltTx> {
    const { keyHash } = await this.actor();
    return this.builder.build(
      [
        this.spendLine(line, mConStr(SPEND.cancel, [])),
        this.burn(line),
        this.payment(line.datum.supplierAddress, this.residual(line), line.datum.lineId, "refund"),
        ...this.signers(keyHash, options.cosigners),
      ],
      { payer: this.wallet },
    );
  }

  /**
   * Release (supplier): pay one tranche to the merchant. Reads Settings as a
   * reference input and uses a finite validity range of `windowMs` (at most 1
   * hour) starting at the chain's now. `tranche_start` becomes the range's end.
   */
  async release(line: LineView, options: ReleaseOptions = {}): Promise<{ built: BuiltTx; trancheStart: number }> {
    const { keyHash } = await this.actor();
    const d = line.datum;
    const now = options.now ?? (await this.tipTime());
    const window = slotWindow(this.network, now, options.windowMs ?? DEFAULT_RELEASE_WINDOW_MS);
    const next = nextDatumData(line.utxo.output.plutusData!, {
      released: d.released + 1n,
      trancheStart: BigInt(window.upper),
      repaid: 0n,
    });
    const built = await this.builder.build(
      [
        this.spendLine(line, mConStr(SPEND.release, [])),
        referenceInput({ utxo: await this.settingsUtxo(), label: "settings" }),
        this.payment(d.merchantAddress, { [line.assetUnit]: d.trancheAmount }, d.lineId, "tranche"),
        this.continuing(line, next),
        validity({ invalidBefore: window.invalidBefore, invalidHereafter: window.invalidHereafter }),
        ...this.signers(keyHash, options.cosigners),
      ],
      { payer: this.wallet },
    );
    return { built, trancheStart: window.upper };
  }

  /**
   * Repay (anyone): pay `amount` of the current tranche, split in the same
   * transaction between the treasury (fee, rounded up) and the supplier.
   * Zero shares are left out, as the validator then needs no output for them.
   */
  async repay(line: LineView, amount: bigint): Promise<BuiltTx> {
    const d = line.datum;
    const fee = feeOf(amount, d.feeBps);
    const next = nextDatumData(line.utxo.output.plutusData!, { repaid: d.repaid + amount });
    const parts: TxPart[] = [
      this.spendLine(line, mConStr(SPEND.repay, [amount])),
      this.continuing(line, next),
    ];
    if (fee > 0n) {
      parts.push(this.payment(d.treasury, { [line.assetUnit]: fee }, d.lineId, "fee"));
    }
    if (amount - fee > 0n) {
      parts.push(this.payment(d.supplierAddress, { [line.assetUnit]: amount - fee }, d.lineId, "supplier"));
    }
    return this.builder.build(parts, { payer: this.wallet });
  }

  /**
   * Close (merchant): burn the line token and take everything in the line UTxO
   * back. The merchant alone may close whenever every released tranche is fully
   * repaid, including before any release; otherwise the validator rejects it.
   */
  async close(line: LineView, options: SignerOptions = {}): Promise<BuiltTx> {
    const { keyHash } = await this.actor();
    const d = line.datum;
    const parts: TxPart[] = [
      this.spendLine(line, mConStr(SPEND.close, [])),
      this.burn(line),
      ...this.signers(keyHash, options.cosigners),
    ];
    // The supplier gets its deposit back; the merchant gets the rest of the
    // line UTxO except the burned token.
    parts.push(
      this.payment(d.supplierAddress, { lovelace: d.deposit }, d.lineId, "deposit"),
      this.payment(d.merchantAddress, this.residual(line, [["lovelace", d.deposit]]), d.lineId, "collateral"),
    );
    return this.builder.build(parts, { payer: this.wallet });
  }

  /**
   * Close with receipt (merchant): like `close`, for a line whose every tranche
   * was released and fully repaid. The line token is burned, a receipt token
   * named after the line is minted, and it is locked at the script address with
   * an inline ReceiptDatum. The merchant funds the receipt's minimum ada.
   */
  async closeWithReceipt(line: LineView, options: SignerOptions = {}): Promise<BuiltTx> {
    const { keyHash } = await this.actor();
    const d = line.datum;
    if (d.collateral <= 0n || d.released !== d.trancheCount || d.repaid !== d.trancheAmount) {
      throw new Error(
        "A receipt needs a completed line: accepted, every tranche released and the last one fully repaid. Use close instead.",
      );
    }
    const receiptName = receiptNameOf(d.lineId);
    const receiptUnit = this.scripts.policyId + receiptName;
    const receiptDatum = receiptDatumData({
      lineId: d.lineId,
      merchant: d.merchant,
      supplier: d.supplier,
      assetPolicy: d.assetPolicy,
      assetName: d.assetName,
      volume: d.trancheAmount * d.trancheCount,
    });
    const minAda = getUtxoMinLovelace({
      address: this.scripts.address,
      amount: [
        { unit: "lovelace", quantity: "0" },
        { unit: receiptUnit, quantity: "1" },
      ],
      plutusData: datumCborOf(receiptDatum),
    });
    const parts: TxPart[] = [
      this.spendLine(line, mConStr(SPEND.closeWithReceipt, [])),
      mint.plutus({
        script: this.script,
        redeemer: { data: mConStr(MINT_RECEIPT, []) },
        assets: { [d.lineId]: -1n, [receiptName]: 1n },
        label: "receipt",
      }),
      ...this.signers(keyHash, options.cosigners),
      this.payment(d.supplierAddress, { lovelace: d.deposit }, d.lineId, "deposit"),
      this.payment(d.merchantAddress, this.residual(line, [["lovelace", d.deposit]]), d.lineId, "collateral"),
      output({
        address: this.scripts.address,
        value: { lovelace: minAda + LINE_LOVELACE_MARGIN / 10n, [receiptUnit]: 1n },
        datum: { type: "inline", data: receiptDatum },
        label: "receipt",
      }),
    ];
    return this.builder.build(parts, { payer: this.wallet });
  }

  /**
   * Claim (supplier): after a missed checkpoint, seize `min(collateral, A -
   * repaid)` and return the rest to the merchant. The validity lower bound
   * (the chain's now) is the time the checkpoint is measured at.
   */
  async claim(line: LineView, options: ClaimOptions = {}): Promise<BuiltTx> {
    const { keyHash } = await this.actor();
    const d = line.datum;
    const now = options.now ?? (await this.tipTime());
    const clock = networkConfig(this.network).slotConfig;
    const seized = seizedOnClaim(d);
    const parts: TxPart[] = [
      this.spendLine(line, mConStr(SPEND.claim, [])),
      this.burn(line),
      validity({ invalidBefore: unixTimeToEnclosingSlot(now, clock) }),
      ...this.signers(keyHash, options.cosigners),
    ];
    // The supplier gets `seized` of the line asset plus its deposit in lovelace.
    const supplierValue: Record<string, bigint> = { lovelace: d.deposit };
    supplierValue[line.assetUnit] = (supplierValue[line.assetUnit] ?? 0n) + seized;
    // The merchant receives everything else in the line UTxO (nothing to pay
    // when the supplier takes it all).
    const rest = this.residual(line, [
      ["lovelace", d.deposit],
      [line.assetUnit, seized],
    ]);
    parts.push(this.payment(d.supplierAddress, supplierValue, d.lineId, "seized"));
    if (Object.keys(rest).length > 0) {
      parts.push(this.payment(d.merchantAddress, rest, d.lineId, "rest"));
    }
    return this.builder.build(parts, { payer: this.wallet });
  }
}

function datumCborOf(data: Data): string {
  return serializeData(data);
}
