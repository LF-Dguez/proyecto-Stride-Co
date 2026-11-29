// Acceso a datos de Inventory para el panel (F10), compartido por los
// controllers web igual que product.service.js (sección 4.4).
const { Inventory, ProductVariant, Product } = require('../models/sql');

const include = [{
  model: ProductVariant,
  as: 'variant',
  include: [{ model: Product, as: 'product' }]
}];

function listAll() {
  return Inventory.findAll({ include, order: [['id', 'ASC']] });
}

// 0 <= reserved <= stock se valida en el controller antes de llamar aquí
// (sección 4.9: las reglas de negocio son responsabilidad del servidor).
async function adjust(variantId, { stock, reserved }) {
  const inventory = await Inventory.findOne({ where: { variant_id: variantId } });
  if (!inventory) return null;
  return inventory.update({ stock, reserved });
}

// ---------- Reserva, liberación y descuento de existencias ----------
// Las tres operaciones reciben la transacción `t` de Sequelize: el llamador decide cuándo
// se confirma (commit) o se deshace (rollback), de modo que el inventario y el pedido
// queden consistentes. Cada fila de inventario se bloquea (SELECT ... FOR UPDATE) antes
// de leerla, así dos compras simultáneas de la última unidad no pasan las dos.

function insufficientStock() {
  const err = new Error('insufficient_stock');
  err.code = 'INSUFFICIENT_STOCK';
  return err;
}

// Suma las cantidades de una misma variante y ordena por variantId: bloquear siempre en
// el mismo orden evita interbloqueos (deadlocks) entre transacciones concurrentes.
function groupByVariant(lines) {
  const totals = new Map();
  lines.forEach(({ variantId, quantity }) => {
    if (!Number.isInteger(variantId) || !Number.isInteger(quantity) || quantity < 1) {
      throw new TypeError('variantId y quantity deben ser enteros positivos');
    }
    totals.set(variantId, (totals.get(variantId) || 0) + quantity);
  });
  return [...totals].sort((a, b) => a[0] - b[0]);
}

function lockInventory(variantId, t) {
  return Inventory.findOne({ where: { variant_id: variantId }, transaction: t, lock: t.LOCK.UPDATE });
}

// Aparta unidades (reserved += cantidad). Falla con INSUFFICIENT_STOCK si, YA con la fila
// bloqueada, no alcanza el disponible (stock - reserved): es la comprobación que cuenta.
async function reserve(lines, t) {
  for (const [variantId, quantity] of groupByVariant(lines)) {
    const inventory = await lockInventory(variantId, t);
    if (!inventory || inventory.stock - inventory.reserved < quantity) throw insufficientStock();
    await inventory.update({ reserved: inventory.reserved + quantity }, { transaction: t });
  }
}

// Devuelve unidades apartadas (reserved -= cantidad), nunca por debajo de 0.
async function release(lines, t) {
  for (const [variantId, quantity] of groupByVariant(lines)) {
    const inventory = await lockInventory(variantId, t);
    if (!inventory) continue;
    await inventory.update({ reserved: Math.max(0, inventory.reserved - quantity) }, { transaction: t });
  }
}

// El pedido sale del almacén: lo apartado se convierte en descuento real de existencias.
async function consume(lines, t) {
  for (const [variantId, quantity] of groupByVariant(lines)) {
    const inventory = await lockInventory(variantId, t);
    if (!inventory) continue;
    await inventory.update({
      stock: Math.max(0, inventory.stock - quantity),
      reserved: Math.max(0, inventory.reserved - quantity)
    }, { transaction: t });
  }
}

module.exports = { listAll, adjust, reserve, release, consume };
