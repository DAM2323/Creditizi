import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// The provider key is read from the process environment (or an untracked
// .env.local) at start-up. The VITE_ names are the documented ones; the
// unprefixed names used by ../off-chain are accepted as a fallback so one
// exported key serves both components. Nothing is written to a file.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here("."), "");
  const pick = (...names: string[]) => names.map((n) => env[n]?.trim()).find(Boolean) ?? "";
  const define = (name: string, value: string) => [
    `import.meta.env.${name}`,
    JSON.stringify(value),
  ];
  return {
    // Relative asset paths, so a build works from any folder or sub-path
    // (a static host, GitHub Pages, or a local static server).
    base: "./",
    // Mesh pulls in a few Node built-ins (crypto, buffer) that browsers lack.
    plugins: [react(), nodePolyfills({ include: ["crypto", "buffer", "stream", "events", "util", "process"], globals: { Buffer: true, process: true, global: true } })],
    // Builders come from the off-chain package sources, so a contract or
    // builder change is picked up without a separate build step.
    resolve: {
      alias: { "creditizi-off-chain": here("../off-chain/src/index.ts") },
      dedupe: ["@meshsdk/core", "@contracts-library/meshjs"],
    },
    define: Object.fromEntries([
      define("VITE_BLOCKFROST_PROJECT_ID", pick("VITE_BLOCKFROST_PROJECT_ID", "BLOCKFROST_PROJECT_ID")),
      define("VITE_KOIOS_API_KEY", pick("VITE_KOIOS_API_KEY", "KOIOS_API_KEY", "KOIOS")),
      define("VITE_CARDANO_NETWORK", pick("VITE_CARDANO_NETWORK", "CARDANO_NETWORK")),
    ]),
    server: { port: 5173, strictPort: false },
    build: { target: "es2022", chunkSizeWarningLimit: 6000 },
    test: { environment: "node", include: ["src/**/*.test.ts"] },
  };
});
