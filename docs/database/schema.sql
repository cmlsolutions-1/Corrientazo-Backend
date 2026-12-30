-- =============================================================================
-- Corrientazo · Esquema de base de datos
-- Motor:      PostgreSQL >= 15  (usa UNIQUE NULLS NOT DISTINCT)
-- Convención: snake_case en inglés · PK uuid · dinero COP en numeric(12,0)
--             enumeraciones como varchar + CHECK · fechas en timestamptz (UTC)
-- Uso:        psql -v ON_ERROR_STOP=1 -d corrientazo -f schema.sql
-- Documentación: ver docs/database/*.md
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS citext;   -- correos sin distinción de mayúsculas

-- -----------------------------------------------------------------------------
-- Funciones utilitarias
-- -----------------------------------------------------------------------------

-- Mantiene updated_at en cada UPDATE (se asocia al final del script).
CREATE OR REPLACE FUNCTION fn_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Impide modificar o borrar filas de tablas de solo inserción (auditoría).
CREATE OR REPLACE FUNCTION fn_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo inserción', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- =============================================================================
-- 1. TERRITORIO
-- =============================================================================

CREATE TABLE city (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  name        varchar(80)  NOT NULL,
  department  varchar(80)  NOT NULL,
  active      boolean      NOT NULL DEFAULT true,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_city_name_department UNIQUE (name, department)
);

-- =============================================================================
-- 2. IDENTIDAD Y ACCESO
-- =============================================================================

CREATE TABLE app_user (
  id             uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext        NOT NULL,
  password_hash  varchar(255),
  full_name      varchar(120)  NOT NULL,
  role           varchar(20)   NOT NULL,
  avatar_url     varchar(500),
  -- Teléfono de contacto (10 dígitos). Obligatorio para comprar; el domiciliario asignado lo ve
  -- solo mientras lleva el pedido (Fase 11, bloque B). Las cuentas de Google pueden no tenerlo.
  phone          varchar(10),
  active         boolean       NOT NULL DEFAULT true,
  last_login_at  timestamptz,
  created_at     timestamptz   NOT NULL DEFAULT now(),
  updated_at     timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT uq_app_user_email      UNIQUE (email),
  CONSTRAINT uq_app_user_id_role    UNIQUE (id, role),          -- destino de FKs compuestas por rol
  CONSTRAINT ck_app_user_role       CHECK (role IN ('CUSTOMER', 'RESTAURANT', 'COURIER', 'SUPERADMIN')),
  CONSTRAINT ck_app_user_full_name  CHECK (char_length(btrim(full_name)) >= 3),
  CONSTRAINT ck_app_user_phone      CHECK (phone IS NULL OR phone ~ '^(3[0-9]{9}|60[1-8][0-9]{7})$'),
  -- Solo los clientes pueden existir sin contraseña (ingreso exclusivo con Google).
  CONSTRAINT ck_app_user_credentials CHECK (password_hash IS NOT NULL OR role = 'CUSTOMER')
);

CREATE TABLE user_identity (
  id                uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid          NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  provider          varchar(20)   NOT NULL,
  provider_subject  varchar(255)  NOT NULL,
  created_at        timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_user_identity_provider  CHECK (provider IN ('GOOGLE')),
  CONSTRAINT uq_user_identity_subject   UNIQUE (provider, provider_subject),
  CONSTRAINT uq_user_identity_user      UNIQUE (user_id, provider)
);

CREATE TABLE auth_refresh_token (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid          NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  token_hash  char(64)      NOT NULL,           -- SHA-256 hex; nunca el token en claro
  expires_at  timestamptz   NOT NULL,
  revoked_at  timestamptz,
  user_agent  varchar(300),
  ip_address  inet,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT uq_auth_refresh_token_hash UNIQUE (token_hash)
);
CREATE INDEX ix_auth_refresh_token_user ON auth_refresh_token (user_id) WHERE revoked_at IS NULL;

CREATE TABLE password_reset_token (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid         NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  token_hash  char(64)     NOT NULL,
  expires_at  timestamptz  NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_password_reset_token_hash UNIQUE (token_hash)
);
CREATE INDEX ix_password_reset_token_user ON password_reset_token (user_id) WHERE used_at IS NULL;

-- =============================================================================
-- 3. RESTAURANTES Y HORARIOS
-- =============================================================================

CREATE TABLE restaurant (
  id                   uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id        uuid          NOT NULL,
  owner_role           varchar(20)   NOT NULL DEFAULT 'RESTAURANT',
  city_id              uuid          NOT NULL REFERENCES city (id),
  name                 varchar(120)  NOT NULL,
  slug                 varchar(140)  NOT NULL,
  description          varchar(500)  NOT NULL DEFAULT '',
  public_sector        varchar(120)  NOT NULL,      -- ubicación pública aproximada
  operational_address  varchar(200)  NOT NULL,      -- privada: solo restaurante, domiciliario asignado y admin
  latitude             numeric(9,6)  NOT NULL,
  longitude            numeric(9,6)  NOT NULL,
  image_url            varchar(500),
  active               boolean       NOT NULL DEFAULT true,   -- false = suspendido por el admin
  min_notice_minutes   smallint      NOT NULL DEFAULT 30,
  max_schedule_days    smallint      NOT NULL DEFAULT 7,
  capacity_per_slot    smallint,                    -- se almacena; no se aplica en BD (decisión 6A)
  service_commission_pct numeric(5,2) NOT NULL,     -- comisión de Corrientazo; se copia de la regla vigente al crear
  created_at           timestamptz   NOT NULL DEFAULT now(),
  updated_at           timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT uq_restaurant_owner        UNIQUE (owner_user_id),   -- un usuario por restaurante (decisión 1)
  CONSTRAINT ck_restaurant_commission   CHECK (service_commission_pct BETWEEN 0 AND 100),
  CONSTRAINT uq_restaurant_slug         UNIQUE (slug),
  CONSTRAINT fk_restaurant_owner        FOREIGN KEY (owner_user_id, owner_role) REFERENCES app_user (id, role),
  CONSTRAINT ck_restaurant_owner_role   CHECK (owner_role = 'RESTAURANT'),
  CONSTRAINT ck_restaurant_slug         CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT ck_restaurant_latitude     CHECK (latitude  BETWEEN -90  AND 90),
  CONSTRAINT ck_restaurant_longitude    CHECK (longitude BETWEEN -180 AND 180),
  CONSTRAINT ck_restaurant_notice       CHECK (min_notice_minutes >= 0),
  CONSTRAINT ck_restaurant_schedule_days CHECK (max_schedule_days BETWEEN 1 AND 30),
  CONSTRAINT ck_restaurant_capacity     CHECK (capacity_per_slot IS NULL OR capacity_per_slot > 0)
);
CREATE INDEX ix_restaurant_city_active ON restaurant (city_id) WHERE active;

-- Un servicio (desayuno/almuerzo/cena) por restaurante, con su interruptor de activo.
CREATE TABLE restaurant_service (
  id             uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id  uuid         NOT NULL REFERENCES restaurant (id) ON DELETE CASCADE,
  meal_service   varchar(10)  NOT NULL,
  active         boolean      NOT NULL DEFAULT true,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_restaurant_service_meal CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')),
  CONSTRAINT uq_restaurant_service      UNIQUE (restaurant_id, meal_service)
);

-- Franja horaria por día de la semana (decisión 7: horas distintas por día).
CREATE TABLE service_schedule (
  id                     uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_service_id  uuid         NOT NULL REFERENCES restaurant_service (id) ON DELETE CASCADE,
  weekday                smallint     NOT NULL,     -- 0 = domingo … 6 = sábado (igual que el frontend)
  opens_at               time         NOT NULL,
  closes_at              time         NOT NULL,
  created_at             timestamptz  NOT NULL DEFAULT now(),
  updated_at             timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_service_schedule_weekday CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT ck_service_schedule_range   CHECK (opens_at < closes_at),
  CONSTRAINT uq_service_schedule_day     UNIQUE (restaurant_service_id, weekday)
);

-- =============================================================================
-- 4. CATÁLOGO Y OFERTA
-- =============================================================================

CREATE TABLE allergen (
  id    smallint     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  varchar(60)  NOT NULL,
  CONSTRAINT uq_allergen_name UNIQUE (name)
);

CREATE TABLE product (
  id                 uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id      uuid           NOT NULL REFERENCES restaurant (id),
  name               varchar(120)   NOT NULL,
  description        varchar(1000)  NOT NULL DEFAULT '',
  image_url          varchar(500),
  meal_service       varchar(10)    NOT NULL,      -- define el horario que lo gobierna (decisión 2)
  product_type       varchar(10)    NOT NULL DEFAULT 'DISH',
  price              numeric(12,0)  NOT NULL,
  stock              integer        NOT NULL DEFAULT 0,
  prep_minutes       smallint       NOT NULL DEFAULT 30,
  active             boolean        NOT NULL DEFAULT true,
  sold_out           boolean        NOT NULL DEFAULT false,
  allows_scheduling  boolean        NOT NULL DEFAULT true,
  created_at         timestamptz    NOT NULL DEFAULT now(),
  updated_at         timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT uq_product_id_restaurant  UNIQUE (id, restaurant_id),   -- destino de FK compuesta (promoción)
  CONSTRAINT ck_product_name           CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT ck_product_meal_service   CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')),
  CONSTRAINT ck_product_type           CHECK (product_type IN ('DISH', 'COMBO')),
  CONSTRAINT ck_product_price          CHECK (price > 0),
  CONSTRAINT ck_product_stock          CHECK (stock >= 0),
  CONSTRAINT ck_product_prep_minutes   CHECK (prep_minutes > 0)
);
CREATE INDEX ix_product_restaurant ON product (restaurant_id);
CREATE INDEX ix_product_catalog    ON product (restaurant_id, meal_service) WHERE active AND NOT sold_out;

-- "Qué incluye": lista ordenada (reemplaza includes + ingredients[] del frontend).
CREATE TABLE product_ingredient (
  product_id  uuid         NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  sort_order  smallint     NOT NULL,
  name        varchar(80)  NOT NULL,
  CONSTRAINT pk_product_ingredient   PRIMARY KEY (product_id, sort_order),
  CONSTRAINT ck_product_ingredient_order CHECK (sort_order > 0)
);

CREATE TABLE product_allergen (
  product_id   uuid      NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  allergen_id  smallint  NOT NULL REFERENCES allergen (id),
  CONSTRAINT pk_product_allergen PRIMARY KEY (product_id, allergen_id)
);
CREATE INDEX ix_product_allergen_allergen ON product_allergen (allergen_id);

-- Dos variantes (ver ck_promotion_kind):
--  · ligada a producto: hereda descripción, imagen, servicio, precio original e inventario del producto.
--  · independiente: define todos sus datos; no maneja inventario.
CREATE TABLE promotion (
  id              uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id   uuid           NOT NULL REFERENCES restaurant (id),
  product_id      uuid,
  name            varchar(120)   NOT NULL,
  description     varchar(1000),
  image_url       varchar(500),
  meal_service    varchar(10),
  original_price  numeric(12,0),
  promo_price     numeric(12,0)  NOT NULL,
  starts_on       date           NOT NULL,
  ends_on         date           NOT NULL,
  active          boolean        NOT NULL DEFAULT true,
  created_at      timestamptz    NOT NULL DEFAULT now(),
  updated_at      timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT fk_promotion_product   FOREIGN KEY (product_id, restaurant_id) REFERENCES product (id, restaurant_id),
  CONSTRAINT ck_promotion_name      CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT ck_promotion_price     CHECK (promo_price > 0),
  CONSTRAINT ck_promotion_dates     CHECK (ends_on >= starts_on),
  CONSTRAINT ck_promotion_meal      CHECK (meal_service IS NULL OR meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')),
  CONSTRAINT ck_promotion_kind CHECK (
    (product_id IS NOT NULL
       AND original_price IS NULL AND meal_service IS NULL
       AND description IS NULL AND image_url IS NULL)
    OR
    (product_id IS NULL
       AND original_price IS NOT NULL AND meal_service IS NOT NULL
       AND description IS NOT NULL AND promo_price < original_price)
  )
);
CREATE UNIQUE INDEX uq_promotion_product ON promotion (product_id) WHERE product_id IS NOT NULL;
CREATE INDEX ix_promotion_current ON promotion (restaurant_id, starts_on, ends_on) WHERE active;

-- Grupos del "menú al gusto" (catálogo global, sembrado desde el frontend).
CREATE TABLE menu_option_group (
  id            smallint     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  meal_service  varchar(10)  NOT NULL,
  name          varchar(40)  NOT NULL,
  sort_order    smallint     NOT NULL,
  CONSTRAINT ck_menu_option_group_meal CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')),
  CONSTRAINT uq_menu_option_group      UNIQUE (meal_service, name)
);

CREATE TABLE custom_menu_option (
  id               uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id    uuid           NOT NULL REFERENCES restaurant (id),
  option_group_id  smallint       NOT NULL REFERENCES menu_option_group (id),
  name             varchar(120)   NOT NULL,
  description      varchar(500)   NOT NULL DEFAULT '',
  price            numeric(12,0)  NOT NULL,
  active           boolean        NOT NULL DEFAULT true,
  created_at       timestamptz    NOT NULL DEFAULT now(),
  updated_at       timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT ck_custom_menu_option_name  CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT ck_custom_menu_option_price CHECK (price > 0)
);
CREATE INDEX ix_custom_menu_option_restaurant ON custom_menu_option (restaurant_id, option_group_id) WHERE active;
CREATE INDEX ix_custom_menu_option_group      ON custom_menu_option (option_group_id);

-- =============================================================================
-- 5. CUENTA DEL CLIENTE
-- =============================================================================

CREATE TABLE customer_address (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid          NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  city_id       uuid          NOT NULL REFERENCES city (id),
  label         varchar(60)   NOT NULL,
  sector        varchar(120)  NOT NULL,
  address_line  varchar(200)  NOT NULL,
  reference     varchar(300)  NOT NULL DEFAULT '',
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  -- Detalle de vivienda (opcional, Fase 11 bloque B).
  housing_type       varchar(12),
  complex_name       varchar(120),
  tower              varchar(30),
  apartment          varchar(30),
  gate_instructions  varchar(300),
  is_default    boolean       NOT NULL DEFAULT false,
  created_at    timestamptz   NOT NULL DEFAULT now(),
  updated_at    timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_customer_address_coords CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT ck_customer_address_housing_type CHECK (housing_type IS NULL
    OR housing_type IN ('HOUSE', 'APARTMENT', 'COMPLEX', 'OFFICE')),
  CONSTRAINT ck_customer_address_text   CHECK (char_length(btrim(label)) > 0
                                           AND char_length(btrim(sector)) > 0
                                           AND char_length(btrim(address_line)) > 0)
);
CREATE INDEX ix_customer_address_user ON customer_address (user_id);
CREATE INDEX ix_customer_address_city ON customer_address (city_id);
CREATE UNIQUE INDEX uq_customer_address_default ON customer_address (user_id) WHERE is_default;

-- Tarjeta enmascarada: nunca número completo, vencimiento ni CVV.
CREATE TABLE saved_payment_method (
  id             uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid          NOT NULL REFERENCES app_user (id),
  card_type      varchar(10)   NOT NULL,
  brand          varchar(20)   NOT NULL,
  bank_name      varchar(80)   NOT NULL,
  last4          char(4)       NOT NULL,
  nickname       varchar(60)   NOT NULL,
  gateway        varchar(30),                 -- proveedor que emitió el token
  gateway_token  varchar(255),                -- token de la pasarela para cobros recurrentes
  deleted_at     timestamptz,                 -- borrado lógico: lo referencian checkouts y transacciones
  created_at     timestamptz   NOT NULL DEFAULT now(),
  updated_at     timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_saved_payment_method_type  CHECK (card_type IN ('CREDIT', 'DEBIT')),
  CONSTRAINT ck_saved_payment_method_brand CHECK (brand IN ('VISA', 'MASTERCARD', 'AMEX')),
  CONSTRAINT ck_saved_payment_method_last4 CHECK (last4 ~ '^[0-9]{4}$'),
  CONSTRAINT ck_saved_payment_method_token CHECK ((gateway IS NULL) = (gateway_token IS NULL))
);
CREATE INDEX ix_saved_payment_method_user ON saved_payment_method (user_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX uq_saved_payment_method_token
  ON saved_payment_method (gateway, gateway_token) WHERE gateway_token IS NOT NULL;

CREATE TABLE cart (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid         NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_cart_user UNIQUE (user_id)
);

CREATE TABLE cart_item (
  id             uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id        uuid           NOT NULL REFERENCES cart (id) ON DELETE CASCADE,
  item_type      varchar(12)    NOT NULL,
  product_id     uuid           REFERENCES product (id) ON DELETE CASCADE,
  promotion_id   uuid           REFERENCES promotion (id) ON DELETE CASCADE,
  restaurant_id  uuid           REFERENCES restaurant (id) ON DELETE CASCADE,  -- solo CUSTOM_MEAL
  meal_service   varchar(10),                                                -- solo CUSTOM_MEAL
  quantity       integer        NOT NULL,
  unit_price     numeric(12,0)  NOT NULL,      -- precio visto al agregar; se recotiza en el checkout
  note           varchar(300)   NOT NULL DEFAULT '',
  created_at     timestamptz    NOT NULL DEFAULT now(),
  updated_at     timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT ck_cart_item_type     CHECK (item_type IN ('PRODUCT', 'PROMOTION', 'CUSTOM_MEAL')),
  CONSTRAINT ck_cart_item_meal     CHECK (meal_service IS NULL OR meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')),
  CONSTRAINT ck_cart_item_quantity CHECK (quantity > 0),
  CONSTRAINT ck_cart_item_price    CHECK (unit_price > 0),
  CONSTRAINT ck_cart_item_kind CHECK (
       (item_type = 'PRODUCT'     AND product_id IS NOT NULL AND promotion_id IS NULL
                                  AND restaurant_id IS NULL AND meal_service IS NULL)
    OR (item_type = 'PROMOTION'   AND promotion_id IS NOT NULL AND product_id IS NULL
                                  AND restaurant_id IS NULL AND meal_service IS NULL)
    OR (item_type = 'CUSTOM_MEAL' AND restaurant_id IS NOT NULL AND meal_service IS NOT NULL
                                  AND product_id IS NULL AND promotion_id IS NULL)
  )
);
CREATE INDEX ix_cart_item_cart ON cart_item (cart_id);
CREATE UNIQUE INDEX uq_cart_item_product   ON cart_item (cart_id, product_id)   WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX uq_cart_item_promotion ON cart_item (cart_id, promotion_id) WHERE promotion_id IS NOT NULL;
CREATE INDEX ix_cart_item_product_fk    ON cart_item (product_id)    WHERE product_id IS NOT NULL;
CREATE INDEX ix_cart_item_promotion_fk  ON cart_item (promotion_id)  WHERE promotion_id IS NOT NULL;
CREATE INDEX ix_cart_item_restaurant_fk ON cart_item (restaurant_id) WHERE restaurant_id IS NOT NULL;

CREATE TABLE cart_item_option (
  cart_item_id           uuid  NOT NULL REFERENCES cart_item (id) ON DELETE CASCADE,
  custom_menu_option_id  uuid  NOT NULL REFERENCES custom_menu_option (id) ON DELETE CASCADE,
  CONSTRAINT pk_cart_item_option PRIMARY KEY (cart_item_id, custom_menu_option_id)
);
CREATE INDEX ix_cart_item_option_option ON cart_item_option (custom_menu_option_id);

-- =============================================================================
-- 6. CONFIGURACIÓN DE PLATAFORMA
-- =============================================================================

CREATE TABLE platform_payment_method (
  code        varchar(20)  PRIMARY KEY,
  label       varchar(60)  NOT NULL,
  channel     varchar(20)  NOT NULL,   -- CASH y MANUAL_TRANSFER requieren aprobación manual
  active      boolean      NOT NULL DEFAULT true,
  sort_order  smallint     NOT NULL DEFAULT 0,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_platform_payment_method_channel CHECK (channel IN ('CASH', 'GATEWAY', 'MANUAL_TRANSFER'))
);

-- Comisiones POR DEFECTO para proveedores nuevos (cada restaurante/domiciliario guarda la suya).
-- Versionada y de solo inserción: city_id NULL = regla global; con valor = sustituye la global.
CREATE TABLE commission_rule (
  id                       uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id                  uuid          REFERENCES city (id),
  food_commission_pct      numeric(5,2)  NOT NULL,
  delivery_commission_pct  numeric(5,2)  NOT NULL,
  effective_from           timestamptz   NOT NULL DEFAULT now(),
  created_by_user_id       uuid          REFERENCES app_user (id),
  created_at               timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_commission_rule_food     CHECK (food_commission_pct     BETWEEN 0 AND 100),
  CONSTRAINT ck_commission_rule_delivery CHECK (delivery_commission_pct BETWEEN 0 AND 100),
  CONSTRAINT uq_commission_rule UNIQUE NULLS NOT DISTINCT (city_id, effective_from)
);

-- city_id NULL = tabla global; si una ciudad tiene tramos propios, se usan solo esos.
CREATE TABLE delivery_fee_tier (
  id          uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id     uuid           REFERENCES city (id),
  max_km      numeric(5,2)   NOT NULL,
  fee         numeric(12,0)  NOT NULL,
  created_at  timestamptz    NOT NULL DEFAULT now(),
  updated_at  timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT ck_delivery_fee_tier_km  CHECK (max_km > 0),
  CONSTRAINT ck_delivery_fee_tier_fee CHECK (fee >= 0),
  CONSTRAINT uq_delivery_fee_tier UNIQUE NULLS NOT DISTINCT (city_id, max_km)
);

-- Descuentos financiados por Corrientazo con su comisión (no afectan el neto de los proveedores).
CREATE TABLE platform_promotion (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  name                varchar(80)   NOT NULL,
  kind                varchar(10)   NOT NULL,
  percent             numeric(5,2)  NOT NULL,
  active              boolean       NOT NULL DEFAULT true,
  starts_on           date          NOT NULL,
  ends_on             date          NOT NULL,
  created_by_user_id  uuid          REFERENCES app_user (id),
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_platform_promotion_kind    CHECK (kind IN ('FOOD', 'DELIVERY')),
  CONSTRAINT ck_platform_promotion_name    CHECK (char_length(btrim(name)) >= 3),
  CONSTRAINT ck_platform_promotion_percent CHECK (percent > 0 AND percent <= 100),
  CONSTRAINT ck_platform_promotion_dates   CHECK (starts_on <= ends_on)
);
CREATE INDEX ix_platform_promotion_current ON platform_promotion (kind, starts_on, ends_on) WHERE active;

-- =============================================================================
-- 7. COMPRA Y PEDIDOS
-- =============================================================================

-- Una confirmación del carrito. Agrupa los pedidos (uno por restaurante) y el cobro único.
CREATE TABLE checkout (
  id                       uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  uuid         NOT NULL REFERENCES app_user (id),
  payment_method_code      varchar(20)  NOT NULL REFERENCES platform_payment_method (code),
  saved_payment_method_id  uuid         REFERENCES saved_payment_method (id),
  delivery_mode            varchar(10)  NOT NULL,
  requested_for            timestamptz,               -- hora programada (todas las entregas)
  idempotency_key          uuid         NOT NULL,     -- evita doble envío del checkout
  created_at               timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_checkout_id_user      UNIQUE (id, user_id),     -- destino de FK compuesta del pedido
  CONSTRAINT uq_checkout_idempotency  UNIQUE (idempotency_key),
  CONSTRAINT ck_checkout_delivery_mode CHECK (delivery_mode IN ('ASAP', 'SCHEDULED')),
  CONSTRAINT ck_checkout_requested_for CHECK ((delivery_mode = 'SCHEDULED') = (requested_for IS NOT NULL))
);
CREATE INDEX ix_checkout_user ON checkout (user_id, created_at DESC);
CREATE INDEX ix_checkout_saved_payment_method ON checkout (saved_payment_method_id)
  WHERE saved_payment_method_id IS NOT NULL;

CREATE SEQUENCE order_number_seq START WITH 1050;

CREATE TABLE customer_order (
  id                          uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number                varchar(20)    NOT NULL DEFAULT ('COR-' || nextval('order_number_seq')),
  checkout_id                 uuid           NOT NULL,
  customer_id                 uuid           NOT NULL,
  restaurant_id               uuid           NOT NULL REFERENCES restaurant (id),
  status                      varchar(15)    NOT NULL DEFAULT 'PENDING',
  prep_estimate_minutes       smallint       NOT NULL,
  -- Copias financieras inmutables (snapshot al confirmar):
  food_subtotal               numeric(12,0)  NOT NULL,
  delivery_fee                numeric(12,0)  NOT NULL,
  food_commission_pct         numeric(5,2)   NOT NULL,   -- copia de restaurant.service_commission_pct
  delivery_commission_pct     numeric(5,2)   NOT NULL,   -- copia de courier.service_commission_pct (se recalcula al reasignar)
  -- Promociones de Corrientazo aplicadas (máximo una por tipo):
  food_platform_promotion_id      uuid           REFERENCES platform_promotion (id),
  food_discount_amount            numeric(12,0)  NOT NULL DEFAULT 0,
  delivery_platform_promotion_id  uuid           REFERENCES platform_promotion (id),
  delivery_discount_amount        numeric(12,0)  NOT NULL DEFAULT 0,
  -- Derivados calculados por la BD (misma fórmula que el frontend):
  total_amount                numeric(12,0)  GENERATED ALWAYS AS
                                (food_subtotal + delivery_fee - food_discount_amount - delivery_discount_amount) STORED,
  food_commission_amount      numeric(12,0)  GENERATED ALWAYS AS
                                (round(food_subtotal * food_commission_pct / 100)) STORED,
  delivery_commission_amount  numeric(12,0)  GENERATED ALWAYS AS
                                (round(delivery_fee * delivery_commission_pct / 100)) STORED,
  restaurant_net_amount       numeric(12,0)  GENERATED ALWAYS AS
                                (food_subtotal - round(food_subtotal * food_commission_pct / 100)) STORED,
  courier_net_amount          numeric(12,0)  GENERATED ALWAYS AS
                                (delivery_fee - round(delivery_fee * delivery_commission_pct / 100)) STORED,
  stock_released_at           timestamptz,   -- reemplaza reservationsReleased
  finances_posted_at          timestamptz,   -- reemplaza financesPosted
  version                     integer        NOT NULL DEFAULT 1,   -- bloqueo optimista (TypeORM @VersionColumn)
  created_at                  timestamptz    NOT NULL DEFAULT now(),
  updated_at                  timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT uq_customer_order_number   UNIQUE (order_number),
  CONSTRAINT fk_customer_order_checkout FOREIGN KEY (checkout_id, customer_id) REFERENCES checkout (id, user_id),
  CONSTRAINT ck_customer_order_status CHECK (status IN (
    'PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY',
    'DELIVERED', 'NOT_RECEIVED', 'REJECTED', 'CANCELLED')),
  CONSTRAINT ck_customer_order_prep     CHECK (prep_estimate_minutes > 0),
  CONSTRAINT ck_customer_order_amounts  CHECK (food_subtotal >= 0 AND delivery_fee >= 0),
  -- El descuento solo se aplica si la comisión correspondiente lo financia por completo.
  CONSTRAINT ck_customer_order_food_discount CHECK (
    food_discount_amount >= 0
    AND food_discount_amount <= round(food_subtotal * food_commission_pct / 100)
    AND (food_platform_promotion_id IS NULL) = (food_discount_amount = 0)),
  CONSTRAINT ck_customer_order_delivery_discount CHECK (
    delivery_discount_amount >= 0
    AND delivery_discount_amount <= round(delivery_fee * delivery_commission_pct / 100)
    AND (delivery_platform_promotion_id IS NULL) = (delivery_discount_amount = 0)),
  CONSTRAINT ck_customer_order_food_pct     CHECK (food_commission_pct     BETWEEN 0 AND 100),
  CONSTRAINT ck_customer_order_delivery_pct CHECK (delivery_commission_pct BETWEEN 0 AND 100),
  CONSTRAINT ck_customer_order_stock_release CHECK (stock_released_at IS NULL OR status IN ('REJECTED', 'CANCELLED')),
  CONSTRAINT ck_customer_order_finances      CHECK (finances_posted_at IS NULL OR status = 'DELIVERED')
);
CREATE INDEX ix_customer_order_checkout   ON customer_order (checkout_id);
CREATE INDEX ix_customer_order_customer   ON customer_order (customer_id, created_at DESC);
CREATE INDEX ix_customer_order_restaurant ON customer_order (restaurant_id, status, created_at DESC);
CREATE INDEX ix_customer_order_status     ON customer_order (status, created_at DESC);
CREATE INDEX ix_customer_order_food_promo ON customer_order (food_platform_promotion_id)
  WHERE food_platform_promotion_id IS NOT NULL;
CREATE INDEX ix_customer_order_delivery_promo ON customer_order (delivery_platform_promotion_id)
  WHERE delivery_platform_promotion_id IS NOT NULL;
-- Cola FIFO del restaurante: solo pedidos activos.
CREATE INDEX ix_customer_order_restaurant_queue ON customer_order (restaurant_id, created_at)
  WHERE status IN ('PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY');

CREATE TABLE order_item (
  id            uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid           NOT NULL REFERENCES customer_order (id) ON DELETE CASCADE,
  item_type     varchar(12)    NOT NULL,
  product_id    uuid           REFERENCES product (id),
  promotion_id  uuid           REFERENCES promotion (id),   -- promoción aplicada, si la hubo
  item_name     varchar(160)   NOT NULL,                    -- snapshot
  meal_service  varchar(10)    NOT NULL,                    -- snapshot
  unit_price    numeric(12,0)  NOT NULL,                    -- snapshot
  quantity      integer        NOT NULL,
  line_total    numeric(12,0)  GENERATED ALWAYS AS (unit_price * quantity) STORED,
  note          varchar(300)   NOT NULL DEFAULT '',
  CONSTRAINT ck_order_item_type     CHECK (item_type IN ('PRODUCT', 'PROMOTION', 'CUSTOM_MEAL')),
  CONSTRAINT ck_order_item_meal     CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')),
  CONSTRAINT ck_order_item_price    CHECK (unit_price > 0),
  CONSTRAINT ck_order_item_quantity CHECK (quantity > 0),
  CONSTRAINT ck_order_item_kind CHECK (
       (item_type = 'PRODUCT'     AND product_id IS NOT NULL)
    OR (item_type = 'PROMOTION'   AND promotion_id IS NOT NULL AND product_id IS NULL)
    OR (item_type = 'CUSTOM_MEAL' AND product_id IS NULL AND promotion_id IS NULL)
  )
);
CREATE INDEX ix_order_item_order     ON order_item (order_id);
CREATE INDEX ix_order_item_product   ON order_item (product_id)   WHERE product_id IS NOT NULL;
CREATE INDEX ix_order_item_promotion ON order_item (promotion_id) WHERE promotion_id IS NOT NULL;

-- Opciones elegidas de un "menú al gusto", copiadas al confirmar.
CREATE TABLE order_item_option (
  id                     uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id          uuid           NOT NULL REFERENCES order_item (id) ON DELETE CASCADE,
  custom_menu_option_id  uuid           REFERENCES custom_menu_option (id) ON DELETE SET NULL,
  group_name             varchar(40)    NOT NULL,
  option_name            varchar(120)   NOT NULL,
  price                  numeric(12,0)  NOT NULL,
  CONSTRAINT ck_order_item_option_price CHECK (price > 0)
);
CREATE INDEX ix_order_item_option_item   ON order_item_option (order_item_id);
CREATE INDEX ix_order_item_option_option ON order_item_option (custom_menu_option_id)
  WHERE custom_menu_option_id IS NOT NULL;

-- Trazabilidad del pedido (reemplaza history[]). Solo inserción.
CREATE TABLE order_event (
  id             bigint        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id       uuid          NOT NULL REFERENCES customer_order (id),
  event_type     varchar(30)   NOT NULL,
  from_status    varchar(15),
  to_status      varchar(15),
  actor_user_id  uuid          REFERENCES app_user (id),   -- NULL = sistema
  description    varchar(500)  NOT NULL,
  metadata       jsonb         NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_order_event_type CHECK (event_type IN (
    'CREATED', 'STATUS_CHANGED', 'COURIER_ASSIGNED', 'COURIER_UNASSIGNED',
    'ASSIGNMENT_ACCEPTED', 'ASSIGNMENT_REJECTED', 'NAVIGATION_STARTED', 'PICKUP_VERIFIED',
    'DELIVERY_VERIFIED',
    'DELIVERY_FAILED', 'DELIVERY_FAILURE_RESOLVED', 'DELIVERY_REVIEWED',
    'PAYMENT_STATUS_CHANGED', 'PAYOUT_AUTHORIZED', 'PAYOUT_PAID')),
  CONSTRAINT ck_order_event_status_change CHECK (event_type <> 'STATUS_CHANGED' OR to_status IS NOT NULL)
);
CREATE INDEX ix_order_event_order ON order_event (order_id, created_at);
CREATE INDEX ix_order_event_actor ON order_event (actor_user_id) WHERE actor_user_id IS NOT NULL;

-- =============================================================================
-- 8. LOGÍSTICA
-- =============================================================================

CREATE TABLE courier_company (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  name        varchar(120)  NOT NULL,
  tax_id      varchar(20),                     -- NIT
  phone       varchar(20),
  active      boolean       NOT NULL DEFAULT true,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  updated_at  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT uq_courier_company_name UNIQUE (name)
);
CREATE UNIQUE INDEX uq_courier_company_tax_id ON courier_company (tax_id) WHERE tax_id IS NOT NULL;

CREATE TABLE courier (
  id                   uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid          NOT NULL,
  user_role            varchar(20)   NOT NULL DEFAULT 'COURIER',
  company_id           uuid          REFERENCES courier_company (id),   -- NULL = independiente
  city_id              uuid          NOT NULL REFERENCES city (id),
  phone                varchar(20)   NOT NULL,
  vehicle_type         varchar(15),
  vehicle_plate        varchar(10),
  available            boolean       NOT NULL DEFAULT false,
  service_commission_pct numeric(5,2) NOT NULL,     -- comisión de Corrientazo sobre el domicilio
  -- Última posición GPS compartida (sin historial). Se borra al entregar o al dejar de compartir;
  -- el servicio no la muestra si tiene más de 15 minutos.
  current_latitude     numeric(9,6),
  current_longitude    numeric(9,6),
  location_accuracy_m  numeric(7,1),
  location_updated_at  timestamptz,
  created_at           timestamptz   NOT NULL DEFAULT now(),
  updated_at           timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT uq_courier_user       UNIQUE (user_id),
  CONSTRAINT ck_courier_commission CHECK (service_commission_pct BETWEEN 0 AND 100),
  CONSTRAINT ck_courier_location_fields CHECK (
    (current_latitude IS NULL) = (location_updated_at IS NULL)
    AND (location_accuracy_m IS NULL OR (current_latitude IS NOT NULL AND location_accuracy_m >= 0))),
  CONSTRAINT fk_courier_user       FOREIGN KEY (user_id, user_role) REFERENCES app_user (id, role),
  CONSTRAINT ck_courier_user_role  CHECK (user_role = 'COURIER'),
  CONSTRAINT ck_courier_vehicle    CHECK (vehicle_type IS NULL OR vehicle_type IN ('MOTORCYCLE', 'BICYCLE', 'CAR')),
  CONSTRAINT ck_courier_location   CHECK ((current_latitude IS NULL) = (current_longitude IS NULL))
);
CREATE INDEX ix_courier_dispatch ON courier (city_id) WHERE available;
CREATE INDEX ix_courier_company  ON courier (company_id) WHERE company_id IS NOT NULL;

CREATE TABLE courier_incident (
  id                   uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id           uuid           NOT NULL REFERENCES courier (id),
  incident_type        varchar(20)    NOT NULL,
  note                 varchar(1000)  NOT NULL,
  reported_at          timestamptz    NOT NULL DEFAULT now(),
  resolved_at          timestamptz,
  resolved_by_user_id  uuid           REFERENCES app_user (id),
  CONSTRAINT ck_courier_incident_type CHECK (incident_type IN (
    'VEHICLE_BREAKDOWN', 'ACCIDENT', 'HEALTH', 'PERSONAL_EMERGENCY', 'APP_PROBLEM', 'OTHER')),
  CONSTRAINT ck_courier_incident_note     CHECK (char_length(btrim(note)) >= 5),
  CONSTRAINT ck_courier_incident_resolved CHECK ((resolved_at IS NULL) = (resolved_by_user_id IS NULL)),
  CONSTRAINT ck_courier_incident_dates    CHECK (resolved_at IS NULL OR resolved_at >= reported_at)
);
-- Una sola novedad abierta por domiciliario.
CREATE UNIQUE INDEX uq_courier_incident_open ON courier_incident (courier_id) WHERE resolved_at IS NULL;
CREATE INDEX ix_courier_incident_courier ON courier_incident (courier_id, reported_at DESC);

-- Entrega: 1:1 con el pedido. Contiene el destino copiado del checkout.
CREATE TABLE delivery (
  order_id                     uuid           PRIMARY KEY REFERENCES customer_order (id),
  courier_id                   uuid           REFERENCES courier (id),
  assignment_status            varchar(12)    NOT NULL DEFAULT 'UNASSIGNED',
  assigned_at                  timestamptz,
  accepted_at                  timestamptz,
  -- Verificación por QR: el restaurante muestra pickup_qr_token (se genera al pasar a READY) y el
  -- domiciliario lo escanea; luego el cliente muestra delivery_qr_token. Tokens aleatorios de 160 bits.
  pickup_qr_token              char(40),
  delivery_qr_token            char(40),
  picked_up_at                 timestamptz,   -- recogida verificada con el QR del restaurante
  delivered_at                 timestamptz,   -- entrega verificada con el QR del cliente
  reviewed_at                  timestamptz,   -- entrega corroborada por superadministración
  reviewed_by_user_id          uuid           REFERENCES app_user (id),
  city_id                      uuid           NOT NULL REFERENCES city (id),
  address_label                varchar(60)    NOT NULL,
  address_line                 varchar(200)   NOT NULL,
  sector                       varchar(120)   NOT NULL,
  reference                    varchar(300)   NOT NULL DEFAULT '',
  latitude                     numeric(9,6),
  longitude                    numeric(9,6),
  -- Copia del detalle de vivienda de la dirección (la ven el cliente y el domiciliario).
  housing_type                 varchar(12),
  complex_name                 varchar(120),
  tower                        varchar(30),
  apartment                    varchar(30),
  gate_instructions            varchar(300),
  distance_km                  numeric(6,2)   NOT NULL,
  failure_reason               varchar(20),
  failed_at                    timestamptz,
  failure_resolution_note      varchar(1000),
  failure_resolved_at          timestamptz,
  failure_resolved_by_user_id  uuid           REFERENCES app_user (id),
  created_at                   timestamptz    NOT NULL DEFAULT now(),
  updated_at                   timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT ck_delivery_assignment_status CHECK (assignment_status IN ('UNASSIGNED', 'ASSIGNED', 'ACCEPTED')),
  CONSTRAINT ck_delivery_assignment        CHECK ((assignment_status = 'UNASSIGNED') = (courier_id IS NULL)),
  CONSTRAINT ck_delivery_accepted          CHECK (assignment_status <> 'ACCEPTED' OR accepted_at IS NOT NULL),
  CONSTRAINT ck_delivery_qr_format         CHECK (pickup_qr_token ~ '^[0-9a-f]{40}$'
                                                  AND delivery_qr_token ~ '^[0-9a-f]{40}$'),
  CONSTRAINT ck_delivery_pickup            CHECK (picked_up_at IS NULL
                                                  OR (assignment_status = 'ACCEPTED' AND pickup_qr_token IS NOT NULL
                                                      AND delivery_qr_token IS NOT NULL)),
  CONSTRAINT ck_delivery_delivered         CHECK (delivered_at IS NULL OR picked_up_at IS NOT NULL),
  CONSTRAINT ck_delivery_reviewed          CHECK (reviewed_at IS NULL OR delivered_at IS NOT NULL),
  CONSTRAINT ck_delivery_reviewer          CHECK ((reviewed_at IS NULL) = (reviewed_by_user_id IS NULL)),
  CONSTRAINT ck_delivery_coords            CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT ck_delivery_housing_type      CHECK (housing_type IS NULL
    OR housing_type IN ('HOUSE', 'APARTMENT', 'COMPLEX', 'OFFICE')),
  CONSTRAINT ck_delivery_distance          CHECK (distance_km >= 0),
  CONSTRAINT ck_delivery_failure_reason    CHECK (failure_reason IS NULL OR failure_reason IN (
    'NO_RESPONSE', 'REFUSED', 'WRONG_ADDRESS', 'UNREACHABLE')),
  CONSTRAINT ck_delivery_failure           CHECK ((failure_reason IS NULL) = (failed_at IS NULL)),
  CONSTRAINT ck_delivery_failure_resolved  CHECK (failure_resolved_at IS NULL OR failed_at IS NOT NULL),
  CONSTRAINT ck_delivery_failure_resolver  CHECK ((failure_resolved_at IS NULL) = (failure_resolved_by_user_id IS NULL))
);
CREATE INDEX ix_delivery_courier ON delivery (courier_id, assignment_status) WHERE courier_id IS NOT NULL;
CREATE INDEX ix_delivery_open_failures ON delivery (failed_at)
  WHERE failed_at IS NOT NULL AND failure_resolved_at IS NULL;

-- Rechazos de una asignación (D-5, decidido 2026-12-30): el domiciliario asignado que aún no
-- acepta puede rechazar con un motivo; el sistema reasigna al siguiente disponible excluyendo a
-- todos los que ya rechazaron ese pedido. Solo inserción: es la constancia de quién, cuándo y por qué.
CREATE TABLE delivery_assignment_rejection (
  id           uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid          NOT NULL REFERENCES delivery (order_id),
  courier_id   uuid          NOT NULL REFERENCES courier (id),
  reason       varchar(300)  NOT NULL,
  rejected_at  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_delivery_assignment_rejection_reason CHECK (char_length(btrim(reason)) >= 3)
);
CREATE INDEX ix_delivery_assignment_rejection_order   ON delivery_assignment_rejection (order_id, rejected_at);
CREATE INDEX ix_delivery_assignment_rejection_courier ON delivery_assignment_rejection (courier_id, rejected_at DESC);

-- Contacto durante la entrega (Fase 11, bloque B; ADR-27). El chat se habilita al verificar la
-- recogida y queda en solo lectura al cerrar el pedido; solo el cliente y el domiciliario asignado
-- ahora. Mensajes de solo inserción; el id creciente sirve de cursor para el sondeo.
CREATE TABLE order_chat_message (
  id              bigserial     PRIMARY KEY,
  order_id        uuid          NOT NULL REFERENCES customer_order (id),
  author_user_id  uuid          NOT NULL REFERENCES app_user (id),
  author_role     varchar(20)   NOT NULL,
  quick_reply     varchar(30),             -- código del mensaje rápido; NULL = texto libre
  body            varchar(500)  NOT NULL,  -- texto mostrado
  created_at      timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_order_chat_message_role CHECK (author_role IN ('CUSTOMER', 'COURIER')),
  CONSTRAINT ck_order_chat_message_body CHECK (char_length(btrim(body)) >= 1)
);
CREATE INDEX ix_order_chat_message_order ON order_chat_message (order_id, id);

-- Hasta qué mensaje leyó cada participante (no leídos = del otro con id mayor).
CREATE TABLE order_chat_read (
  order_id              uuid         NOT NULL REFERENCES customer_order (id),
  user_id               uuid         NOT NULL REFERENCES app_user (id),
  last_read_message_id  bigint       NOT NULL,
  updated_at            timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, user_id)
);

-- "Llamar al cliente": constancia de quién y cuándo (la usará el caso de entrega fallida, bloque C).
CREATE TABLE delivery_call_attempt (
  id            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid         NOT NULL REFERENCES delivery (order_id),
  courier_id    uuid         NOT NULL REFERENCES courier (id),
  attempted_at  timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_delivery_call_attempt_order ON delivery_call_attempt (order_id, attempted_at);

-- =============================================================================
-- 9. PAGOS
-- =============================================================================

-- Estado de cobro por concepto (comida / domicilio) de cada pedido. El monto se deriva del pedido.
CREATE TABLE order_payment (
  id                         uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id                   uuid         NOT NULL REFERENCES customer_order (id),
  concept                    varchar(10)  NOT NULL,
  status                     varchar(10)  NOT NULL DEFAULT 'PENDING',
  status_changed_at          timestamptz,
  status_changed_by_user_id  uuid         REFERENCES app_user (id),   -- NULL = sistema / pasarela
  created_at                 timestamptz  NOT NULL DEFAULT now(),
  updated_at                 timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_order_payment_concept CHECK (concept IN ('FOOD', 'DELIVERY')),
  CONSTRAINT ck_order_payment_status  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REFUNDED')),
  CONSTRAINT uq_order_payment         UNIQUE (order_id, concept)
);
CREATE INDEX ix_order_payment_pending ON order_payment (created_at) WHERE status = 'PENDING';

-- Interacción con la pasarela: cobros y reembolsos (decisión 8).
CREATE TABLE payment_transaction (
  id                       uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id              uuid           NOT NULL REFERENCES checkout (id),
  order_id                 uuid           REFERENCES customer_order (id),   -- reembolso parcial de un pedido
  saved_payment_method_id  uuid           REFERENCES saved_payment_method (id),
  transaction_type         varchar(10)    NOT NULL,
  gateway                  varchar(30)    NOT NULL,
  gateway_reference        varchar(120),
  idempotency_key          uuid           NOT NULL,
  amount                   numeric(12,0)  NOT NULL,
  currency                 char(3)        NOT NULL DEFAULT 'COP',
  status                   varchar(10)    NOT NULL DEFAULT 'PENDING',
  status_detail            varchar(300),
  gateway_payload          jsonb,          -- respuesta cruda SIN datos de tarjeta
  -- Corroboración manual en el dashboard de Wompi (prototipo actual). NULL = confirmada por webhook.
  confirmed_by_user_id     uuid           REFERENCES app_user (id),
  confirmed_at             timestamptz,
  created_at               timestamptz    NOT NULL DEFAULT now(),
  updated_at               timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT ck_payment_transaction_type     CHECK (transaction_type IN ('CHARGE', 'REFUND')),
  CONSTRAINT ck_payment_transaction_status   CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'VOIDED', 'ERROR')),
  CONSTRAINT ck_payment_transaction_amount   CHECK (amount > 0),
  CONSTRAINT ck_payment_transaction_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT uq_payment_transaction_idempotency UNIQUE (idempotency_key),
  CONSTRAINT ck_payment_transaction_confirmed CHECK (confirmed_by_user_id IS NULL OR confirmed_at IS NOT NULL)
);
CREATE UNIQUE INDEX uq_payment_transaction_gateway_ref
  ON payment_transaction (gateway, gateway_reference) WHERE gateway_reference IS NOT NULL;
CREATE INDEX ix_payment_transaction_checkout ON payment_transaction (checkout_id);
CREATE INDEX ix_payment_transaction_order    ON payment_transaction (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX ix_payment_transaction_pending  ON payment_transaction (created_at) WHERE status = 'PENDING';

-- Cuenta vinculada donde un proveedor recibe su dinero (decisión 5). Los datos bancarios viven en
-- Wompi (beneficiario de "Pagos a terceros"); aquí solo la referencia y una descripción enmascarada.
CREATE TABLE payout_account (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id       uuid          REFERENCES restaurant (id),
  courier_id          uuid          REFERENCES courier (id),
  beneficiary_label   varchar(120)  NOT NULL,   -- nombre o referencia del beneficiario en Wompi
  destination_masked  varchar(60)   NOT NULL,   -- p. ej. "Bancolombia ••••1234"
  active              boolean       NOT NULL DEFAULT true,
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ck_payout_account_owner  CHECK (num_nonnulls(restaurant_id, courier_id) = 1),
  CONSTRAINT ck_payout_account_label  CHECK (char_length(btrim(beneficiary_label)) > 0),
  CONSTRAINT ck_payout_account_masked CHECK (destination_masked ~ '[•*]')   -- nunca el número completo
);
-- Una cuenta activa por proveedor; las anteriores se conservan inactivas.
CREATE UNIQUE INDEX uq_payout_account_active_restaurant
  ON payout_account (restaurant_id) WHERE active AND restaurant_id IS NOT NULL;
CREATE UNIQUE INDEX uq_payout_account_active_courier
  ON payout_account (courier_id) WHERE active AND courier_id IS NOT NULL;
CREATE INDEX ix_payout_account_restaurant ON payout_account (restaurant_id) WHERE restaurant_id IS NOT NULL;
CREATE INDEX ix_payout_account_courier    ON payout_account (courier_id)    WHERE courier_id IS NOT NULL;

-- Liquidación por pedido a cada proveedor: autorización en Corrientazo y luego registro del pago
-- hecho en Wompi. Guarda copia de la cuenta, el monto y la comisión autorizados.
CREATE TABLE provider_payout (
  id                     uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id               uuid           NOT NULL REFERENCES customer_order (id),
  beneficiary_type       varchar(10)    NOT NULL,
  payout_account_id      uuid           NOT NULL REFERENCES payout_account (id),
  beneficiary_label      varchar(120)   NOT NULL,   -- snapshot
  destination_masked     varchar(60)    NOT NULL,   -- snapshot
  amount                 numeric(12,0)  NOT NULL,   -- neto del proveedor en el pedido
  commission_pct         numeric(5,2)   NOT NULL,
  commission_amount      numeric(12,0)  NOT NULL,
  authorized_at          timestamptz    NOT NULL DEFAULT now(),
  authorized_by_user_id  uuid           NOT NULL REFERENCES app_user (id),
  wompi_reference        varchar(120),
  paid_at                timestamptz,
  paid_by_user_id        uuid           REFERENCES app_user (id),
  created_at             timestamptz    NOT NULL DEFAULT now(),
  updated_at             timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT uq_provider_payout_order  UNIQUE (order_id, beneficiary_type),   -- un pago por proveedor y pedido
  CONSTRAINT ck_provider_payout_type   CHECK (beneficiary_type IN ('RESTAURANT', 'COURIER')),
  CONSTRAINT ck_provider_payout_amount CHECK (amount > 0 AND commission_amount >= 0),
  CONSTRAINT ck_provider_payout_pct    CHECK (commission_pct BETWEEN 0 AND 100),
  CONSTRAINT ck_provider_payout_paid   CHECK ((paid_at IS NULL) = (wompi_reference IS NULL)
                                              AND (paid_at IS NULL) = (paid_by_user_id IS NULL)),
  CONSTRAINT ck_provider_payout_dates  CHECK (paid_at IS NULL OR paid_at >= authorized_at)
);
-- Una referencia de Wompi no puede registrarse para dos pagos.
CREATE UNIQUE INDEX uq_provider_payout_wompi_ref ON provider_payout (lower(wompi_reference))
  WHERE wompi_reference IS NOT NULL;
CREATE INDEX ix_provider_payout_account ON provider_payout (payout_account_id);
CREATE INDEX ix_provider_payout_pending ON provider_payout (authorized_at) WHERE paid_at IS NULL;

-- =============================================================================
-- 10. REPUTACIÓN
-- =============================================================================

CREATE TABLE review (
  id                    uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              uuid           NOT NULL REFERENCES customer_order (id),
  food_rating           smallint       NOT NULL,
  delivery_rating       smallint       NOT NULL,
  comment               varchar(2000)  NOT NULL,
  recommendations       varchar(300),
  restaurant_response   varchar(2000),
  responded_at          timestamptz,
  reported_at           timestamptz,               -- reportada por el restaurante
  hidden                boolean        NOT NULL DEFAULT false,
  moderated_at          timestamptz,
  moderated_by_user_id  uuid           REFERENCES app_user (id),
  created_at            timestamptz    NOT NULL DEFAULT now(),
  updated_at            timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT uq_review_order          UNIQUE (order_id),     -- una reseña por pedido
  CONSTRAINT ck_review_food_rating    CHECK (food_rating     BETWEEN 1 AND 5),
  CONSTRAINT ck_review_delivery_rating CHECK (delivery_rating BETWEEN 1 AND 5),
  CONSTRAINT ck_review_comment        CHECK (char_length(btrim(comment)) > 0),
  CONSTRAINT ck_review_response       CHECK ((restaurant_response IS NULL) = (responded_at IS NULL)),
  CONSTRAINT ck_review_moderation     CHECK ((moderated_at IS NULL) = (moderated_by_user_id IS NULL))
);
CREATE INDEX ix_review_reported ON review (reported_at) WHERE reported_at IS NOT NULL AND moderated_at IS NULL;

CREATE TABLE review_photo (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id     uuid          NOT NULL REFERENCES review (id) ON DELETE CASCADE,
  sort_order    smallint      NOT NULL,
  storage_key   varchar(300)  NOT NULL,        -- ruta en el almacenamiento de objetos (S3/GCS)
  content_type  varchar(20)   NOT NULL,
  size_bytes    integer       NOT NULL,
  created_at    timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT uq_review_photo_order  UNIQUE (review_id, sort_order),
  CONSTRAINT ck_review_photo_order  CHECK (sort_order BETWEEN 1 AND 3),      -- máximo 3 fotos
  CONSTRAINT ck_review_photo_type   CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT ck_review_photo_size   CHECK (size_bytes > 0 AND size_bytes <= 8388608)  -- 8 MB
);

-- =============================================================================
-- 11. NOTIFICACIONES
-- =============================================================================

CREATE TABLE notification (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid          NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  order_id    uuid          REFERENCES customer_order (id),
  message     varchar(500)  NOT NULL,
  read_at     timestamptz,
  created_at  timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_notification_user   ON notification (user_id, created_at DESC);
CREATE INDEX ix_notification_unread ON notification (user_id) WHERE read_at IS NULL;
CREATE INDEX ix_notification_order  ON notification (order_id) WHERE order_id IS NOT NULL;

-- =============================================================================
-- 12. VISTAS
-- =============================================================================

-- Calificación derivada (no se almacena en restaurant).
CREATE VIEW v_restaurant_rating AS
SELECT o.restaurant_id,
       round(avg(r.food_rating), 1)     AS food_rating_avg,
       round(avg(r.delivery_rating), 1) AS delivery_rating_avg,
       count(*)                         AS review_count
FROM review r
JOIN customer_order o ON o.id = r.order_id
WHERE NOT r.hidden
GROUP BY o.restaurant_id;

-- Regla de comisión vigente por ciudad (la propia o, en su defecto, la global).
CREATE VIEW v_current_commission_rule AS
SELECT c.id AS city_id,
       cr.food_commission_pct,
       cr.delivery_commission_pct,
       cr.effective_from
FROM city c
CROSS JOIN LATERAL (
  SELECT r.food_commission_pct, r.delivery_commission_pct, r.effective_from
  FROM commission_rule r
  WHERE (r.city_id = c.id OR r.city_id IS NULL)
    AND r.effective_from <= now()
  ORDER BY (r.city_id IS NULL), r.effective_from DESC
  LIMIT 1
) cr;

-- =============================================================================
-- 13. TRIGGERS DE INTEGRIDAD
-- =============================================================================

-- Un domiciliario con novedad abierta no puede ponerse disponible.
CREATE OR REPLACE FUNCTION fn_courier_availability_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.available AND EXISTS (
       SELECT 1 FROM courier_incident i
       WHERE i.courier_id = NEW.id AND i.resolved_at IS NULL) THEN
    RAISE EXCEPTION 'El domiciliario % tiene una novedad abierta', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_courier_availability_guard
  BEFORE INSERT OR UPDATE OF available ON courier
  FOR EACH ROW EXECUTE FUNCTION fn_courier_availability_guard();

-- Reportar una novedad desconecta al domiciliario.
CREATE OR REPLACE FUNCTION fn_courier_incident_goes_offline() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courier SET available = false WHERE id = NEW.courier_id AND available;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_courier_incident_goes_offline
  AFTER INSERT ON courier_incident
  FOR EACH ROW EXECUTE FUNCTION fn_courier_incident_goes_offline();

-- Tablas de auditoría de solo inserción.
CREATE TRIGGER trg_order_event_immutable
  BEFORE UPDATE OR DELETE ON order_event
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER trg_commission_rule_immutable
  BEFORE UPDATE OR DELETE ON commission_rule
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER trg_delivery_assignment_rejection_immutable
  BEFORE UPDATE OR DELETE ON delivery_assignment_rejection
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER trg_order_chat_message_immutable
  BEFORE UPDATE OR DELETE ON order_chat_message
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER trg_delivery_call_attempt_immutable
  BEFORE UPDATE OR DELETE ON delivery_call_attempt
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();

-- updated_at automático en toda tabla base que tenga esa columna.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb
      ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
    WHERE c.table_schema = current_schema()
      AND c.column_name = 'updated_at'
      AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%1$s_updated_at BEFORE UPDATE ON %1$I
         FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()', t);
  END LOOP;
END $$;

-- =============================================================================
-- 14. DATOS DE REFERENCIA (tomados del frontend)
-- =============================================================================

INSERT INTO city (name, department) VALUES
  ('Armenia',   'Quindío'),
  ('Pereira',   'Risaralda'),
  ('Manizales', 'Caldas');

-- groupsByService (components/restaurant-offers.tsx)
INSERT INTO menu_option_group (meal_service, name, sort_order) VALUES
  ('BREAKFAST', 'Base', 1), ('BREAKFAST', 'Huevos', 2), ('BREAKFAST', 'Proteína', 3),
  ('BREAKFAST', 'Acompañamiento', 4), ('BREAKFAST', 'Fruta', 5), ('BREAKFAST', 'Bebida', 6),
  ('LUNCH', 'Entrada', 1), ('LUNCH', 'Sopa', 2), ('LUNCH', 'Base', 3), ('LUNCH', 'Proteína', 4),
  ('LUNCH', 'Grano', 5), ('LUNCH', 'Acompañamiento', 6), ('LUNCH', 'Ensalada', 7),
  ('LUNCH', 'Bebida', 8), ('LUNCH', 'Postre', 9),
  ('DINNER', 'Entrada', 1), ('DINNER', 'Sopa', 2), ('DINNER', 'Base', 3), ('DINNER', 'Proteína', 4),
  ('DINNER', 'Acompañamiento', 5), ('DINNER', 'Ensalada', 6), ('DINNER', 'Bebida', 7),
  ('DINNER', 'Postre', 8);

-- El checkout recauda solo por Wompi (checkout-experience.tsx). Tarjeta, Nequi, PSE, etc. se
-- eligen dentro de Wompi. Efectivo y transferencia manual quedan disponibles en el catálogo
-- para habilitarse después sin cambiar el esquema.
INSERT INTO platform_payment_method (code, label, channel, sort_order) VALUES
  ('WOMPI', 'Wompi', 'GATEWAY', 1);

-- config.foodCommissionPct / deliveryCommissionPct (regla global)
INSERT INTO commission_rule (city_id, food_commission_pct, delivery_commission_pct, effective_from)
VALUES (NULL, 15.00, 10.00, '2026-01-01T00:00:00-05:00');

-- config.rates (tabla global)
INSERT INTO delivery_fee_tier (city_id, max_km, fee) VALUES
  (NULL, 2, 4000), (NULL, 4, 5000), (NULL, 6, 6000), (NULL, 8, 7000), (NULL, 10, 8000);

COMMIT;
