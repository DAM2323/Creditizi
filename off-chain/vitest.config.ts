import { defineConfig } from "vitest/config";

// The devnet integration tests share one faucet and one chain, so test files
// run one after another. The unit tests are fast either way.
export default defineConfig({
  test: { fileParallelism: false },
});
