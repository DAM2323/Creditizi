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
import { Icon, type IconName } from "../brand";
import { useT } from "../i18n";
import { useApp } from "../state";

/**
 * Whether the transaction in progress is the one a button starts: the app
 * labels it with the action name, then adds the confirmation wait after a colon.
 */
export function busyWith(busy: string | null, label: string): boolean {
  return busy !== null && (busy === label || busy.startsWith(`${label}:`));
}

/**
 * Remembers which button of a card started the transaction in progress, so
 * only that one shows the loading state. Display only: it never decides
 * whether an action may run.
 */
export function usePressed() {
  const { busy } = useApp();
  const [pressed, setPressed] = useState<string | null>(null);
  const press = (label: string) => setPressed(label);
  const loading = (label: string, base = "") => {
    const on = pressed === label && busyWith(busy, label);
    return { className: [base, on ? "loading" : ""].filter(Boolean).join(" ") || undefined, "aria-busy": on || undefined };
  };
  return { press, loading };
}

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
  const { t } = useT();
  if (config?.settings == null) return null;
  // The provider banner explains it; "not found" would be misleading here.
  if (providerIssue) {
    return <div className="banner warn">{t("settings.noProvider")}</div>;
  }
  if (paramsError) {
    return (
      <div className="banner warn">
        <strong>{t("settings.error")}</strong> {t("settings.errorHint")}
        <details>
          <summary>{t("detail.title")}</summary>
          {paramsError}
        </details>
      </div>
    );
  }
  if (!params) return <div className="banner">{t("settings.reading")}</div>;
  return (
    <div className={`banner ${params.paused ? "warn" : ""}`}>
      <strong>{t("settings.title")}</strong>
      <span>{t("settings.fee", { fee: formatBps(params.feeBps) })}</span>
      <span>
        {t("settings.treasury")} <AddressLink address={params.treasury} />
      </span>
      <span className={params.paused ? "pill bad" : "pill ok"}>
        {params.paused ? t("settings.paused") : t("settings.active")}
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
  const { t } = useT();
  return (
    <div className="schedule">
      <h4>
        {t("sched.title", {
          n: d.installments.toString(),
          s: d.installments === 1n ? "" : "s",
          term: formatDuration(d.termMs),
        })}
      </h4>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>{released ? t("sched.current") : t("sched.after")}</th>
            <th>{t("sched.due")}</th>
            <th>{t("sched.total")}</th>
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
          {t("sched.now", { required: formatAsset(status.required, unit), repaid: formatAsset(status.repaid, unit) })}
          {status.nextCheckpoint !== null && t("sched.next", { at: formatTime(status.nextCheckpoint) })}
          {status.inDefault && <strong className="bad">{t("sched.behind")}</strong>}
        </p>
      )}
      <p className="muted">{t("sched.noGrace")}</p>
    </div>
  );
}

export function LineTerms({ view }: { view: LineView }) {
  const d = view.datum;
  const unit = assetUnitOf(d);
  const deposit = depositOf(d);
  const { t } = useT();
  const rows: [string, React.ReactNode][] = [
    [t("terms.supplier"), <AddressLink address={d.supplierAddress} />],
    [t("terms.merchant"), <AddressLink address={d.merchantAddress} />],
    [t("terms.amount"), formatAsset(d.trancheAmount, unit)],
    [t("terms.tranches"), t("terms.tranchesValue", { released: d.released.toString(), count: d.trancheCount.toString() })],
    [t("terms.term"), formatDuration(d.termMs)],
    [t("terms.installments"), d.installments.toString()],
    [
      t("terms.collateral"),
      `${formatBps(d.collateralBps)} = ${formatAsset(requiredCollateral(d.trancheAmount, d.collateralBps), unit)} ` +
        (d.collateral > 0n
          ? t("terms.collateralLocked", { amount: formatAsset(d.collateral, unit) })
          : t("terms.collateralNot")),
    ],
    [t("terms.fee"), t("terms.feeValue", { fee: formatBps(d.feeBps) })],
    [t("terms.treasury"), <AddressLink address={d.treasury} />],
    [t("terms.repaid"), formatAsset(d.repaid, unit)],
  ];
  if (deposit !== undefined) rows.push([t("terms.deposit"), formatAsset(deposit, "lovelace")]);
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

const STATE_ICON: Record<ReturnType<typeof lineState>, IconName> = {
  "awaiting-acceptance": "clock",
  ready: "lock",
  active: "repeat",
  settled: "check",
};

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
  const { t, tm } = useT();
  const pct = released && d.trancheAmount > 0n ? Number((d.repaid * 1000n) / d.trancheAmount) / 10 : 0;
  return (
    <article className="card">
      <header>
        <div>
          <div className="amount">
            {formatAsset(d.trancheAmount, unit)}
            {d.trancheCount > 1n && <span className="muted"> {t("card.perTranche", { n: d.trancheCount.toString() })}</span>}
          </div>
          <div className="line-id">
            <strong title={d.lineId}>{t("card.line", { id: shorten(d.lineId, 8, 6) })}</strong>
            <span className={`pill ${STATE_PILL[state]}`}>
              <Icon name={STATE_ICON[state]} size={14} />
              {tm(STATE_LABEL[state])}
            </span>
          </div>
        </div>
        <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? t("card.hide") : t("card.show")}
        </button>
      </header>
      <ol className="phases" aria-label={t("card.phase", { phase: t(`phase.${PHASES[phase]}`) })}>
        {PHASE_STEPS.map((p, i) => (
          <li
            key={p}
            className={i <= phase ? "done" : i === phase + 1 ? "current" : ""}
            aria-current={i === phase + 1 ? "step" : undefined}
          >
            {p === "Opened"
              ? t("phase.Opened")
              : p === "Release" && d.trancheCount > 1n
                ? `Release ${d.released}/${d.trancheCount}`
                : p}
          </li>
        ))}
      </ol>
      <dl className="summary">
        <div>
          <dt>{t("card.collateral")}</dt>
          <dd>
            {formatBps(d.collateralBps)}{" "}
            {d.collateral > 0n ? t("card.locked", { amount: formatAsset(d.collateral, unit) }) : t("card.notLocked")}
          </dd>
        </div>
        <div>
          <dt>{t("card.owed")}</dt>
          <dd>{formatAsset(owedNow(d), unit)}</dd>
        </div>
        <div>
          <dt>{t("card.repaid")}</dt>
          <dd>{formatAsset(d.repaid, unit)}</dd>
        </div>
      </dl>
      <div className="progress">
        <div
          className="bar"
          role="progressbar"
          aria-label={t("card.progress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <div className="fill" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
        <div className="row">
          <span>
            {released
              ? t("card.progressText", {
                  repaid: formatAsset(d.repaid, unit),
                  total: formatAsset(d.trancheAmount, unit),
                })
              : t("card.progressNone")}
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
