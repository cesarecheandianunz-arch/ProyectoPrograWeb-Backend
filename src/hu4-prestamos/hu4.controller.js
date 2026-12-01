// HU-4 · Bandeja del encargado, entrega y préstamos activos
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/errores.js';
// Las MISMAS reglas de fechas y disponibilidad que usa el front (un solo archivo para ambos lados).
import { hoyISO, fechaValida, diasEntre, sumarDias, unidadesDisponibles, motivoNoRenovar } from '../compartido/prestamos.js';

// ---------- utilidades ----------

const texto = (valor) => (valor == null ? '' : String(valor));

// @db.Date llega como Date en UTC a medianoche: se devuelve como 'AAAA-MM-DD'.
const dia = (fecha) => (fecha ? fecha.toISOString().slice(0, 10) : null);

// La entrega se guarda como instante real, pero el front la maneja en hora de Lima ('AAAA-MM-DDTHH:mm').
function aHoraLima(fecha) {
  return fecha.toLocaleString('sv-SE', { timeZone: 'America/Lima' }).replace(' ', 'T').slice(0, 16);
}
function ahoraLima() {
  return aHoraLima(new Date());
}
// Lima no usa horario de verano: siempre UTC-5.
const desdeHoraLima = (texto16) => new Date(texto16 + ':00-05:00');

const dinero = (valor) => Number(Number(valor ?? 0).toFixed(2));

// Estados que ve el front. La BD no tiene DEVUELTA: una solicitud ENTREGADA cuyo préstamo
// ya fue devuelto se muestra como DEVUELTA.
const ESTADOS_VISIBLES = ['ENVIADA', 'APROBADA', 'RECHAZADA', 'ENTREGADA', 'DEVUELTA', 'CANCELADA'];

function estadoVisible(solicitud) {
  if (solicitud.estado === 'ENTREGADA' && solicitud.prestamo?.estado === 'DEVUELTO') return 'DEVUELTA';
  return solicitud.estado;
}

// Deuda = penalidades de las devoluciones − pagos registrados (las llena HU-5).
async function deudasDe(ids, db = prisma) {
  const mapa = new Map(ids.map((id) => [id, 0]));
  if (ids.length === 0) return mapa;
  const devoluciones = await db.devolucion.findMany({
    where: { prestamo: { estudianteId: { in: ids } } },
    select: { penalidad: true, prestamo: { select: { estudianteId: true } } },
  });
  for (const d of devoluciones) mapa.set(d.prestamo.estudianteId, mapa.get(d.prestamo.estudianteId) + Number(d.penalidad));
  const pagos = await db.pago.groupBy({ by: ['estudianteId'], where: { estudianteId: { in: ids } }, _sum: { monto: true } });
  for (const p of pagos) mapa.set(p.estudianteId, mapa.get(p.estudianteId) - Number(p._sum.monto ?? 0));
  for (const [id, valor] of mapa) mapa.set(id, Math.max(0, dinero(valor)));
  return mapa;
}

// Códigos de unidades del equipo que se pueden asignar en ese rango.
// Se arman los datos con la forma que esperan las reglas compartidas del front.
async function unidadesLibres(equipoId, inicio, fin, excluirCodigo, db = prisma) {
  const ETIQUETA_UNIDAD = { DISPONIBLE: 'Disponible', PRESTADA: 'Prestada', MANTENIMIENTO: 'Mantenimiento', BAJA: 'Dada de baja' };
  const [unidades, aprobadas, activos] = await Promise.all([
    db.unidad.findMany({ where: { equipoId }, orderBy: { codigo: 'asc' } }),
    db.solicitud.findMany({ where: { equipoId, estado: 'APROBADA', unidadCodigo: { not: null } } }),
    db.prestamo.findMany({ where: { estado: 'ACTIVO', unidad: { equipoId } } }),
  ]);
  const libres = unidadesDisponibles(
    equipoId,
    inicio,
    fin,
    unidades.map((u) => ({ codigo: u.codigo, equipoId: u.equipoId, estado: ETIQUETA_UNIDAD[u.estado] })),
    aprobadas.map((s) => ({ codigo: s.codigo, estado: 'Aprobada', unidad: s.unidadCodigo, inicio: dia(s.inicio), fin: dia(s.fin) })),
    activos.map((p) => ({ codigo: p.codigo, estado: 'Activo', unidad: p.unidadCodigo, inicio: dia(p.inicio), fin: dia(p.fin) })),
    excluirCodigo,
  );
  const codigos = new Set(libres.map((u) => u.codigo));
  return unidades.filter((u) => codigos.has(u.codigo));
}

