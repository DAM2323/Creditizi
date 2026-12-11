import { useEffect, useState } from "react";

import { AppProvider, useApp } from "./state";
import { shorten } from "./lib/format";
import { classifyBrowserKey, KOIOS_SIGNUP_URL } from "./lib/reachability";
import { CustomerView } from "./views/Customer";
import { MerchantView } from "./views/Merchant";
import { SupplierView } from "./views/Supplier";

type Tab = "supplier" | "merchant" | "customer";

function Header() {
  const { wallet, wallets, connect, disconnect, config } = useApp();
  return (
    <header className="top">
      <h1>Creditizi</h1>
      <span className="pill">{config?.network ?? "..."}</span>
      <div className="spacer" />
      {wallet ? (
        <>
          <span title={wallet.address}>
            {wallet.name}: {shorten(wallet.address, 12, 6)}
          </span>
          <button className="secondary" onClick={disconnect}>
            Disconnect
          </button>
        </>
      ) : wallets.length === 0 ? (
        <span className="muted">No CIP-30 wallet found (install Eternl, Lace, Nami...)</span>
      ) : (
        wallets.map((w) => (
          <button key={w.id} onClick={() => void connect(w.id, w.name)}>
            <img src={w.icon} alt="" width={16} height={16} /> Connect {w.name}
          </button>
        ))
      )}
    </header>
  );
}

function Notices() {
  const { error, clearError, notices, busy } = useApp();
  return (
    <>
      {busy && <div className="banner">Working on: {busy}. Confirm in your wallet if asked.</div>}
      {error && (
        <div className="banner warn" role="alert">
          {error} <button className="link" onClick={clearError}>dismiss</button>
        </div>
      )}
      {notices.map((n) => (
        <div className="banner ok" key={n.txHash}>
          {n.label} submitted:{" "}
          <a href={n.url} target="_blank" rel="noreferrer">
            {shorten(n.txHash, 12, 8)}
          </a>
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
      <label>
        Paste your free Koios {config.network} token (stored only in this browser):{" "}
        <input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          type="password"
          placeholder="eyJ..."
          autoComplete="off"
          spellCheck={false}
        />
      </label>{" "}
      <button type="submit" disabled={!kind}>
        Use it
      </button>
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
  if (!config) return null;
  const which = config.provider?.kind === "blockfrost" ? "Blockfrost project id" : "Koios token";
  const forget = hasBrowserKey && (
    <button className="link" onClick={forgetBrowserKey}>
      forget the {which} stored in this browser
    </button>
  );
  if (!providerIssue) {
    return hasBrowserKey ? <div className="banner">Using the {which} stored in this browser. {forget}</div> : null;
  }
  const seconds = Math.max(0, Math.ceil((providerIssue.retryAt - now) / 1000));
  return (
    <div className="banner warn" role="alert">
      <div>
        <strong>Chain provider unreachable.</strong> {providerIssue.reason} The app cannot read
        Settings or credit lines until it answers. Retrying automatically in {seconds} s (attempt{" "}
        {providerIssue.attempt + 1}).{" "}
        <button className="secondary" onClick={retryProvider}>
          Retry now
        </button>{" "}
        {forget}
      </div>
      <KeyForm />
    </div>
  );
}

type Step = { title: string; status: "done" | "todo" | "warn"; detail: string };

function GetStarted({ tab }: { tab: Tab }) {
  const { config, providerIssue, hasBrowserKey, wallet, wallets } = useApp();
  if (!config) return null;
  const provider = config.provider;
  const chain: Step = providerIssue
    ? { title: "Chain access", status: "warn", detail: "Paste a free Koios token in the box below." }
    : {
        title: "Chain access",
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
      ? { title: "Wallet", status: "warn", detail: `${wallet.name} is on mainnet. Switch it to ${config.network}.` }
      : { title: "Wallet", status: "done", detail: `${wallet.name} ${shorten(wallet.address, 12, 6)}` }
    : {
        title: "Wallet",
        status: "todo",
        detail:
          wallets.length === 0
            ? "Install Lace or Eternl, set it to preprod and reload."
            : "Connect your wallet with the button at the top right.",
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
    : { title: "Role", status: "todo", detail: "Then pick Supplier or Merchant below." };
  const steps = [chain, walletStep, role];
  return (
    <ol className="steps" aria-label="Getting started">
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

function Body() {
  const { config } = useApp();
  const [tab, setTab] = useState<Tab>("supplier");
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
      <GetStarted tab={tab} />
      <nav className="tabs">
        {(["supplier", "merchant", "customer"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t[0]!.toUpperCase() + t.slice(1)}
            {t === "customer" && <span className="muted"> (soon)</span>}
          </button>
        ))}
      </nav>
      <ProviderBanner />
      <Notices />
      {tab === "supplier" && <SupplierView />}
      {tab === "merchant" && <MerchantView />}
      {tab === "customer" && <CustomerView />}
    </>
  );
}

export function App() {
  return (
    <AppProvider>
      <Header />
      <main>
        <Body />
      </main>
    </AppProvider>
  );
}
