
import { prisma } from "../lib/prisma.js";

// Objeto reutilizable para consultar relaciones (DRY)
const relacionesEquipo = {
    categoria: {
        select: { nombre: true }
    },
    unidades: {
        select: { estado: true }
    }
};

// Consultar todos los equipos aplicando filtros
export async function listarEquipos(where) {

    const equipos = await prisma.equipo.findMany({
        where: where,
        include: relacionesEquipo
    });

    return equipos;
}

// Consultar un equipo mediante su ID
export async function buscarEquipoPorId(id) {

    const equipo = await prisma.equipo.findUnique({
        where: { id: id },
        include: relacionesEquipo
    });

    return equipo;
}

// Consultar todas las categorías
export async function listarCategorias() {

    const categorias = await prisma.categoria.findMany({
        orderBy: {
            nombre: 'asc'
        }
    });

    return categorias;
}
