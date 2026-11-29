// HU-5 · Devoluciones, renovaciones, historial y pagos
// Pantallas: hu5/Devolucion, Renovacion, Historial
// Responsable: ____________
//
// Cómo implementar: crea hu5.controller.js en esta carpeta (mira hu1-cuentas como ejemplo).
// Penalidad = días de retraso × tarifa del préstamo (Prestamo.tarifa).
import { Router } from 'express';
import { requireAuth, requireRol } from '../middlewares/auth.js';
import { pendiente } from '../lib/errores.js';
import * as c from './hu5.controller.js';

const router = Router();
const encargado = [requireAuth, requireRol('ENCARGADO', 'JEFE')];
const estudiante = [requireAuth, requireRol('ESTUDIANTE')];

router.post('/encargado/prestamos/:codigo/devolucion', ...encargado, c.registrarDevolucion);
router.post('/prestamos/:codigo/renovacion', ...estudiante, c.renovarPrestamo);
router.get('/historial', ...estudiante, c.miHistorial);
router.get('/encargado/historial', ...encargado, c.historialEncargado);
router.post('/encargado/pagos', ...encargado, c.registrarPago);

export default router;
