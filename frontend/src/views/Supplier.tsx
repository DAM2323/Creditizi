import { useEffect, useMemo, useState } from "react";
import {
  assetUnitOf,
  type LineView,
  type MerchantTier,
  paymentKeyHash,
  requiredCollateral,
  tierMinBps,
} from "creditizi-off-chain";

import {
  buildSchedule,
  canCancel,
  durationToMs,
  formatAsset,
  formatBps,
  formatDuration,
  formatTime,
  parseAmount,
  releaseBlockReason,
  scheduleStatus,
  shorten,
} from "../lib/format";
import { useT } from "../i18n";
import { useApp } from "../state";
import { AddressLink, busyWith, LineCard, SettingsBanner, usePressed } from "./shared";

type Unit = "minutes" | "hours" | "days";

function OpenForm() {
  const { params, run, busy, config, contract } = useApp();
  const { t, tm } = useT();
  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("100");
  const [count, setCount] = useState("3");
  const [term, setTerm] = useState("30");
  const [unit, setUnit] = useState<Unit>("days");
  const [installments, setInstallments] = useState("3");
  const [collateral, setCollateral] = useState("50");
  const [tier, setTier] = useState<MerchantTier | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);
  const paused = params?.paused ?? false;

  const trancheAmountForTier = useMemo(() => {
    try {
      return parseAmount(amount);
    } catch {
      return null;
    }
  }, [amount]);

  // Look up the merchant's receipts (history tier) when the address is a valid key address.
  useEffect(() => {
    setTier(null);
    setTierError(null);
    const address = merchant.trim();
    if (!contract || address === "" || trancheAmountForTier === null) return;
    try {
      paymentKeyHash(address);
    } catch {
      return;
    }
    let cancelled = false;
    void contract
      .merchantTier({ merchant: address, minVolume: trancheAmountForTier })
      .then((found) => {
        if (!cancelled) setTier(found);
      })
      .catch((e) => {
        if (!cancelled) setTierError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [contract, merchant, trancheAmountForTier]);

  const minBps = tier?.minBps ?? tierMinBps(0);

  // The collateral field keeps its 50% default: the tier minimum is shown as a
  // hint and never lowers the supplier's protection without an explicit edit.

  const parsed = useMemo(() => {
    try {
      const trancheAmount = parseAmount(amount);
      const termMs = durationToMs(Number(term), unit);
      const inst = Number(installments);
      const trancheCount = Number(count);
      const collateralBps = Math.round(Number(collateral) * 100);
      if (!Number.isInteger(inst) || inst < 1 || inst > 12) throw new Error("Installments: 1 to 12");
      if (!Number.isInteger(trancheCount) || trancheCount < 1 || trancheCount > 24) {
        throw new Error("Tranche count: 1 to 24");
      }
      if (!(termMs > 0)) throw new Error("Term must be positive");
      if (termMs % inst !== 0) throw new Error("Term in ms must divide evenly by installments");
      if (collateralBps > 10000) throw new Error("Collateral: at most 100%");
      if (collateralBps < minBps) {
        throw new Error(`Collateral: at least ${minBps / 100}% for this merchant's history`);
      }
      return { ok: true as const, trancheAmount, termMs, inst, trancheCount, collateralBps };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [amount, count, term, unit, installments, collateral, minBps]);

  const preview = useMemo(() => {
    if (!parsed.ok) return null;
    return buildSchedule(
      {
        trancheAmount: parsed.trancheAmount,
        termMs: BigInt(parsed.termMs),
        installments: BigInt(parsed.inst),
      },
      null,
    );
  }, [parsed]);

  const disabled = busy !== null || paused || !parsed.ok || merchant.trim() === "" || !params;

  const address = merchant.trim();
  let addressNote: { ok: boolean; text: string } | null = null;
  if (address !== "") {
    try {
      paymentKeyHash(address);
      addressNote = address.startsWith("addr_test")
        ? { ok: true, text: t("s.addr.ok") }
        : { ok: false, text: t("s.addr.mainnet") };
    } catch {
      addressNote = { ok: false, text: t("s.addr.bad") };
    }
  }
  const why: string[] = [];
  if (busy !== null) why.push(t("s.why.busy"));
  if (paused) why.push(t("s.why.paused"));
  if (address === "") why.push(t("s.why.address"));
  if (!parsed.ok) why.push(t("s.why.form", { error: tm(parsed.error) }));
  if (!params) why.push(t("s.why.params"));
  const collateralAmount = parsed.ok ? requiredCollateral(parsed.trancheAmount, BigInt(parsed.collateralBps)) : null;
  return (
    <div className="supplier-grid">
      <section className="panel">
        <h3>{t("s.form.title")}</h3>
        <p className="muted">{t("s.form.lead")}</p>
        <div className="grid">
          <label className="wide">
            {t("s.f.merchant")}
            <input
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              placeholder="addr_test1..."
              aria-invalid={addressNote !== null && !addressNote.ok}
            />
            {addressNote && <span className={`field-note ${addressNote.ok ? "ok" : "bad"}`}>{addressNote.text}</span>}
          </label>
          <label>
            {t("s.f.asset")}
            <input value="tADA" disabled />
          </label>
          <label>
            {t("s.f.amount")}
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          </label>
          <label>
            {t("s.f.count")}
            <input value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" />
          </label>
          <label>
            {t("s.f.term")}
            <span className="inline">
              <input value={term} onChange={(e) => setTerm(e.target.value)} inputMode="decimal" />
              <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
                <option value="minutes">{t("unit.minutes")}</option>
                <option value="hours">{t("unit.hours")}</option>
                <option value="days">{t("unit.days")}</option>
              </select>
            </span>
          </label>
          <label>
            {t("s.f.installments")}
            <input value={installments} onChange={(e) => setInstallments(e.target.value)} inputMode="numeric" />
          </label>
          <label>
            {t("s.f.collateral", { min: minBps / 100 })}
            <input
              value={collateral}
              onChange={(e) => setCollateral(e.target.value)}
              inputMode="decimal"
            />
          </label>
        </div>
        {tier && (
          <div className={`notice ${tier.receipts.length > 0 ? "ok" : "pending"}`}>
            <p>
              {t("s.history", {
                n: tier.receipts.length,
                s: tier.receipts.length === 1 ? "" : "s",
                min: tier.minBps / 100,
              })}
            </p>
            {tier.receipts.length > 0 && (
              <ul>
                {tier.receipts.map((r) => (
                  <li key={r.lineId}>
                    <span title={`${r.supplier} / ${r.lineId}`}>
                      {t("s.historyItem", {
                        supplier: shorten(r.supplier),
                        line: shorten(r.lineId),
                        volume: formatAsset(r.datum.volume),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {tierError && (
          <div className="notice bad">
            <p>{t("s.tierError")}</p>
            <details>
              <summary>{t("detail.title")}</summary>
              {tierError}
            </details>
          </div>
        )}
        {params && (
          <p className="muted">
            {t("s.frozen", { fee: formatBps(params.feeBps) })}{" "}
            <AddressLink address={params.treasury} />.
          </p>
        )}
      </section>
      <aside className="aside">
        <section className="dark" aria-label={t("s.summary")}>
          <h3>{t("s.summary")}</h3>
          {parsed.ok ? (
            <>
              <p className="big">{formatAsset(parsed.trancheAmount * BigInt(parsed.trancheCount))}</p>
              <dl>
                <div>
                  <dt>{t("s.sum.tranches")}</dt>
                  <dd>
                    {parsed.trancheCount} x {formatAsset(parsed.trancheAmount)}
                  </dd>
                </div>
                <div>
                  <dt>{t("s.sum.term")}</dt>
                  <dd>{formatDuration(parsed.termMs)}</dd>
                </div>
                <div>
                  <dt>{t("s.sum.installments")}</dt>
                  <dd>{parsed.inst}</dd>
                </div>
                <div>
                  <dt>{t("s.sum.collateral")}</dt>
                  <dd>
                    {formatAsset(collateralAmount!)} ({parsed.collateralBps / 100}%)
                  </dd>
                </div>
                <div>
                  <dt>{t("s.sum.risk")}</dt>
                  <dd>{formatAsset(parsed.trancheAmount - collateralAmount!)}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="bad">{tm(parsed.error)}</p>
          )}
          <button
            className={busyWith(busy, "Open line") ? "loading" : undefined}
            aria-busy={busyWith(busy, "Open line") || undefined}
            disabled={disabled}
            onClick={() =>
              parsed.ok &&
              void run("Open line", async (c) => {
                const r = await c.open({
                  merchantAddress: merchant.trim(),
                  trancheAmount: parsed.trancheAmount,
                  trancheCount: parsed.trancheCount,
                  termMs: parsed.termMs,
                  installments: parsed.inst,
                  collateralBps: parsed.collateralBps,
                });
                return r.built;
              })
            }
          >
            {busy === "Open line" ? t("s.working") : t("s.open")}
          </button>
          {disabled && why.length > 0 && (
            <ul className="reasons" aria-label={t("s.why.aria")}>
              {why.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <p className="muted">{t("s.network", { network: config?.network ?? "" })}</p>
        </section>
        {preview && (
          <section className="panel" aria-label={t("s.schedule.aria")}>
            <h3>{t("s.schedule")}</h3>
            <p className="muted">{t("s.noGrace")}</p>
            <ol className="timeline">
              {preview.map((r) => (
                <li key={r.index}>
                  <span>
                    <strong>T + {formatDuration(r.offsetMs)}</strong> {t("s.after")}
                  </span>
                  <span className="num due">{formatAsset(r.due)}</span>
                  <span className="num total">{t("s.totalBy", { amount: formatAsset(r.required) })}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </aside>
    </div>
  );
}

function SupplierLine({ view }: { view: LineView }) {
  const { params, run, busy } = useApp();
  const { t, tm } = useT();
  const { press, loading } = usePressed();
  const d = view.datum;
  const paused = params?.paused ?? false;
  const block = releaseBlockReason(d, paused);
  const status = scheduleStatus(d, BigInt(Date.now()));
  return (
    <LineCard view={view}>
      <p className="next">
        {canCancel(d) ? (
          <>
            <strong>{t("s.next.waitMerchant")}</strong> {t("s.next.waitMerchantText")}
          </>
        ) : status.inDefault ? (
          <>
            <strong>{t("next.yourMove")}</strong> {t("s.next.claim")}
          </>
        ) : block === null ? (
          <>
            <strong>{t("next.yourMove")}</strong>{" "}
            {t("s.next.release", { amount: formatAsset(d.trancheAmount, assetUnitOf(d)) })}
          </>
        ) : d.released > 0n && d.repaid < d.trancheAmount ? (
          <>
            <strong>{t("s.next.repaying")}</strong>
            {status.nextCheckpoint !== null && t("s.next.checkpoint", { at: formatTime(status.nextCheckpoint) })}
          </>
        ) : (
          <>
            <strong>{t("s.next.done")}</strong> {t("s.next.doneText")}
          </>
        )}
      </p>
      <button
        {...loading("Release tranche", block === null ? "" : "secondary")}
        disabled={busy !== null || block !== null}
        title={block !== null ? tm(block) : t("s.releaseTitle")}
        onClick={() => {
          press("Release tranche");
          void run("Release tranche", async (c) => (await c.release(view)).built);
        }}
      >
        {t("s.release")}
      </button>
      <button
        {...loading("Claim on default", status.inDefault ? "danger" : "secondary")}
        disabled={busy !== null || !status.inDefault}
        title={status.inDefault ? t("s.claimTitle") : t("s.claimNo")}
        onClick={() => {
          press("Claim on default");
          void run("Claim on default", (c) => c.claim(view));
        }}
      >
        {t("s.claim")}
      </button>
      <button
        {...loading("Cancel line", "secondary")}
        disabled={busy !== null || !canCancel(d)}
        title={canCancel(d) ? t("s.cancelTitle") : t("s.cancelNo")}
        onClick={() => {
          press("Cancel line");
          void run("Cancel line", (c) => c.cancel(view));
        }}
      >
        {t("s.cancel")}
      </button>
      {(block !== null || !status.inDefault || !canCancel(d) || busy !== null) && (
        <ul className="reasons" aria-label={t("s.reasons.aria")}>
          {busy !== null && <li>{t("s.r.busy")}</li>}
          {block !== null && <li>{t("s.r.release", { reason: tm(block) })}</li>}
          {!status.inDefault && <li>{t("s.r.claim")}</li>}
          {!canCancel(d) && <li>{t("s.r.cancel")}</li>}
        </ul>
      )}
    </LineCard>
  );
}

export function SupplierView() {
  const { wallet, lines, loading, refresh } = useApp();
  const { t } = useT();
  if (!wallet) {
    return (
      <section className="panel empty">
        <h3>{t("s.connect.title")}</h3>
        <p className="muted">{t("s.connect.text")}</p>
      </section>
    );
  }
  const mine = lines.filter((l) => l.datum.supplier === wallet.keyHash);
  const asMerchant = lines.filter((l) => l.datum.merchant === wallet.keyHash).length;
  return (
    <>
      <p className="whoami">
        {t("who.connectedAs")} <strong>{wallet.name}</strong>{" "}
        <AddressLink address={wallet.address} head={12} tail={6} />, {t("who.acting")}{" "}
        <strong>{t("who.role.supplier")}</strong>.
      </p>
      {asMerchant > 0 && (
        <div className="banner" role="note">
          {t("s.otherRole", {
            n: asMerchant,
            s: asMerchant === 1 ? "" : "s",
            it: t(asMerchant === 1 ? "it.one" : "it.many"),
          })}
        </div>
      )}
      <SettingsBanner />
      <OpenForm />
      <section>
        <div className="row section-head">
          <h3>{t("s.lines", { n: mine.length })}</h3>
          <button className="secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? t("loading") : t("refresh")}
          </button>
        </div>
        {loading && mine.length === 0 && <p className="muted">{t("s.reading")}</p>}
        {mine.length === 0 && !loading && (
          <div className="empty">
            <p>{t("s.empty.title")}</p>
            <p className="muted">{t("s.empty.text")}</p>
          </div>
        )}
        {mine.map((l) => (
          <SupplierLine key={l.datum.lineId} view={l} />
        ))}
      </section>
    </>
  );
}
