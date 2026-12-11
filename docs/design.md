# Creditizi: design

Easy credit between suppliers and merchants.

A supplier opens a merchandise credit line for a merchant. The merchant locks collateral, the supplier releases the credit in tranches, and the merchant repays on a minimum schedule. Every repayment is split in the same transaction between the supplier and the protocol. If the merchant misses the schedule, the supplier claims collateral up to what is owed and the rest goes back to the merchant.

This document covers the core (built first) and the Layer 2 history tiers (section 8.1, implemented). The rest of Layer 2 and Layer 3 are sketched at the end and get their own design pass before implementation.

## 1. Reuse of contracts-library

| Library piece | Version | How Creditizi uses it |
|---|---|---|
| `contracts_library/vesting/linear.vested_quantity` (Linear Vesting) | contracts-library-aiken v0.1.0 (pinned by the cardano-init template) | Computes the minimum amount that must be repaid by each schedule checkpoint. The repayment schedule of a tranche is a linear vesting curve of the tranche amount between its release time and its due time, sampled at installment boundaries. |
| Settings protocol (`settings_typed` validator, `contracts_library/settings/utils.get_settings_datum`) | contracts-library-aiken v0.1.0 + `@contracts-library/meshjs` 0.2.0 | Holds the protocol parameters: fee in basis points, treasury address and a pause switch. Read as a reference input. Changes go through the Settings propose/apply flow, which is timelocked, so the fee cannot be changed instantly. |
| One-shot minting pattern from the template `gift_card` policy | cardano-init template | Same pattern for the unique line token. |

Not reused, with reason: Escrow and Revenue/Payment Splitter are not published in contracts-library at the time of writing (no validator in the repository), so the repayment split is written here. The full Linear Vesting validator is not used as-is because a credit line needs repayments flowing in, not claims flowing out; only its vesting function is reused.

## 2. Actors

- **Supplier**: opens the line, releases tranches, receives repayments, claims collateral on default. Identified by a verification key hash; paid at a fixed address stored in the datum.
- **Merchant**: locks collateral, receives tranches, repays, recovers collateral at the end. Identified by a verification key hash; paid at a fixed address stored in the datum.
- **Protocol**: receives the fee at the treasury address from Settings. Has no power over any line.
- **Anyone**: may submit a repayment on behalf of the merchant.

## 3. On-chain components

One multi-purpose validator `credit_line` (mint + spend share one hash):

- **Policy**: the line token. Policy ID = script hash. Token name = `blake2b_256(cbor(seed OutputReference))`, so it is unique. The same policy mints receipts of completion (section 8.1), named `blake2b_256("creditizi.receipt" ++ line_id)`.
- **Address**: `Script(credit_line hash)` with **no stake credential**. Every line is one UTxO at that address holding exactly one line token. No global shared UTxO. Receipt UTxOs also sit at this address and are never spendable.

Parameters (fixed at compile/apply time, never from datum or redeemer):

- `settings_policy: PolicyId`, `settings_token_name: AssetName` of the deployed Settings instance.

### 3.1 Protocol settings (Settings `current` field)

```
ProtocolSettings { params: Params }     // single field, as settings_typed requires
Params {
  fee_bps: Int,          // 0..=1000
  treasury: Address,     // protocol fee destination
  paused: Bool,          // blocks new exposure only (open, release)
}
```

### 3.2 Line datum (inline)

```
LineDatum {
  line_id: ByteArray,              // line token name
  supplier: VerificationKeyHash,
  supplier_address: Address,
  merchant: VerificationKeyHash,
  merchant_address: Address,
  asset_policy: PolicyId,          // "" for ada (tADA in the demo)
  asset_name: AssetName,
  tranche_amount: Int,             // A > 0
  tranche_count: Int,              // N, 1..=24
  term_ms: Int,                    // time to fully repay one tranche, > 0
  installments: Int,               // m, 1..=12 checkpoints per tranche
  collateral_bps: Int,             // tier minimum..=10000 (5000, 4500 or 4000; hard floor 40%)
  fee_bps: Int,                    // copied from Settings at open, frozen for the line
  treasury: Address,               // copied from Settings at open, frozen for the line
  collateral: Int,                 // locked collateral amount, 0 until accepted
  released: Int,                   // tranches released so far, 0..=N
  tranche_start: Int,              // POSIX ms of current tranche release
  repaid: Int,                     // repaid on the current tranche, 0..=A
  deposit: Int,                    // lovelace the supplier locked at Open, returned to the supplier on exit
}
```

Required collateral: `C = ceil(A * collateral_bps / 10000)`, held in the line asset inside the line UTxO.

Receipt datum (inline, on a receipt UTxO; field order is the on-chain encoding, constructor 0):

