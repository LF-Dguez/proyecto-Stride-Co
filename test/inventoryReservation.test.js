// Reserva, liberación y descuento de existencias (services/inventory.service.js).
// Sin base de datos: Inventory y la transacción se simulan.
jest.mock('../models/sql', () => ({
  Inventory: { findOne: jest.fn(), findAll: jest.fn() },
  ProductVariant: {},
  Product: {}
}));

const { Inventory } = require('../models/sql');
const inventoryService = require('../services/inventory.service');

const t = { LOCK: { UPDATE: 'UPDATE' } };

// Un registro de inventario por variante; update() aplica los cambios como Sequelize
function setInventory(rows) {
  const byVariant = {};
  Object.entries(rows).forEach(([variantId, data]) => {
    const row = { ...data };
    row.update = jest.fn(async (changes) => Object.assign(row, changes));
    byVariant[variantId] = row;
  });
  Inventory.findOne.mockImplementation(async ({ where }) => byVariant[where.variant_id] || null);
  return byVariant;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('inventoryService.reserve', () => {
  it('bloquea cada fila con FOR UPDATE dentro de la transacción y suma a reserved', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 2 } });

    await inventoryService.reserve([{ variantId: 1, quantity: 3 }], t);

    expect(Inventory.findOne).toHaveBeenCalledWith({ where: { variant_id: 1 }, transaction: t, lock: 'UPDATE' });
    expect(rows[1].update).toHaveBeenCalledWith({ reserved: 5 }, { transaction: t });
  });

  it('falla con INSUFFICIENT_STOCK si no alcanza el disponible (stock - reserved) y no modifica nada', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 4 } });

    await expect(inventoryService.reserve([{ variantId: 1, quantity: 2 }], t))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(rows[1].update).not.toHaveBeenCalled();
  });

  it('permite apartar exactamente lo que queda disponible', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 4 } });

    await inventoryService.reserve([{ variantId: 1, quantity: 1 }], t);

    expect(rows[1].reserved).toBe(5);
  });

  it('si la variante no tiene registro de inventario, responde INSUFFICIENT_STOCK', async () => {
    setInventory({});
    await expect(inventoryService.reserve([{ variantId: 9, quantity: 1 }], t))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });

  it('suma las cantidades repetidas de una misma variante antes de comprobar el disponible', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 0 } });

    // 3 + 3 = 6 > 5: aunque cada línea por separado alcanzaría, juntas no
    await expect(inventoryService.reserve([{ variantId: 1, quantity: 3 }, { variantId: 1, quantity: 3 }], t))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(rows[1].update).not.toHaveBeenCalled();
  });

  it('bloquea siempre en orden ascendente de variante (evita interbloqueos entre transacciones)', async () => {
    setInventory({ 3: { stock: 9, reserved: 0 }, 1: { stock: 9, reserved: 0 }, 2: { stock: 9, reserved: 0 } });

    await inventoryService.reserve([
      { variantId: 3, quantity: 1 }, { variantId: 1, quantity: 1 }, { variantId: 2, quantity: 1 }
    ], t);

    const order = Inventory.findOne.mock.calls.map(([options]) => options.where.variant_id);
    expect(order).toEqual([1, 2, 3]);
  });

  it.each([0, -1, 1.5, '2', null])('rechaza la cantidad inválida %p', async (quantity) => {
    setInventory({ 1: { stock: 5, reserved: 0 } });
    await expect(inventoryService.reserve([{ variantId: 1, quantity }], t)).rejects.toThrow(TypeError);
  });
});

describe('inventoryService.release', () => {
  it('resta de reserved lo que el pedido había apartado', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 3 } });

    await inventoryService.release([{ variantId: 1, quantity: 2 }], t);

    expect(rows[1].update).toHaveBeenCalledWith({ reserved: 1 }, { transaction: t });
  });

  it('nunca deja reserved por debajo de 0', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 1 } });

    await inventoryService.release([{ variantId: 1, quantity: 4 }], t);

    expect(rows[1].reserved).toBe(0);
  });

  it('ignora variantes sin registro de inventario', async () => {
    setInventory({});
    await expect(inventoryService.release([{ variantId: 7, quantity: 1 }], t)).resolves.toBeUndefined();
  });
});

describe('inventoryService.consume', () => {
  it('descuenta la cantidad tanto de stock como de reserved', async () => {
    const rows = setInventory({ 1: { stock: 5, reserved: 3 } });

    await inventoryService.consume([{ variantId: 1, quantity: 2 }], t);

    expect(rows[1].update).toHaveBeenCalledWith({ stock: 3, reserved: 1 }, { transaction: t });
  });

  it('no deja stock ni reserved negativos', async () => {
    const rows = setInventory({ 1: { stock: 1, reserved: 1 } });

    await inventoryService.consume([{ variantId: 1, quantity: 3 }], t);

    expect(rows[1].stock).toBe(0);
    expect(rows[1].reserved).toBe(0);
  });
});
