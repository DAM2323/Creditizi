import {
  createWalletFromEnv,
  DEPLOYMENT_FILE,
  type GiftCardEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
} from "./node.js";
import { hasBundledBlueprint } from "./contract.js";
import { CreditLineContract, type LineView, tierMinBps } from "./creditLine.js";
import { CreditSettings, launchCreditSettings } from "./creditSettings.js";

// Credit line commands of the CLI (see cli.ts). Configuration comes from
// environment variables only: MNEMONIC, one provider key (BLOCKFROST_PROJECT_ID
// or KOIOS_API_KEY) and CARDANO_NETWORK. Nothing secret is written to a file;
// settings.json holds public chain data only (a seed UTxO and a key hash).

export const CREDIT_COMMANDS = [
  "credit-settings-init",
  "line-open",
  "line-show",
  "line-accept",
  "line-cancel",
  "line-release",
  "line-repay",
  "line-close",
  "line-claim",
  "line-close-receipt",
  "receipts",
] as const;

export const CREDIT_USAGE = `Credit line commands (env: MNEMONIC, BLOCKFROST_PROJECT_ID or KOIOS_API_KEY, CARDANO_NETWORK):
  credit-settings-init <feeBps> <treasuryAddress> [applyDelayMs]
  line-open <merchantAddress> <trancheLovelace> <trancheCount> <termMs> <installments> <collateralBps>
  line-show [lineId]
  line-accept | line-cancel | line-release | line-close | line-claim <lineId>
  line-close-receipt <lineId>   close a completed line and mint its receipt
  line-repay <lineId> <amount>
  receipts <merchantAddress> [trancheLovelace]   list the merchant's valid receipts and its collateral tier
Collateral tiers for line-open: 5000 bps with no receipt, 4500 with 1 or 2, 4000 with 3 or more
(receipts are found and attached automatically).`;

function requireEnv(): GiftCardEnv {
  if (!hasBundledBlueprint()) {
    throw new Error("No blueprint bundled. Build on-chain first: just -f ../on-chain/Justfile build");
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(`Missing required configuration: ${env.missing.join(", ")}. See .env.example.`);
  }
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Deploy one: npx tsx src/cli.ts credit-settings-init <feeBps> <treasury>`,
    );
  }
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const settings = new CreditSettings({ provider, wallet, network, deployment });
  const contract = new CreditLineContract({ provider, network, wallet, settings: settings.ref });
  return { contract, provider, wallet, settings };
}

function describeLine(l: LineView): string {
  const d = l.datum;
  return [
    `line ${d.lineId}`,
    `  asset ${l.assetUnit}, tranche ${d.trancheAmount} x ${d.trancheCount}, collateral ${d.collateral}`,
    `  released ${d.released}, repaid ${d.repaid}, tranche start ${d.trancheStart}`,
  ].join("\n");
}

export async function runCreditCommand(command: string, args: string[]): Promise<void> {
  if (command === "credit-settings-init") {
    const [fee, treasury, delay] = args;
    if (fee === undefined || treasury === undefined) throw new Error(CREDIT_USAGE);
    const env = requireEnv();
    const { wallet, provider } = await createWalletFromEnv(env);
    const address = await wallet.getChangeAddress();
    await topupOnDevnet(provider, address, "10000");
    const { built, deployment } = await launchCreditSettings({
      provider,
      wallet,
      network: await resolveNetwork(env, provider),
      params: { feeBps: Number(fee), treasury, paused: false },
      applyDelay: Number(delay ?? "0"),
    });
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, address);
    saveDeployment(deployment);
    console.log(`Settings deployed. tx: ${built.txHash} (saved to ${DEPLOYMENT_FILE})`);
    return;
  }

  const { contract, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();
  const lineOf = async (id: string | undefined): Promise<LineView> => {
    if (id === undefined) throw new Error(CREDIT_USAGE);
    const line = await contract.getLine(id);
    if (line === undefined) throw new Error(`Line ${id} not found at ${contract.scripts.address}`);
    return line;
  };
  const submit = async (label: string, built: { sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }) => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, address);
    console.log(`${label}. tx: ${built.txHash}`);
  };

  switch (command) {
    case "line-open": {
      const [merchant, amount, count, term, installments, bps] = args;
      if (bps === undefined) throw new Error(CREDIT_USAGE);
      const opened = await contract.open({
        merchantAddress: merchant!,
        trancheAmount: BigInt(amount!),
        trancheCount: Number(count),
        termMs: Number(term),
        installments: Number(installments),
        collateralBps: Number(bps),
      });
      const used = opened.receipts.length === 0 ? "" : `, ${opened.receipts.length} receipt(s) attached`;
      await submit(`Line opened, id ${opened.lineId}${used}`, opened.built);
      return;
    }
    case "line-show": {
      if (args[0] !== undefined) console.log(describeLine(await lineOf(args[0])));
      else for (const l of await contract.listLines()) console.log(describeLine(l));
      return;
    }
    case "line-accept":
      return submit("Accepted", await contract.accept(await lineOf(args[0])));
    case "line-cancel":
      return submit("Cancelled", await contract.cancel(await lineOf(args[0])));
    case "line-release":
      return submit("Tranche released", (await contract.release(await lineOf(args[0]))).built);
    case "line-repay":
      if (args[1] === undefined) throw new Error(CREDIT_USAGE);
      return submit("Repaid", await contract.repay(await lineOf(args[0]), BigInt(args[1])));
    case "line-close":
      return submit("Closed", await contract.close(await lineOf(args[0])));
    case "line-close-receipt":
      return submit("Closed with receipt", await contract.closeWithReceipt(await lineOf(args[0])));
    case "receipts": {
      if (args[0] === undefined) throw new Error(CREDIT_USAGE);
      // A receipt only counts on-chain when its volume covers the new tranche.
      const tranche = args[1] === undefined ? undefined : BigInt(args[1]);
      const found = await contract.listReceipts({ merchant: args[0], ...(tranche === undefined ? {} : { minVolume: tranche }) });
      const counted = Math.min(found.length, 3);
      const scope = tranche === undefined ? "any tranche up to the smallest receipt volume" : `a tranche of ${tranche} lovelace`;
      console.log(`${found.length} valid receipt(s) (ada lines); minimum collateral for ${scope}: ${tierMinBps(counted)} bps`);
      for (const r of found) {
        console.log(`  line ${r.lineId}\n    supplier ${r.supplier}, volume ${r.datum.volume}, asset ${r.assetUnit}`);
      }
      return;
    }
    case "line-claim":
      return submit("Claimed", await contract.claim(await lineOf(args[0])));
    default:
      throw new Error(`Unknown command "${command}".\n${CREDIT_USAGE}`);
  }
}
