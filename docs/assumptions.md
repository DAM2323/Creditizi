# Creditizi: revenue model and assumptions

Every number in this document that is not enforced by the contracts is an **assumption**, marked **[A]**. Assumptions are illustrative inputs for planning. They are not market data, not measurements and not commitments. Facts about the contracts are marked **[C]** and can be checked in [design.md](design.md) and the code.

## 1. How the protocol earns

| Source | Status | Rule |
|---|---|---|
| Fee on repayments | Live on preprod | **[C]** Every Repay pays `ceil(amount * fee_bps / 10000)` to the treasury in the same transaction. `fee_bps` and the treasury are copied from Settings when the line opens and frozen for the life of the line. |
| Fee on registered sales | Layer 2, not built | **[A]** A fee in basis points on each sale a customer registers with a merchant. Design sketch in [design.md](design.md), section 8. |

What the protocol does **not** earn from:

- **[C]** Collateral claims on default charge no protocol fee. Seized collateral goes to the supplier in full.
- **[C]** Open, Accept, Release, Close and Cancel charge no protocol fee. Users pay only Cardano network fees.
- **[C]** The protocol never holds user funds: collateral sits in each line's own UTxO, and the treasury only receives fees.

## 2. Contract parameters

| Parameter | Value | Type |
|---|---|---|
| Fee range accepted when deploying Settings | 0 to 1000 bps (0% to 10%) | [C] (off-chain check in the Settings builder) |
| Fee of the preprod deployment | 50 bps (0.5%) | [C] (Settings datum on preprod) |
| Minimum collateral ratio | 50% of one tranche for a new merchant, 45% with 1 or 2 completion receipts, 40% with 3 or more (hard floor) | [C] (validator) |
| Supplier maximum loss per line | `tranche - collateral` | [C] (one tranche outstanding at a time) |
| Tranches per line | 1 to 24 | [C] (validator) |

## 3. Illustrative scenario

All inputs below are assumptions chosen to show how the formula works.

| Input | Value | Type |
|---|---|---|
| Fee on repayments | 50 bps | [A] (same as the preprod deployment) |
| Average tranche | 1,000 USD equivalent, in a stablecoin native token | [A] |
| Tranches released per line per year | 12 (monthly restocking) | [A] |
| Active lines in year 1 | 500 | [A] |
| Share of released value never repaid (defaults) | 3% | [A] |

Formula:

```
repaid volume  = lines * tranches_per_year * average_tranche * (1 - default_rate)
fee revenue    = repaid volume * fee_bps / 10000
```

Result with the inputs above:

```
repaid volume  = 500 * 12 * 1,000 * 0.97 = 5,820,000 USD
fee revenue    = 5,820,000 * 0.005       =    29,100 USD per year
```

Sensitivity (fee revenue per year, same inputs except the ones shown):

| Active lines | 25 bps | 50 bps | 100 bps |
|---|---|---|---|
| 100 | 2,910 | 5,820 | 11,640 |
| 500 | 14,550 | 29,100 | 58,200 |
| 2,000 | 58,200 | 116,400 | 232,800 |

### Layer 2 sale fee (not built)

| Input | Value | Type |
|---|---|---|
| Merchants that register sales | 30% of active lines | [A] |
| Registered sales per merchant per month | 5,000 USD | [A] |
| Sale fee | 10 bps | [A] |

```
sale fee revenue = 500 * 0.30 * 5,000 * 12 * 0.001 = 9,000 USD per year
```

## 4. Supplier economics

For a supplier, the worst case on one line is fixed at Open: with a 1,000 USD tranche and the 50% minimum for a new merchant, the maximum loss is 500 USD. At the 40% floor (a merchant with 3 or more receipts) it is 600 USD. **[C]**

The supplier's income is its own margin on the merchandise, which Creditizi does not see or charge. **[A]** Suppliers use Creditizi when the reduced risk of selling on credit outweighs the protocol fee.

## 5. Other assumptions

- **[A]** Suppliers and merchants agree on terms off-chain first; Creditizi enforces them once the line is open. It does not score merchants or verify identity in the core.
- **[A]** Production lines would use a stablecoin native token. The validator supports any native token or ada **[C]**; the demo and the frontend use tADA only.
- **[A]** The Settings administrator is trusted and changes the fee rarely. A change applies only to new lines **[C]**.
- **[A]** Network fees stay small relative to tranche sizes. Each transition is one transaction paid by whoever submits it.
- **[A]** The demo relies on the free Koios plan with a token (the keyless public plan is blocked in browsers), which is rate limited. A production deployment would use a paid provider.
