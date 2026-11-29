// Totales de una orden (models/mongo/Order.js): los calcula el modelo, no el cliente.
// validate() no necesita conexión a MongoDB.
const Order = require('../models/mongo/Order');

const CUSTOMER_ID = '65b000000000000000000001';

function build(totals = {}, items = [{ productId: 1, quantity: 2, unitPrice: 100 }]) {
  return new Order({ customerId: CUSTOMER_ID, items, totals });
}

describe('Order: totales', () => {
  it('subtotal y total salen de los items aunque el cliente mande otros valores', async () => {
    const order = build({ subtotal: 1, total: 1, shipping: 50, discount: 20 });
    await order.validate();
    expect(order.totals.subtotal).toBe(200);
    expect(order.totals.total).toBe(230); // 200 + 50 - 20
  });

  it('un descuento igual al subtotal más el envío es válido (total 0)', async () => {
    const order = build({ shipping: 50, discount: 250 });
    await expect(order.validate()).resolves.toBeUndefined();
    expect(order.totals.total).toBe(0);
  });

  it('un descuento mayor que el subtotal más el envío es inválido (evita totales negativos)', async () => {
    const order = build({ shipping: 50, discount: 251 });
    await expect(order.validate()).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('el descuento no puede ser negativo', async () => {
    const order = build({ discount: -10 });
    await expect(order.validate()).rejects.toMatchObject({ name: 'ValidationError' });
  });
});
