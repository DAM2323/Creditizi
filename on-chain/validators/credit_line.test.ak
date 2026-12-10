//// Tests of the credit_line validator: one positive test per transition, then
//// negative tests per precondition and per threat (docs/design.md section 5).

use aiken/interval.{Interval, IntervalBound, NegativeInfinity, PositiveInfinity}
use cardano/address.{Address, from_script, from_verification_key}
use cardano/assets.{Assets, add, from_asset, from_lovelace, zero}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use creditizi/line
use creditizi/types.{
  Accept, Burn, Cancel, Claim, Close, LineDatum, MintAction, Open, Params,
  ProtocolSettings, Release, Repay, SpendAction,
}
use helpers.{test_settings_policy, test_settings_token_name}

// ------------------------------- FIXTURES -------------------------------------

const script = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const other_script = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const supplier = #"01010101010101010101010101010101010101010101010101010101"

const merchant = #"02020202020202020202020202020202020202020202020202020202"

const stranger = #"03030303030303030303030303030303030303030303030303030303"

const treasury_key = #"0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e"

const usd_policy = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const usd_name = "USD"

const seed =
  OutputReference {
    transaction_id: #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
    output_index: 0,
  }

const line_ref =
  OutputReference {
    transaction_id: #"1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a",
    output_index: 0,
  }

const min_ada = 2_000_000

/// A: one tranche of 100 ada.
const amount = 100_000_000

/// C at 50%.
const collateral = 50_000_000

const fee_bps = 100

/// 4 checkpoints of 300 s.
const term_ms = 1_200_000

const period_ms = 300_000

const hour = 3_600_000

fn lid() -> ByteArray {
  line.line_id_of(seed)
}

fn supplier_addr() -> Address {
  from_verification_key(supplier)
}

fn merchant_addr() -> Address {
  from_verification_key(merchant)
}

fn treasury_addr() -> Address {
  from_verification_key(treasury_key)
}

fn line_addr() -> Address {
  from_script(script)
}

fn settings_input(paused: Bool, fee: Int) -> Input {
  let current: Data = ProtocolSettings {
    params: Params { fee_bps: fee, treasury: treasury_addr(), paused },
  }
  Input {
    output_reference: OutputReference {
      transaction_id: #"5555555555555555555555555555555555555555555555555555555555555555",
      output_index: 0,
    },
    output: Output {
      address: from_script(test_settings_policy),
      value: from_lovelace(2_000_000)
        |> add(test_settings_policy, test_settings_token_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// Datum of a freshly opened ada line.
fn opened() -> LineDatum {
  LineDatum {
    line_id: lid(),
    supplier,
    supplier_address: supplier_addr(),
    merchant,
    merchant_address: merchant_addr(),
    asset_policy: "",
    asset_name: "",
    tranche_amount: amount,
    tranche_count: 3,
    term_ms,
    installments: 4,
    collateral_bps: 5000,
    fee_bps,
    treasury: treasury_addr(),
    collateral: 0,
    released: 0,
    tranche_start: 0,
    repaid: 0,
  }
}

fn accepted() -> LineDatum {
  LineDatum { ..opened(), collateral }
}

fn active(released: Int, start: Int, repaid: Int) -> LineDatum {
  LineDatum { ..accepted(), released, tranche_start: start, repaid }
}

fn line_value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(script, lid(), 1)
}

fn line_output(d: LineDatum, value: Assets) -> Output {
  Output {
    address: line_addr(),
    value,
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn line_input(d: LineDatum, value: Assets) -> Input {
  Input { output_reference: line_ref, output: line_output(d, value) }
}

fn wallet_input(ref: OutputReference) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: supplier_addr(),
      value: from_lovelace(500_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// Payment output tagged with the line id.
fn tagged(address: Address, value: Assets) -> Output {
  let tag: Data = lid()
  Output { address, value, datum: InlineDatum(tag), reference_script: None }
}

fn window(lower: Int, upper: Int) -> Interval {
  interval.between(lower, upper)
}

fn spend(d: LineDatum, redeemer: SpendAction, tx: Transaction) -> Bool {
  line.validate_spend(
    test_settings_policy,
    test_settings_token_name,
    Some(d),
    redeemer,
    line_ref,
    tx,
  )
}

fn mint(redeemer: MintAction, tx: Transaction) -> Bool {
  line.validate_mint(
    test_settings_policy,
    test_settings_token_name,
    redeemer,
    script,
    tx,
  )
}

fn burn_one() -> Assets {
  from_asset(script, lid(), -1)
}

// ---------------------------- TRANSACTIONS ------------------------------------

fn open_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(seed)],
    reference_inputs: [settings_input(False, fee_bps)],
    outputs: [line_output(opened(), line_value(min_ada))],
    mint: from_asset(script, lid(), 1),
    extra_signatories: [supplier],
  }
}

fn open_with(d: LineDatum) -> Transaction {
  Transaction { ..open_tx(), outputs: [line_output(d, line_value(min_ada))] }
}

fn accept_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(opened(), line_value(min_ada))],
    outputs: [line_output(accepted(), line_value(min_ada + collateral))],
    extra_signatories: [merchant],
  }
}

