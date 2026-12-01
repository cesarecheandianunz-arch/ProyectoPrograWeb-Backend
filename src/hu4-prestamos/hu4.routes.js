// HU-4 · Bandeja del encargado, entrega y préstamos activos
// Pantallas: hu4/Bandeja, RegistrarEntrega, Constancia, Prestamos
import { Router } from 'express';
import { requireAuth, requireRol } from '../middlewares/auth.js';
import * as c from './hu4.controller.js';

const router = Router();
const encargado = [requireAuth, requireRol('ENCARGADO', 'JEFE')];

// Bandeja de solicitudes
router.get('/encargado/solicitudes', ...encargado, c.listarSolicitudes);                       // ?estado=ENVIADA&buscar=&equipoId=&categoria=&desde=&hasta=
router.get('/encargado/solicitudes/:codigo', ...encargado, c.obtenerSolicitud);
router.get('/encargado/solicitudes/:codigo/unidades', ...encargado, c.unidadesParaAprobar);    // unidades asignables al aprobar
router.patch('/encargado/solicitudes/:codigo/aprobar', ...encargado, c.aprobar);               // { unidadCodigo, autorizacionDocente }
router.patch('/encargado/solicitudes/:codigo/rechazar', ...encargado, c.rechazar);             // { motivo }

// Entrega y préstamos vigentes
router.post('/encargado/prestamos', ...encargado, c.registrarEntrega);                         // { solicitudCodigo, accesorios, observaciones, fecha? }
router.get('/encargado/prestamos', ...encargado, c.listarPrestamos);                           // ?estado=ACTIVO&vencidos=true&buscar=
router.get('/encargado/resumen', ...encargado, c.resumen);                                     // contadores del panel
router.get('/prestamos/:codigo/constancia', requireAuth, c.constancia);                        // encargado: cualquiera · estudiante: la suya

export default router;