const INCLUIR_SOLICITUD = {
  equipo: { include: { categoria: true } },
  estudiante: true,
  prestamo: { select: { estado: true } },
};

function formatearSolicitud(s, deuda = 0) {
  return {
    codigo: s.codigo,
    estado: estadoVisible(s),
    equipoId: s.equipoId,
    equipo: s.equipo.nombre,
    categoria: s.equipo.categoria?.nombre ?? null,
    estudianteId: s.estudianteId,
    estudiante: `${s.estudiante.nombres} ${s.estudiante.apellidos}`,
    carrera: s.estudiante.carrera,
    curso: s.curso,
    motivo: s.motivo,
    inicio: dia(s.inicio),
    fin: dia(s.fin),
    unidad: s.unidadCodigo,
    autorizacion: s.autorizacionDocente,
    requiereAutorizacion: s.equipo.requiereAutorizacion,
    motivoRechazo: s.motivoRechazo,
    creada: s.creadaEn.toISOString(),
    deuda,
  };
}

async function buscarSolicitud(codigo, db = prisma) {
  const solicitud = await db.solicitud.findUnique({ where: { codigo }, include: INCLUIR_SOLICITUD });
  if (!solicitud) throw new HttpError(404, { error: 'Solicitud no encontrada.' });
  return solicitud;
}

// Aprobar y entregar leen y escriben varias tablas: una transacción serializable evita que dos
// encargados asignen la misma unidad a la vez (el segundo recibe 409 y reintenta).
async function enTransaccion(funcion) {
  try {
    return await prisma.$transaction(funcion, { isolationLevel: 'Serializable' });
  } catch (err) {
    if (err?.code === 'P2034') throw new HttpError(409, { error: 'Otro encargado modificó los mismos datos. Intenta de nuevo.' });
    throw err;
  }
}

// ---------- bandeja de solicitudes ----------

// GET /encargado/solicitudes?estado=ENVIADA&buscar=&equipoId=&categoria=&desde=&hasta=
export async function listarSolicitudes(req, res) {
  const { estado, buscar, equipoId, categoria, desde, hasta } = req.query;
  for (const valor of [estado, buscar, equipoId, categoria, desde, hasta]) {
    if (valor !== undefined && typeof valor !== 'string') throw new HttpError(400, { error: 'Filtros inválidos.' });
  }
  if (estado && !ESTADOS_VISIBLES.includes(estado)) throw new HttpError(400, { error: 'Estado inválido.' });
  if ((desde && !fechaValida(desde)) || (hasta && !fechaValida(hasta))) throw new HttpError(400, { error: 'Las fechas deben tener el formato AAAA-MM-DD.' });
  if (equipoId && !Number.isInteger(Number(equipoId))) throw new HttpError(400, { error: 'Equipo inválido.' });

  const Y = [];
  if (estado === 'DEVUELTA') Y.push({ estado: 'ENTREGADA', prestamo: { is: { estado: 'DEVUELTO' } } });
  else if (estado === 'ENTREGADA') Y.push({ estado: 'ENTREGADA', OR: [{ prestamo: { is: null } }, { prestamo: { is: { estado: 'ACTIVO' } } }] });
  else if (estado) Y.push({ estado });
  if (equipoId) Y.push({ equipoId: Number(equipoId) });
  if (categoria) Y.push({ equipo: { categoria: { nombre: { equals: categoria, mode: 'insensitive' } } } });
  if (desde) Y.push({ fin: { gte: new Date(desde) } });
  if (hasta) Y.push({ inicio: { lte: new Date(hasta) } });
  if (buscar?.trim()) {
    const b = { contains: buscar.trim(), mode: 'insensitive' };
    Y.push({
      OR: [
        { curso: b },
        { equipo: { nombre: b } },
        { estudiante: { nombres: b } },
        { estudiante: { apellidos: b } },
        { codigo: b },
      ],
    });
  }

  const [filas, porEstado, devueltas] = await Promise.all([
    prisma.solicitud.findMany({ where: { AND: Y }, include: INCLUIR_SOLICITUD, orderBy: { creadaEn: 'desc' } }),
    prisma.solicitud.groupBy({ by: ['estado'], _count: { _all: true } }),
    prisma.solicitud.count({ where: { estado: 'ENTREGADA', prestamo: { is: { estado: 'DEVUELTO' } } } }),
  ]);

  const conteos = Object.fromEntries(ESTADOS_VISIBLES.map((e) => [e, 0]));
  for (const g of porEstado) conteos[g.estado] = g._count._all;
  conteos.ENTREGADA -= devueltas;
  conteos.DEVUELTA = devueltas;

  const deudas = await deudasDe([...new Set(filas.map((s) => s.estudianteId))]);
  res.json({
    solicitudes: filas.map((s) => formatearSolicitud(s, deudas.get(s.estudianteId))),
    conteos,
  });
}