fn cancel_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(opened(), line_value(min_ada))],
    outputs: [
      Output {
        address: supplier_addr(),
        value: from_lovelace(min_ada),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: burn_one(),
    extra_signatories: [supplier],
  }
}

const t0 = 1_000_000_000

/// First release: lower t0, upper t0 + 1 hour.
fn release_tx(from: LineDatum) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(from, line_value(min_ada + collateral))],
    reference_inputs: [settings_input(False, fee_bps)],
    outputs: [
      tagged(merchant_addr(), from_lovelace(amount)),
      line_output(
        LineDatum {
          ..from,
          released: from.released + 1,
          tranche_start: t0 + hour,
          repaid: 0,
        },
        line_value(min_ada + collateral),
      ),
    ],
    validity_range: window(t0, t0 + hour),
    extra_signatories: [supplier],
  }
}

/// Repay 30 ada on the first tranche: fee 0.3 ada, supplier 29.7 ada.
const repay_amount = 30_000_000

fn repay_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(active(1, t0, 0), line_value(min_ada + collateral))],
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(active(1, t0, repay_amount), line_value(min_ada + collateral)),
    ],
  }
}

fn close_tx(from: LineDatum, signers: List<ByteArray>) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(from, line_value(min_ada + collateral))],
    outputs: [tagged(merchant_addr(), from_lovelace(min_ada + collateral))],
    mint: burn_one(),
    extra_signatories: signers,
  }
}

/// Claim at the first checkpoint with nothing repaid: the supplier seizes the
/// whole collateral (min(C, A) = C).
fn claim_tx(from: LineDatum, lower: Int, outputs: List<Output>) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(from, line_value(min_ada + collateral))],
    outputs,
    mint: burn_one(),
    validity_range: interval.after(lower),
    extra_signatories: [supplier],
  }
}

fn claim_all_tx() -> Transaction {
  claim_tx(
    active(1, t0, 0),
    t0 + period_ms,
    [tagged(supplier_addr(), from_lovelace(collateral))],
  )
}

// ------------------------------ POSITIVE --------------------------------------

test open_mints_line() {
  mint(Open { seed }, open_tx())
}

test accept_locks_collateral() {
  spend(opened(), Accept, accept_tx())
}

test cancel_burns_unaccepted_line() {
  let tx = cancel_tx()
  spend(opened(), Cancel, tx) && mint(Burn, tx)
}

test release_first_tranche() {
  spend(accepted(), Release, release_tx(accepted()))
}

test release_next_tranche_after_full_repayment() {
  let from = active(1, 0, amount)
  spend(from, Release, release_tx(from))
}

test repay_splits_fee_and_supplier_share() {
  spend(active(1, t0, 0), Repay { amount: repay_amount }, repay_tx())
}

