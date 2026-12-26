import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import { RestaurantsModule } from '../restaurants/restaurants.module.js'
import {
  MenuOptionGroupsController,
  PublicCustomMenuOptionsController,
  OwnCustomMenuOptionsController,
} from './custom-menu/custom-menu.controller.js'
import { CustomMenuService } from './custom-menu/custom-menu.service.js'
import { Allergen } from './entities/allergen.entity.js'
import { CustomMenuOption } from './entities/custom-menu-option.entity.js'
import { MenuOptionGroup } from './entities/menu-option-group.entity.js'
import { ProductAllergen } from './entities/product-allergen.entity.js'
import { ProductIngredient } from './entities/product-ingredient.entity.js'
import { Product } from './entities/product.entity.js'
import { Promotion } from './entities/promotion.entity.js'
import { PricingService } from './pricing/pricing.service.js'
import { OwnProductsController, ProductsController } from './products/products.controller.js'
import { ProductsService } from './products/products.service.js'
import {
  OwnPromotionsController,
  PromotionsController,
} from './promotions/promotions.controller.js'
import { PromotionsService } from './promotions/promotions.service.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Allergen,
      Product,
      ProductIngredient,
      ProductAllergen,
      Promotion,
      MenuOptionGroup,
      CustomMenuOption,
      Restaurant,
    ]),
    RestaurantsModule,
  ],
  controllers: [
    ProductsController,
    OwnProductsController,
    PromotionsController,
    OwnPromotionsController,
    MenuOptionGroupsController,
    PublicCustomMenuOptionsController,
    OwnCustomMenuOptionsController,
  ],
  providers: [ProductsService, PromotionsService, CustomMenuService, PricingService],
  // El carrito (Fase 4) y el checkout (Fase 5) calculan el precio con PricingService.
  exports: [PricingService],
})
export class CatalogModule {}
