import {
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  type IFetcher,
  mConStr,
  mConStr0,
  mConStr1,
  networkConfig,
  type NetworkInput,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  addressToData,
  applyParts,
  launchParts,
  proposalTiming,
  proposeParts,
  type SettingsDatum,
} from "@contracts-library/meshjs";

import { findSettingsUtxo, type GiftCardProvider, type SettingsRef } from "./contract.js";
import {
  chainTime,
  PROPOSE_TTL_MS,
  type SettingsDeployment,
  settingsRefFor,
  settingsScriptFor,
} from "./settings.js";

// Creditizi protocol settings, stored in the `current` field of a
// contracts-library Settings instance (docs/design.md section 3.1):
//
//   ProtocolSettings { params: Params { fee_bps, treasury: Address, paused } }
//
// The app only reads this value. This module adds what an administrator needs:
// deploying the instance, and proposing and applying a new value (used by the
// tests to flip `paused`). There is no UI for propose/apply.
//
// The Settings validator itself is the one shipped with @contracts-library/meshjs;
// the deployment type and the script derivation are shared with ./settings.ts.

/** Maximum protocol fee the line validator accepts at Open, in basis points. */
export const MAX_FEE_BPS = 1000;

/** The protocol parameters as the application sees them. */
export type CreditParams = {
  /** Protocol fee on every repayment, 0..=1000 basis points. */
  feeBps: number;
  /** Treasury address (bech32) that receives the fee. */
  treasury: string;
  /** Blocks new exposure only (Open and Release). */
  paused: boolean;
};

/**
 * Parameters decoded from a Settings datum. The treasury is kept as the raw
 * Plutus address `Data` too, so a line datum copies it byte for byte.
 */
export type CreditParamsOnChain = CreditParams & { treasuryData: Data };

/** The current value and any pending proposal of a Creditizi Settings. */
export type CreditSettingsState = {
  params: CreditParamsOnChain;
  pending: { params: CreditParamsOnChain; applyAfter: number } | null;
};

// ---------------------------------------------------------------- encoding

/** `Params { fee_bps, treasury, paused }` and its wrapper, as Plutus data. */
export function creditParamsData(feeBps: number, treasuryData: Data, paused: boolean): Data {
  const params = mConStr0([feeBps, treasuryData, paused ? mConStr1([]) : mConStr0([])]);
  return mConStr0([params]);
}

/** Encode application parameters; the treasury is a bech32 address. */
export function encodeCreditParams(params: CreditParams): Data {
  if (!Number.isInteger(params.feeBps) || params.feeBps < 0 || params.feeBps > MAX_FEE_BPS) {
    throw new Error(`feeBps must be an integer between 0 and ${MAX_FEE_BPS}`);
  }
  return creditParamsData(params.feeBps, addressToData(params.treasury), params.paused);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  list?: PlutusJson[];
  map?: { k: PlutusJson; v: PlutusJson }[];
};

/**
 * Convert the JSON a datum deserializes to back into Mesh `Data`. Used to
 * carry a datum field over unchanged (addresses in particular).
 */
export function jsonToData(value: PlutusJson): Data {
  if (value.int !== undefined) return BigInt(value.int);
  if (value.bytes !== undefined) return value.bytes;
  if (value.list !== undefined) return value.list.map(jsonToData);
  if (value.map !== undefined) {
    return new Map(value.map.map((entry) => [jsonToData(entry.k), jsonToData(entry.v)] as const));
  }
  if (typeof value.constructor === "number" || typeof value.constructor === "bigint") {
    return mConStr(Number(value.constructor), (value.fields ?? []).map(jsonToData));
  }
  throw new Error("Unsupported Plutus data shape");
}

function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

type ConstrData = { alternative: number | bigint; fields: Data[] };

function asConstr(value: Data | undefined, what: string): ConstrData {
  const constr = value as Partial<ConstrData> | undefined;
  if (constr === undefined || typeof constr !== "object" || !Array.isArray(constr.fields)) {
    throw new Error(`${what} is not a constructor`);
  }
  return constr as ConstrData;
}

