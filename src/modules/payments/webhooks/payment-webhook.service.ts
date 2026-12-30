import { Injectable, Logger } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { isUUID } from 'class-validator'
import type { DataSource, EntityManager } from 'typeorm'
import type { DeferredEvent } from '../../ordering/order-lifecycle.hooks.js'
import type { WebhookOutcome } from '../dto/payment.dto.js'
import { PaymentTransaction } from '../entities/payment-transaction.entity.js'
import { CheckoutPaymentNotApprovedEvent, PAYMENT_EVENTS } from '../events/payment-events.js'
import {
  type GatewayTransaction,
  GatewayEventError,
  type ParsedEvent,
  PaymentGateway,
} from '../gateway/payment-gateway.js'
import { toCents } from '../gateway/wompi-signatures.js'
import { PaymentLedger } from '../payment-ledger.service.js'
import { chargeTransition, effectiveCharge } from '../payment-state.js'
import { PaymentsErrors } from '../payments.errors.js'

const MAX_DETAIL = 300

/**
 * Eventos de la pasarela (`POST /webhooks/wompi`). Verifica firma y frescura, y aplica el resultado
 * al cobro de la compra en una transacción:
 * - Idempotente: el cobro se bloquea (y el registro de referencias se serializa), así que dos
 *   entregas del mismo evento se aplican una vez; la segunda es DUPLICATE. Los eventos de Wompi no
 *   traen un id propio: la clave natural es (referencia del comercio, estado).
 * - Nunca confía en el monto del evento: debe coincidir con el cobro guardado (COP × 100).
 * - Nunca registra el cuerpo del evento ni la firma; solo identificadores y el motivo.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger('PaymentWebhook')

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly gateway: PaymentGateway,
    private readonly ledger: PaymentLedger,
    private readonly events: EventEmitter2,
  ) {}

  async handle(
    body: unknown,
    headerChecksum: string | undefined,
    now = new Date(),
  ): Promise<WebhookOutcome> {
    const parsed = this.parse(body, headerChecksum, now)
    if (parsed.kind === 'other') {
      this.logger.log({ msg: 'Evento de la pasarela sin efecto', event: parsed.event })
      return 'IGNORED'
    }
    const transaction = parsed.transaction
    if (!isUUID(transaction.reference) || transaction.status === 'UNKNOWN') {
      this.logger.warn({
        msg: 'Evento con referencia o estado desconocidos',
        gatewayTransactionId: transaction.id,
      })
      return 'IGNORED'
    }

    let deferred: DeferredEvent[] = []
    const outcome = await this.dataSource.transaction(async (manager) => {
      await this.ledger.lockReferences(manager)
      // La referencia puede ser de cualquier intento de la compra (D-16): primero la compra y
      // después el cobro, en el mismo orden que el reintento y la expiración.
      const target = await manager.findOne(PaymentTransaction, {
        select: { id: true, checkoutId: true },
        where: { id: transaction.reference, transactionType: 'CHARGE' },
      })
      if (target) await this.ledger.lockCheckout(manager, target.checkoutId)
      const charge =
        target &&
        (await manager.findOne(PaymentTransaction, {
          where: { id: target.id },
          lock: { mode: 'pessimistic_write' },
        }))
      if (!charge) {
        this.logger.warn({
          msg: 'Evento de un cobro inexistente',
          reference: transaction.reference,
        })
        return 'IGNORED' as const
      }
      if (!sameAmount(charge, transaction)) {
        this.logger.warn({
          msg: 'Evento rechazado: el monto o la moneda no coinciden con el cobro',
          transactionId: charge.id,
          gatewayTransactionId: transaction.id,
        })
        return 'REJECTED' as const
      }
      const status = transaction.status as PaymentTransaction['status']
      const decision = chargeTransition(charge.status, status)
      if (decision !== 'APPLY') {
        if (decision === 'IGNORE') {
          this.logger.warn({
            msg: 'Transición de pago ignorada',
            transactionId: charge.id,
            from: charge.status,
            to: status,
          })
        }
        return decision === 'DUPLICATE' ? ('DUPLICATE' as const) : ('IGNORED' as const)
      }

      const taken = await this.ledger.referenceTaken(
        manager,
        charge.gateway,
        transaction.id,
        charge.id,
      )
      if (taken) {
        // Se aplica igual (el dinero manda), pero sin pisar la referencia de otra transacción.
        this.logger.error({
          msg: 'El id de la pasarela ya está registrado en otra transacción',
          transactionId: charge.id,
          gatewayTransactionId: transaction.id,
        })
      }
      await manager.update(
        PaymentTransaction,
        { id: charge.id },
        {
          status,
          gatewayReference: taken ? charge.gatewayReference : transaction.id,
          statusDetail: transaction.statusMessage?.slice(0, MAX_DETAIL) ?? null,
          gatewayPayload: transaction.payload,
        },
      )
      if (status === 'APPROVED') {
        deferred = await this.ledger.approveCharge(manager, charge, null, 'WEBHOOK')
      } else if (status !== 'PENDING' && (await this.isCurrentAttempt(manager, charge))) {
        // Solo se avisa el rechazo del intento vigente (el de un intento viejo ya no importa).
        deferred = [
          {
            name: PAYMENT_EVENTS.checkoutNotApproved,
            payload: new CheckoutPaymentNotApprovedEvent(charge.checkoutId, charge.id, status),
          },
        ]
      }
      this.logger.log({
        msg: 'Cobro actualizado por la pasarela',
        transactionId: charge.id,
        status,
      })
      return 'APPLIED' as const
    })
    for (const event of deferred) this.events.emit(event.name, event.payload)
    return outcome
  }

  private async isCurrentAttempt(
    manager: EntityManager,
    charge: PaymentTransaction,
  ): Promise<boolean> {
    const charges = await this.ledger.charges(manager, charge.checkoutId)
    return effectiveCharge(charges)?.id === charge.id
  }

  private parse(body: unknown, headerChecksum: string | undefined, now: Date): ParsedEvent {
    try {
      return this.gateway.parseEvent(body, headerChecksum, now)
    } catch (error) {
      if (!(error instanceof GatewayEventError)) throw error
      this.logger.warn({ msg: 'Evento de la pasarela rechazado', reason: error.reason })
      throw error.reason === 'MALFORMED'
        ? PaymentsErrors.invalidEvent()
        : PaymentsErrors.invalidEventSignature()
    }
  }
}

function sameAmount(charge: PaymentTransaction, transaction: GatewayTransaction): boolean {
  return (
    transaction.currency === charge.currency && transaction.amountInCents === toCents(charge.amount)
  )
}
