import { useState } from "react";
import { assetUnitOf, type LineView, requiredCollateral } from "creditizi-off-chain";

import {
  buildSchedule,
  depositOf,
  formatAsset,
  formatBps,
  formatDuration,
  formatTime,
  explorerAddressUrl,
  linePhase,
  lineState,
  owedNow,
  PHASES,
  scheduleStatus,
  shorten,
  STATE_LABEL,
} from "../lib/format";
import { useApp } from "../state";

/** A shortened address linked to its page on the configured explorer. */
export function AddressLink({ address, head = 14, tail = 8 }: { address: string; head?: number; tail?: number }) {
  const { config } = useApp();
  const url = config ? explorerAddressUrl(config.explorerTxUrl, address) : null;
  const text = shorten(address, head, tail);
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" title={address} className="mono">
      {text}
    </a>
  ) : (
    <span title={address} className="mono">
      {text}
    </span>
  );
}

export function SettingsBanner() {
  const { params, paramsError, config, providerIssue } = useApp();
  if (config?.settings == null) return null;
  // The provider banner explains it; "not found" would be misleading here.
  if (providerIssue) {
    return <div className="banner warn">Protocol settings are not available until the app can read the blockchain.</div>;
  }
  if (paramsError) {
    return (
      <div className="banner warn">
        <strong>Protocol settings could not be read.</strong> Try Refresh in a moment.
        <details>
          <summary>Technical detail</summary>
          {paramsError}
        </details>
      </div>
    );
  }
  if (!params) return <div className="banner">Reading the protocol settings...</div>;
  return (
    <div className={`banner ${params.paused ? "warn" : ""}`}>
      <strong>Protocol settings</strong>
      <span>Fee: {formatBps(params.feeBps)} of every repayment</span>
      <span>
        Treasury: <AddressLink address={params.treasury} />
      </span>
      <span className={params.paused ? "pill bad" : "pill ok"}>
        {params.paused ? "Paused: Open and Release are disabled" : "Active"}
      </span>
    </div>
  );
}

