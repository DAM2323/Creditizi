import { useEffect, useState } from "react";

import { AppProvider, useApp } from "./state";
import { formatBps, shorten } from "./lib/format";
import { classifyBrowserKey, KOIOS_SIGNUP_URL } from "./lib/reachability";
import { CustomerView } from "./views/Customer";
import { MerchantView } from "./views/Merchant";
import { SupplierView } from "./views/Supplier";

type Tab = "supplier" | "merchant" | "customer";

const ROLE_LABEL: Record<Tab, string> = { supplier: "Supplier", merchant: "Merchant", customer: "Customer" };

function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#087F60" />
      <path d="M21.5 11.2a7 7 0 1 0 0 9.6" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="22.2" cy="16" r="2" fill="#F2A93B" />
    </svg>
  );
}

function ProviderChip() {
  const { config, providerIssue, hasBrowserKey, forgetBrowserKey } = useApp();
  if (!config || config.missing.length > 0) return null;
  const kind = config.provider?.kind === "blockfrost" ? "Blockfrost" : "Koios";
  const [cls, text] = providerIssue
    ? ["warn", `${kind}: token needed`]
    : hasBrowserKey
      ? ["ok", `${kind} token saved`]
      : ["ok", `${kind} connected`];
  return (
    <span className={`chip ${cls}`} title={providerIssue ? providerIssue.reason : undefined}>
      <span className="dot" aria-hidden="true" />
      {text}
      {hasBrowserKey && !providerIssue && (
        <button className="link" onClick={forgetBrowserKey} title="Remove the token from this browser">
          forget
        </button>
      )}
    </span>
  );
}

function Header({ tab }: { tab: Tab }) {
  const { wallet, wallets, connect, disconnect, config } = useApp();
  return (
    <header className="top">
      <div className="top-inner">
        <h1 className="brand">
          <Logo />
          Creditizi
        </h1>
        <span className="pill net">{config?.network ?? "..."}</span>
        <div className="spacer" />
        <ProviderChip />
        {wallet ? (
          <span className="chip wallet ok" title={wallet.address}>
            <span className="dot" aria-hidden="true" />
            {wallet.name}
            <span className="role">{ROLE_LABEL[tab]}</span>
            <span className="mono">{shorten(wallet.address, 10, 6)}</span>
            <button className="secondary" onClick={disconnect}>
              Disconnect
            </button>
          </span>
        ) : wallets.length === 0 ? (
          <span className="chip warn">
            <span className="dot" aria-hidden="true" />
            No Cardano wallet found
          </span>
        ) : (
          <span className="connect">
            {wallets.map((w) => (
              <button key={w.id} onClick={() => void connect(w.id, w.name)}>
                <img src={w.icon} alt="" width={18} height={18} /> Connect {w.name}
              </button>
            ))}
          </span>
        )}
      </div>
    </header>
  );
}

