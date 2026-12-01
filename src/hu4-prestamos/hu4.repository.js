// HU-4 · Repositorios: la única capa de HU-4 que habla con la base de datos.
// Cada clase hereda el CRUD de RepositoryBase y agrega sus consultas.
//
// Aprobar y entregar se hacen dentro de una transacción. Por eso varios métodos reciben `db`:
// si llega el cliente de la transacción (tx) se usa ese; si no, el delegado normal de prisma.
import { prisma } from '../config/database.js';
import { RepositoryBase } from '../repositories/RepositoryBase.js';

// Relaciones que necesita el front para mostrar una solicitud o un préstamo
export const INCLUIR_SOLICITUD = {
  equipo: { include: { categoria: true } },
  estudiante: true,
  prestamo: { select: { estado: true } },
};

export const INCLUIR_PRESTAMO = {
  estudiante: true,
  unidad: { include: { equipo: true } },
  _count: { select: { renovaciones: true } },
};

// Aprobar y entregar leen y escriben varias tablas: transacción serializable.
export function enTransaccion(funcion) {
  return prisma.$transaction(funcion, { isolationLevel: 'Serializable' });
}

class SolicitudRepository extends RepositoryBase {
  constructor() {
    super(prisma.solicitud);
  }

  tabla(db) {
    return db ? db.solicitud : this.modelo;
  }

  buscarPorCodigo(codigo, db) {
    return this.tabla(db).findUnique({ where: { codigo }, include: INCLUIR_SOLICITUD });
  }

  listar(condiciones) {
    return this.findAll({ where: { AND: condiciones }, include: INCLUIR_SOLICITUD, orderBy: { creadaEn: 'desc' } });
  }

  contarPorEstado() {
    return this.modelo.groupBy({ by: ['estado'], _count: { _all: true } });
  }

  contarDevueltas() {
    return this.modelo.count({ where: { estado: 'ENTREGADA', prestamo: { is: { estado: 'DEVUELTO' } } } });
  }

  contarEnviadas() {
    return this.modelo.count({ where: { estado: 'ENVIADA' } });
  }

  // Aprobadas con unidad asignada: reservan esa unidad en su rango de fechas
  aprobadasDelEquipo(equipoId, db) {
    return this.tabla(db).findMany({ where: { equipoId, estado: 'APROBADA', unidadCodigo: { not: null } } });
  }

  // Solicitudes que todavía esperan (sirven para decidir si se puede renovar)
  enEspera() {
    return this.findAll({ where: { estado: { in: ['ENVIADA', 'APROBADA'] } }, select: { codigo: true, equipoId: true, estado: true } });
  }

  aprobar(codigo, unidadCodigo, autorizacionDocente, db) {
    return this.tabla(db).update({
      where: { codigo },
      data: { estado: 'APROBADA', unidadCodigo, autorizacionDocente },
      include: INCLUIR_SOLICITUD,
    });
  }

  // updateMany con el estado en el where: si otro encargado ya la resolvió, no cambia nada
  rechazarSiEnviada(codigo, motivoRechazo) {
    return this.modelo.updateMany({
      where: { codigo, estado: 'ENVIADA' },
      data: { estado: 'RECHAZADA', motivoRechazo },
    });
  }

  marcarEntregada(id, db) {
    return this.tabla(db).update({ where: { id }, data: { estado: 'ENTREGADA' } });
  }
}

class PrestamoRepository extends RepositoryBase {
  constructor() {
    super(prisma.prestamo);
  }

  tabla(db) {
    return db ? db.prestamo : this.modelo;
  }

  crear(data, db) {
    return this.tabla(db).create({ data, include: INCLUIR_PRESTAMO });
  }

  listar(condiciones) {
    return this.findAll({ where: { AND: condiciones }, include: INCLUIR_PRESTAMO, orderBy: { fin: 'asc' } });
  }

  activosDelEquipo(equipoId, db) {
    return this.tabla(db).findMany({ where: { estado: 'ACTIVO', unidad: { equipoId } } });
  }

  buscarConstancia(codigo) {
    return this.modelo.findUnique({
      where: { codigo },
      include: { estudiante: true, solicitud: true, unidad: { include: { equipo: true } } },
    });
  }

  contarActivos() {
    return this.modelo.count({ where: { estado: 'ACTIVO' } });
  }

  contarVencidos(hoy) {
    return this.modelo.count({ where: { estado: 'ACTIVO', fin: { lt: hoy } } });
  }
}

class UnidadRepository extends RepositoryBase {
  constructor() {
    super(prisma.unidad);
  }

  tabla(db) {
    return db ? db.unidad : this.modelo;
  }

  delEquipo(equipoId, db) {
    return this.tabla(db).findMany({ where: { equipoId }, orderBy: { codigo: 'asc' } });
  }

  buscarPorCodigo(codigo, db) {
    return this.tabla(db).findUnique({ where: { codigo } });
  }

  marcarPrestada(codigo, db) {
    return this.tabla(db).update({ where: { codigo }, data: { estado: 'PRESTADA' } });
  }
}

// Deuda: penalidades de las devoluciones y pagos registrados (HU-5)
export function penalidadesDe(ids, db = prisma) {
  return db.devolucion.findMany({
    where: { prestamo: { estudianteId: { in: ids } } },
    select: { penalidad: true, prestamo: { select: { estudianteId: true } } },
  });
}

export function pagosDe(ids, db = prisma) {
  return db.pago.groupBy({ by: ['estudianteId'], where: { estudianteId: { in: ids } }, _sum: { monto: true } });
}

export const solicitudRepository = new SolicitudRepository();
export const prestamoRepository = new PrestamoRepository();
export const unidadRepository = new UnidadRepository();
