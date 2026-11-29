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
  const nuevaOrden = { customerId: customerOfUser._id, salesPersonId: 1, paymentMethod: 'CARD' };

  it('create:any: sales puede crear una orden y responde 201', async () => {
    jest.spyOn(Customer, 'exists').mockResolvedValue({ _id: customerOfUser._id });
    jest.spyOn(Order, 'create').mockResolvedValue({ _id: 'o000000000000000000000c1', ...nuevaOrden });

    const response = await request(protectedApp).post('/api/orders').set(users.sales).send(nuevaOrden);

    expect(response.statusCode).toBe(201);
    expect(response.body.data.paymentMethod).toBe('CARD');
  });

  it('un cliente (user) no puede crear órdenes por la API: responde 403 sin tocar la base de datos', async () => {
    const createSpy = jest.spyOn(Order, 'create');

    const response = await request(protectedApp).post('/api/orders').set(users.user).send(nuevaOrden);

    expect(response.statusCode).toBe(403);
    expect(createSpy).not.toHaveBeenCalled();
  });
});

describe('PUT /api/orders/:id', () => {
  it('own: permite actualizar el método de pago de una orden propia que sigue PENDING', async () => {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean({ ...orderOfUser, status: 'PENDING' }));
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
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean({ ...orderOfUser, status: 'PENDING' }));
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
  const pendiente = { ...orderOfUser, status: 'PENDING' };

  function asOwner(order = pendiente) {
    jest.spyOn(Order, 'findById').mockReturnValue(mockLean(order));
    jest.spyOn(Customer, 'findById').mockReturnValue(mockLean(customerOfUser));
  }

  it('POST fuerza inventoryState NONE y descarta el historial y los totales calculados que mande el cliente', async () => {
    jest.spyOn(Customer, 'exists').mockResolvedValue({ _id: customerOfUser._id });
    const createSpy = jest.spyOn(Order, 'create').mockResolvedValue({ _id: 'o000000000000000000000c2' });

    const response = await request(protectedApp).post('/api/orders').set(users.sales).send({
      customerId: customerOfUser._id,
      inventoryState: 'RESERVED',
      statusHistory: [{ status: 'DELIVERED', changedById: 999 }],
      totals: { shipping: 150, discount: 10, subtotal: 1, total: 1 },
      items: [{ productId: 1, variantId: 1, quantity: 99, unitPrice: 1 }]
    });

    expect(response.statusCode).toBe(201);
    const data = createSpy.mock.calls[0][0];
    expect(data.inventoryState).toBe('NONE');
    expect(data.totals).toEqual({ shipping: 150, discount: 10 }); // subtotal y total los calcula el modelo
    expect(data.statusHistory).toEqual([{ status: 'PENDING', changedById: 2, note: 'Orden creada por la API' }]);
  });

  it('POST con un customerId inexistente responde 400 y no crea la orden', async () => {
    jest.spyOn(Customer, 'exists').mockResolvedValue(null);
    const createSpy = jest.spyOn(Order, 'create');

    const response = await request(protectedApp).post('/api/orders').set(users.sales)
      .send({ customerId: '65b0000000000000000000ff', paymentMethod: 'CARD' });

    expect(response.statusCode).toBe(400);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('POST con un status inválido responde 400', async () => {
    const createSpy = jest.spyOn(Order, 'create');

    const response = await request(protectedApp).post('/api/orders').set(users.sales)
      .send({ customerId: customerOfUser._id, status: 'REGALADO' });

    expect(response.statusCode).toBe(400);
    expect(createSpy).not.toHaveBeenCalled();
  });

  describe('PUT como cliente (alcance own)', () => {
    it('puede cancelar su orden PENDING: el estado pasa por orderService y no por findByIdAndUpdate', async () => {
      asOwner();
      const statusSpy = jest.spyOn(orderService, 'appendStatusChange').mockResolvedValue({});
      const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate');

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user)
        .send({ status: 'CANCELLED' });

      expect(response.statusCode).toBe(200);
      expect(statusSpy).toHaveBeenCalledWith(orderOfUser._id, { status: 'CANCELLED', changedById: 10 });
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it.each(['PAID', 'SHIPPED', 'DELIVERED', 'PENDING'])('no puede ponerse el estado %s: 403', async (status) => {
      asOwner();
      const statusSpy = jest.spyOn(orderService, 'appendStatusChange');

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user).send({ status });

      expect(response.statusCode).toBe(403);
      expect(statusSpy).not.toHaveBeenCalled();
    });

    it.each(['PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED'])('no puede tocar una orden que ya está %s: 403', async (status) => {
      asOwner({ ...orderOfUser, status });
      const statusSpy = jest.spyOn(orderService, 'appendStatusChange');
      const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate');

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user)
        .send({ paymentMethod: 'CASH' });

      expect(response.statusCode).toBe(403);
      expect(statusSpy).not.toHaveBeenCalled();
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('items, totals y salesPersonId se ignoran: sin otros campos válidos responde 400 y no escribe nada', async () => {
      asOwner();
      const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate');

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user).send({
        items: [{ productId: 1, quantity: 1, unitPrice: 0 }],
        totals: { subtotal: 0, total: 0 },
        salesPersonId: 1,
        inventoryState: 'RESERVED'
      });

      expect(response.statusCode).toBe(400);
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('mezclar un campo válido con precios solo aplica el campo válido', async () => {
      asOwner();
      const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate').mockReturnValue(mockLean({ ...pendiente, paymentMethod: 'CASH' }));

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user)
        .send({ paymentMethod: 'CASH', totals: { total: 0 }, items: [] });

      expect(response.statusCode).toBe(200);
      expect(updateSpy.mock.calls[0][1]).toEqual({ paymentMethod: 'CASH' });
    });

    it('un status inválido responde 400', async () => {
      asOwner();
      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.user)
        .send({ status: 'REGALADO' });
      expect(response.statusCode).toBe(400);
    });
  });

  describe('PUT como personal (alcance any)', () => {
    it('sales puede pasar la orden a PAID: el estado pasa por orderService', async () => {
      jest.spyOn(Order, 'findById').mockReturnValue(mockLean({ ...pendiente, status: 'PAID' }));
      const statusSpy = jest.spyOn(orderService, 'appendStatusChange').mockResolvedValue({});

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.sales)
        .send({ status: 'PAID' });

      expect(response.statusCode).toBe(200);
      expect(statusSpy).toHaveBeenCalledWith(orderOfUser._id, { status: 'PAID', changedById: 2 });
    });

    it('items y totals no se pueden editar ni con rol de personal', async () => {
      const updateSpy = jest.spyOn(Order, 'findByIdAndUpdate');

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.admin)
        .send({ items: [{ productId: 1, quantity: 1, unitPrice: 0 }], totals: { total: 0 } });

      expect(response.statusCode).toBe(400);
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('un status inválido responde 400 sin tocar el pedido', async () => {
      const statusSpy = jest.spyOn(orderService, 'appendStatusChange');

      const response = await request(protectedApp).put(`/api/orders/${orderOfUser._id}`).set(users.admin)
        .send({ status: 'REGALADO' });

      expect(response.statusCode).toBe(400);
      expect(statusSpy).not.toHaveBeenCalled();
    });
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
