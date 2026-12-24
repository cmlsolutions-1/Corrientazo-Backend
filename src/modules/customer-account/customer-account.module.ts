import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { GeoModule } from '../../common/geo/geo.module.js'
import { CatalogModule } from '../catalog/catalog.module.js'
import { FinanceModule } from '../finance/finance.module.js'
import { LogisticsModule } from '../logistics/logistics.module.js'
import { RestaurantsModule } from '../restaurants/restaurants.module.js'
import { City } from '../territory/entities/city.entity.js'
import { AddressesController } from './addresses/addresses.controller.js'
import { AddressesService } from './addresses/addresses.service.js'
import { CartQuoteService } from './cart/cart-quote.service.js'
import { CartController } from './cart/cart.controller.js'
import { CartService } from './cart/cart.service.js'
import { CartItemOption } from './entities/cart-item-option.entity.js'
import { CartItem } from './entities/cart-item.entity.js'
import { Cart } from './entities/cart.entity.js'
import { CustomerAddress } from './entities/customer-address.entity.js'

/** Cuenta del cliente: direcciones y carrito. La billetera espera la decisión D-11. */
@Module({
  imports: [
    TypeOrmModule.forFeature([CustomerAddress, Cart, CartItem, CartItemOption, City]),
    CatalogModule,
    RestaurantsModule,
    FinanceModule,
    GeoModule,
    LogisticsModule,
  ],
  controllers: [AddressesController, CartController],
  providers: [AddressesService, CartService, CartQuoteService],
  // El checkout (Fase 5) parte de las mismas líneas evaluadas y de la cotización.
  exports: [CartService, CartQuoteService],
})
export class CustomerAccountModule {}
