// Provider reachability from the browser. The Koios public tier answers
// preflight requests with CORS headers but, as observed, not the requests
// themselves, so a browser blocks every call and Mesh's Koios provider turns
// that into an empty UTxO list ("Settings UTxO not found"). We probe the
// provider directly to tell "not reachable from this page" apart from
// "not on chain", and retry with backoff.

import type { AppConfig } from "./config";

export type Reachability = { ok: true } | { ok: false; reason: string };

/** Koios base URL for a network, as Mesh's KoiosProvider builds it. */
export function koiosBaseUrl(network: string): string {
  return `https://${network}.koios.rest/api/v1`;
}

/** True when the app talks to the Koios public tier (no key). */
export function usesKoiosPublic(config: AppConfig): boolean {
  return config.provider?.kind === "koios" && !config.provider.token;
}

/**
 * Probe Koios with a plain GET of the chain tip, a request that needs no
 * preflight. A thrown fetch error is what a browser reports for a CORS block or a
 * dropped connection; a 429 is the public tier's rate limit.
 */
export async function probeKoios(
  network: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Reachability> {
  try {
    const res = await fetchImpl(`${koiosBaseUrl(network)}/tip`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (res.status === 429) {
      return { ok: false, reason: "The Koios public API is rate limiting this page (HTTP 429)." };
    }
    if (!res.ok) return { ok: false, reason: `The Koios public API answered HTTP ${res.status}.` };
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason:
        "The browser could not reach the Koios public API. It blocks web pages (no CORS header on " +
        "its responses) or the connection failed.",
    };
  }
}

/** Seconds to wait before retry number `attempt` (0-based): 5, 10, 20, 40, then 60. */
export function retryDelaySeconds(attempt: number): number {
  return Math.min(60, 5 * 2 ** Math.max(0, attempt));
}

/** localStorage key of a Blockfrost project id the user typed in this browser. */
export const BROWSER_BLOCKFROST_KEY = "creditizi.blockfrostProjectId";

/** A preprod or preview Blockfrost project id, as Blockfrost issues them. */
export function isBlockfrostProjectId(value: string, network: string): boolean {
  return new RegExp(`^${network}[A-Za-z0-9]{32}$`).test(value.trim());
}
