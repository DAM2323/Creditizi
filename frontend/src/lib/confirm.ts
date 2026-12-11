// Wait after a submit until the chain and the wallet both know the new
// transaction. A wallet that has not yet seen it still offers the UTxOs that
// transaction spent; a next transaction built on them is refused by the ledger
// (BadInputsUTxO), as found on preprod with Lace.

export type Sleep = (ms: number) => Promise<void>;

const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll `check` until it is true or `timeoutMs` passes. Errors in `check` count as false. */
export async function waitFor(
  check: () => Promise<boolean>,
  { timeoutMs, pollMs }: { timeoutMs: number; pollMs: number },
  sleep: Sleep = realSleep,
): Promise<boolean> {
  for (let waited = 0; ; waited += pollMs) {
    try {
      if (await check()) return true;
    } catch {
      // Not ready yet.
    }
    if (waited >= timeoutMs) return false;
    await sleep(pollMs);
  }
}

/** True when the wallet's UTxOs include an output of `txHash` (its change). */
export function holdsOutputOf(utxos: { input: { txHash: string } }[], txHash: string): boolean {
  return utxos.some((u) => u.input.txHash === txHash);
}
