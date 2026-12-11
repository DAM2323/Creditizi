import { describe, expect, it } from "vitest";

import { parseConfig, withBrowserKey } from "./config";
import {
  classifyBrowserKey,
  isBlockfrostProjectId,
  isKoiosToken,
  koiosBaseUrl,
  koiosTokenOf,
  probeKoios,
  retryDelaySeconds,
  usesKoiosPublic,
} from "./reachability";

const SETTINGS = {
  settingsPolicyId: "2ea27fd798ad03854487dc23172b8f78417c7aad90e7499a8672ddba",
  settingsTokenName: "73657474696e6773",
};
const BF_KEY = "preprod" + "a".repeat(32);
// Shape of a Koios token (a JWT); not a real one.
const KOIOS_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhZGRyIjoidGVzdCJ9.c2lnbmF0dXJlLXBsYWNlaG9sZGVy";

function fakeFetch(impl: () => Promise<Response>): typeof fetch {
  return (() => impl()) as unknown as typeof fetch;
}

describe("probeKoios", () => {
  it("reports a blocked or failed request as unreachable", async () => {
    // A browser CORS block surfaces as a thrown TypeError from fetch.
    const r = await probeKoios("preprod", null, fakeFetch(() => Promise.reject(new TypeError("Failed to fetch"))));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/public plan blocks web browsers/);
  });

  it("blames the token when a request with a token fails", async () => {
    const r = await probeKoios("preprod", KOIOS_TOKEN, fakeFetch(() => Promise.reject(new TypeError("Failed to fetch"))));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/with your token/) });
  });

  it("reports a rejected token", async () => {
    const r = await probeKoios("preprod", KOIOS_TOKEN, fakeFetch(() => Promise.resolve(new Response("", { status: 401 }))));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/rejected the token/) });
  });

  it("sends the token as a Bearer header to the preprod API", async () => {
    let url = "";
    let auth: string | undefined;
    const f = ((u: string, init?: RequestInit) => {
      url = u;
      auth = (init?.headers as Record<string, string>).authorization;
      return Promise.resolve(new Response("[]", { status: 200 }));
    }) as unknown as typeof fetch;
    expect(await probeKoios("preprod", KOIOS_TOKEN, f)).toEqual({ ok: true });
    expect(url).toBe("https://preprod.koios.rest/api/v1/tip");
    expect(auth).toBe(`Bearer ${KOIOS_TOKEN}`);
  });

  it("sends no Authorization header on the public plan", async () => {
    let headers: Record<string, string> = {};
    const f = ((_u: string, init?: RequestInit) => {
      headers = init?.headers as Record<string, string>;
      return Promise.resolve(new Response("[]", { status: 200 }));
    }) as unknown as typeof fetch;
    await probeKoios("preprod", null, f);
    expect(headers.authorization).toBeUndefined();
  });

  it("reports the rate limit", async () => {
    const r = await probeKoios("preprod", null, fakeFetch(() => Promise.resolve(new Response("", { status: 429 }))));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/429/) });
  });

  it("reports other HTTP errors", async () => {
    const r = await probeKoios("preprod", null, fakeFetch(() => Promise.resolve(new Response("", { status: 503 }))));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/503/) });
  });

  it("is ok when the tip answers", async () => {
    let url = "";
    const f = ((u: string) => {
      url = u;
      return Promise.resolve(new Response("[]", { status: 200 }));
    }) as unknown as typeof fetch;
    expect(await probeKoios("preprod", null, f)).toEqual({ ok: true });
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

describe("isKoiosToken and classifyBrowserKey", () => {
  it("accepts a JWT-shaped Koios token", () => {
    expect(isKoiosToken(KOIOS_TOKEN)).toBe(true);
    expect(isKoiosToken(` ${KOIOS_TOKEN}\n`)).toBe(true);
    expect(isKoiosToken("eyJabc")).toBe(false);
    expect(isKoiosToken(BF_KEY)).toBe(false);
  });

  it("tells a Koios token from a Blockfrost id", () => {
    expect(classifyBrowserKey(KOIOS_TOKEN, "preprod")).toEqual({ kind: "koios", token: KOIOS_TOKEN });
    expect(classifyBrowserKey(BF_KEY, "preprod")).toEqual({ kind: "blockfrost", projectId: BF_KEY });
    expect(classifyBrowserKey("hello", "preprod")).toBeNull();
    expect(classifyBrowserKey(null, "preprod")).toBeNull();
  });
});

describe("browser-stored provider key", () => {
  it("a Koios token replaces the public plan and is probed with the token", () => {
    const pub = parseConfig({ ...SETTINGS, koiosPublic: "true" });
    expect(usesKoiosPublic(pub)).toBe(true);
    expect(koiosTokenOf(pub)).toBeNull();
    const withToken = parseConfig(withBrowserKey({ ...SETTINGS, koiosPublic: "true" }, KOIOS_TOKEN));
    expect(withToken.provider).toEqual({ kind: "koios", token: KOIOS_TOKEN });
    expect(usesKoiosPublic(withToken)).toBe(false);
    expect(koiosTokenOf(withToken)).toBe(KOIOS_TOKEN);
  });

  it("an existing Blockfrost id still works as a secondary option", () => {
    const withKey = parseConfig(withBrowserKey({ ...SETTINGS, koiosPublic: "true" }, BF_KEY));
    expect(withKey.provider).toEqual({ kind: "blockfrost", projectId: BF_KEY });
    expect(koiosTokenOf(withKey)).toBeUndefined();
  });

  it("never overrides a key set at build time", () => {
    const bf = withBrowserKey({ ...SETTINGS, blockfrostProjectId: "preprodbuild" }, KOIOS_TOKEN);
    expect(bf.blockfrostProjectId).toBe("preprodbuild");
    expect(bf.koiosApiKey).toBeUndefined();
    const koios = parseConfig(withBrowserKey({ ...SETTINGS, koiosApiKey: "tok" }, BF_KEY));
    expect(koios.provider).toEqual({ kind: "koios", token: "tok" });
  });

  it("ignores an empty or unrecognised stored value", () => {
    const raw = { ...SETTINGS, koiosPublic: "true" };
    expect(withBrowserKey(raw, null)).toBe(raw);
    expect(withBrowserKey(raw, "  ")).toBe(raw);
    expect(withBrowserKey(raw, "not-a-key")).toBe(raw);
  });
});