function TxPanel({ busy }: { busy: string }) {
  const confirming = busy.includes("waiting for the transaction to be confirmed");
  const steps = ["Sign in your wallet", "Send to the network", "Wait for confirmation"];
  const current = confirming ? 2 : 0;
  return (
    <section className="panel txpanel" aria-live="polite">
      <div className="row">
        <span className="spinner" aria-hidden="true" />
        <div>
          <h3>Transaction in progress</h3>
          <p className="muted">
            Working on: {busy}. Confirm in your wallet if asked. Other actions stay disabled until it is confirmed.
          </p>
        </div>
      </div>
      <ol className="txsteps">
        {steps.map((st, i) => (
          <li key={st} className={i < current ? "done" : i === current ? "current" : ""}>
            {i < current ? "\u2713 " : ""}
            {st}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Notices() {
  const { error, clearError, notices, busy } = useApp();
  return (
    <>
      {busy && <TxPanel busy={busy} />}
      {error && (
        <div className="banner bad" role="alert">
          <div>
            <strong>That did not go through.</strong> {error}{" "}
            <button className="link" onClick={clearError}>
              dismiss
            </button>
          </div>
        </div>
      )}
      {notices.map((n) => (
        <div className="banner ok" key={n.txHash}>
          <span>
            <strong>{n.label}</strong> submitted:{" "}
            <a href={n.url} target="_blank" rel="noreferrer" className="mono">
              {shorten(n.txHash, 12, 8)}
            </a>
          </span>
        </div>
      ))}
    </>
  );
}

function KeyForm() {
  const { config, saveBrowserKey } = useApp();
  const [key, setKey] = useState("");
  if (!config) return null;
  const kind = classifyBrowserKey(key, config.network)?.kind;
  return (
    <form
      className="keyform"
      onSubmit={(e) => {
        e.preventDefault();
        if (kind) saveBrowserKey(key);
      }}
    >
      <div className="field-row">
      <label>
        Paste your free Koios {config.network} token (stored only in this browser)
        <input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          type="password"
          placeholder="eyJ..."
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <button type="submit" disabled={!kind}>
        Use it
      </button>
      </div>
      {key !== "" && !kind && <div className="field-note bad">This does not look like a {config.network} token yet.</div>}
      <div className="muted">
        Get one at{" "}
        <a href={KOIOS_SIGNUP_URL} target="_blank" rel="noreferrer">
          koios.rest
        </a>{" "}
        (free plan, {config.network}). Already have a Blockfrost {config.network} project id? It works here too.
      </div>
    </form>
  );
}

function ProviderBanner() {
  const { config, providerIssue, retryProvider, forgetBrowserKey, hasBrowserKey } = useApp();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!providerIssue) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [providerIssue]);
  if (!config || !providerIssue) return null;
  const which = config.provider?.kind === "blockfrost" ? "Blockfrost project id" : "Koios token";
  const seconds = Math.max(0, Math.ceil((providerIssue.retryAt - now) / 1000));
  return (
    <div className="banner warn" role="alert">
      <div>
        <strong>The app cannot read the blockchain right now.</strong> Without it, it cannot show the protocol
        settings or your credit lines. A free Koios token fixes this in most cases. Trying again in {seconds} s.{" "}
        <button className="secondary" onClick={retryProvider}>
          Retry now
        </button>{" "}
        {hasBrowserKey && (
          <button className="link" onClick={forgetBrowserKey}>
            forget the {which} stored in this browser
          </button>
        )}
      </div>
      <details>
        <summary>Technical detail</summary>
        {providerIssue.reason} (attempt {providerIssue.attempt + 1})
      </details>
      <KeyForm />
    </div>
  );
}

type Step = { title: string; status: "done" | "todo" | "warn"; detail: string };

function GetStarted({ tab, across = false }: { tab: Tab; across?: boolean }) {
  const { config, providerIssue, hasBrowserKey, wallet, wallets } = useApp();
  if (!config) return null;
  const provider = config.provider;
  const chain: Step = providerIssue
    ? { title: "Koios token", status: "warn", detail: "Paste a free Koios token in the box above." }
    : {
        title: "Koios token",
        status: "done",
        detail: hasBrowserKey
          ? `Using the ${provider?.kind === "blockfrost" ? "Blockfrost id" : "Koios token"} saved in this browser.`
          : provider?.kind === "blockfrost"
            ? "Connected through Blockfrost."
            : provider?.kind === "koios" && provider.token
              ? "Connected through Koios with a token."
              : "Connected through Koios.",
      };
  const walletStep: Step = wallet
    ? wallet.networkId !== 0
      ? { title: "Lace wallet", status: "warn", detail: `${wallet.name} is on mainnet. Switch it to ${config.network}.` }
      : { title: "Lace wallet", status: "done", detail: `${wallet.name} ${shorten(wallet.address, 12, 6)}` }
    : {
        title: "Lace wallet",
        status: "todo",
        detail:
          wallets.length === 0
            ? "Install Lace (or Eternl), switch it to preprod and reload this page."
            : "Connect it with the button at the top right.",
      };
  const role: Step = wallet
    ? {
        title: "Role",
        status: "done",
        detail:
          tab === "supplier"
            ? "Supplier: open lines, release tranches, claim on default."
            : tab === "merchant"
              ? "Merchant: accept lines, repay and close."
              : "Customer: coming soon.",
      }
    : { title: "Role", status: "todo", detail: "Then pick Merchant or Supplier below." };
  const steps = [chain, walletStep, role];
  if (across && steps.every((st) => st.status === "done")) return null;
  return (
    <ol className={across ? "steps across" : "steps"} aria-label="Getting started">
      {steps.map((st, i) => (
        <li key={st.title} className={`step ${st.status}`}>
          <span className="step-mark" aria-hidden="true">
            {st.status === "done" ? "\u2713" : st.status === "warn" ? "!" : i + 1}
          </span>
          <span>
            <strong>{st.title}</strong>
            <span className="step-detail">{st.detail}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Hero({ tab }: { tab: Tab }) {
  const { params } = useApp();
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Trade credit on Cardano</p>
          <h2>Credit between suppliers and merchants, with the rules on chain.</h2>
          <p className="lead">
            A supplier lends stock money in tranches. The merchant locks part of it as collateral, repays in
            installments and gets the collateral back. Every completed line earns a receipt that lowers the next one.
          </p>
          <div className="figures">
            <div className="figure">
              <strong>50% to 40%</strong>
              <span>Collateral falls as the merchant completes lines</span>
            </div>
            <div className="figure">
              <strong className="num">{params ? formatBps(params.feeBps) : "Fixed"}</strong>
              <span>Protocol fee per repayment, frozen when a line opens</span>
            </div>
            <div className="figure">
              <strong>1 tranche</strong>
              <span>Most a supplier has out on a line, minus collateral</span>
            </div>
          </div>
        </div>
        <div className="panel started">
          <h3>Get started</h3>
          <GetStarted tab={tab} />
        </div>
      </section>
      <h3 className="section-head">How a credit line works</h3>
      <ol className="how">
        <li>
          <strong>Open</strong>The supplier sets the amount, tranches, term and collateral.
        </li>
        <li>
          <strong>Accept</strong>The merchant reviews the terms and locks the collateral.
        </li>
        <li>
          <strong>Release</strong>The supplier sends the first tranche to the merchant.
        </li>
        <li>
          <strong>Repay</strong>The merchant pays the installments before each checkpoint.
        </li>
        <li>
          <strong>Close</strong>The merchant takes the collateral back and earns a receipt.
        </li>
      </ol>
    </>
  );
}

function Body({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const { config, wallet } = useApp();
  if (config === null) return <p className="muted">Loading configuration...</p>;
  if (config.missing.length > 0) {
    return (
      <div className="banner warn">
        <strong>Configuration incomplete.</strong> Set in the environment (see frontend/.env.example):
        <ul>
          {config.missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
        Then restart <code>just frontend</code>.
      </div>
    );
  }
  return (
    <>
      <ProviderBanner />
      {wallet ? <GetStarted tab={tab} across /> : <Hero tab={tab} />}
      <nav className="seg" aria-label="Role">
        {(["merchant", "supplier", "customer"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "active" : ""} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {ROLE_LABEL[t]}
            {t === "customer" && <span className="soon"> (soon)</span>}
          </button>
        ))}
      </nav>
      <Notices />
      {tab === "supplier" && <SupplierView />}
      {tab === "merchant" && <MerchantView />}
      {tab === "customer" && <CustomerView />}
    </>
  );
}

export function App() {
  const [tab, setTab] = useState<Tab>("supplier");
  return (
    <AppProvider>
      <Header tab={tab} />
      <main>
        <Body tab={tab} setTab={setTab} />
      </main>
    </AppProvider>
  );
}