export function ScheduleTable({ view }: { view: LineView }) {
  const d = view.datum;
  const unit = assetUnitOf(d);
  const released = d.released > 0n;
  const rows = buildSchedule(d, released ? d.trancheStart : null);
  const now = BigInt(Date.now());
  const status = scheduleStatus(d, now);
  return (
    <div className="schedule">
      <h4>
        Repayment schedule per tranche ({d.installments.toString()} checkpoint
        {d.installments === 1n ? "" : "s"} over {formatDuration(d.termMs)})
      </h4>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>{released ? "Checkpoint (current tranche)" : "After release"}</th>
            <th>Due at checkpoint</th>
            <th>Total repaid by then</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.index}>
              <td>{r.index}</td>
              <td>{r.at !== null ? formatTime(r.at) : `T + ${formatDuration(r.offsetMs)}`}</td>
              <td>{formatAsset(r.due, unit)}</td>
              <td>{formatAsset(r.required, unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {released && (
        <p className="muted">
          Now: required {formatAsset(status.required, unit)}, repaid {formatAsset(status.repaid, unit)}
          {status.nextCheckpoint !== null && <>, next checkpoint {formatTime(status.nextCheckpoint)}</>}
          {status.inDefault && <strong className="bad"> (behind schedule)</strong>}
        </p>
      )}
      <p className="muted">There is no grace period: an installment is due the moment its checkpoint passes.</p>
    </div>
  );
}

export function LineTerms({ view }: { view: LineView }) {
  const d = view.datum;
  const unit = assetUnitOf(d);
  const deposit = depositOf(d);
  const rows: [string, React.ReactNode][] = [
    ["Supplier", <AddressLink address={d.supplierAddress} />],
    ["Merchant", <AddressLink address={d.merchantAddress} />],
    ["Tranche amount", formatAsset(d.trancheAmount, unit)],
    ["Tranches", `${d.released.toString()} released of ${d.trancheCount.toString()}`],
    ["Term per tranche", formatDuration(d.termMs)],
    ["Installments", d.installments.toString()],
    [
      "Collateral",
      `${formatBps(d.collateralBps)} = ${formatAsset(requiredCollateral(d.trancheAmount, d.collateralBps), unit)}` +
        (d.collateral > 0n ? ` (locked: ${formatAsset(d.collateral, unit)})` : " (not locked yet)"),
    ],
    ["Protocol fee (frozen)", `${formatBps(d.feeBps)} of each repayment`],
    ["Treasury (frozen)", <AddressLink address={d.treasury} />],
    ["Repaid on current tranche", formatAsset(d.repaid, unit)],
  ];
  if (deposit !== undefined) rows.push(["Deposit", formatAsset(deposit, "lovelace")]);
  return (
    <dl className="terms">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Short labels for the phase bar: each step names the action that reaches it. */
const PHASE_STEPS = ["Opened", "Accept", "Release", "Repay", "Close"] as const;

const STATE_PILL: Record<ReturnType<typeof lineState>, string> = {
  "awaiting-acceptance": "pending",
  ready: "pending",
  active: "info",
  settled: "ok",
};

export function LineCard({
  view,
  children,
  openByDefault = false,
}: {
  view: LineView;
  children?: React.ReactNode;
  openByDefault?: boolean;
}) {
  const [open, setOpen] = useState(openByDefault);
  const d = view.datum;
  const state = lineState(d);
  const phase = linePhase(d);
  const unit = assetUnitOf(d);
  const released = d.released > 0n;
  const pct = released && d.trancheAmount > 0n ? Number((d.repaid * 1000n) / d.trancheAmount) / 10 : 0;
  return (
    <article className="card">
      <header>
        <div>
          <div className="amount">
            {formatAsset(d.trancheAmount, unit)}
            {d.trancheCount > 1n && <span className="muted"> per tranche, {d.trancheCount.toString()} tranches</span>}
          </div>
          <div className="line-id">
            <strong title={d.lineId}>Line {shorten(d.lineId, 8, 6)}</strong>
            <span className={`pill ${STATE_PILL[state]}`}>{STATE_LABEL[state]}</span>
          </div>
        </div>
        <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide terms and schedule" : "Show terms and schedule"}
        </button>
      </header>
      <ol className="phases" aria-label={`Phase: ${PHASES[phase]}`}>
        {PHASE_STEPS.map((p, i) => (
          <li
            key={p}
            className={i <= phase ? "done" : i === phase + 1 ? "current" : ""}
            aria-current={i === phase + 1 ? "step" : undefined}
          >
            {p === "Release" && d.trancheCount > 1n ? `Release ${d.released}/${d.trancheCount}` : p}
          </li>
        ))}
      </ol>
      <dl className="summary">
        <div>
          <dt>Collateral</dt>
          <dd>
            {formatBps(d.collateralBps)}
            {d.collateral > 0n ? ` (${formatAsset(d.collateral, unit)} locked)` : " (not locked yet)"}
          </dd>
        </div>
        <div>
          <dt>Owed now</dt>
          <dd>{formatAsset(owedNow(d), unit)}</dd>
        </div>
        <div>
          <dt>Repaid on this tranche</dt>
          <dd>{formatAsset(d.repaid, unit)}</dd>
        </div>
      </dl>
      <div className="progress">
        <div
          className="bar"
          role="progressbar"
          aria-label="Repaid on the current tranche"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <div className="fill" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
        <div className="row">
          <span>
            {released
              ? `Repaid ${formatAsset(d.repaid, unit)} of ${formatAsset(d.trancheAmount, unit)}`
              : "Repayments start once a tranche is released."}
          </span>
          {released && <span className="num">{pct}%</span>}
        </div>
      </div>
      {open && (
        <>
          <LineTerms view={view} />
          <ScheduleTable view={view} />
        </>
      )}
      <div className="actions">{children}</div>
    </article>
  );
}