// GET /encargado/solicitudes/:codigo  (incluye los accesorios del equipo para la pantalla de entrega)
export async function obtenerSolicitud(req, res) {
  const solicitud = await buscarSolicitud(req.params.codigo);
  const deudas = await deudasDe([solicitud.estudianteId]);
  res.json({
    solicitud: {
      ...formatearSolicitud(solicitud, deudas.get(solicitud.estudianteId)),
      accesorios: solicitud.equipo.accesorios,
      tarifa: dinero(solicitud.equipo.penalidadDiaria),
    },
  });
}

// GET /encargado/solicitudes/:codigo/unidades  → unidades que se pueden asignar al aprobar
export async function unidadesParaAprobar(req, res) {
  const solicitud = await buscarSolicitud(req.params.codigo);
  if (solicitud.estado !== 'ENVIADA') throw new HttpError(409, { error: 'La solicitud ya fue resuelta.' });
  const libres = await unidadesLibres(solicitud.equipoId, dia(solicitud.inicio), dia(solicitud.fin), solicitud.codigo);
  res.json({ unidades: libres.map((u) => ({ codigo: u.codigo, ubicacion: u.ubicacion })) });
}

// PATCH /encargado/solicitudes/:codigo/aprobar  { unidadCodigo, autorizacionDocente }
export async function aprobar(req, res) {
  const { unidadCodigo, autorizacionDocente } = req.body ?? {};
  const aprobada = await enTransaccion(async (tx) => {
    const solicitud = await buscarSolicitud(req.params.codigo, tx);
    if (solicitud.estado !== 'ENVIADA') throw new HttpError(409, { error: 'La solicitud ya fue resuelta.' });

    const deuda = (await deudasDe([solicitud.estudianteId], tx)).get(solicitud.estudianteId);
    if (deuda > 0) throw new HttpError(409, { error: `No se puede aprobar: el estudiante tiene una deuda de S/ ${deuda.toFixed(2)}.` });
    if (dia(solicitud.fin) < hoyISO()) throw new HttpError(409, { error: 'El rango solicitado ya terminó. El estudiante debe enviar una solicitud nueva.' });
    if (solicitud.equipo.requiereAutorizacion && autorizacionDocente !== true) {
      throw new HttpError(400, { error: 'Confirma que se recibió la autorización del docente.' });
    }

    const libres = await unidadesLibres(solicitud.equipoId, dia(solicitud.inicio), dia(solicitud.fin), solicitud.codigo, tx);
    if (typeof unidadCodigo !== 'string' || !libres.some((u) => u.codigo === unidadCodigo)) {
      throw new HttpError(400, { error: 'Selecciona una unidad disponible del equipo en ese rango.' });
    }

    return tx.solicitud.update({
      where: { codigo: solicitud.codigo },
      data: { estado: 'APROBADA', unidadCodigo, autorizacionDocente: autorizacionDocente === true },
      include: INCLUIR_SOLICITUD,
    });
  });
  res.json({ solicitud: formatearSolicitud(aprobada) });
}

// PATCH /encargado/solicitudes/:codigo/rechazar  { motivo }
export async function rechazar(req, res) {
  const motivo = texto(req.body?.motivo).trim();
  if (!motivo) throw new HttpError(400, { error: 'Indica el motivo del rechazo.' });
  if (motivo.length > 300) throw new HttpError(400, { error: 'El motivo no puede superar los 300 caracteres.' });

  await buscarSolicitud(req.params.codigo);
  // updateMany con el estado en el where: si otro encargado ya la resolvió, no cambia nada.
  const r = await prisma.solicitud.updateMany({
    where: { codigo: req.params.codigo, estado: 'ENVIADA' },
    data: { estado: 'RECHAZADA', motivoRechazo: motivo },
  });
  if (r.count === 0) throw new HttpError(409, { error: 'La solicitud ya fue resuelta.' });
  res.json({ solicitud: formatearSolicitud(await buscarSolicitud(req.params.codigo)) });
}

// ---------- entrega y préstamos ----------

function validarAccesorios(entrada, esperados) {
  if (entrada === undefined) return esperados.map((nombre) => ({ nombre, entregado: true }));
  if (!Array.isArray(entrada) || entrada.length > 50) throw new HttpError(400, { error: 'La lista de accesorios no es válida.' });
  return entrada.map((a) => {
    const nombre = texto(a?.nombre).trim();
    if (!nombre || typeof a?.entregado !== 'boolean') throw new HttpError(400, { error: 'Cada accesorio necesita nombre y si se entrega.' });
    return { nombre, entregado: a.entregado };
  });
}

