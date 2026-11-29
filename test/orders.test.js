const request = require('supertest');
const app = require('../app');
const ordersRouter = require('../routes/api/orders');
const Order = require('../models/mongo/Order');
const Customer = require('../models/mongo/Customer');
const orderService = require('../services/order.service');
const { buildApp, users } = require('./helpers/rbacApp');

// Orders está protegido con RBAC y alcance real de propiedad (issue #51):
// Order.customerId -> Customer.userId se compara contra el usuario autenticado.
// Las consultas a Mongoose se simulan (no requieren una MongoDB real) para que
// npm test siga corriendo sin servicios externos, igual que el resto del proyecto.
const protectedApp = buildApp((a) => a.use('/api/orders', ordersRouter));

// users.user = { id: 10 }, users.otherUser = { id: 20 } (ver test/helpers/rbacApp.js)
const customerOfUser = { _id: 'c00000000000000000000a1', userId: 10 };
const customerOfOther = { _id: 'c00000000000000000000a2', userId: 20 };
const orderOfUser = { _id: 'o00000000000000000000b1', customerId: customerOfUser._id, paymentMethod: 'CARD' };
const orderOfOther = { _id: 'o00000000000000000000b2', customerId: customerOfOther._id, paymentMethod: 'CASH' };

// Simula una consulta de Mongoose: populate() devuelve la misma consulta y lean() resuelve el valor
function mockLean(value) {
  const query = {
    populate: jest.fn(() => query),
    lean: () => Promise.resolve(value)
  };
  return query;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Autorización de /api/orders', () => {
  it('sin usuario autenticado responde 401', async () => {
    const response = await request(protectedApp).get('/api/orders');
    expect(response.statusCode).toBe(401);
  });

  it('un rol sin permiso de delete (user) responde 403 sin tocar la base de datos', async () => {
    const findSpy = jest.spyOn(Order, 'findByIdAndDelete');
    const response = await request(protectedApp).delete(`/api/orders/${orderOfUser._id}`).set(users.user);
    expect(response.statusCode).toBe(403);
    expect(findSpy).not.toHaveBeenCalled();
  });
});

describe('GET /api/orders (lista)', () => {
  it('any: admin ve todas las órdenes, sin filtrar por cliente', async () => {
    jest.spyOn(Order, 'find').mockReturnValue(mockLean([orderOfUser, orderOfOther]));
    const customerSpy = jest.spyOn(Customer, 'find');

    const response = await request(protectedApp).get('/api/orders').set(users.admin);

    expect(response.statusCode).toBe(200);
    expect(response.body.data).toHaveLength(2);
    expect(customerSpy).not.toHaveBeenCalled();
  });

  it('own: user solo ve las órdenes de sus propios clientes', async () => {
    jest.spyOn(Customer, 'find').mockReturnValue(mockLean([customerOfUser]));
    jest.spyOn(Order, 'find').mockImplementation((filter) => {
      expect(filter.customerId.$in).toEqual([customerOfUser._id]);
      return mockLean([orderOfUser]);
    });

    const response = await request(protectedApp).get('/api/orders').set(users.user);

    expect(response.statusCode).toBe(200);
    expect(response.body.data).toEqual([orderOfUser]);
  });
});

describe('GET /api/orders/:id', () => {
  it('own: permite consultar una orden propia', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfUser));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));

    const response = await request(protectedApp).get(`/api/orders/${orderOfUser._id}`).set(users.user);

    expect(response.statusCode).toBe(200);
    expect(response.body.data).toEqual(orderOfUser);
  });

  it('own: 403 al consultar la orden de otro usuario', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfOther));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfOther));

    const response = await request(protectedApp).get(`/api/orders/${orderOfOther._id}`).set(users.user);

    expect(response.statusCode).toBe(403);
  });

  it('any: admin consulta cualquier orden sin pasar por el resolver', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfOther));
    const customerSpy = jest.spyOn(Customer, 'findById');

    const response = await request(protectedApp).get(`/api/orders/${orderOfOther._id}`).set(users.admin);

    expect(response.statusCode).toBe(200);
    expect(customerSpy).not.toHaveBeenCalled();
  });

  it('own: 404 si la orden no existe', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(null));

    const response = await request(protectedApp).get('/api/orders/000000000000000000000000').set(users.user);

    expect(response.statusCode).toBe(404);
  });
});

