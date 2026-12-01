
import { prisma } from '../lib/prisma.js';
import { HttpError, exigirSinErrores } from '../lib/errores.js';
import {
  hoyISO,
  fechaValida,
  diasEntre,
  unidadesDisponibles,
} from '../compartido/prestamos.js';
import * as repo from './hu3.repository.js';

// relaciones que necesita el frontend para mostrar una solicitud
const incluirSolicitud = {
  equipo: {
    include: {
      categoria: true,
    },
  },
  prestamo: {
    select: {
      estado: true,
    },
  },
};

// convierte las fechas de la base de datos al formato del frontend
const dia = (fecha) =>
  fecha ? fecha.toISOString().slice(0, 10) : null;

// normaliza los textos recibidos desde los formularios
const texto = (valor) =>
  typeof valor === 'string' ? valor.trim() : '';

// muestra el estado final cuando el préstamo ya fue devuelto
function estadoVisible(solicitud) {
  if (
    solicitud.estado === 'ENTREGADA' &&
    solicitud.prestamo?.estado === 'DEVUELTO'
  ) {
    return 'DEVUELTA';
  }

  return solicitud.estado;
}

// adapta los datos de prisma al formato que utiliza el frontend
function presentarSolicitud(solicitud) {
  return {
    codigo: solicitud.codigo,
    estado: estadoVisible(solicitud),
    equipoId: solicitud.equipoId,
    equipo: solicitud.equipo.nombre,
    categoria: solicitud.equipo.categoria?.nombre ?? null,
    estudianteId: solicitud.estudianteId,
    curso: solicitud.curso,
    motivo: solicitud.motivo,
    inicio: dia(solicitud.inicio),
    fin: dia(solicitud.fin),
    unidad: solicitud.unidadCodigo,
    autorizacion: solicitud.autorizacionDocente,
    requiereAutorizacion: solicitud.equipo.requiereAutorizacion,
    motivoRechazo: solicitud.motivoRechazo,
    creada: solicitud.creadaEn.toISOString(),
  };
}

// consulta las unidades libres usando las mismas reglas del frontend
async function unidadesLibres(equipoId, inicio, fin, db = prisma) {
  const etiquetas = {
    DISPONIBLE: 'Disponible',
    PRESTADA: 'Prestada',
    MANTENIMIENTO: 'Mantenimiento',
    BAJA: 'Dada de baja',
  };

  const [unidades, aprobadas, activos] = await Promise.all([
    db.unidad.findMany({
      where: { equipoId },
      orderBy: { codigo: 'asc' },
    }),

    db.solicitud.findMany({
      where: {
        equipoId,
        estado: 'APROBADA',
        unidadCodigo: { not: null },
      },
    }),

    db.prestamo.findMany({
      where: {
        estado: 'ACTIVO',
        unidad: { equipoId },
      },
    }),
  ]);

  return unidadesDisponibles(
    equipoId,
    inicio,
    fin,
    unidades.map((u) => ({
      codigo: u.codigo,
      equipoId: u.equipoId,
      estado: etiquetas[u.estado],
    })),
    aprobadas.map((s) => ({
      codigo: s.codigo,
      estado: 'Aprobada',
      unidad: s.unidadCodigo,
      inicio: dia(s.inicio),
      fin: dia(s.fin),
    })),
    activos.map((p) => ({
      codigo: p.codigo,
      estado: 'Activo',
      unidad: p.unidadCodigo,
      inicio: dia(p.inicio),
      fin: dia(p.fin),
    })),
  );
}

// siguiente código con el formato de la aplicación: PRE-2026-0331
async function siguienteCodigo(db) {
  const prefijo = `PRE-${new Date().getFullYear()}-`;
  const codigos = await db.solicitud.findMany({
    where: { codigo: { startsWith: prefijo } },
    select: { codigo: true },
  });
  const mayor = codigos.reduce((max, s) => {
    const n = Number(s.codigo.slice(prefijo.length));
    return Number.isInteger(n) && n > max ? n : max;
  }, 0);
  return prefijo + String(mayor + 1).padStart(4, '0');
}

// deuda = penalidades de sus devoluciones − pagos registrados (mismo cálculo que HU-4)
async function deudaDe(estudianteId, db) {
  const [penalidades, pagos] = await Promise.all([
    db.devolucion.aggregate({
      where: { prestamo: { estudianteId } },
      _sum: { penalidad: true },
    }),
    db.pago.aggregate({
      where: { estudianteId },
      _sum: { monto: true },
    }),
  ]);
  return Number(penalidades._sum.penalidad ?? 0) - Number(pagos._sum.monto ?? 0);
}

// obtiene una solicitud y comprueba que pertenezca al estudiante
async function buscarSolicitud(codigo, estudianteId) {
  const solicitud = await repo.buscarSolicitudEstudiante(codigo, estudianteId);

  if (!solicitud) {
    throw new HttpError(404, {
      error: 'Solicitud no encontrada.',
    });
  }

  return solicitud;
}

// GET /catalogos/cursos
export async function listarCursos(req, res) {
  const cursos = await repo.listarCursos();

  res.json({
    cursos: cursos.map((curso) => curso.nombre),
  });
}

