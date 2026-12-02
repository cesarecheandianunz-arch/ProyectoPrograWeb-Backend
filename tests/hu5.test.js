// Pruebas de HU-5. Necesitan la base levantada y con seed: npm run db:up && npm run migrate && npm run seed
// Crean su propio equipo, unidades, estudiante y préstamos, y los borran al terminar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { iniciarServidor, cliente } from './ayuda.js';
import { prisma } from '../src/lib/prisma.js';
import { hoyISO, sumarDias } from '../src/compartido/prestamos.js';

const PASSWORD = process.env.SEED_PASSWORD || 'Prueba123';
const sufijo = Date.now();
const hoy = hoyISO();
const fecha = (d) => new Date(d + 'T00:00:00Z');

let srv;
let encargado; // cliente con sesión de encargado
let alumno; // cliente con sesión del estudiante
let eva; // estudiante de prueba
let equipo;
const codigo = (letra) => `T5-${sufijo}-${letra}`;

// Crea solicitud ENTREGADA + préstamo ACTIVO sobre la unidad indicada
async function prestamoActivo(letra, unidadCodigo, inicio, fin, fechaEntrega = fecha(inicio)) {
  const solicitud = await prisma.solicitud.create({
    data: {
      codigo: codigo(letra), estudianteId: eva.id, equipoId: equipo.id, curso: 'Curso de prueba',
      motivo: 'Préstamo de prueba de HU-5', inicio: fecha(inicio), fin: fecha(fin), estado: 'ENTREGADA', unidadCodigo,
    },
  });
  return prisma.prestamo.create({
    data: {
      codigo: codigo(letra), solicitudId: solicitud.id, estudianteId: eva.id, unidadCodigo,
      inicio: fecha(inicio), fin: fecha(fin), fechaEntrega,
      accesorios: [{ nombre: 'Cable USB', entregado: true }], tarifa: 10,
    },
  });
}

before(async () => {
  srv = await iniciarServidor();
  const categoria = await prisma.categoria.findFirst();
  assert.ok(categoria, 'falta el seed (npm run seed)');
  equipo = await prisma.equipo.create({
    data: {
      nombre: `Equipo prueba HU5 ${sufijo}`, marca: 'Prueba', modelo: 'T5', categoriaId: categoria.id,
      fotografias: [], accesorios: ['Cable USB'], permiteRenovacion: true, duracionDias: 5, penalidadDiaria: 10,
    },
  });
  for (const letra of ['A', 'B', 'C']) {
    await prisma.unidad.create({ data: { codigo: codigo('U' + letra), equipoId: equipo.id, ubicacion: 'Prueba', estado: 'PRESTADA' } });
  }
  eva = await prisma.usuario.create({
    data: {
      correo: `test.hu5.eva${sufijo}@aloe.ulima.edu.pe`, passwordHash: await bcrypt.hash(PASSWORD, 10),
      nombres: 'Eva', apellidos: 'Prueba HU5', rol: 'ESTUDIANTE',
    },
  });
  await prestamoActivo('R', codigo('UA'), hoy, sumarDias(hoy, 3)); // para renovar
  await prestamoActivo('D', codigo('UB'), sumarDias(hoy, -6), sumarDias(hoy, -2)); // vencido hace 2 días
  // Entregado hoy a las 23:30 de Lima: en UTC ya es el día siguiente (04:30)
  await prestamoActivo('N', codigo('UC'), hoy, sumarDias(hoy, 3), new Date(hoy + 'T23:30:00-05:00'));

  encargado = cliente(srv.base);
  assert.equal((await encargado('POST', '/api/auth/login', { correo: 'encargado.demo@ulima.edu.pe', password: PASSWORD })).status, 200);
  alumno = cliente(srv.base);
  assert.equal((await alumno('POST', '/api/auth/login', { correo: eva.correo, password: PASSWORD })).status, 200);
});

