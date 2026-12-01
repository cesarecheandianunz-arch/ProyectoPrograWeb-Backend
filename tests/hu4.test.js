// Pruebas de HU-4. Necesitan la base levantada y con seed: npm run db:up && npm run migrate && npm run seed
// Cada prueba crea sus propios datos (prefijo TEST-) y los borra al terminar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { iniciarServidor, cliente } from './ayuda.js';
import { prisma } from '../src/lib/prisma.js';
import { hoyISO, sumarDias } from '../src/compartido/prestamos.js';

const PASSWORD = process.env.SEED_PASSWORD || 'Prueba123';
const sufijo = Date.now();
const codigo = (letra) => `TEST-${sufijo}-${letra}`;
const hoy = hoyISO();

let srv;
let encargado; // cliente con sesión de encargado
let estudiante; // alumno de prueba
let deudor; // alumno con deuda
let unidades; // unidades libres de un equipo que no pide autorización
let equipo;

function solicitudDe(letra, usuario, extra = {}) {
  return prisma.solicitud.create({
    data: {
      codigo: codigo(letra), estudianteId: usuario.id, equipoId: equipo.id,
      curso: 'Curso de prueba', motivo: 'Motivo de prueba para la bandeja del encargado',
      inicio: new Date(hoy), fin: new Date(sumarDias(hoy, 3)), ...extra,
    },
  });
}

before(async () => {
  srv = await iniciarServidor();
  encargado = cliente(srv.base);
  const login = await encargado('POST', '/api/auth/login', { correo: 'encargado.demo@ulima.edu.pe', password: PASSWORD });
  assert.equal(login.status, 200, 'falta el seed (npm run seed)');

  const crear = (nombre) => prisma.usuario.create({
    data: { correo: `test.hu4.${nombre}${sufijo}@aloe.ulima.edu.pe`, passwordHash: 'no-se-usa', nombres: nombre, apellidos: 'Prueba HU4', rol: 'ESTUDIANTE' },
  });
  estudiante = await crear('ana');
  deudor = await crear('beto');

  // Un equipo sin autorización del docente y con al menos 2 unidades disponibles.
  const candidatos = await prisma.equipo.findMany({ where: { requiereAutorizacion: false }, include: { unidades: true } });
  equipo = candidatos.find((e) => e.unidades.filter((u) => u.estado === 'DISPONIBLE').length >= 2);
  assert.ok(equipo, 'el seed debe tener un equipo sin autorización con 2 unidades disponibles');
  unidades = equipo.unidades.filter((u) => u.estado === 'DISPONIBLE');

  // Deuda de "beto": una devolución con penalidad y ningún pago.
  const previa = await solicitudDe('DEUDA-S', deudor, { estado: 'ENTREGADA', unidadCodigo: unidades[1].codigo });
  const prestamo = await prisma.prestamo.create({
    data: {
      codigo: codigo('DEUDA-S'), solicitudId: previa.id, estudianteId: deudor.id, unidadCodigo: unidades[1].codigo,
      inicio: new Date(sumarDias(hoy, -9)), fin: new Date(sumarDias(hoy, -6)), fechaEntrega: new Date(),
      accesorios: [], tarifa: 10, estado: 'DEVUELTO',
    },
  });
  await prisma.devolucion.create({ data: { prestamoId: prestamo.id, fecha: new Date(), estadoEquipo: 'Sin novedades', accesorios: [], diasRetraso: 3, penalidad: 30 } });
});

after(async () => {
  const codigos = { startsWith: `TEST-${sufijo}-` };
  const prestamos = await prisma.prestamo.findMany({ where: { codigo: codigos }, select: { id: true } });
  await prisma.devolucion.deleteMany({ where: { prestamoId: { in: prestamos.map((p) => p.id) } } });
  await prisma.prestamo.deleteMany({ where: { codigo: codigos } });
  await prisma.solicitud.deleteMany({ where: { codigo: codigos } });
  await prisma.unidad.updateMany({ where: { codigo: { in: unidades.map((u) => u.codigo) } }, data: { estado: 'DISPONIBLE' } });
  await prisma.usuario.deleteMany({ where: { id: { in: [estudiante.id, deudor.id] } } });
  await srv.cerrar();
});

