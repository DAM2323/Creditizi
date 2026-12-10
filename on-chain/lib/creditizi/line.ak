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
use cardano/address.{
  Address, Credential, Inline, Pointer, Script, VerificationKey,
}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use creditizi/schedule.{
  collateral_floor_bps, fee_of, min_repayment, required_collateral,
  required_repaid,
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
  // Everything the line holds except its token, paid out when the line ends.
  let residual = assets.add(own_output.value, own_hash, d.line_id, -1)
  // The supplier deposit as a value, and the residual without it.
  let deposit = assets.from_lovelace(d.deposit)
  let after_deposit = assets.add(residual, assets.ada_policy_id, "", -d.deposit)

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
        receives(tx, d, d.merchant_address, asset_value(d, d.tranche_amount)),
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
      let remaining = d.tranche_amount - d.repaid
      and {
        own_mint == [],
        d.released > 0,
        amount > 0,
        amount <= remaining,
        amount >= min_repayment(remaining, d.tranche_amount, d.installments),
        pays_both(
          tx,
          d,
          d.treasury,
          asset_value(d, fee),
          d.supplier_address,
          asset_value(d, amount - fee),
        ),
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

    // The merchant alone may close any accepted, settled line, whatever
    // `released` is, and Settings is not read. An outstanding balance always
    // blocks Close, even with the supplier co-signing: Repay or Claim cover
    // that case. Before Accept a line can only end through Cancel.
    // Supplier: the deposit. Merchant: the rest (collateral and top-ups).
    Close -> and {
        signed_by(tx, d.merchant),
        d.collateral > 0,
        settled,
        burns_line,
        pays_both(
          tx,
          d,
          d.supplier_address,
          deposit,
          d.merchant_address,
          after_deposit,
        ),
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
        // Supplier: `seized` of the line asset plus the deposit.
        // Merchant: the rest.
        pays_both(
          tx,
          d,
          d.supplier_address,
          assets.merge(asset_value(d, seized), deposit),
          d.merchant_address,
          assets.add(after_deposit, d.asset_policy, d.asset_name, -seized),
        ),
      }
    }

    Cancel -> and {
        signed_by(tx, d.supplier),
        d.collateral == 0,
        burns_line,
        receives(tx, d, d.supplier_address, residual),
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
    // The deposit is exactly the lovelace the supplier locks at Open.
    d.deposit >= 0,
    d.deposit == assets.lovelace_of(line_output.value),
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
    is_key_address(d.supplier_address, d.supplier, own_policy),
    is_key_address(d.merchant_address, d.merchant, own_policy),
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

/// Payment part is exactly the party key. The stake part is absent or an
/// inline 28-byte credential other than the line script; pointers are rejected.
fn is_key_address(
  address: Address,
  key: VerificationKeyHash,
  own_policy: PolicyId,
) -> Bool {
  and {
    address.payment_credential == VerificationKey(key),
    when address.stake_credential is {
      None -> True
      Some(Inline(credential)) -> is_foreign_credential(credential, own_policy)
      Some(Pointer { .. }) -> False
    },
  }
}

fn is_foreign_credential(credential: Credential, own_policy: PolicyId) -> Bool {
  when credential is {
    VerificationKey(hash) -> bytearray.length(hash) == 28
    Script(hash) -> bytearray.length(hash) == 28 && hash != own_policy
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

/// `quantity` of the line asset as a value (lovelace on an ada line).
fn asset_value(d: LineDatum, quantity: Int) -> Assets {
  assets.from_asset(d.asset_policy, d.asset_name, quantity)
}

/// Outputs at `address` tagged with inline datum `line_id` together hold at
/// least `required` (each asset compared with `>=`; extra value is allowed,
/// so fees and min ada may come from other inputs).
fn receives(
  tx: Transaction,
  d: LineDatum,
  address: Address,
  required: Assets,
) -> Bool {
  let tag: Data = d.line_id
  let paid = list.filter(
    tx.outputs,
    fn(output) { output.address == address && output.datum == InlineDatum(tag) },
  )
  list.all(
    assets.flatten(required),
    fn(entry) {
      let (policy, name, quantity) = entry
      list.foldl(
        paid,
        0,
        fn(output, total) {
          total + assets.quantity_of(output.value, policy, name)
        },
      ) >= quantity
    },
  )
}

/// Two tagged payments; when both go to the same address, one output cannot
/// count twice, so the sum is required.
fn pays_both(
  tx: Transaction,
  d: LineDatum,
  address_a: Address,
  value_a: Assets,
  address_b: Address,
  value_b: Assets,
) -> Bool {
  if address_a == address_b {
    receives(tx, d, address_a, assets.merge(value_a, value_b))
  } else {
    receives(tx, d, address_a, value_a) && receives(tx, d, address_b, value_b)
  }
}
