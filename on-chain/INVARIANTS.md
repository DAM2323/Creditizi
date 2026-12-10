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
   `repaid = 0`, Repay sets `repaid + amount`.
4. **Collateral conservation.** Continuing outputs hold at least the input
   quantity of the line asset plus the transition delta (`C` on Accept, 0
   otherwise) and never less lovelace. On Close the merchant receives `>= collateral`;
   on Claim the supplier receives at most `min(collateral, A - repaid)` and the
   merchant the rest.
5. **Repayment split.** Repay pays `floor(amount * fee_bps / 10000)` to `treasury`
   and the remainder to `supplier_address`, both tagged with `line_id`. If both
   addresses are equal the sum is required, so one output cannot count twice.
6. **Frozen fee.** `fee_bps` and `treasury` are copied from Settings at Open and
   later read only from the datum. Settings is read only by Open and Release.
7. **Collateral floor.** `collateral_bps >= 4000` is a constant in
   `schedule.collateral_floor_bps`, checked at Open.

## Threat mitigations

- Double satisfaction: exactly one input at the `credit_line` payment credential
  per transaction; every payment output must carry inline datum `line_id`.
- Stake hijack: continuing output address equals the spent input address
  (full address); Open forces `stake_credential: None`.
- Token dust: continuing and Open outputs hold only ada, the line asset and the
  line token, and no reference script.
- Malformed datum: Open checks key lengths (28), asset shape (ada is `""/""`,
  otherwise a 28-byte policy different from the line policy), `A > 0`,
  `1 <= N <= 24`, `term_ms > 0`, `1 <= m <= 12`, `term_ms % m == 0`,
  `4000 <= collateral_bps <= 10000`, `0 <= fee_bps <= 1000`, and all state
  fields at 0. No lists in the datum.
- Early claim: Claim uses the validity lower bound and the linear vesting curve
  of contracts-library sampled at checkpoints.
- Release timestamp: validity range must be finite and at most 1 hour wide; its
  upper bound becomes `tranche_start`.
- Pause: blocks only Open and Release; Repay, Close and Claim never read Settings.
- Value checks use `>=`; the builder adds min ada.

## Schedule

`period = term_ms / m`, `checkpoint = start + floor((now - start) / period) * period`,
`required = linear.vested_quantity(A, start, start + term_ms, checkpoint)`.
Property tests check it is monotonic in time, within `[0, A]`, `0` at start and
`A` at and after due.
