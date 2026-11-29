// Indicadores del dashboard del panel (F7). Viven en un servicio, igual que el
// resto de las consultas, para que el controller web no consulte los modelos.
const { Product, ProductVariant, Inventory } = require('../models/sql');
const { Order } = require('../models/mongo');

async function getStats() {
  const [productCount, variantCount, stockUnits, orderCount] = await Promise.all([
    Product.count({ where: { active: true } }),
    ProductVariant.count(),
    Inventory.sum('stock'),
    Order.countDocuments()
  ]);
  return { productCount, variantCount, stockUnits: stockUnits || 0, orderCount };
}

module.exports = { getStats };
