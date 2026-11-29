// HU-1 · Cuentas: registro, acceso, perfil y recuperación
// Pantallas del front: hu1/Login, Registro, RegistroEncargado, Recuperar, MiCuenta
//
// Capas:  ruta (URL + verbo + permisos)  →  controlador (valida y responde)  →  repositorio (base de datos)
import { Router } from "express";
import { requireAuth, requireRol } from "../middlewares/auth.js";
import * as c from "./hu1.controller.js";

const router = Router();

// Sesión
router.post("/auth/login", c.login); //                         iniciar sesión → { token, usuario }
router.get("/auth/me", requireAuth, c.me); //                   quién soy (con el token)

// Registro (crear cuentas)
router.post("/estudiantes", c.registrarEstudiante); //          Registro.jsx
router.post("/encargados", c.registrarEncargado); //            RegistroEncargado.jsx (queda PENDIENTE)

// Mi cuenta
router.patch("/usuarios/me", requireAuth, c.actualizarPerfil); //            datos personales
router.put("/usuarios/me/password", requireAuth, c.cambiarPassword); //      cambiar contraseña

// Recuperación de contraseña
router.post("/recuperaciones", c.solicitarRecuperacion); //     envía el enlace por correo
router.patch("/recuperaciones/:token", c.restablecerPassword); // usa el enlace y pone la contraseña nueva

// Catálogos de los formularios
router.get("/catalogos/carreras", c.listarCarreras);
router.get("/catalogos/almacenes", c.listarAlmacenes);

// Aprobación de encargados (solo jefe de laboratorio)
router.get("/encargados", requireAuth, requireRol("JEFE"), c.listarEncargados); // ?estado=PENDIENTE
router.patch("/encargados/:id", requireAuth, requireRol("JEFE"), c.cambiarEstadoEncargado); // { estado }

export default router;