after(async () => {
  const prestamos = await prisma.prestamo.findMany({ where: { estudianteId: eva.id }, select: { id: true } });
  const ids = prestamos.map((p) => p.id);
  await prisma.renovacion.deleteMany({ where: { prestamoId: { in: ids } } });
  await prisma.devolucion.deleteMany({ where: { prestamoId: { in: ids } } });
  await prisma.prestamo.deleteMany({ where: { id: { in: ids } } });
  await prisma.solicitud.deleteMany({ where: { estudianteId: eva.id } });
  await prisma.pago.deleteMany({ where: { estudianteId: eva.id } });
  await prisma.unidad.deleteMany({ where: { equipoId: equipo.id } });
  await prisma.equipo.delete({ where: { id: equipo.id } });
  await prisma.usuario.delete({ where: { id: eva.id } });
  await srv.cerrar();
});

test('renovación: el estudiante renueva una vez y la segunda se rechaza', async () => {
  const r = await alumno('POST', `/api/prestamos/${codigo('R')}/renovacion`);
  assert.equal(r.status, 200);
  assert.equal(r.body.prestamo.fin.slice(0, 10), sumarDias(hoy, 8)); // fin + 5 días del equipo
  assert.equal((await alumno('POST', `/api/prestamos/${codigo('R')}/renovacion`)).status, 400);
  assert.equal((await encargado('POST', `/api/prestamos/${codigo('R')}/renovacion`)).status, 403);
});

test('devolución: calcula el retraso y la penalidad, libera la unidad y no se repite', async () => {
  const ruta = `/api/encargado/prestamos/${codigo('D')}/devolucion`;
  const cuerpo = { fecha: hoy, estadoRetorno: 'Sin novedades', accesorios: [{ nombre: 'Cable USB', devuelto: true }], descripcion: '', mantenimiento: false };
  assert.equal((await encargado('POST', ruta, { ...cuerpo, estadoRetorno: 'Perdido' })).status, 400);

  const r = await encargado('POST', ruta, cuerpo);
  assert.equal(r.status, 201);
  assert.equal(r.body.calculo.retraso, 2);
  assert.equal(r.body.calculo.penalidad, 20);
  const unidad = await prisma.unidad.findUnique({ where: { codigo: codigo('UB') } });
  assert.equal(unidad.estado, 'DISPONIBLE');
  assert.equal((await encargado('POST', ruta, cuerpo)).status, 409);
});

test('historial y pago: muestra la deuda, valida el monto y la deja en cero', async () => {
  assert.equal((await encargado('GET', '/api/encargado/historial?estudianteId=abc')).status, 400);
  const h = await encargado('GET', `/api/encargado/historial?estudianteId=${eva.id}`);
  assert.equal(h.status, 200);
  assert.equal(h.body.estudiantes[0].resumen.deuda, 20);

  assert.equal((await encargado('POST', '/api/encargado/pagos', { estudianteId: eva.id, monto: 50 })).status, 400);
  const p = await encargado('POST', '/api/encargado/pagos', { estudianteId: eva.id, monto: 20, nota: 'Pago de prueba' });
  assert.equal(p.status, 201);
  assert.equal(p.body.deudaRestante, 0);
  assert.equal((await encargado('POST', '/api/encargado/pagos', { estudianteId: eva.id, monto: 1 })).status, 400);

  const mio = await alumno('GET', '/api/historial');
  assert.equal(mio.status, 200);
  assert.equal(mio.body.resumen.totalPrestamos, 3);
  assert.equal(mio.body.resumen.deuda, 0);
});

test('devolución: una entrega de noche en Lima se puede devolver el mismo día (zona horaria)', async () => {
  const r = await encargado('POST', `/api/encargado/prestamos/${codigo('N')}/devolucion`, {
    fecha: hoy, estadoRetorno: 'Sin novedades', accesorios: [{ nombre: 'Cable USB', devuelto: true }], descripcion: '', mantenimiento: false,
  });
  assert.equal(r.status, 201, r.body?.error);
  assert.equal(r.body.calculo.retraso, 0);
});
