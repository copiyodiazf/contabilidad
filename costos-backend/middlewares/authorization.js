const ROLES = {
  ADMIN: "admin",
  OPERATOR: "operator",
  VIEWER: "viewer",
  JEFE_OBRA: "jefe_obra",
  CONTROL_GESTION: "control_gestion",
  COMPRAS: "compras",
};

function hasRole(allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !req.user.rol) {
      return res.status(403).json({ error: "Permiso denegado. Rol no definido." });
    }
    const userRole = String(req.user.rol).toLowerCase().trim();
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    if (!roles.length) return next();
    if (roles.map((r) => r.toLowerCase()).includes(userRole)) return next();
    return res.status(403).json({ error: "Permiso denegado. Rol sin autorización." });
  };
}

// Quién puede VER plata: gastos, cheques, costo real, márgenes e ingresos.
// jefe_obra, control_gestion y compras trabajan en el circuito de compras y no
// tienen por qué ver el margen de las obras. Antes alcanzaba con estar logueado:
// la pantalla escondía los botones, pero la API contestaba igual.
const ROLES_COSTOS = [ROLES.ADMIN, ROLES.OPERATOR, ROLES.VIEWER];

const puedeVerCostos = hasRole(ROLES_COSTOS);

function tieneRolDeCostos(rol) {
  return ROLES_COSTOS.includes(String(rol || "").toLowerCase().trim());
}

export { hasRole, ROLES, ROLES_COSTOS, puedeVerCostos, tieneRolDeCostos };