```
ReceiptDatum {
  line_id: ByteArray,              // line token name of the completed line
  merchant: VerificationKeyHash,
  supplier: VerificationKeyHash,
  asset_policy: PolicyId,          // "" for ada
  asset_name: AssetName,
  volume: Int,                     // tranche_amount * tranche_count
}
```

### 3.3 Redeemers

Mint: `Open { seed: OutputReference }` (0), `Burn` (1), `MintReceipt` (2).
Spend: `Accept` (0), `Release` (1), `Repay { amount: Int }` (2), `Close` (3), `Claim` (4), `Cancel` (5), `CloseWithReceipt` (6). Numbers are the constructor indexes.

### 3.4 Transitions

| Action | Signer | Preconditions | Effects |
|---|---|---|---|
| Open | supplier | seed spent; Settings not paused; datum well formed (payout addresses use the supplier and merchant keys as payment credential); `fee_bps`, `treasury` equal Settings; `collateral_bps >= tier_min(k)` where `k` = distinct valid receipts among the reference inputs (section 8.1) | mint 1 line token; line output at script address (no stake cred) with token + min ada; `deposit` = that lovelace; `collateral = 0`, `released = 0` |
| Accept | merchant | `collateral = 0` | continuing output adds exactly `C` of the asset; `collateral = C` |
| Cancel | supplier | `collateral = 0` | burn token; supplier gets the whole residual value at `supplier_address` |
| Release | supplier | Settings not paused; `collateral = C`; `released < N`; current tranche settled (`released = 0` or `repaid = A`); bounded validity range | supplier pays `>= A` of the asset to `merchant_address` (output tagged with `line_id`); `released + 1`, `tranche_start = upper bound`, `repaid = 0` |
| Repay | anyone | `released > 0`; `min(A - repaid, A / m) <= amount <= A - repaid` | `fee = ceil(amount * fee_bps / 10000)` to `treasury` and `amount - fee` to `supplier_address`, both tagged with `line_id`; `repaid + amount` |
| Close | merchant | line accepted (`collateral > 0`); every released tranche fully repaid (`released = 0` or `repaid = A`); no supplier signature and no Settings input needed | burn token; supplier gets `deposit` lovelace back; merchant gets everything else (collateral and any top-up) |
| CloseWithReceipt (optional) | merchant | everything Close requires, and the line is fully completed: `released = N` and `repaid = A`; mint redeemer `MintReceipt` | same payouts as Close; burn the line token and mint exactly 1 receipt token in the same transaction; exactly one output holds it, at the line address (no stake cred), with only ada + the receipt and the inline `ReceiptDatum` checked field by field; the merchant funds its min ada |
| Claim | supplier | `released > 0`; `repaid < required(lower bound)` | burn token; `seized = min(collateral, A - repaid)` plus `deposit` lovelace to supplier, with no protocol fee; everything else in the line UTxO to merchant |

Schedule (reusing Linear Vesting):

```
period     = term_ms / m
checkpoint = tranche_start + floor((now - tranche_start) / period) * period
required   = linear.vested_quantity(A, tranche_start, tranche_start + term_ms, checkpoint)
```

`now` is the validity range **lower bound** for Claim, so the transaction is certainly after the checkpoint. The merchant is never in default between checkpoints.

There is **no grace period**: at the exact checkpoint instant the installment is already due, so the merchant must repay in an earlier block, and a Repay and a Claim submitted around a checkpoint race each other. A very short `term_ms` is accepted; the merchant agrees to the terms at Accept, and the frontend shows the schedule before Accept.

Known consequences of the repayment rules:

- With `installments = 1`, partial repayment is impossible: the minimum Repay equals the whole remaining balance.
- Because the fee rounds up, a 1-unit Repay (only possible when the remaining balance is 1 or `A / m <= 1`) can go entirely to the treasury, with 0 to the supplier.

Settings is read only by Open and Release. Accept, Repay, Close, Claim and Cancel never read it, so a pause, a closed Settings instance or a malformed Settings datum cannot trap funds: the merchant can always Close once every released tranche is paid, and the supplier can always Claim on default.

**Design decision: Claim charges no protocol fee.** The protocol earns only on repayments; seized collateral goes to the supplier in full.

### 3.5 Trust assumption: Settings administrator

