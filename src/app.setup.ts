import { ConfigService } from '@nestjs/config'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { Logger } from 'nestjs-pino'
import { ApiErrorResponseDto } from './common/errors/api-error.dto.js'
import { withErrorSchema } from './common/errors/openapi-errors.js'
import { clientIpMiddleware } from './common/http/client-ip.js'
import { REQUEST_ID_HEADER } from './common/logging/logger.options.js'
import type { Env } from './config/env.schema.js'

export const API_PREFIX = 'v1'
export const DOCS_PATH = 'docs'

/**
 * Configuración HTTP común a `main.ts` y a las pruebas e2e. El filtro de errores y el
 * `ValidationPipe` se registran en `AppModule` (APP_FILTER / APP_PIPE).
 */
export function configureApp<T extends NestExpressApplication>(app: T): T {
  const config = app.get<ConfigService<Env, true>>(ConfigService)

  app.useLogger(app.get(Logger))
  app.disable('x-powered-by')
  // Detrás de un proxy, la IP real del cliente (rate limiting y sesiones) sale de X-Forwarded-For.
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }))
  // Antes que el logger y las rutas: resuelve la IP real y retira el secreto del intermediario.
  app.use(clientIpMiddleware(config.get('TRUSTED_PROXY_SECRET', { infer: true })))
  app.setGlobalPrefix(API_PREFIX)
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
    exposedHeaders: [REQUEST_ID_HEADER],
  })
  app.enableShutdownHooks()

  const document = new DocumentBuilder()
    .setTitle('Corrientazo API')
    .setDescription(
      'API de Corrientazo. Errores con formato { statusCode, code, message, details }.',
    )
    .setVersion(API_PREFIX)
    .addBearerAuth()
    .build()
  SwaggerModule.setup(DOCS_PATH, app, () =>
    withErrorSchema(
      SwaggerModule.createDocument(app, document, { extraModels: [ApiErrorResponseDto] }),
    ),
  )

  return app
}
