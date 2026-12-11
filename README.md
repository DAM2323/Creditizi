# Creditizi

Easy credit between suppliers and merchants, on Cardano.

A supplier opens a merchandise credit line for a merchant. The merchant locks collateral, the supplier releases the credit in tranches, and the merchant repays on a minimum schedule. Every repayment is split in the same transaction between the supplier and the protocol treasury. If the merchant falls behind, the supplier claims collateral up to what is owed and the rest goes back to the merchant. Each line is an independent UTxO identified by its own one-shot token, so lines never contend with each other.

- **Network:** Cardano preprod (test network, tADA only).
- **Live demo (preprod):** https://dam2323.github.io/Creditizi/
- **Status:** hackathon build. Smart contracts are not audited by a third party.

## Team

- Juan David Porras Aliano

## How it works

| Step | Who | What happens on-chain |
|---|---|---|
| Open | Supplier | Mints the line token and creates the line UTxO with the terms: tranche amount, number of tranches, term, installments, collateral ratio. Fee and treasury are copied from Settings and frozen for the life of the line. |
| Accept | Merchant | Locks the collateral `C = ceil(tranche * collateral_bps / 10000)` in the line. |
| Release | Supplier | Pays one tranche to the merchant. Only one tranche can be outstanding at a time. |
| Repay | Merchant (or anyone) | Pays at least one installment. The fee goes to the treasury and the rest to the supplier in the same transaction. |
| Close | Merchant | When every released tranche is fully repaid, the merchant takes back the collateral without the supplier's signature. |
| Close with receipt (optional) | Merchant | Same as Close, allowed only when every tranche was released and fully repaid. It also mints one receipt of completion, locked forever at the script address. |
| Claim | Supplier | If a schedule checkpoint is missed, the supplier takes `min(collateral, outstanding)`. Everything else returns to the merchant. No protocol fee is charged on claims. |
| Cancel | Supplier | Ends a line the merchant never accepted. |

Key guarantees, all enforced in the validator:

- **Bounded supplier loss:** at most one tranche is outstanding, so the supplier's maximum loss per line is `tranche - collateral`.
- **Collateral floor:** the collateral ratio can never be below 40% (`collateral_bps >= 4000`). A new merchant needs at least 50%; receipts of completed lines lower the minimum (see *Layer 2: history tiers*).
- **Merchant can always exit when paid up:** Close needs neither the supplier nor Settings.
- **Settings cannot trap funds:** only Open and Release read Settings. Repay, Close, Claim and Cancel never do.

The full design, invariants and threat model are in [docs/design.md](docs/design.md) and [on-chain/INVARIANTS.md](on-chain/INVARIANTS.md).

## Trust assumptions

Protocol parameters (fee, treasury address, pause switch) live in a contracts-library Settings instance controlled by a **trusted administrator**. Changes apply only to new credit lines: fee and treasury are frozen per line when it opens, and Settings is never read by repayments, closing or collateral claims, so the administrator cannot trap funds. Pausing blocks only Open and Release.

Design decision: collateral claims on default charge no protocol fee; the protocol earns only on repayments.

## Layer 2: history tiers

A merchant who completes a line (every tranche released and fully repaid) may close it with a **receipt of completion**: a token of the `credit_line` policy, locked forever at the script address with a datum naming the line, merchant, supplier, asset and total volume. The plain Close keeps working and mints nothing.

When a supplier opens a new line, it can pass the merchant's receipts as reference inputs. Receipts of the same merchant and asset with a volume at least the new tranche amount lower the minimum collateral:

| Distinct valid receipts | Minimum collateral |
|---|---|
| 0 | 50% (5000 bps) |
| 1 or 2 | 45% (4500 bps) |
| 3 or more | 40% (4000 bps), the hard floor |

Tiers only lower the minimum. They never change the tranche amount, the number of tranches or any other term, and the supplier can always ask for more collateral. **The minimum for a new merchant rose from 40% to 50%** with this change.

Known limits, accepted by design and not enforced on-chain:

- **Colluding pairs can fabricate receipts.** A merchant with a friendly or self-controlled supplier key can complete real lines to farm receipts. The cost is the protocol fee on the full volume plus network fees, and because a receipt only counts when its volume is at least the new tranche amount, farming cost scales with the size of the line it unlocks.
- **Punctuality is not measured.** A receipt proves only that the line was completed and fully repaid, not that every installment was on time. A late merchant the supplier did not claim against still earns a receipt.