test repay_by_third_party_without_signature() {
  let tx = Transaction { ..repay_tx(), extra_signatories: [stranger] }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test repay_while_paused_is_allowed() {
  let tx = Transaction {
    ..repay_tx(),
    reference_inputs: [settings_input(True, 500)],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test repay_full_remaining_amount() {
  let tx = Transaction {
    ..repay_tx(),
    inputs: [
      line_input(active(1, t0, 40_000_000), line_value(min_ada + collateral)),
    ],
    outputs: [
      tagged(treasury_addr(), from_lovelace(600_000)),
      tagged(supplier_addr(), from_lovelace(59_400_000)),
      line_output(active(1, t0, amount), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 40_000_000), Repay { amount: 60_000_000 }, tx)
}

test repay_token_line() {
  let usd = fn(q) { from_lovelace(0) |> add(usd_policy, usd_name, q) }
  let d = LineDatum {
    ..active(1, t0, 0),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  let v = from_lovelace(min_ada)
    |> add(usd_policy, usd_name, collateral)
    |> add(script, lid(), 1)
  let tx = Transaction {
    ..placeholder,
    inputs: [line_input(d, v)],
    outputs: [
      tagged(treasury_addr(), usd(300_000) |> add("", "", 1_200_000)),
      tagged(supplier_addr(), usd(29_700_000) |> add("", "", 1_200_000)),
      line_output(LineDatum { ..d, repaid: repay_amount }, v),
    ],
  }
  spend(d, Repay { amount: repay_amount }, tx)
}

test close_after_last_tranche() {
  let from = active(3, t0, amount)
  let tx = close_tx(from, [merchant])
  spend(from, Close, tx) && mint(Burn, tx)
}

test close_early_with_both_signatures() {
  let from = active(1, t0, amount)
  spend(from, Close, close_tx(from, [merchant, supplier]))
}

test close_while_paused_is_allowed() {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    reference_inputs: [settings_input(True, fee_bps)],
  }
  spend(from, Close, tx)
}

test claim_whole_collateral_at_first_checkpoint() {
  let tx = claim_all_tx()
  spend(active(1, t0, 0), Claim, tx) && mint(Burn, tx)
}

test claim_after_due_returns_surplus_to_merchant() {
  // 75 ada repaid, due passed: seized = min(50, 25) = 25, merchant gets 25.
  let from = active(1, t0, 75_000_000)
  let tx = claim_tx(
    from,
    t0 + term_ms,
    [
      tagged(supplier_addr(), from_lovelace(25_000_000)),
      tagged(merchant_addr(), from_lovelace(25_000_000)),
    ],
  )
  spend(from, Claim, tx)
}

// ------------------------- NEGATIVE: MINT / OPEN ------------------------------

test fail_open_minting_two_tokens() fail {
  mint(
    Open { seed },
    Transaction { ..open_tx(), mint: from_asset(script, lid(), 2) },
  )
}

test fail_open_minting_two_names() fail {
  let tx = Transaction {
    ..open_tx(),
    mint: from_asset(script, lid(), 1) |> add(script, "other", 1),
  }
  mint(Open { seed }, tx)
}

test fail_open_without_seed() fail {
  let other = OutputReference {
    transaction_id: seed.transaction_id,
    output_index: 1,
  }
  mint(
    Open { seed },
    Transaction { ..open_tx(), inputs: [wallet_input(other)] },
  )
}

test fail_open_wrong_token_name() fail {
  let tx = Transaction {
    ..open_tx(),
    mint: from_asset(script, "fake", 1),
    outputs: [
      line_output(
        LineDatum { ..opened(), line_id: "fake" },
        from_lovelace(min_ada) |> add(script, "fake", 1),
      ),
    ],
  }
  mint(Open { seed }, tx)
}

test fail_open_while_paused() fail {
  mint(
    Open { seed },
    Transaction {
      ..open_tx(),
      reference_inputs: [settings_input(True, fee_bps)],
    },
  )
}

test fail_open_without_settings() fail {
  mint(Open { seed }, Transaction { ..open_tx(), reference_inputs: [] })
}

test fail_open_fee_differs_from_settings() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), fee_bps: 50 }))
}

test fail_open_treasury_differs_from_settings() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), treasury: supplier_addr() }),
  )
}

test fail_open_collateral_below_floor() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), collateral_bps: 3999 }))
}

test fail_open_collateral_above_full() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), collateral_bps: 10001 }),
  )
}

test fail_open_zero_amount() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), tranche_amount: 0 }))
}

test fail_open_too_many_tranches() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), tranche_count: 25 }))
}

test fail_open_zero_tranches() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), tranche_count: 0 }))
}

test fail_open_too_many_installments() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), installments: 13, term_ms: 1_300_000 }),
  )
}

test fail_open_uneven_installments() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), term_ms: 1_200_001 }))
}

test fail_open_zero_term() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), term_ms: 0 }))
}

test fail_open_with_collateral_preset() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), collateral: 1 }))
}

test fail_open_with_released_preset() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), released: 1 }))
}

test fail_open_bad_supplier_key_length() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), supplier: #"01" }))
}

