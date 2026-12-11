// Provider reachability from the browser. The Koios public plan answers
// preflight requests with CORS headers but, as observed, not the requests
// themselves, so a browser blocks every call and Mesh's Koios provider turns
// that into an empty UTxO list ("Settings UTxO not found"). We probe Koios
// directly to tell "not reachable from this page" apart from "not on chain",
// retry with backoff, and let the user paste a free Koios token (sent as a
// Bearer header) or an existing Blockfrost project id, kept in their browser.

import type { AppConfig } from "./config";

export type Reachability = { ok: true } | { ok: false; reason: string };

/** Where users generate a free Koios token. */
export const KOIOS_SIGNUP_URL = "https://koios.rest";

/** Koios base URL for a network, as Mesh's KoiosProvider builds it. */
export function koiosBaseUrl(network: string): string {
  return `https://${network}.koios.rest/api/v1`;
}

/** The Koios token the app uses, or null when it is not on Koios. */
export function koiosTokenOf(config: AppConfig): string | null | undefined {
  if (config.provider?.kind !== "koios") return undefined;
  return config.provider.token ?? null;
}

/** True when the app talks to the Koios public plan (no token). */
export function usesKoiosPublic(config: AppConfig): boolean {
  return koiosTokenOf(config) === null;
}

/**
 * Probe Koios with a GET of the chain tip, with the token as a Bearer header
 * when there is one, as the app's own requests carry it. A thrown fetch error
 * is what a browser reports for a CORS block or a dropped connection.
 */
export async function probeKoios(
  network: string,
  token: string | null = null,
  fetchImpl: typeof fetch = fetch,
): Promise<Reachability> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const res = await fetchImpl(`${koiosBaseUrl(network)}/tip`, { method: "GET", headers });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, reason: `Koios rejected the token (HTTP ${res.status}). Check that it is a valid ${network} token.` };
    }
    if (res.status === 429) {
      return { ok: false, reason: "Koios is rate limiting this page (HTTP 429)." };
    }
    if (!res.ok) return { ok: false, reason: `Koios answered HTTP ${res.status}.` };
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: token
        ? `Koios did not answer this page with your token. Check that it is a valid ${network} token and not expired.`
        : "The Koios public plan blocks web browsers (its responses carry no CORS header), so this page " +
          "cannot read the chain without a token.",
    };
  }
}

/** Seconds to wait before retry number `attempt` (0-based): 5, 10, 20, 40, then 60. */
export function retryDelaySeconds(attempt: number): number {
  return Math.min(60, 5 * 2 ** Math.max(0, attempt));
}

/** localStorage key of the provider key the user pasted in this browser. */
export const BROWSER_PROVIDER_KEY = "creditizi.providerKey";

/** A preprod or preview Blockfrost project id, as Blockfrost issues them. */
export function isBlockfrostProjectId(value: string, network: string): boolean {
  return new RegExp(`^${network}[A-Za-z0-9]{32}$`).test(value.trim());
}

/** A Koios token: a JSON Web Token (three base64url parts). */
export function isKoiosToken(value: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.trim());
}

export type BrowserKey = { kind: "koios"; token: string } | { kind: "blockfrost"; projectId: string };

/** Tell a pasted value apart: a Koios token first, then a Blockfrost id. */
export function classifyBrowserKey(value: string | null | undefined, network: string): BrowserKey | null {
  const v = (value ?? "").trim();
  if (isKoiosToken(v)) return { kind: "koios", token: v };
  if (isBlockfrostProjectId(v, network)) return { kind: "blockfrost", projectId: v };
  return null;
}
