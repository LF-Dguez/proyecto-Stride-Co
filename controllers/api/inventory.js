const createError = require('http-errors');
const inventoryService = require('../../services/inventory.service');
const { parseId, pickFields, toHttpError } = require('../../utils/sequelizeHelpers');

const EDITABLE_FIELDS = ['variant_id', 'stock'];

// Las consultas viven en services/inventory.service.js, el mismo servicio que usa
// el panel (F10): la API y la web no duplican el acceso a datos.

exports.getAll = async (req, res, next) => {
  try {
    const inventory = await inventoryService.listAll();
    res.status(200).json({ message: req.__('inventory.listed'), data: inventory });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.getById = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const record = await inventoryService.getById(id);
    if (!record) throw createError(404, req.__('inventory.notFound'));
    res.status(200).json({ message: req.__('inventory.found', String(id)), data: record });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.create = async (req, res, next) => {
  try {
    const record = await inventoryService.createRecord(pickFields(req.body, EDITABLE_FIELDS));
    res.status(201).json({ message: req.__('inventory.created'), data: record });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.update = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const record = await inventoryService.findRecord(id);
    if (!record) throw createError(404, req.__('inventory.notFound'));

    const changes = pickFields(req.body, EDITABLE_FIELDS);
    if (Object.keys(changes).length === 0) throw createError(400, req.__('common.noValidFields'));

    // El modelo valida stock >= 0: un stock negativo responde 400
    await inventoryService.applyChanges(record, changes);
    res.status(200).json({ message: req.__('inventory.updated', String(id)), data: record });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.delete = async (req, res, next) => {
  try {
    const id = parseId(req.params.id, req);
    const record = await inventoryService.deleteRecord(id);
    if (!record) throw createError(404, req.__('inventory.notFound'));
    res.status(200).json({ message: req.__('inventory.deleted', String(id)), data: null });
  } catch (err) {
    next(toHttpError(err, req));
  }
};
