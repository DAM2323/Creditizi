import { useEffect, useMemo, useState } from "react";
import {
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
  parseAmount,
  releaseBlockReason,
  scheduleStatus,
  shorten,
} from "../lib/format";
import { useApp } from "../state";
import { AddressLink, LineCard, SettingsBanner } from "./shared";

type Unit = "minutes" | "hours" | "days";

function OpenForm() {
  const { params, run, busy, config, contract } = useApp();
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
      .then((t) => {
        if (!cancelled) setTier(t);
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

  return (
    <section className="panel">
      <h3>Open a credit line</h3>
      <div className="grid">
        <label>
          Merchant address
          <input value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="addr_test1..." />
        </label>
        <label>
          Asset
          <input value="tADA" disabled />
        </label>
        <label>
          Tranche amount (tADA)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          Number of tranches
          <input value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" />
        </label>
        <label>
          Term per tranche
          <span className="inline">
            <input value={term} onChange={(e) => setTerm(e.target.value)} inputMode="decimal" />
            <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </span>
        </label>
        <label>
          Installments per tranche
          <input value={installments} onChange={(e) => setInstallments(e.target.value)} inputMode="numeric" />
        </label>
        <label>
          Collateral (% of tranche, min {minBps / 100})
          <input
            value={collateral}
            onChange={(e) => setCollateral(e.target.value)}
            inputMode="decimal"
          />
        </label>
      </div>
      {tier && (
        <div className="muted">
          <p>
            Merchant history: {tier.receipts.length} valid receipt{tier.receipts.length === 1 ? "" : "s"}{" "}
            (3 count at most). This merchant may go as low as {tier.minBps / 100}% (50% with none, 45% with 1 or 2,
            40% with 3). The field stays at what you enter; lower it only if you accept the larger exposure.
          </p>
          {tier.receipts.length > 0 && (
            <ul>
              {tier.receipts.map((r) => (
                <li key={r.lineId}>
                  Issued by supplier{" "}
                  <span title={r.supplier}>
                    <code>{shorten(r.supplier)}</code>
                  </span>
                  , line{" "}
                  <span title={r.lineId}>
                    <code>{shorten(r.lineId)}</code>
                  </span>
                  , volume {formatAsset(r.datum.volume)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {tierError && <p className="bad">Could not read the merchant's receipts: {tierError}</p>}
      {params && (
        <p className="muted">
          Frozen at open from Settings: fee {formatBps(params.feeBps)}, treasury{" "}
          <AddressLink address={params.treasury} />.
        </p>
      )}
      {parsed.ok ? (
        <>
          <p className="muted">
            Required collateral:{" "}
            {formatAsset(requiredCollateral(parsed.trancheAmount, BigInt(parsed.collateralBps)))}. Maximum
            supplier exposure per line is one tranche minus collateral. Term {formatDuration(parsed.termMs)}.
          </p>
          {preview && (
            <p className="muted">
              Checkpoints:{" "}
              {preview.map((r) => `T+${formatDuration(r.offsetMs)} (${formatAsset(r.required)})`).join(", ")}
            </p>
          )}
        </>
      ) : (
        <p className="bad">{parsed.error}</p>
      )}
      {paused && <p className="bad">The protocol is paused: new lines cannot be opened.</p>}
      <button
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
        {busy === "Open line" ? "Working..." : "Open line"}
      </button>
      <span className="muted"> Network: {config?.network}</span>
    </section>
  );
}

function SupplierLine({ view }: { view: LineView }) {
  const { params, run, busy } = useApp();
  const d = view.datum;
  const paused = params?.paused ?? false;
  const block = releaseBlockReason(d, paused);
  const status = scheduleStatus(d, BigInt(Date.now()));
  return (
    <LineCard view={view}>
      <button
        className={block === null ? "" : "secondary"}
        disabled={busy !== null || block !== null}
        title={block ?? "Release the next tranche to the merchant"}
        onClick={() => void run("Release tranche", async (c) => (await c.release(view)).built)}
      >
        Release next tranche
      </button>
      <button
        className={status.inDefault ? "danger" : "secondary"}
        disabled={busy !== null || !status.inDefault}
        title={status.inDefault ? "Claim collateral up to what is owed" : "The merchant is on schedule"}
        onClick={() => void run("Claim on default", (c) => c.claim(view))}
      >
        Claim on default
      </button>
      <button
        className="secondary"
        disabled={busy !== null || !canCancel(d)}
        title={canCancel(d) ? "Cancel the line before the merchant accepts" : "Collateral is locked"}
        onClick={() => void run("Cancel line", (c) => c.cancel(view))}
      >
        Cancel unaccepted line
      </button>
      {block && <span className="muted">Release: {block}</span>}
    </LineCard>
  );
}

export function SupplierView() {
  const { wallet, lines, loading, refresh } = useApp();
  if (!wallet) {
    return (
      <section className="panel empty">
        <h3>Connect the supplier account</h3>
        <p className="muted">
          Connect the wallet that will lend. You open lines to a merchant's address, release tranches and receive the
          repayments here.
        </p>
      </section>
    );
  }
  const mine = lines.filter((l) => l.datum.supplier === wallet.keyHash);
  const asMerchant = lines.filter((l) => l.datum.merchant === wallet.keyHash).length;
  return (
    <>
      <p className="whoami">
        Connected as <strong>{wallet.name}</strong> <AddressLink address={wallet.address} head={12} tail={6} />, acting
        as <strong>supplier</strong>.
      </p>
      {asMerchant > 0 && (
        <div className="banner" role="note">
          This account is the merchant of {asMerchant} line{asMerchant === 1 ? "" : "s"}. Open the Merchant tab to act on{" "}
          {asMerchant === 1 ? "it" : "them"}.
        </div>
      )}
      <SettingsBanner />
      <OpenForm />
      <section>
        <div className="row">
          <h3>My lines as supplier ({mine.length})</h3>
          <button className="secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
        {loading && mine.length === 0 && <p className="muted">Reading lines from the chain...</p>}
        {mine.length === 0 && !loading && (
          <div className="empty">
            <p>No lines opened from this wallet yet.</p>
            <p className="muted">Use the form above. The merchant then accepts the line from their own account.</p>
          </div>
        )}
        {mine.map((l) => (
          <SupplierLine key={l.datum.lineId} view={l} />
        ))}
      </section>
    </>
  );
}
