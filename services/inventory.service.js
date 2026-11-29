// Acceso a datos de Inventory compartido por la API (/api/inventory) y el panel
// (F10), igual que product.service.js (sección 4.4).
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

function getById(id) {
  return Inventory.findByPk(id, { include });
}

function findRecord(id) {
  return Inventory.findByPk(id);
}

function createRecord(fields) {
  return Inventory.create(fields);
}

function applyChanges(record, fields) {
  return record.update(fields);
}

async function deleteRecord(id) {
  const record = await Inventory.findByPk(id);
  if (!record) return null;
  await record.destroy();
  return record;
}

module.exports = { listAll, adjust, getById, findRecord, createRecord, applyChanges, deleteRecord };
