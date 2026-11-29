// Validación de credenciales compartida por el login de la API (POST /api/auth/login)
// y el de las vistas (POST /login, F1): bcrypt (services/password.js) contra User,
// reutilizando el servicio de la Actividad 4 en ambos lados.
const { User } = require('../models/sql');
const { verifyPassword } = require('./password');

// Devuelve el usuario si el email existe, está activo y la contraseña coincide;
// en cualquier otro caso null, sin distinguir el motivo (no revela qué cuentas existen).
async function verifyCredentials(email, password) {
  const user = await User.findOne({ where: { email } });
  if (!user || !user.active || !(await verifyPassword(password, user.password_hash))) return null;
  return user;
}

module.exports = { verifyCredentials };
