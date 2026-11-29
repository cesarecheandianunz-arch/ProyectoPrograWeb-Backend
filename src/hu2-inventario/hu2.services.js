
// SERVICE: calcular la disponibilidad de un equipo
export function calcularDisponibilidad(equipo) {

    const disponibles = equipo.unidades.filter(
        (unidad) => unidad.estado === 'DISPONIBLE'
    );

    const prestadas = equipo.unidades.filter(
        (unidad) => unidad.estado === 'PRESTADA'
    );

    const mantenimiento = equipo.unidades.filter(
        (unidad) => unidad.estado === 'MANTENIMIENTO'
    );

    const bajas = equipo.unidades.filter(
        (unidad) => unidad.estado === 'BAJA'
    );

    return {
        ...equipo,
        total: equipo.unidades.length,
        libres: disponibles.length,
        prestadas: prestadas.length,
        mantenimiento: mantenimiento.length,
        baja: bajas.length
    };
}
