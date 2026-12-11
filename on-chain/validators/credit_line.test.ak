//// Tests of the credit_line validator: one positive test per transition, then
//// negative tests per precondition and per threat (docs/design.md section 5).

use aiken/collection/list
use aiken/interval.{Interval, IntervalBound, NegativeInfinity, PositiveInfinity}
use aiken/primitive/bytearray
use cardano/address.{
  Address, Inline, Pointer, Script, VerificationKey, from_script,
  from_verification_key,
}
use cardano/assets.{Assets, add, from_asset, from_lovelace, zero}
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use creditizi/fuzzers.{and_then, int_between, map}
use creditizi/line
use creditizi/schedule.{tier_min_bps}
use creditizi/types.{
  Accept, Burn, Cancel, Claim, Close, CloseWithReceipt, LineDatum, MintAction,
  MintReceipt, Open, Params, ProtocolSettings, ReceiptDatum, Release, Repay,
  SpendAction,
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

fn stranger_addr() -> Address {
  from_verification_key(stranger)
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
    deposit: min_ada,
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
    outputs: [tagged(supplier_addr(), from_lovelace(min_ada))],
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
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral)),
    ],
    mint: burn_one(),
    extra_signatories: signers,
  }
}

/// Claim transaction; `claim_all_tx` claims at the first checkpoint with
/// nothing repaid: the supplier seizes the whole collateral (min(C, A) = C)
/// and gets its deposit back; nothing is left for the merchant.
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
    [tagged(supplier_addr(), from_lovelace(collateral + min_ada))],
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
  // 75 ada repaid, due passed: seized = min(50, 25) = 25, merchant gets 25,
  // the supplier also gets its deposit back.
  let from = active(1, t0, 75_000_000)
  let tx = claim_tx(
    from,
    t0 + term_ms,
    [
      tagged(supplier_addr(), from_lovelace(25_000_000 + min_ada)),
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

test fail_close_outstanding_with_supplier_cosign() fail {
  // An outstanding balance blocks Close even when the supplier co-signs.
  let from = active(1, t0, amount - 1)
  spend(from, Close, close_tx(from, [merchant, supplier]))
}

test fail_close_signed_by_supplier_only() fail {
  let from = active(3, t0, amount)
  spend(from, Close, close_tx(from, [supplier]))
}

test fail_close_collateral_short() fail {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral - 1)),
    ],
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
    [tagged(supplier_addr(), from_lovelace(collateral + min_ada))],
  )
  spend(active(1, t0, 0), Claim, tx)
}

test fail_claim_when_on_schedule() fail {
  // 25 ada repaid covers the first checkpoint.
  let from = active(1, t0, 25_000_000)
  let tx = claim_tx(
    from,
    t0 + 2 * period_ms - 1,
    [tagged(supplier_addr(), from_lovelace(collateral + min_ada))],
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
    [tagged(supplier_addr(), from_lovelace(collateral + min_ada))],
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

// --------------------------- AUDIT FIXES: H1 / M1 -----------------------------

test close_merchant_only_when_supplier_never_released() {
  // H1: the supplier never releases; the merchant alone recovers collateral.
  let tx = close_tx(accepted(), [merchant])
  spend(accepted(), Close, tx) && mint(Burn, tx)
}

test close_early_merchant_only_when_settled() {
  // H1: released < N but the current tranche is fully repaid.
  let from = active(1, t0, amount)
  spend(from, Close, close_tx(from, [merchant]))
}

test fail_close_outstanding_merchant_only() fail {
  let from = active(1, t0, 0)
  spend(from, Close, close_tx(from, [merchant]))
}

test close_merchant_only_without_settings() {
  // M1: Close never reads Settings, even on an early close.
  let from = active(1, t0, amount)
  let tx = Transaction { ..close_tx(from, [merchant]), reference_inputs: [] }
  spend(from, Close, tx)
}

test close_early_while_paused() {
  let tx = Transaction {
    ..close_tx(accepted(), [merchant]),
    reference_inputs: [settings_input(True, fee_bps)],
  }
  spend(accepted(), Close, tx)
}

// ------------------------------ AUDIT FIXES: M2 -------------------------------

test open_with_supplier_stake_key() {
  let d = LineDatum {
    ..opened(),
    supplier_address: supplier_addr() |> address.with_delegation_key(stranger),
  }
  mint(Open { seed }, open_with(d))
}

test open_with_merchant_stake_script() {
  let d = LineDatum {
    ..opened(),
    merchant_address: merchant_addr()
      |> address.with_delegation_script(other_script),
  }
  mint(Open { seed }, open_with(d))
}

test fail_open_supplier_address_is_line_script() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), supplier_address: line_addr() }),
  )
}

test fail_open_merchant_address_is_line_script() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), merchant_address: line_addr() }),
  )
}

test fail_open_supplier_address_other_script() fail {
  mint(
    Open { seed },
    open_with(
      LineDatum { ..opened(), supplier_address: from_script(other_script) },
    ),
  )
}

test fail_open_supplier_address_27_byte_key() fail {
  let key27 = bytearray.drop(supplier, 1)
  mint(
    Open { seed },
    open_with(
      LineDatum { ..opened(), supplier_address: from_verification_key(key27) },
    ),
  )
}

test fail_open_merchant_stake_27_bytes() fail {
  let d = LineDatum {
    ..opened(),
    merchant_address: merchant_addr()
      |> address.with_delegation_key(bytearray.drop(stranger, 1)),
  }
  mint(Open { seed }, open_with(d))
}

test fail_open_supplier_address_other_key() fail {
  mint(
    Open { seed },
    open_with(
      LineDatum {
        ..opened(),
        supplier_address: from_verification_key(stranger),
      },
    ),
  )
}

test fail_open_merchant_address_other_key() fail {
  mint(
    Open { seed },
    open_with(LineDatum { ..opened(), merchant_address: supplier_addr() }),
  )
}

test fail_open_supplier_stake_pointer() fail {
  let d = LineDatum {
    ..opened(),
    supplier_address: Address {
      ..supplier_addr(),
      stake_credential: Some(
        Pointer { slot_number: 1, transaction_index: 0, certificate_index: 0 },
      ),
    },
  }
  mint(Open { seed }, open_with(d))
}