describe('POST /api/orders', () => {
  it('create:any: user puede crear su propia orden y responde 201', async () => {
    const nuevaOrden = { customerId: customerOfUser._id, salesPersonId: 1, paymentMethod: 'CARD' };
    jest.spyOn(Order, 'create').mockResolvedValue({ _id: 'o000000000000000000000c1', ...nuevaOrden });

    const response = await request(protectedApp).post('/api/orders').set(users.user).send(nuevaOrden);

    expect(response.statusCode).toBe(201);
    expect(response.body.data.paymentMethod).toBe('CARD');
  });
});

describe('PUT /api/orders/:id', () => {
  it('own: permite actualizar una orden propia', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfUser));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));
    jest.spyOn(Order, 'findByIdAndUpdate').mockReturnValue(mockLean({ ...orderOfUser, paymentMethod: 'CASH' }));

    const response = await request(protectedApp)
      .put(`/api/orders/${orderOfUser._id}`)
      .set(users.user)
      .send({ paymentMethod: 'CASH' });

    expect(response.statusCode).toBe(200);
    expect(response.body.data.paymentMethod).toBe('CASH');
  });

  it('own: 403 al intentar actualizar la orden de otro usuario', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfOther));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfOther));
    const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate');

    const response = await request(protectedApp)
      .put(`/api/orders/${orderOfOther._id}`)
      .set(users.user)
      .send({ paymentMethod: 'CASH' });

    expect(response.statusCode).toBe(403);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/orders/:id', () => {
  it('delete:any: solo admin puede eliminar', async () => {
    jest.spyOn(Order, 'findByIdAndDelete').mockReturnValue(mockLean(orderOfUser));

    const response = await request(protectedApp).delete(`/api/orders/${orderOfUser._id}`).set(users.admin);

    expect(response.statusCode).toBe(200);
  });

  it('sales no tiene permiso de eliminar: responde 403', async () => {
    const response = await request(protectedApp).delete(`/api/orders/${orderOfUser._id}`).set(users.sales);
    expect(response.statusCode).toBe(403);
  });
});

describe('Order -> Customer (populate)', () => {
  const clienteDeLaOrden = { _id: customerOfUser._id, phone: '6141234567', email: 'ana@stride.co', addresses: [] };
  const ordenConCliente = { ...orderOfUser, customerId: clienteDeLaOrden };

  it('GET /api/orders/:id devuelve los datos del cliente con populate de customerId', async () => {
    const query = mockLean(ordenConCliente);
    jest.spyOn(Order, 'findById').mockReturnValue(query);
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));

    const response = await request(protectedApp).get(`/api/orders/${orderOfUser._id}`).set(users.user);

    expect(response.statusCode).toBe(200);
    expect(query.populate).toHaveBeenCalledWith(expect.objectContaining({ path: 'customerId' }));
    expect(response.body.data.customerId).toEqual(clienteDeLaOrden);
  });

  it('GET /api/orders devuelve cada orden con su cliente', async () => {
    const query = mockLean([ordenConCliente]);
    jest.spyOn(Order, 'find').mockReturnValue(query);

    const response = await request(protectedApp).get('/api/orders').set(users.admin);

    expect(response.statusCode).toBe(200);
    expect(query.populate).toHaveBeenCalledWith(expect.objectContaining({ path: 'customerId' }));
    expect(response.body.data[0].customerId.email).toBe('ana@stride.co');
  });

  it('el populate no expone el userId interno del cliente', async () => {
    const query = mockLean(ordenConCliente);
    jest.spyOn(Order, 'findById').mockReturnValue(query);
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));

    await request(protectedApp).get(`/api/orders/${orderOfUser._id}`).set(users.user);

    expect(query.populate.mock.calls[0][0].select).not.toMatch(/userId/);
  });

  it('own: en la lista el populate no amplía el filtro a clientes ajenos', async () => {
    jest.spyOn(Customer, 'find').mockReturnValue(mockLean([customerOfUser]));
    const query = mockLean([ordenConCliente]);
    const findSpy = jest.spyOn(Order, 'find').mockReturnValue(query);

    const response = await request(protectedApp).get('/api/orders').set(users.user);

    expect(response.statusCode).toBe(200);
    expect(findSpy.mock.calls[0][0].customerId.$in).toEqual([customerOfUser._id]);
    expect(query.populate).toHaveBeenCalled();
  });

  it('own: 403 en la orden de otro usuario sin llegar al populate', async () => {
    const query = mockLean(orderOfOther);
    jest.spyOn(Order, 'findById').mockReturnValue(query);
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfOther));

    const response = await request(protectedApp).get(`/api/orders/${orderOfOther._id}`).set(users.user);

    expect(response.statusCode).toBe(403);
    expect(query.populate).not.toHaveBeenCalled();
  });
});

