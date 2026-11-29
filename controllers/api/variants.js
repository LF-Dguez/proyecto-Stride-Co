const createError = require('http-errors');
const variantService = require('../../services/variant.service');
const { parseId, pickFields, toHttpError } = require('../../utils/sequelizeHelpers');

const EDITABLE_FIELDS = ['product_id', 'sku', 'color', 'size', 'active'];

// Las consultas viven en services/variant.service.js, el mismo servicio que usa
// el panel (F9): la API y la web no duplican el acceso a datos.

exports.getAll = async (req, res, next) => {
  try {
    // Incluye el producto y el inventario de cada variante
    const variants = await variantService.listAll();
    res.status(200).json({ message: req.__('variants.listed'), data: variants });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.getById = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const variant = await variantService.getById(id);
    if (!variant) throw createError(404, req.__('variants.notFound'));
    res.status(200).json({ message: req.__('variants.found', String(id)), data: variant });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.create = async (req, res, next) => {
  try {
    // En la API el inventario se registra aparte con POST /api/inventory
    const variant = await variantService.createVariant(pickFields(req.body, EDITABLE_FIELDS), { withInventory: false });
    res.status(201).json({ message: req.__('variants.created'), data: variant });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.update = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const variant = await variantService.findRecord(id);
    if (!variant) throw createError(404, req.__('variants.notFound'));

    const changes = pickFields(req.body, EDITABLE_FIELDS);
    if (Object.keys(changes).length === 0) throw createError(400, req.__('common.noValidFields'));

    await variantService.applyChanges(variant, changes);
    res.status(200).json({ message: req.__('variants.updated', String(id)), data: variant });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.delete = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const variant = await variantService.deleteVariant(id);
    if (!variant) throw createError(404, req.__('variants.notFound'));
    res.status(200).json({ message: req.__('variants.deleted', String(id)), data: null });
  } catch (err) {
    next(toHttpError(err, req));
  }
};