test fail_open_merchant_stake_is_line_script() fail {
  let d = LineDatum {
    ..opened(),
    merchant_address: merchant_addr() |> address.with_delegation_script(script),
  }
  mint(Open { seed }, open_with(d))
}

// ------------------------------ AUDIT FIXES: L1 -------------------------------

/// A line topped up with 5 ada above min ada and collateral.
const top_up = 5_000_000

test fail_close_omits_min_ada_deposit() fail {
  // The deposit goes to the merchant instead of the supplier.
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [tagged(merchant_addr(), from_lovelace(min_ada + collateral))],
  }
  spend(from, Close, tx)
}

test close_returns_top_up() {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + collateral + top_up))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral + top_up)),
    ],
  }
  spend(from, Close, tx)
}

test fail_close_omits_top_up() fail {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + collateral + top_up))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada + top_up)),
      tagged(merchant_addr(), from_lovelace(collateral)),
    ],
  }
  spend(from, Close, tx)
}

/// Token line holding `usd` collateral and min ada.
fn usd_line(repaid: Int) -> (LineDatum, Assets) {
  let d = LineDatum {
    ..active(1, t0, repaid),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  let v = from_lovelace(min_ada)
    |> add(usd_policy, usd_name, collateral)
    |> add(script, lid(), 1)
  (d, v)
}

test close_token_line_returns_collateral_and_deposit() {
  // Merchant min ada comes from another input; the supplier gets the deposit.
  let (d, v) = usd_line(amount)
  let tx = Transaction {
    ..close_tx(d, [merchant]),
    inputs: [line_input(d, v), wallet_input(seed)],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(
        merchant_addr(),
        from_lovelace(1_200_000) |> add(usd_policy, usd_name, collateral),
      ),
    ],
  }
  spend(d, Close, tx)
}

test fail_close_token_line_omits_ada() fail {
  // The supplier receives less than its deposit.
  let (d, v) = usd_line(amount)
  let tx = Transaction {
    ..close_tx(d, [merchant]),
    inputs: [line_input(d, v)],
    outputs: [
      tagged(supplier_addr(), from_lovelace(1_200_000)),
      tagged(
        merchant_addr(),
        from_lovelace(min_ada - 1_200_000)
          |> add(usd_policy, usd_name, collateral),
      ),
    ],
  }
  spend(d, Close, tx)
}

test fail_claim_omits_supplier_deposit() fail {
  let tx = Transaction {
    ..claim_all_tx(),
    outputs: [
      tagged(supplier_addr(), from_lovelace(collateral)),
      tagged(merchant_addr(), from_lovelace(min_ada)),
    ],
  }
  spend(active(1, t0, 0), Claim, tx)
}

test fail_claim_omits_top_up() fail {
  let from = active(1, t0, 0)
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(from, line_value(min_ada + collateral + top_up))],
  }
  spend(from, Claim, tx)
}

test claim_returns_top_up_to_merchant() {
  let from = active(1, t0, 0)
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(from, line_value(min_ada + collateral + top_up))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(collateral + min_ada)),
      tagged(merchant_addr(), from_lovelace(top_up)),
    ],
  }
  spend(from, Claim, tx)
}

test claim_token_line_deposit_to_supplier() {
  // The supplier gets the seized tokens and its ada deposit.
  let (d, v) = usd_line(0)
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(d, v)],
    outputs: [
      tagged(
        supplier_addr(),
        from_lovelace(min_ada) |> add(usd_policy, usd_name, collateral),
      ),
    ],
  }
  spend(d, Claim, tx)
}

test fail_claim_token_line_keeps_ada() fail {
  // An ada top-up above the deposit belongs to the merchant.
  let (d, v) = usd_line(0)
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(d, add(v, "", "", top_up))],
    outputs: [
      tagged(
        supplier_addr(),
        from_lovelace(min_ada + top_up)
          |> add(usd_policy, usd_name, collateral),
      ),
    ],
  }
  spend(d, Claim, tx)
}

test claim_shared_address_requires_sum() {
  let from = LineDatum { ..active(1, t0, 0), merchant_address: supplier_addr() }
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(from, line_value(min_ada + collateral))],
    outputs: [tagged(supplier_addr(), from_lovelace(min_ada + collateral))],
  }
  spend(from, Claim, tx)
}

test fail_claim_shared_address_counted_once() fail {
  // One output of `seized` cannot also count as the merchant residual.
  let from = LineDatum { ..active(1, t0, 0), merchant_address: supplier_addr() }
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(from, line_value(min_ada + collateral))],
    outputs: [tagged(supplier_addr(), from_lovelace(collateral))],
  }
  spend(from, Claim, tx)
}

test fail_cancel_residual_elsewhere() fail {
  let tx = Transaction {
    ..cancel_tx(),
    outputs: [tagged(stranger_addr(), from_lovelace(min_ada))],
  }
  spend(opened(), Cancel, tx)
}

test fail_cancel_untagged_payment() fail {
  let tx = Transaction {
    ..cancel_tx(),
    outputs: [
      Output {
        address: supplier_addr(),
        value: from_lovelace(min_ada),
        datum: NoDatum,
        reference_script: None,
      },
    ],
  }
  spend(opened(), Cancel, tx)
}

test fail_cancel_omits_top_up() fail {
  let tx = Transaction {
    ..cancel_tx(),
    inputs: [line_input(opened(), line_value(min_ada + top_up))],
  }
  spend(opened(), Cancel, tx)
}

test cancel_returns_top_up() {
  let tx = Transaction {
    ..cancel_tx(),
    inputs: [line_input(opened(), line_value(min_ada + top_up))],
    outputs: [tagged(supplier_addr(), from_lovelace(min_ada + top_up))],
  }
  spend(opened(), Cancel, tx)
}

// ------------------------------ AUDIT FIXES: L2 -------------------------------

/// Final repayment of `rest` on the first tranche, with explicit payments.
fn final_repay_tx(rest: Int, outputs: List<Output>) -> Transaction {
  let from = active(1, t0, amount - rest)
  Transaction {
    ..placeholder,
    inputs: [line_input(from, line_value(min_ada + collateral))],
    outputs: [
      line_output(active(1, t0, amount), line_value(min_ada + collateral)),
      ..outputs
    ],
  }
}

