import { useState } from "react";
import { assetUnitOf, type LineView, requiredCollateral } from "creditizi-off-chain";

import {
  canAccept,
  canClose,
  formatAsset,
  formatBps,
  parseAmount,
  repaymentBounds,
  repaymentError,
  repaymentSplit,
  formatQuantity,
} from "../lib/format";
import { useApp } from "../state";
import { LineCard, SettingsBanner } from "./shared";

function MerchantLine({ view }: { view: LineView }) {
  const { run, busy } = useApp();
  const d = view.datum;
  const unit = assetUnitOf(d);
  const bounds = repaymentBounds(d);
  const [reviewed, setReviewed] = useState(false);
  const [amountText, setAmountText] = useState("");

  let amount: bigint | null = null;
  let amountProblem: string | null = null;
  const text = amountText.trim() === "" ? formatQuantity(bounds.min) : amountText;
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
        </div>
      ) : (
        <>
          {d.released > 0n && bounds.max > 0n && (
            <div className="stack">
              <label>
                Repay ({formatAsset(bounds.min, unit)} minimum, {formatAsset(bounds.max, unit)} owed)
                <input
                  value={amountText}
                  placeholder={formatQuantity(bounds.min)}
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
              <button
                disabled={busy !== null || amount === null || amountProblem !== null}
                onClick={() => amount !== null && void run("Repay", (c) => c.repay(view, amount!))}
              >
                Repay
              </button>
            </div>
          )}
          <button
            className="secondary"
            disabled={busy !== null || !canClose(d)}
            title={canClose(d) ? "Close and take back everything in the line" : "Repay every released tranche first"}
            onClick={() => void run("Close line", (c) => c.close(view))}
          >
            Close line
          </button>
          {!canClose(d) && <span className="muted">Close needs every released tranche fully repaid.</span>}
        </>
      )}
    </LineCard>
  );
}

export function MerchantView() {
  const { wallet, lines, loading, refresh } = useApp();
  if (!wallet) return <p className="muted">Connect a wallet to see the lines offered to you.</p>;
  const mine = lines.filter((l) => l.datum.merchant === wallet.keyHash);
  return (
    <>
      <SettingsBanner />
      <section>
        <div className="row">
          <h3>Lines where I am the merchant ({mine.length})</h3>
          <button className="secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
        {mine.length === 0 && !loading && <p className="muted">No lines offered to this wallet.</p>}
        {mine.map((l) => (
          <MerchantLine key={l.datum.lineId} view={l} />
        ))}
      </section>
    </>
  );
}
