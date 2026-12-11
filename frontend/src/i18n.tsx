import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

/**
 * Display language. English is the default; the choice is kept in this
 * browser only. Contract action names (Open, Accept, Release, Repay, Close,
 * Claim, Cancel), addresses and hashes are never translated.
 */
export type Lang = "en" | "es";
export const LANG_KEY = "creditizi.lang";

type Dict = Record<string, string>;

const en: Dict = {
  // Top bar
  "lang.label": "Language",
  "top.token.needed": "{kind}: token needed",
  "top.token.saved": "{kind} token saved",
  "top.token.connected": "{kind} connected",
  "top.token.forget": "forget",
  "top.token.forgetTitle": "Remove the token from this browser",
  "top.noWallet": "No Cardano wallet found",
  "top.connect": "Connect {name}",
  "top.disconnect": "Disconnect",
  "logo.alt": "Creditizi",
  "icon.done": "Done",
  "icon.attention": "Needs attention",
  "role.supplier": "Supplier",
  "role.merchant": "Merchant",
  "role.selector": "Role",
  // Transaction panel and notices
  "tx.title": "Transaction in progress",
  "tx.working": "Working on: {busy}. Confirm in your wallet if asked. Other actions stay disabled until it is confirmed.",
  "tx.step.sign": "Sign in your wallet",
  "tx.step.send": "Send to the network",
  "tx.step.confirm": "Wait for confirmation",
  "err.title": "That did not go through.",
  "err.dismiss": "dismiss",
  "notice.submitted": "submitted:",
  // Token form and provider banner
  "key.label": "Paste your free Koios {network} token (stored only in this browser)",
  "key.use": "Use it",
  "key.notYet": "This does not look like a {network} token yet.",
  "key.getOne": "Get one at",
  "key.getOneTail": "(free plan, {network}). Already have a Blockfrost {network} project id? It works here too.",
  "prov.title": "The app cannot read the blockchain right now.",
  "prov.body":
    "Without it, it cannot show the protocol settings or your credit lines. A free Koios token fixes this in most cases. Trying again in {seconds} s.",
  "prov.retry": "Retry now",
  "prov.forget": "forget the {which} stored in this browser",
  "prov.which.koios": "Koios token",
  "prov.which.blockfrost": "Blockfrost project id",
  "detail.title": "Technical detail",
  "prov.attempt": "(attempt {n})",
  // Getting started
  "start.title": "Get started",
  "start.token": "Koios token",
  "start.token.warn": "Paste a free Koios token in the box above.",
  "start.token.saved": "Using the {kind} saved in this browser.",
  "start.token.blockfrost": "Connected through Blockfrost.",
  "start.token.koiosToken": "Connected through Koios with a token.",
  "start.token.koios": "Connected through Koios.",
  "start.token.kind.koios": "Koios token",
  "start.token.kind.blockfrost": "Blockfrost id",
  "start.wallet": "Lace wallet",
  "start.wallet.mainnet": "{name} is on mainnet. Switch it to {network}.",
  "start.wallet.install": "Install Lace (or Eternl), switch it to preprod and reload this page.",
  "start.wallet.connect": "Connect it with the button at the top right.",
  "start.role": "Role",
  "start.role.supplier": "Supplier: open lines, release tranches, claim on default.",
  "start.role.merchant": "Merchant: accept lines, repay and close.",
  "start.role.todo": "Then pick Merchant or Supplier below.",
  "start.aria": "Getting started",
  // Home
  "home.eyebrow": "Trade credit on Cardano",
  "home.title": "Credit between suppliers and merchants, with the rules on chain.",
  "home.lead":
    "A supplier lends stock money in tranches. The merchant locks part of it as collateral, repays in installments and gets the collateral back. Every completed line earns a receipt that lowers the next one.",
  "home.fig1": "50% to 40%",
  "home.fig1.text": "Collateral falls as the merchant completes lines",
  "home.fig2.fixed": "Fixed",
  "home.fig2.text": "Protocol fee per repayment, frozen when a line opens",
  "home.fig3": "1 tranche",
  "home.fig3.text": "Most a supplier has out on a line, minus collateral",
  "home.how": "How a credit line works",
  "how.open": "The supplier sets the amount, tranches, term and collateral.",
  "how.accept": "The merchant reviews the terms and locks the collateral.",
  "how.release": "The supplier sends the first tranche to the merchant.",
  "how.repay": "The merchant pays the installments before each checkpoint.",
  "how.close": "The merchant takes the collateral back and earns a receipt.",
  "config.loading": "Loading configuration...",
  "config.incomplete": "Configuration incomplete.",
  "config.set": "Set in the environment (see frontend/.env.example):",
  "config.restart": "Then restart",
  // Settings banner
  "settings.title": "Protocol settings",
  "settings.fee": "Fee: {fee} of every repayment",
  "settings.treasury": "Treasury:",
  "settings.active": "Active",
  "settings.paused": "Paused: Open and Release are disabled",
  "settings.reading": "Reading the protocol settings...",
  "settings.noProvider": "Protocol settings are not available until the app can read the blockchain.",
  "settings.error": "Protocol settings could not be read.",
  "settings.errorHint": "Try Refresh in a moment.",
  // Line card
  "card.perTranche": "per tranche, {n} tranches",
  "card.line": "Line {id}",
  "card.show": "Show terms and schedule",
  "card.hide": "Hide terms and schedule",
  "card.phase": "Phase: {phase}",
  "phase.Opened": "Opened",
  "phase.Accepted": "Accepted",
  "phase.Released": "Released",
  "phase.Repaid": "Repaid",
  "phase.Closed": "Closed",
  "card.collateral": "Collateral",
  "card.locked": "({amount} locked)",
  "card.notLocked": "(not locked yet)",
  "card.owed": "Owed now",
  "card.repaid": "Repaid on this tranche",
  "card.progress": "Repaid on the current tranche",
  "card.progressText": "Repaid {repaid} of {total}",
  "card.progressNone": "Repayments start once a tranche is released.",
  "terms.supplier": "Supplier",
  "terms.merchant": "Merchant",
  "terms.amount": "Tranche amount",
  "terms.tranches": "Tranches",
  "terms.tranchesValue": "{released} released of {count}",
  "terms.term": "Term per tranche",
  "terms.installments": "Installments",
  "terms.collateral": "Collateral",
  "terms.collateralLocked": "(locked: {amount})",
  "terms.collateralNot": "(not locked yet)",
  "terms.fee": "Protocol fee (frozen)",
  "terms.feeValue": "{fee} of each repayment",
  "terms.treasury": "Treasury (frozen)",
  "terms.repaid": "Repaid on current tranche",
  "terms.deposit": "Deposit",
  "sched.title": "Repayment schedule per tranche ({n} checkpoint{s} over {term})",
  "sched.current": "Checkpoint (current tranche)",
  "sched.after": "After release",
  "sched.due": "Due at checkpoint",
  "sched.total": "Total repaid by then",
  "sched.now": "Now: required {required}, repaid {repaid}",
  "sched.next": ", next checkpoint {at}",
  "sched.behind": " (behind schedule)",
  "sched.noGrace": "There is no grace period: an installment is due the moment its checkpoint passes.",
  // Merchant
  "m.connect.title": "Connect the merchant account",
  "m.connect.text":
    "Connect the wallet whose address the supplier used when opening the line. Your lines, your receipts and the collateral you qualify for appear here.",
  "who.connectedAs": "Connected as",
  "who.acting": "acting as",
  "who.role.merchant": "merchant",
  "who.role.supplier": "supplier",
  "m.otherRole": "This account is the supplier of {n} line{s}. Open the Supplier tab to act on {it}.",
  "s.otherRole": "This account is the merchant of {n} line{s}. Open the Merchant tab to act on {it}.",
  "it.one": "it",
  "it.many": "them",
  "m.lines": "Lines where I am the merchant ({n})",
  "refresh": "Refresh",
  "loading": "Loading...",
  "m.reading": "Reading your lines from the blockchain...",
  "m.empty.title": "No open lines for this wallet.",
  "m.empty.text":
    "Lines appear here when a supplier opens one to your address, and leave when you close them. If you expected one, check that this is the account the supplier used, then press Refresh.",
  "m.next.accept": "review the terms and the schedule, then accept by locking {amount} as collateral. You get it back when you close the line.",
  "m.next.repay": "repay at least {amount} now. Small payments also carry about 1 tADA extra, the minimum ADA the ledger requires on the fee output.",
  "m.next.close": "everything released is repaid. Close the line to take back your collateral{receipt}.",
  "m.next.closeReceipt": " and mint your receipt",
  "m.next.wait": "to release the first tranche. You can still close the line and take your collateral back.",
  "next.yourMove": "Your move:",
  "next.waitSupplier": "Waiting for the supplier",
  "m.reviewed": "I have reviewed the terms and the full schedule above",
  "m.accept": "Accept and lock {amount} collateral",
  "m.tickFirst": "Tick the box above to enable Accept.",
  "m.repayLabel": "Repay ({min} minimum, {max} owed)",
  "m.split": "Fee {fee}: {toTreasury} to the treasury, {toSupplier} to the supplier.",
  "m.payFull": "Pay the full balance ({amount})",
  "m.repay": "Repay",
  "m.mintReceipt":
    "Mint a receipt of completion when closing (it lowers the collateral of your future lines; untick if you do not want one)",
  "m.closeTitle": "Close and take back everything in the line",
  "m.closeBlockedTitle": "Repay every released tranche first",
  "m.closeConfirm":
    "Close for good? {left} of {count} tranches were never released, and this line will not mint a receipt.",
  "m.closeReceipt": "Close and mint receipt",
  "m.close": "Close line",
  "m.closeNeeds": "Close needs every released tranche fully repaid.",
  "m.paused": "Buttons are paused while a transaction is in progress.",
  // Receipts
  "r.eyebrow": "Your history",
  "r.title": "My receipts ({n})",
  "r.text":
    "Each receipt of a completed line lowers the collateral of your next lines: 45% with 1 or 2, 40% with 3. Today a supplier may ask you for as little as {floor}%.",
  "r.tiers": "Collateral by history",
  "r.tier0": "No receipts",
  "r.tier1": "1 or 2 receipts",
  "r.tier3": "3 or more",
  "r.you": " (you)",
  "r.error": "Your receipts could not be read right now. Press Refresh in a moment.",
  "r.none": "No receipts yet. Close a fully repaid line with the receipt box ticked to earn one.",
  "r.volume": "volume of a completed line",
  "r.issuedBy": "Issued by supplier",
  "r.line": "Line",
  // Supplier
  "s.connect.title": "Connect the supplier account",
  "s.connect.text":
    "Connect the wallet that will lend. From here you open lines to a merchant's address, release tranches and receive the repayments.",
  "s.form.title": "Open a credit line",
  "s.form.lead": "Set the terms. The merchant reviews them and accepts from their own wallet.",
  "s.f.merchant": "Merchant address",
  "s.f.asset": "Asset",
  "s.f.amount": "Tranche amount (tADA)",
  "s.f.count": "Number of tranches",
  "s.f.term": "Term per tranche",
  "s.f.installments": "Installments per tranche",
  "s.f.collateral": "Collateral (% of tranche, min {min})",
  "unit.minutes": "minutes",
  "unit.hours": "hours",
  "unit.days": "days",
  "s.addr.ok": "Valid preprod address.",
  "s.addr.mainnet": "This looks like a mainnet address. Use the merchant's preprod address.",
  "s.addr.bad": "This is not a valid Cardano address yet. Paste the merchant's full address.",
  "s.why.busy": "A transaction is in progress.",
  "s.why.paused": "The protocol is paused: new lines cannot be opened.",
  "s.why.address": "Enter the merchant's address.",
  "s.why.form": "Fix the form: {error}",
  "s.why.params": "Waiting for the protocol settings.",
  "s.why.aria": "Why Open line is disabled",
  "s.history":
    "Merchant history: {n} valid receipt{s} (3 count at most). This merchant may go as low as {min}% (50% with none, 45% with 1 or 2, 40% with 3). The field stays at what you enter; lower it only if you accept the larger exposure.",
  "s.historyItem": "Issued by supplier {supplier}, line {line}, volume {volume}",
  "s.tierError": "The merchant's history could not be read, so the 50% minimum applies.",
  "s.frozen": "Frozen at open from Settings: fee {fee}, treasury",
  "s.summary": "Summary",
  "s.sum.tranches": "Tranches",
  "s.sum.term": "Term per tranche",
  "s.sum.installments": "Installments",
  "s.sum.collateral": "Required collateral",
  "s.sum.risk": "Most at risk per line",
  "s.open": "Open line",
  "s.working": "Working...",
  "s.network": "Network: {network}",
  "s.schedule": "Payment schedule per tranche",
  "s.schedule.aria": "Payment schedule",
  "s.noGrace": "There is no grace period: each installment is due the moment its checkpoint passes.",
  "s.after": "after release",
  "s.totalBy": "{amount} repaid in total by then",
  "s.lines": "My lines as supplier ({n})",
  "s.reading": "Reading your lines from the blockchain...",
  "s.empty.title": "No open lines from this wallet.",
  "s.empty.text":
    "Use the form above to open one. The merchant then accepts it from their own wallet. Closed lines leave this list.",
  "s.next.waitMerchant": "Waiting for the merchant",
  "s.next.waitMerchantText": "to accept and lock the collateral. You can cancel the line until they do.",
  "s.next.claim": "the merchant missed a checkpoint. You can claim the collateral, up to what is owed.",
  "s.next.release": "release the next tranche of {amount} to the merchant.",
  "s.next.repaying": "The merchant is repaying.",
  "s.next.checkpoint": " Next checkpoint {at}.",
  "s.next.done": "All released tranches are repaid.",
  "s.next.doneText": "The merchant closes the line and takes back the collateral.",
  "s.release": "Release next tranche",
  "s.releaseTitle": "Release the next tranche to the merchant",
  "s.claim": "Claim on default",
  "s.claimTitle": "Claim collateral up to what is owed",
  "s.claimNo": "The merchant is on schedule",
  "s.cancel": "Cancel unaccepted line",
  "s.cancelTitle": "Cancel the line before the merchant accepts",
  "s.cancelNo": "Collateral is locked",
  "s.reasons.aria": "Why some actions are disabled",
  "s.r.busy": "A transaction is in progress.",
  "s.r.release": "Release: {reason}",
  "s.r.claim": "Claim: the merchant is on schedule.",
  "s.r.cancel": "Cancel: the merchant already locked the collateral.",
};

