import { useEffect, useState } from "react";
import { assetUnitOf, type LineView, type ReceiptView, requiredCollateral, tierMinBps } from "creditizi-off-chain";

import {
  canAccept,
  canClose,
  canCloseWithReceipt,
  closeEndsEarly,
  shorten,
  formatAsset,
  formatBps,
  parseAmount,
  receiptBlocker,
  leavesDust,
  repaymentBounds,
  repaymentError,
  repaymentSplit,
  suggestedRepayment,
  formatQuantity,
} from "../lib/format";
import { useT } from "../i18n";
import { useApp } from "../state";
import { AddressLink, LineCard, SettingsBanner, usePressed } from "./shared";

function MerchantLine({ view }: { view: LineView }) {
  const { run, busy } = useApp();
  const { t, tm } = useT();
  const { press, loading } = usePressed();
  const d = view.datum;
  const unit = assetUnitOf(d);
  const bounds = repaymentBounds(d);
  const [reviewed, setReviewed] = useState(false);
  const [amountText, setAmountText] = useState("");
  const [withReceipt, setWithReceipt] = useState(true);

  let amount: bigint | null = null;
  let amountProblem: string | null = null;
  const suggested = suggestedRepayment(d);
  const text = amountText.trim() === "" ? formatQuantity(suggested) : amountText;
  try {
    amount = parseAmount(text);
    amountProblem = repaymentError(d, amount);
  } catch (e) {
    amountProblem = e instanceof Error ? e.message : String(e);
  }
  const split = amount !== null && amountProblem === null ? repaymentSplit(d, amount) : null;
  const collateral = requiredCollateral(d.trancheAmount, d.collateralBps);

  return (
    <LineCard view={view} openByDefault={canAccept(d)}>
      <p className="next">
        {canAccept(d) ? (
          <>
            <strong>{t("next.yourMove")}</strong> {t("m.next.accept", { amount: formatAsset(collateral, unit) })}
          </>
        ) : d.released > 0n && bounds.max > 0n ? (
          <>
            <strong>{t("next.yourMove")}</strong> {t("m.next.repay", { amount: formatAsset(bounds.min, unit) })}
          </>
        ) : canClose(d) && d.released > 0n ? (
          <>
            <strong>{t("next.yourMove")}</strong>{" "}
            {t("m.next.close", { receipt: canCloseWithReceipt(d) ? t("m.next.closeReceipt") : "" })}
          </>
        ) : (
          <>
            <strong>{t("next.waitSupplier")}</strong> {t("m.next.wait")}
          </>
        )}
      </p>
      {canAccept(d) ? (
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            {t("m.reviewed")}
          </label>
          <button
            {...loading("Accept line")}
            disabled={busy !== null || !reviewed}
            onClick={() => {
              press("Accept line");
              void run("Accept line", (c) => c.accept(view));
            }}
          >
            {t("m.accept", { amount: formatAsset(collateral, unit) })}
          </button>
          {!reviewed && <span className="muted">{t("m.tickFirst")}</span>}
        </div>
      ) : (
        <>
          {d.released > 0n && bounds.max > 0n && (
            <div className="stack">
              <label>
                {t("m.repayLabel", { min: formatAsset(bounds.min, unit), max: formatAsset(bounds.max, unit) })}
                <input
                  value={amountText}
                  placeholder={formatQuantity(suggested)}
                  onChange={(e) => setAmountText(e.target.value)}
                  inputMode="decimal"
                />
              </label>
              {split && (
                <p className="muted">
                  {t("m.split", {
                    fee: formatBps(d.feeBps),
                    toTreasury: formatAsset(split.fee, unit),
                    toSupplier: formatAsset(split.supplier, unit),
                  })}
                </p>
              )}
              {amountProblem && <p className="bad">{tm(amountProblem)}</p>}
              {amount !== null && leavesDust(d, amount) && (
                <button className="secondary" onClick={() => setAmountText(formatQuantity(bounds.max))}>
                  {t("m.payFull", { amount: formatAsset(bounds.max, unit) })}
                </button>
              )}
              <button
                {...loading("Repay")}
                disabled={busy !== null || amount === null || amountProblem !== null}
                onClick={() => {
                  press("Repay");
                  if (amount !== null) void run("Repay", (c) => c.repay(view, amount!));
                }}
              >
                {t("m.repay")}
              </button>
            </div>
          )}
          {canCloseWithReceipt(d) && (
            <label className="check">
              <input type="checkbox" checked={withReceipt} onChange={(e) => setWithReceipt(e.target.checked)} />
              {t("m.mintReceipt")}
            </label>
          )}
          {canClose(d) && !canCloseWithReceipt(d) && d.collateral > 0n && (
            <p className="muted">{tm(receiptBlocker(d) ?? "")}</p>
          )}
          <button
            {...loading(
              canCloseWithReceipt(d) && withReceipt ? "Close with receipt" : "Close line",
              canClose(d) && d.released > 0n ? "" : "secondary",
            )}
            disabled={busy !== null || !canClose(d)}
            title={canClose(d) ? t("m.closeTitle") : t("m.closeBlockedTitle")}
            onClick={() => {
              press(canCloseWithReceipt(d) && withReceipt ? "Close with receipt" : "Close line");
              void (canCloseWithReceipt(d) && withReceipt
                ? run("Close with receipt", (c) => c.closeWithReceipt(view))
                : closeEndsEarly(d) &&
                    !window.confirm(
                      t("m.closeConfirm", {
                        left: (d.trancheCount - d.released).toString(),
                        count: d.trancheCount.toString(),
                      }),
                    )
                  ? Promise.resolve(false)
                  : run("Close line", (c) => c.close(view)));
            }}
          >
            {canCloseWithReceipt(d) && withReceipt ? t("m.closeReceipt") : t("m.close")}
          </button>
          {!canClose(d) && <span className="muted">{t("m.closeNeeds")}</span>}
          {busy !== null && <span className="muted">{t("m.paused")}</span>}
        </>
      )}
    </LineCard>
  );
}