test fail_open_ada_policy_with_name() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), asset_name: "x" }))
}

test fail_open_line_token_as_asset() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), asset_policy: script, asset_name: "x" }),
  )
}

test fail_open_wrong_line_id_in_datum() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), line_id: "x" }))
}

test fail_open_with_stake_credential() fail {
  let tx = Transaction {
    ..open_tx(),
    outputs: [
      Output {
        ..line_output(opened(), line_value(min_ada)),
        address: line_addr() |> address.with_delegation_key(stranger),
      },
    ],
  }
  mint(Open { seed }, tx)
}

test fail_open_token_to_wallet() fail {
  let tx = Transaction {
    ..open_tx(),
    outputs: [
      Output {
        ..line_output(opened(), line_value(min_ada)),
        address: supplier_addr(),
      },
    ],
  }
  mint(Open { seed }, tx)
}

test fail_open_with_token_dust() fail {
  let tx = Transaction {
    ..open_tx(),
    outputs: [
      line_output(opened(), line_value(min_ada) |> add(other_script, "dust", 1)),
    ],
  }
  mint(Open { seed }, tx)
}

test fail_open_signed_by_merchant() fail {
  mint(
    Open { seed },
    Transaction { ..open_tx(), extra_signatories: [merchant] },
  )
}

test fail_burn_two_tokens() fail {
  mint(Burn, Transaction { ..placeholder, mint: from_asset(script, lid(), -2) })
}

// ---------------------------- NEGATIVE: ACCEPT --------------------------------

test fail_accept_signed_by_supplier() fail {
  spend(
    opened(),
    Accept,
    Transaction { ..accept_tx(), extra_signatories: [supplier] },
  )
}

test fail_accept_collateral_short() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [line_output(accepted(), line_value(min_ada + collateral - 1))],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_twice() fail {
  let tx = Transaction {
    ..accept_tx(),
    inputs: [line_input(accepted(), line_value(min_ada + collateral))],
    outputs: [line_output(accepted(), line_value(min_ada + 2 * collateral))],
  }
  spend(accepted(), Accept, tx)
}

test fail_accept_datum_collateral_tampered() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      line_output(
        LineDatum { ..accepted(), collateral: collateral + 1 },
        line_value(min_ada + collateral + 1),
      ),
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_stake_credential_change() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      Output {
        ..line_output(accepted(), line_value(min_ada + collateral)),
        address: line_addr() |> address.with_delegation_key(stranger),
      },
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_with_token_dust() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      line_output(
        accepted(),
        line_value(min_ada + collateral) |> add(other_script, "dust", 1),
      ),
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_with_reference_script() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      Output {
        ..line_output(accepted(), line_value(min_ada + collateral)),
        reference_script: Some(other_script),
      },
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_line_token_leaves() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      line_output(accepted(), from_lovelace(min_ada + collateral)),
      Output {
        address: merchant_addr(),
        value: from_asset(script, lid(), 1),
        datum: NoDatum,
        reference_script: None,
      },
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_two_continuing_outputs() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      line_output(accepted(), line_value(min_ada + collateral)),
      line_output(accepted(), from_lovelace(min_ada)),
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_accept_with_mint() fail {
  let tx = Transaction { ..accept_tx(), mint: from_asset(script, "other", 1) }
  spend(opened(), Accept, tx)
}

test fail_spend_without_line_token() fail {
  let tx = Transaction {
    ..accept_tx(),
    inputs: [line_input(opened(), from_lovelace(min_ada))],
    outputs: [line_output(accepted(), from_lovelace(min_ada + collateral))],
  }
  spend(opened(), Accept, tx)
}

test fail_spend_without_datum() fail {
  line.validate_spend(
    test_settings_policy,
    test_settings_token_name,
    None,
    Accept,
    line_ref,
    accept_tx(),
  )
}

// ---------------------------- NEGATIVE: CANCEL --------------------------------

test fail_cancel_after_accept() fail {
  let tx = Transaction {
    ..cancel_tx(),
    inputs: [line_input(accepted(), line_value(min_ada + collateral))],
  }
  spend(accepted(), Cancel, tx)
}

test fail_cancel_signed_by_merchant() fail {
  spend(
    opened(),
    Cancel,
    Transaction { ..cancel_tx(), extra_signatories: [merchant] },
  )
}

test fail_cancel_without_burn() fail {
  spend(opened(), Cancel, Transaction { ..cancel_tx(), mint: zero })
}