Whoever controls the Settings instance is a **trusted administrator**. That party can change the fee, the treasury address and the pause switch for new lines (through the library's timelocked propose/apply flow) and can block Open and Release by pausing (or by closing or corrupting Settings). It cannot touch open lines or trap funds: fee and treasury are frozen per line at Open, and Repay, Close, Claim and Cancel never read Settings. Creditizi only reads Settings; the frontend has no propose/apply flow, and the administrator manages Settings with the library tooling.

## 4. Invariants

1. **Bounded supplier loss**: at most one tranche is outstanding at any time, and Release requires collateral `C` locked. Max loss per line = `A - C` (the Open deposit is always returned to the supplier). No field of history can raise `A`, `N` or lower `C` after Open.
2. **Unique line**: exactly one line token per line, minted once from a spent seed, always inside the line UTxO, burned when the line ends.
3. **Datum is immutable except** `collateral`, `released`, `tranche_start`, `repaid`, each changed only by its transition as in 3.4.
4. **Collateral is conserved**: the line UTxO holds at least `collateral` of the asset until Close or Claim. On Close the supplier gets back `deposit` and the merchant everything else; on Claim the supplier gets at most `A - repaid` plus `deposit` and the merchant everything else; on Cancel (no collateral yet) everything goes to the supplier. A line that was never accepted can only end through Cancel.
5. **Repayments are split** in the same transaction: supplier and treasury outputs together cover `amount`, with the treasury share `>= ceil(amount * fee_bps / 10000)`. Each Repay is at least `min(A - repaid, A / m)`.
6. **Fee is frozen per line**: a later Settings change does not affect open lines.
7. **Collateral floor**: `collateral_bps >= 4000` is enforced in the validator, whatever Settings or Layer 2 say. On top of it, Open requires the history tier minimum: 5000 with no valid receipt, 4500 with 1 or 2, 4000 with 3 or more. Tiers only lower the minimum and never change `A`, `N` or any other term.
8. **Merchant can always exit when paid up**: once the line is accepted and every released tranche is fully repaid, the merchant can Close alone, without the supplier and without Settings. The receipt is optional; plain Close never mints one.
9. **Receipts are genuine and locked**: a receipt token is minted only by CloseWithReceipt of a fully completed line, at most one per line, into a single output at the script address with the exact `ReceiptDatum`. It is never minted at Open, Accept, Release, Repay, Claim, Cancel or plain Close, never burned, and a receipt UTxO can never be spent.

## 5. Threat model

| Threat | Mitigation |
|---|---|
| Double satisfaction (one payment counted for two lines or two protocols) | Only one `credit_line` input per transaction; every payment output carries an inline datum equal to `line_id`. |
| Stake credential hijack of locked funds | Continuing output address must equal the spent input address; Open forces no stake credential. |
| Fake or duplicated line token | One-shot policy: seed must be spent, exactly one token minted, token must land in a line output with a valid datum. Spend requires the token in the input and the continuing output. |
| Token dust / UTxO bloat | Continuing output may hold only ada, the line asset and the line token. |
| Malformed or unbounded datum | Every numeric field range checked at Open; payout addresses must use the supplier and merchant keys as payment credential; no lists in the datum. |
| Supplier holds collateral hostage by never releasing | Merchant-only Close whenever every released tranche is fully repaid. |
| Residual value taken by the tx builder | Close and Claim pay the supplier `deposit` (plus `seized` on Claim) and the merchant everything else; Cancel pays the supplier everything. Any lovelace added after Open (Accept, Release or Repay) belongs to the merchant; the builders size the Open deposit for the largest datum so Release never needs a top-up. |
| Fee avoided by tiny repayments | Fee rounds up; minimum Repay is `min(A - repaid, A / m)`. |
| Merchant closes an unaccepted line and takes the supplier deposit | Close requires `collateral > 0`; the deposit is recorded in the datum and always returned to the supplier. |
| Claim delayed by spam repayments | Minimum Repay size makes each delaying Repay cost real repayment. |
| Early collateral claim | Claim uses validity lower bound and the library vesting curve sampled at checkpoints. |
| Release timestamp manipulation | Release requires a bounded validity range (max 1 hour) and uses the upper bound as `tranche_start`, which only favors the merchant. |
| Signature spoofing | All authorization via `extra_signatories`. |
| Min ada failure on exit | Validator checks `>=` on asset amounts; the builder adds ada for min-UTxO. On token lines the min ada of the merchant's exit output comes from the transaction builder's wallet (merchant on Close, supplier on Claim), about 1 to 1.5 ada. |
| Fee manipulation | Fee and treasury copied from the Settings reference input at Open; Settings updates are timelocked by the library. |
| Griefing repayment by third parties | Allowed on purpose: any payment reduces the merchant's debt and pays the supplier. |
| Protocol pause or broken Settings used to trap funds | Only Open and Release read Settings; Close, Claim, Repay and Cancel never do. |
| Fake receipt (other policy, wrong name, other address) | A receipt counts only at the own payment credential, holding exactly one own-policy token named `blake2b_256("creditizi.receipt" ++ datum.line_id)`; the policy mints that name only through CloseWithReceipt. |
| Borrowed or mismatched receipt | It must name the new line's merchant and asset, with `volume >= A`. Receipts of another merchant, another asset or a smaller line are ignored. |
| Same receipt counted twice | Receipts are counted by distinct `line_id`. |
| Receipt minted without completing a line, or twice | CloseWithReceipt requires `released = N` and `repaid = A`; the mint must be exactly `{line_id: -1, receipt: +1}`; every other redeemer rejects any receipt mint. |
| Receipt output used to divert payouts (double satisfaction) | One `credit_line` input per transaction; payouts are tagged outputs at the party addresses, while the receipt sits at the script address with a `ReceiptDatum`, so it cannot count as a payout. |
| Receipt moved, burned or staked to a third party | The receipt output must use the line address (no stake credential), hold only ada + the receipt, and can never be spent. The policy burns (Burn, MintReceipt) only the token of the single spent line input whose inline datum is a `LineDatum` naming it, so a receipt is never burned. |
| Unbounded receipt scan | Reference inputs are scanned once with a cheap credential check first; counting stops at 3 distinct receipts. Non-receipt reference inputs are not capped, but only the Open builder (the signing supplier) chooses them, so a large list only costs that supplier. |
| Receipt farming by a colluding supplier and merchant | Not prevented (accepted limit, section 8.1): costs the protocol fee on the full volume plus network fees, and `volume >= A` makes it scale with the new line. |

## 6. Off-chain and frontend

- MeshJS builders for every transition, reading `blueprint/plutus.json`.
- Settings deployed with `@contracts-library/meshjs` (template command `settings-init`, extended for `Params`). Creditizi reads fee, treasury and pause only; there is no propose/apply flow in the frontend.
- Frontend views: supplier (open line, release tranche, claim), merchant (accept, repay, close), customer (Layer 2). CIP-30 wallet connection. Preprod provider key (a Koios token, or an existing Blockfrost key) from the environment or pasted by the user and kept in their browser.
- Devnet e2e (Yaci): full happy path, default and claim, merchant-only early Close, and attack transactions that must fail.

## 7. Revenue model (summary)

Protocol fee in basis points on every repayment, paid to the treasury in the same transaction. Layer 2 adds a fee on every registered sale. Numbers and assumptions live in `docs/assumptions.md`, each labeled as an assumption.

## 8. Layer 2 and Layer 3

### 8.1 History tiers (implemented)

**Receipt of completion.** At the end of a line the merchant may use CloseWithReceipt instead of Close. It is allowed only when everything Close requires holds and the line is fully completed (`released = N` and `repaid = A`). In the same transaction the line token is burned and exactly one receipt token of the same policy is minted, named `blake2b_256("creditizi.receipt" ++ line_id)`. Line token names are hashes of CBOR (first byte `0xd8`), so the prefix separates the two name spaces. The receipt goes to one output at the line address, holding only ada and the receipt, with an inline `ReceiptDatum { line_id, merchant, supplier, asset_policy, asset_name, volume = A * N }`. Payouts are identical to Close; the merchant funds the receipt's min ada. A receipt UTxO can never be spent.

**Tiers at Open.** The supplier passes receipts as reference inputs. A reference input is a valid receipt only if it sits at the `credit_line` payment credential, holds exactly one own-policy token, which is the receipt named after its datum's `line_id`, and its inline datum parses as `ReceiptDatum` with the new line's merchant, the same asset, and `volume >= A`. Distinct `line_id`s count once, other reference inputs (Settings included) are ignored, and the scan stops at 3 receipts.

| Distinct valid receipts | Minimum `collateral_bps` |
|---|---|
| 0 | 5000 |
| 1 or 2 | 4500 |
| 3 or more | 4000 (the hard floor) |

Tiers only lower the minimum; they never change `A`, `N` or any other term, and the supplier can always ask for more collateral. **The minimum for a new merchant rose from 40% to 50%** with this change.

**Known limits (accepted, not enforced on-chain):**

- **Colluding pairs can fabricate receipts.** A merchant with a friendly or self-controlled supplier key can complete real lines to farm receipts. The cost is the protocol fee on the full volume plus network fees, and the requirement `volume >= A` makes farming scale with the size of the line it unlocks.
- **Punctuality is not measured.** A receipt only proves the line was completed and fully repaid, not that every installment was on time. A late merchant the supplier did not claim against still earns a receipt.

### 8.2 Future work (sketch, designed later)

- **Sale receipt**: the customer signs a payment to the merchant above a minimum amount; a non-transferable receipt token is minted to an always-locked address; protocol fee and customer cashback are paid in the same transaction, cashback from the merchant's margin only.
- **History weight**: fees paid, distinct customers and on-time repayments (on-time weighs more than sales), kept in a per-merchant reputation UTxO so there is no global contention.
- **Richer tiers**: the weights above (fees, distinct customers, on-time repayments) could refine the 8.1 tiers, under the same rule: history only lowers `collateral_bps`, never below the 40% floor, and never increases `A` or `N`.
- **Layer 3**: automatic repayment as a percentage of each registered sale.