test repay_small_amount_pays_fee_rounded_up() {
  // 99 * 100 / 10000 = 0.99: the fee is 1, the supplier share 98.
  let tx = final_repay_tx(
    99,
    [
      tagged(treasury_addr(), from_lovelace(1)),
      tagged(supplier_addr(), from_lovelace(98)),
    ],
  )
  spend(active(1, t0, amount - 99), Repay { amount: 99 }, tx)
}

test fail_repay_small_amount_without_fee() fail {
  // Under floor rounding the fee was 0 and no treasury output was needed.
  let tx = final_repay_tx(99, [tagged(supplier_addr(), from_lovelace(99))])
  spend(active(1, t0, amount - 99), Repay { amount: 99 }, tx)
}

// ------------------------------ AUDIT FIXES: L3 -------------------------------

test fail_repay_one_unit_below_minimum() fail {
  // Minimum is min(A - repaid, A / m) = 25 ada; 1 lovelace is rejected.
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(1)),
      tagged(supplier_addr(), from_lovelace(1)),
      line_output(active(1, t0, 1), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: 1 }, tx)
}

test fail_repay_just_below_installment() fail {
  let pay = amount / 4 - 1
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(pay)),
      tagged(supplier_addr(), from_lovelace(pay)),
      line_output(active(1, t0, pay), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: pay }, tx)
}

test repay_exact_installment() {
  let pay = amount / 4
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(250_000)),
      tagged(supplier_addr(), from_lovelace(pay - 250_000)),
      line_output(active(1, t0, pay), line_value(min_ada + collateral)),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: pay }, tx)
}

test repay_final_balance_below_installment() {
  // 10 ada left, below A / m = 25 ada: the exact balance is accepted.
  let tx = final_repay_tx(
    10_000_000,
    [
      tagged(treasury_addr(), from_lovelace(100_000)),
      tagged(supplier_addr(), from_lovelace(9_900_000)),
    ],
  )
  spend(active(1, t0, amount - 10_000_000), Repay { amount: 10_000_000 }, tx)
}

test fail_open_supplier_stake_script_27_bytes() fail {
  let d = LineDatum {
    ..opened(),
    supplier_address: supplier_addr()
      |> address.with_delegation_script(bytearray.drop(other_script, 1)),
  }
  mint(Open { seed }, open_with(d))
}

// ------------------------------ AUDIT FIXES: L-A ------------------------------

/// Close of a line that was opened but never accepted (collateral 0).
fn close_unaccepted_tx(signers: List<ByteArray>) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [line_input(opened(), line_value(min_ada))],
    outputs: [tagged(supplier_addr(), from_lovelace(min_ada))],
    mint: burn_one(),
    extra_signatories: signers,
  }
}

test fail_close_unaccepted_line_merchant_only() fail {
  spend(opened(), Close, close_unaccepted_tx([merchant]))
}

test fail_close_unaccepted_line_with_supplier_cosign() fail {
  spend(opened(), Close, close_unaccepted_tx([merchant, supplier]))
}

test cancel_still_ends_unaccepted_line() {
  spend(opened(), Cancel, close_unaccepted_tx([supplier]))
}

// ------------------------------ AUDIT FIXES: L-B ------------------------------

test open_with_larger_deposit() {
  let d = LineDatum { ..opened(), deposit: min_ada + top_up }
  let tx = Transaction {
    ..open_tx(),
    outputs: [line_output(d, line_value(min_ada + top_up))],
  }
  mint(Open { seed }, tx)
}

test fail_open_deposit_above_output_lovelace() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), deposit: min_ada + 1 }))
}

test fail_open_deposit_below_output_lovelace() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), deposit: min_ada - 1 }))
}

test fail_open_negative_deposit() fail {
  mint(Open { seed }, open_with(LineDatum { ..opened(), deposit: -1 }))
}

test fail_accept_deposit_tampered() fail {
  let tx = Transaction {
    ..accept_tx(),
    outputs: [
      line_output(
        LineDatum { ..accepted(), deposit: 0 },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(opened(), Accept, tx)
}

test fail_release_deposit_tampered() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    outputs: [
      tagged(merchant_addr(), from_lovelace(amount)),
      line_output(
        LineDatum {
          ..accepted(),
          released: 1,
          tranche_start: t0 + hour,
          repaid: 0,
          deposit: min_ada + collateral,
        },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(accepted(), Release, tx)
}

test fail_repay_deposit_tampered() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [
      tagged(treasury_addr(), from_lovelace(300_000)),
      tagged(supplier_addr(), from_lovelace(29_700_000)),
      line_output(
        LineDatum { ..active(1, t0, repay_amount), deposit: 0 },
        line_value(min_ada + collateral),
      ),
    ],
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_close_withholds_supplier_deposit() fail {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [tagged(merchant_addr(), from_lovelace(collateral))],
  }
  spend(from, Close, tx)
}

test fail_close_supplier_deposit_untagged() fail {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [
      Output {
        address: supplier_addr(),
        value: from_lovelace(min_ada),
        datum: NoDatum,
        reference_script: None,
      },
      tagged(merchant_addr(), from_lovelace(collateral)),
    ],
  }
  spend(from, Close, tx)
}

test fail_close_supplier_deposit_one_short() fail {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada - 1)),
      tagged(merchant_addr(), from_lovelace(collateral + 1)),
    ],
  }
  spend(from, Close, tx)
}

test close_uses_datum_deposit_not_min_ada() {
  // A larger deposit locked at Open is what the supplier gets back.
  let from = LineDatum { ..active(3, t0, amount), deposit: min_ada + top_up }
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + top_up + collateral))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada + top_up)),
      tagged(merchant_addr(), from_lovelace(collateral)),
    ],
  }
  spend(from, Close, tx)
}

test close_shared_address_requires_sum() {
  let from = LineDatum {
    ..active(3, t0, amount),
    merchant_address: supplier_addr(),
  }
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [tagged(supplier_addr(), from_lovelace(min_ada + collateral))],
  }
  spend(from, Close, tx)
}

