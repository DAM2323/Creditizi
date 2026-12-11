//// Pure arithmetic of a credit line: collateral, fee split and the minimum
//// repayment schedule (a linear vesting curve sampled at checkpoints).

use contracts_library/vesting/linear

/// Basis points denominator.
pub const bps_base = 10000

/// Hard collateral floor (40%), enforced whatever Settings or history say.
pub const collateral_floor_bps = 4000

/// Minimum collateral of a merchant with no valid receipt (50%).
pub const tier0_min_bps = 5000

/// Minimum collateral with 1 or 2 distinct valid receipts (45%).
pub const tier1_min_bps = 4500

/// Distinct receipts needed for the top tier; receipts beyond it are ignored.
pub const max_counted_receipts = 3

/// Minimum `collateral_bps` at Open for a merchant with `receipts` distinct
/// valid receipts. History only lowers the minimum and never below the floor.
pub fn tier_min_bps(receipts: Int) -> Int {
  if receipts >= max_counted_receipts {
    collateral_floor_bps
  } else if receipts >= 1 {
    tier1_min_bps
  } else {
    tier0_min_bps
  }
}

/// Required collateral: ceil(amount * collateral_bps / 10000).
pub fn required_collateral(amount: Int, collateral_bps: Int) -> Int {
  ( amount * collateral_bps + bps_base - 1 ) / bps_base
}

/// Protocol fee on a repayment: ceil(amount * fee_bps / 10000), so small
/// repayments cannot round the fee down to 0. Requires `amount >= 0`.
pub fn fee_of(amount: Int, fee_bps: Int) -> Int {
  ( amount * fee_bps + bps_base - 1 ) / bps_base
}

/// Supplier share of a repayment, the remainder after the fee.
pub fn supplier_share(amount: Int, fee_bps: Int) -> Int {
  amount - fee_of(amount, fee_bps)
}

/// Smallest accepted repayment: one installment, floor(A / m), or the whole
/// `remaining` balance when that is smaller (the final payment).
pub fn min_repayment(remaining: Int, amount: Int, installments: Int) -> Int {
  let installment = amount / installments
  if remaining < installment {
    remaining
  } else {
    installment
  }
}

/// Last checkpoint reached at `now`, for a tranche started at `start`.
/// Requires `term_ms >= installments > 0`.
pub fn checkpoint(start: Int, term_ms: Int, installments: Int, now: Int) -> Int {
  if now <= start {
    start
  } else {
    let period = term_ms / installments
    start + ( now - start ) / period * period
  }
}

/// Minimum cumulative repayment due at `now` on a tranche of `amount`,
/// released at `start` and fully due at `start + term_ms`.
pub fn required_repaid(
  amount: Int,
  start: Int,
  term_ms: Int,
  installments: Int,
  now: Int,
) -> Int {
  linear.vested_quantity(
    amount,
    start,
    start + term_ms,
    checkpoint(start, term_ms, installments, now),
  )
}

// ---------------------------------- TESTS -----------------------------------

test collateral_rounds_up() {
  required_collateral(1000, 4000) == 400 && required_collateral(1001, 4000) == 401 && required_collateral(
    3,
    5000,
  ) == 2
}

test fee_rounds_up() {
  fee_of(999, 100) == 10 && supplier_share(999, 100) == 989 && fee_of(1000, 100) == 10 && fee_of(
    0,
    100,
  ) == 0 && fee_of(999, 0) == 0
}

test fee_small_amount_is_not_zero() {
  // floor(99 * 100 / 10000) would be 0.
  fee_of(99, 100) == 1 && fee_of(1, 1) == 1
}

test min_repayment_is_installment_or_remaining() {
  min_repayment(100, 100, 4) == 25 && min_repayment(10, 100, 4) == 10 && min_repayment(
    25,
    100,
    4,
  ) == 25 && min_repayment(7, 10, 3) == 3
}

test schedule_flat_between_checkpoints() {
  // A = 1200, term 1200 ms, 4 checkpoints of 300 ms.
  required_repaid(1200, 0, 1200, 4, 299) == 0 && required_repaid(
    1200,
    0,
    1200,
    4,
    300,
  ) == 300 && required_repaid(1200, 0, 1200, 4, 599) == 300 && required_repaid(
    1200,
    0,
    1200,
    4,
    1200,
  ) == 1200 && required_repaid(1200, 0, 1200, 4, 99999) == 1200
}

test schedule_zero_before_start() {
  required_repaid(1200, 1000, 1200, 4, 0) == 0
}