test('acceso: sin sesión 401 y un estudiante no entra al panel (403)', async () => {
  const anonimo = cliente(srv.base);
  assert.equal((await anonimo('GET', '/api/encargado/solicitudes')).status, 401);
  assert.equal((await anonimo('GET', '/api/prestamos/PRE-X/constancia')).status, 401);

  const alumno = cliente(srv.base);
  await alumno('POST', '/api/auth/login', { correo: 'rmendoza@aloe.ulima.edu.pe', password: PASSWORD });
  assert.equal((await alumno('GET', '/api/encargado/solicitudes')).status, 403);
  assert.equal((await alumno('POST', '/api/encargado/prestamos', {})).status, 403);
});

test('bandeja: lista con filtro por estado y devuelve los conteos', async () => {
  await solicitudDe('LISTA', estudiante);
  const r = await encargado('GET', `/api/encargado/solicitudes?estado=ENVIADA&buscar=${encodeURIComponent('Prueba HU4')}`);
  assert.equal(r.status, 200);
  const fila = r.body.solicitudes.find((s) => s.codigo === codigo('LISTA'));
  assert.ok(fila);
  assert.equal(fila.estado, 'ENVIADA');
  assert.equal(fila.estudiante, 'ana Prueba HU4');
  assert.equal(fila.inicio, hoy);
  assert.ok(r.body.conteos.ENVIADA >= 1);

  assert.equal((await encargado('GET', '/api/encargado/solicitudes?estado=INVENTADO')).status, 400);
  assert.equal((await encargado('GET', '/api/encargado/solicitudes?desde=ayer')).status, 400);
});

test('rechazar: exige motivo, guarda el motivo y no se puede resolver dos veces', async () => {
  await solicitudDe('RECHAZO', estudiante);
  const ruta = `/api/encargado/solicitudes/${codigo('RECHAZO')}/rechazar`;
  assert.equal((await encargado('PATCH', ruta, { motivo: '   ' })).status, 400);

  const ok = await encargado('PATCH', ruta, { motivo: 'Sin unidades disponibles: todas están reservadas' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.solicitud.estado, 'RECHAZADA');
  assert.match(ok.body.solicitud.motivoRechazo, /Sin unidades/);

  assert.equal((await encargado('PATCH', ruta, { motivo: 'otra vez' })).status, 409);
  assert.equal((await encargado('PATCH', '/api/encargado/solicitudes/NO-EXISTE/rechazar', { motivo: 'x' })).status, 404);
});

test('aprobar: unidad inválida 400, estudiante con deuda 409, y asigna la unidad elegida', async () => {
  await solicitudDe('APROBAR', estudiante);
  await solicitudDe('DEUDA', deudor);

  const libres = await encargado('GET', `/api/encargado/solicitudes/${codigo('APROBAR')}/unidades`);
  assert.equal(libres.status, 200);
  assert.ok(libres.body.unidades.some((u) => u.codigo === unidades[0].codigo));

  const ruta = `/api/encargado/solicitudes/${codigo('APROBAR')}/aprobar`;
  assert.equal((await encargado('PATCH', ruta, {})).status, 400);
  assert.equal((await encargado('PATCH', ruta, { unidadCodigo: 'INV-NO-EXISTE' })).status, 400);

  const deuda = await encargado('PATCH', `/api/encargado/solicitudes/${codigo('DEUDA')}/aprobar`, { unidadCodigo: unidades[0].codigo });
  assert.equal(deuda.status, 409);
  assert.match(deuda.body.error, /deuda/i);

  const ok = await encargado('PATCH', ruta, { unidadCodigo: unidades[0].codigo });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.solicitud.estado, 'APROBADA');
  assert.equal(ok.body.solicitud.unidad, unidades[0].codigo);

  // La unidad aprobada ya no se ofrece a otra solicitud que cruce las mismas fechas.
  await solicitudDe('OTRA', estudiante);
  const otra = await encargado('GET', `/api/encargado/solicitudes/${codigo('OTRA')}/unidades`);
  assert.ok(!otra.body.unidades.some((u) => u.codigo === unidades[0].codigo));
  assert.equal((await encargado('PATCH', `/api/encargado/solicitudes/${codigo('OTRA')}/aprobar`, { unidadCodigo: unidades[0].codigo })).status, 400);
});

