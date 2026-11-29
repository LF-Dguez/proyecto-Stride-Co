// F10: inventario (ajustar existencias y reservadas) con RBAC real.
const request = require('supertest');

jest.mock('../models/sql', () => ({
  User: { findOne: jest.fn(), findByPk: jest.fn() },
  Inventory: { findAll: jest.fn(), findOne: jest.fn() }
}));
jest.mock('../models/mongo', () => ({ Order: { countDocuments: jest.fn().mockResolvedValue(0) }, Customer: {} }));
jest.mock('../services/order.service', () => ({
  STATUSES: ['PENDING', 'PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED'],
  listRecent: jest.fn().mockResolvedValue([])
}));

const { User, Inventory } = require('../models/sql');
const { hashPassword } = require('../services/password');
const { buildAccessControl, setAccessControl } = require('../services/rbac');
const { ROLE_PERMISSIONS } = require('../seeders/rbacMatrix');

const app = require('../app');

const ROLE_ID = { admin: 1, user: 3 };

async function seedUser(role) {
  const { password_hash, salt_key } = await hashPassword('Secret123');
  const data = {
    id: ROLE_ID[role], first_name: 'Prueba', last_name: role, email: `${role}@stride.co`,
    role_id: ROLE_ID[role], active: true, password_hash, salt_key
  };
  return { ...data, toJSON() { const { password_hash: _ph, salt_key: _sk, ...safe } = this; return safe; } }; // eslint-disable-line no-unused-vars
}

async function loginAgent(role) {
  const user = await seedUser(role);
  User.findOne.mockResolvedValue(user);
  User.findByPk.mockResolvedValue(user);
  const agent = request.agent(app);
  await agent.post('/login').send({ email: user.email, password: 'Secret123' });
  return agent;
}

function fakeInventoryRow(overrides = {}) {
  return {
    variant_id: 1, stock: 10, reserved: 2,
    variant: { sku: 'SKU-1', color: 'Negro', size: '27', product: { name: 'Tenis Runner Pro' } },
    update: jest.fn(function update(fields) { Object.assign(this, fields); return Promise.resolve(this); }),
    ...overrides
  };
}

beforeAll(() => {
  const permissionRows = Object.entries(ROLE_PERMISSIONS)
    .flatMap(([role, keys]) => keys.map((key) => ({ role, key })));
  setAccessControl(buildAccessControl(permissionRows), { 1: 'admin', 3: 'user' });
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('F10: listado de inventario', () => {
  it('ADMIN ve el inventario con lo disponible calculado (stock - reserved)', async () => {
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const res = await agent.get('/admin/inventory');
    expect(res.statusCode).toBe(200);
    expect(res.text).toContain('SKU-1');
    expect(res.text).toContain('>8<');
  });

  it('la página del panel trae su propio <meta description> y se traduce al inglés', async () => {
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const es = await agent.get('/admin/inventory');
    const en = await agent.get('/admin/inventory?lang=en');
    expect(es.text).toContain('<meta name="description" content="Inventario · Panel administrativo de Stride-Co">');
    expect(en.text).toContain('<html lang="en">');
    expect(en.text).toContain('Stride-Co admin panel');
  });

  it('USER (cliente) no puede ver el inventario (403)', async () => {
    const agent = await loginAgent('user');
    const res = await agent.get('/admin/inventory');
    expect(res.statusCode).toBe(403);
  });
});

describe('F10: ajustar existencias y reservadas', () => {
  it('actualiza stock y reserved válidos y redirige', async () => {
    const row = fakeInventoryRow();
    Inventory.findOne.mockResolvedValue(row);
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/1').send({ stock: '20', reserved: '5' });
    expect(res.statusCode).toBe(302);
    expect(row.update).toHaveBeenCalledWith({ stock: 20, reserved: 5 });
  });

  it('reserved mayor que stock responde 400 con el error junto al campo y los valores capturados', async () => {
    const row = fakeInventoryRow();
    Inventory.findOne.mockResolvedValue(row);
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/1').send({ stock: '5', reserved: '10' });

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(row.update).not.toHaveBeenCalled();
    expect(res.text).toContain('Lo reservado no puede ser mayor que las existencias');
    // La fila conserva lo que se escribió, no lo que hay en la base (10 / 2)
    expect(res.text).toContain('name="stock" value="5"');
    expect(res.text).toContain('name="reserved" value="10"');
  });

  it('números negativos o no numéricos responden 400 con un error por campo', async () => {
    const row = fakeInventoryRow();
    Inventory.findOne.mockResolvedValue(row);
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/1').send({ stock: '-1', reserved: 'abc' });

    expect(res.statusCode).toBe(400);
    expect(row.update).not.toHaveBeenCalled();
    expect(res.text).toContain('Las existencias deben ser un número entero mayor o igual a 0');
    expect(res.text).toContain('Lo reservado debe ser un número entero mayor o igual a 0');
    expect(res.text).toContain('name="stock" value="-1"');
  });

  it('los errores de validación salen en inglés con Accept-Language: en', async () => {
    Inventory.findOne.mockResolvedValue(fakeInventoryRow());
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/1').set('Accept-Language', 'en').send({ stock: '5', reserved: '10' });

    expect(res.statusCode).toBe(400);
    expect(res.text).toContain('Inventory was not saved');
  });

  it('un stock vacío no se toma como 0', async () => {
    const row = fakeInventoryRow();
    Inventory.findOne.mockResolvedValue(row);
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/1').send({ stock: '', reserved: '0' });

    expect(res.statusCode).toBe(400);
    expect(row.update).not.toHaveBeenCalled();
  });

  it('después de guardar (PRG) el listado muestra la confirmación una sola vez', async () => {
    Inventory.findOne.mockResolvedValue(fakeInventoryRow());
    Inventory.findAll.mockResolvedValue([fakeInventoryRow()]);
    const agent = await loginAgent('admin');
    const post = await agent.post('/admin/inventory/1').send({ stock: '20', reserved: '5' });
    expect(post.statusCode).toBe(302);
    expect(post.headers.location).toBe('/admin/inventory');

    const first = await agent.get('/admin/inventory');
    expect(first.text).toContain('Inventario actualizado');
    const second = await agent.get('/admin/inventory');
    expect(second.text).not.toContain('Inventario actualizado');
  });

  it('un id de variante mal formado responde 400 con la página de solicitud inválida, no la de 500', async () => {
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/abc').send({ stock: '1', reserved: '0' });
    expect(res.statusCode).toBe(400);
    expect(res.text).toContain('Solicitud inválida');
    expect(res.text).not.toContain('>500<');
  });

  it('id de variante inexistente responde 404', async () => {
    Inventory.findOne.mockResolvedValue(null);
    const agent = await loginAgent('admin');
    const res = await agent.post('/admin/inventory/999').send({ stock: '1', reserved: '0' });
    expect(res.statusCode).toBe(404);
  });
});
