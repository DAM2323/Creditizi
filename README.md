# Creditizi

Easy credit between suppliers and merchants, on Cardano.

A supplier opens a merchandise credit line for a merchant. The merchant locks collateral, the supplier releases the credit in tranches, and the merchant repays on a minimum schedule. Every repayment is split in the same transaction between the supplier and the protocol treasury. If the merchant falls behind, the supplier claims collateral up to what is owed and the rest goes back to the merchant. Each line is an independent UTxO identified by its own one-shot token, so lines never contend with each other.

- **Network:** Cardano preprod (test network, tADA only).
- **Live demo (preprod):** https://dam2323.github.io/Creditizi/ (needs a **free Koios token**, see *Try it*).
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

In the frontend, closing a completed line mints the receipt by default: the merchant's Close button reads "Close and mint receipt", with a checkbox to untick for a plain Close. A line that was repaid but not completed (for example 1 of 3 tranches released) can only be closed plainly, because the validator mints a receipt only when every tranche was released and fully repaid; the app says so next to the Close button. To earn a receipt, the supplier must release every tranche and the merchant must repay them all before closing. Closing earlier ends the line for good and gives up its receipt.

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

1. Get a **free Koios token** for preprod at https://koios.rest (sign up, free plan). The keyless Koios public plan blocks web browsers, so the live demo cannot read the chain without a token.
2. Open https://dam2323.github.io/Creditizi/ and paste the token in the field of the "Chain provider unreachable" banner. It is stored only in your browser (`localStorage`) and sent only to `https://preprod.koios.rest/api/v1` as an `Authorization: Bearer` header. If you already have a Blockfrost preprod project id, the same field accepts it.
3. Connect a CIP-30 wallet (Lace or Eternl) set to **preprod** and funded with tADA from the Cardano testnet faucet. Use one wallet as the supplier and a second wallet as the merchant.

### Run the frontend locally

