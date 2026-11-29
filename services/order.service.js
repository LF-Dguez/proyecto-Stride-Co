// Acceso a datos de Order/Customer (MongoDB) para el panel administrativo (F11),
// compartido por los controllers web igual que product.service.js (sección 4.4).
const { Order, Customer } = require('../models/mongo');
const { Product, sequelize } = require('../models/sql');
const inventoryService = require('./inventory.service');

const STATUSES = ['PENDING', 'PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED'];

const CUSTOMER_POPULATE = { path: 'customerId', select: 'phone email addresses' };

function listOrders({ status = '' } = {}) {
  const filter = status ? { status } : {};
  return Order.find(filter).sort({ createdAt: -1 }).populate(CUSTOMER_POPULATE).lean();
}

function listRecent(limit = 5) {
  return Order.find().sort({ createdAt: -1 }).limit(limit).populate(CUSTOMER_POPULATE).lean();
}

// Los items solo guardan productId (Tarea 6): se resuelven los nombres en SQL
// para mostrarlos, sin duplicar esa consulta en cada controller.
async function getOrderDetail(id) {
  const order = await Order.findById(id).populate(CUSTOMER_POPULATE).lean();
  if (!order) return null;

  const ids = [...new Set(order.items.map((item) => item.productId))];
  const products = ids.length ? await Product.findAll({ where: { id: ids } }) : [];
  const nameById = new Map(products.map((p) => [p.id, p.name]));

  return {
    ...order,
    items: order.items.map((item) => ({ ...item, productName: nameById.get(item.productId) || `#${item.productId}` }))
  };
}

// ---------- Inventario ligado al estado del pedido ----------
// El pedido recuerda en inventoryState qué hizo con el inventario; solo actúa sobre lo que
// él mismo apartó (RESERVED), así que no hay dobles liberaciones ni se tocan reservas ajenas.
//   RESERVED + CANCELLED           -> libera lo apartado           (queda NONE)
//   RESERVED + SHIPPED/DELIVERED   -> descuenta stock y reservado  (queda CONSUMED)
// Cancelar algo ya enviado (CONSUMED) no devuelve existencias: eso es una devolución física.
function inventoryEffect(inventoryState, nextStatus) {
  if (inventoryState !== 'RESERVED') return null;
  if (nextStatus === 'CANCELLED') return { type: 'release', state: 'NONE' };
  if (nextStatus === 'SHIPPED' || nextStatus === 'DELIVERED') return { type: 'consume', state: 'CONSUMED' };
  return null;
}

// Los pedidos anteriores solo guardan productId: sin variantId no se sabe qué apartaron.
function inventoryLines(order) {
  return (order.items || [])
    .filter((item) => Number.isInteger(item.variantId))
    .map((item) => ({ variantId: item.variantId, quantity: item.quantity }));
}

// Agrega una entrada a statusHistory (nunca sobrescribe las anteriores, sección 4.9).
// Si el cambio afecta al inventario, el ajuste SQL y el guardado del pedido van en la misma
// transacción: si el pedido no se puede guardar, el inventario no cambia.
async function appendStatusChange(id, { status, note, changedById }) {
  const order = await Order.findById(id);
  if (!order) return null;

  const effect = inventoryEffect(order.inventoryState, status);
  const lines = effect ? inventoryLines(order) : [];

  const save = async () => {
    order.status = status;
    order.statusHistory.push({ status, changedById, note: note || undefined });
    if (effect) order.inventoryState = effect.state;
    await order.save();
  };

  if (!lines.length) {
    await save();
    return order;
  }

  await sequelize.transaction(async (t) => {
    await inventoryService[effect.type](lines, t);
    await save();
  });
  return order;
}

// Un pedido que se borra con unidades apartadas las devuelve al inventario.
// `order` puede ser un documento o un objeto plano (lean) ya eliminado.
async function releaseOrderInventory(order) {
  const effect = inventoryEffect(order.inventoryState, 'CANCELLED');
  const lines = effect ? inventoryLines(order) : [];
  if (!lines.length) return;
  await sequelize.transaction((t) => inventoryService.release(lines, t));
}

// F6: solo los pedidos del cliente ligado a este usuario (orders:read:own).
async function listMine(userId) {
  const customer = await Customer.findOne({ userId }).lean();
  if (!customer) return [];
  return Order.find({ customerId: customer._id }).sort({ createdAt: -1 }).lean();
}

module.exports = { STATUSES, listOrders, listRecent, getOrderDetail, appendStatusChange, releaseOrderInventory, listMine };
