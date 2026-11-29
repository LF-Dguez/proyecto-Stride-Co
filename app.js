const createError = require('http-errors');
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const logger = require('morgan');

const i18n = require('./config/i18n');


const authenticate = require('./middlewares/authenticate');
const currentUser = require('./middlewares/currentUser');
const flash = require('./middlewares/flash');

const indexRouter = require('./routes/index');
const storeRouter = require('./routes/web/store');
const authWebRouter = require('./routes/web/auth');
const adminWebRouter = require('./routes/web/admin');
const authRouter = require('./routes/api/auth');
const usersRouter = require('./routes/api/users');
const rolesRouter = require('./routes/api/roles');
const permissionsRouter = require('./routes/api/permissions');
const productsRouter = require('./routes/api/products');
const variantsRouter = require('./routes/api/variants');
const inventoryRouter = require('./routes/api/inventory');
const customersRouter = require('./routes/api/customers');
const ordersRouter = require('./routes/api/orders');

const app = express();

app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'pug');

app.use(logger('dev'));
app.use(cookieParser());
// i18n va antes de los parsers del body (y después de cookie-parser, que lee la
// cookie de idioma): si express.json() rechaza un JSON mal formado, el manejador
// de errores ya puede traducir la respuesta con req.__()
app.use(i18n.middleware);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(flash);


// /health (en indexRouter), / y /products (tienda, públicas), /login (F1) y
// /api/auth/login son públicos; todo lo demás bajo /api exige un Bearer token
// antes de authorize(), y /admin exige la cookie de sesión (ver F1, sección 4.7).
app.use('/', indexRouter);
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  // Selector de idioma (ES/EN) del layout: conserva la página y el resto del query string,
  // solo cambia ?lang= (config/i18n.js persiste la elección en una cookie).
  res.locals.langLink = (locale) => {
    const params = new URLSearchParams(req.query);
    params.set('lang', locale);
    return `${req.path}?${params.toString()}`;
  };
  next();
});
app.use(currentUser);
app.use('/', authWebRouter);
app.use('/', storeRouter);
app.use('/admin', adminWebRouter);
app.use('/api/auth', authRouter);
app.use('/api/users', authenticate, usersRouter);
app.use('/api/roles', authenticate, rolesRouter);
app.use('/api/permissions', authenticate, permissionsRouter);
app.use('/api/products', authenticate, productsRouter);
app.use('/api/variants', authenticate, variantsRouter);
app.use('/api/inventory', authenticate, inventoryRouter);
app.use('/api/customers', authenticate, customersRouter);
app.use('/api/orders', authenticate, ordersRouter);


app.use((req, res, next) => {
  next(createError(404, req.__('common.routeNotFound')));
});

app.use((err, req, res, next) => {
  if (req.originalUrl.startsWith('/api')) {
    const status = err.status || 500;
    // En un error 500 no se expone el detalle interno (consultas, rutas, librerías)
    if (status >= 500) console.error(err);
    // express-jwt reporta en inglés y sin distinguir el motivo (token ausente,
    // inválido o expirado); se traduce al mismo mensaje genérico de siempre.
    let message = err.message;
    if (status >= 500) message = req.__('common.serverError');
    // Solo los errores de express-jwt traen code (credentials_required, invalid_token…);
    // un 401 propio, como el del login, conserva su mensaje.
    else if (err.name === 'UnauthorizedError' && err.code) message = req.__('common.unauthenticated');
    // Un body con JSON mal formado: express.json() lo reporta en inglés con el detalle del parser
    else if (err.type === 'entity.parse.failed') message = req.__('common.invalidData');
    // Mismo formato que las respuestas correctas: { message, data }
    return res.status(status).json({ message, data: null });
  }

  // Vistas web: sin sesión se vuelve a /login conservando a dónde se iba (F1,
  // sección 4.7); 403/404 con su propia página; cualquier otro código (incluido
  // 500) usa errors/500.pug sin mostrar el stack en producción.
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  if (status === 401) {
    return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  }
  // 400 (por ejemplo, un id mal formado) tiene su propia página: no se muestra "500"
  // en una respuesta 400. Cada página de error lleva su <title> y <meta description>.
  const page = [400, 403, 404].includes(status) ? status : 500;
  res.status(status);
  res.render(`errors/${page}`, {
    title: `${req.__(`webErrors.${page}.title`)} · Stride-Co`,
    description: req.__(`webErrors.${page}.message`)
  });
});

module.exports = app;