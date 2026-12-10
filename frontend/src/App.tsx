import { useState } from "react";

import { AppProvider, useApp } from "./state";
import { shorten } from "./lib/format";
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
