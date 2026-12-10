# Creditizi on-chain invariants

Spec: `docs/design.md` sections 3 to 5. Code: `validators/credit_line.ak`
(thin wrapper), `lib/creditizi/line.ak` (logic), `lib/creditizi/schedule.ak`
(arithmetic), `lib/creditizi/settings.ak` (Settings read), `lib/creditizi/types.ak`.
Tests: `validators/credit_line.test.ak`, `lib/creditizi/schedule.test.ak`.

## Invariants and where they are enforced

1. **Bounded supplier loss.** Release requires `collateral == ceil(A * bps / 10000)`,
   `released < N` and the current tranche settled (`released == 0 || repaid == A`),
   so at most one tranche is outstanding. `A`, `N`, `collateral_bps` cannot change
   after Open because every continuing datum must equal the expected record.
2. **Unique line.** Open mints exactly one token named `blake2b_256(cbor(seed))`,
   requires the seed input, and the token must sit in a single output at
   `Script(hash)` with no stake credential and a well formed datum. Spend requires
   the token in the spent input; Accept, Release and Repay keep it (quantity 1) in
   the single continuing output and forbid any mint of the policy; Close, Claim and
   Cancel require burning exactly that token.
3. **Datum immutability.** The continuing datum is compared as `Data` with the
   input datum where only the field of the transition changes: Accept sets
   `collateral`, Release sets `released + 1`, `tranche_start = upper bound`,
   `repaid = 0`, Repay sets `repaid + amount`. `deposit` is never changed.
4. **Value conservation.** Open requires the datum `deposit` to equal the
   lovelace of the line output (`deposit >= 0`): it is the supplier's min ada
   deposit, immutable afterwards. Continuing outputs hold at least the input
   quantity of the line asset plus the transition delta (`C` on Accept, 0
   otherwise) and never less lovelace. When the line ends, its whole value
   except the line token (the residual: collateral, deposit and any top-up) is
   paid out in outputs tagged with `line_id`, compared per asset with `>=` so
   fees and extra min ada may come from other inputs:
   - Close: the supplier receives `deposit` lovelace; the merchant receives the
     residual minus `deposit` lovelace (collateral and top-ups).
   - Claim: the supplier receives `seized = min(collateral, A - repaid)` of the
     line asset plus `deposit` lovelace; the merchant receives the residual
     minus both.
   - Cancel: the supplier receives the residual at `supplier_address`.
   - On Close and Claim, if `supplier_address == merchant_address` the sum
     (the whole residual) is required at that address, so one output cannot
     count twice. Any lovelace added after Open (Accept, Release or
     Repay) belongs to the merchant.
5. **Repayment split.** Repay pays `fee = ceil(amount * fee_bps / 10000)` to
   `treasury` and `amount - fee` to `supplier_address`, both tagged with
   `line_id`. If both addresses are equal the sum is required, so one output
   cannot count twice. Claim is fee free.
6. **Frozen fee.** `fee_bps` and `treasury` are copied from Settings at Open and
   later read only from the datum. Settings is read only by Open and Release.
7. **Collateral floor.** `collateral_bps >= 4000` is a constant in
   `schedule.collateral_floor_bps`, checked at Open.
8. **Close rule.** The merchant alone (no supplier signature) may Close an
   accepted line (`collateral > 0`) whenever the current tranche is settled
   (`released == 0 || repaid == A`), whatever `released` is, and Close never
   reads Settings. With any outstanding balance
   Close fails, even if the supplier co-signs: Repay or Claim cover that case.
   The supplier therefore cannot lock the collateral by never releasing.
   Before Accept a line can only end through Cancel, even with both signatures.
9. **Minimum repayment.** Repay requires `0 < amount <= A - repaid` and
   `amount >= min(A - repaid, floor(A / m))`: at least one installment, or the
   exact remaining balance when it is smaller. This bounds the number of Repay
   transactions per tranche (no dust repayments).

## Threat mitigations

- Double satisfaction: exactly one input at the `credit_line` payment credential
  per transaction; every payment output must carry inline datum `line_id`.
- Stake hijack: continuing output address equals the spent input address
  (full address); Open forces `stake_credential: None`.
- Token dust: continuing and Open outputs hold only ada, the line asset and the
  line token, and no reference script.
- Malformed party addresses: Open requires the payment credential of
  `supplier_address` to be `VerificationKey(supplier)` and that of
  `merchant_address` to be `VerificationKey(merchant)`. A stake credential, if
  present, must be `Inline` with a 28-byte hash and never `Script` of the line
  policy; `Pointer` is rejected. Payouts can therefore never land at the line
  script or at an address the party does not control.
- Malformed datum: Open checks key lengths (28), asset shape (ada is `""/""`,
  otherwise a 28-byte policy different from the line policy), `A > 0`,
  `1 <= N <= 24`, `term_ms > 0`, `1 <= m <= 12`, `term_ms % m == 0`,
  `4000 <= collateral_bps <= 10000`, `0 <= fee_bps <= 1000`, all state
  fields at 0, and `deposit` equal to the line output lovelace. No lists in the datum.
- Early claim: Claim uses the validity lower bound and the linear vesting curve
  of contracts-library sampled at checkpoints.
- Release timestamp: validity range must be finite and at most 1 hour wide; its
  upper bound becomes `tranche_start`.
- Pause: blocks only Open and Release; Repay, Close, Claim and Cancel never
  read Settings.
- Value checks use `>=`; the builder adds min ada.

## Schedule

`period = term_ms / m`, `checkpoint = start + floor((now - start) / period) * period`,
`required = linear.vested_quantity(A, start, start + term_ms, checkpoint)`.
Property tests check it is monotonic in time, within `[0, A]`, `0` at start and
`A` at and after due; that the fee is exactly the ceiling and `0 <= fee <= amount`,
with `fee + supplier share == amount`; and that the minimum repayment never
exceeds the remaining balance or one installment.