/** A Plutus `Address` as `Data` to bech32, on the given network id. */
export function addressDataToBech32(address: Data, networkId: number): string {
  const [payment, stake] = asConstr(address, "address").fields;
  const credential = asConstr(payment, "payment credential");
  const hash = (c: ConstrData) => String(c.fields[0]);

  // Stake: Option<StakeCredential>, with Inline(credential) = Constr 0 [credential].
  const some = stake === undefined ? undefined : asConstr(stake, "stake option");
  let stakeHash: string | undefined;
  let stakeIsScript = false;
  if (some !== undefined && Number(some.alternative) === 0) {
    const inline = asConstr(some.fields[0], "stake credential");
    if (Number(inline.alternative) === 0) {
      const stakeCredential = asConstr(inline.fields[0], "stake credential");
      stakeHash = hash(stakeCredential);
      stakeIsScript = Number(stakeCredential.alternative) === 1;
    }
  }
  const object =
    Number(credential.alternative) === 0
      ? pubKeyAddress(hash(credential), stakeHash, stakeIsScript)
      : scriptAddress(hash(credential), stakeHash, stakeIsScript);
  return serializeAddressObj(object, networkId);
}

function decodeParams(value: PlutusJson | undefined, networkId: number): CreditParamsOnChain {
  // ProtocolSettings { params } = Constr 0 [Params]; Params = Constr 0 [fee, treasury, paused]
  const params = value?.fields?.[0];
  const fields = params?.fields;
  const flag = constrIndex(fields?.[2]);
  if (
    constrIndex(value) !== 0 ||
    constrIndex(params) !== 0 ||
    fields?.length !== 3 ||
    fields[0]?.int === undefined ||
    (flag !== 0 && flag !== 1)
  ) {
    throw new Error("Settings value is not a Creditizi ProtocolSettings record");
  }
  const treasuryData = jsonToData(fields[1]!);
  return {
    feeBps: Number(fields[0].int),
    treasury: addressDataToBech32(treasuryData, networkId),
    treasuryData,
    paused: flag === 1,
  };
}

function decodeOption(value: PlutusJson | undefined): PlutusJson | null {
  return constrIndex(value) === 0 ? (value?.fields?.[0] ?? null) : null;
}

