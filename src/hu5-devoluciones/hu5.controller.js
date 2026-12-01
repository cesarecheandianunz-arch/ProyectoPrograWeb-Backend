
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/errores.js';

export async function registrarDevolucion(req, res) {
  const codigo = req.params.codigo;

  const {
    fecha,
    estadoRetorno,
    accesorios,
    descripcion,
    mantenimiento
  } = req.body ?? {};

  const prestamo = await prisma.prestamo.findUnique({
    where: { codigo }
  });

  if (!prestamo) {
    throw new HttpError(404, {
      error: 'Préstamo no encontrado.'
    });
  }

  if (prestamo.estado !== 'ACTIVO') {
    throw new HttpError(409, {
      error: 'El préstamo ya fue devuelto.'
    });
  }

  const fechaEntrega = prestamo.fechaEntrega.toISOString().slice(0, 10);
  const hoy = new Date().toLocaleDateString('sv-SE', {
    timeZone: 'America/Lima'
  });

  const fechaReal = new Date(fecha + 'T00:00:00Z');

  if (
    typeof fecha !== 'string' ||
    isNaN(fechaReal.getTime()) ||
    fechaReal.toISOString().slice(0, 10) !== fecha ||
    fecha < fechaEntrega ||
    fecha > hoy
  ) {
    throw new HttpError(400, {
      error: 'Fecha de devolución inválida.'
    });
  }

  if (!['Sin novedades', 'Con daños', 'Faltantes'].includes(estadoRetorno)) {
    throw new HttpError(400, {
      error: 'Estado de devolución inválido.'
    });
  }

  const entregados = Array.isArray(prestamo.accesorios)
    ? prestamo.accesorios.filter(a => a.entregado)
    : [];

  if (
    !Array.isArray(accesorios) ||
    accesorios.length !== entregados.length
  ) {
    throw new HttpError(400, {
      error: 'Revisa los accesorios del préstamo.'
    });
  }

  for (const original of entregados) {
    const encontrados = accesorios.filter(a =>
      a.nombre === original.nombre &&
      typeof a.devuelto === 'boolean'
    );

    if (encontrados.length !== 1) {
      throw new HttpError(400, {
        error: 'Los accesorios no coinciden.'
      });
    }
  }

  const faltantes = accesorios.filter(a => !a.devuelto);

  if (estadoRetorno === 'Sin novedades' && faltantes.length > 0) {
    throw new HttpError(400, {
      error: 'Existen accesorios faltantes.'
    });
  }

  if (estadoRetorno === 'Faltantes' && faltantes.length === 0) {
    throw new HttpError(400, {
      error: 'Debes marcar los accesorios faltantes.'
    });
  }

  if (
    (estadoRetorno === 'Con daños' || faltantes.length > 0) &&
    !descripcion?.trim()
  ) {
    throw new HttpError(400, {
      error: 'Debes describir los daños o faltantes.'
    });
  }

  const fechaFin = prestamo.fin.toISOString().slice(0, 10);

  const diasRetraso = Math.max(
    0,
    (fechaReal.getTime() - new Date(fechaFin + 'T00:00:00Z').getTime()) /
      86400000
  );

  const penalidad = Number(
    (diasRetraso * Number(prestamo.tarifa)).toFixed(2)
  );

  const estadoUnidad =
    mantenimiento === true ||
    estadoRetorno === 'Con daños' ||
    faltantes.length > 0
      ? 'MANTENIMIENTO'
      : 'DISPONIBLE';

  const resultado = await prisma.$transaction([
    prisma.devolucion.create({
      data: {
        prestamoId: prestamo.id,
        fecha: fechaReal,
        estadoEquipo: estadoRetorno,
        accesorios,
        observaciones: descripcion?.trim() || null,
        diasRetraso,
        penalidad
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
        observacion: descripcion?.trim() || null
      }
    })
  ]);

  res.status(201).json({
    devolucion: resultado[0],
    calculo: {
      retraso: diasRetraso,
      penalidad
    }
  });
}


