// Pruebas de HU-2. Copia el patrón de hu1.test.js (iniciarServidor + cliente).

import { test } from 'node:test';
import assert from 'node:assert/strict';

// Importar las funciones que queremos comprobar
import {
    calcularDisponibilidad,
    codigoInventarioValido,
    estadosPermitidos,
    impedimentoEliminar,
    validarDatosEquipo
} from '../src/hu2-inventario/hu2.services.js';


// Prueba 1: comprobar conteos de disponibilidad
test('Calcular disponibilidad del equipo', () => {

    const equipo = {
        unidades: [
            { estado: 'DISPONIBLE' },
            { estado: 'PRESTADA' },
            { estado: 'BAJA' }
        ]
    };

    const resultado = calcularDisponibilidad(equipo);

    assert.equal(resultado.total, 3);
    assert.equal(resultado.libres, 1);
    assert.equal(resultado.prestadas, 1);
    assert.equal(resultado.baja, 1);
});


// Prueba 2: validar códigos de inventario
test('Validar código de inventario', () => {

    assert.equal(
        codigoInventarioValido('INV-OSC-1234'),
        true
    );

    assert.equal(
        codigoInventarioValido('INV-ABC-XXXX'),
        false
    );
});


// Prueba 3: comprobar cambios permitidos
test('Validar cambios de estado', () => {

    assert.deepEqual(
        estadosPermitidos('DISPONIBLE'),
        ['MANTENIMIENTO', 'BAJA']
    );

    assert.deepEqual(
        estadosPermitidos('PRESTADA'),
        []
    );

    assert.deepEqual(
        estadosPermitidos('BAJA'),
        []
    );
});


// Prueba 4: impedir eliminación con préstamos
test('Impedir eliminar equipo con préstamos', () => {

    const equipo = {
        solicitudes: [],

        unidades: [
            {
                estado: 'DISPONIBLE',
                prestamos: [{ id: 1 }],
                solicitudes: []
            }
        ]
    };

    assert.notEqual(
        impedimentoEliminar(equipo),
        ''
    );

    // Un equipo vacío sí puede eliminarse
    const equipoVacio = {
        solicitudes: [],
        unidades: []
    };

    assert.equal(impedimentoEliminar(equipoVacio),'');
});


// Prueba 5: validar los datos de equipos
test('Validar campos obligatorios del equipo', () => {

    // Objeto vacío: debe tener errores
    const errores = validarDatosEquipo({});

    assert.ok(errores.nombre);

    // Objeto correcto: no debe tener errores
    const equipo = {
        nombre: 'Equipo de prueba',
        marca: 'Marca',
        modelo: 'Modelo',
        descripcion: '',
        categoriaId: 1,
        fotografias: [],
        accesorios: [],
        requiereAutorizacion: false,
        permiteRenovacion: true,
        duracionDias: 7,
        penalidadDiaria: 0
    };

    assert.deepEqual(
        validarDatosEquipo(equipo),
        {}
    );
});