const es: Dict = {
  "lang.label": "Idioma",
  "top.token.needed": "{kind}: falta el token",
  "top.token.saved": "Token de {kind} guardado",
  "top.token.connected": "{kind} conectado",
  "top.token.forget": "olvidar",
  "top.token.forgetTitle": "Borrar el token de este navegador",
  "top.noWallet": "No se encontró ninguna wallet de Cardano",
  "top.connect": "Conectar {name}",
  "top.disconnect": "Desconectar",
  "logo.alt": "Creditizi",
  "icon.done": "Hecho",
  "icon.attention": "Requiere atención",
  "role.supplier": "Proveedor",
  "role.merchant": "Comerciante",
  "role.selector": "Rol",
  "tx.title": "Transacción en curso",
  "tx.working":
    "En proceso: {busy}. Confirma en tu wallet si te lo pide. Las demás acciones quedan desactivadas hasta que se confirme.",
  "tx.step.sign": "Firmar en tu wallet",
  "tx.step.send": "Enviar a la red",
  "tx.step.confirm": "Esperar la confirmación",
  "err.title": "No se pudo completar.",
  "err.dismiss": "cerrar",
  "notice.submitted": "enviada:",
  "key.label": "Pega tu token gratuito de Koios para {network} (se guarda solo en este navegador)",
  "key.use": "Usarlo",
  "key.notYet": "Esto todavía no parece un token de {network}.",
  "key.getOne": "Consíguelo en",
  "key.getOneTail": "(plan gratuito, {network}). ¿Ya tienes un project id de Blockfrost para {network}? También sirve.",
  "prov.title": "La app no puede leer la blockchain ahora mismo.",
  "prov.body":
    "Sin eso no puede mostrar la configuración del protocolo ni tus líneas de crédito. Un token gratuito de Koios lo resuelve en la mayoría de los casos. Nuevo intento en {seconds} s.",
  "prov.retry": "Reintentar ahora",
  "prov.forget": "olvidar el {which} guardado en este navegador",
  "prov.which.koios": "token de Koios",
  "prov.which.blockfrost": "project id de Blockfrost",
  "detail.title": "Detalle técnico",
  "prov.attempt": "(intento {n})",
  "start.title": "Primeros pasos",
  "start.token": "Token de Koios",
  "start.token.warn": "Pega un token gratuito de Koios en el recuadro de arriba.",
  "start.token.saved": "Usando el {kind} guardado en este navegador.",
  "start.token.blockfrost": "Conectado a través de Blockfrost.",
  "start.token.koiosToken": "Conectado a través de Koios con un token.",
  "start.token.koios": "Conectado a través de Koios.",
  "start.token.kind.koios": "token de Koios",
  "start.token.kind.blockfrost": "id de Blockfrost",
  "start.wallet": "Wallet Lace",
  "start.wallet.mainnet": "{name} está en mainnet. Cámbiala a {network}.",
  "start.wallet.install": "Instala Lace (o Eternl), cámbiala a preprod y recarga esta página.",
  "start.wallet.connect": "Conéctala con el botón de arriba a la derecha.",
  "start.role": "Rol",
  "start.role.supplier": "Proveedor: abre líneas, libera tramos y reclama por impago.",
  "start.role.merchant": "Comerciante: acepta líneas, paga y cierra.",
  "start.role.todo": "Luego elige Comerciante o Proveedor abajo.",
  "start.aria": "Primeros pasos",
  "home.eyebrow": "Crédito comercial en Cardano",
  "home.title": "Crédito entre proveedores y comerciantes, con las reglas en la cadena.",
  "home.lead":
    "Un proveedor presta capital para inventario en tramos. El comerciante bloquea una parte como colateral, paga en cuotas y recupera el colateral. Cada línea completada le da un recibo que abarata la siguiente.",
  "home.fig1": "Del 50% al 40%",
  "home.fig1.text": "El colateral baja a medida que el comerciante completa líneas",
  "home.fig2.fixed": "Fija",
  "home.fig2.text": "Comisión del protocolo por pago, fijada al abrir la línea",
  "home.fig3": "1 tramo",
  "home.fig3.text": "Lo máximo que un proveedor tiene en juego por línea, menos el colateral",
  "home.how": "Cómo funciona una línea de crédito",
  "how.open": "El proveedor fija el monto, los tramos, el plazo y el colateral.",
  "how.accept": "El comerciante revisa las condiciones y bloquea el colateral.",
  "how.release": "El proveedor envía el primer tramo al comerciante.",
  "how.repay": "El comerciante paga las cuotas antes de cada vencimiento.",
  "how.close": "El comerciante recupera el colateral y obtiene un recibo.",
  "config.loading": "Cargando la configuración...",
  "config.incomplete": "Configuración incompleta.",
  "config.set": "Defínelo en el entorno (ver frontend/.env.example):",
  "config.restart": "Luego reinicia",
  "settings.title": "Configuración del protocolo",
  "settings.fee": "Comisión: {fee} de cada pago",
  "settings.treasury": "Tesorería:",
  "settings.active": "Activo",
  "settings.paused": "En pausa: Open y Release están desactivados",
  "settings.reading": "Leyendo la configuración del protocolo...",
  "settings.noProvider": "La configuración del protocolo no está disponible hasta que la app pueda leer la blockchain.",
  "settings.error": "No se pudo leer la configuración del protocolo.",
  "settings.errorHint": "Prueba Actualizar en un momento.",
  "card.perTranche": "por tramo, {n} tramos",
  "card.line": "Línea {id}",
  "card.show": "Ver condiciones y calendario",
  "card.hide": "Ocultar condiciones y calendario",
  "card.phase": "Fase: {phase}",
  "phase.Opened": "Abierta",
  "phase.Accepted": "Aceptada",
  "phase.Released": "Tramo liberado",
  "phase.Repaid": "Pagada",
  "phase.Closed": "Cerrada",
  "card.collateral": "Colateral",
  "card.locked": "({amount} bloqueados)",
  "card.notLocked": "(aún no bloqueado)",
  "card.owed": "Debe ahora",
  "card.repaid": "Pagado en este tramo",
  "card.progress": "Pagado en el tramo actual",
  "card.progressText": "Pagado {repaid} de {total}",
  "card.progressNone": "Los pagos empiezan cuando se libera un tramo.",
  "terms.supplier": "Proveedor",
  "terms.merchant": "Comerciante",
  "terms.amount": "Monto por tramo",
  "terms.tranches": "Tramos",
  "terms.tranchesValue": "{released} liberados de {count}",
  "terms.term": "Plazo por tramo",
  "terms.installments": "Cuotas",
  "terms.collateral": "Colateral",
  "terms.collateralLocked": "(bloqueado: {amount})",
  "terms.collateralNot": "(aún no bloqueado)",
  "terms.fee": "Comisión del protocolo (fija)",
  "terms.feeValue": "{fee} de cada pago",
  "terms.treasury": "Tesorería (fija)",
  "terms.repaid": "Pagado en el tramo actual",
  "terms.deposit": "Depósito",
  "sched.title": "Calendario de pagos por tramo ({n} vencimiento{s} en {term})",
  "sched.current": "Vencimiento (tramo actual)",
  "sched.after": "Tras la liberación",
  "sched.due": "Cuota",
  "sched.total": "Total pagado a esa fecha",
  "sched.now": "Ahora: exigido {required}, pagado {repaid}",
  "sched.next": ", próximo vencimiento {at}",
  "sched.behind": " (atrasado)",
  "sched.noGrace": "No hay periodo de gracia: cada cuota vence en el momento exacto de su vencimiento.",
  "m.connect.title": "Conecta la cuenta del comerciante",
  "m.connect.text":
    "Conecta la wallet cuya dirección usó el proveedor al abrir la línea. Aquí aparecen tus líneas, tus recibos y el colateral que te corresponde.",
  "who.connectedAs": "Conectado como",
  "who.acting": "actuando como",
  "who.role.merchant": "comerciante",
  "who.role.supplier": "proveedor",
  "m.otherRole": "Esta cuenta es el proveedor de {n} línea{s}. Abre la pestaña Proveedor para gestionar{it}.",
  "s.otherRole": "Esta cuenta es el comerciante de {n} línea{s}. Abre la pestaña Comerciante para gestionar{it}.",
  "it.one": "la",
  "it.many": "las",
  "m.lines": "Líneas en las que soy el comerciante ({n})",
  "refresh": "Actualizar",
  "loading": "Cargando...",
  "m.reading": "Leyendo tus líneas desde la blockchain...",
  "m.empty.title": "No hay líneas abiertas para esta wallet.",
  "m.empty.text":
    "Las líneas aparecen aquí cuando un proveedor abre una a tu dirección, y desaparecen al cerrarlas. Si esperabas una, comprueba que esta es la cuenta que usó el proveedor y pulsa Actualizar.",
  "m.next.accept":
    "revisa las condiciones y el calendario, y acepta bloqueando {amount} como colateral. Lo recuperas al cerrar la línea.",
  "m.next.repay":
    "paga al menos {amount} ahora. Los pagos pequeños llevan además cerca de 1 tADA extra, el ADA mínimo que exige el ledger en la salida de la comisión.",
  "m.next.close": "todo lo liberado está pagado. Cierra la línea para recuperar tu colateral{receipt}.",
  "m.next.closeReceipt": " y mintear tu recibo",
  "m.next.wait": "libere el primer tramo. Aún puedes cerrar la línea y recuperar tu colateral.",
  "next.yourMove": "Te toca:",
  "next.waitSupplier": "Esperando a que el proveedor",
  "m.reviewed": "He revisado las condiciones y el calendario completo",
  "m.accept": "Accept · bloquear {amount} de colateral",
  "m.tickFirst": "Marca la casilla de arriba para activar Accept.",
  "m.repayLabel": "Pago ({min} mínimo, {max} adeudado)",
  "m.split": "Comisión {fee}: {toTreasury} a la tesorería, {toSupplier} al proveedor.",
  "m.payFull": "Pagar el saldo completo ({amount})",
  "m.repay": "Repay · pagar",
  "m.mintReceipt":
    "Mintear un recibo de finalización al cerrar (reduce el colateral de tus próximas líneas; desmárcalo si no lo quieres)",
  "m.closeTitle": "Cerrar y recuperar todo lo que hay en la línea",
  "m.closeBlockedTitle": "Primero paga cada tramo liberado",
  "m.closeConfirm":
    "¿Cerrar definitivamente? {left} de {count} tramos nunca se liberaron y esta línea no minteará un recibo.",
  "m.closeReceipt": "Close · cerrar y mintear recibo",
  "m.close": "Close · cerrar línea",
  "m.closeNeeds": "Para cerrar, cada tramo liberado debe estar pagado por completo.",
  "m.paused": "Los botones esperan mientras hay una transacción en curso.",
  "r.eyebrow": "Tu historial",
  "r.title": "Mis recibos ({n})",
  "r.text":
    "Cada recibo de una línea completada reduce el colateral de tus próximas líneas: 45% con 1 o 2, 40% con 3. Hoy un proveedor puede pedirte tan solo un {floor}%.",
  "r.tiers": "Colateral según historial",
  "r.tier0": "Sin recibos",
  "r.tier1": "1 o 2 recibos",
  "r.tier3": "3 o más",
  "r.you": " (tú)",
  "r.error": "No se pudieron leer tus recibos ahora mismo. Pulsa Actualizar en un momento.",
  "r.none": "Aún no tienes recibos. Cierra una línea pagada por completo con la casilla del recibo marcada para obtener uno.",
  "r.volume": "volumen de una línea completada",
  "r.issuedBy": "Emitido por el proveedor",
  "r.line": "Línea",
  "s.connect.title": "Conecta la cuenta del proveedor",
  "s.connect.text":
    "Conecta la wallet que va a prestar. Desde aquí abres líneas a la dirección de un comerciante, liberas tramos y recibes los pagos.",
  "s.form.title": "Abrir una línea de crédito",
  "s.form.lead": "Fija las condiciones. El comerciante las revisa y acepta desde su propia wallet.",
  "s.f.merchant": "Dirección del comerciante",
  "s.f.asset": "Activo",
  "s.f.amount": "Monto por tramo (tADA)",
  "s.f.count": "Número de tramos",
  "s.f.term": "Plazo por tramo",
  "s.f.installments": "Cuotas por tramo",
  "s.f.collateral": "Colateral (% del tramo, mín. {min})",
  "unit.minutes": "minutos",
  "unit.hours": "horas",
  "unit.days": "días",
  "s.addr.ok": "Dirección de preprod válida.",
  "s.addr.mainnet": "Parece una dirección de mainnet. Usa la dirección de preprod del comerciante.",
  "s.addr.bad": "Todavía no es una dirección de Cardano válida. Pega la dirección completa del comerciante.",
  "s.why.busy": "Hay una transacción en curso.",
  "s.why.paused": "El protocolo está en pausa: no se pueden abrir líneas nuevas.",
  "s.why.address": "Escribe la dirección del comerciante.",
  "s.why.form": "Corrige el formulario: {error}",
  "s.why.params": "Esperando la configuración del protocolo.",
  "s.why.aria": "Por qué Open está desactivado",
  "s.history":
    "Historial del comerciante: {n} recibo{s} válido{s} (cuentan 3 como máximo). Este comerciante puede bajar hasta el {min}% (50% sin recibos, 45% con 1 o 2, 40% con 3). El campo se queda con lo que escribas; bájalo solo si aceptas más exposición.",
  "s.historyItem": "Emitido por el proveedor {supplier}, línea {line}, volumen {volume}",
  "s.tierError": "No se pudo leer el historial del comerciante, así que se aplica el mínimo del 50%.",
  "s.frozen": "Fijado al abrir desde Settings: comisión {fee}, tesorería",
  "s.summary": "Resumen",
  "s.sum.tranches": "Tramos",
  "s.sum.term": "Plazo por tramo",
  "s.sum.installments": "Cuotas",
  "s.sum.collateral": "Colateral exigido",
  "s.sum.risk": "Máximo en riesgo por línea",
  "s.open": "Open · abrir línea",
  "s.working": "Procesando...",
  "s.network": "Red: {network}",
  "s.schedule": "Calendario de pagos por tramo",
  "s.schedule.aria": "Calendario de pagos",
  "s.noGrace": "No hay periodo de gracia: cada cuota vence en el momento exacto de su vencimiento.",
  "s.after": "tras la liberación",
  "s.totalBy": "{amount} pagados en total a esa fecha",
  "s.lines": "Mis líneas como proveedor ({n})",
  "s.reading": "Leyendo tus líneas desde la blockchain...",
  "s.empty.title": "No hay líneas abiertas desde esta wallet.",
  "s.empty.text":
    "Usa el formulario de arriba para abrir una. Después el comerciante la acepta desde su propia wallet. Las líneas cerradas salen de esta lista.",
  "s.next.waitMerchant": "Esperando al comerciante",
  "s.next.waitMerchantText": "para que acepte y bloquee el colateral. Puedes cancelar la línea hasta que lo haga.",
  "s.next.claim": "el comerciante no pagó a tiempo. Puedes reclamar el colateral, hasta lo adeudado.",
  "s.next.release": "libera el siguiente tramo de {amount} al comerciante.",
  "s.next.repaying": "El comerciante está pagando.",
  "s.next.checkpoint": " Próximo vencimiento {at}.",
  "s.next.done": "Todos los tramos liberados están pagados.",
  "s.next.doneText": "El comerciante cierra la línea y recupera el colateral.",
  "s.release": "Release · liberar el siguiente tramo",
  "s.releaseTitle": "Liberar el siguiente tramo al comerciante",
  "s.claim": "Claim · reclamar por impago",
  "s.claimTitle": "Reclamar el colateral hasta lo adeudado",
  "s.claimNo": "El comerciante va al día",
  "s.cancel": "Cancel · cancelar línea no aceptada",
  "s.cancelTitle": "Cancelar la línea antes de que el comerciante acepte",
  "s.cancelNo": "El colateral está bloqueado",
  "s.reasons.aria": "Por qué algunas acciones están desactivadas",
  "s.r.busy": "Hay una transacción en curso.",
  "s.r.release": "Release: {reason}",
  "s.r.claim": "Claim: el comerciante va al día.",
  "s.r.cancel": "Cancel: el comerciante ya bloqueó el colateral.",
};