test fail_close_shared_address_counted_once() fail {
  // One output of `collateral` cannot also count as the supplier deposit.
  let from = LineDatum {
    ..active(3, t0, amount),
    merchant_address: supplier_addr(),
  }
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [tagged(supplier_addr(), from_lovelace(collateral))],
  }
  spend(from, Close, tx)
}

test fail_claim_withholds_supplier_deposit() fail {
  // The supplier gets only the seized collateral; the deposit is missing.
  let tx = Transaction {
    ..claim_all_tx(),
    outputs: [tagged(supplier_addr(), from_lovelace(collateral))],
  }
  spend(active(1, t0, 0), Claim, tx)
}

test fail_claim_deposit_to_merchant() fail {
  let from = active(1, t0, 75_000_000)
  let tx = claim_tx(
    from,
    t0 + term_ms,
    [
      tagged(supplier_addr(), from_lovelace(25_000_000)),
      tagged(merchant_addr(), from_lovelace(25_000_000 + min_ada)),
    ],
  )
  spend(from, Claim, tx)
}

test fail_claim_token_line_withholds_deposit() fail {
  let (d, v) = usd_line(0)
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(d, v)],
    outputs: [
      tagged(
        supplier_addr(),
        from_lovelace(1_200_000) |> add(usd_policy, usd_name, collateral),
      ),
      tagged(merchant_addr(), from_lovelace(min_ada)),
    ],
  }
  spend(d, Claim, tx)
}

// Property tests over the Close and Claim payout split, for any top-up.

test prop_close_split_with_top_up(extra via int_between(0, 1_000_000_000)) {
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + collateral + extra))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral + extra)),
    ],
  }
  spend(from, Close, tx)
}

test prop_close_rejects_short_deposit(short via int_between(1, min_ada)) {
  // Whatever is withheld from the supplier deposit, Close returns False.
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada - short)),
      tagged(merchant_addr(), from_lovelace(collateral + short)),
    ],
  }
  !spend(from, Close, tx)
}

test prop_claim_split_with_top_up(extra via int_between(0, 1_000_000_000)) {
  let from = active(1, t0, 0)
  let tx = Transaction {
    ..claim_all_tx(),
    inputs: [line_input(from, line_value(min_ada + collateral + extra))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(collateral + min_ada)),
      tagged(merchant_addr(), from_lovelace(extra)),
    ],
  }
  spend(from, Claim, tx)
}

// ------------------------- AUDIT FIXES: L-B REGRESSIONS -----------------------

/// Ada line with a deposit above min ada, 75 ada repaid on the first tranche.
fn large_deposit_line() -> LineDatum {
  LineDatum { ..active(1, t0, 75_000_000), deposit: min_ada + top_up }
}

test claim_partial_ada_line_large_deposit_exact_split() {
  // seized = min(50, 25) = 25: supplier gets 25 + deposit, merchant 25.
  let from = large_deposit_line()
  let tx = Transaction {
    ..claim_tx(
      from,
      t0 + term_ms,
      [
        tagged(supplier_addr(), from_lovelace(25_000_000 + min_ada + top_up)),
        tagged(merchant_addr(), from_lovelace(25_000_000)),
      ],
    ),
    inputs: [line_input(from, line_value(min_ada + top_up + collateral))],
  }
  spend(from, Claim, tx)
}

test fail_claim_partial_ada_line_large_deposit_supplier_one_more() fail {
  let from = large_deposit_line()
  let tx = Transaction {
    ..claim_tx(
      from,
      t0 + term_ms,
      [
        tagged(supplier_addr(), from_lovelace(25_000_001 + min_ada + top_up)),
        tagged(merchant_addr(), from_lovelace(24_999_999)),
      ],
    ),
    inputs: [line_input(from, line_value(min_ada + top_up + collateral))],
  }
  spend(from, Claim, tx)
}

test release_accepts_supplier_lovelace_top_up() {
  let from = accepted()
  let tx = Transaction {
    ..release_tx(from),
    outputs: [
      tagged(merchant_addr(), from_lovelace(amount)),
      line_output(
        LineDatum { ..from, released: 1, tranche_start: t0 + hour, repaid: 0 },
        line_value(min_ada + collateral + 1_000_000),
      ),
    ],
  }
  spend(from, Release, tx)
}

test close_pays_supplier_release_top_up_to_merchant() {
  // The 1 ada the supplier added on Release is paid to the merchant on Close.
  let from = active(3, t0, amount)
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + collateral + 1_000_000))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral + 1_000_000)),
    ],
  }
  spend(from, Close, tx)
}

test fail_close_supplier_takes_deposit_plus_one() fail {
  let from = LineDatum { ..active(3, t0, amount), deposit: min_ada + top_up }
  let tx = Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + top_up + collateral))],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada + top_up + 1)),
      tagged(merchant_addr(), from_lovelace(collateral - 1)),
    ],
  }
  spend(from, Close, tx)
}

// ----------------------- LAYER 2: HISTORY TIERS -------------------------------

/// Line ids of earlier completed lines of the same merchant.
const past_a = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const past_b = #"b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2"

const past_c = #"c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3"

const past_d = #"d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4"

const past_e = #"e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5"

/// Receipt of an earlier ada line of 3 tranches of `amount`.
fn receipt_datum(id: ByteArray) -> ReceiptDatum {
  ReceiptDatum {
    line_id: id,
    merchant,
    supplier,
    asset_policy: "",
    asset_name: "",
    volume: amount * 3,
  }
}

fn receipt_value(id: ByteArray) -> Assets {
  from_lovelace(min_ada) |> add(script, line.receipt_name_of(id), 1)
}

