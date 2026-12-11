import { useEffect, useState } from "react";

import { Icon, type IconName, Logo } from "./brand";
import { LangProvider, useT } from "./i18n";

import { AppProvider, useApp } from "./state";
import { formatBps, shorten } from "./lib/format";
import { classifyBrowserKey, KOIOS_SIGNUP_URL } from "./lib/reachability";
import { MerchantView } from "./views/Merchant";
import { SupplierView } from "./views/Supplier";

type Tab = "supplier" | "merchant";


function LangSwitch() {
  const { lang, setLang, t } = useT();
  return (
    <span className="lang" role="group" aria-label={t("lang.label")}>
      {(["en", "es"] as const).map((l) => (
        <button
          key={l}
          className={lang === l ? "active" : ""}
          aria-pressed={lang === l}
          lang={l}
          onClick={() => setLang(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

function ProviderChip() {
  const { config, providerIssue, hasBrowserKey, forgetBrowserKey } = useApp();
  const { t, tm } = useT();
  if (!config || config.missing.length > 0) return null;
  const kind = config.provider?.kind === "blockfrost" ? "Blockfrost" : "Koios";
  const [cls, text] = providerIssue
    ? ["warn", t("top.token.needed", { kind })]
    : hasBrowserKey
      ? ["ok", t("top.token.saved", { kind })]
      : ["ok", t("top.token.connected", { kind })];
  return (
    <span className={`chip ${cls}`} title={providerIssue ? tm(providerIssue.reason) : undefined}>
      <span className="dot" aria-hidden="true" />
      {text}
      {hasBrowserKey && !providerIssue && (
        <button className="link" onClick={forgetBrowserKey} title={t("top.token.forgetTitle")}>
          {t("top.token.forget")}
        </button>
      )}
    </span>
  );
}

function Header({ tab }: { tab: Tab }) {
  const { wallet, wallets, connect, disconnect, config } = useApp();
  const { t } = useT();
  return (
    <header className="top">
      <div className="top-inner">
        <h1 className="brand">
          <Logo label={t("logo.alt")} />
        </h1>
        <span className="pill net">{config?.network ?? "..."}</span>
        <div className="spacer" />
        <LangSwitch />
        <ProviderChip />
        {wallet ? (
          <span className="chip wallet ok" title={wallet.address}>
            <span className="dot" aria-hidden="true" />
            {wallet.name}
            <span className="role">{t(`role.${tab}`)}</span>
            <span className="mono">{shorten(wallet.address, 10, 6)}</span>
            <button className="secondary" onClick={disconnect}>
              {t("top.disconnect")}
            </button>
          </span>
        ) : wallets.length === 0 ? (
          <span className="chip warn">
            <span className="dot" aria-hidden="true" />
            {t("top.noWallet")}
          </span>
        ) : (
          <span className="connect">
            {wallets.map((w) => (
              <button key={w.id} onClick={() => void connect(w.id, w.name)}>
                <img src={w.icon} alt="" width={18} height={18} /> {t("top.connect", { name: w.name })}
              </button>
            ))}
          </span>
        )}
      </div>
    </header>
  );
}

function TxPanel({ busy }: { busy: string }) {
  const { t, tm } = useT();
  const confirming = busy.includes("waiting for the transaction to be confirmed");
  const steps = [t("tx.step.sign"), t("tx.step.send"), t("tx.step.confirm")];
  const current = confirming ? 2 : 0;
  return (
    <section className="panel txpanel" aria-live="polite">
      <div className="row">
        <span className="spinner" aria-hidden="true" />
        <div>
          <h3>{t("tx.title")}</h3>
          <p className="muted">{t("tx.working", { busy: tm(busy) })}</p>
        </div>
      </div>
      <ol className="txsteps">
        {steps.map((st, i) => (
          <li key={st} className={i < current ? "done" : i === current ? "current" : ""}>
            {i < current && <Icon name="check" size={14} />}
            {st}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Notices() {
  const { error, clearError, notices, busy } = useApp();
  const { t, tm } = useT();
  return (
    <>
      {busy && <TxPanel busy={busy} />}
      {error && (
        <div className="banner bad" role="alert">
          <div>
            <strong>{t("err.title")}</strong> {tm(error)}{" "}
            <button className="link" onClick={clearError}>
              {t("err.dismiss")}
            </button>
          </div>
        </div>
      )}
      {notices.map((n) => (
        <div className="banner ok" key={n.txHash}>
          <span>
            <strong>{tm(n.label)}</strong> {t("notice.submitted")}{" "}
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
  const { t } = useT();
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
        {t("key.label", { network: config.network })}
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
        {t("key.use")}
      </button>
      </div>
      {key !== "" && !kind && <div className="field-note bad">{t("key.notYet", { network: config.network })}</div>}
      <div className="muted">
        {t("key.getOne")}{" "}
        <a href={KOIOS_SIGNUP_URL} target="_blank" rel="noreferrer">
          koios.rest
        </a>{" "}
        {t("key.getOneTail", { network: config.network })}
      </div>
    </form>
  );
}

function ProviderBanner() {
  const { config, providerIssue, retryProvider, forgetBrowserKey, hasBrowserKey } = useApp();
  const [now, setNow] = useState(Date.now());
  const { t, tm } = useT();
  useEffect(() => {
    if (!providerIssue) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [providerIssue]);
  if (!config || !providerIssue) return null;
  const which = t(config.provider?.kind === "blockfrost" ? "prov.which.blockfrost" : "prov.which.koios");
  const seconds = Math.max(0, Math.ceil((providerIssue.retryAt - now) / 1000));
  return (
    <div className="banner warn" role="alert">
      <div>
        <strong>{t("prov.title")}</strong> {t("prov.body", { seconds })}{" "}
        <button className="secondary" onClick={retryProvider}>
          {t("prov.retry")}
        </button>{" "}
        {hasBrowserKey && (
          <button className="link" onClick={forgetBrowserKey}>
            {t("prov.forget", { which })}
          </button>
        )}
      </div>
      <details>
        <summary>{t("detail.title")}</summary>
        {tm(providerIssue.reason)} {t("prov.attempt", { n: providerIssue.attempt + 1 })}
      </details>
      <KeyForm />
    </div>
  );
}

type Step = { title: string; icon: IconName; status: "done" | "todo" | "warn"; detail: string };

function GetStarted({ tab, across = false }: { tab: Tab; across?: boolean }) {
  const { config, providerIssue, hasBrowserKey, wallet, wallets } = useApp();
  const { t } = useT();
  if (!config) return null;
  const provider = config.provider;
  const chain: Step = providerIssue
    ? { title: t("start.token"), icon: "key", status: "warn", detail: t("start.token.warn") }
    : {
        title: t("start.token"),
        icon: "key",
        status: "done",
        detail: hasBrowserKey
          ? t("start.token.saved", {
              kind: t(provider?.kind === "blockfrost" ? "start.token.kind.blockfrost" : "start.token.kind.koios"),
            })
          : provider?.kind === "blockfrost"
            ? t("start.token.blockfrost")
            : provider?.kind === "koios" && provider.token
              ? t("start.token.koiosToken")
              : t("start.token.koios"),
      };
  const walletStep: Step = wallet
    ? wallet.networkId !== 0
      ? {
          title: t("start.wallet"),
          icon: "wallet",
          status: "warn",
          detail: t("start.wallet.mainnet", { name: wallet.name, network: config.network }),
        }
      : { title: t("start.wallet"), icon: "wallet", status: "done", detail: `${wallet.name} ${shorten(wallet.address, 12, 6)}` }
    : {
        title: t("start.wallet"),
        icon: "wallet",
        status: "todo",
        detail: wallets.length === 0 ? t("start.wallet.install") : t("start.wallet.connect"),
      };
  const role: Step = wallet
    ? {
        title: t("start.role"),
        icon: "user",
        status: "done",
        detail: tab === "supplier" ? t("start.role.supplier") : t("start.role.merchant"),
      }
    : { title: t("start.role"), icon: "user", status: "todo", detail: t("start.role.todo") };
  const steps = [chain, walletStep, role];
  if (across && steps.every((st) => st.status === "done")) return null;
  return (
    <ol className={across ? "steps across" : "steps"} aria-label={t("start.aria")}>
      {steps.map((st) => (
        <li key={st.icon} className={`step ${st.status}`}>
          <span className="step-mark">
            {st.status === "done" ? (
              <Icon name="check" label={t("icon.done")} />
            ) : st.status === "warn" ? (
              <Icon name="alert" label={t("icon.attention")} />
            ) : (
              <Icon name={st.icon} />
            )}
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

/** Contract action names: shown as they are in every language. */
const HOW_STEPS = ["Open", "Accept", "Release", "Repay", "Close"] as const;
const HOW_ICON: Record<(typeof HOW_STEPS)[number], IconName> = {
  Open: "open",
  Accept: "lock",
  Release: "send",
  Repay: "coins",
  Close: "receipt",
};

function Hero({ tab }: { tab: Tab }) {
  const { params } = useApp();
  const { t } = useT();
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">{t("home.eyebrow")}</p>
          <h2>{t("home.title")}</h2>
          <p className="lead">{t("home.lead")}</p>
          <div className="figures">
            <div className="figure">
              <strong>{t("home.fig1")}</strong>
              <span>{t("home.fig1.text")}</span>
            </div>
            <div className="figure">
              <strong className="num">{params ? formatBps(params.feeBps) : t("home.fig2.fixed")}</strong>
              <span>{t("home.fig2.text")}</span>
            </div>
            <div className="figure">
              <strong>{t("home.fig3")}</strong>
              <span>{t("home.fig3.text")}</span>
            </div>
          </div>
        </div>
        <div className="panel started">
          <h3>{t("start.title")}</h3>
          <GetStarted tab={tab} />
        </div>
      </section>
      <h3 className="section-head">{t("home.how")}</h3>
      <ol className="how">
        {HOW_STEPS.map((step) => (
          <li key={step}>
            <span className="how-icon">
              <Icon name={HOW_ICON[step]} size={20} />
            </span>
            <strong>{step}</strong>
            {t(`how.${step.toLowerCase()}`)}
          </li>
        ))}
      </ol>
    </>
  );
}

function Body({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const { config, wallet } = useApp();
  const { t } = useT();
  if (config === null) return <p className="muted">{t("config.loading")}</p>;
  if (config.missing.length > 0) {
    return (
      <div className="banner warn">
        <strong>{t("config.incomplete")}</strong> {t("config.set")}
        <ul>
          {config.missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
        {t("config.restart")} <code>just frontend</code>.
      </div>
    );
  }
  return (
    <>
      <ProviderBanner />
      {wallet ? <GetStarted tab={tab} across /> : <Hero tab={tab} />}
      <nav className="seg" aria-label={t("role.selector")}>
        {(["merchant", "supplier"] as Tab[]).map((r) => (
          <button key={r} className={tab === r ? "active" : ""} aria-pressed={tab === r} onClick={() => setTab(r)}>
            {t(`role.${r}`)}
          </button>
        ))}
      </nav>
      <Notices />
      <div className="view" key={tab}>
        {tab === "supplier" && <SupplierView />}
        {tab === "merchant" && <MerchantView />}
      </div>
    </>
  );
}

export function App() {
  const [tab, setTab] = useState<Tab>("supplier");
  return (
    <LangProvider>
      <AppProvider>
        <Header tab={tab} />
        <main>
          <Body tab={tab} setTab={setTab} />
        </main>
      </AppProvider>
    </LangProvider>
  );
}
