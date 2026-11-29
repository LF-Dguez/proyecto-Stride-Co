// Inventario ligado al estado del pedido (services/order.service.js).
// Sin base de datos: Order, la transacción y el servicio de inventario se simulan.
jest.mock('../models/sql', () => ({
  Product: {},
  sequelize: { transaction: jest.fn() }
}));
jest.mock('../models/mongo', () => ({ Order: { findById: jest.fn() }, Customer: {} }));
jest.mock('../services/inventory.service', () => ({
  reserve: jest.fn(), release: jest.fn().mockResolvedValue(), consume: jest.fn().mockResolvedValue()
}));

const { sequelize } = require('../models/sql');
const { Order } = require('../models/mongo');
const inventoryService = require('../services/inventory.service');
const orderService = require('../services/order.service');

const tx = { LOCK: { UPDATE: 'UPDATE' }, committed: false, rolledBack: false };

function fakeOrder(overrides = {}) {
  const order = {
    status: 'PENDING',
    inventoryState: 'RESERVED',
    items: [
      { productId: 10, variantId: 1, quantity: 2, unitPrice: 100 },
      { productId: 11, variantId: 4, quantity: 1, unitPrice: 200 }
    ],
    statusHistory: [],
    save: jest.fn().mockResolvedValue(),
    ...overrides
  };
  Order.findById.mockResolvedValue(order);
  return order;
}

const LINES = [{ variantId: 1, quantity: 2 }, { variantId: 4, quantity: 1 }];

beforeEach(() => {
  jest.clearAllMocks();
  tx.committed = false;
  tx.rolledBack = false;
  sequelize.transaction.mockImplementation(async (callback) => {
    try {
      const result = await callback(tx);
      tx.committed = true;
      return result;
    } catch (err) {
      tx.rolledBack = true;
      throw err;
    }
  });
});

describe('appendStatusChange: cancelar libera lo apartado', () => {
  it('PENDING -> CANCELLED devuelve las unidades apartadas y deja inventoryState en NONE', async () => {
    const order = fakeOrder();

    await orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7, note: 'Cliente canceló' });

    expect(inventoryService.release).toHaveBeenCalledWith(LINES, tx);
    expect(inventoryService.consume).not.toHaveBeenCalled();
    expect(order.status).toBe('CANCELLED');
    expect(order.inventoryState).toBe('NONE');
    expect(order.statusHistory).toEqual([{ status: 'CANCELLED', changedById: 7, note: 'Cliente canceló' }]);
    expect(tx.committed).toBe(true);
  });

  it('cancelar dos veces no libera dos veces (el segundo intento ya no tiene nada apartado)', async () => {
    fakeOrder();
    await orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7 });
    // mismo documento en memoria: ahora inventoryState es NONE
    await orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7 });

    expect(inventoryService.release).toHaveBeenCalledTimes(1);
  });

  it('si el pedido no se puede guardar, la transacción se deshace y el inventario no cambia', async () => {
    const order = fakeOrder({ save: jest.fn().mockRejectedValue(new Error('MongoDB caído')) });

    await expect(orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7 }))
      .rejects.toThrow('MongoDB caído');

    expect(inventoryService.release).toHaveBeenCalled(); // dentro de la transacción...
    expect(tx.committed).toBe(false);                    // ...que nunca se confirmó
    expect(tx.rolledBack).toBe(true);
    expect(order.save).toHaveBeenCalled();
  });
});

describe('appendStatusChange: enviar descuenta existencias', () => {
  it.each(['SHIPPED', 'DELIVERED'])('PAID -> %s descuenta stock y reserved y deja inventoryState en CONSUMED', async (status) => {
    const order = fakeOrder({ status: 'PAID' });

    await orderService.appendStatusChange('o1', { status, changedById: 7 });

    expect(inventoryService.consume).toHaveBeenCalledWith(LINES, tx);
    expect(inventoryService.release).not.toHaveBeenCalled();
    expect(order.inventoryState).toBe('CONSUMED');
  });

  it('cancelar un pedido ya enviado no devuelve existencias (es una devolución física)', async () => {
    const order = fakeOrder({ status: 'SHIPPED', inventoryState: 'CONSUMED' });

    await orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7 });

    expect(inventoryService.release).not.toHaveBeenCalled();
    expect(inventoryService.consume).not.toHaveBeenCalled();
    expect(order.status).toBe('CANCELLED');
    expect(order.inventoryState).toBe('CONSUMED');
  });
});

describe('appendStatusChange: pedidos que no apartaron nada', () => {
  it('PENDING -> PAID no toca el inventario ni abre transacción', async () => {
    const order = fakeOrder();

    await orderService.appendStatusChange('o1', { status: 'PAID', changedById: 7 });

    expect(sequelize.transaction).not.toHaveBeenCalled();
    expect(order.status).toBe('PAID');
    expect(order.inventoryState).toBe('RESERVED');
  });

  it('un pedido de la API (inventoryState NONE) nunca libera reservas ajenas al cancelarse', async () => {
    fakeOrder({ inventoryState: 'NONE' });

    await orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7 });

    expect(inventoryService.release).not.toHaveBeenCalled();
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });

  it('un pedido anterior (sin variantId en los items) se cancela sin tocar el inventario', async () => {
    const order = fakeOrder({ items: [{ productId: 10, quantity: 2, unitPrice: 100 }] });

    await orderService.appendStatusChange('o1', { status: 'CANCELLED', changedById: 7 });

    expect(inventoryService.release).not.toHaveBeenCalled();
    expect(order.status).toBe('CANCELLED');
  });

  it('responde null si el pedido no existe', async () => {
    Order.findById.mockResolvedValue(null);
    await expect(orderService.appendStatusChange('o1', { status: 'PAID', changedById: 7 })).resolves.toBeNull();
  });
});

describe('releaseOrderInventory (al borrar un pedido)', () => {
  it('devuelve las unidades apartadas de un pedido eliminado', async () => {
    await orderService.releaseOrderInventory({ inventoryState: 'RESERVED', items: fakeOrder().items });

    expect(inventoryService.release).toHaveBeenCalledWith(LINES, tx);
    expect(tx.committed).toBe(true);
  });

  it.each(['NONE', 'CONSUMED', undefined])('con inventoryState %p no hace nada', async (inventoryState) => {
    await orderService.releaseOrderInventory({ inventoryState, items: fakeOrder().items });

    expect(inventoryService.release).not.toHaveBeenCalled();
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });
});
