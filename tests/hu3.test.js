// Pruebas de HU-3. Necesitan la base levantada y con seed: npm run db:up && npm run migrate && npm run seed
// Cada prueba crea sus propios datos (correos test.hu3.*) y los borra al terminar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { iniciarServidor, cliente } from './ayuda.js';
import { prisma } from '../src/lib/prisma.js';
import { hoyISO, sumarDias } from '../src/compartido/prestamos.js';

const PASSWORD = process.env.SEED_PASSWORD || 'Prueba123';
const sufijo = Date.now();
const hoy = hoyISO();

let srv;
let equipo; // equipo con unidades disponibles
let ana; // estudiante sin deuda
let beto; // estudiante con deuda
let curso;
const creados = []; // códigos de solicitudes creadas por las pruebas

async function crearEstudiante(nombre) {
  return prisma.usuario.create({
    data: {
      correo: `test.hu3.${nombre}${sufijo}@aloe.ulima.edu.pe`,
      passwordHash: await bcrypt.hash(PASSWORD, 10),
      nombres: nombre, apellidos: 'Prueba HU3', rol: 'ESTUDIANTE',
    },
  });
}

async function sesion(usuario) {
  const pedir = cliente(srv.base);
  const r = await pedir('POST', '/api/auth/login', { correo: usuario.correo, password: PASSWORD });
  assert.equal(r.status, 200);
  return pedir;
}

before(async () => {
  srv = await iniciarServidor();
  ana = await crearEstudiante('ana');
  beto = await crearEstudiante('beto');
  curso = (await prisma.curso.findFirst()).nombre;
  const candidatos = await prisma.equipo.findMany({ where: { duracionDias: { gte: 3 } }, include: { unidades: true } });
  equipo = candidatos.find((e) => e.unidades.some((u) => u.estado === 'DISPONIBLE'));
  assert.ok(equipo && curso, 'falta el seed (npm run seed)');

  // Deuda de beto: una devolución con penalidad y ningún pago.
  const unidad = equipo.unidades[0].codigo;
  const previa = await prisma.solicitud.create({
    data: {
      codigo: `TEST3-${sufijo}`, estudianteId: beto.id, equipoId: equipo.id, curso, motivo: 'Préstamo anterior de prueba',
      inicio: new Date(sumarDias(hoy, -9)), fin: new Date(sumarDias(hoy, -6)), estado: 'ENTREGADA',
    },
  });
  const prestamo = await prisma.prestamo.create({
    data: {
      codigo: `TEST3-${sufijo}`, solicitudId: previa.id, estudianteId: beto.id, unidadCodigo: unidad,
      inicio: new Date(sumarDias(hoy, -9)), fin: new Date(sumarDias(hoy, -6)), fechaEntrega: new Date(),
      accesorios: [], tarifa: 10, estado: 'DEVUELTO',
    },
  });
  await prisma.devolucion.create({
    data: { prestamoId: prestamo.id, fecha: new Date(), estadoEquipo: 'Sin novedades', accesorios: [], diasRetraso: 3, penalidad: 30 },
  });
});

after(async () => {
  const ids = [ana.id, beto.id];
  const prestamos = await prisma.prestamo.findMany({ where: { estudianteId: { in: ids } }, select: { id: true } });
  await prisma.devolucion.deleteMany({ where: { prestamoId: { in: prestamos.map((p) => p.id) } } });
  await prisma.prestamo.deleteMany({ where: { estudianteId: { in: ids } } });
  await prisma.solicitud.deleteMany({ where: { estudianteId: { in: ids } } });
  await prisma.usuario.deleteMany({ where: { id: { in: ids } } });
  await srv.cerrar();
});

const valida = () => ({
  equipoId: equipo.id, curso, motivo: 'Práctica calificada del laboratorio de circuitos',
  inicio: hoy, fin: sumarDias(hoy, 2),
});

test('catálogos: lista cursos y consulta disponibilidad con fechas válidas', async () => {
  const pedir = cliente(srv.base);
  const cursos = await pedir('GET', '/api/catalogos/cursos');
  assert.equal(cursos.status, 200);
  assert.ok(cursos.body.cursos.includes(curso));

  assert.equal((await pedir('GET', `/api/equipos/${equipo.id}/disponibilidad?inicio=ayer&fin=hoy`)).status, 400);
  const disp = await pedir('GET', `/api/equipos/${equipo.id}/disponibilidad?inicio=${hoy}&fin=${sumarDias(hoy, 2)}`);
  assert.equal(disp.status, 200);
  assert.ok(disp.body.disponibles >= 1);
});

test('acceso: sin sesión 401 y un encargado no puede solicitar (403)', async () => {
  assert.equal((await cliente(srv.base)('POST', '/api/solicitudes', valida())).status, 401);
  const encargado = cliente(srv.base);
  await encargado('POST', '/api/auth/login', { correo: 'encargado.demo@ulima.edu.pe', password: PASSWORD });
  assert.equal((await encargado('POST', '/api/solicitudes', valida())).status, 403);
});

test('crear: valida campos, guarda con código PRE-AAAA-NNNN y aparece en mis solicitudes', async () => {
  const pedir = await sesion(ana);
  const mala = await pedir('POST', '/api/solicitudes', { ...valida(), motivo: 'corto', fin: hoy });
  assert.equal(mala.status, 400);
  assert.ok(mala.body.errores.motivo && mala.body.errores.fin);

  const r = await pedir('POST', '/api/solicitudes', valida());
  assert.equal(r.status, 201);
  assert.match(r.body.solicitud.codigo, /^PRE-\d{4}-\d{4}$/);
  assert.equal(r.body.solicitud.estado, 'ENVIADA');
  creados.push(r.body.solicitud.codigo);

  const mias = await pedir('GET', '/api/solicitudes/mias');
  assert.equal(mias.status, 200);
  assert.ok(mias.body.solicitudes.some((s) => s.codigo === r.body.solicitud.codigo));
  assert.equal((await pedir('GET', `/api/solicitudes/${r.body.solicitud.codigo}`)).status, 200);

  // Otro estudiante no ve la solicitud de Ana
  const otro = await sesion(beto);
  assert.equal((await otro('GET', `/api/solicitudes/${r.body.solicitud.codigo}`)).status, 404);
});

test('cancelar: pasa a CANCELADA y no se puede cancelar dos veces', async () => {
  const pedir = await sesion(ana);
  const codigo = creados[0];
  const r = await pedir('PATCH', `/api/solicitudes/${codigo}/cancelar`);
  assert.equal(r.status, 200);
  assert.equal(r.body.solicitud.estado, 'CANCELADA');
  assert.equal((await pedir('PATCH', `/api/solicitudes/${codigo}/cancelar`)).status, 409);
});

test('deuda: un estudiante con penalidad pendiente no puede solicitar (409)', async () => {
  const pedir = await sesion(beto);
  const r = await pedir('POST', '/api/solicitudes', valida());
  assert.equal(r.status, 409);
  assert.match(r.body.error, /deuda/);
});
