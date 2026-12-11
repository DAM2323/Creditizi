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
import { useApp } from "../state";
import { AddressLink, LineCard, SettingsBanner } from "./shared";

function MerchantLine({ view }: { view: LineView }) {
  const { run, busy } = useApp();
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
            <strong>Your move:</strong> review the terms and the schedule, then accept by locking{" "}
            {formatAsset(collateral, unit)} as collateral. You get it back when you close the line.
          </>
        ) : d.released > 0n && bounds.max > 0n ? (
          <>
            <strong>Your move:</strong> repay at least {formatAsset(bounds.min, unit)} now. Small payments also carry
            about 1 tADA extra, the minimum ADA the ledger requires on the fee output.
          </>
        ) : canClose(d) && d.released > 0n ? (
          <>
            <strong>Your move:</strong> everything released is repaid. Close the line to take back your collateral
            {canCloseWithReceipt(d) ? " and mint your receipt" : ""}.
          </>
        ) : (
          <>
            <strong>Waiting for the supplier</strong> to release the first tranche. You can still close the line and
            take your collateral back.
          </>
        )}
      </p>
      {canAccept(d) ? (
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            I have reviewed the terms and the full schedule above
          </label>
          <button
            disabled={busy !== null || !reviewed}
            onClick={() => void run("Accept line", (c) => c.accept(view))}
          >
            Accept and lock {formatAsset(collateral, unit)} collateral
          </button>
          {!reviewed && <span className="muted">Tick the box above to enable Accept.</span>}
        </div>
      ) : (
        <>
          {d.released > 0n && bounds.max > 0n && (
            <div className="stack">
              <label>
                Repay ({formatAsset(bounds.min, unit)} minimum, {formatAsset(bounds.max, unit)} owed)
                <input
                  value={amountText}
                  placeholder={formatQuantity(suggested)}
                  onChange={(e) => setAmountText(e.target.value)}
                  inputMode="decimal"
                />
              </label>
              {split && (
                <p className="muted">
                  Fee {formatBps(d.feeBps)}: {formatAsset(split.fee, unit)} to the treasury,{" "}
                  {formatAsset(split.supplier, unit)} to the supplier.
                </p>
              )}
              {amountProblem && <p className="bad">{amountProblem}</p>}
              {amount !== null && leavesDust(d, amount) && (
                <button className="secondary" onClick={() => setAmountText(formatQuantity(bounds.max))}>
                  Pay the full balance ({formatAsset(bounds.max, unit)})
                </button>
              )}
              <button
                disabled={busy !== null || amount === null || amountProblem !== null}
                onClick={() => amount !== null && void run("Repay", (c) => c.repay(view, amount!))}
              >
                Repay
              </button>
            </div>
          )}
          {canCloseWithReceipt(d) && (
            <label className="check">
              <input type="checkbox" checked={withReceipt} onChange={(e) => setWithReceipt(e.target.checked)} />
              Mint a receipt of completion when closing (it lowers the collateral of your future lines; untick if
              you do not want one)
            </label>
          )}
          {canClose(d) && !canCloseWithReceipt(d) && d.collateral > 0n && (
            <p className="muted">{receiptBlocker(d)}</p>
          )}
          <button
            className={canClose(d) && d.released > 0n ? "" : "secondary"}
            disabled={busy !== null || !canClose(d)}
            title={canClose(d) ? "Close and take back everything in the line" : "Repay every released tranche first"}
            onClick={() =>
              void (canCloseWithReceipt(d) && withReceipt
                ? run("Close with receipt", (c) => c.closeWithReceipt(view))
                : closeEndsEarly(d) &&
                    !window.confirm(
                      `Close for good? ${d.trancheCount - d.released} of ${d.trancheCount} tranches were never ` +
                        "released, and this line will not mint a receipt.",
                    )
                  ? Promise.resolve(false)
                  : run("Close line", (c) => c.close(view)))
            }
          >
            {canCloseWithReceipt(d) && withReceipt ? "Close and mint receipt" : "Close line"}
          </button>
          {!canClose(d) && <span className="muted">Close needs every released tranche fully repaid.</span>}
          {busy !== null && <span className="muted">Buttons are paused while a transaction is in progress.</span>}
        </>
      )}
    </LineCard>
  );
}

function MyReceipts({ keyHash }: { keyHash: string }) {
  const { contract, lines } = useApp();
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [error, setError] = useState<string | null>(null);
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
    { bps: tierMinBps(0), label: "No receipts" },
    { bps: tierMinBps(1), label: "1 or 2 receipts" },
    { bps: tierMinBps(3), label: "3 or more" },
  ];
  return (
    <section className="panel">
      <div className="history">
        <div>
          <p className="eyebrow">Your history</p>
          <h3>My receipts ({receipts.length})</h3>
          <p className="muted">
            Each receipt of a completed line lowers the collateral of your next lines: 45% with 1 or 2, 40% with 3.
            Today a supplier may ask you for as little as {floor / 100}%.
          </p>
        </div>
        <ol className="tiers" aria-label="Collateral by history">
          {tiers.map((t) => (
            <li key={t.label} className={t.bps === floor ? "current" : ""} aria-current={t.bps === floor ? "true" : undefined}>
              <strong>{t.bps / 100}%</strong>
              <span>
                {t.label}
                {t.bps === floor ? " (you)" : ""}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {error && (
        <div className="notice bad">
          <p>Your receipts could not be read right now. Press Refresh in a moment.</p>
          <details>
            <summary>Technical detail</summary>
            {error}
          </details>
        </div>
      )}
      {receipts.length === 0 && !error && (
        <p className="muted">No receipts yet. Close a fully repaid line with the receipt box ticked to earn one.</p>
      )}
      <ul className="receipts">
        {receipts.map((r) => (
          <li key={r.lineId} className="receipt">
            <div className="amount">{formatAsset(r.datum.volume)}</div>
            <span className="muted">volume of a completed line</span>
            <dl>
              <div>
                <dt>Issued by supplier</dt>
                <dd title={r.supplier}>
                  <code>{shorten(r.supplier)}</code>
                </dd>
              </div>
              <div>
                <dt>Line</dt>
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
  if (!wallet) {
    return (
      <section className="panel empty">
        <h3>Connect the merchant account</h3>
        <p className="muted">
          Connect the wallet whose address the supplier used when opening the line. Your lines, your receipts and the
          collateral you qualify for appear here.
        </p>
      </section>
    );
  }
  const mine = lines.filter((l) => l.datum.merchant === wallet.keyHash);
  const asSupplier = lines.filter((l) => l.datum.supplier === wallet.keyHash).length;
  return (
    <>
      <p className="whoami">
        Connected as <strong>{wallet.name}</strong> <AddressLink address={wallet.address} head={12} tail={6} />, acting
        as <strong>merchant</strong>.
      </p>
      {asSupplier > 0 && (
        <div className="banner" role="note">
          This account is the supplier of {asSupplier} line{asSupplier === 1 ? "" : "s"}. Open the Supplier tab to act on{" "}
          {asSupplier === 1 ? "it" : "them"}.
        </div>
      )}
      <SettingsBanner />
      <section>
        <div className="row section-head">
          <h3>Lines where I am the merchant ({mine.length})</h3>
          <button className="secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
        {loading && mine.length === 0 && <p className="muted">Reading your lines from the blockchain...</p>}
        {mine.length === 0 && !loading && (
          <div className="empty">
            <p>No open lines for this wallet.</p>
            <p className="muted">
              Lines appear here when a supplier opens one to your address, and leave when you close them. If you expected
              one, check that this is the account the supplier used, then press Refresh.
            </p>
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
