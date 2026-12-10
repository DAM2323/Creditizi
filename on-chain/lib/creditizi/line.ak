//// Creditizi credit line logic (docs/design.md, sections 3 to 5).
//// The `credit_line` validator is a thin wrapper over `validate_mint` and
//// `validate_spend`. Both handlers share one script hash, so the line token
//// policy id is also the payment credential of the line address.

use aiken/cbor
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval.{Finite, Interval, IntervalBound}
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use creditizi/schedule.{
  collateral_floor_bps, fee_of, required_collateral, required_repaid,
}
use creditizi/settings.{read_params}
use creditizi/types.{
  Accept, Burn, Cancel, Claim, Close, LineDatum, MintAction, Open, Release,
  Repay, SpendAction,
}

/// Maximum width of the Release validity range (1 hour).
pub const max_release_window_ms = 3_600_000

/// Bounds checked on the datum at Open.
pub const max_tranche_count = 24

pub const max_installments = 12

pub const max_fee_bps = 1000

// ------------------------------- HANDLERS -------------------------------------

/// Mint handler: one-shot policy of the line token.
pub fn validate_mint(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  redeemer: MintAction,
  policy_id: PolicyId,
  tx: Transaction,
) -> Bool {
  when redeemer is {
    Open { seed } ->
      validate_open(seed, policy_id, tx, settings_policy, settings_token_name)
    // Burning is only possible by spending the line UTxO that holds the
    // token, and the spend handler authorizes it. Here: exactly one token.
    Burn -> {
      expect [Pair(_, quantity)] = dict.to_pairs(
        assets.tokens(tx.mint, policy_id),
      )
      quantity == -1
    }
  }
}

/// Spend handler: guards one line UTxO through its transitions.
pub fn validate_spend(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  datum: Option<LineDatum>,
  redeemer: SpendAction,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(d) = datum
  expect Some(own_input) = transaction.find_input(tx.inputs, own_ref)
  let own_output = own_input.output
  expect Script(own_hash) = own_output.address.payment_credential

  // Double satisfaction: a single credit_line input per transaction.
  expect
    list.count(
      tx.inputs,
      fn(input) { input.output.address.payment_credential == Script(own_hash) },
    ) == 1
  // Only a genuine line UTxO (holding its line token) can be spent.
  expect assets.quantity_of(own_output.value, own_hash, d.line_id) == 1

  let own_mint = dict.to_pairs(assets.tokens(tx.mint, own_hash))
  let burns_line = own_mint == [Pair(d.line_id, -1)]
  let settled = d.released == 0 || d.repaid == d.tranche_amount

  when redeemer is {
    Accept -> {
      let c = required_collateral(d.tranche_amount, d.collateral_bps)
      and {
        d.collateral == 0,
        signed_by(tx, d.merchant),
        own_mint == [],
        continues(
          tx,
          own_output,
          own_hash,
          d,
          LineDatum { ..d, collateral: c },
          c,
        ),
      }
    }

    Release -> {
      let params = read_params(tx, settings_policy, settings_token_name)
      expect  
          Interval {
            lower_bound: IntervalBound { bound_type: Finite(lower), .. },
            upper_bound: IntervalBound { bound_type: Finite(upper), .. },
          }
        = tx.validity_range
      and {
        !params.paused,
        signed_by(tx, d.supplier),
        own_mint == [],
        d.collateral == required_collateral(d.tranche_amount, d.collateral_bps),
        d.released < d.tranche_count,
        settled,
        upper - lower <= max_release_window_ms,
        paid_to(tx, d, d.merchant_address) >= d.tranche_amount,
        continues(
          tx,
          own_output,
          own_hash,
          d,
          LineDatum {
            ..d,
            released: d.released + 1,
            tranche_start: upper,
            repaid: 0,
          },
          0,
        ),
      }
    }

    Repay { amount } -> {
      let fee = fee_of(amount, d.fee_bps)
      and {
        own_mint == [],
        d.released > 0,
        amount > 0,
        amount <= d.tranche_amount - d.repaid,
        pays_both(tx, d, d.treasury, fee, d.supplier_address, amount - fee),
        continues(
          tx,
          own_output,
          own_hash,
          d,
          LineDatum { ..d, repaid: d.repaid + amount },
          0,
        ),
      }
    }

    Close -> and {
        signed_by(tx, d.merchant),
        settled,
        d.released == d.tranche_count || signed_by(tx, d.supplier),
        burns_line,
        paid_to(tx, d, d.merchant_address) >= d.collateral,
      }

    Claim -> {
      // The lower bound guarantees the transaction is after `now`.
      expect Finite(now) = tx.validity_range.lower_bound.bound_type
      let due = required_repaid(
        d.tranche_amount,
        d.tranche_start,
        d.term_ms,
        d.installments,
        now,
      )
      let seized = min(d.collateral, d.tranche_amount - d.repaid)
      and {
        signed_by(tx, d.supplier),
        d.released > 0,
        d.repaid < due,
        burns_line,
        pays_both(
          tx,
          d,
          d.supplier_address,
          seized,
          d.merchant_address,
          d.collateral - seized,
        ),
      }
    }

    Cancel -> and {
        signed_by(tx, d.supplier),
        d.collateral == 0,
        burns_line,
      }
  }
}