export async function renovarPrestamo(req, res) {
  const codigo = req.params.codigo;

  const prestamo = await prisma.prestamo.findUnique({
    where: { codigo },
    include: {
      solicitud: {
        include: { equipo: true }
      },
      renovaciones: true
    }
  });

  if (!prestamo) {
    throw new HttpError(404, {
      error: 'Préstamo no encontrado.'
    });
  }

  if (prestamo.estudianteId !== req.auth.id) {
    throw new HttpError(403, {
      error: 'No puedes renovar este préstamo.'
    });
  }

  if (prestamo.estado !== 'ACTIVO') {
    throw new HttpError(400, {
      error: 'El préstamo ya no está activo.'
    });
  }

  const equipo = prestamo.solicitud.equipo;

  if (!equipo.permiteRenovacion) {
    throw new HttpError(400, {
      error: 'Este equipo no permite renovaciones.'
    });
  }

  if (prestamo.renovaciones.length >= 1) {
    throw new HttpError(400, {
      error: 'Este préstamo ya fue renovado.'
    });
  }

  const hoy = new Date().toLocaleDateString('sv-SE', {
    timeZone: 'America/Lima'
  });

  const fechaFin = prestamo.fin.toISOString().slice(0, 10);

  if (fechaFin < hoy) {
    throw new HttpError(400, {
      error: 'Un préstamo vencido no puede renovarse.'
    });
  }

  const solicitudesPendientes = await prisma.solicitud.count({
    where: {
      equipoId: equipo.id,
      codigo: { not: codigo },
      estado: { in: ['ENVIADA', 'APROBADA'] }
    }
  });

  if (solicitudesPendientes > 0) {
    throw new HttpError(400, {
      error: 'Existen solicitudes pendientes para este equipo.'
    });
  }

  const multas = await prisma.devolucion.aggregate({
    where: {
      prestamo: { estudianteId: req.auth.id }
    },
    _sum: { penalidad: true }
  });

  const pagos = await prisma.pago.aggregate({
    where: { estudianteId: req.auth.id },
    _sum: { monto: true }
  });

  const totalMultas = Number(multas._sum.penalidad || 0);
  const totalPagos = Number(pagos._sum.monto || 0);
  const deuda = Math.max(0, totalMultas - totalPagos);

  if (deuda > 0) {
    throw new HttpError(400, {
      error: 'El estudiante tiene una deuda pendiente.'
    });
  }

  const duracion = equipo.duracionDias;

  if (!Number.isInteger(duracion) || duracion <= 0) {
    throw new HttpError(400, {
      error: 'Duración de renovación inválida.'
    });
  }

  const fechaNueva = new Date(
    prestamo.fin.getTime() + duracion * 86400000
  );

  const resultado = await prisma.$transaction([
    prisma.renovacion.create({
      data: {
        prestamoId: prestamo.id,
        finAnterior: prestamo.fin,
        finNuevo: fechaNueva
      }
    }),

    prisma.prestamo.update({
      where: { id: prestamo.id },
      data: { fin: fechaNueva }
    })
  ]);

  res.status(200).json({
    mensaje: 'Préstamo renovado correctamente.',
    renovacion: resultado[0],
    prestamo: resultado[1]
  });
}


export async function miHistorial(req, res) {
  const estudianteId = req.auth.id;

  const prestamos = await prisma.prestamo.findMany({
    where: { estudianteId },
    include: {
      solicitud: {
        include: {
          equipo: true
        }
      },
      unidad: true,
      devolucion: true,
      renovaciones: true
    },
    orderBy: {
      fechaEntrega: 'desc'
    }
  });

  const pagos = await prisma.pago.findMany({
    where: { estudianteId },
    orderBy: {
      fecha: 'desc'
    }
  });

  let totalPenalidades = 0;

  for (const prestamo of prestamos) {
    if (prestamo.devolucion) {
      totalPenalidades += Number(prestamo.devolucion.penalidad);
    }
  }

  let totalPagos = 0;

  for (const pago of pagos) {
    totalPagos += Number(pago.monto);
  }

  const deuda = Math.max(0, totalPenalidades - totalPagos);

  res.status(200).json({
    prestamos,
    pagos,
    resumen: {
      totalPrestamos: prestamos.length,
      totalPenalidades,
      totalPagos,
      deuda
    }
  });
}


