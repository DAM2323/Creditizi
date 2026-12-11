// Runtime configuration. Pure: takes the raw values and returns what the app
// needs, plus a list of what is missing so the UI can explain it. Nothing here
// is secret by itself; the provider key comes from the environment or from a
// Koios token (or Blockfrost project id) the user stored in their own browser.

import { BROWSER_PROVIDER_KEY, classifyBrowserKey } from "./reachability";

export type NetworkName = "preprod" | "preview";

export type ProviderChoice =
  | { kind: "blockfrost"; projectId: string }
  | { kind: "koios"; token?: string };

export type SettingsConfig = {
  policyId: string;
  tokenName: string;
  /** Settings script address; derived from the policy id when absent. */
  address?: string;
};

export type AppConfig = {
  network: NetworkName;
  provider: ProviderChoice | null;
  settings: SettingsConfig | null;
  explorerTxUrl: string;
  /** Human readable list of what still has to be configured. */
  missing: string[];
};

/** Raw inputs: Vite env values and the optional public JSON file. */
export type RawConfig = {
  network?: string;
  blockfrostProjectId?: string;
  koiosApiKey?: string;
  /** "true" selects the Koios public tier (no key). */
  koiosPublic?: string;
  settingsPolicyId?: string;
  settingsTokenName?: string;
  settingsAddress?: string;
  explorerTxUrl?: string;
};

export const DEFAULT_EXPLORER_TX_URL = "https://preprod.cexplorer.io/tx/";
const PREVIEW_EXPLORER_TX_URL = "https://preview.cexplorer.io/tx/";

const HEX = /^[0-9a-fA-F]*$/;

/** Merge two raw configs; the first one wins for every non-empty value. */
export function mergeRaw(primary: RawConfig, fallback: RawConfig): RawConfig {
  const out: RawConfig = {};
  const keys = new Set([...Object.keys(primary), ...Object.keys(fallback)]) as Set<keyof RawConfig>;
  for (const k of keys) {
    const a = primary[k]?.trim();
    const b = fallback[k]?.trim();
    out[k] = a ? a : b ? b : undefined;
  }
  return out;
}

/**
 * Add a provider key the user stored in this browser: a Koios token, or a
 * Blockfrost project id for those who already have one. It is used only when
 * the build has no provider key of its own, so it replaces the Koios public
 * plan but never a key set at build time.
 */
export function withBrowserKey(raw: RawConfig, stored: string | null | undefined): RawConfig {
  if (raw.blockfrostProjectId?.trim() || raw.koiosApiKey?.trim()) return raw;
  const network = (raw.network ?? "").trim() === "preview" ? "preview" : "preprod";
  const key = classifyBrowserKey(stored, network);
  if (!key) return raw;
  return key.kind === "koios" ? { ...raw, koiosApiKey: key.token } : { ...raw, blockfrostProjectId: key.projectId };
}

/** Read the `creditizi.config.json` shape into a RawConfig. */
export function rawFromJson(json: unknown): RawConfig {
  if (typeof json !== "object" || json === null) return {};
  const o = json as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v : undefined);
  return {
    settingsPolicyId: s(o.settingsPolicyId),
    settingsTokenName: s(o.settingsTokenName),
    settingsAddress: s(o.settingsAddress),
    explorerTxUrl: s(o.explorerTxUrl),
  };
}

export function parseConfig(raw: RawConfig): AppConfig {
  const missing: string[] = [];
  const clean = (v: string | undefined) => (v ?? "").trim();

  const network: NetworkName = clean(raw.network) === "preview" ? "preview" : "preprod";

  const bf = clean(raw.blockfrostProjectId);
  const koios = clean(raw.koiosApiKey);
  let provider: ProviderChoice | null = null;
  if (bf) provider = { kind: "blockfrost", projectId: bf };
  else if (koios) provider = { kind: "koios", token: koios };
  else if (clean(raw.koiosPublic).toLowerCase() === "true") provider = { kind: "koios" };
  else missing.push("VITE_BLOCKFROST_PROJECT_ID, VITE_KOIOS_API_KEY or VITE_KOIOS_PUBLIC=true");

  const policyId = clean(raw.settingsPolicyId);
  const tokenName = clean(raw.settingsTokenName);
  let settings: SettingsConfig | null = null;
  if (!policyId) missing.push("VITE_SETTINGS_POLICY_ID");
  else if (policyId.length !== 56 || !HEX.test(policyId)) {
    missing.push("VITE_SETTINGS_POLICY_ID (must be 56 hex characters)");
  } else if (!HEX.test(tokenName) || tokenName.length % 2 !== 0) {
    missing.push("VITE_SETTINGS_TOKEN_NAME (must be hex)");
  } else {
    const address = clean(raw.settingsAddress);
    settings = { policyId, tokenName, ...(address ? { address } : {}) };
  }

  const explorer = clean(raw.explorerTxUrl);
  const explorerTxUrl =
    explorer || (network === "preview" ? PREVIEW_EXPLORER_TX_URL : DEFAULT_EXPLORER_TX_URL);

  return { network, provider, settings, explorerTxUrl, missing };
}

/** The raw values Vite exposes. Empty strings count as unset. */
export function rawFromViteEnv(env: Record<string, string | undefined>): RawConfig {
  return {
    network: env.VITE_CARDANO_NETWORK,
    blockfrostProjectId: env.VITE_BLOCKFROST_PROJECT_ID,
    koiosApiKey: env.VITE_KOIOS_API_KEY,
    koiosPublic: env.VITE_KOIOS_PUBLIC,
    settingsPolicyId: env.VITE_SETTINGS_POLICY_ID,
    settingsTokenName: env.VITE_SETTINGS_TOKEN_NAME,
    settingsAddress: env.VITE_SETTINGS_ADDRESS,
    explorerTxUrl: env.VITE_EXPLORER_TX_URL,
  };
}

/**
 * Load the configuration: Vite env first, then the optional public
 * `/creditizi.config.json` for the Settings reference.
 */
export async function loadConfig(env: Record<string, string | undefined>): Promise<AppConfig> {
  const fromEnv = rawFromViteEnv(env);
  let fromJson: RawConfig = {};
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}creditizi.config.json`, { headers: { accept: "application/json" } });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.includes("json")) fromJson = rawFromJson(await res.json());
  } catch {
    // No public config file: env only.
  }
  let stored: string | null = null;
  try {
    stored = globalThis.localStorage?.getItem(BROWSER_PROVIDER_KEY) ?? null;
  } catch {
    // Storage disabled: no browser key.
  }
  return parseConfig(withBrowserKey(mergeRaw(fromEnv, fromJson), stored));
}
