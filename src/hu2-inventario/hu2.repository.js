
import { prisma } from "../config/database.js";
import { RepositoryBase } from "../repositories/RepositoryBase.js";

// ==================================================
// REPOSITORY HU-2: acceso a la base de datos
// ==================================================

// Relaciones reutilizables para consultar equipos
const relacionesEquipo = {

    categoria: {
        select: { nombre: true }
    },

    unidades: {
        select: {
            codigo: true,
            estado: true
        }
    }
};


// Clase hija para trabajar con el modelo Equipo
class EquipoRepository extends RepositoryBase {

    constructor() {

        // Ejecutar el constructor de la clase padre
        // this.modelo será prisma.equipo
        super(prisma.equipo);
    }

    // GET: listar equipos aplicando filtros
    listar(where) {

        return this.findAll({
            where: where,
            include: relacionesEquipo
        });
    }

    // GET: buscar equipo mediante su ID
    buscarPorId(id) {

        return this.findById(id, {
            include: relacionesEquipo
        });
    }

    // POST: registrar un equipo
    registrar(data) {

        return this.create(data, {
            include: relacionesEquipo
        });
    }

    // PUT: actualizar un equipo
    actualizar(id, data) {

        return this.update(id, data, {
            include: relacionesEquipo
        });
    }

    // Buscar equipos con marca y modelo repetidos
    buscarDuplicado(marca, modelo, id) {

        const where = {
            marca: {
                equals: marca,
                mode: 'insensitive'
            },
            modelo: {
                equals: modelo,
                mode: 'insensitive'
            }
        };

        // En el PUT excluimos al propio equipo
        if (id !== undefined) {
            where.NOT = { id: id };
        }

        return this.findOne(where);
    }

    // Consultar relaciones antes de eliminar
    buscarParaEliminar(id) {

        return this.findById(id, {
            include: {

                solicitudes: {
                    select: { id: true }
                },

                unidades: {
                    include: {

                        prestamos: {
                            select: { id: true }
                        },

                        solicitudes: {
                            select: { id: true }
                        }
                    }
                }
            }
        });
    }

    // DELETE: eliminar las unidades y el equipo
    eliminarConUnidades(id) {

        // Transacción: todas las operaciones deben
        // completarse correctamente o se revierten
        return prisma.$transaction(async (tx) => {

            // Primero eliminar las unidades permitidas
            await tx.unidad.deleteMany({
                where: {
                    equipoId: id,

                    estado: {
                        not: 'PRESTADA'
                    },

                    prestamos: {
                        none: {}
                    },

                    solicitudes: {
                        none: {}
                    }
                }
            });

            // Después eliminar el equipo, únicamente
            // si no quedan unidades ni solicitudes
            return tx.equipo.delete({
                where: {
                    id: id,

                    unidades: {
                        none: {}
                    },

                    solicitudes: {
                        none: {}
                    }
                }
            });
        });
    }
}


// Clase hija para trabajar con Categoria
class CategoriaRepository extends RepositoryBase {

    constructor() {

        // Los métodos heredados trabajan con Categoria
        super(prisma.categoria);
    }
}


// Relaciones que necesita el encargado
const relacionesUnidad = {

    // Recuperar préstamos activos
    prestamos: {
        where: { estado: 'ACTIVO' },
        select: {
            id: true,
            codigo: true
        }
    },

    // Recuperar solicitudes aprobadas
    solicitudes: {
        where: { estado: 'APROBADA' },
        select: { id: true }
    },

    // Recuperar el historial del nuevo modelo Prisma
    historial: {
        orderBy: { fecha: 'desc' }
    }
};


// Clase hija para trabajar con Unidad
class UnidadRepository extends RepositoryBase {

    constructor() {
        super(prisma.unidad);
    }

    // GET: recuperar unidades de un equipo
    listarPorEquipo(equipoId) {

        return this.findAll({
            where: {
                equipoId: equipoId
            },

            orderBy: {
                codigo: 'asc'
            },

            include: relacionesUnidad
        });
    }

    // Buscar una unidad mediante su código
    buscarPorCodigo(codigo) {

        // Unidad tiene codigo como PK, no id
        // Por eso no usamos findById del padre
        return this.modelo.findUnique({
            where: {
                codigo: codigo
            },

            include: relacionesUnidad
        });
    }

    // PATCH: cambiar el estado y registrar el historial
    actualizarEstado(codigo, anterior, nuevo, motivo) {

        return this.modelo.update({

            // Comprobar nuevamente que la unidad
            // conserva el estado anterior y está libre
            where: {
                codigo: codigo,
                estado: anterior,

                prestamos: {
                    none: {
                        estado: 'ACTIVO'
                    }
                },

                solicitudes: {
                    none: {
                        estado: 'APROBADA'
                    }
                }
            },

            // Actualizar el estado y crear su historial
            data: {
                estado: nuevo,

                historial: {
                    create: {
                        anterior: anterior,
                        nuevo: nuevo,
                        motivo: motivo
                    }
                }
            },

            include: relacionesUnidad
        });
    }
}


// Instancias que importará hu2.controller.js
export const equipoRepository = new EquipoRepository();

export const categoriaRepository = new CategoriaRepository();

export const unidadRepository = new UnidadRepository();
