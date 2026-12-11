import { useEffect, useState } from "react";

import { AppProvider, useApp } from "./state";
import { shorten } from "./lib/format";
import { isBlockfrostProjectId } from "./lib/reachability";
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

function ProviderBanner() {
  const { config, providerIssue, retryProvider, saveBrowserKey, forgetBrowserKey, hasBrowserKey } = useApp();
  const [now, setNow] = useState(Date.now());
  const [key, setKey] = useState("");
  useEffect(() => {
    if (!providerIssue) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [providerIssue]);
  if (!config) return null;
  if (hasBrowserKey && config.provider?.kind === "blockfrost" && !providerIssue) {
    return (
      <div className="banner">
        Using the Blockfrost project id stored in this browser.{" "}
        <button className="link" onClick={forgetBrowserKey}>
          forget it
        </button>
      </div>
    );
  }
  if (!providerIssue) return null;
  const seconds = Math.max(0, Math.ceil((providerIssue.retryAt - now) / 1000));
  const valid = isBlockfrostProjectId(key, config.network);
  return (
    <div className="banner warn" role="alert">
      <div>
        <strong>Chain provider unreachable.</strong> {providerIssue.reason} The app cannot read
        Settings or credit lines until it answers. Retrying automatically in {seconds} s (attempt{" "}
        {providerIssue.attempt + 1}).{" "}
        <button className="secondary" onClick={retryProvider}>
          Retry now
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) saveBrowserKey(key);
        }}
      >
        Or use your own free Blockfrost {config.network} project id (stored only in this browser):{" "}
        <input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={`${config.network}...`}
          autoComplete="off"
          spellCheck={false}
        />{" "}
        <button type="submit" disabled={!valid}>
          Use it
        </button>
      </form>
    </div>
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