// ---------------------------- NEGATIVE: RELEASE -------------------------------

test fail_release_while_paused() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    reference_inputs: [settings_input(True, fee_bps)],
  }
  spend(accepted(), Release, tx)
}

test fail_release_without_settings() fail {
  let tx = Transaction { ..release_tx(accepted()), reference_inputs: [] }
  spend(accepted(), Release, tx)
}

test fail_release_while_previous_tranche_unpaid() fail {
  let from = active(1, 0, amount - 1)
  spend(from, Release, release_tx(from))
}

test fail_release_before_accept() fail {
  spend(opened(), Release, release_tx(opened()))
}

test fail_release_beyond_tranche_count() fail {
  let from = active(3, 0, amount)
  spend(from, Release, release_tx(from))
}

test fail_release_signed_by_merchant() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    extra_signatories: [merchant],
  }
  spend(accepted(), Release, tx)
}

test fail_release_window_too_wide() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    validity_range: window(t0 - 1, t0 + hour),
  }
  spend(accepted(), Release, tx)
}

test fail_release_unbounded_range() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    validity_range: interval.after(t0),
  }
  spend(accepted(), Release, tx)
}

test fail_release_backdated_tranche_start() fail {
  // tranche_start must be the upper bound, not the lower one.
  let tx = Transaction {
    ..release_tx(accepted()),
    outputs: [
      tagged(merchant_addr(), from_lovelace(amount)),
      line_output(active(1, t0, 0), line_value(min_ada + collateral)),
    ],
  }
  spend(accepted(), Release, tx)
}

test fail_release_merchant_underpaid() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    outputs: [
      tagged(merchant_addr(), from_lovelace(amount - 1)),
      line_output(active(1, t0 + hour, 0), line_value(min_ada + collateral)),
    ],
  }
  spend(accepted(), Release, tx)
}

test fail_release_untagged_payment() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    outputs: [
      Output {
        address: merchant_addr(),
        value: from_lovelace(amount),
        datum: NoDatum,
        reference_script: None,
      },
      line_output(active(1, t0 + hour, 0), line_value(min_ada + collateral)),
    ],
  }
  spend(accepted(), Release, tx)
}

test fail_release_takes_collateral() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    outputs: [
      tagged(merchant_addr(), from_lovelace(amount)),
      line_output(active(1, t0 + hour, 0), line_value(min_ada)),
    ],
  }
  spend(accepted(), Release, tx)
}

// ----------------------------- NEGATIVE: REPAY --------------------------------

