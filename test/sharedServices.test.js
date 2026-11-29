const fs = require('fs');
const path = require('path');

// Sección 4.4 del Entregable 3: la API y las vistas SSR obtienen los datos con los
// mismos servicios. Los controllers de la API de estos recursos no deben volver a
// consultar los modelos por su cuenta.
const SHARED = {
  products: 'product.service',
  variants: 'variant.service',
  inventory: 'inventory.service'
};

describe('Controllers de la API y vistas SSR comparten servicios', () => {
  it.each(Object.entries(SHARED))('controllers/api/%s.js usa services/%s y no los modelos', (resource, service) => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'api', `${resource}.js`), 'utf8');
    const webSource = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'web', 'admin.js'), 'utf8');

    expect(source).toContain(`require('../../services/${service}')`);
    expect(source).not.toMatch(/require\(['"]\.\.\/\.\.\/models/);
    // El panel usa el mismo servicio
    expect(webSource).toContain(`services/${service}`);
  });

  it.each(['admin', 'auth', 'store'])('controllers/web/%s.js no consulta los modelos directamente', (file) => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'web', `${file}.js`), 'utf8');
    expect(source).not.toMatch(/require\(['"]\.\.\/\.\.\/models/);
  });

  it('el login de la API y el de las vistas (F1) usan el mismo servicio de credenciales', () => {
    for (const area of ['api', 'web']) {
      const source = fs.readFileSync(path.join(__dirname, '..', 'controllers', area, 'auth.js'), 'utf8');
      expect(source).toContain("require('../../services/auth.service')");
    }
  });
});
