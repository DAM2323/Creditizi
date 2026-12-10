use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use creditizi/line
use creditizi/types.{LineDatum, MintAction, SpendAction}

// Creditizi credit line: one multi-purpose validator. The mint handler is the
// one-shot policy of the line token and the spend handler guards each line
// UTxO; both share one hash. The logic lives in lib/creditizi/line.ak.
// Parameters identify the deployed Settings instance (never datum/redeemer).

validator credit_line(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    line.validate_mint(
      settings_policy,
      settings_token_name,
      redeemer,
      policy_id,
      tx,
    )
  }

  spend(
    datum: Option<LineDatum>,
    redeemer: SpendAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    line.validate_spend(
      settings_policy,
      settings_token_name,
      datum,
      redeemer,
      own_ref,
      tx,
    )
  }

  else(_) {
    fail
  }
}
