/**
 * Datos de demostración transcritos de `createSeed()` en `corrientazo/lib/corrientazo.ts`
 * (frontend). Las claves (`r1`, `p1`, `u-client`…) son las del frontend y se convierten en UUID
 * deterministas con `demoId()`.
 *
 * Adaptaciones al modelo de `docs/database` (no están en el frontend tal cual):
 * - Roles en inglés (CLIENTE → CUSTOMER, RESTAURANTE → RESTAURANT, DOMICILIARIO → COURIER).
 * - Categoría → `meal_service` + `product_type` (ADR-11). "Combos" y "Promociones" pasan a
 *   COMBO; su servicio es LUNCH (el horario con el que hoy los valida el frontend), salvo
 *   "Desayuno para dos" (p24), que es BREAKFAST (inconsistencia 2).
 * - Los restaurantes r3 a r6 no tienen usuario en el frontend, pero `restaurant.owner_user_id`
 *   es obligatorio: se crean usuarios `restaurante3…6@corrientazo.demo`.
 * - `courier.phone` es obligatorio y el frontend no lo tiene (inconsistencia 47): se usan
 *   teléfonos ficticios.
 * - La empresa "Independiente" del frontend es `company_id = NULL`.
 */

export type MealService = 'BREAKFAST' | 'LUNCH' | 'DINNER'
export type ProductType = 'DISH' | 'COMBO'
export type UserRole = 'CUSTOMER' | 'RESTAURANT' | 'COURIER' | 'SUPERADMIN'

/** Contraseña de todas las cuentas de demostración (`demoPassword` del frontend). */
export const DEMO_PASSWORD = 'Demo123!'

export const DEFAULT_RESTAURANT_COMMISSION_PCT = '15.00'
export const DEFAULT_COURIER_COMMISSION_PCT = '10.00'

