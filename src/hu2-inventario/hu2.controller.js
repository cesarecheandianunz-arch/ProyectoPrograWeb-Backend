
// Importar las instancias de nuestros repositorios
import {
    equipoRepository,
    categoriaRepository,
    unidadRepository
} from "./hu2.repository.js";

// Importar las reglas de negocio del Service
import {
    calcularDisponibilidad,
    validarDatosEquipo,
    codigoInventarioValido,
    estadosPermitidos,
    impedimentoEliminar,
    idValido
} from "./hu2.services.js";

// Manejo de errores compartido por todo el backend
import {
    HttpError,
    exigirSinErrores
} from "../lib/errores.js";


// ==================================================
// FUNCIONES AUXILIARES (DRY)
// ==================================================

// Validar que el cliente envíe un objeto JSON
function validarBody(body) {

    if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body)
    ) {
        throw new HttpError(400, {
            error: 'Datos inválidos.'
        });
    }
}


// Obtener y validar un ID enviado en la URL
function obtenerId(req) {

    const id = Number(req.params.id);

    if (!idValido(id)) {
        throw new HttpError(400, {
            error: 'ID inválido.'
        });
    }

    return id;
}


// Comprobar que exista un equipo
async function exigirEquipo(id) {

    const equipo = await equipoRepository.buscarPorId(id);

    if (!equipo) {
        throw new HttpError(404, {
            error: 'Equipo no encontrado.'
        });
    }

    return equipo;
}


// ==================================================
// GET: LISTAR EQUIPOS Y APLICAR FILTROS
// ==================================================

export async function obtenerEquipos(req, res) {

    // Recuperar los filtros enviados mediante query
    const {
        buscar,
        categoria,
        estado,
        disponibilidad
    } = req.query;

    // Validar que los filtros sean textos
    const filtros = [
        buscar,
        categoria,
        estado,
        disponibilidad
    ];

    for (const filtro of filtros) {

        if (
            filtro !== undefined &&
            typeof filtro !== 'string'
        ) {
            throw new HttpError(400, {
                error: 'Filtros inválidos.'
            });
        }
    }

    // Construir condiciones para Prisma
    const where = {};

    // Buscar por nombre, marca, modelo o código
    if (buscar) {

        where.OR = [

            {
                nombre: {
                    contains: buscar,
                    mode: 'insensitive'
                }
            },

            {
                marca: {
                    contains: buscar,
                    mode: 'insensitive'
                }
            },

            {
                modelo: {
                    contains: buscar,
                    mode: 'insensitive'
                }
            },

            {
                unidades: {
                    some: {
                        codigo: {
                            contains: buscar,
                            mode: 'insensitive'
                        }
                    }
                }
            }
        ];
    }

    // Filtrar por categoría
    if (categoria) {

        where.categoria = {
            nombre: {
                equals: categoria,
                mode: 'insensitive'
            }
        };
    }

    // Filtrar por estado de las unidades
    if (estado) {

        const estados = [
            'DISPONIBLE',
            'PRESTADA',
            'MANTENIMIENTO',
            'BAJA'
        ];

        if (!estados.includes(estado)) {
            throw new HttpError(400, {
                error: 'Estado inválido.'
            });
        }

        // some: debe existir al menos una unidad
        // que tenga el estado solicitado
        where.unidades = {
            some: {
                estado: estado
            }
        };
    }

    // Validar el filtro de disponibilidad
    if (
        disponibilidad &&
        !['conLibres', 'sinLibres'].includes(disponibilidad)
    ) {
        throw new HttpError(400, {
            error: 'Disponibilidad inválida.'
        });
    }

    // Consultar PostgreSQL mediante el Repository
    const equipos = await equipoRepository.listar(where);

    // Service: calcular los conteos de cada equipo
    let resultado = equipos.map((equipo) => {
        return calcularDisponibilidad(equipo);
    });

    // Filtrar los equipos que tienen unidades libres
    if (disponibilidad === 'conLibres') {

        resultado = resultado.filter((equipo) => {
            return equipo.libres > 0;
        });
    }

    // Filtrar equipos sin unidades disponibles
    if (disponibilidad === 'sinLibres') {

        resultado = resultado.filter((equipo) => {
            return equipo.libres === 0;
        });
    }

    return res.status(200).json(resultado);
}


// ==================================================
// GET: CONSULTAR EQUIPO POR ID
// ==================================================

