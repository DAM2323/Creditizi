# Creditizi pitch (draft)

Source text of `docs/pitch.pdf`. One section per slide.

## 1. Creditizi

Easy credit between suppliers and merchants, on Cardano.

Team: Juan David Porras Aliano

## 2. The problem

- Small merchants restock on credit from their suppliers.
- The supplier carries all the risk: if the merchant does not pay, there is little to recover.
- So suppliers lend less, ask for more guarantees, or do not lend at all.

## 3. The solution

A credit line between one supplier and one merchant, enforced by a smart contract:

- The merchant locks collateral.
- The supplier releases credit in tranches.
- The merchant repays on a minimum schedule, and each repayment is split between supplier and protocol in the same transaction.
- If the merchant falls behind, the supplier claims collateral up to what is owed. The rest returns to the merchant.

## 4. How it works

Open (supplier) → Accept and lock collateral (merchant) → Release tranche (supplier) → Repay installments (merchant) → Close and recover collateral (merchant)

On default: Claim (supplier) takes `min(collateral, outstanding)`.

Each line is its own UTxO with its own one-shot token: no shared state, no contention.

## 5. Safety by design

- Supplier maximum loss per line is fixed at open: one tranche minus the collateral.
- Collateral can never be below 40% of a tranche, enforced in the validator.
- A merchant who has paid can always close alone, without the supplier.
- Protocol settings cannot trap funds: repayments, closing and claims never read them.
- Internal security reviews during development; every finding fixed with a regression test. No third-party audit yet.

## 6. Built on contracts-library

- Linear vesting function: the repayment schedule.
- Settings: protocol fee, treasury and pause switch, read as a reference input.
- One-shot minting pattern from the cardano-init template: the unique line token.
- Stack: Aiken, MeshJS, Yaci DevKit, React.

## 7. Business model

- 0.5% fee on every repayment (rehearsal value; set in Settings, frozen per line).
- No fee on defaults: the protocol earns only when credit is repaid.
- Illustrative scenario (assumptions, not market data): 500 lines, 12 tranches of 1,000 USD per year, 3% defaults → about 29,100 USD per year in fees.
- Later: a fee on registered sales (Layer 2).

## 8. Status

- Live demo on preprod: https://dam2323.github.io/Creditizi/
- Full line lifecycle confirmed on preprod: open, accept, release, two repayments, close.
- Over 200 Aiken unit and property tests, plus end-to-end tests on a local devnet, including attack transactions that must fail.
- Open source: https://github.com/DAM2323/Creditizi

## 9. Roadmap

- Layer 2: merchant history tiers that only lower the collateral ratio, never below 40%.
- Layer 2: sale receipts and customer cashback from the merchant's margin.
- Layer 3: automatic repayment as a share of each registered sale.
- Production: stablecoin lines, mainnet deployment, third-party audit.

## 10. Thank you

Creditizi: credit that suppliers can afford to give.

https://github.com/DAM2323/Creditizi
