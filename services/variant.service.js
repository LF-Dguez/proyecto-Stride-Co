// Acceso a datos de ProductVariant compartido por la API (/api/variants) y el
// panel (F9), igual que product.service.js (sección 4.4).
// La API recibe el inventario aparte (POST /api/inventory), por eso solo el panel
// crea el inventario en 0/0 junto con la variante (opción withInventory).
const { ProductVariant, Product, Inventory } = require('../models/sql');

const include = [
  { model: Product, as: 'product' },
  { model: Inventory, as: 'inventory' }
];

function listAll() {
  return ProductVariant.findAll({ include, order: [['id', 'ASC']] });
}

function getById(id) {
  return ProductVariant.findByPk(id, { include });
}

// En el panel cada variante nueva trae su propio registro de inventario en 0/0:
// F10 ajusta existencias y reservadas después, nunca los crea.
async function createVariant(fields, { withInventory = true } = {}) {
  const variant = await ProductVariant.create(fields);
  if (withInventory) await Inventory.create({ variant_id: variant.id, stock: 0, reserved: 0 });
  return variant;
}

// Sin includes: para actualizar o eliminar se carga solo el registro
function findRecord(id) {
  return ProductVariant.findByPk(id);
}

function applyChanges(variant, fields) {
  return variant.update(fields);
}

async function deleteVariant(id) {
  const variant = await ProductVariant.findByPk(id);
  if (!variant) return null;
  await variant.destroy();
  return variant;
}

async function updateVariant(id, fields) {
  const variant = await ProductVariant.findByPk(id);
  if (!variant) return null;
  return variant.update(fields);
}

module.exports = { listAll, getById, createVariant, updateVariant, findRecord, applyChanges, deleteVariant };
