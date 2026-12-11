import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { BrowserWallet } from "@meshsdk/core";
import type { CreditLineContract, CreditParams, LineView } from "creditizi-off-chain";

import {
  type Connected,
  connectWallet,
  createProvider,
  installedWallets,
  makeContract,
  settingsRefOf,
} from "./lib/chain";
import { type AppConfig, loadConfig } from "./lib/config";
import { waitFor, holdsOutputOf } from "./lib/confirm";
import { describeError, explorerTxUrl } from "./lib/format";
import { BROWSER_PROVIDER_KEY, koiosTokenOf, probeKoios, retryDelaySeconds } from "./lib/reachability";

/** The chain provider cannot be reached from this page; retried with backoff. */
export type ProviderIssue = { reason: string; retryAt: number; attempt: number };

type Submittable = {
  sign(): Promise<unknown>;
  submit(): Promise<unknown>;
  txHash: string;
  awaitInclusion?: (options?: { timeoutMs?: number; pollMs?: number }) => Promise<unknown>;
};

export type TxNotice = { label: string; txHash: string; url: string };

type Ctx = {
  config: AppConfig | null;
  wallet: Connected | null;
  contract: CreditLineContract | null;
  params: CreditParams | null;
  paramsError: string | null;
  lines: LineView[];
  loading: boolean;
  busy: string | null;
  error: string | null;
  notices: TxNotice[];
  wallets: ReturnType<typeof installedWallets>;
  connect: (id: string, name: string) => Promise<void>;
  disconnect: () => void;
  refresh: () => Promise<void>;
  /** Build, sign and submit; shows the tx link or a clear error. */
  run: (
    label: string,
    build: (c: CreditLineContract) => Promise<Submittable>,
  ) => Promise<boolean>;
  clearError: () => void;
  providerIssue: ProviderIssue | null;
  retryProvider: () => void;
  /** Store a Koios token or Blockfrost project id in this browser only, then reload the config. */
  saveBrowserKey: (key: string) => void;
  forgetBrowserKey: () => void;
  hasBrowserKey: boolean;
};

