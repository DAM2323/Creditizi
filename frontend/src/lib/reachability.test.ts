import { describe, expect, it } from "vitest";

import { parseConfig, withBrowserKey } from "./config";
import { isBlockfrostProjectId, koiosBaseUrl, probeKoios, retryDelaySeconds, usesKoiosPublic } from "./reachability";

const SETTINGS = {
  settingsPolicyId: "2ea27fd798ad03854487dc23172b8f78417c7aad90e7499a8672ddba",
  settingsTokenName: "73657474696e6773",
};
const BF_KEY = "preprod" + "a".repeat(32);

function fakeFetch(impl: () => Promise<Response>): typeof fetch {
  return (() => impl()) as unknown as typeof fetch;
}

describe("probeKoios", () => {
  it("reports a blocked or failed request as unreachable", async () => {
    // A browser CORS block surfaces as a thrown TypeError from fetch.
    const r = await probeKoios("preprod", fakeFetch(() => Promise.reject(new TypeError("Failed to fetch"))));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/could not reach the Koios public API/);
  });

  it("reports the rate limit", async () => {
    const r = await probeKoios("preprod", fakeFetch(() => Promise.resolve(new Response("", { status: 429 }))));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/429/) });
  });

  it("reports other HTTP errors", async () => {
    const r = await probeKoios("preprod", fakeFetch(() => Promise.resolve(new Response("", { status: 503 }))));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/503/) });
  });

  it("is ok when the tip answers", async () => {
    let url = "";
    const f = ((u: string) => {
      url = u;
      return Promise.resolve(new Response("[]", { status: 200 }));
    }) as unknown as typeof fetch;
    expect(await probeKoios("preprod", f)).toEqual({ ok: true });
    expect(url).toBe(`${koiosBaseUrl("preprod")}/tip`);
    expect(url).toBe("https://preprod.koios.rest/api/v1/tip");
  });
});

describe("retryDelaySeconds", () => {
  it("backs off and caps at 60 s", () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(retryDelaySeconds)).toEqual([5, 10, 20, 40, 60, 60, 60]);
  });
});

describe("isBlockfrostProjectId", () => {
  it("accepts a project id for the network only", () => {
    expect(isBlockfrostProjectId(BF_KEY, "preprod")).toBe(true);
    expect(isBlockfrostProjectId(` ${BF_KEY} `, "preprod")).toBe(true);
    expect(isBlockfrostProjectId(BF_KEY, "preview")).toBe(false);
    expect(isBlockfrostProjectId("preprod123", "preprod")).toBe(false);
    expect(isBlockfrostProjectId("", "preprod")).toBe(false);
  });
});

describe("browser-stored Blockfrost key", () => {
  it("replaces the Koios public tier", () => {
    const pub = parseConfig({ ...SETTINGS, koiosPublic: "true" });
    expect(usesKoiosPublic(pub)).toBe(true);
    const withKey = parseConfig(withBrowserKey({ ...SETTINGS, koiosPublic: "true" }, BF_KEY));
    expect(withKey.provider).toEqual({ kind: "blockfrost", projectId: BF_KEY });
    expect(usesKoiosPublic(withKey)).toBe(false);
  });

  it("never overrides a key set at build time", () => {
    const bf = withBrowserKey({ ...SETTINGS, blockfrostProjectId: "preprodbuild" }, BF_KEY);
    expect(bf.blockfrostProjectId).toBe("preprodbuild");
    const koios = parseConfig(withBrowserKey({ ...SETTINGS, koiosApiKey: "tok" }, BF_KEY));
    expect(koios.provider).toEqual({ kind: "koios", token: "tok" });
    expect(usesKoiosPublic(koios)).toBe(false);
  });

  it("ignores an empty stored value", () => {
    const raw = { ...SETTINGS, koiosPublic: "true" };
    expect(withBrowserKey(raw, null)).toBe(raw);
    expect(withBrowserKey(raw, "  ")).toBe(raw);
  });
});