// GET /equipos/:id/disponibilidad?inicio=&fin=
export async function consultarDisponibilidad(req, res) {
  const equipoId = Number(req.params.id);
  const { inicio, fin } = req.query;

  if (!Number.isInteger(equipoId) || equipoId <= 0) {
    throw new HttpError(400, {
      error: 'El identificador del equipo no es válido.',
    });
  }

  if (
    !fechaValida(inicio) ||
    !fechaValida(fin) ||
    fin <= inicio
  ) {
    throw new HttpError(400, {
      error: 'Selecciona un rango de fechas válido.',
    });
  }

  if (inicio < hoyISO()) {
    throw new HttpError(400, {
      error: 'La fecha de inicio no puede ser anterior a hoy.',
    });
  }

  const equipo = await prisma.equipo.findUnique({
    where: { id: equipoId },
  });

  if (!equipo) {
    throw new HttpError(404, {
      error: 'Equipo no encontrado.',
    });
  }

  if (diasEntre(inicio, fin) > equipo.duracionDias) {
    throw new HttpError(400, {
      error: `La duración máxima es de ${equipo.duracionDias} días.`,
    });
  }

  const unidades = await unidadesLibres(
    equipoId,
    inicio,
    fin,
  );

  res.json({
    equipoId,
    inicio,
    fin,
    duracionMaxima: equipo.duracionDias,
    disponibles: unidades.length,
    unidades: unidades.map((u) => ({
      codigo: u.codigo,
      ubicacion: u.ubicacion,
    })),
  });
}

// POST /solicitudes
export async function crearSolicitud(req, res) {
  const estudianteId = req.auth.id;
  const equipoId = Number(req.body?.equipoId);
  const curso = texto(req.body?.curso);
  const motivo = texto(req.body?.motivo);
  const inicio = req.body?.inicio;
  const fin = req.body?.fin;

  // valida los datos antes de registrar la solicitud
  const errores = {};

  if (!Number.isInteger(equipoId) || equipoId <= 0) {
    errores.equipoId = 'Selecciona un equipo válido.';
  }

  if (!curso) {
    errores.curso = 'Selecciona el curso asociado.';
  }

  if (motivo.length < 20) {
    errores.motivo =
      'Explica el motivo con al menos 20 caracteres.';
  }

  if (motivo.length > 1000) {
    errores.motivo =
      'El motivo no puede superar los 1000 caracteres.';
  }

  if (!fechaValida(inicio) || inicio < hoyISO()) {
    errores.inicio =
      'Selecciona hoy o una fecha futura.';
  }

  if (
    !fechaValida(fin) ||
    !fechaValida(inicio) ||
    fin <= inicio
  ) {
    errores.fin =
      'La devolución debe ser posterior al inicio.';
  }

  exigirSinErrores(errores);

  // verifica que el curso exista en el catálogo
  const cursoExiste = await repo.cursoRepository.buscarPorNombre(curso);

  if (!cursoExiste) {
    throw new HttpError(400, {
      errores: {
        curso: 'Selecciona un curso válido.',
      },
    });
  }

  const solicitud = await prisma.$transaction(
    async (tx) => {
      const equipo = await tx.equipo.findUnique({
        where: { id: equipoId },
      });

      if (!equipo) {
        throw new HttpError(404, {
          error: 'Equipo no encontrado.',
        });
      }

      if (diasEntre(inicio, fin) > equipo.duracionDias) {
        throw new HttpError(400, {
          errores: {
            fin: `La duración máxima es de ${equipo.duracionDias} días.`,
          },
        });
      }

      // comprueba nuevamente la disponibilidad antes de guardar
      const disponibles = await unidadesLibres(
        equipoId,
        inicio,
        fin,
        tx,
      );

      if (disponibles.length === 0) {
        throw new HttpError(409, {
          errores: {
            disponibilidad:
              'No hay unidades disponibles para ese rango. Prueba otras fechas o equipo.',
          },
        });
      }

      // un estudiante con penalidades sin pagar no puede pedir otro préstamo
      if ((await deudaDe(estudianteId, tx)) > 0) {
        throw new HttpError(409, {
          error: 'Regulariza tu deuda antes de solicitar otro préstamo.',
        });
      }

      // crea la solicitud asociada al estudiante de la sesión
      return tx.solicitud.create({
        data: {
          codigo: await siguienteCodigo(tx),
          estudianteId,
          equipoId,
          curso,
          motivo,
          inicio: new Date(`${inicio}T00:00:00.000Z`),
          fin: new Date(`${fin}T00:00:00.000Z`),
          estado: 'ENVIADA',
        },
        include: incluirSolicitud,
      });
    },
    {
      isolationLevel: 'Serializable',
    },
  );

  res.status(201).json({
    solicitud: presentarSolicitud(solicitud),
  });
}

// GET /solicitudes/mias
export async function listarMisSolicitudes(req, res) {
  const solicitudes = await repo.listarSolicitudesEstudiante(req.auth.id);

  res.json({
    solicitudes: solicitudes.map(presentarSolicitud),
  });
}

// GET /solicitudes/:codigo
export async function obtenerMiSolicitud(req, res) {
  const solicitud = await buscarSolicitud(
    req.params.codigo,
    req.auth.id,
  );

  res.json({
    solicitud: presentarSolicitud(solicitud),
  });
}

// PATCH /solicitudes/:codigo/cancelar
export async function cancelarSolicitud(req, res) {
  const solicitud = await buscarSolicitud(
    req.params.codigo,
    req.auth.id,
  );

  if (solicitud.estado !== 'ENVIADA') {
    throw new HttpError(409, {
      error: 'Solo puedes cancelar una solicitud que todavía está enviada.',
    });
  }

  const resultado = await prisma.solicitud.updateMany({
    where: {
      id: solicitud.id,
      estudianteId: req.auth.id,
      estado: 'ENVIADA',
    },
    data: {
      estado: 'CANCELADA',
    },
  });

  if (resultado.count === 0) {
    throw new HttpError(409, {
      error: 'La solicitud ya fue resuelta.',
    });
  }

  const actualizada = await buscarSolicitud(
    req.params.codigo,
    req.auth.id,
  );

  res.json({
    solicitud: presentarSolicitud(actualizada),
  });
}
