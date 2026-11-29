const createError = require('http-errors');
const productService = require('../../services/product.service');
const { parseId, pickFields, toHttpError } = require('../../utils/sequelizeHelpers');

const EDITABLE_FIELDS = ['category_id', 'name', 'brand', 'price', 'active'];

// Las consultas viven en services/product.service.js, el mismo servicio que usan
// las vistas SSR (F2, F3 y F8): la API y la web no duplican el acceso a datos.

exports.getAll = async (req, res, next) => {
  try {
    // Incluye las variantes de cada producto y el stock de cada variante
    const products = await productService.listWithVariants();
    res.status(200).json({ message: req.__('products.listed'), data: products });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.getById = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const product = await productService.getByIdWithVariants(id);
    if (!product) throw createError(404, req.__('products.notFound'));
    res.status(200).json({ message: req.__('products.found', String(id)), data: product });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.create = async (req, res, next) => {
  try {
    const product = await productService.createProduct(pickFields(req.body, EDITABLE_FIELDS));
    res.status(201).json({ message: req.__('products.created'), data: product });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.update = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const product = await productService.getById(id);
    if (!product) throw createError(404, req.__('products.notFound'));

    const changes = pickFields(req.body, EDITABLE_FIELDS);
    if (Object.keys(changes).length === 0) throw createError(400, req.__('common.noValidFields'));

    await productService.applyChanges(product, changes);
    res.status(200).json({ message: req.__('products.updated', String(id)), data: product });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.delete = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const product = await productService.deleteProduct(id);
    if (!product) throw createError(404, req.__('products.notFound'));
    res.status(200).json({ message: req.__('products.deleted', String(id)), data: null });
  } catch (err) {
    next(toHttpError(err, req));
  }
};
