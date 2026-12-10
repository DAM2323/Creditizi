//// Read the Creditizi protocol parameters from the Settings reference input.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use creditizi/types.{Params, ProtocolSettings}

/// Params of the Settings instance identified by the validator parameters.
/// Fails if the reference input is missing or its `current` is malformed.
pub fn read_params(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Params {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect ProtocolSettings { params }: ProtocolSettings = datum.current
  params
}
