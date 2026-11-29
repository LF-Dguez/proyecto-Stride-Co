const createError = require('http-errors');
const { Order } = require('../../models/mongo');
const { orderListFilter } = require('../../services/ownership');
const orderService = require('../../services/order.service');

// Mongoose rechaza un id mal formado o datos que no pasan el schema; se traducen
// a errores HTTP en vez de dejarlos caer como 500.
function toHttpError(err, req) {
  if (err.name === 'CastError') return createError(400, req.__('orders.invalidId'));
  if (err.name === 'ValidationError') return createError(400, err.message);
  return err;
}

// Campos que se pueden cambiar con PUT. `customerId` (el dueño) no está en la lista:
// se fija al crear, para que un usuario con alcance own no pueda pasarse el
// registro a otra persona ni apropiarse de uno ajeno.
const EDITABLE_FIELDS = ['salesPersonId', 'status', 'paymentMethod', 'items', 'totals'];
const CUSTOMER_POPULATE = { path: 'customerId', select: 'phone email addresses' };

function pickFields(body) {
  const fields = {};
  EDITABLE_FIELDS.forEach((field) => {
    if (body && body[field] !== undefined) fields[field] = body[field];
  });
  return fields;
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
    // inventoryState lo fija solo el servidor (checkout): un pedido creado por la API no aparta
    // nada, así que nunca debe poder liberar ni descontar unidades que no reservó.
    const order = await Order.create({ ...req.body, inventoryState: 'NONE' });
    res.status(201).json({ message: req.__('orders.created'), data: order });
  } catch (err) {
    next(toHttpError(err, req));
  }
};

exports.update = async (req, res, next) => {
  try {
    const changes = pickFields(req.body);
    if (Object.keys(changes).length === 0) return next(createError(400, req.__('common.noValidFields')));

    // El estado pasa por orderService para que el inventario apartado se libere o descuente
    // igual que desde el panel; el resto de campos se actualizan como antes.
    const { status, ...rest } = changes;
    if (status !== undefined) {
      if (!orderService.STATUSES.includes(status)) throw createError(400, req.__('common.invalidData'));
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
