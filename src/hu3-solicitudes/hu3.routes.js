// HU-3 · Catálogo y solicitudes del estudiante
// Pantallas: hu3/Catalogo, DetalleCatalogo, Solicitar, MisSolicitudes, DetalleSolicitud
// El estudiante de la sesión está en req.auth.id (no se recibe en el body).
import { Router } from 'express';
import { requireAuth, requireRol } from '../middlewares/auth.js';
import * as c from './hu3.controller.js';

const router = Router();
const estudiante = [requireAuth, requireRol('ESTUDIANTE')];

router.get('/catalogos/cursos', c.listarCursos);                        // { cursos: [nombre] }
router.get('/equipos/:id/disponibilidad', c.consultarDisponibilidad);   // ?inicio=AAAA-MM-DD&fin=AAAA-MM-DD

router.post('/solicitudes', ...estudiante, c.crearSolicitud);           // { equipoId, curso, motivo, inicio, fin }
router.get('/solicitudes/mias', ...estudiante, c.listarMisSolicitudes);
router.get('/solicitudes/:codigo', ...estudiante, c.obtenerMiSolicitud);
router.patch('/solicitudes/:codigo/cancelar', ...estudiante, c.cancelarSolicitud);

export default router;
