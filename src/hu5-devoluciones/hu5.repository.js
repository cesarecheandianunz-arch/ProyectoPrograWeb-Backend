// HU-5 · Repositorios: la única capa de HU-5 que habla con la base de datos.
// Cada clase hereda el CRUD de RepositoryBase y agrega sus consultas.
import { prisma } from '../config/database.js';
import { RepositoryBase } from '../repositories/RepositoryBase.js';

class PrestamoRepository extends RepositoryBase {
  constructor() {
    super(prisma.prestamo);
  }

  buscarPorCodigo(codigo) {
    return this.modelo.findUnique({ where: { codigo } });
  }

  // Para renovar se necesita el equipo (permite renovación, duración) y las renovaciones previas
  buscarParaRenovar(codigo) {
    return this.modelo.findUnique({
      where: { codigo },
      include: { solicitud: { include: { equipo: true } }, renovaciones: true },
    });
  }

  historialDe(estudianteId) {
    return this.findAll({
      where: { estudianteId },
      include: { solicitud: { include: { equipo: true } }, unidad: true, devolucion: true, renovaciones: true },
      orderBy: { fechaEntrega: 'desc' },
    });
  }

  // Devolución: se crea el registro, el préstamo pasa a DEVUELTO y la unidad cambia de estado.
  // Las tres escrituras van en una transacción: se guardan todas o ninguna.
  
  registrarDevolucion(prestamo, devolucion, estadoUnidad, observacion) {
    return prisma.$transaction([
      prisma.devolucion.create({
        data: {
          prestamoId: prestamo.id,
          ...devolucion
        }
      }),

      prisma.prestamo.update({
        where: { id: prestamo.id },
        data: { estado: 'DEVUELTO' }
      }),

      prisma.unidad.update({
        where: { codigo: prestamo.unidadCodigo },
        data: {
          estado: estadoUnidad,
          observacion,
          historial: {
            create: {
              anterior: 'PRESTADA',
              nuevo: estadoUnidad,
              motivo: 'Devolución del préstamo ' + prestamo.codigo
            }
          }
        }
      })
    ]);
  }


  // Renovación: se guarda el cambio de fecha y se actualiza el préstamo en una transacción
  renovar(prestamo, finNuevo) {
    return prisma.$transaction([
      prisma.renovacion.create({ data: { prestamoId: prestamo.id, finAnterior: prestamo.fin, finNuevo } }),
      prisma.prestamo.update({ where: { id: prestamo.id }, data: { fin: finNuevo } }),
    ]);
  }
}

class SolicitudRepository extends RepositoryBase {
  constructor() {
    super(prisma.solicitud);
  }

  // Otras solicitudes que esperan el mismo equipo (impiden renovar)
  contarPendientesDelEquipo(equipoId, codigoExcluido) {
    return this.modelo.count({
      where: { equipoId, codigo: { not: codigoExcluido }, estado: { in: ['ENVIADA', 'APROBADA'] } },
    });
  }
}

class PagoRepository extends RepositoryBase {
  constructor() {
    super(prisma.pago);
  }

  delEstudiante(estudianteId) {
    return this.findAll({ where: { estudianteId }, orderBy: { fecha: 'desc' } });
  }

  totalDe(estudianteId) {
    return this.modelo.aggregate({ where: { estudianteId }, _sum: { monto: true } });
  }

  registrar(estudianteId, monto, nota) {
    return this.create({ estudianteId, monto, nota });
  }
}

class EstudianteRepository extends RepositoryBase {
  constructor() {
    super(prisma.usuario);
  }

  // Estudiantes con sus préstamos (equipo, devolución, renovaciones) y pagos, para el historial
  conHistorial(estudianteId) {
    return this.findAll({
      where: { rol: 'ESTUDIANTE', ...(estudianteId ? { id: estudianteId } : {}) },
      select: {
        id: true, nombres: true, apellidos: true, correo: true, carrera: true, ciclo: true,
        prestamos: {
          include: { unidad: { include: { equipo: true } }, devolucion: true, renovaciones: true },
          orderBy: { fechaEntrega: 'desc' },
        },
        pagos: { orderBy: { fecha: 'desc' } },
      },
      orderBy: { apellidos: 'asc' },
    });
  }
}

// Suma de las penalidades de todas las devoluciones de un estudiante
export function totalPenalidadesDe(estudianteId) {
  return prisma.devolucion.aggregate({ where: { prestamo: { estudianteId } }, _sum: { penalidad: true } });
}

export const prestamoRepository = new PrestamoRepository();
export const solicitudRepository = new SolicitudRepository();
export const pagoRepository = new PagoRepository();
export const estudianteRepository = new EstudianteRepository();