export async function obtenerEquipoPorId(req, res) {

    // Reutilizar las funciones auxiliares
    const id = obtenerId(req);

    const equipo = await exigirEquipo(id);

    const resultado = calcularDisponibilidad(equipo);

    return res.status(200).json(resultado);
}


// ==================================================
// GET: LISTAR CATEGORÍAS
// ==================================================

export async function obtenerCategorias(req, res) {

    // Método findAll heredado de RepositoryBase
    const categorias = await categoriaRepository.findAll({
        orderBy: {
            nombre: 'asc'
        }
    });

    return res.status(200).json(categorias);
}


// ==================================================
// PREPARAR DATOS PARA POST Y PUT
// ==================================================

async function prepararEquipo(body, id) {

    validarBody(body);

    // Obtener exclusivamente los campos permitidos
    const {
        nombre,
        marca,
        modelo,
        descripcion = '',
        categoriaId,
        fotografias = [],
        accesorios = [],
        requiereAutorizacion = false,
        permiteRenovacion = false,
        duracionDias,
        penalidadDiaria
    } = body;

    // Construir el objeto que enviaremos a Prisma
    const data = {
        nombre,
        marca,
        modelo,
        descripcion,
        categoriaId,
        fotografias,
        accesorios,
        requiereAutorizacion,
        permiteRenovacion,
        duracionDias,
        penalidadDiaria
    };

    // Service: aplicar las reglas de validación
    const errores = validarDatosEquipo(data);

    // Si existen errores, lanzar HTTP 400
    exigirSinErrores(errores);

    // Eliminar espacios exteriores
    data.nombre = data.nombre.trim();
    data.marca = data.marca.trim();
    data.modelo = data.modelo.trim();

    // Verificar que exista la categoría
    const categoria = await categoriaRepository.findById(
        categoriaId
    );

    if (!categoria) {
        errores.categoriaId = 'La categoría no existe.';
    }

    // Verificar que no exista marca y modelo repetidos
    const duplicado = await equipoRepository.buscarDuplicado(
        data.marca,
        data.modelo,
        id
    );

    if (duplicado) {
        errores.modelo =
            'Ya existe un equipo con esta marca y modelo.';
    }

    exigirSinErrores(errores);

    return data;
}


// ==================================================
// POST: REGISTRAR EQUIPO
// ==================================================

export async function crearEquipo(req, res) {

    // Validar y preparar el cuerpo de la petición
    const data = await prepararEquipo(req.body);

    // Repository: insertar el nuevo equipo
    const equipo = await equipoRepository.registrar(data);

    // Calcular disponibilidad inicial
    const resultado = calcularDisponibilidad(equipo);

    return res.status(201).json(resultado);
}


// ==================================================
// PUT: ACTUALIZAR EQUIPO
// ==================================================

export async function actualizarEquipo(req, res) {

    const id = obtenerId(req);

    // Verificar que el equipo exista
    await exigirEquipo(id);

    // Validar datos excluyendo al propio equipo
    // de la búsqueda de duplicados
    const data = await prepararEquipo(req.body, id);

    // Repository: actualizar PostgreSQL
    const equipo = await equipoRepository.actualizar(
        id,
        data
    );

    const resultado = calcularDisponibilidad(equipo);

    return res.status(200).json(resultado);
}


// ==================================================
// GET: CONSULTAR UNIDADES FÍSICAS
// ==================================================

export async function obtenerUnidades(req, res) {

    const id = obtenerId(req);

    await exigirEquipo(id);

    // Recuperar unidades, préstamos e historial
    const unidades = await unidadRepository.listarPorEquipo(
        id
    );

    return res.status(200).json(unidades);
}


// ==================================================
// POST: REGISTRAR NUEVA UNIDAD
// ==================================================

export async function crearUnidad(req, res) {

    const id = obtenerId(req);

    await exigirEquipo(id);

    validarBody(req.body);

    const {
        codigo,
        ubicacion,
        observacion = ''
    } = req.body;

    const errores = {};

    // Validar código de inventario
    if (!codigoInventarioValido(codigo)) {

        errores.codigo = 'Usa el formato INV-XXX-0000.';
    }

    // Validar ubicación
    if (
        typeof ubicacion !== 'string' ||
        !ubicacion.trim()
    ) {
        errores.ubicacion = 'Ingresa la ubicación.';
    }

    // Validar observación
    if (typeof observacion !== 'string') {

        errores.observacion = 'Observación inválida.';
    }

    exigirSinErrores(errores);

    // Normalizar el código antes de guardarlo
    const codigoNormalizado = codigo.trim().toUpperCase();

    // Comprobar que el código no exista
    const repetida = await unidadRepository.buscarPorCodigo(
        codigoNormalizado
    );

    if (repetida) {

        errores.codigo = 'Este código ya está registrado.';
    }

    exigirSinErrores(errores);

    // Preparar los datos de la nueva unidad
    const data = {
        codigo: codigoNormalizado,
        equipoId: id,
        ubicacion: ubicacion.trim(),
        estado: 'DISPONIBLE',
        observacion: observacion.trim()
    };

    // create(): método heredado de RepositoryBase
    const nuevaUnidad = await unidadRepository.create(data);

    return res.status(201).json(nuevaUnidad);
}


