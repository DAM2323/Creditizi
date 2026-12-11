import {
  assetUnitOf,
  feeOf,
  type LineDatum,
  minRepayment,
  requiredCollateral,
  requiredRepaid,
} from "creditizi-off-chain";

// Pure display helpers for lines, schedules and repayments. No I/O, so they
// are unit tested offline. The contract math (fee, minimum repayment, required
// repaid) is reused from the off-chain package, never re-implemented here.

export const LOVELACE_DECIMALS = 6;
export const ASSET_SYMBOL = "tADA";

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Format an integer amount with `decimals` places, trimming trailing zeros. */
export function formatQuantity(amount: bigint, decimals = LOVELACE_DECIMALS): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${group(whole.toString())}${frac ? `.${frac}` : ""}`;
}

/** Show an amount of the line asset. Lovelace is shown as tADA. */
export function formatAsset(amount: bigint, unit = "lovelace"): string {
  if (unit === "lovelace") return `${formatQuantity(amount)} ${ASSET_SYMBOL}`;
  return `${group(amount.toString())} ${unit.slice(0, 8)}...`;
}

/** Parse a decimal string ("12.5") to the smallest unit. Throws on bad input. */
export function parseAmount(text: string, decimals = LOVELACE_DECIMALS): bigint {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter a positive number");
  const [whole, frac = ""] = t.split(".");
  if (frac.length > decimals) throw new Error(`At most ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Basis points as a percentage: 250 -> "2.5%". */
