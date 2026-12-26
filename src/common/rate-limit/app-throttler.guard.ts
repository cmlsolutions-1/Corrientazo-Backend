import { Injectable } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler'
import { TooManyRequestsException } from '../errors/too-many-requests.exception.js'

/** ThrottlerGuard con el 429 de la API: mensaje en español y `Retry-After` estándar. */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw new TooManyRequestsException(Math.max(1, Math.ceil(detail.timeToBlockExpire)))
  }
}
