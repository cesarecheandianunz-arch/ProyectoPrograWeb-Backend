import jwt from "jsonwebtoken";
import { HttpError } from "../lib/errores.js";

// El frontend (GitHub Pages) y la API (Render) están en dominios distintos,
// por eso la sesión viaja en el encabezado `Authorization: Bearer <token>`
// (el encabezado que ya permite corsOptions) y no en una cookie.

// Exige una sesión válida. Deja en req.auth = { id, rol } para el controlador.
export function requireAuth(req, res, next) {
  const encabezado = req.headers.authorization ?? "";
  const [tipo, token] = encabezado.split(" ");
  if (tipo !== "Bearer" || !token) throw new HttpError(401, { error: "Inicia sesión para continuar." });
  try {
    const datos = jwt.verify(token, process.env.JWT_SECRET);
    req.auth = { id: Number(datos.sub), rol: datos.rol };
    next();
  } catch {
    throw new HttpError(401, { error: "Tu sesión venció. Inicia sesión otra vez." });
  }
}

// Uso: router.get("/ruta", requireAuth, requireRol("ENCARGADO", "JEFE"), controlador)
export function requireRol(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.auth?.rol)) throw new HttpError(403, { error: "No tienes permiso para esta acción." });
    next();
  };
}
