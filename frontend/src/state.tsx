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
import { describeError, explorerTxUrl } from "./lib/format";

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
    build: (c: CreditLineContract) => Promise<{ sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }>,
  ) => Promise<boolean>;
  clearError: () => void;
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

  useEffect(() => {
    void loadConfig(import.meta.env as Record<string, string | undefined>).then(setConfig);
    // Wallet extensions inject late; look again shortly after load.
    const t = setTimeout(() => setWallets(installedWallets()), 800);
    return () => clearTimeout(t);
  }, []);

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
  }, [refresh]);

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
        // Indexers need a moment to see the new block.
        setTimeout(() => void refresh(), 4000);
        return true;
      } catch (e) {
        setError(`${label} failed: ${describeError(e)}`);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [contract, config, refresh],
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
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
