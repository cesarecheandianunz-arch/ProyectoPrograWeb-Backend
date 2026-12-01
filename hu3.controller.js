
import { prisma } from '../config/database.js';
import { HttpError, exigirSinErrores } from '../lib/errores.js';
import {
  hoyISO,
  fechaValida,
  diasEntre,
  unidadesDisponibles,
} from '../compartido/prestamos.js';

import {
  listarSolicitudesEstudiante,
  buscarSolicitudEstudiante,
  listarCursos,
} from './hu3.repository.js';

// devuelve las fechas de la base de datos en formato aaa-mm-dd
function dia(fecha) {
  return fecha ? fecha.toISOString().slice(0, 10) : null;
}

// normaliza los textos recibidos desde el formulario
function texto(valor) {
  return typeof valor === 'string' ? valor.trim() : '';
}

// los préstamos devueltos se muestran con su estado final
function estadoVisible(solicitud) {
  if (
    solicitud.estado === 'ENTREGADA' &&
    solicitud.prestamo?.estado === 'DEVUELTO'
  ) {
    return 'DEVUELTA';
  }

  return solicitud.estado;
}

// prepara los datos que necesita el frontend
function presentarSolicitud(solicitud) {
  return {
    id: solicitud.id,
    codigo: solicitud.codigo,
    estudianteId: solicitud.estudianteId,
    equipoId: solicitud.equipoId,
    equipo: solicitud.equipo?.nombre ?? '',
    marca: solicitud.equipo?.marca ?? '',
    modelo: solicitud.equipo?.modelo ?? '',
    categoria: solicitud.equipo?.categoria?.nombre ?? '',
    fotografias: solicitud.equipo?.fotografias ?? [],
    curso: solicitud.curso,
    motivo: solicitud.motivo,
    inicio: dia(solicitud.inicio),
    fin: dia(solicitud.fin),
    estado: estadoVisible(solicitud),
    unidad: solicitud.unidadCodigo,
    autorizacion: solicitud.autorizacionDocente,
    requiereAutorizacion: solicitud.equipo?.requiereAutorizacion ?? false,
    motivoRechazo: solicitud.motivoRechazo,
    creada: solicitud.creadaEn?.toISOString?.() ?? null,
  };
}

// genera un código único para identificar la solicitud
function generarCodigo() {
  const anio = hoyISO().slice(0, 4);
  const aleatorio = Math.random().toString(36).slice(2, 8).toUpperCase();

  return `PRE-${anio}-${aleatorio}`;
}

// utiliza las mismas reglas de disponibilidad que el resto del sistema
async function obtenerUnidadesDisponibles(equipoId, inicio, fin, db = prisma) {
  const etiquetas = {
    DISPONIBLE: 'Disponible',
    PRESTADA: 'Prestada',
    MANTENIMIENTO: 'Mantenimiento',
    BAJA: 'Dada de baja',
  };

  const [unidades, solicitudes, prestamos] = await Promise.all([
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
    unidades.map((unidad) => ({
      codigo: unidad.codigo,
      equipoId: unidad.equipoId,
      estado: etiquetas[unidad.estado],
    })),
    solicitudes.map((solicitud) => ({
      codigo: solicitud.codigo,
      estado: 'Aprobada',
      unidad: solicitud.unidadCodigo,
      inicio: dia(solicitud.inicio),
      fin: dia(solicitud.fin),
    })),
    prestamos.map((prestamo) => ({
      codigo: prestamo.codigo,
      estado: 'Activo',
      unidad: prestamo.unidadCodigo,
      inicio: dia(prestamo.inicio),
      fin: dia(prestamo.fin),
    })),
  );
}

// GET /api/catalogos/cursos
export async function obtenerCursos(req, res) {
  const cursos = await listarCursos();

  res.json({
    cursos: cursos.map((curso) => curso.nombre),
  });
}

// GET /api/equipos/:id/disponibilidad
export async function consultarDisponibilidad(req, res) {
  const equipoId = Number(req.params.id);
  const { inicio, fin } = req.query;

  if (!Number.isInteger(equipoId) || equipoId <= 0) {
    throw new HttpError(400, {
      error: 'El identificador del equipo no es válido.',
    });
  }

  if (!fechaValida(inicio) || !fechaValida(fin) || fin <= inicio) {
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
    select: {
      id: true,
      duracionDias: true,
    },
  });

  if (!equipo) {
    throw new HttpError(404, {
      error: 'Equipo no encontrado.',
    });
  }

  if (diasEntre(inicio, fin) > equipo.duracionDias) {
    throw new HttpError(400, {
      error: `La duración máxima para este equipo es de ${equipo.duracionDias} días.`,
    });
  }

  const unidades = await obtenerUnidadesDisponibles(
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
    unidades: unidades.map((unidad) => ({
      codigo: unidad.codigo,
      ubicacion: unidad.ubicacion,
    })),
  });
}