test fail_repay_fee_underpaid() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(299_999)),
      tagged(supplier_addr(), from_lovelace(29_700_001)),
      line_output(active(1, t0, repay_amount), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_supplier_underpaid() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_699_999)),
      line_output(active(1, t0, repay_amount), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_untagged_payment() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      Output {
        address: supplier_addr(),
        value: from_lovelace(29_700_000),
        datum: NoDatum,
        reference_script: None,
      },
      line_output(active(1, t0, repay_amount), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_tagged_with_other_line() fail {
  let other: Data = #"ff"
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      Output {
        address: supplier_addr(),
        value: from_lovelace(29_700_000),
        datum: InlineDatum(other),
        reference_script: None,
      },
      line_output(active(1, t0, repay_amount), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_double_satisfaction_two_line_inputs() fail {
  // A second line input in the same transaction: one payment could
  // otherwise be counted for both lines.
  let second = Input {
    output_reference: OutputReference {
      transaction_id: line_ref.transaction_id,
      output_index: 1,
    },
    output: line_output(active(1, t0, 0), line_value(min_ada + collateral)),
  }
  let tx = Transaction {
    ..repay_tx(),
    inputs: [
      line_input(active(1, t0, 0), line_value(min_ada + collateral)),
      second,
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_same_address_counted_twice() fail {
  // Treasury equal to the supplier address: one output cannot pay both.
  let d = LineDatum { ..active(1, t0, 0), treasury: supplier_addr() }
  let tx = Transaction {
    ..placeholder,
    inputs: [line_input(d, line_value(min_ada + collateral))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(
        LineDatum { ..d, repaid: repay_amount },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(d, Repay { amount: repay_amount }, tx)
}

test fail_repay_over_repayment() fail {
  let from = active(1, t0, 80_000_000)
  let tx = Transaction {
    ..repay_tx(),
    inputs: [line_input(from, line_value(min_ada + collateral))],
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(active(1, t0, 110_000_000), line_value(min_ada + collateral)),
    ],
  }
  spend(from, Repay { amount: repay_amount }, tx)
}

test fail_repay_zero_amount() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [line_output(active(1, t0, 0), line_value(min_ada + collateral))],
  }
  spend(active(1, t0, 0), Repay { amount: 0 }, tx)
}

test fail_repay_negative_amount() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [line_output(active(1, t0, -10), line_value(min_ada + collateral))],
  }
  spend(active(1, t0, 0), Repay { amount: -10 }, tx)
}

test fail_repay_before_release() fail {
  let tx = Transaction {
    ..repay_tx(),
    inputs: [line_input(accepted(), line_value(min_ada + collateral))],
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(
        LineDatum { ..accepted(), repaid: repay_amount },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(accepted(), Repay { amount: repay_amount }, tx)
}

test fail_repay_datum_tampered_amount() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(
        LineDatum { ..active(1, t0, repay_amount), tranche_amount: 1 },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_datum_tampered_fee() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(
        LineDatum { ..active(1, t0, repay_amount), fee_bps: 0 },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_datum_tampered_repaid() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(active(1, t0, amount), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_steals_collateral() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(active(1, t0, repay_amount), line_value(min_ada)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_stake_credential_change() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      Output {
        ..line_output(
          active(1, t0, repay_amount),
          line_value(min_ada + collateral),
        ),
        address: line_addr() |> address.with_delegation_key(stranger),
      },
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_repay_token_line_drains_lovelace() fail {
  // On a token line the continuing output may not lose ada either.
  let d = LineDatum {
    ..active(1, t0, 0),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  let v = fn(ada) {
    from_lovelace(ada)
      |> add(usd_policy, usd_name, collateral)
      |> add(script, lid(), 1)
  }
  let usd = fn(q) { from_lovelace(1_200_000) |> add(usd_policy, usd_name, q) }
  let tx = Transaction {
    ..placeholder,
    inputs: [line_input(d, v(min_ada))],
    outputs: [
      tagged(treasury_addr(), usd(300_000)),
      tagged(supplier_addr(), usd(29_700_000)),
      line_output(LineDatum { ..d, repaid: repay_amount }, v(min_ada - 1)),
    ],
  }
  spend(d, Repay { amount: repay_amount }, tx)
}

// ----------------------------- NEGATIVE: CLOSE --------------------------------

test fail_close_tranche_unpaid() fail {
  let from = active(3, t0, amount - 1)
  spend(from, Close, close_tx(from, [merchant]))
}

test fail_close_early_without_supplier() fail {
  let from = active(1, t0, amount)
  spend(from, Close, close_tx(from, [merchant]))
}

test fail_close_signed_by_supplier_only() fail {
  let from = active(3, t0, amount)
  spend(from, Close, close_tx(from, [supplier]))
}

test fail_close_collateral_short() fail {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [tagged(merchant_addr(), from_lovelace(collateral - 1))],
  }
  spend(from, Close, tx)
}

test fail_close_without_burn() fail {
  let from = active(3, t0, amount)
  spend(from, Close, Transaction { ..close_tx(from, [merchant]), mint: zero })
}

// ----------------------------- NEGATIVE: CLAIM --------------------------------

test fail_claim_before_checkpoint() fail {
  let tx = claim_tx(
    active(1, t0, 0),
    t0 + period_ms - 1,
    [tagged(supplier_addr(), from_lovelace(collateral))],
  )
  spend(active(1, t0, 0), Claim, tx)
}

test fail_claim_when_on_schedule() fail {
  // 25 ada repaid covers the first checkpoint.
  let from = active(1, t0, 25_000_000)
  let tx = claim_tx(
    from,
    t0 + 2 * period_ms - 1,
    [tagged(supplier_addr(), from_lovelace(collateral))],
  )
  spend(from, Claim, tx)
}

test fail_claim_unbounded_lower() fail {
  let tx = Transaction {
    ..claim_all_tx(),
    validity_range: Interval {
      lower_bound: IntervalBound {
        bound_type: NegativeInfinity,
        is_inclusive: True,
      },
      upper_bound: IntervalBound {
        bound_type: PositiveInfinity,
        is_inclusive: True,
      },
    },
  }
  spend(active(1, t0, 0), Claim, tx)
}

test fail_claim_lower_bound_is_used_not_upper() fail {
  // Upper bound past the checkpoint does not help the supplier.
  let tx = Transaction {
    ..claim_all_tx(),
    validity_range: window(t0 + period_ms - 1, t0 + term_ms),
  }
  spend(active(1, t0, 0), Claim, tx)
}

test fail_claim_before_release() fail {
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(accepted(), line_value(min_ada + collateral))],
  }
  spend(accepted(), Claim, tx)
}

test fail_claim_signed_by_merchant() fail {
  spend(
    active(1, t0, 0),
    Claim,
    Transaction { ..claim_all_tx(), extra_signatories: [merchant] },
  )
}

test fail_claim_keeps_merchant_surplus() fail {
  // Seized is capped at A - repaid = 25 ada; the merchant must get 25 back.
  let from = active(1, t0, 75_000_000)
  let tx = claim_tx(
    from,
    t0 + term_ms,
    [tagged(supplier_addr(), from_lovelace(collateral))],
  )
  spend(from, Claim, tx)
}

test fail_claim_without_burn() fail {
  spend(active(1, t0, 0), Claim, Transaction { ..claim_all_tx(), mint: zero })
}

test fail_claim_two_line_inputs() fail {
  let second = Input {
    output_reference: OutputReference {
      transaction_id: line_ref.transaction_id,
      output_index: 1,
    },
    output: line_output(active(1, t0, 0), line_value(min_ada + collateral)),
  }
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [
      line_input(active(1, t0, 0), line_value(min_ada + collateral)),
      second,
    ],
  }
  spend(active(1, t0, 0), Claim, tx)
}

// ------------------------- NEGATIVE: ISOLATED CHECKS --------------------------

test fail_spend_fake_line_without_token() fail {
  // A UTxO at the script address without the line token is not a line.
  let tx = Transaction {
    ..cancel_tx(),
    inputs: [line_input(opened(), from_lovelace(min_ada))],
  }
  spend(opened(), Cancel, tx)
}

test fail_release_with_mint() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    mint: from_asset(script, "other", 1),
  }
  spend(accepted(), Release, tx)
}

test fail_repay_with_mint() fail {
  let tx = Transaction { ..repay_tx(), mint: from_asset(script, "other", 1) }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_open_mints_name_other_than_seed_hash() fail {
  // The minted name must be the seed hash even if an output holds that name.
  let tx = Transaction { ..open_tx(), mint: from_asset(script, "fake", 1) }
  mint(Open { seed }, tx)
}

test fail_open_with_reference_script() fail {
  let tx = Transaction {
    ..open_tx(),
    outputs: [
      Output {
        ..line_output(opened(), line_value(min_ada)),
        reference_script: Some(other_script),
      },
    ],
  }
  mint(Open { seed }, tx)
}

test fail_open_with_tranche_start_preset() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), tranche_start: 1 }))
}

test fail_open_with_repaid_preset() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), repaid: 1 }))
}