const photo = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=82`

export interface DemoUser {
  key: string
  email: string
  fullName: string
  role: UserRole
  /** Teléfono de contacto: los clientes lo necesitan para comprar (Fase 11, bloque B). */
  phone?: string
}

// prettier-ignore
export const demoUsers: DemoUser[] = [
  { key: 'u-client', email: 'cliente@corrientazo.demo', fullName: 'Camila Ramírez', role: 'CUSTOMER', phone: '3100000001' },
  { key: 'u-client2', email: 'laura@corrientazo.demo', fullName: 'Laura Gómez', role: 'CUSTOMER', phone: '3100000002' },
  { key: 'u-client3', email: 'mariana@corrientazo.demo', fullName: 'Mariana Torres', role: 'CUSTOMER', phone: '3100000003' },
  { key: 'u-client4', email: 'juan.c@corrientazo.demo', fullName: 'Juan Camilo', role: 'CUSTOMER', phone: '3100000004' },
  { key: 'u-rest1', email: 'restaurante@corrientazo.demo', fullName: 'María Quintero', role: 'RESTAURANT' },
  { key: 'u-rest2', email: 'restaurante2@corrientazo.demo', fullName: 'Luz Marina', role: 'RESTAURANT' },
  // Sin equivalente en el frontend: dueños de r3 a r6 (ver la nota del encabezado).
  { key: 'u-rest3', email: 'restaurante3@corrientazo.demo', fullName: 'Sazón del Barrio', role: 'RESTAURANT' },
  { key: 'u-rest4', email: 'restaurante4@corrientazo.demo', fullName: 'La Olla de Doña Luz', role: 'RESTAURANT' },
  { key: 'u-rest5', email: 'restaurante5@corrientazo.demo', fullName: 'El Buen Almuerzo', role: 'RESTAURANT' },
  { key: 'u-rest6', email: 'restaurante6@corrientazo.demo', fullName: 'Desayunos de Casa', role: 'RESTAURANT' },
  { key: 'u-courier1', email: 'domiciliario@corrientazo.demo', fullName: 'Juan David', role: 'COURIER' },
  { key: 'u-courier2', email: 'domiciliario2@corrientazo.demo', fullName: 'Andrea López', role: 'COURIER' },
  { key: 'u-courier3', email: 'moto3@corrientazo.demo', fullName: 'Carlos Ruiz', role: 'COURIER' },
  { key: 'u-courier4', email: 'moto4@corrientazo.demo', fullName: 'Diana Torres', role: 'COURIER' },
  { key: 'u-admin', email: 'admin@corrientazo.demo', fullName: 'Santiago Admin', role: 'SUPERADMIN' },
]

export interface DemoRestaurant {
  key: string
  ownerKey: string
  name: string
  slug: string
  city: string
  sector: string
  operationalAddress: string
  description: string
  imageUrl: string
  minNoticeMinutes: number
  maxScheduleDays: number
  capacityPerSlot: number
  latitude: string
  longitude: string
}

export const demoRestaurants: DemoRestaurant[] = [
  {
    key: 'r1',
    ownerKey: 'u-rest1',
    name: 'Cocina de Doña María',
    slug: 'cocina-dona-maria',
    city: 'Armenia',
    sector: 'La Castellana',
    operationalAddress: 'Cra. 14 #12-31, Armenia',
    description: 'Recetas de casa, hechas con paciencia y sazón quindiana.',
    imageUrl: photo('photo-1547592180-85f173990554'),
    minNoticeMinutes: 35,
    maxScheduleDays: 7,
    capacityPerSlot: 18,
    latitude: '4.5339',
    longitude: '-75.6811',
  },
  {
    key: 'r2',
    ownerKey: 'u-rest2',
    name: 'El Fogón de la Abuela',
    slug: 'fogon-abuela',
    city: 'Armenia',
    sector: 'Granada',
    operationalAddress: 'Calle 10 #22-08, Armenia',
    description: 'El sabor de los domingos en cada plato.',
    imageUrl: photo('photo-1601050690597-df0568f70950'),
    minNoticeMinutes: 40,
    maxScheduleDays: 5,
    capacityPerSlot: 14,
    latitude: '4.5462',
    longitude: '-75.6725',
  },
  {
    key: 'r3',
    ownerKey: 'u-rest3',
    name: 'Sazón del Barrio',
    slug: 'sazon-del-barrio',
    city: 'Pereira',
    sector: 'Cuba',
    operationalAddress: 'Mz. 8 Casa 12, Pereira',
    description: 'Almuerzos abundantes para seguir el día.',
    imageUrl: photo('photo-1515003197210-e0cd71810b5f'),
    minNoticeMinutes: 30,
    maxScheduleDays: 6,
    capacityPerSlot: 20,
    latitude: '4.7873',
    longitude: '-75.7388',
  },
  {
    key: 'r4',
    ownerKey: 'u-rest4',
    name: 'La Olla de Doña Luz',
    slug: 'olla-dona-luz',
    city: 'Pereira',
    sector: 'Álamos',
    operationalAddress: 'Av. 30 de Agosto #42-18, Pereira',
    description: 'Sopas y guisos con ingredientes de la plaza.',
    imageUrl: photo('photo-1547592166-23ac45744acd'),
    minNoticeMinutes: 45,
    maxScheduleDays: 7,
    capacityPerSlot: 12,
    latitude: '4.8087',
    longitude: '-75.6905',
  },
  {
    key: 'r5',
    ownerKey: 'u-rest5',
    name: 'El Buen Almuerzo',
    slug: 'buen-almuerzo',
    city: 'Manizales',
    sector: 'Chipre',
    operationalAddress: 'Calle 12 #8-14, Manizales',
    description: 'Comida calientica para días fríos.',
    imageUrl: photo('photo-1473093295043-cdd812d0e601'),
    minNoticeMinutes: 35,
    maxScheduleDays: 7,
    capacityPerSlot: 16,
    latitude: '5.0678',
    longitude: '-75.5174',
  },
  {
    key: 'r6',
    ownerKey: 'u-rest6',
    name: 'Desayunos de Casa',
    slug: 'desayunos-de-casa',
    city: 'Manizales',
    sector: 'Palermo',
    operationalAddress: 'Cra. 24 #67-19, Manizales',
    description: 'Empieza el día con un desayuno completo.',
    imageUrl: photo('photo-1533089860892-a7c6f0a88666'),
    minNoticeMinutes: 25,
    maxScheduleDays: 4,
    capacityPerSlot: 15,
    latitude: '5.0537',
    longitude: '-75.4875',
  },
]

/** Franjas de `serviceSchedules` del frontend; iguales para todos los restaurantes. */
export const demoServiceSchedules: Array<{
  mealService: MealService
  weekdays: number[]
  opensAt: string
  closesAt: string
}> = [
  { mealService: 'BREAKFAST', weekdays: [1, 2, 3, 4, 5, 6], opensAt: '06:00', closesAt: '11:00' },
  { mealService: 'LUNCH', weekdays: [0, 1, 2, 3, 4, 5, 6], opensAt: '11:00', closesAt: '16:30' },
  { mealService: 'DINNER', weekdays: [1, 2, 3, 4, 5, 6], opensAt: '17:30', closesAt: '22:00' },
]

type ProductRow = [
  key: string,
  restaurantKey: string,
  name: string,
  mealService: MealService,
  productType: ProductType,
  price: number,
  includes: string,
  soldOut: boolean,
]

// [id, restaurante, nombre, servicio, tipo, precio, qué incluye, agotado] (productRows del frontend)
// prettier-ignore
const productRows: ProductRow[] = [
  ['p1', 'r1', 'Frijoles con todo', 'LUNCH', 'DISH', 12000, 'Frijoles, arroz, carne, ensalada, maduro y bebida', false],
  ['p2', 'r1', 'Bandeja casera', 'LUNCH', 'DISH', 18000, 'Arroz, frijol, chicharrón, huevo y aguacate', false],
  ['p3', 'r1', 'Huevos con arepa y queso', 'BREAKFAST', 'DISH', 8500, 'Huevos, arepa, queso y chocolate', false],
  ['p4', 'r1', 'Combo pareja criollo', 'LUNCH', 'COMBO', 31000, 'Dos almuerzos y dos limonadas', false],
  ['p5', 'r2', 'Sancocho de gallina', 'LUNCH', 'DISH', 16000, 'Sancocho, arroz, ensalada y aguacate', false],
  ['p6', 'r2', 'Combo familiar', 'LUNCH', 'COMBO', 48000, 'Pollo, arroz, ensalada, papas y 4 jugos', false],
  ['p7', 'r2', 'Calentado con huevo', 'BREAKFAST', 'DISH', 9500, 'Calentado, huevo, arepa y café', true],
  ['p8', 'r2', 'Pollo guisado', 'DINNER', 'DISH', 14500, 'Pollo, papa, arroz y ensalada', false],
  ['p9', 'r3', 'Lentejas con pollo', 'LUNCH', 'DISH', 13000, 'Lentejas, pollo, arroz y ensalada', false],
  ['p10', 'r3', 'Chuleta valluna', 'LUNCH', 'DISH', 17500, 'Chuleta, arroz, papa y ensalada', false],
  ['p11', 'r3', 'Arroz mixto', 'DINNER', 'DISH', 15500, 'Arroz, pollo, cerdo y verduras', false],
  ['p12', 'r3', 'Promo dos corrientazos', 'LUNCH', 'COMBO', 23000, 'Dos menús del día y dos bebidas', false],
  ['p13', 'r4', 'Mondongo casero', 'LUNCH', 'DISH', 16500, 'Mondongo, arroz, banano y aguacate', false],
  ['p14', 'r4', 'Sudado de albóndigas', 'LUNCH', 'DISH', 14000, 'Albóndigas, papa, arroz y ensalada', false],
  ['p15', 'r4', 'Crema de ahuyama', 'DINNER', 'DISH', 11000, 'Crema, pan de ajo y jugo', false],
  ['p16', 'r4', 'Combo sopero', 'LUNCH', 'COMBO', 26000, 'Dos sopas completas y bebida', true],
  ['p17', 'r5', 'Sudado de pollo', 'LUNCH', 'DISH', 14500, 'Pollo, papa, arroz y ensalada', false],
  ['p18', 'r5', 'Sobrebarriga en salsa', 'LUNCH', 'DISH', 19000, 'Sobrebarriga, arroz y yuca', false],
  ['p19', 'r5', 'Ajiaco de la casa', 'DINNER', 'DISH', 17000, 'Ajiaco, arroz, aguacate y crema', false],
  ['p20', 'r5', 'Promo fría', 'LUNCH', 'COMBO', 12500, 'Menú del día y aguapanela', false],
  ['p21', 'r6', 'Calentado paisa', 'BREAKFAST', 'DISH', 10500, 'Frijol, arroz, huevo, arepa y café', false],
  ['p22', 'r6', 'Tamal con chocolate', 'BREAKFAST', 'DISH', 12000, 'Tamal tolimense y chocolate', false],
  ['p23', 'r6', 'Huevos pericos completos', 'BREAKFAST', 'DISH', 9000, 'Huevos, arepa, queso y café', false],
  ['p24', 'r6', 'Desayuno para dos', 'BREAKFAST', 'COMBO', 21000, 'Dos desayunos completos y jugo', false],
]

const productPhotos = [
  'photo-1547592180-85f173990554',
  'photo-1515003197210-e0cd71810b5f',
  'photo-1533089860892-a7c6f0a88666',
  'photo-1601050690597-df0568f70950',
]

export interface DemoProduct {
  key: string
  restaurantKey: string
  name: string
  description: string
  imageUrl: string
  mealService: MealService
  productType: ProductType
  price: bigint
  stock: number
  prepMinutes: number
  soldOut: boolean
  ingredients: string[]
  allergens: string[]
}

/** Misma derivación que `products` en el frontend (descripción, foto, alérgenos, stock…). */
export const demoProducts: DemoProduct[] = productRows.map(
  ([key, restaurantKey, name, mealService, productType, price, includes, soldOut], i) => ({
    key,
    restaurantKey,
    name,
    description: `Preparación casera con ingredientes frescos. Incluye ${includes.toLowerCase()}.`,
    imageUrl: photo(productPhotos[i % 4]),
    mealService,
    productType,
    price: BigInt(price),
    stock: soldOut ? 0 : 12 + (i % 8),
    prepMinutes: 25 + (i % 3) * 10,
    soldOut,
    // El frontend separa "qué incluye" solo por ", "; se conserva igual.
    ingredients: includes.split(', '),
    allergens: i % 3 === 0 ? ['Huevo'] : [],
  }),
)

export interface DemoPromotion {
  key: string
  restaurantKey: string
  name: string
  description: string
  imageUrl: string
  mealService: MealService
  originalPrice: bigint
  promoPrice: bigint
  startsOn: string
  endsOn: string
}

/** `promotions` del frontend: dos promociones independientes de r1 (sin producto ligado). */
export const demoPromotions: DemoPromotion[] = [
  {
    key: 'promo-r1-1',
    restaurantKey: 'r1',
    name: 'Desayuno para dos',
    description: 'Arma dos desayunos al gusto y recibe dos cafés de la casa.',
    imageUrl: photo('photo-1533089860892-a7c6f0a88666'),
    mealService: 'BREAKFAST',
    originalPrice: 26000n,
    promoPrice: 21900n,
    startsOn: '2026-01-01',
    endsOn: '2027-12-31',
  },
  {
    key: 'promo-r1-2',
    restaurantKey: 'r1',
    name: 'Almuerzo casero del día',
    description: 'Plato del día, sopa pequeña y bebida con precio especial.',
    imageUrl: photo('photo-1547592180-85f173990554'),
    mealService: 'LUNCH',
    originalPrice: 19000n,
    promoPrice: 15900n,
    startsOn: '2026-01-01',
    endsOn: '2027-12-31',
  },
]

export interface DemoCustomMenuOption {
  key: string
  restaurantKey: string
  mealService: MealService
  /** Nombre del grupo de referencia (`menu_option_group`). */
  group: string
  name: string
  description: string
  price: bigint
}

type CustomMenuRow = [
  key: string,
  mealService: MealService,
  group: string,
  name: string,
  description: string,
  price: number,
]

// [id, servicio, grupo, nombre, descripción, precio] (customMenuRows del frontend; todas de r1)
// prettier-ignore
const customMenuRows: CustomMenuRow[] = [
  ['custom-r1-1', 'BREAKFAST', 'Base', 'Arepa asada', 'Arepa de maíz recién asada', 2500],
  ['custom-r1-2', 'BREAKFAST', 'Base', 'Tostada', 'Pan tostado con mantequilla', 2800],
  ['custom-r1-3', 'BREAKFAST', 'Huevos', 'Huevos rancheros', 'Huevos con tomate, cebolla y salsa de la casa', 6500],
  ['custom-r1-4', 'BREAKFAST', 'Huevos', 'Huevos fritos', 'Dos huevos fritos al punto', 5000],
  ['custom-r1-5', 'BREAKFAST', 'Huevos', 'Huevos cocinados', 'Dos huevos cocidos', 4500],
  ['custom-r1-6', 'BREAKFAST', 'Huevos', 'Huevos pericos', 'Dos huevos con tomate y cebolla', 5500],
  ['custom-r1-7', 'BREAKFAST', 'Acompañamiento', 'Pan o galletas', 'Porción individual', 2000],
  ['custom-r1-8', 'BREAKFAST', 'Bebida', 'Chocolate', 'Chocolate caliente', 3500],
  ['custom-r1-9', 'BREAKFAST', 'Bebida', 'Café negro', 'Café de origen local', 2500],
  ['custom-r1-10', 'BREAKFAST', 'Bebida', 'Café con leche', 'Café con leche caliente', 3200],
  ['custom-r1-11', 'LUNCH', 'Base', 'Arroz blanco', 'Porción de arroz del día', 3000],
  ['custom-r1-12', 'LUNCH', 'Proteína', 'Pollo guisado', 'Porción de pollo en salsa casera', 8500],
  ['custom-r1-13', 'LUNCH', 'Proteína', 'Carne molida', 'Carne sazonada de la casa', 9000],
  ['custom-r1-14', 'LUNCH', 'Acompañamiento', 'Ensalada fresca', 'Verduras frescas y vinagreta', 3500],
  ['custom-r1-15', 'LUNCH', 'Acompañamiento', 'Maduro', 'Tajada de plátano maduro', 2500],
  ['custom-r1-16', 'LUNCH', 'Bebida', 'Jugo del día', 'Vaso de jugo natural', 3500],
  ['custom-r1-17', 'DINNER', 'Base', 'Arroz', 'Porción ligera de arroz', 3000],
  ['custom-r1-18', 'DINNER', 'Proteína', 'Pollo a la plancha', 'Filete de pollo', 9500],
  ['custom-r1-19', 'DINNER', 'Acompañamiento', 'Papas criollas', 'Porción de papas doradas', 4500],
  ['custom-r1-20', 'DINNER', 'Bebida', 'Limonada', 'Limonada natural', 3500],
]

export const demoCustomMenuOptions: DemoCustomMenuOption[] = customMenuRows.map(
  ([key, mealService, group, name, description, price]) => ({
    key,
    restaurantKey: 'r1',
    mealService,
    group,
    name,
    description,
    price: BigInt(price),
  }),
)

export interface DemoAddress {
  key: string
  userKey: string
  city: string
  label: string
  sector: string
  addressLine: string
  reference: string
  latitude: string
  longitude: string
  isDefault: boolean
}

/**
 * `addresses` de createSeed(): las dos de Camila (u-client), con las coordenadas que ya trae el
 * frontend (Armenia; a1 queda a ~0,3 km de Cocina de Doña María). Es la principal la primera,
 * como en el frontend. `routeKey` (distancia simulada) no se usa: la distancia es haversine.
 */
export const demoAddresses: DemoAddress[] = [
  {
    key: 'a1',
    userKey: 'u-client',
    city: 'Armenia',
    label: 'Casa',
    sector: 'La Castellana',
    addressLine: 'Cra. 13 #9-22',
    reference: 'Portería azul',
    latitude: '4.536900',
    longitude: '-75.680300',
    isDefault: true,
  },
  {
    key: 'a2',
    userKey: 'u-client',
    city: 'Armenia',
    label: 'Oficina',
    sector: 'Centro',
    addressLine: 'Calle 18 #15-40',
    reference: 'Piso 3',
    latitude: '4.537800',
    longitude: '-75.674400',
    isDefault: false,
  },
]

export const demoCourierCompanies = [{ key: 'company-rapidos-del-eje', name: 'Rápidos del Eje' }]

export interface DemoCourier {
  key: string
  userKey: string
  companyKey: string | null
  city: string
  phone: string
  available: boolean
  /** Posición de `createSeed()`; se siembra como última posición conocida (ver seed-logistics). */
  latitude: string
  longitude: string
}

// prettier-ignore
export const demoCouriers: DemoCourier[] = [
  { key: 'd1', userKey: 'u-courier1', companyKey: 'company-rapidos-del-eje', city: 'Armenia', phone: '3000000001', available: true, latitude: '4.536200', longitude: '-75.678800' },
  { key: 'd2', userKey: 'u-courier2', companyKey: 'company-rapidos-del-eje', city: 'Armenia', phone: '3000000002', available: true, latitude: '4.528100', longitude: '-75.692100' },
  { key: 'd3', userKey: 'u-courier3', companyKey: null, city: 'Pereira', phone: '3000000003', available: true, latitude: '4.793400', longitude: '-75.704200' },
  { key: 'd4', userKey: 'u-courier4', companyKey: null, city: 'Manizales', phone: '3000000004', available: false, latitude: '5.061200', longitude: '-75.501800' },
]

/** Cuentas vinculadas de `createSeed` (r1 y d1), enmascaradas como exige `ck_payout_account_masked`. */
export const demoPayoutAccounts: Array<{
  key: string
  owner: { restaurant: string } | { courier: string }
  beneficiaryLabel: string
  destinationMasked: string
}> = [
  {
    key: 'pa-r1',
    owner: { restaurant: 'r1' },
    beneficiaryLabel: 'Doña María · DEMO',
    destinationMasked: 'Cuenta demo ••••1234',
  },
  {
    key: 'pa-d1',
    owner: { courier: 'd1' },
    beneficiaryLabel: 'Juan David · DEMO',
    destinationMasked: 'Cuenta demo ••••5678',
  },
]