test('entrega: crea el préstamo, marca la unidad prestada y genera la constancia', async () => {
  const solicitud = codigo('ENTREGA');
  const unidad = unidades[1]; // la [0] quedó reservada por la prueba anterior
  await solicitudDe('ENTREGA', estudiante);
  const aprobada = await encargado('PATCH', `/api/encargado/solicitudes/${solicitud}/aprobar`, { unidadCodigo: unidad.codigo });
  assert.equal(aprobada.status, 200);

  // Una solicitud sin aprobar no se puede entregar.
  await solicitudDe('SINAPROBAR', estudiante);
  assert.equal((await encargado('POST', '/api/encargado/prestamos', { solicitudCodigo: codigo('SINAPROBAR') })).status, 409);

  // Fecha futura: rechazada.
  const futura = `${sumarDias(hoy, 1)}T09:00`;
  assert.equal((await encargado('POST', '/api/encargado/prestamos', { solicitudCodigo: solicitud, fecha: futura })).status, 400);

  const ok = await encargado('POST', '/api/encargado/prestamos', {
    solicitudCodigo: solicitud, observaciones: 'Equipo operativo', fecha: `${hoy}T09:00`,
    accesorios: [{ nombre: 'Cable', entregado: true }, { nombre: 'Estuche', entregado: false }],
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.prestamo.codigo, solicitud);
  assert.equal(ok.body.prestamo.estado, 'ACTIVO');
  assert.equal(ok.body.prestamo.fechaEntrega, `${hoy}T09:00`);
  assert.equal(ok.body.prestamo.accesorios[1].entregado, false);

  assert.equal((await prisma.unidad.findUnique({ where: { codigo: unidad.codigo } })).estado, 'PRESTADA');
  assert.equal((await prisma.solicitud.findUnique({ where: { codigo: solicitud } })).estado, 'ENTREGADA');

  // Entregar dos veces la misma solicitud no es posible.
  assert.equal((await encargado('POST', '/api/encargado/prestamos', { solicitudCodigo: solicitud })).status, 409);

  const c = await encargado('GET', `/api/prestamos/${solicitud}/constancia`);
  assert.equal(c.status, 200);
  assert.equal(c.body.constancia.unidad, unidad.codigo);
  assert.equal(c.body.constancia.estudianteCorreo, estudiante.correo);

  // Otro estudiante no ve la constancia ajena (404).
  const otro = cliente(srv.base);
  await otro('POST', '/api/auth/login', { correo: 'rmendoza@aloe.ulima.edu.pe', password: PASSWORD });
  assert.equal((await otro('GET', `/api/prestamos/${solicitud}/constancia`)).status, 404);

  // La solicitud ahora aparece como ENTREGADA en la bandeja.
  const lista = await encargado('GET', '/api/encargado/solicitudes?estado=ENTREGADA');
  assert.ok(lista.body.solicitudes.some((s) => s.codigo === solicitud));
});

test('préstamos vigentes: lista el préstamo con días restantes y datos de renovación', async () => {
  const r = await encargado('GET', '/api/encargado/prestamos?estado=ACTIVO');
  assert.equal(r.status, 200);
  const fila = r.body.prestamos.find((p) => p.codigo === codigo('ENTREGA'));
  assert.ok(fila);
  assert.equal(fila.dias, 3);
  assert.equal(typeof fila.admiteRenovacion, 'boolean');
  assert.equal(typeof fila.motivoNoRenovar, 'string');

  const vencidos = await encargado('GET', '/api/encargado/prestamos?vencidos=true');
  assert.ok(vencidos.body.prestamos.every((p) => p.dias < 0));
  assert.equal((await encargado('GET', '/api/encargado/prestamos?estado=XYZ')).status, 400);

  const resumen = await encargado('GET', '/api/encargado/resumen');
  assert.equal(resumen.status, 200);
  assert.ok(resumen.body.activos >= 1);
});