export const DICTS: Record<Lang, Dict> = { en, es };

/** Labels the app passes to run() (contract action, kept in English) and their Spanish gloss. */
const ACTION_ES: Record<string, string> = {
  "Open line": "Open · abrir línea",
  "Accept line": "Accept · aceptar línea",
  "Release tranche": "Release · liberar tramo",
  Repay: "Repay · pago",
  "Close line": "Close · cerrar línea",
  "Close with receipt": "Close · cerrar con recibo",
  "Claim on default": "Claim · reclamar por impago",
  "Cancel line": "Cancel · cancelar línea",
};

/**
 * Messages built outside the views (format helpers, the app state, the
 * provider probe) are English; in Spanish they are translated here when they
 * are shown. A message that matches nothing (for example a ledger rule the
 * node reports) is shown as it came.
 */
/**
 * A reason that no rule knows (the wallet's, the provider's or a library's
 * own words) stays as it came, marked as technical detail in English.
 */
function detail(reason: string, tr: (s: string) => string): string {
  const out = tr(reason);
  return out === reason && /[a-z]{3,} [a-z]{3,}/i.test(reason) ? `detalle técnico (en inglés): ${reason}` : out;
}

const ES_RULES: [RegExp, (m: RegExpMatchArray, tr: (s: string) => string) => string][] = [
  [/^(.+?) failed: ([\s\S]*)$/, (m, tr) => `${tr(m[1]!)} falló: ${detail(m[2]!, tr)}`],
  [
    /^(.+?) was submitted, but your wallet does not show it yet\. Wait for it before the next action\.$/,
    (m, tr) => `${tr(m[1]!)} se envió, pero tu wallet aún no la muestra. Espera antes de la siguiente acción.`,
  ],
  [
    /^(.+?): waiting for the transaction to be confirmed \(about a minute\)$/,
    (m, tr) => `${tr(m[1]!)}: esperando la confirmación de la transacción (cerca de un minuto)`,
  ],
  [/^Could not read lines: ([\s\S]*)$/, (m, tr) => `No se pudieron leer las líneas: ${detail(m[1]!, tr)}`],
  [/^Wallet is on the wrong network\. Switch (.+) to (.+)\.$/, (m) => `La wallet está en otra red. Cambia ${m[1]} a ${m[2]}.`],
  [/^This browser does not allow storing the key\.$/, () => "Este navegador no permite guardar la clave."],
  [/^([\s\S]+?) Reason: ([\s\S]*)$/, (m, tr) => `${detail(m[1]!, tr)} Motivo: ${m[2]}`],
  [/^Enter a positive number$/, () => "Escribe un número positivo"],
  [/^At most (\d+) decimal places$/, (m) => `Como máximo ${m[1]} decimales`],
  [/^No tranche has been released yet$/, () => "Aún no se ha liberado ningún tramo"],
  [/^The current tranche is fully repaid$/, () => "El tramo actual está pagado por completo"],
  [/^Minimum repayment is (.+)$/, (m) => `El pago mínimo es ${m[1]}`],
  [/^At most (.+) is still owed$/, (m) => `Solo se deben ${m[1]} como máximo`],
  [
    /^This would leave (.+) owed, less than one installment\. Pay the full balance of (.+) instead$/,
    (m) => `Quedarían ${m[1]} pendientes, menos de una cuota. Paga el saldo completo de ${m[2]}`,
  ],
  [/^Awaiting merchant acceptance$/, () => "Esperando la aceptación del comerciante"],
  [/^Collateral locked, nothing released$/, () => "Colateral bloqueado, nada liberado"],
  [/^Tranche outstanding$/, () => "Tramo pendiente de pago"],
  [/^Released tranches fully repaid$/, () => "Tramos liberados pagados por completo"],
  [/^Protocol is paused$/, () => "el protocolo está en pausa"],
  [/^Collateral is not locked yet$/, () => "el colateral aún no está bloqueado"],
  [/^All tranches are released$/, () => "todos los tramos están liberados"],
  [/^The current tranche is not repaid yet$/, () => "el tramo actual aún no está pagado"],
  [/^No receipt: the line was never accepted\.$/, () => "Sin recibo: la línea nunca se aceptó."],
  [
    /^No receipt: only (\d+) of (\d+) tranches were released\.[\s\S]*$/,
    (m) =>
      `Sin recibo: solo se liberaron ${m[1]} de ${m[2]} tramos. Un recibo exige que cada tramo se libere y se pague; pide al proveedor que libere el resto o cierra sin recibo.`,
  ],
  [/^No receipt: the current tranche is not fully repaid\.$/, () => "Sin recibo: el tramo actual no está pagado por completo."],
  [
    /^Koios rejected the token \(HTTP (\d+)\)\. Check that it is a valid (\w+) token\.$/,
    (m) => `Koios rechazó el token (HTTP ${m[1]}). Comprueba que sea un token válido de ${m[2]}.`,
  ],
  [/^Koios is rate limiting this page \(HTTP 429\)\.$/, () => "Koios está limitando las peticiones de esta página (HTTP 429)."],
  [/^Koios answered HTTP (\d+)\.$/, (m) => `Koios respondió HTTP ${m[1]}.`],
  [
    /^Koios did not answer this page with your token\. Check that it is a valid (\w+) token and not expired\.$/,
    (m) => `Koios no respondió a esta página con tu token. Comprueba que sea un token válido de ${m[1]} y que no haya caducado.`,
  ],
  [
    /^The Koios public plan blocks web browsers[\s\S]*$/,
    () =>
      "El plan público de Koios bloquea los navegadores (sus respuestas no llevan cabecera CORS), así que esta página no puede leer la cadena sin un token.",
  ],
  [/^Installments: 1 to 12$/, () => "Cuotas: de 1 a 12"],
  [/^Tranche count: 1 to 24$/, () => "Número de tramos: de 1 a 24"],
  [/^Term must be positive$/, () => "El plazo debe ser positivo"],
  [/^Term in ms must divide evenly by installments$/, () => "El plazo en ms debe dividirse exactamente entre las cuotas"],
  [/^Collateral: at most 100%$/, () => "Colateral: como máximo 100%"],
  [
    /^Collateral: at least ([\d.]+)% for this merchant's history$/,
    (m) => `Colateral: al menos ${m[1]}% según el historial de este comerciante`,
  ],
  [/^Unknown error$/, () => "Error desconocido"],
];

export function translateMessage(msg: string, lang: Lang): string {
  if (lang === "en") return msg;
  const tr = (s: string): string => {
    if (ACTION_ES[s]) return ACTION_ES[s]!;
    for (const [re, f] of ES_RULES) {
      const m = s.match(re);
      if (m) return f(m, tr);
    }
    return s;
  };
  return tr(msg);
}

type Ctx = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** Translate a message made outside the views (errors, states, reasons). */
  tm: (msg: string) => string;
};

const LangCtx = createContext<Ctx | null>(null);

function initialLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === "es" ? "es" : "en";
  } catch {
    return "en";
  }
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {
      /* the choice then lasts only for this visit */
    }
  }, []);
  const value = useMemo<Ctx>(() => {
    const dict = DICTS[lang];
    return {
      lang,
      setLang,
      t: (key, vars) => {
        const raw = dict[key] ?? en[key] ?? key;
        return vars ? raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`)) : raw;
      },
      tm: (msg) => translateMessage(msg, lang),
    };
  }, [lang, setLang]);
  return <LangCtx.Provider value={value}>{children}</LangCtx.Provider>;
}

export function useT(): Ctx {
  const v = useContext(LangCtx);
  if (v === null) throw new Error("useT outside LangProvider");
  return v;
}