/// A reference input with any address, value and datum.
fn ref_input(index: Int, address: Address, value: Assets, datum: Data) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c",
      output_index: index,
    },
    output: Output {
      address,
      value,
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

/// A genuine receipt UTxO for datum `r`.
fn receipt_ref(index: Int, r: ReceiptDatum) -> Input {
  ref_input(index, line_addr(), receipt_value(r.line_id), r)
}

fn good_receipt(index: Int, id: ByteArray) -> Input {
  receipt_ref(index, receipt_datum(id))
}

/// The first `k` of five distinct valid receipts.
fn receipts(k: Int) -> List<Input> {
  list.take(
    [
      good_receipt(0, past_a),
      good_receipt(1, past_b),
      good_receipt(2, past_c),
      good_receipt(3, past_d),
      good_receipt(4, past_e),
    ],
    k,
  )
}

/// Open of the default ada line at `bps`, with `refs` next to Settings.
fn open_tiered(bps: Int, refs: List<Input>) -> Transaction {
  Transaction {
    ..open_with(LineDatum { ..opened(), collateral_bps: bps }),
    reference_inputs: [settings_input(False, fee_bps), ..refs],
  }
}

fn open_ok(bps: Int, refs: List<Input>) -> Bool {
  mint(Open { seed }, open_tiered(bps, refs))
}

// Tier boundaries.

test open_new_merchant_at_5000() {
  open_ok(5000, [])
}

test fail_open_new_merchant_at_4999() fail {
  open_ok(4999, [])
}

test open_one_receipt_at_4500() {
  open_ok(4500, receipts(1))
}

test fail_open_one_receipt_at_4499() fail {
  open_ok(4499, receipts(1))
}

test open_two_receipts_at_4500() {
  open_ok(4500, receipts(2))
}

test fail_open_two_receipts_at_4499() fail {
  open_ok(4499, receipts(2))
}

test fail_open_two_receipts_at_4000() fail {
  open_ok(4000, receipts(2))
}

test open_three_receipts_at_4000() {
  open_ok(4000, receipts(3))
}

test fail_open_three_receipts_at_3999() fail {
  open_ok(3999, receipts(3))
}

test open_five_receipts_at_4000() {
  open_ok(4000, receipts(5))
}

test fail_open_five_receipts_at_3999() fail {
  open_ok(3999, receipts(5))
}

test open_with_receipts_supplier_may_ask_more() {
  open_ok(7500, receipts(3))
}

test open_receipt_before_settings_reference() {
  let tx = Transaction {
    ..open_tiered(4500, []),
    reference_inputs: [good_receipt(0, past_a), settings_input(False, fee_bps)],
  }
  mint(Open { seed }, tx)
}

test open_ignores_non_receipt_reference_inputs() {
  // A line UTxO and a wallet UTxO as reference inputs are ignored, not errors.
  let line_ref_input =
    ref_input(8, line_addr(), line_value(min_ada + collateral), accepted())
  let wallet_ref_input =
    ref_input(9, merchant_addr(), from_lovelace(min_ada), receipt_datum(past_b))
  open_ok(4500, [line_ref_input, wallet_ref_input, good_receipt(0, past_a)])
}

test fail_open_only_non_receipt_reference_inputs() fail {
  let line_ref_input =
    ref_input(8, line_addr(), line_value(min_ada + collateral), accepted())
  open_ok(4500, [line_ref_input])
}

test fail_open_receipt_with_datum_hash() fail {
  let r = good_receipt(0, past_a)
  let hashed = Input {
    ..r,
    output: Output { ..r.output, datum: DatumHash(#"00") },
  }
  open_ok(4500, [hashed])
}

test open_token_line_with_token_receipt() {
  let d = LineDatum {
    ..opened(),
    asset_policy: usd_policy,
    asset_name: usd_name,
    collateral_bps: 4500,
  }
  let r = ReceiptDatum {
    ..receipt_datum(past_a),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  let tx = Transaction {
    ..open_with(d),
    reference_inputs: [settings_input(False, fee_bps), receipt_ref(0, r)],
  }
  mint(Open { seed }, tx)
}

test open_receipt_from_other_supplier_counts() {
  // History belongs to the merchant, whichever supplier the receipt names.
  let r = ReceiptDatum { ..receipt_datum(past_a), supplier: stranger }
  open_ok(4500, [receipt_ref(0, r)])
}

test open_receipt_volume_equal_to_tranche() {
  let r = ReceiptDatum { ..receipt_datum(past_a), volume: amount }
  open_ok(4500, [receipt_ref(0, r)])
}

// Attacks on the receipt count at Open.

test fail_open_fake_receipt_other_policy() fail {
  let value =
    from_lovelace(min_ada)
      |> add(other_script, line.receipt_name_of(past_a), 1)
  open_ok(4500, [ref_input(0, line_addr(), value, receipt_datum(past_a))])
}

test fail_open_receipt_outside_script_address() fail {
  let address = from_script(other_script)
  open_ok(
    4500,
    [ref_input(0, address, receipt_value(past_a), receipt_datum(past_a))],
  )
}

test fail_open_receipt_wrong_name_for_datum() fail {
  // Token of a different line than the one its datum names.
  open_ok(
    4500,
    [ref_input(0, line_addr(), receipt_value(past_b), receipt_datum(past_a))],
  )
}

test fail_open_receipt_named_as_line_token() fail {
  // A line token (name = line_id) is not a receipt.
  let value = from_lovelace(min_ada) |> add(script, past_a, 1)
  open_ok(4500, [ref_input(0, line_addr(), value, receipt_datum(past_a))])
}

test fail_open_receipt_quantity_two() fail {
  let value = receipt_value(past_a) |> add(script, line.receipt_name_of(past_a), 1)
  open_ok(4500, [ref_input(0, line_addr(), value, receipt_datum(past_a))])
}

test fail_open_receipt_with_extra_own_token() fail {
  let value = receipt_value(past_a) |> add(script, past_b, 1)
  open_ok(4500, [ref_input(0, line_addr(), value, receipt_datum(past_a))])
}

test fail_open_receipt_of_other_merchant() fail {
  let r = ReceiptDatum { ..receipt_datum(past_a), merchant: stranger }
  open_ok(4500, [receipt_ref(0, r)])
}

test fail_open_receipt_other_asset_policy() fail {
  let r = ReceiptDatum {
    ..receipt_datum(past_a),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  open_ok(4500, [receipt_ref(0, r)])
}

test fail_open_receipt_other_asset_name() fail {
  // Token line in USD, receipt of a line in another token of the same policy.
  let d = LineDatum {
    ..opened(),
    asset_policy: usd_policy,
    asset_name: usd_name,
    collateral_bps: 4500,
  }
  let r = ReceiptDatum {
    ..receipt_datum(past_a),
    asset_policy: usd_policy,
    asset_name: "EUR",
  }
  let tx = Transaction {
    ..open_with(d),
    reference_inputs: [settings_input(False, fee_bps), receipt_ref(0, r)],
  }
  mint(Open { seed }, tx)
}

test fail_open_receipt_volume_below_tranche() fail {
  let r = ReceiptDatum { ..receipt_datum(past_a), volume: amount - 1 }
  open_ok(4500, [receipt_ref(0, r)])
}

test open_same_receipt_twice_counts_once() {
  open_ok(4500, [good_receipt(0, past_a), good_receipt(0, past_a)])
}

test fail_open_same_receipt_twice_counts_once() fail {
  // a, a, b are two distinct receipts: 45% tier, not 40%.
  open_ok(
    4000,
    [good_receipt(0, past_a), good_receipt(0, past_a), good_receipt(1, past_b)],
  )
}

test fail_open_same_line_id_in_two_utxos_counts_once() fail {
  open_ok(
    4000,
    [good_receipt(0, past_a), good_receipt(1, past_a), good_receipt(2, past_b)],
  )
}

test fail_open_bad_receipts_do_not_fill_top_tier() fail {
  // Two valid receipts and one of another merchant: still the 45% tier.
  let foreign = ReceiptDatum { ..receipt_datum(past_c), merchant: stranger }
  open_ok(4000, [receipt_ref(2, foreign), ..receipts(2)])
}

// Property tests over the tiers.

/// (bps, k): any `bps` in [lo, hi] and 0 to 5 valid receipts.
fn bps_and_receipts(lo: Int, hi: Int) -> Fuzzer<(Int, Int)> {
  and_then(int_between(lo, hi), fn(bps) { map(int_between(0, 5), fn(k) { (bps, k) }) })
}

test prop_open_below_floor_always_fails(
  case via bps_and_receipts(0, 3999),
) {
  let (bps, k) = case
  !open_ok(bps, receipts(k))
}

test prop_open_below_tier_min_fails(case via bps_and_receipts(1, 1000)) {
  let (short, k) = case
  !open_ok(tier_min_bps(k) - short, receipts(k))
}

test prop_open_at_or_above_tier_min_passes(case via bps_and_receipts(0, 5000)) {
  // tier_min_bps(k) + extra stays within 10000 for any k.
  let (extra, k) = case
  open_ok(tier_min_bps(k) + extra, receipts(k))
}

// Close with a receipt of completion.

/// A fully completed line: all 3 tranches released and the last one repaid.
fn done() -> LineDatum {
  active(3, t0, amount)
}

fn own_receipt() -> ReceiptDatum {
  receipt_datum(lid())
}

fn receipt_name() -> ByteArray {
  line.receipt_name_of(lid())
}

fn receipt_mint() -> Assets {
  burn_one() |> add(script, receipt_name(), 1)
}

fn receipt_output_with(address: Address, value: Assets, datum: Data) -> Output {
  Output { address, value, datum: InlineDatum(datum), reference_script: None }
}

fn receipt_output() -> Output {
  receipt_output_with(line_addr(), receipt_value(lid()), own_receipt())
}

/// Close of `from` with the receipt output; the merchant funds its min ada
/// from a wallet input.
fn close_receipt_tx(from: LineDatum, receipt: Output) -> Transaction {
  Transaction {
    ..close_tx(from, [merchant]),
    inputs: [line_input(from, line_value(min_ada + collateral)), wallet_input(seed)],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral)),
      receipt,
    ],
    mint: receipt_mint(),
  }
}

fn receipt_tx() -> Transaction {
  close_receipt_tx(done(), receipt_output())
}

/// Spend and mint handlers on a receipt transaction.
fn closes_with_receipt(from: LineDatum, tx: Transaction) -> Bool {
  spend(from, CloseWithReceipt, tx) && mint(MintReceipt, tx)
}

test close_with_receipt_mints_receipt() {
  closes_with_receipt(done(), receipt_tx())
}

test close_with_receipt_extra_lovelace_in_receipt() {
  let receipt =
    receipt_output_with(
      line_addr(),
      receipt_value(lid()) |> add("", "", 3_000_000),
      own_receipt(),
    )
  closes_with_receipt(done(), close_receipt_tx(done(), receipt))
}

test close_with_receipt_token_line() {
  let (d0, v) = usd_line(amount)
  let d = LineDatum { ..d0, released: 3 }
  let r = ReceiptDatum {
    ..own_receipt(),
    asset_policy: usd_policy,
    asset_name: usd_name,
  }
  let tx = Transaction {
    ..receipt_tx(),
    inputs: [line_input(d, v), wallet_input(seed)],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(
        merchant_addr(),
        from_lovelace(1_200_000) |> add(usd_policy, usd_name, collateral),
      ),
      receipt_output_with(line_addr(), receipt_value(lid()), r),
    ],
  }
  closes_with_receipt(d, tx)
}

test close_with_receipt_while_paused() {
  let tx = Transaction {
    ..receipt_tx(),
    reference_inputs: [settings_input(True, fee_bps)],
  }
  closes_with_receipt(done(), tx)
}

test plain_close_of_completed_line_mints_nothing() {
  // The merchant may always close without a receipt.
  let tx = close_tx(done(), [merchant])
  spend(done(), Close, tx) && mint(Burn, tx)
}

test fail_plain_close_mints_receipt() fail {
  spend(done(), Close, receipt_tx())
}

test fail_burn_redeemer_mints_receipt() fail {
  mint(Burn, receipt_tx())
}

test fail_close_with_receipt_without_receipt_mint() fail {
  // CloseWithReceipt cannot be used as a plain Close.
  let tx = close_tx(done(), [merchant])
  spend(done(), CloseWithReceipt, tx)
}

test fail_receipt_released_below_count() fail {
  let from = active(2, t0, amount)
  spend(from, CloseWithReceipt, close_receipt_tx(from, receipt_output()))
}

test fail_receipt_repaid_below_amount() fail {
  let from = active(3, t0, amount - 1)
  spend(from, CloseWithReceipt, close_receipt_tx(from, receipt_output()))
}

test fail_receipt_unreleased_accepted_line() fail {
  let from = accepted()
  spend(from, CloseWithReceipt, close_receipt_tx(from, receipt_output()))
}

test fail_receipt_signed_by_supplier() fail {
  let tx = Transaction { ..receipt_tx(), extra_signatories: [supplier] }
  spend(done(), CloseWithReceipt, tx)
}

test fail_receipt_supplier_payout_short() fail {
  let tx = Transaction {
    ..receipt_tx(),
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada - 1)),
      tagged(merchant_addr(), from_lovelace(collateral + 1)),
      receipt_output(),
    ],
  }
  spend(done(), CloseWithReceipt, tx)
}

