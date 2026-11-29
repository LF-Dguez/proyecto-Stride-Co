// F5: el servidor es la única fuente de verdad para precios, existencias y
// totales (sección 4.9); el navegador solo manda la dirección y el método de
// pago. Reserva inventario por variante y crea el pedido en MongoDB.
const { sequelize } = require('../models/sql');
const { Customer, Order } = require('../models/mongo');
const inventoryService = require('./inventory.service');

const SHIPPING_COST = 150;

// Encuentra (o crea) el Customer ligado a este usuario, agregando la dirección
// nueva si no la tenía ya.
async function findOrCreateCustomer(user, address) {
  let customer = await Customer.findOne({ userId: user.id });
  if (!customer) {
    customer = await Customer.create({ userId: user.id, email: user.email, addresses: [address] });
  } else if (!customer.addresses.some((a) => a.street === address.street && a.postalCode === address.postalCode)) {
    customer.addresses.push(address);
    await customer.save();
  }
  return customer;
}

// lines ya viene resuelto contra la base de datos (cartService.resolveCart); aquí solo se
// descarta lo evidentemente imposible antes de empezar. La comprobación que cuenta es la
// de inventoryService.reserve, que se hace con la fila de inventario bloqueada.
function insufficientStock() {
  const err = new Error('insufficient_stock');
  err.code = 'INSUFFICIENT_STOCK';
  return err;
}

async function placeOrder({ userId, email, lines, address, paymentMethod }) {
  const insufficient = lines.filter((l) => !l.missing && l.quantity > l.available);
  if (!lines.length || lines.some((l) => l.missing) || insufficient.length) throw insufficientStock();

  const customer = await findOrCreateCustomer({ id: userId, email }, address);

  // Reserva (PostgreSQL) y pedido (MongoDB) van juntos: si falla la creación del pedido,
  // la transacción SQL se deshace sola y no queda stock apartado sin pedido. Si fallara el
  // commit DESPUÉS de crear el pedido, se borra el pedido para no dejarlo sin reserva.
  let order;
  try {
    await sequelize.transaction(async (t) => {
      await inventoryService.reserve(lines, t);

      order = await Order.create({
        customerId: customer._id,
        status: 'PENDING',
        inventoryState: 'RESERVED',
        paymentMethod,
        shippingAddress: address,
        items: lines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          quantity: l.quantity,
          unitPrice: l.price
        })),
        statusHistory: [{ status: 'PENDING', changedById: userId, note: 'Orden creada por el cliente' }],
        totals: { shipping: SHIPPING_COST }
      });
    });
  } catch (err) {
    if (order) {
      await Order.deleteOne({ _id: order._id }).catch((cleanupErr) => {
        console.error(`No se pudo borrar el pedido ${order._id} tras fallar la reserva:`, cleanupErr);
      });
    }
    throw err;
  }

  return order;
}

module.exports = { placeOrder, findOrCreateCustomer, SHIPPING_COST };