const AppCtx = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const v = useContext(AppCtx);
  if (v === null) throw new Error("useApp outside provider");
  return v;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [wallet, setWallet] = useState<Connected | null>(null);
  const [params, setParams] = useState<CreditParams | null>(null);
  const [paramsError, setParamsError] = useState<string | null>(null);
  const [lines, setLines] = useState<LineView[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<TxNotice[]>([]);
  const [wallets, setWallets] = useState(installedWallets());
  const [providerIssue, setProviderIssue] = useState<ProviderIssue | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [recovered, setRecovered] = useState(0);
  const [configTick, setConfigTick] = useState(0);
  const [hasBrowserKey, setHasBrowserKey] = useState(false);

  useEffect(() => {
    void loadConfig(import.meta.env as Record<string, string | undefined>).then(setConfig);
    try {
      setHasBrowserKey(Boolean(localStorage.getItem(BROWSER_PROVIDER_KEY)));
    } catch {
      setHasBrowserKey(false);
    }
  }, [configTick]);

  useEffect(() => {
    // Wallet extensions inject late; look again shortly after load.
    const t = setTimeout(() => setWallets(installedWallets()), 800);
    return () => clearTimeout(t);
  }, []);

  // Probe Koios (public plan or token) from this page and retry with backoff
  // while it is unreachable, so the app says why instead of "Settings not found".
  useEffect(() => {
    const token = config ? koiosTokenOf(config) : undefined;
    if (!config || token === undefined) {
      setProviderIssue(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attemptProbe = async (attempt: number) => {
      const r = await probeKoios(config.network, token);
      if (cancelled) return;
      if (r.ok) {
        setProviderIssue(null);
        // Read Settings and lines again now that the provider answers.
        if (attempt > 0 || retryNonce > 0) setRecovered((n) => n + 1);
        return;
      }
      const wait = retryDelaySeconds(attempt);
      setProviderIssue({ reason: r.reason, retryAt: Date.now() + wait * 1000, attempt });
      timer = setTimeout(() => void attemptProbe(attempt + 1), wait * 1000);
    };
    void attemptProbe(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [config, retryNonce]);

  const provider = useMemo(() => (config ? createProvider(config) : null), [config]);
  const settings = useMemo(() => (config ? settingsRefOf(config) : null), [config]);

  const contract = useMemo(() => {
    if (!config || !provider || !settings || !wallet) return null;
    try {
      return makeContract(config, provider, settings, wallet.wallet as BrowserWallet);
    } catch (e) {
      setError(describeError(e));
      return null;
    }
  }, [config, provider, settings, wallet]);

  const refresh = useCallback(async () => {
    if (!contract) return;
    setLoading(true);
    try {
      try {
        setParams(await contract.readParams());
        setParamsError(null);
      } catch (e) {
        setParams(null);
        setParamsError(describeError(e));
      }
      setLines(await contract.listLines());
    } catch (e) {
      setError(`Could not read lines: ${describeError(e)}`);
    } finally {
      setLoading(false);
    }
  }, [contract]);

  useEffect(() => {
    void refresh();
  }, [refresh, recovered]);

  const connect = useCallback(
    async (id: string, name: string) => {
      setError(null);
      try {
        const c = await connectWallet(id, name);
        // Preprod and preview both use network id 0.
        if (c.networkId !== 0) {
          throw new Error(`Wallet is on the wrong network. Switch ${name} to ${config?.network ?? "preprod"}.`);
        }
        setWallet(c);
      } catch (e) {
        setError(describeError(e));
      }
    },
    [config],
  );

  const disconnect = useCallback(() => {
    setWallet(null);
    setLines([]);
    setParams(null);
  }, []);

  const run: Ctx["run"] = useCallback(
    async (label, build) => {
      if (!contract || !config) return false;
      setError(null);
      setBusy(label);
      try {
        const built = await build(contract);
        await built.sign();
        await built.submit();
        setNotices((n) => [
          { label, txHash: built.txHash, url: explorerTxUrl(config.explorerTxUrl, built.txHash) },
          ...n,
        ]);
        // Keep every action disabled until the block holds the transaction and
        // the wallet has seen it, so the next one is not built on spent UTxOs.
        setBusy(`${label}: waiting for the transaction to be confirmed (about a minute)`);
        try {
          await built.awaitInclusion?.({ timeoutMs: 300_000, pollMs: 5_000 });
        } catch {
          // The provider could not tell; the wallet check below still decides.
        }
        const seen = await waitFor(
          async () => holdsOutputOf(await wallet!.wallet.getUtxos(), built.txHash),
          { timeoutMs: 180_000, pollMs: 3_000 },
        );
        if (!seen) {
          setError(`${label} was submitted, but your wallet does not show it yet. Wait for it before the next action.`);
        }
        await refresh();
        return true;
      } catch (e) {
        setError(`${label} failed: ${describeError(e)}`);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [contract, config, refresh, wallet],
  );

  const value: Ctx = {
    config,
    wallet,
    contract,
    params,
    paramsError,
    lines,
    loading,
    busy,
    error,
    notices,
    wallets,
    connect,
    disconnect,
    refresh,
    run,
    clearError: () => setError(null),
    providerIssue,
    retryProvider: () => setRetryNonce((n) => n + 1),
    saveBrowserKey: (key: string) => {
      try {
        localStorage.setItem(BROWSER_PROVIDER_KEY, key.trim());
      } catch {
        setError("This browser does not allow storing the key.");
        return;
      }
      setConfigTick((n) => n + 1);
    },
    forgetBrowserKey: () => {
      try {
        localStorage.removeItem(BROWSER_PROVIDER_KEY);
      } catch {
        // Nothing stored.
      }
      setConfigTick((n) => n + 1);
    },
    hasBrowserKey,
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