Requirements: Node.js 22, [Aiken](https://aiken-lang.org) v1.1.24 and [just](https://just.systems) 1.37 or later.

```bash
just build
```

Create `frontend/.env.local` (gitignored) with:

```
VITE_CARDANO_NETWORK=preprod
VITE_KOIOS_API_KEY=<your free Koios preprod token>
VITE_SETTINGS_POLICY_ID=2ea27fd798ad03854487dc23172b8f78417c7aad90e7499a8672ddba
VITE_SETTINGS_TOKEN_NAME=73657474696e6773
```

```bash
just frontend
```

Then open http://localhost:5173. With `VITE_KOIOS_PUBLIC=true` instead of a token the app also starts, but the browser is blocked and you paste the token in the page as in the live demo.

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

The live demo and the example configuration use the **Koios public tier** (`KOIOS_PUBLIC=true` / `VITE_KOIOS_PUBLIC=true`). It needs no API key but is rate limited and has no availability guarantee, so requests can fail under load. Retry after a few seconds. For anything beyond a demo, use your own Koios token (or an existing Blockfrost key).

From a web page the public tier is not usable: in our tests its preflight answers carry CORS headers but its actual responses do not, so the browser blocks every call. The command line is not affected. A free Koios token (https://koios.rest) is sent as `Authorization: Bearer <token>`, which the Koios preflight allows. The frontend probes Koios on load; when it cannot reach it, it says why, retries automatically (5, 10, 20, 40, then every 60 seconds) and offers a field to paste a Koios token, or a Blockfrost preprod project id for those who already have one (Blockfrost no longer accepts new accounts). The key is stored only in your browser (`localStorage`), sent only to that provider, and used only when the build has no provider key of its own.

Any `VITE_*` value, including a provider key, is bundled into the page and visible to anyone who loads it. Use only preprod keys and never publish a build made with a private key.

## Preprod deployment

Final deployment on preprod. The `credit_line` script is the validator built from this repository, applied to the Settings reference below; its hash is the policy ID in the table.

| Item | Value |
|---|---|
| `credit_line` script address | `addr_test1wpzde49muc538aywamdvrqznyu0htn8jm4q7vmg04qjcftgctvzwx` |
| Line and receipt token policy ID (same as the script hash) | `44dcd4bbe62913f48eeedac18053271f75ccf2dd41e66d0fa82584ad` |
| Settings policy ID | `2ea27fd798ad03854487dc23172b8f78417c7aad90e7499a8672ddba` |
| Settings token name | `73657474696e6773` (`settings`) |
| Settings address | `addr_test1wqh2yl7hnzks8p2yslwzx9et3auyzlr64kgwwjv6seedmwsmm6clx` |
| Protocol fee | 50 bps on every repayment |
| Treasury | `addr_test1qz3s3wecn9rns82qq8exgtpw4eplzevwm4n8wvc5leevj26l4wh2re4dlhp6vwudthy0f8qfqrejhcnh4q2nawgjqjjqnkjq38` |

**The treasury is a throwaway preprod wallet** controlled by the team for this demo. The same wallet controls the Settings instance (the trusted administrator) and acted as the supplier in the rehearsal below. It holds only test ada and would be replaced by a dedicated treasury and administrator on any real network.

Rehearsal of the full lifecycle on the final deployment, every transaction confirmed on preprod:

| Step | Transaction |
|---|---|
| Settings deployment (50 bps, treasury: deployer wallet) | [`3aad0c36...753cd55c`](https://preprod.cexplorer.io/tx/3aad0c36717fbe91154703744c9bdbcd5d2ddffb72203624d2796ad5753cd55c) |
| Line A: open (100 tADA tranche, 1 tranche, 50% collateral) | [`56c5e3ab...b3ec79f3`](https://preprod.cexplorer.io/tx/56c5e3ab20dd9614638fa99067990a2f021d57151cac92f575e6c288b3ec79f3) |
| Line A: accept | [`0d917d9b...a11a36dd`](https://preprod.cexplorer.io/tx/0d917d9bebcccf2dab45f0a5ab2f191199d70bc7dd4ba0258a1fbe8ea11a36dd) |
| Line A: release | [`f3d5ff23...8c5fffa4`](https://preprod.cexplorer.io/tx/f3d5ff2314792653909df241b05f62415122feabfa7beb68ac93abb68c5fffa4) |
| Line A: repay 1 (50 tADA) | [`cabebd00...38f315db`](https://preprod.cexplorer.io/tx/cabebd008a0d3d25de6c3472425d9ce47792a7998306cddcb26c177438f315db) |
| Line A: repay 2 (50 tADA) | [`104fbaaa...36c3c9f6`](https://preprod.cexplorer.io/tx/104fbaaa130d7bbf3f96f99933db564be2e41952c37944f9cca27d5136c3c9f6) |
| Line A: close with receipt (burns the line token, mints the receipt) | [`327f2150...91b113a2`](https://preprod.cexplorer.io/tx/327f2150aa0b443121b6817dd95edfb9e7d5416566aed261ace0d7e391b113a2) |
| Line B: open (same terms) | [`3e3c4333...0ed63d94`](https://preprod.cexplorer.io/tx/3e3c4333080bac6e116b89cc6596e59c2491884ccccb006897b5fe290ed63d94) |
| Line B: accept | [`4f01f8d2...96db35b5`](https://preprod.cexplorer.io/tx/4f01f8d2bb0a207fd4fa1a12d64b84b2340ccc85758ed7adb81953ac96db35b5) |
| Line B: release | [`eb7a9976...e7f2b6e5`](https://preprod.cexplorer.io/tx/eb7a997621181450a09b424d4198715d2c8ef2d59f59566f9a7e157de7f2b6e5) |
| Line B: repay 1 | [`b39d12b6...07b5c0cd`](https://preprod.cexplorer.io/tx/b39d12b66f155da3a9e8de137ba4573489faecc2bc6c9a67457d1c0107b5c0cd) |
| Line B: repay 2 | [`72584f1f...faa8920a`](https://preprod.cexplorer.io/tx/72584f1fbd252aec0d01eb4f28d7e5141a1ce67c6fd4ceab0b218369faa8920a) |
| Line B: plain close (no receipt) | [`136df1ec...93db4f72`](https://preprod.cexplorer.io/tx/136df1ec67ed4a78e72a3f186e48c0af1b195b8088a38b510a9ea75393db4f72) |
| Line C: open at 45% collateral, using line A's receipt as reference input | [`3d4f9ab4...be4191b3`](https://preprod.cexplorer.io/tx/3d4f9ab47634504420c3fb269c982181055fe3c70e0dde414b650237be4191b3) |
| Line C: cancel | [`97f1a14a...e10ddd12`](https://preprod.cexplorer.io/tx/97f1a14a9d8d3867ca634fbc78888efd310b00919c59826ca8dcc35de10ddd12) |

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
