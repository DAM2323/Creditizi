//// Property tests for the repayment schedule and the fee split.

use creditizi/fuzzers.{and_then, int_between, map}
use creditizi/schedule.{
  collateral_floor_bps, fee_of, min_repayment, required_collateral,
  required_repaid, supplier_share, tier_min_bps,
}

/// A schedule case: (A, start, term_ms, m, t1, t2) with t1 <= t2 and
/// term_ms a multiple of m, as enforced at Open.
type Case {
  amount: Int,
  start: Int,
  term_ms: Int,
  installments: Int,
  t1: Int,
  t2: Int,
}

fn case_fuzzer() -> Fuzzer<Case> {
  and_then(
    int_between(1, 1_000_000_000_000),
    fn(amount) {
      and_then(
        int_between(0, 2_000_000_000_000),
        fn(start) {
          and_then(
            int_between(1, 12),
            fn(installments) {
              and_then(
                int_between(1, 100_000_000),
                fn(period) {
                  let term_ms = installments * period
                  and_then(
                    int_between(start - term_ms, start + 2 * term_ms),
                    fn(t1) {
                      map(
                        int_between(0, 2 * term_ms),
                        fn(dt) {
                          Case {
                            amount,
                            start,
                            term_ms,
                            installments,
                            t1,
                            t2: t1 + dt,
                          }
                        },
                      )
                    },
                  )
                },
              )
            },
          )
        },
      )
    },
  )
}

fn req(c: Case, now: Int) -> Int {
  required_repaid(c.amount, c.start, c.term_ms, c.installments, now)
}

test prop_schedule_monotonic(c via case_fuzzer()) {
  req(c, c.t1) <= req(c, c.t2)
}

test prop_schedule_bounded(c via case_fuzzer()) {
  let r = req(c, c.t1)
  r >= 0 && r <= c.amount
}

test prop_schedule_full_at_due(c via case_fuzzer()) {
  req(c, c.start + c.term_ms) == c.amount && req(
    c,
    c.start + c.term_ms + c.t2 - c.t1,
  ) == c.amount
}

test prop_schedule_zero_at_start(c via case_fuzzer()) {
  req(c, c.start) == 0
}

fn fee_case() -> Fuzzer<(Int, Int)> {
  and_then(
    int_between(0, 1_000_000_000_000),
    fn(amount) { map(int_between(0, 1000), fn(bps) { (amount, bps) }) },
  )
}

test prop_fee_split_sums(case via fee_case()) {
  let (amount, bps) = case
  fee_of(amount, bps) + supplier_share(amount, bps) == amount
}

test prop_fee_bounded(case via fee_case()) {
  let (amount, bps) = case
  let fee = fee_of(amount, bps)
  fee >= 0 && fee <= amount
}

test prop_fee_is_ceiling(case via fee_case()) {
  // fee == ceil(amount * bps / 10000): it covers the exact fee and is less
  // than one unit above it.
  let (amount, bps) = case
  let fee = fee_of(amount, bps)
  fee * 10000 >= amount * bps && ( fee - 1 ) * 10000 < amount * bps
}

fn repay_case() -> Fuzzer<(Int, Int, Int)> {
  and_then(
    int_between(1, 1_000_000_000_000),
    fn(amount) {
      and_then(
        int_between(1, 12),
        fn(m) {
          map(int_between(1, amount), fn(remaining) { (amount, m, remaining) })
        },
      )
    },
  )
}

test prop_min_repayment_bounded(case via repay_case()) {
  // Never zero, never above the balance, never above one installment, so the
  // final payment of the exact balance is always accepted.
  let (amount, m, remaining) = case
  let r = min_repayment(remaining, amount, m)
  r >= 0 && r <= remaining && r <= amount / m && ( r > 0 || amount < m )
}

test prop_collateral_at_least_ratio(case via fee_case()) {
  // Reuse the pair as (A, extra bps above the floor).
  let (amount, extra) = case
  let bps = 4000 + extra * 6
  let c = required_collateral(amount, bps)
  c * 10000 >= amount * bps && ( c - 1 ) * 10000 < amount * bps || amount == 0
}

// History tiers: the minimum never goes below the floor or above 50%, and
// more receipts never raise it.

test prop_tier_min_bounded_and_monotonic(k via int_between(0, 1000)) {
  and {
    tier_min_bps(k) >= collateral_floor_bps,
    tier_min_bps(k) <= 5000,
    tier_min_bps(k + 1) <= tier_min_bps(k),
  }
}

test tier_min_values() {
  and {
    tier_min_bps(0) == 5000,
    tier_min_bps(1) == 4500,
    tier_min_bps(2) == 4500,
    tier_min_bps(3) == 4000,
    tier_min_bps(4) == 4000,
  }
}
