import type { TransactionStatus } from '../entities/payment-transaction.entity.js'
import type { GatewayTransaction } from './payment-gateway.js'
import {
  toGatewayTransaction,
  TRANSACTION_UPDATED,
  WompiFormatGateway,
} from './wompi-format.gateway.js'
import {
  eventChecksum,
  toCents,
  type WompiEvent,
  type WompiTransaction,
} from './wompi-signatures.js'

/** Llaves del simulador: públicas a propósito (solo sirven con PAYMENT_GATEWAY=fake). */
export const FAKE_WOMPI_CREDENTIALS = {
  publicKey: 'pub_test_corrientazo_fake',
  integritySecret: 'test_integrity_corrientazo_fake',
  eventsSecret: 'test_events_corrientazo_fake',
} as const

/** Propiedades firmadas, como en el ejemplo de la documentación de Wompi. */
const SIGNED_PROPERTIES = ['transaction.id', 'transaction.status', 'transaction.amount_in_cents']

export interface SimulatedCharge {
  id: string
  amount: bigint
  currency: string
}

export interface SimulatedEvent {
  body: WompiEvent
  /** Valor de la cabecera `X-Event-Checksum`. */
  checksum: string
}

/**
 * Simulador de Wompi para desarrollo y pruebas: firma el cobro y emite eventos `transaction.updated`
 * firmados igual que Wompi, que entran por el mismo webhook. Prohibido en producción (env.schema).
 */
export class FakePaymentGateway extends WompiFormatGateway {
  readonly mode = 'fake'
  private readonly transactions = new Map<string, WompiTransaction>()
  private sequence = 0

  constructor(maxEventAgeMs: number) {
    super(FAKE_WOMPI_CREDENTIALS, maxEventAgeMs)
  }

  /** Arma (y recuerda) un evento firmado del cobro con el estado pedido. */
  simulateEvent(
    charge: SimulatedCharge,
    status: TransactionStatus,
    now = new Date(),
    overrides: Partial<WompiTransaction> = {},
  ): SimulatedEvent {
    this.sequence += 1
    const transaction: WompiTransaction = {
      id: `fake-${Math.floor(now.getTime() / 1000)}-${this.sequence}`,
      status,
      amount_in_cents: Number(toCents(charge.amount)),
      reference: charge.id,
      currency: charge.currency,
      status_message: status === 'APPROVED' ? null : `Simulado: ${status}`,
      payment_method_type: 'CARD',
      created_at: now.toISOString(),
      finalized_at: now.toISOString(),
      ...overrides,
    }
    this.transactions.set(transaction.id, transaction)
    return signFakeEvent(transaction, now)
  }

  findTransaction(id: string): Promise<GatewayTransaction | null> {
    const transaction = this.transactions.get(id)
    return Promise.resolve(transaction ? toGatewayTransaction(transaction) : null)
  }
}

/** Firma un evento con el secreto del simulador (también lo usan las pruebas). */
export function signFakeEvent(
  transaction: WompiTransaction,
  now = new Date(),
  eventsSecret: string = FAKE_WOMPI_CREDENTIALS.eventsSecret,
): SimulatedEvent {
  const body: WompiEvent = {
    event: TRANSACTION_UPDATED,
    data: { transaction },
    environment: 'test',
    signature: { properties: SIGNED_PROPERTIES, checksum: '0'.repeat(64) },
    timestamp: Math.floor(now.getTime() / 1000),
    sent_at: now.toISOString(),
  }
  const checksum = eventChecksum(body, eventsSecret)
  body.signature.checksum = checksum
  return { body, checksum }
}