// ==================================================
// PATCH: CAMBIAR ESTADO DE UNA UNIDAD
// ==================================================

export async function cambiarEstadoUnidad(req, res) {

    // Código recibido mediante la URL
    const codigo = req.params.codigo;

    if (!codigoInventarioValido(codigo)) {
        throw new HttpError(400, {
            error: 'Código inválido.'
        });
    }

    validarBody(req.body);

    // Recuperar nuevo estado y motivo
    const nuevoEstado = req.body.estado;
    const motivo = req.body.motivo;

    const errores = {};

    const estados = [
        'DISPONIBLE',
        'PRESTADA',
        'MANTENIMIENTO',
        'BAJA'
    ];

    // Validar el nuevo estado
    if (!estados.includes(nuevoEstado)) {

        errores.estado = 'Estado inválido.';
    }

    // El motivo es obligatorio
    if (
        typeof motivo !== 'string' ||
        !motivo.trim()
    ) {
        errores.motivo = 'Ingresa el motivo del cambio.';
    }

    exigirSinErrores(errores);

    const codigoNormalizado = codigo.trim().toUpperCase();

    // Buscar la unidad y sus relaciones
    const unidad = await unidadRepository.buscarPorCodigo(
        codigoNormalizado
    );

    if (!unidad) {
        throw new HttpError(404, {
            error: 'Unidad no encontrada.'
        });
    }

    // Impedir cambios si tiene préstamos activos
    // o solicitudes aprobadas
    if (
        unidad.prestamos.length > 0 ||
        unidad.solicitudes.length > 0
    ) {
        throw new HttpError(409, {
            error: 'Unidad con préstamo activo o solicitud aprobada.'
        });
    }

    // Service: obtener las transiciones permitidas
    const permitidos = estadosPermitidos(unidad.estado);

    if (!permitidos.includes(nuevoEstado)) {
        throw new HttpError(409, {
            error: 'Cambio de estado no permitido.'
        });
    }

    // Repository: actualizar estado y guardar historial
    try {

        const actualizada =
            await unidadRepository.actualizarEstado(
                unidad.codigo,
                unidad.estado,
                nuevoEstado,
                motivo.trim()
            );

        return res.status(200).json(actualizada);

    } catch (error) {

        // P2025: la unidad dejó de cumplir las
        // condiciones de actualización de Prisma
        if (error.code === 'P2025') {
            throw new HttpError(409, {
                error: 'La unidad cambió. Recarga el inventario.'
            });
        }

        // Enviar otros errores al middleware grupal
        throw error;
    }
}


// ==================================================
// DELETE: ELIMINAR EQUIPO
// ==================================================

export async function eliminarEquipo(req, res) {

    const id = obtenerId(req);

    // Recuperar equipo, unidades, préstamos y solicitudes
    const equipo = await equipoRepository.buscarParaEliminar(
        id
    );

    if (!equipo) {
        throw new HttpError(404, {
            error: 'Equipo no encontrado.'
        });
    }

    // Service: comprobar reglas de eliminación
    const impedimento = impedimentoEliminar(equipo);

    // Si existe algún impedimento, no eliminar
    if (impedimento) {
        throw new HttpError(409, {
            error: impedimento
        });
    }

    // Repository: ejecutar la transacción de eliminación
    try {

        await equipoRepository.eliminarConUnidades(id);

    } catch (error) {

        // P2025: registro no encontrado o no cumple
        // las condiciones de eliminación
        // P2003: conflicto de clave foránea
        if (
            error.code === 'P2025' ||
            error.code === 'P2003'
        ) {
            throw new HttpError(409, {
                error: 'El equipo cambió o tiene registros asociados.'
            });
        }

        throw error;
    }

    // HTTP 204: eliminación correcta sin cuerpo JSON
    return res.status(204).end();
}