// POST /api/solicitudes
export async function crearSolicitud(req, res) {
  const estudianteId = req.auth.id;
  const equipoId = Number(req.body?.equipoId);
  const curso = texto(req.body?.curso);
  const motivo = texto(req.body?.motivo);
  const inicio = req.body?.inicio;
  const fin = req.body?.fin;

  // valida los campos antes de consultar la base de datos
  const errores = {};

  if (!Number.isInteger(equipoId) || equipoId <= 0) {
    errores.equipoId = 'Selecciona un equipo válido.';
  }

  if (!curso) {
    errores.curso = 'Selecciona el curso asociado.';
  }

  if (motivo.length < 20) {
    errores.motivo = 'Explica el motivo con al menos 20 caracteres.';
  }

  if (motivo.length > 1000) {
    errores.motivo = 'El motivo no puede superar los 1000 caracteres.';
  }

  if (!fechaValida(inicio) || inicio < hoyISO()) {
    errores.inicio = 'Selecciona hoy o una fecha futura.';
  }

  if (!fechaValida(fin) || !fechaValida(inicio) || fin <= inicio) {
    errores.fin = 'La devolución debe ser posterior al inicio.';
  }

  exigirSinErrores(errores);

  // comprueba que el curso exista en el catálogo
  const cursoExiste = await prisma.curso.findUnique({
    where: { nombre: curso },
  });

  if (!cursoExiste) {
    throw new HttpError(400, {
      errores: {
        curso: 'Selecciona un curso válido.',
      },
    });
  }

  try {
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
              fin: `La duración máxima para este equipo es de ${equipo.duracionDias} días.`,
            },
          });
        }

        // vuelve a comprobar las unidades antes de registrar
        const disponibles = await obtenerUnidadesDisponibles(
          equipoId,
          inicio,
          fin,
          tx,
        );

        if (disponibles.length === 0) {
          throw new HttpError(409, {
            errores: {
              disponibilidad: 'No hay unidades disponibles para ese rango. Prueba otras fechas o equipo.',
            },
          });
        }

        return tx.solicitud.create({
          data: {
            codigo: generarCodigo(),
            estudianteId,
            equipoId,
            curso,
            motivo,
            inicio: new Date(`${inicio}T00:00:00.000Z`),
            fin: new Date(`${fin}T00:00:00.000Z`),
            estado: 'ENVIADA',
          },
          include: {
            equipo: {
              include: { categoria: true },
            },
            prestamo: {
              select: { estado: true },
            },
          },
        });
      },
      {
        isolationLevel: 'Serializable',
      },
    );

    res.status(201).json({
      solicitud: presentarSolicitud(solicitud),
    });
  } catch (error) {
    // evita duplicar una solicitud si hubo un conflicto de concurrencia
    if (error?.code === 'P2034') {
      throw new HttpError(409, {
        error: 'El inventario cambió mientras se registraba la solicitud. Intenta nuevamente.',
      });
    }

    throw error;
  }
}

// GET /api/solicitudes/mias
export async function obtenerMisSolicitudes(req, res) {
  const solicitudes = await listarSolicitudesEstudiante(req.auth.id);

  res.json({
    solicitudes: solicitudes.map(presentarSolicitud),
  });
}

// GET /api/solicitudes/:codigo
export async function obtenerMiSolicitud(req, res) {
  const solicitud = await buscarSolicitudEstudiante(
    req.params.codigo,
    req.auth.id,
  );

  if (!solicitud) {
    throw new HttpError(404, {
      error: 'Solicitud no encontrada.',
    });
  }

  res.json({
    solicitud: presentarSolicitud(solicitud),
  });
}

// PATCH /api/solicitudes/:codigo/cancelar
export async function cancelarSolicitud(req, res) {
  const solicitud = await buscarSolicitudEstudiante(
    req.params.codigo,
    req.auth.id,
  );

  if (!solicitud) {
    throw new HttpError(404, {
      error: 'Solicitud no encontrada.',
    });
  }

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

  const actualizada = await buscarSolicitudEstudiante(
    req.params.codigo,
    req.auth.id,
  );

  res.json({
    solicitud: presentarSolicitud(actualizada),
  });
}
