# Creditizi pitch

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

- 0.5% fee on every repayment (preprod value; set in Settings, frozen per line).
- No fee on defaults: the protocol earns only when credit is repaid.
- Illustrative scenario (assumptions, not market data): 500 lines, 12 tranches of 1,000 USD per year, 3% defaults → about 29,100 USD per year in fees.
- Later: a fee on registered sales (Layer 2).

## 8. Status

- Live demo on preprod: https://dam2323.github.io/Creditizi/
- Final deployment on preprod with the full lifecycle confirmed: open, accept, release, repayments, close with and without a completion receipt, and a line opened at 45% collateral thanks to one receipt.
- Layer 2 history tiers live: 50% collateral for a new merchant, 45% with 1 or 2 receipts, 40% with 3 or more. The 40% floor is enforced in the validator.
- Tested end to end on preprod with a real Lace wallet as the merchant, from Open to a close that minted a completion receipt.
- 288 Aiken unit and property tests for the credit line, plus end-to-end tests on a local devnet, including attack transactions that must fail.

## 9. Known limits

- No third-party audit: the validators had internal security reviews only.
- contracts-library is in beta: pre-release and not audited. Its versions are pinned.
- Colluding pairs can fabricate receipts: a merchant with a friendly supplier can complete real lines to farm receipts, at the cost of the protocol fee on the full volume plus network fees.
- A receipt proves completion, not punctuality.

## 10. Preprod deployment

- credit_line script address: addr_test1wpzde49muc538aywamdvrqznyu0htn8jm4q7vmg04qjcftgctvzwx
- Line and receipt policy ID: 44dcd4bbe62913f48eeedac18053271f75ccf2dd41e66d0fa82584ad
- Settings policy ID: 2ea27fd798ad03854487dc23172b8f78417c7aad90e7499a8672ddba
- Protocol fee: 50 bps. Treasury: a throwaway preprod wallet controlled by the team.
- Open source: https://github.com/DAM2323/Creditizi

## 11. Roadmap

- Layer 2: sale receipts and customer cashback from the merchant's margin.
- Layer 2: punctuality in the merchant history (today a receipt proves completion, not on-time payment).
- Layer 3: automatic repayment as a share of each registered sale.
- Production: stablecoin lines, mainnet deployment, third-party audit.

## 12. Thank you

Creditizi: credit that suppliers can afford to give.

https://github.com/DAM2323/Creditizi