function formatearPrestamo(p, deuda = 0) {
  const hoy = hoyISO();
  const fin = dia(p.fin);
  const equipo = p.unidad.equipo;
  const renovaciones = p._count?.renovaciones ?? 0;
  return {
    codigo: p.codigo,
    estado: p.estado,
    estudianteId: p.estudianteId,
    estudiante: `${p.estudiante.nombres} ${p.estudiante.apellidos}`,
    equipoId: equipo.id,
    equipo: equipo.nombre,
    unidad: p.unidadCodigo,
    inicio: dia(p.inicio),
    fin,
    fechaEntrega: aHoraLima(p.fechaEntrega),
    tarifa: dinero(p.tarifa),
    accesorios: p.accesorios,
    observaciones: p.observaciones,
    renovaciones,
    dias: diasEntre(hoy, fin), // negativo = días de retraso
    deuda,
  };
}

const INCLUIR_PRESTAMO = {
  estudiante: true,
  unidad: { include: { equipo: true } },
  _count: { select: { renovaciones: true } },
};

// POST /encargado/prestamos  { solicitudCodigo, accesorios, observaciones, fecha? }
export async function registrarEntrega(req, res) {
  const b = req.body ?? {};
  const codigo = texto(b.solicitudCodigo).trim();
  if (!codigo) throw new HttpError(400, { error: 'Indica la solicitud que se entrega.' });
  const observaciones = texto(b.observaciones).trim();
  if (observaciones.length > 500) throw new HttpError(400, { error: 'Las observaciones no pueden superar los 500 caracteres.' });
  const fecha = b.fecha === undefined || b.fecha === '' ? ahoraLima() : texto(b.fecha);

  const prestamo = await enTransaccion(async (tx) => {
    const solicitud = await buscarSolicitud(codigo, tx);
    if (solicitud.estado !== 'APROBADA') throw new HttpError(409, { error: 'Selecciona una solicitud aprobada que aún no se haya entregado.' });

    const deuda = (await deudasDe([solicitud.estudianteId], tx)).get(solicitud.estudianteId);
    if (deuda > 0) throw new HttpError(409, { error: 'El estudiante tiene deuda pendiente.' });

    const inicio = dia(solicitud.inicio);
    const fin = dia(solicitud.fin);
    const diaEntrega = fecha.slice(0, 10);
    const horaValida = /^([01]\d|2[0-3]):[0-5]\d$/.test(fecha.slice(11));
    if (fecha.length !== 16 || fecha[10] !== 'T' || !horaValida || !fechaValida(diaEntrega) || diaEntrega > hoyISO() || diaEntrega < inicio || diaEntrega > fin) {
      throw new HttpError(400, { error: 'La entrega debe estar dentro del rango aprobado y no puede ser futura.' });
    }

    // Aprobar para una fecha futura no equivale a tener físicamente la unidad hoy.
    const unidad = await tx.unidad.findUnique({ where: { codigo: solicitud.unidadCodigo } });
    if (!unidad || unidad.estado !== 'DISPONIBLE') {
      throw new HttpError(409, { error: 'La unidad debe haber sido devuelta y estar disponible antes de registrar otra entrega.' });
    }
    const libres = await unidadesLibres(solicitud.equipoId, diaEntrega, fin, solicitud.codigo, tx);
    if (!libres.some((u) => u.codigo === unidad.codigo)) {
      throw new HttpError(409, { error: 'La unidad ya no está disponible. Revisa la asignación.' });
    }

    const accesorios = validarAccesorios(b.accesorios, solicitud.equipo.accesorios);

    // Las tres escrituras ocurren juntas o no ocurre ninguna.
    const creado = await tx.prestamo.create({
      data: {
        codigo: solicitud.codigo,
        solicitudId: solicitud.id,
        estudianteId: solicitud.estudianteId,
        unidadCodigo: unidad.codigo,
        inicio: solicitud.inicio,
        fin: solicitud.fin,
        fechaEntrega: desdeHoraLima(fecha),
        accesorios,
        observaciones: observaciones || null,
        tarifa: solicitud.equipo.penalidadDiaria,
      },
      include: INCLUIR_PRESTAMO,
    });
    await tx.solicitud.update({ where: { id: solicitud.id }, data: { estado: 'ENTREGADA' } });
    await tx.unidad.update({ where: { codigo: unidad.codigo }, data: { estado: 'PRESTADA' } });
    return creado;
  });
  res.status(201).json({ prestamo: formatearPrestamo(prestamo) });
}

