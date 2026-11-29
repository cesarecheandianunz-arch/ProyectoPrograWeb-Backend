// Pruebas automáticas de HU-1. Necesitan la base levantada, migrada y con seed:
//   npm run db:up · npx prisma migrate dev · npm run seed · npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { iniciarServidor, cliente } from "./ayuda.js";
import { prisma } from "../src/config/database.js";

const PASSWORD = process.env.SEED_PASSWORD || "Prueba123";
const sufijo = Date.now();
const correoEstudiante = `test.est${sufijo}@aloe.ulima.edu.pe`;
const correoEncargado = `test.enc${sufijo}@ulima.edu.pe`;
let srv;

before(async () => { srv = await iniciarServidor(); });
after(async () => {
  await prisma.usuario.deleteMany({ where: { correo: { in: [correoEstudiante, correoEncargado] } } });
  await srv.cerrar();
});

const registroValido = {
  nombres: "Ana", apellidos: "Prueba Test", carrera: "Ingeniería de Sistemas", ciclo: "4",
  correo: correoEstudiante, password: "Segura123", confirmar: "Segura123", acepta: true,
};

test("GET /health responde 200", async () => {
  const r = await cliente(srv.base)("GET", "/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "ok");
});

test("CORS: solo responde al origen permitido", async () => {
  const permitido = await fetch(srv.base + "/health", { headers: { Origin: "http://localhost:5173" } });
  assert.equal(permitido.headers.get("access-control-allow-origin"), "http://localhost:5173");
  const otro = await fetch(srv.base + "/health", { headers: { Origin: "https://otro.com" } });
  assert.equal(otro.headers.get("access-control-allow-origin"), null);
});

test("POST /api/estudiantes: errores por campo con el formato del front", async () => {
  const r = await cliente(srv.base)("POST", "/api/estudiantes", { ...registroValido, correo: "alguien@gmail.com", password: "corta", acepta: false });
  assert.equal(r.status, 400);
  assert.ok(r.body.errores.correo);
  assert.ok(r.body.errores.password);
  assert.ok(r.body.errores.acepta);
});

test("registro de estudiante, correo duplicado (409) y login con token", async () => {
  const pedir = cliente(srv.base);
  const r = await pedir("POST", "/api/estudiantes", registroValido);
  assert.equal(r.status, 201);
  assert.equal(r.body.usuario.rol, "ESTUDIANTE");
  assert.equal(r.body.usuario.passwordHash, undefined);

  assert.equal((await pedir("POST", "/api/estudiantes", registroValido)).status, 409);
  assert.equal((await pedir("POST", "/api/auth/login", { correo: correoEstudiante, password: "Otra1234" })).status, 401);

  const ok = await pedir("POST", "/api/auth/login", { correo: correoEstudiante, password: "Segura123" });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);

  const yo = await pedir("GET", "/api/auth/me");
  assert.equal(yo.body.usuario.correo, correoEstudiante);
});

test("mi cuenta: PATCH perfil y PUT contraseña", async () => {
  const pedir = cliente(srv.base);
  await pedir("POST", "/api/auth/login", { correo: correoEstudiante, password: "Segura123" });

  const perfil = await pedir("PATCH", "/api/usuarios/me", { nombres: "Ana María", apellidos: "Prueba Test", carrera: "Comunicación", ciclo: 5, celular: "987654321" });
  assert.equal(perfil.status, 200);
  assert.equal(perfil.body.usuario.carrera, "Comunicación");

  const malActual = await pedir("PUT", "/api/usuarios/me/password", { actual: "NoEsEsta1", nueva: "Nueva1234", confirmar: "Nueva1234" });
  assert.equal(malActual.status, 400);
  assert.ok(malActual.body.errores.actual);

  assert.equal((await pedir("PUT", "/api/usuarios/me/password", { actual: "Segura123", nueva: "Nueva1234", confirmar: "Nueva1234" })).status, 200);
  assert.equal((await cliente(srv.base)("POST", "/api/auth/login", { correo: correoEstudiante, password: "Nueva1234" })).status, 200);
});

test("sin token: 401; con token inválido: 401", async () => {
  assert.equal((await cliente(srv.base)("GET", "/api/auth/me")).status, 401);
  const r = await fetch(srv.base + "/api/auth/me", { headers: { Authorization: "Bearer inventado" } });
  assert.equal(r.status, 401);
});

test("encargado: queda PENDIENTE, un estudiante no puede aprobar (403) y el jefe sí", async () => {
  const pedir = cliente(srv.base);
  const r = await pedir("POST", "/api/encargados", {
    nombres: "Luis", apellidos: "Prueba", correo: correoEncargado, password: "Segura123", confirmar: "Segura123", almacen: "Almacén H-102", anexo: "3121",
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.usuario.estado, "PENDIENTE");
  assert.equal((await pedir("POST", "/api/auth/login", { correo: correoEncargado, password: "Segura123" })).status, 403);

  const est = cliente(srv.base);
  await est("POST", "/api/auth/login", { correo: "rmendoza@aloe.ulima.edu.pe", password: PASSWORD });
  assert.equal((await est("PATCH", `/api/encargados/${r.body.usuario.id}`, { estado: "ACTIVA" })).status, 403);

  const jefe = cliente(srv.base);
  await jefe("POST", "/api/auth/login", { correo: "jefe.lab@ulima.edu.pe", password: PASSWORD });
  const pendientes = await jefe("GET", "/api/encargados?estado=PENDIENTE");
  assert.ok(pendientes.body.some((e) => e.correo === correoEncargado));
  assert.equal((await jefe("PATCH", `/api/encargados/${r.body.usuario.id}`, { estado: "ACTIVA" })).status, 200);
  assert.equal((await jefe("PATCH", "/api/encargados/no-existe", { estado: "ACTIVA" })).status, 404);

  assert.equal((await pedir("POST", "/api/auth/login", { correo: correoEncargado, password: "Segura123" })).status, 200);
});

test("recuperación: misma respuesta exista o no el correo; enlace falso rechazado", async () => {
  const pedir = cliente(srv.base);
  const existe = await pedir("POST", "/api/recuperaciones", { correo: correoEstudiante });
  const noExiste = await pedir("POST", "/api/recuperaciones", { correo: "nadie.aqui@aloe.ulima.edu.pe" });
  assert.equal(existe.status, 202);
  assert.deepEqual(existe.body, noExiste.body);

  const malo = await pedir("PATCH", "/api/recuperaciones/inventado", { nueva: "Otra12345", confirmar: "Otra12345" });
  assert.equal(malo.status, 400);
});

test("catálogos para los formularios", async () => {
  const pedir = cliente(srv.base);
  assert.ok((await pedir("GET", "/api/catalogos/carreras")).body.includes("Ingeniería de Sistemas"));
  assert.ok((await pedir("GET", "/api/catalogos/almacenes")).body.includes("Almacén H-102"));
});