## Try it

### In the browser (no install)

Open https://dam2323.github.io/Creditizi/ with a CIP-30 wallet (Lace or Eternl) set to **preprod** and funded with tADA from the Cardano testnet faucet. Use one wallet as the supplier and a second wallet as the merchant.

### Run the frontend locally

Requirements: Node.js 22, [Aiken](https://aiken-lang.org) v1.1.24 and [just](https://just.systems) 1.37 or later.

```bash
just build
```

Create `frontend/.env.local` (gitignored) with:

```
VITE_CARDANO_NETWORK=preprod
VITE_KOIOS_PUBLIC=true
VITE_SETTINGS_POLICY_ID=7aa279694b7523c327121cb1fdba58ede128321ee002d527faf047a2
VITE_SETTINGS_TOKEN_NAME=73657474696e6773
```

```bash
just frontend
```

Then open http://localhost:5173.

### Build and test

```bash
just build    # on-chain first (writes blueprint/plutus.json), then off-chain
just test     # Aiken unit and property tests, off-chain unit tests, devnet end-to-end tests
just clean    # remove build artifacts
```

Frontend unit tests: `just -f frontend/Justfile test`.

### Command line (preprod)

The off-chain component has a CLI for every transition. It reads a throwaway wallet mnemonic and a provider from the environment (see [off-chain/.env.example](off-chain/.env.example)); nothing is read from files in the repository.

```bash
cd off-chain
npx tsx src/cli.ts credit-settings-init <fee_bps> <treasury_address>
npx tsx src/cli.ts line-open <merchant_address> <tranche_lovelace> <tranches> <term_ms> <installments> <collateral_bps>
npx tsx src/cli.ts line-show <line_id>
npx tsx src/cli.ts line-close-receipt <line_id>
npx tsx src/cli.ts receipts <merchant_address> [tranche_lovelace]
```

`line-open` applies the history tiers: the minimum `<collateral_bps>` is 5000 for a merchant with no receipt, 4500 with 1 or 2 and 4000 with 3 or more. It looks up the merchant's valid receipts and attaches them as reference inputs automatically, and it stops with a clear error when the requested collateral is below the tier minimum. `line-close-receipt` closes a completed line (every tranche released and repaid) and mints its receipt; `receipts` lists a merchant's valid receipts, the supplier that issued each one and the resulting tier (pass the tranche amount to count only the receipts whose volume covers it, as the validator does).

Other commands: `line-accept`, `line-release`, `line-repay`, `line-close`, `line-claim`, `line-cancel`.

## Provider warning: Koios public tier

The live demo and the example configuration use the **Koios public tier** (`KOIOS_PUBLIC=true` / `VITE_KOIOS_PUBLIC=true`). It needs no API key but is rate limited and has no availability guarantee, so requests can fail under load. Retry after a few seconds. For anything beyond a demo, use your own Blockfrost or Koios key.

Any `VITE_*` value, including a provider key, is bundled into the page and visible to anyone who loads it. Use only preprod keys and never publish a build made with a private key.

## Preprod deployment (provisional)

These addresses come from a **rehearsal** deployment on preprod. They are **provisional** and will be replaced by the final deployment. The rehearsal predates Layer 2 history tiers: the current validator has a different script hash, so these addresses change on the next deployment.

| Item | Value |
|---|---|
| `credit_line` script address | `addr_test1wrkdhccrnlgkuxe8pg45a0luvn7vjc86550adr7dpx4q5rqwq7ya0` |
| Line token policy ID (same as the script hash) | `ecdbe3039fd16e1b270a2b4ebffc64fcc960faa51fd68fcd09aa0a0c` |
| Settings policy ID | `7aa279694b7523c327121cb1fdba58ede128321ee002d527faf047a2` |
| Settings token name | `73657474696e6773` (`settings`) |
| Settings address | `addr_test1wpa2y7tffd6j8se8zgwtrld6trk7z2pjrmsq94f8ltcy0gsp7nlg8` |
| Protocol fee | 50 bps on every repayment |

Rehearsal of a full line lifecycle (open, accept, release, two repayments, close), all confirmed on preprod:

| Step | Transaction |
|---|---|
| Settings deployment | [`59d0a4ae...7069074e`](https://preprod.cexplorer.io/tx/59d0a4ae60bb7a207e5d9ead10562a35b73878be5348caf3395df5487069074e) |
| Open | [`22bd623e...ba1b443f`](https://preprod.cexplorer.io/tx/22bd623e5fd1b89b24db74a5c77471e6f17f22619ee307468e196913ba1b443f) |
| Accept | [`3173367e...370894e7`](https://preprod.cexplorer.io/tx/3173367e9c96d3480b5c802eed9b0328775bf4dacd68bc5ad04bf5bb370894e7) |
| Release | [`adb0045e...a2bb30a7`](https://preprod.cexplorer.io/tx/adb0045ef8943edbfca5dea2e320cb712ad4d835d65d160e698bdee6a2bb30a7) |
| Repay 1 | [`48105562...e9e7efdc`](https://preprod.cexplorer.io/tx/481055627a29c3da6f068ead65df0e68e5f14a236bb160cb3466c9b9e9e7efdc) |
| Repay 2 | [`19f8e756...d3600479`](https://preprod.cexplorer.io/tx/19f8e7569c4a26ca7a726cc1fb4329d4b1c7fb32624250f70cc18fa3d3600479) |
| Close | [`4c45ae7c...88af887f`](https://preprod.cexplorer.io/tx/4c45ae7ce2b6e9e87b02e1ff9e2daead3a0c9623e42c2d5c3d7a508088af887f) |

## Repository layout

```
creditizi/
├── on-chain/      # Aiken: credit_line validator, schedule, settings reader, tests
├── off-chain/     # MeshJS (TypeScript): transaction builders, preprod CLI, tests
├── frontend/      # Vite + React: supplier and merchant views, CIP-30 wallets
├── devnet/        # Yaci DevKit: local devnet for end-to-end tests
├── blueprint/     # CIP-57 blueprint (plutus.json is a build artifact)
├── docs/          # Design, revenue assumptions, pitch
└── spec/          # Specification of the template example
```

## Pre-existing and open-source parts

This repository was started from the **files generated by the cardano-init template** ([cardano-init](https://github.com/input-output-hk/cardano-init), `--contracts-library` option, Yaci devnet). The first commit contains them unchanged. They include:

- The project scaffolding: root and component `Justfile`s, `AGENTS.md` and its companion config file, `.gitignore`, `.env`, `blueprint/.gitkeep` and the template README (since rewritten).
- The worked example from the template: the `gift_card` validator (`on-chain/validators/giftcard.ak`, `on-chain/lib/helpers.ak`, `on-chain/lib/protocol_settings.ak`), its off-chain code (`off-chain/src/contract.ts`, `off-chain/src/settings.ts` and their tests), and the `spec/` folder. They are kept as reference and are not part of Creditizi's logic. The one-shot minting pattern of the line token follows the gift card policy.
- The off-chain plumbing: `off-chain/src/cli.ts`, `off-chain/src/node.ts`, `off-chain/src/index.ts`, `off-chain/scripts/bundle-blueprint.mjs`. These were extended (provider options and the credit line commands).
- The devnet component (`devnet/`), unchanged.

Open-source libraries used:

| Library | Use |
|---|---|
| [contracts-library-aiken](https://github.com/input-output-hk/contracts-library) v0.1.0 | Linear vesting function for the repayment schedule; Settings reader. Pre-release, not audited. |
| [@contracts-library/meshjs](https://www.npmjs.com/package/@contracts-library/meshjs) 0.2.0 | Precompiled Settings validator and its deployment. Pre-release, not audited. |
| [Aiken stdlib](https://github.com/aiken-lang/stdlib) v4.0.0 | On-chain standard library. |
| [MeshJS](https://meshjs.dev) 2.0 | Transaction building and CIP-30 wallets. |
| [Yaci DevKit](https://devkit.yaci.xyz) | Local devnet. |
| React, Vite, Vitest | Frontend and tests. |

Everything else (the `credit_line` validator and its libraries under `on-chain/lib/creditizi/`, the credit line builders and CLI, the frontend, the devnet end-to-end tests and the docs) was written for Creditizi during the hackathon.

## License

Apache-2.0, as declared in `on-chain/aiken.toml`.
