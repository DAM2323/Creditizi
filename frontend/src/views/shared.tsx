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
  if (providerIssue) return <div className="banner warn">Settings unavailable: the chain provider is not reachable.</div>;
  if (paramsError) return <div className="banner warn">Settings unavailable: {paramsError}</div>;
  if (!params) return <div className="banner">Reading Settings...</div>;
  return (
    <div className={`banner ${params.paused ? "warn" : ""}`}>
      <strong>Protocol Settings (read only)</strong>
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
  return (
    <article className="card">
      <header>
        <div>
          <strong title={d.lineId}>Line {shorten(d.lineId, 8, 6)}</strong>
          <span className={`pill ${state === "active" ? "warn" : "ok"}`}>{STATE_LABEL[state]}</span>
        </div>
        <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide terms and schedule" : "Show terms and schedule"}
        </button>
      </header>
      <ol className="phases" aria-label={`Phase: ${PHASES[phase]}`}>
        {PHASES.map((p, i) => (
          <li key={p} className={i < phase ? "done" : i === phase ? "current" : ""} aria-current={i === phase ? "step" : undefined}>
            {p === "Released" && d.trancheCount > 1n ? `Released ${d.released}/${d.trancheCount}` : p}
          </li>
        ))}
      </ol>
      <dl className="summary">
        <div>
          <dt>Tranche</dt>
          <dd>{formatAsset(d.trancheAmount, unit)}</dd>
        </div>
        <div>
          <dt>Collateral</dt>
          <dd>
            {formatBps(d.collateralBps)}
            {d.collateral > 0n ? ` (${formatAsset(d.collateral, unit)} locked)` : ""}
          </dd>
        </div>
        <div>
          <dt>Owed now</dt>
          <dd>{formatAsset(owedNow(d), unit)}</dd>
        </div>
      </dl>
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
