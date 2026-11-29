const createError = require('http-errors');
const { Order, Customer } = require('../../models/mongo');
const { orderListFilter } = require('../../services/ownership');
const orderService = require('../../services/order.service');

// Mongoose rechaza un id mal formado o datos que no pasan el schema; se traducen
// a errores HTTP en vez de dejarlos caer como 500.
function toHttpError(err, req) {
  if (err.name === 'CastError') return createError(400, req.__('orders.invalidId'));
  if (err.name === 'ValidationError') return createError(400, err.message);
  return err;
}

// Campos que se pueden cambiar con PUT, según el alcance con el que authorize() concedió el acceso:
//  - any (personal): estado, método de pago y vendedor. `customerId` (el dueño) no está en la
//    lista: se fija al crear. `items` y `totals` tampoco: el pedido ya apartó inventario por esos
//    items y los totales se calculan solos; para corregirlos se cancela y se crea otro.
//  - own (cliente): solo `status` (únicamente para CANCELLED) y `paymentMethod`, y solo mientras
//    el pedido siga PENDING. Nunca precios, totales ni estados como PAID o DELIVERED.
const STAFF_EDITABLE_FIELDS = ['salesPersonId', 'status', 'paymentMethod'];
const CUSTOMER_EDITABLE_FIELDS = ['status', 'paymentMethod'];
// Campos que el personal puede mandar al crear. `inventoryState` y `statusHistory` los fija el servidor.
const CREATABLE_FIELDS = ['customerId', 'salesPersonId', 'paymentMethod', 'shippingAddress', 'items'];
const CUSTOMER_POPULATE = { path: 'customerId', select: 'phone email addresses' };

function pickFields(body, allowed) {
  const fields = {};
  allowed.forEach((field) => {
    if (body && body[field] !== undefined) fields[field] = body[field];
  });
  return fields;
}

// subtotal y total no se aceptan del cliente: los calcula el modelo a partir de los items
function pickTotals(totals) {
  const picked = {};
  if (totals && typeof totals === 'object') {
    ['shipping', 'discount'].forEach((key) => {
      if (totals[key] !== undefined) picked[key] = totals[key];
    });
  }
  return picked;
}

exports.getAll = async (req, res, next) => {
  try {
    // Con alcance own solo trae las órdenes del usuario autenticado (services/ownership.js)
    const orders = await Order.find(await orderListFilter(req)).populate(CUSTOMER_POPULATE).lean();
    res.status(200).json({ message: req.__('orders.listed'), data: orders });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.getById = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).populate(CUSTOMER_POPULATE).lean();
    if (!order) return next(createError(404, req.__('orders.notFound')));
    res.status(200).json({ message: req.__('orders.found', req.params.id), data: order });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.create = async (req, res, next) => {
  try {
    const body = req.body || {};
    const status = body.status === undefined ? 'PENDING' : body.status;
    if (!orderService.STATUSES.includes(status)) throw createError(400, req.__('common.invalidData'));

    // Sin esta comprobación un id con formato válido pero inexistente dejaría una orden huérfana
    if (body.customerId !== undefined && !(await Customer.exists({ _id: body.customerId }))) {
      throw createError(400, req.__('customers.notFound'));
    }

    // inventoryState lo fija solo el servidor (checkout): un pedido creado por la API no aparta
    // nada, así que nunca debe poder liberar ni descontar unidades que no reservó. El historial
    // tampoco se acepta del cliente: así no se puede falsear quién cambió qué.
    const order = await Order.create({
      ...pickFields(body, CREATABLE_FIELDS),
      status,
      inventoryState: 'NONE',
      totals: pickTotals(body.totals),
      statusHistory: [{ status, changedById: req.user.id, note: 'Orden creada por la API' }]
    });
    res.status(201).json({ message: req.__('orders.created'), data: order });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.update = async (req, res, next) => {
  try {
    const ownScope = Boolean(req.rbac) && req.rbac.possession === 'own';
    const changes = pickFields(req.body, ownScope ? CUSTOMER_EDITABLE_FIELDS : STAFF_EDITABLE_FIELDS);
    if (Object.keys(changes).length === 0) return next(createError(400, req.__('common.noValidFields')));

    if (changes.status !== undefined && !orderService.STATUSES.includes(changes.status)) {
      throw createError(400, req.__('common.invalidData'));
    }

    if (ownScope) {
      const current = await Order.findById(req.params.id).lean();
      if (!current) return next(createError(404, req.__('orders.notFound')));
      // Un cliente solo toca su pedido mientras no se haya pagado, y solo para cancelarlo
      if (current.status !== 'PENDING') throw createError(403, req.__('common.forbidden'));
      if (changes.status !== undefined && changes.status !== 'CANCELLED') throw createError(403, req.__('common.forbidden'));
    }

    // El estado pasa por orderService para que el inventario apartado se libere o descuente
    // igual que desde el panel; el resto de campos se actualizan como antes.
    const { status, ...rest } = changes;
    if (status !== undefined) {
      const changed = await orderService.appendStatusChange(req.params.id, { status, changedById: req.user.id });
      if (!changed) return next(createError(404, req.__('orders.notFound')));
    }

    const order = Object.keys(rest).length > 0
      ? await Order.findByIdAndUpdate(req.params.id, rest, { new: true, runValidators: true }).lean()
      : await Order.findById(req.params.id).lean();
    if (!order) return next(createError(404, req.__('orders.notFound')));
    res.status(200).json({ message: req.__('orders.updated', req.params.id), data: order });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.delete = async (req, res, next) => {
  try {
    const order = await Order.findByIdAndDelete(req.params.id).lean();
    if (!order) return next(createError(404, req.__('orders.notFound')));
    // Si el pedido tenía unidades apartadas, vuelven al inventario
    await orderService.releaseOrderInventory(order);
    res.status(200).json({ message: req.__('orders.deleted', req.params.id) });
  } catch (err) {
    next(toHttpError(err, req));
  }
};