describe('Ruta inexistente', () => {
  it('GET a una subruta inexistente de /api/orders, sin token, responde 401', async () => {
    // authenticate (issue #75) protege todo el prefijo /api/orders.
    const response = await request(app).get('/api/orders/1/inexistente');
    expect(response.statusCode).toBe(401);
    expect(response.body).toHaveProperty('message');
  });
});

describe('ID mal formado con alcance own', () => {
  it('user con un id que no es ObjectId recibe 400, no 500', async () => {
    const castError = Object.assign(new Error('Cast to ObjectId failed'), { name: 'CastError' });
    jest.spyOn(Order, 'findById').mockReturnValue({ lean: () => Promise.reject(castError) });

    const response = await request(protectedApp).get('/api/orders/abc').set(users.user);

    expect(response.statusCode).toBe(400);
    expect(response.body.message).toBe('Id de orden inválido');
  });
});

describe('PUT /api/orders/:id no cambia al dueño', () => {
  it('own: customerId en el body se ignora y la orden sigue siendo del mismo cliente', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfUser));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));
    const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate').mockReturnValue(mockLean({ ...orderOfUser, paymentMethod: 'CASH' }));

    const response = await request(protectedApp)
      .put(`/api/orders/${orderOfUser._id}`)
      .set(users.user)
      .send({ paymentMethod: 'CASH', customerId: customerOfOther._id });

    expect(response.statusCode).toBe(200);
    expect(updateSpy.mock.calls[0][1]).toEqual({ paymentMethod: 'CASH' });
  });
});

describe('Inventario y estado de pedidos por la API', () => {
  it('POST fuerza inventoryState NONE: un cliente no puede fingir una reserva para luego liberarla', async () => {
    const createSpy = jest.spyOn(Order, 'create').mockResolvedValue({ _id: 'o000000000000000000000c2' });

    const response = await request(protectedApp).post('/api/orders').set(users.user)
      .send({ customerId: customerOfUser._id, inventoryState: 'RESERVED', items: [{ productId: 1, variantId: 1, quantity: 99, unitPrice: 1 }] });

    expect(response.statusCode).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ inventoryState: 'NONE' }));
  });

  it('PUT con status pasa por orderService (libera/descuenta inventario) y no por findByIdAndUpdate', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfUser));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));
    const statusSpy = jest.spyOn(orderService, 'appendStatusChange').mockResolvedValue({});
    const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate');

    const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user)
      .send({ status: 'CANCELLED' });

    expect(response.statusCode).toBe(200);
    expect(statusSpy).toHaveBeenCalledWith(orderOfUser._id, { status: 'CANCELLED', changedById: 10 });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('PUT con un status inválido responde 400 sin tocar el pedido', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(orderOfUser));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));
    const statusSpy = jest.spyOn(orderService, 'appendStatusChange');

    const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user)
      .send({ status: 'REGALADO' });

    expect(response.statusCode).toBe(400);
    expect(statusSpy).not.toHaveBeenCalled();
  });

  it('DELETE devuelve al inventario las unidades que el pedido tenía apartadas', async () => {
    const reservado = { ...orderOfUser, inventoryState: 'RESERVED', items: [{ productId: 10, variantId: 7, quantity: 2, unitPrice: 5 }] };
    jest.spyOn(Order, 'findByIdAndDelete').mockReturnValue(mockLean(reservado));
    const releaseSpy = jest.spyOn(orderService, 'releaseOrderInventory').mockResolvedValue();

    const response = await request(protectedApp).delete(`/api/orders/${orderOfUser._id}`).set(users.admin);

    expect(response.statusCode).toBe(200);
    expect(releaseSpy).toHaveBeenCalledWith(reservado);
  });
});