export function formatBps(bps: bigint | number): string {
  const n = BigInt(bps);
  const whole = n / 100n;
  const frac = (n % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}%`;
}

const UNITS: [string, number][] = [
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
  ["s", 1000],
];

/** A duration in ms as "2d 3h 15m". Zero is "0s". */
export function formatDuration(ms: bigint | number): string {
  let rest = Number(ms);
  if (rest <= 0) return "0s";
  const parts: string[] = [];
  for (const [label, size] of UNITS) {
    const n = Math.floor(rest / size);
    if (n > 0) {
      parts.push(`${n}${label}`);
      rest -= n * size;
    }
  }
  if (rest > 0) parts.push(`${rest}ms`);
  return parts.join(" ");
}

/** A POSIX ms time as "2026-01-31 14:05 UTC". */
export function formatTime(ms: bigint | number): string {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return "unknown";
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Turn a number and a unit into ms. */
export function durationToMs(value: number, unit: "minutes" | "hours" | "days"): number {
  const size = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[unit];
  return Math.round(value * size);
}

export function shorten(text: string, head = 10, tail = 6): string {
  return text.length <= head + tail + 3 ? text : `${text.slice(0, head)}...${text.slice(-tail)}`;
}

export function explorerTxUrl(base: string, txHash: string): string {
  return `${base}${base.endsWith("/") ? "" : "/"}${txHash}`;
}

// ---------------------------------------------------------------- the schedule

export type ScheduleRow = {
  /** 1-based checkpoint number. */
  index: number;
  /** Time from the tranche release to this checkpoint, ms. */
  offsetMs: bigint;
  /** Absolute checkpoint time, POSIX ms; null before the tranche is released. */
  at: bigint | null;
  /** Cumulative amount that must be repaid by this checkpoint. */
  required: bigint;
  /** Part of the tranche that becomes due at this checkpoint. */
  due: bigint;
};

/**
 * The full repayment schedule of one tranche: one row per installment
 * checkpoint, with the cumulative amount required (the library vesting curve
 * sampled at that checkpoint). `start` is the release time of the tranche, or
 * null when it is not released yet (then only offsets are shown).
 */
export type ScheduleTerms = Pick<LineDatum, "trancheAmount" | "termMs" | "installments">;

export function buildSchedule(datum: ScheduleTerms, start: bigint | null): ScheduleRow[] {
  const m = Number(datum.installments);
  if (m < 1 || datum.termMs <= 0n) return [];
  const period = datum.termMs / datum.installments;
  const base = start ?? 0n;
  // requiredRepaid reads only these terms and the tranche start.
  const probe = { ...datum, trancheStart: base } as LineDatum;
  const rows: ScheduleRow[] = [];
  let previous = 0n;
  for (let i = 1; i <= m; i++) {
    const offsetMs = i === m ? datum.termMs : period * BigInt(i);
    const required = requiredRepaid(probe, base + offsetMs);
    rows.push({
      index: i,
      offsetMs,
      at: start === null ? null : base + offsetMs,
      required,
      due: required - previous,
    });
    previous = required;
  }
  return rows;
}

export type ScheduleStatus = {
  /** Cumulative amount required right now for the current tranche. */
  required: bigint;
  repaid: bigint;
  /** required - repaid when positive, else 0. */
  shortfall: bigint;
  /** The next checkpoint after `now`, POSIX ms, or null when none is left. */
  nextCheckpoint: bigint | null;
  /** True when a Claim would be valid now. */
  inDefault: boolean;
};

export function scheduleStatus(datum: LineDatum, now: bigint): ScheduleStatus {
  if (datum.released === 0n) {
    return { required: 0n, repaid: 0n, shortfall: 0n, nextCheckpoint: null, inDefault: false };
  }
  const required = requiredRepaid(datum, now);
  const shortfall = required > datum.repaid ? required - datum.repaid : 0n;
  const end = datum.trancheStart + datum.termMs;
  const period = datum.termMs / datum.installments;
  let nextCheckpoint: bigint | null = null;
  if (datum.repaid < datum.trancheAmount && now < end) {
    nextCheckpoint =
      now < datum.trancheStart
        ? datum.trancheStart + period
        : datum.trancheStart + ((now - datum.trancheStart) / period + 1n) * period;
    if (nextCheckpoint > end) nextCheckpoint = end;
  }
  return {
    required,
    repaid: datum.repaid,
    shortfall,
    nextCheckpoint,
    inDefault: datum.repaid < required,
  };
}

// ------------------------------------------------------- repayments and states

export type RepaymentBounds = { min: bigint; max: bigint };

/** Allowed Repay amounts: `minRepayment` up to what is left of the tranche. */
export function repaymentBounds(datum: LineDatum): RepaymentBounds {
  return { min: minRepayment(datum), max: datum.trancheAmount - datum.repaid };
}

/** One installment of the tranche, `floor(A / installments)` as in the validator. */
export function installmentOf(datum: LineDatum): bigint {
  return datum.trancheAmount / datum.installments;
}

/**
 * The amount the Repay field suggests: one installment, or the exact balance
 * when paying one installment would leave less than another installment owed
 * (the last installment absorbs the rounding of `A / installments`).
 */
export function suggestedRepayment(datum: LineDatum): bigint {
  const left = datum.trancheAmount - datum.repaid;
  const step = installmentOf(datum);
  return left - step < step ? left : step;
}

/**
 * True when paying `amount` would leave a balance above 0 but below one
 * installment: a remainder (down to 1 lovelace) that costs a whole extra
 * transaction to clear. The validator accepts it; the app does not offer it.
 */
export function leavesDust(datum: LineDatum, amount: bigint): boolean {
  const rest = datum.trancheAmount - datum.repaid - amount;
  return rest > 0n && rest < installmentOf(datum);
}

/** How a repayment is split: fee to the treasury, rest to the supplier. */
export function repaymentSplit(datum: LineDatum, amount: bigint) {
  const fee = feeOf(amount, datum.feeBps);
  return { fee, supplier: amount - fee };
}

/** Validate a Repay amount; returns an error message or null. */
export function repaymentError(datum: LineDatum, amount: bigint): string | null {
  if (datum.released === 0n) return "No tranche has been released yet";
  const { min, max } = repaymentBounds(datum);
  if (max <= 0n) return "The current tranche is fully repaid";
  if (amount < min) return `Minimum repayment is ${formatAsset(min, assetUnitOf(datum))}`;
  if (amount > max) return `At most ${formatAsset(max, assetUnitOf(datum))} is still owed`;
  if (leavesDust(datum, amount)) {
    const unit = assetUnitOf(datum);
    return (
      `This would leave ${formatAsset(max - amount, unit)} owed, less than one installment. ` +
      `Pay the full balance of ${formatAsset(max, unit)} instead`
    );
  }
  return null;
}

export type LineState = "awaiting-acceptance" | "ready" | "active" | "settled";

/**
 * awaiting-acceptance: no collateral yet. ready: collateral locked, nothing
 * released. active: a tranche is outstanding. settled: released tranches fully
 * repaid (more may still be released).
 */
export function lineState(d: LineDatum): LineState {
  if (d.collateral === 0n) return "awaiting-acceptance";
  if (d.released === 0n) return "ready";
  return d.repaid < d.trancheAmount ? "active" : "settled";
}

/** The phases a line goes through, for the progress bar of its card. */
export const PHASES = ["Opened", "Accepted", "Released", "Repaid", "Closed"] as const;

/**
 * Index in PHASES of the last phase the line has reached. A line on chain is
 * never "Closed" (closing burns it). With several tranches the line goes back
 * from "Repaid" to "Released" at each new release.
 */
export function linePhase(d: LineDatum): number {
  return { "awaiting-acceptance": 0, ready: 1, active: 2, settled: 3 }[lineState(d)];
}

/** What is owed on the current tranche (0 before any release). */
export function owedNow(d: LineDatum): bigint {
  return d.released === 0n ? 0n : d.trancheAmount - d.repaid;
}

/** Explorer page of an address, from the explorer's transaction URL prefix. */
export function explorerAddressUrl(txBase: string, address: string): string | null {
  if (!/\/tx\/?$/.test(txBase)) return null;
  return `${txBase.replace(/\/tx\/?$/, "/address/")}${address}`;
}

export const STATE_LABEL: Record<LineState, string> = {
  "awaiting-acceptance": "Awaiting merchant acceptance",
  ready: "Collateral locked, nothing released",
  active: "Tranche outstanding",
  settled: "Released tranches fully repaid",
};

/** Why Release is not possible now, or null when it is. */
export function releaseBlockReason(d: LineDatum, paused: boolean): string | null {
  if (paused) return "Protocol is paused";
  if (d.collateral < requiredCollateral(d.trancheAmount, d.collateralBps) || d.collateral === 0n) {
    return "Collateral is not locked yet";
  }
  if (d.released >= d.trancheCount) return "All tranches are released";
  if (d.released > 0n && d.repaid < d.trancheAmount) return "The current tranche is not repaid yet";
  return null;
}

/** Merchant may close when every released tranche is fully repaid. */
export function canClose(d: LineDatum): boolean {
  return d.released === 0n || d.repaid >= d.trancheAmount;
}

/** A completed line can be closed with a receipt: accepted, all tranches released, the last one repaid. */
export function canCloseWithReceipt(d: LineDatum): boolean {
  return d.collateral > 0n && d.released === d.trancheCount && d.repaid === d.trancheAmount;
}

/**
 * Why a closable line cannot get a receipt, or null when it can. The
 * validator mints one only when every tranche was released and repaid.
 */
export function receiptBlocker(d: LineDatum): string | null {
  if (canCloseWithReceipt(d)) return null;
  if (d.collateral === 0n) return "No receipt: the line was never accepted.";
  if (d.released < d.trancheCount) {
    return (
      `No receipt: only ${d.released} of ${d.trancheCount} tranches were released. A receipt needs every ` +
      "tranche released and fully repaid; ask the supplier to release the rest, or close without one."
    );
  }
  return "No receipt: the current tranche is not fully repaid.";
}

/** Closing now would end the line with tranches never released (and no receipt). */
export function closeEndsEarly(d: LineDatum): boolean {
  return canClose(d) && d.collateral > 0n && d.released < d.trancheCount;
}

export function canAccept(d: LineDatum): boolean {
  return d.collateral === 0n;
}

export function canCancel(d: LineDatum): boolean {
  return d.collateral === 0n;
}

/**
 * The deposit the supplier funded into the line UTxO, when the datum carries
 * one (newer contract versions add a final `deposit` field). Undefined for
 * datums without it, so callers stay tolerant of both shapes.
 */
export function depositOf(d: LineDatum): bigint | undefined {
  const v = (d as unknown as { deposit?: unknown }).deposit;
  return typeof v === "bigint" ? v : undefined;
}

/** Turn any thrown value into a short readable message. */
export function describeError(e: unknown): string {
  if (e instanceof Error) {
    // Mesh keeps the wallet's or node's own reason (e.g. which ledger rule
    // failed) in `cause`; show it, or the message alone says too little.
    const cause = e.cause === undefined ? "" : describeError(e.cause);
    return cause && cause !== "Unknown error" && !e.message.includes(cause) ? `${e.message} Reason: ${cause}` : e.message;
  }
  if (typeof e === "string") return e;
  if (typeof e === "object" && e !== null) {
    const o = e as { info?: unknown; message?: unknown; code?: unknown };
    if (typeof o.info === "string") return o.info;
    if (typeof o.message === "string") return o.message;
    try {
      return JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    } catch {
      /* fall through */
    }
  }
  return "Unknown error";
}