test fail_receipt_funded_from_merchant_payout() fail {
  // The receipt min ada cannot come out of the merchant's share.
  let tx = Transaction {
    ..receipt_tx(),
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral - min_ada)),
      receipt_output(),
    ],
  }
  spend(done(), CloseWithReceipt, tx)
}

test fail_receipt_two_line_inputs() fail {
  // Double satisfaction: one set of payouts and one receipt for two lines.
  let second = Input {
    output_reference: OutputReference {
      transaction_id: line_ref.transaction_id,
      output_index: 1,
    },
    output: line_output(done(), line_value(min_ada + collateral)),
  }
  let tx = Transaction {
    ..receipt_tx(),
    inputs: [line_input(done(), line_value(min_ada + collateral)), second],
  }
  spend(done(), CloseWithReceipt, tx)
}

test fail_receipt_mint_two_line_inputs() fail {
  let second = Input {
    output_reference: OutputReference {
      transaction_id: line_ref.transaction_id,
      output_index: 1,
    },
    output: line_output(done(), line_value(min_ada + collateral)),
  }
  let tx = Transaction {
    ..receipt_tx(),
    inputs: [line_input(done(), line_value(min_ada + collateral)), second],
  }
  mint(MintReceipt, tx)
}

// Receipt datum, field by field.

