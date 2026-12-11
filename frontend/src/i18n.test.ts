import { describe, expect, it } from "vitest";
import type { LineDatum } from "creditizi-off-chain";

import { DICTS, translateMessage } from "./i18n";
import { parseAmount, receiptBlocker, releaseBlockReason, repaymentError, STATE_LABEL } from "./lib/format";

const lovelace = (ada: number) => BigInt(ada) * 1_000_000n;

function datum(over: Partial<LineDatum> = {}): LineDatum {
  return {
    lineId: "aa",
    supplier: "s",
    supplierAddress: "addr_test_s",
    merchant: "m",
    merchantAddress: "addr_test_m",
    assetPolicy: "",
    assetName: "",
    treasury: "addr_test_t",
    deposit: 2_000_000n,
    trancheAmount: lovelace(100),
    trancheCount: 3n,
    released: 1n,
    repaid: 0n,
    termMs: 3_000_000n,
    installments: 3n,
    collateralBps: 5000n,
    collateral: lovelace(50),
    feeBps: 50n,
    trancheStart: 0n,
    ...over,
  };
}

const errorOf = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("expected a throw");
};

describe("dictionaries", () => {
  it("have the same keys in English and Spanish", () => {
    expect(Object.keys(DICTS.es).sort()).toEqual(Object.keys(DICTS.en).sort());
  });

  it("use the same placeholders in both languages", () => {
    for (const key of Object.keys(DICTS.en)) {
      const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
      expect(vars(DICTS.es[key]!), key).toEqual(vars(DICTS.en[key]!));
    }
  });
});

describe("translateMessage", () => {
  it("leaves English as it is", () => {
    expect(translateMessage("Protocol is paused", "en")).toBe("Protocol is paused");
  });

  it("translates every message the helpers produce", () => {
    const messages = [
      ...Object.values(STATE_LABEL),
      errorOf(() => parseAmount("abc")),
      errorOf(() => parseAmount("1.1234567")),
      repaymentError(datum({ released: 0n }), 1n),
      repaymentError(datum({ repaid: lovelace(100) }), 1n),
      repaymentError(datum(), 1n),
      repaymentError(datum(), lovelace(500)),
      releaseBlockReason(datum(), true),
      releaseBlockReason(datum({ collateral: 0n }), false),
      releaseBlockReason(datum({ released: 3n, repaid: lovelace(100) }), false),
      releaseBlockReason(datum(), false),
      receiptBlocker(datum({ collateral: 0n })),
      receiptBlocker(datum({ repaid: lovelace(100) })),
      receiptBlocker(datum({ released: 3n })),
    ];
    for (const m of messages) {
      expect(m).not.toBeNull();
      expect(translateMessage(m!, "es"), m!).not.toBe(m);
    }
  });

  it("translates transaction states and keeps the action name", () => {
    expect(translateMessage("Repay: waiting for the transaction to be confirmed (about a minute)", "es")).toBe(
      "Repay · pago: esperando la confirmación de la transacción (cerca de un minuto)",
    );
    expect(translateMessage("Open line failed: Protocol is paused", "es")).toBe(
      "Open · abrir línea falló: el protocolo está en pausa",
    );
  });

  it("marks a reason it does not know as technical detail in English", () => {
    expect(translateMessage("Repay failed: the ledger refused the transaction", "es")).toBe(
      "Repay · pago falló: detalle técnico (en inglés): the ledger refused the transaction",
    );
    expect(translateMessage("Close with receipt failed: the ledger refused it Reason: TxSubmitFail", "es")).toBe(
      "Close · cerrar con recibo falló: detalle técnico (en inglés): the ledger refused it Motivo: TxSubmitFail",
    );
  });

  it("passes the node's own reason through unchanged", () => {
    expect(translateMessage("Unknown error Reason: ValueNotConservedUTxO", "es")).toBe(
      "Error desconocido Motivo: ValueNotConservedUTxO",
    );
    expect(translateMessage("ValueNotConservedUTxO", "es")).toBe("ValueNotConservedUTxO");
  });
});