/** Decode the inline datum of a Creditizi Settings UTxO. */
export function decodeCreditSettings(
  datumCbor: string,
  networkId: number,
): { state: CreditSettingsState; datum: SettingsDatum } {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const [current, next, nextApply] = json.fields ?? [];
  const params = decodeParams(current, networkId);
  const nextValue = decodeOption(next);
  const nextApplyValue = decodeOption(nextApply);
  const pending =
    nextValue && nextApplyValue?.int !== undefined
      ? { params: decodeParams(nextValue, networkId), applyAfter: Number(nextApplyValue.int) }
      : null;
  return {
    state: { params, pending },
    datum: {
      current: jsonToData(current!),
      next: nextValue ? jsonToData(nextValue) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

// ---------------------------------------------------------------- reading

/** Read the Settings value of a deployed instance (read-only use by the app). */
export async function readCreditSettings(
  fetcher: IFetcher,
  ref: SettingsRef,
  networkId: number,
): Promise<{ utxo: UTxO; state: CreditSettingsState; datum: SettingsDatum }> {
  const utxo = await findSettingsUtxo(fetcher, ref);
  if (utxo === undefined) {
    throw new Error(`Settings UTxO not found at ${ref.address}. Deploy it first.`);
  }
  return { utxo, ...decodeCreditSettings(utxo.output.plutusData!, networkId) };
}

// ---------------------------------------------------------------- admin

/** The payment key hash behind a (key) address. */
export function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("The address has no payment key");
  return pubKeyHash;
}

export type CreditSettingsInput = {
  /** Reads chain state and submits. Give the wallet the same provider object. */
  provider: GiftCardProvider;
  /** The wallet that pays, signs and holds the administrator key. */
  wallet: TxWallet;
  /** "preprod", "preview", "mainnet" or a devnet `customNetwork(...)`. */
  network: NetworkInput;
};

/**
 * Administrator helper: build the transaction that deploys a Settings instance
 * holding `params`. It spends a wallet UTxO as the one-shot seed and mints the
 * Settings NFT. Returns the built, UNSIGNED transaction and the deployment to
 * persist after submitting it.
 */
export async function launchCreditSettings(
  input: CreditSettingsInput & { params: CreditParams; applyDelay?: number },
): Promise<{ built: BuiltTx; deployment: SettingsDeployment }> {
  const current = encodeCreditParams(input.params);
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  // A pure ada UTxO as the seed keeps tokens out of the one-shot input.
  const seed =
    utxos.find((u) => Object.keys(u.value).every((unit) => unit === "lovelace")) ?? utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");

  const authKeyHash = paymentKeyHash(changeAddress);
  const deployment: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay: input.applyDelay ?? 0,
  };
  const parts = launchParts({
    script: settingsScriptFor(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: { current, next: null, nextApply: null },
    applyAuth: { kind: "key", hash: authKeyHash },
    // Room for a pending proposal: the datum holds two Params with addresses.
    minUtxoLovelace: 5_000_000n,
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment };
}

/**
 * A deployed Creditizi Settings instance. Read it with `read()`. The
 * administrator can also propose and apply a new value; the tests use that to
 * switch `paused`. The library's propose/apply flow is timelocked by
 * `deployment.applyDelay`.
 */
export class CreditSettings {
  readonly ref: SettingsRef;
  private readonly input: CreditSettingsInput;
  private readonly deployment: SettingsDeployment;
  private readonly builder: TxBuilder;
  private readonly networkId: number;

  constructor(input: CreditSettingsInput & { deployment: SettingsDeployment }) {
    this.input = input;
    this.deployment = input.deployment;
    this.networkId = networkConfig(input.network).networkId;
    this.ref = settingsRefFor(input.deployment, this.networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  /** The Settings UTxO, its decoded value and the raw datum. */
  fetch() {
    return readCreditSettings(this.input.provider, this.ref, this.networkId);
  }

  /** The current value and any pending proposal. */
  async read(): Promise<CreditSettingsState> {
    return (await this.fetch()).state;
  }

  /**
   * Build the transaction that proposes `next` as the new value, valid from
   * `now` (default: the chain's) for `ttlMs`. Returns the built, UNSIGNED
   * transaction and the earliest time (POSIX ms) it can be applied.
   */
  async propose(
    next: Pick<CreditParamsOnChain, "feeBps" | "treasuryData" | "paused">,
    options: { now?: number; ttlMs?: number } = {},
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const validFrom = options.now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const timing = {
      validFrom,
      applyDelay: this.deployment.applyDelay,
      ttlMs: options.ttlMs ?? PROPOSE_TTL_MS,
    };
    const parts = proposeParts({
      ...timing,
      script: settingsScriptFor(this.deployment),
      settingsUtxo: utxo,
      datum,
      newValue: creditParamsData(next.feeBps, next.treasuryData, next.paused),
      proposeAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    const built = await this.builder.build(parts, { payer: this.input.wallet });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  /** Propose a new `paused` flag, keeping the fee and treasury. */
  async proposePaused(paused: boolean, options: { now?: number; ttlMs?: number } = {}) {
    const { params } = await this.read();
    return this.propose({ ...params, paused }, options);
  }

  /** Build the transaction that makes the pending proposal current. */
  async apply(now?: number): Promise<BuiltTx> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const parts = applyParts({
      script: settingsScriptFor(this.deployment),
      settingsUtxo: utxo,
      datum,
      validFrom,
      applyAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}