export async function historialEncargado(req, res) {
  // Los parámetros query llegan como texto.
// Convertimos el ID a entero porque Usuario.id es Int.
const idRecibido = req.query.estudianteId;

let estudianteId;

if (idRecibido !== undefined) {

    if (
        typeof idRecibido !== 'string' ||
        !/^\d+$/.test(idRecibido)
    ) {
        throw new HttpError(400, {
            error: 'ID de estudiante inválido.'
        });
    }

    estudianteId = Number(idRecibido);

    if (
        !Number.isInteger(estudianteId) ||
        estudianteId <= 0 ||
        estudianteId > 2147483647
    ) {
        throw new HttpError(400, {
            error: 'ID de estudiante inválido.'
        });
    }
}

  const estudiantes = await prisma.usuario.findMany({
    where: {
      rol: 'ESTUDIANTE',
      ...(estudianteId ? { id: estudianteId } : {})
    },
    select: {
      id: true,
      nombres: true,
      apellidos: true,
      correo: true,
      carrera: true,
      ciclo: true,
      prestamos: {
        include: {
          unidad: {
            include: { equipo: true }
          },
          devolucion: true,
          renovaciones: true
        },
        orderBy: { fechaEntrega: 'desc' }
      },
      pagos: {
        orderBy: { fecha: 'desc' }
      }
    },
    orderBy: { apellidos: 'asc' }
  });

  if (estudianteId && estudiantes.length === 0) {
    throw new HttpError(404, {
      error: 'Estudiante no encontrado.'
    });
  }

  const resultado = estudiantes.map(estudiante => {
    let totalPenalidades = 0;
    let totalPagos = 0;
    let retrasos = 0;

    for (const prestamo of estudiante.prestamos) {
      if (prestamo.devolucion) {
        totalPenalidades += Number(prestamo.devolucion.penalidad);

        if (prestamo.devolucion.diasRetraso > 0) {
          retrasos++;
        }
      }
    }

    for (const pago of estudiante.pagos) {
      totalPagos += Number(pago.monto);
    }

    const deuda = Math.max(
      0,
      Number((totalPenalidades - totalPagos).toFixed(2))
    );

    return {
      estudiante: {
        id: estudiante.id,
        nombre: estudiante.nombres + ' ' + estudiante.apellidos,
        correo: estudiante.correo,
        carrera: estudiante.carrera,
        ciclo: estudiante.ciclo
      },
      prestamos: estudiante.prestamos,
      pagos: estudiante.pagos,
      resumen: {
        totalPrestamos: estudiante.prestamos.length,
        retrasos,
        totalPenalidades,
        totalPagos,
        deuda
      }
    };
  });

  res.status(200).json({
    estudiantes: resultado
  });
}


export async function registrarPago(req, res) {
  // Recuperar los datos enviados desde React.
const {
    estudianteId: idRecibido,
    monto,
    nota
} = req.body ?? {};

// Aceptar IDs numéricos o textos que representan enteros.
if (
    !['string', 'number'].includes(typeof idRecibido) ||
    !/^\d+$/.test(String(idRecibido))
) {
    throw new HttpError(400, {
        error: 'Debes indicar un estudiante válido.'
    });
}

// Convertir a entero para realizar las consultas en Prisma.
const estudianteId = Number(idRecibido);

if (
    !Number.isInteger(estudianteId) ||
    estudianteId <= 0 ||
    estudianteId > 2147483647
) {
    throw new HttpError(400, {
        error: 'Debes indicar un estudiante válido.'
    });
}

  const montoNumero = Number(monto);

  if (
    monto === null ||
    monto === undefined ||
    !Number.isFinite(montoNumero) ||
    montoNumero <= 0 ||
    !/^\d+(\.\d{1,2})?$/.test(String(monto))
  ) {
    throw new HttpError(400, {
      error: 'El monto debe ser positivo y tener máximo dos decimales.'
    });
  }

  if (nota != null && typeof nota !== 'string') {
    throw new HttpError(400, {
      error: 'La nota debe ser un texto.'
    });
  }

  const estudiante = await prisma.usuario.findUnique({
    where: { id: estudianteId }
  });

  if (!estudiante || estudiante.rol !== 'ESTUDIANTE') {
    throw new HttpError(404, {
      error: 'Estudiante no encontrado.'
    });
  }

  const multas = await prisma.devolucion.aggregate({
    where: {
      prestamo: {
        estudianteId
      }
    },
    _sum: {
      penalidad: true
    }
  });

  const pagos = await prisma.pago.aggregate({
    where: { estudianteId },
    _sum: {
      monto: true
    }
  });

  const totalMultas = Number(multas._sum.penalidad || 0);
  const totalPagos = Number(pagos._sum.monto || 0);

  const deuda = Math.max(
    0,
    Number((totalMultas - totalPagos).toFixed(2))
  );

  if (deuda === 0) {
    throw new HttpError(400, {
      error: 'El estudiante no tiene deuda pendiente.'
    });
  }

  if (montoNumero > deuda) {
    throw new HttpError(400, {
      error: 'El pago no puede superar la deuda pendiente.'
    });
  }

  const pago = await prisma.pago.create({
    data: {
      estudianteId,
      monto: montoNumero,
      nota: nota?.trim() || null
    }
  });

  const deudaRestante = Number(
    (deuda - montoNumero).toFixed(2)
  );

  res.status(201).json({
    mensaje: 'Pago registrado correctamente.',
    pago,
    deudaRestante
  });
}