fn receipt_with(r: ReceiptDatum) -> Transaction {
  close_receipt_tx(
    done(),
    receipt_output_with(line_addr(), receipt_value(lid()), r),
  )
}

test fail_receipt_datum_wrong_line_id() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), line_id: past_a }),
  )
}

test fail_receipt_datum_wrong_merchant() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), merchant: stranger }),
  )
}

test fail_receipt_datum_wrong_supplier() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), supplier: stranger }),
  )
}

test fail_receipt_datum_wrong_asset_policy() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), asset_policy: usd_policy }),
  )
}

test fail_receipt_datum_wrong_asset_name() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), asset_name: usd_name }),
  )
}

test fail_receipt_datum_volume_inflated() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), volume: amount * 3 + 1 }),
  )
}

test fail_receipt_datum_volume_one_tranche() fail {
  spend(
    done(),
    CloseWithReceipt,
    receipt_with(ReceiptDatum { ..own_receipt(), volume: amount }),
  )
}

/// A receipt datum with one extra field.
type PaddedReceipt {
  line_id: ByteArray,
  merchant: ByteArray,
  supplier: ByteArray,
  asset_policy: ByteArray,
  asset_name: ByteArray,
  volume: Int,
  extra: Int,
}

test fail_receipt_datum_extra_field() fail {
  let padded =
    PaddedReceipt {
      line_id: lid(),
      merchant,
      supplier,
      asset_policy: "",
      asset_name: "",
      volume: amount * 3,
      extra: 0,
    }
  spend(
    done(),
    CloseWithReceipt,
    close_receipt_tx(
      done(),
      receipt_output_with(line_addr(), receipt_value(lid()), padded),
    ),
  )
}

