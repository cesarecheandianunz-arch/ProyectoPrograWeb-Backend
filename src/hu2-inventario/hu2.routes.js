
import { Router } from 'express';

// Middlewares compartidos de autenticación
import {
    requireAuth,
    requireRol
} from '../middlewares/auth.js';

// Importar los controladores de nuestra HU-2
import {
    obtenerEquipos,
    obtenerEquipoPorId,
    obtenerCategorias,
    crearEquipo,
    actualizarEquipo,
    obtenerUnidades,
    crearUnidad,
    cambiarEstadoUnidad,
    eliminarEquipo
} from './hu2.controller.js';

// Crear nuestro Router
const router = Router();

// Middlewares para operaciones administrativas
const encargado = [
    requireAuth,
    requireRol('ENCARGADO', 'JEFE')
];


// ==================================================
// RUTAS PÚBLICAS
// ==================================================

// Listar equipos
router.get('/equipos', obtenerEquipos);

// Consultar equipo por ID
router.get('/equipos/:id', obtenerEquipoPorId);

// Listar categorías
router.get('/catalogos/categorias', obtenerCategorias);


// ==================================================
// RUTAS PROTEGIDAS: EQUIPOS
// ==================================================

// Registrar equipo
router.post('/equipos', ...encargado, crearEquipo);

// Actualizar equipo
router.put('/equipos/:id', ...encargado, actualizarEquipo);

// Eliminar equipo
router.delete('/equipos/:id', ...encargado, eliminarEquipo);


// ==================================================
// RUTAS PROTEGIDAS: UNIDADES
// ==================================================

// Consultar unidades de un equipo
router.get(
    '/equipos/:id/unidades',
    ...encargado,
    obtenerUnidades
);

// Registrar una nueva unidad
router.post(
    '/equipos/:id/unidades',
    ...encargado,
    crearUnidad
);

// Cambiar estado y registrar historial
router.patch(
    '/unidades/:codigo',
    ...encargado,
    cambiarEstadoUnidad
);


// Exportar el Router para utilizarlo en app.js
export default router;