// ------------------------------- OPEN -----------------------------------------

fn validate_open(
  seed: OutputReference,
  policy_id: PolicyId,
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Bool {
  let line_id = line_id_of(seed)
  // Exactly one token of this policy, named after the seed.
  expect [Pair(name, quantity)] = dict.to_pairs(
    assets.tokens(tx.mint, policy_id),
  )
  // The token lands in a single output, which must be a valid line.
  expect [line_output] = list.filter(
    tx.outputs,
    fn(output) { assets.quantity_of(output.value, policy_id, line_id) > 0 },
  )
  expect InlineDatum(raw) = line_output.datum
  expect d: LineDatum = raw
  let params = read_params(tx, settings_policy, settings_token_name)
  and {
    name == line_id,
    quantity == 1,
    list.any(tx.inputs, fn(input) { input.output_reference == seed }),
    !params.paused,
    // Script address with no stake credential.
    line_output.address == Address {
      payment_credential: Script(policy_id),
      stake_credential: None,
    },
    line_output.reference_script == None,
    is_clean(line_output, d, policy_id),
    d.line_id == line_id,
    datum_well_formed(d, policy_id),
    d.fee_bps == params.fee_bps,
    d.treasury == params.treasury,
    d.collateral == 0,
    d.released == 0,
    d.tranche_start == 0,
    d.repaid == 0,
    signed_by(tx, d.supplier),
  }
}

/// Line token name: blake2b_256 of the CBOR encoded seed reference.
pub fn line_id_of(seed: OutputReference) -> ByteArray {
  blake2b_256(cbor.serialise(seed))
}

/// Range checks on every static datum field (no lists, bounded numbers).
fn datum_well_formed(d: LineDatum, own_policy: PolicyId) -> Bool {
  let ada_asset = d.asset_policy == "" && d.asset_name == ""
  let token_asset = and {
    bytearray.length(d.asset_policy) == 28,
    d.asset_policy != own_policy,
    bytearray.length(d.asset_name) <= 32,
  }
  and {
    bytearray.length(d.supplier) == 28,
    bytearray.length(d.merchant) == 28,
    ada_asset || token_asset,
    d.tranche_amount > 0,
    d.tranche_count >= 1,
    d.tranche_count <= max_tranche_count,
    d.term_ms > 0,
    d.installments >= 1,
    d.installments <= max_installments,
    // Checkpoints split the term evenly, so the schedule reaches A at due.
    d.term_ms % d.installments == 0,
    d.collateral_bps >= collateral_floor_bps,
    d.collateral_bps <= 10000,
    d.fee_bps >= 0,
    d.fee_bps <= max_fee_bps,
  }
}

// ------------------------------- HELPERS --------------------------------------

fn signed_by(tx: Transaction, key: VerificationKeyHash) -> Bool {
  list.has(tx.extra_signatories, key)
}

fn min(a: Int, b: Int) -> Int {
  if a < b {
    a
  } else {
    b
  }
}

/// Only ada, the line asset and the line token, and no reference script.
fn is_clean(output: Output, d: LineDatum, own_hash: PolicyId) -> Bool {
  list.all(
    assets.flatten(output.value),
    fn(entry) {
      let (policy, name, _) = entry
      policy == assets.ada_policy_id || policy == d.asset_policy && name == d.asset_name || policy == own_hash && name == d.line_id
    },
  )
}

/// The single continuing line output: same full address as the spent input,
/// exactly the expected datum, still the line token, clean, and at least
/// `delta` more of the line asset (never less ada).
fn continues(
  tx: Transaction,
  input: Output,
  own_hash: PolicyId,
  d: LineDatum,
  expected: LineDatum,
  delta: Int,
) -> Bool {
  expect [output] = list.filter(
    tx.outputs,
    fn(output) { output.address == input.address },
  )
  expect InlineDatum(raw) = output.datum
  let expected_data: Data = expected
  and {
    raw == expected_data,
    output.reference_script == None,
    assets.quantity_of(output.value, own_hash, d.line_id) == 1,
    is_clean(output, d, own_hash),
    assets.quantity_of(output.value, d.asset_policy, d.asset_name) >= assets.quantity_of(
      input.value,
      d.asset_policy,
      d.asset_name,
    ) + delta,
    assets.lovelace_of(output.value) >= assets.lovelace_of(input.value),
  }
}

/// Line asset paid to `address` in outputs tagged with inline datum `line_id`.
fn paid_to(tx: Transaction, d: LineDatum, address: Address) -> Int {
  let tag: Data = d.line_id
  list.foldl(
    tx.outputs,
    0,
    fn(output, total) {
      if output.address == address && output.datum == InlineDatum(tag) {
        total + assets.quantity_of(output.value, d.asset_policy, d.asset_name)
      } else {
        total
      }
    },
  )
}

/// Two tagged payments; when both go to the same address, one output cannot
/// count twice, so the sum is required.
fn pays_both(
  tx: Transaction,
  d: LineDatum,
  address_a: Address,
  amount_a: Int,
  address_b: Address,
  amount_b: Int,
) -> Bool {
  if address_a == address_b {
    paid_to(tx, d, address_a) >= amount_a + amount_b
  } else {
    paid_to(tx, d, address_a) >= amount_a && paid_to(tx, d, address_b) >= amount_b
  }
}