test fail_receipt_datum_hash() fail {
  let receipt = Output { ..receipt_output(), datum: DatumHash(#"00") }
  spend(done(), CloseWithReceipt, close_receipt_tx(done(), receipt))
}

// Receipt output address and value.

test fail_receipt_output_with_stake_credential() fail {
  let address =
    Address {
      payment_credential: Script(script),
      stake_credential: Some(Inline(VerificationKey(stranger))),
    }
  let receipt = receipt_output_with(address, receipt_value(lid()), own_receipt())
  spend(done(), CloseWithReceipt, close_receipt_tx(done(), receipt))
}

test fail_receipt_output_to_wallet() fail {
  let receipt =
    receipt_output_with(merchant_addr(), receipt_value(lid()), own_receipt())
  spend(done(), CloseWithReceipt, close_receipt_tx(done(), receipt))
}

test fail_receipt_output_with_extra_asset() fail {
  let receipt =
    receipt_output_with(
      line_addr(),
      receipt_value(lid()) |> add(usd_policy, usd_name, 1),
      own_receipt(),
    )
  spend(done(), CloseWithReceipt, close_receipt_tx(done(), receipt))
}

test fail_receipt_output_with_reference_script() fail {
  let receipt = Output { ..receipt_output(), reference_script: Some(script) }
  spend(done(), CloseWithReceipt, close_receipt_tx(done(), receipt))
}

// Receipt mint shape.

test fail_two_receipts_minted_spend() fail {
  let receipt =
    receipt_output_with(
      line_addr(),
      receipt_value(lid()) |> add(script, receipt_name(), 1),
      own_receipt(),
    )
  let tx = Transaction {
    ..close_receipt_tx(done(), receipt),
    mint: receipt_mint() |> add(script, receipt_name(), 1),
  }
  spend(done(), CloseWithReceipt, tx)
}

test fail_two_receipts_minted_policy() fail {
  let tx = Transaction {
    ..receipt_tx(),
    mint: receipt_mint() |> add(script, receipt_name(), 1),
  }
  mint(MintReceipt, tx)
}

test fail_two_receipts_in_two_outputs() fail {
  let tx = Transaction {
    ..receipt_tx(),
    outputs: [receipt_output(), ..receipt_tx().outputs],
    mint: receipt_mint() |> add(script, receipt_name(), 1),
  }
  spend(done(), CloseWithReceipt, tx)
}

test fail_receipt_of_other_line_name() fail {
  let tx = Transaction {
    ..receipt_tx(),
    mint: burn_one() |> add(script, line.receipt_name_of(past_a), 1),
  }
  mint(MintReceipt, tx)
}

test fail_receipt_without_burning_line() fail {
  let tx = Transaction {
    ..receipt_tx(),
    mint: from_asset(script, receipt_name(), 1),
  }
  mint(MintReceipt, tx)
}

test fail_receipt_mint_without_line_input() fail {
  let tx = Transaction {
    ..receipt_tx(),
    inputs: [wallet_input(seed)],
    mint: from_asset(script, receipt_name(), 1),
  }
  mint(MintReceipt, tx)
}

test fail_receipt_minted_at_open() fail {
  let tx = Transaction {
    ..open_tx(),
    mint: from_asset(script, lid(), 1) |> add(script, receipt_name(), 1),
  }
  mint(Open { seed }, tx)
}

test fail_receipt_redeemer_at_open() fail {
  let tx = Transaction {
    ..open_tx(),
    mint: from_asset(script, receipt_name(), 1),
  }
  mint(MintReceipt, tx)
}

test fail_receipt_minted_at_claim() fail {
  let from = active(1, t0, 0)
  let tx = Transaction {
    ..claim_all_tx(),
    outputs: [receipt_output(), ..claim_all_tx().outputs],
    mint: receipt_mint(),
  }
  spend(from, Claim, tx)
}

test fail_receipt_minted_at_cancel() fail {
  let tx = Transaction {
    ..cancel_tx(),
    outputs: [receipt_output(), ..cancel_tx().outputs],
    mint: receipt_mint(),
  }
  spend(opened(), Cancel, tx)
}

test fail_receipt_minted_at_repay() fail {
  let tx = Transaction {
    ..repay_tx(),
    outputs: [receipt_output(), ..repay_tx().outputs],
    mint: from_asset(script, receipt_name(), 1),
  }
  spend(active(1, t0, 0), Repay { amount: repay_amount }, tx)
}

test fail_receipt_minted_at_accept() fail {
  let tx = Transaction {
    ..accept_tx(),
    mint: from_asset(script, receipt_name(), 1),
  }
  spend(opened(), Accept, tx)
}

test fail_receipt_minted_at_release() fail {
  let tx = Transaction {
    ..release_tx(accepted()),
    mint: from_asset(script, receipt_name(), 1),
  }
  spend(accepted(), Release, tx)
}

// A receipt UTxO is never spendable. Its ReceiptDatum does not decode as a
// LineDatum (the spend handler fails before any logic); even read leniently as
// a line with its `line_id`, it lacks the line token, so every redeemer fails.

test fail_receipt_datum_decodes_as_line_datum() fail {
  let raw: Data = own_receipt()
  expect _d: LineDatum = raw
  True
}

fn receipt_as_line_tx(redeemer_mint: Assets) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input { output_reference: line_ref, output: receipt_output() },
      wallet_input(seed),
    ],
    outputs: [
      tagged(supplier_addr(), from_lovelace(min_ada)),
      tagged(merchant_addr(), from_lovelace(collateral)),
    ],
    mint: redeemer_mint,
    validity_range: interval.after(t0 + period_ms),
    extra_signatories: [merchant, supplier],
  }
}

test fail_spend_receipt_utxo_close() fail {
  spend(done(), Close, receipt_as_line_tx(from_asset(script, receipt_name(), -1)))
}

test fail_spend_receipt_utxo_close_with_receipt() fail {
  spend(done(), CloseWithReceipt, receipt_as_line_tx(receipt_mint()))
}

test fail_spend_receipt_utxo_claim() fail {
  spend(
    active(1, t0, 0),
    Claim,
    receipt_as_line_tx(from_asset(script, receipt_name(), -1)),
  )
}

test fail_spend_receipt_utxo_cancel() fail {
  spend(
    opened(),
    Cancel,
    receipt_as_line_tx(from_asset(script, receipt_name(), -1)),
  )
}

test fail_spend_receipt_utxo_accept() fail {
  let tx = Transaction {
    ..receipt_as_line_tx(zero),
    outputs: [receipt_output()],
  }
  spend(opened(), Accept, tx)
}

test fail_burn_receipt() fail {
  // Burning a receipt is never a valid line burn: no line input holds it.
  let tx = receipt_as_line_tx(from_asset(script, receipt_name(), -1))
  mint(MintReceipt, tx)
}

// The Burn and MintReceipt policy branches burn only the token of the single
// spent line input, whose inline datum must be a LineDatum naming it.

test burn_policy_accepts_cancel() {
  mint(Burn, cancel_tx())
}

test burn_policy_accepts_claim_and_close() {
  mint(Burn, claim_all_tx()) && mint(Burn, close_tx(done(), [merchant]))
}

test fail_burn_redeemer_burns_receipt() fail {
  // A receipt UTxO holds one own-policy token, but its datum is a
  // ReceiptDatum, so the policy never burns it.
  mint(Burn, receipt_as_line_tx(from_asset(script, receipt_name(), -1)))
}

test fail_burn_name_not_spent_line_token() fail {
  let tx = Transaction {
    ..close_tx(done(), [merchant]),
    mint: from_asset(script, line.receipt_name_of(past_a), -1),
  }
  mint(Burn, tx)
}

test fail_burn_line_datum_names_other_token() fail {
  // The input holds the line token but its datum names another line.
  let d = LineDatum { ..done(), line_id: past_a }
  let tx = Transaction {
    ..close_tx(done(), [merchant]),
    inputs: [line_input(d, line_value(min_ada + collateral))],
  }
  mint(Burn, tx)
}

test fail_burn_without_line_input() fail {
  let tx = Transaction {
    ..close_tx(done(), [merchant]),
    inputs: [wallet_input(seed)],
  }
  mint(Burn, tx)
}

test fail_receipt_policy_from_receipt_utxo() fail {
  // MintReceipt over a receipt UTxO (a receipt of a receipt) is rejected.
  let tx =
    receipt_as_line_tx(
      from_asset(script, receipt_name(), -1)
        |> add(script, line.receipt_name_of(receipt_name()), 1),
    )
  mint(MintReceipt, tx)
}
