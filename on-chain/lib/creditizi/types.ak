//// Creditizi core types: protocol settings, line datum and redeemers.
//// See docs/design.md sections 3.1 to 3.3 and 8.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

/// Protocol parameters held in the Settings `current` field.
pub type Params {
  /// Protocol fee on every repayment, in basis points (0..=1000).
  fee_bps: Int,
  /// Destination of the protocol fee.
  treasury: Address,
  /// Blocks new exposure only (Open and Release).
  paused: Bool,
}

/// Settings `current` value. A single-field record, as the library's
/// `settings_typed` validator requires.
pub type ProtocolSettings {
  params: Params,
}

/// Inline datum of a credit line UTxO.
pub type LineDatum {
  /// Line token name.
  line_id: ByteArray,
  supplier: VerificationKeyHash,
  supplier_address: Address,
  merchant: VerificationKeyHash,
  merchant_address: Address,
  /// "" for ada.
  asset_policy: PolicyId,
  asset_name: AssetName,
  /// A, amount of one tranche (> 0).
  tranche_amount: Int,
  /// N, number of tranches (1..=24).
  tranche_count: Int,
  /// Time to fully repay one tranche, in ms (> 0).
  term_ms: Int,
  /// m, checkpoints per tranche (1..=12).
  installments: Int,
  /// Collateral ratio in basis points (4000..=10000).
  collateral_bps: Int,
  /// Frozen copy of the Settings fee at Open.
  fee_bps: Int,
  /// Frozen copy of the Settings treasury at Open.
  treasury: Address,
  /// Locked collateral, 0 until accepted.
  collateral: Int,
  /// Tranches released so far (0..=N).
  released: Int,
  /// POSIX ms of the current tranche release.
  tranche_start: Int,
  /// Repaid on the current tranche (0..=A).
  repaid: Int,
  /// Lovelace locked by the supplier at Open (the line min ada). Immutable;
  /// returned to the supplier on Close and Claim.
  deposit: Int,
}

/// Inline datum of a receipt of completion (Layer 2 history tiers). A receipt
/// UTxO sits at the credit_line address, holds only ada and one receipt token
/// and can never be spent. Field order is part of the off-chain ABI.
pub type ReceiptDatum {
  /// Line token name of the completed line.
  line_id: ByteArray,
  merchant: VerificationKeyHash,
  supplier: VerificationKeyHash,
  /// "" for ada.
  asset_policy: PolicyId,
  asset_name: AssetName,
  /// Total credit of the line: tranche_amount * tranche_count.
  volume: Int,
}

/// Mint redeemer of the credit_line policy (line tokens and receipts).
pub type MintAction {
  /// Mint one line token named after the spent seed.
  Open { seed: OutputReference }
  /// Burn one line token (Close, Claim, Cancel).
  Burn
  /// Burn one line token and mint its receipt (CloseWithReceipt).
  MintReceipt
}

/// Spend redeemer for a line UTxO.
pub type SpendAction {
  Accept
  Release
  Repay { amount: Int }
  Close
  Claim
  Cancel
  /// Close a fully completed line and mint its receipt of completion.
  CloseWithReceipt
}
