import {
  BlockfrostProvider,
  BrowserWallet,
  KoiosProvider,
  networkConfig,
  scriptAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import {
  CreditLineContract,
  type CreditProvider,
  paymentKeyHash,
  type SettingsRef,
} from "creditizi-off-chain";

import type { AppConfig } from "./config";

/** Build the Mesh provider from the configured key. Null when none is set. */
export function createProvider(config: AppConfig): CreditProvider | null {
  const p = config.provider;
  if (p === null) return null;
  if (p.kind === "blockfrost") return new BlockfrostProvider(p.projectId);
  // Without a token Koios serves its public, rate-limited tier.
  return p.token ? new KoiosProvider(config.network, p.token) : new KoiosProvider(config.network);
}

/** The Settings reference: policy and token name come from config. */
export function settingsRefOf(config: AppConfig): SettingsRef | null {
  const s = config.settings;
  if (s === null) return null;
  const networkId = networkConfig(config.network).networkId;
  return {
    policyId: s.policyId,
    tokenName: s.tokenName,
    address: s.address ?? serializeAddressObj(scriptAddress(s.policyId), networkId),
  };
}

export type InstalledWallet = { id: string; name: string; icon: string };

export function installedWallets(): InstalledWallet[] {
  return BrowserWallet.getInstalledWallets().map((w) => ({ id: w.id, name: w.name, icon: w.icon }));
}

export type Connected = {
  wallet: BrowserWallet;
  name: string;
  address: string;
  keyHash: string;
  networkId: number;
};

/** Connect a CIP-30 wallet by id and read its change address and key hash. */
export async function connectWallet(id: string, name: string): Promise<Connected> {
  const wallet = await BrowserWallet.enable(id);
  const networkId = await wallet.getNetworkId();
  const address = await wallet.getChangeAddress();
  return { wallet, name, address, keyHash: paymentKeyHash(address), networkId };
}

export function makeContract(
  config: AppConfig,
  provider: CreditProvider,
  settings: SettingsRef,
  wallet: BrowserWallet,
): CreditLineContract {
  // The raw CIP-30 API of the wallet is what the builders take as payer.
  return new CreditLineContract({
    provider,
    network: config.network,
    wallet: wallet.walletInstance,
    settings,
  });
}