function MyReceipts({ keyHash }: { keyHash: string }) {
  const { contract, lines } = useApp();
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();
  // Re-read when the line list changes (a close with receipt adds one).
  useEffect(() => {
    if (!contract) return;
    let cancelled = false;
    contract
      .listReceipts({ merchant: keyHash })
      .then((r) => !cancelled && setReceipts(r))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [contract, keyHash, lines]);
  const floor = tierMinBps(receipts.length);
  const tiers = [
    { bps: tierMinBps(0), label: t("r.tier0") },
    { bps: tierMinBps(1), label: t("r.tier1") },
    { bps: tierMinBps(3), label: t("r.tier3") },
  ];
  return (
    <section className="panel">
      <div className="history">
        <div>
          <p className="eyebrow">{t("r.eyebrow")}</p>
          <h3>{t("r.title", { n: receipts.length })}</h3>
          <p className="muted">{t("r.text", { floor: floor / 100 })}</p>
        </div>
        <ol className="tiers" aria-label={t("r.tiers")}>
          {tiers.map((tier) => (
            <li key={tier.label} className={tier.bps === floor ? "current" : ""} aria-current={tier.bps === floor ? "true" : undefined}>
              <strong>{tier.bps / 100}%</strong>
              <span>
                {tier.label}
                {tier.bps === floor ? t("r.you") : ""}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {error && (
        <div className="notice bad">
          <p>{t("r.error")}</p>
          <details>
            <summary>{t("detail.title")}</summary>
            {error}
          </details>
        </div>
      )}
      {receipts.length === 0 && !error && (
        <p className="muted">{t("r.none")}</p>
      )}
      <ul className="receipts">
        {receipts.map((r) => (
          <li key={r.lineId} className="receipt">
            <div className="amount">{formatAsset(r.datum.volume)}</div>
            <span className="muted">{t("r.volume")}</span>
            <dl>
              <div>
                <dt>{t("r.issuedBy")}</dt>
                <dd title={r.supplier}>
                  <code>{shorten(r.supplier)}</code>
                </dd>
              </div>
              <div>
                <dt>{t("r.line")}</dt>
                <dd title={r.lineId}>
                  <code>{shorten(r.lineId)}</code>
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MerchantView() {
  const { wallet, lines, loading, refresh } = useApp();
  const { t } = useT();
  if (!wallet) {
    return (
      <section className="panel empty">
        <h3>{t("m.connect.title")}</h3>
        <p className="muted">{t("m.connect.text")}</p>
      </section>
    );
  }
  const mine = lines.filter((l) => l.datum.merchant === wallet.keyHash);
  const asSupplier = lines.filter((l) => l.datum.supplier === wallet.keyHash).length;
  return (
    <>
      <p className="whoami">
        {t("who.connectedAs")} <strong>{wallet.name}</strong>{" "}
        <AddressLink address={wallet.address} head={12} tail={6} />, {t("who.acting")}{" "}
        <strong>{t("who.role.merchant")}</strong>.
      </p>
      {asSupplier > 0 && (
        <div className="banner" role="note">
          {t("m.otherRole", {
            n: asSupplier,
            s: asSupplier === 1 ? "" : "s",
            it: t(asSupplier === 1 ? "it.one" : "it.many"),
          })}
        </div>
      )}
      <SettingsBanner />
      <section>
        <div className="row section-head">
          <h3>{t("m.lines", { n: mine.length })}</h3>
          <button className="secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? t("loading") : t("refresh")}
          </button>
        </div>
        {loading && mine.length === 0 && <p className="muted">{t("m.reading")}</p>}
        {mine.length === 0 && !loading && (
          <div className="empty">
            <p>{t("m.empty.title")}</p>
            <p className="muted">{t("m.empty.text")}</p>
          </div>
        )}
        {mine.map((l) => (
          <MerchantLine key={l.datum.lineId} view={l} />
        ))}
      </section>
      <MyReceipts keyHash={wallet.keyHash} />
    </>
  );
}