test fail_open_asset_name_too_long() fail {
  let d = LineDatum {
    ..opened(),
    asset_policy: usd_policy,
    asset_name: #"000000000000000000000000000000000000000000000000000000000000000000",
  }
  mint(Open { seed }, open_with(d))
}

test fail_open_bad_supplier_key_signed() fail {
  // Signed by the malformed key itself, so only the length check rejects it.
  let tx = Transaction {
    ..open_with(LineDatum { ..opened(), supplier: #"01" }),
    extra_signatories: [#"01"],
  }
  mint(Open { seed }, tx)
}

test fail_open_bad_merchant_key_length() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), merchant: #"02" }))
}

test fail_open_zero_installments() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), installments: 0 }))
}

test fail_open_fee_above_max() fail {
  let tx = Transaction {
    ..open_with(LineDatum { ..opened(), fee_bps: 1001 }),
    reference_inputs: [settings_input(False, 1001)],
  }
  mint(Open { seed }, tx)
}

test fail_open_negative_fee() fail {
  let tx = Transaction {
    ..open_with(LineDatum { ..opened(), fee_bps: -1 }),
    reference_inputs: [settings_input(False, -1)],
  }
  mint(Open { seed }, tx)
}

test open_token_line() {
  let d = LineDatum {
    ..opened(),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  mint(Open { seed }, open_with(d))
}