// GET /encargado/prestamos?estado=ACTIVO&vencidos=true&buscar=
export async function listarPrestamos(req, res) {
  const { estado, vencidos, buscar } = req.query;
  for (const valor of [estado, vencidos, buscar]) {
    if (valor !== undefined && typeof valor !== 'string') throw new HttpError(400, { error: 'Filtros inválidos.' });
  }
  if (estado && !['ACTIVO', 'DEVUELTO'].includes(estado)) throw new HttpError(400, { error: 'Estado inválido.' });

  const Y = [];
  if (estado) Y.push({ estado });
  if (vencidos === 'true') Y.push({ estado: 'ACTIVO', fin: { lt: new Date(hoyISO()) } });
  if (buscar?.trim()) {
    const b = { contains: buscar.trim(), mode: 'insensitive' };
    Y.push({ OR: [{ codigo: b }, { unidadCodigo: b }, { estudiante: { nombres: b } }, { estudiante: { apellidos: b } }] });
  }

  const [filas, pendientes] = await Promise.all([
    prisma.prestamo.findMany({ where: { AND: Y }, include: INCLUIR_PRESTAMO, orderBy: { fin: 'asc' } }),
    prisma.solicitud.findMany({ where: { estado: { in: ['ENVIADA', 'APROBADA'] } }, select: { codigo: true, equipoId: true, estado: true } }),
  ]);
  const deudas = await deudasDe([...new Set(filas.map((p) => p.estudianteId))]);
  const enEspera = pendientes.map((s) => ({ codigo: s.codigo, equipoId: s.equipoId, estado: s.estado === 'ENVIADA' ? 'Enviada' : 'Aprobada' }));

  const prestamos = filas.map((p) => {
    const fila = formatearPrestamo(p, deudas.get(p.estudianteId));
    // Misma regla de renovación que usa el front, para que el modal explique el motivo.
    let impedimento = motivoNoRenovar(
      { codigo: p.codigo, estado: p.estado === 'ACTIVO' ? 'Activo' : 'Devuelto', equipoId: fila.equipoId, renovaciones: fila.renovaciones, fin: fila.fin },
      { renovacion: p.unidad.equipo.permiteRenovacion },
      enEspera,
    );
    if (!impedimento && fila.deuda > 0) impedimento = 'El estudiante tiene deuda pendiente.';
    return {
      ...fila,
      admiteRenovacion: p.unidad.equipo.permiteRenovacion,
      motivoNoRenovar: impedimento,
      finRenovado: sumarDias(fila.fin, p.unidad.equipo.duracionDias),
    };
  });
  res.json({ prestamos });
}

// GET /prestamos/:codigo/constancia  (encargado/jefe cualquiera; el estudiante solo la suya)
export async function constancia(req, res) {
  const prestamo = await prisma.prestamo.findUnique({
    where: { codigo: req.params.codigo },
    include: { estudiante: true, solicitud: true, unidad: { include: { equipo: true } } },
  });
  // Para otro estudiante responde 404 (no revela si el código existe).
  if (!prestamo || (req.auth.rol === 'ESTUDIANTE' && prestamo.estudianteId !== req.auth.id)) {
    throw new HttpError(404, { error: 'Constancia no encontrada.' });
  }
  res.json({
    constancia: {
      codigo: prestamo.codigo,
      estado: prestamo.estado,
      estudianteId: prestamo.estudianteId,
      estudiante: `${prestamo.estudiante.nombres} ${prestamo.estudiante.apellidos}`,
      estudianteCorreo: prestamo.estudiante.correo,
      curso: prestamo.solicitud.curso,
      equipo: prestamo.unidad.equipo.nombre,
      unidad: prestamo.unidadCodigo,
      ubicacion: prestamo.unidad.ubicacion,
      fechaEntrega: aHoraLima(prestamo.fechaEntrega),
      inicio: dia(prestamo.inicio),
      fin: dia(prestamo.fin),
      accesorios: prestamo.accesorios,
      observaciones: prestamo.observaciones,
    },
  });
}

// GET /encargado/resumen  → contadores del panel (pendientes, vigentes, vencidos)
export async function resumen(req, res) {
  const [pendientes, activos, vencidos] = await Promise.all([
    prisma.solicitud.count({ where: { estado: 'ENVIADA' } }),
    prisma.prestamo.count({ where: { estado: 'ACTIVO' } }),
    prisma.prestamo.count({ where: { estado: 'ACTIVO', fin: { lt: new Date(hoyISO()) } } }),
  ]);
  res.json({ pendientes, activos, vencidos });
}
