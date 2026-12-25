import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { APP_FILTER, APP_PIPE } from '@nestjs/core'
import { EventEmitterModule } from '@nestjs/event-emitter'
import { ScheduleModule } from '@nestjs/schedule'
import { TypeOrmModule } from '@nestjs/typeorm'
import { LoggerModule } from 'nestjs-pino'
import { API_PREFIX } from './app.setup.js'
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter.js'
import { buildLoggerOptions } from './common/logging/logger.options.js'
import { RateLimitModule } from './common/rate-limit/rate-limit.module.js'
import { createValidationPipe } from './common/validation/validation.pipe.js'
import { type Env, parseEnv } from './config/env.schema.js'
import { buildDataSourceOptions } from './database/database.options.js'
import { AdminModule } from './modules/admin/admin.module.js'
import { CatalogModule } from './modules/catalog/catalog.module.js'
import { CustomerAccountModule } from './modules/customer-account/customer-account.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { IdentityModule } from './modules/identity/identity.module.js'
import { NotificationsModule } from './modules/notifications/notifications.module.js'
import { OrderingModule } from './modules/ordering/ordering.module.js'
import { RestaurantsModule } from './modules/restaurants/restaurants.module.js'
import { ReviewsModule } from './modules/reviews/reviews.module.js'
import { TerritoryModule } from './modules/territory/territory.module.js'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: parseEnv,
      // En las pruebas manda el entorno que arma la prueba, no el .env del desarrollador.
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        buildLoggerOptions(
          {
            LOG_LEVEL: config.get('LOG_LEVEL', { infer: true }),
            LOG_PRETTY: config.get('LOG_PRETTY', { infer: true }),
          },
          `/${API_PREFIX}/health`,
        ),
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        ...buildDataSourceOptions({ DATABASE_URL: config.get('DATABASE_URL', { infer: true }) }),
        autoLoadEntities: true,
      }),
    }),
    // Eventos de dominio (se emiten después del commit).
    EventEmitterModule.forRoot(),
    // Tareas programadas (expiración de cobros pendientes).
    ScheduleModule.forRoot(),
    // Límites de peticiones (login, checkout, QR, reseñas, webhook).
    RateLimitModule,
    HealthModule,
    IdentityModule,
    TerritoryModule,
    RestaurantsModule,
    CatalogModule,
    CustomerAccountModule,
    OrderingModule,
    AdminModule,
    ReviewsModule,
    NotificationsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
  ],
})
export class AppModule {}
