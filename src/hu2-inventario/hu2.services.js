
// ----
// SERVICE HU-2: reglas de negocio del inventario
//------
// Calcular las cantidades de unidades de cada equipo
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

    // Spread: conservar los datos originales del equipo
    // y agregar las cantidades calculadas
    return {
        ...equipo,
        total: equipo.unidades.length,
        libres: disponibles.length,
        prestadas: prestadas.length,
        mantenimiento: mantenimiento.length,
        baja: bajas.length
    };
}


// Validar identificadores enteros de PostgreSQL
export function idValido(id) {

    return Number.isInteger(id) &&
           id > 0 &&
           id <= 2147483647;
}


// Validar el formato de las fotografías
function fotoValida(url) {

    if (typeof url !== 'string') {
        return false;
    }

    // Fotografías locales del proyecto
    if (
        url.startsWith('/img/') &&
        !url.includes('..') &&
        !url.includes('\\')
    ) {
        const nombre = url.toLowerCase();

        return nombre.endsWith('.jpg') ||
               nombre.endsWith('.jpeg') ||
               nombre.endsWith('.png') ||
               nombre.endsWith('.webp');
    }

    // Fotografías cargadas desde archivos
    if (
        url.startsWith('data:image/png;base64,') ||
        url.startsWith('data:image/jpeg;base64,')
    ) {
        return url.length <= 800050;
    }

    // Fotografías mediante URL
    try {
        const direccion = new URL(url);

        return direccion.protocol === 'http:' ||
               direccion.protocol === 'https:';

    } catch {
        return false;
    }
}


// Validaciones reutilizables para POST y PUT
export function validarDatosEquipo(datos) {

    // Objeto donde almacenaremos los errores
    const errores = {};

    // Validar los campos obligatorios
    const obligatorios = ['nombre', 'marca', 'modelo'];

    for (const campo of obligatorios) {

        if (
            typeof datos[campo] !== 'string' ||
            !datos[campo].trim()
        ) {
            errores[campo] = 'Este campo es obligatorio.';
        }
    }

    // Validar descripción
    if (
        typeof datos.descripcion !== 'string' ||
        datos.descripcion.length > 400
    ) {
        errores.descripcion = 'Máximo 400 caracteres.';
    }

    // Validar categoría
    if (!idValido(datos.categoriaId)) {
        errores.categoriaId = 'Categoría inválida.';
    }

    // Validar duración
    if (!idValido(datos.duracionDias)) {
        errores.duracionDias =
            'Ingresa una duración entera positiva.';
    }

    // Validar penalidad diaria
    const penalidad = datos.penalidadDiaria;

    if (
        !Number.isFinite(penalidad) ||
        penalidad < 0 ||
        penalidad > 999999.99 ||
        Number(penalidad.toFixed(2)) !== penalidad
    ) {
        errores.penalidadDiaria = 'Penalidad inválida.';
    }

    // Máximo tres fotografías válidas
    if (
        !Array.isArray(datos.fotografias) ||
        datos.fotografias.length > 3 ||
        !datos.fotografias.every(fotoValida)
    ) {
        errores.fotografias =
            'Máximo tres fotografías válidas.';
    }

    // Validar arreglo de accesorios
    if (
        !Array.isArray(datos.accesorios) ||
        !datos.accesorios.every(
            (accesorio) => typeof accesorio === 'string'
        )
    ) {
        errores.accesorios = 'Accesorios inválidos.';
    }

    // Validar campos booleanos
    if (typeof datos.requiereAutorizacion !== 'boolean') {
        errores.requiereAutorizacion = 'Valor inválido.';
    }

    if (typeof datos.permiteRenovacion !== 'boolean') {
        errores.permiteRenovacion = 'Valor inválido.';
    }

    return errores;
}


// Validar el formato INV-XXX-0000
export function codigoInventarioValido(codigo) {

    if (typeof codigo !== 'string') {
        return false;
    }

    const partes = codigo.trim().toUpperCase().split('-');

    if (partes.length !== 3) {
        return false;
    }

    if (
        partes[0] !== 'INV' ||
        partes[1].length !== 3 ||
        partes[2].length !== 4
    ) {
        return false;
    }

    const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

    for (const letra of partes[1]) {
        if (!letras.includes(letra)) {
            return false;
        }
    }

    const numeros = '0123456789';

    for (const digito of partes[2]) {
        if (!numeros.includes(digito)) {
            return false;
        }
    }

    return true;
}


// Estados permitidos desde nuestra HU-2
export function estadosPermitidos(estadoActual) {

    if (estadoActual === 'DISPONIBLE') {
        return ['MANTENIMIENTO', 'BAJA'];
    }

    if (estadoActual === 'MANTENIMIENTO') {
        return ['DISPONIBLE', 'BAJA'];
    }

    // PRESTADA: corresponde a HU-4 y HU-5
    // BAJA: estado definitivo
    return [];
}


// DELETE: comprobar si un equipo puede eliminarse
export function impedimentoEliminar(equipo) {

    // Recorrer todas las unidades del equipo
    for (const unidad of equipo.unidades) {

        if (unidad.estado === 'PRESTADA') {
            return 'Hay unidades con préstamo vigente.';
        }

        // No eliminar unidades con historial de
        // solicitudes o préstamos
        if (
            unidad.prestamos.length > 0 ||
            unidad.solicitudes.length > 0
        ) {
            return 'El equipo tiene historial de solicitudes o préstamos.';
        }
    }

    // Comprobar solicitudes asociadas al equipo
    if (equipo.solicitudes.length > 0) {
        return 'El equipo tiene solicitudes asociadas.';
    }

    // Texto vacío: no existe impedimento
    return '';
}
