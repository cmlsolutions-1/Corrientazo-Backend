/**
 * Reseñas que cuentan para un producto: las de pedidos que lo incluyen, directo o por su promoción
 * enlazada, como `ProductDetail` del frontend (hallazgo 22: la reseña califica el pedido entero; se
 * mantiene así y se documenta). `review` debe tener el alias `r`; el producto es el parámetro dado.
 */
export const reviewIncludesProduct = (param: string): string =>
  `EXISTS (SELECT 1 FROM order_item oi
           LEFT JOIN promotion pr ON pr.id = oi.promotion_id
           WHERE oi.order_id = r.order_id AND (oi.product_id = ${param} OR pr.product_id = ${param}))`
