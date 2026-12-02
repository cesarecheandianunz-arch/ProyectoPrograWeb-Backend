// Controlador de HU-1: recibe la petición, valida los datos, llama a los repositorios y responde.
// No escribe consultas a la base: eso lo hacen los repositorios.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { usuarioRepository } from "./usuario.repository.js";
import { tokenRecuperacionRepository } from "./tokenRecuperacion.repository.js";
import { carreraRepository, almacenRepository } from "./catalogo.repository.js";
import { HttpError, exigirSinErrores } from "../lib/errores.js";
import { enviarCorreo } from "../lib/correo.js";
// Mismas reglas que src/utils/cuenta.js del frontend (copiadas en src/compartido).
import { validarRegistro, validarPerfil, passwordValida, correoInstitucional } from "../compartido/cuenta.js";

const RONDAS_BCRYPT = 10;
const MINUTOS_ENLACE = 30;

// ---------- utilidades ----------

// El body puede traer números, null o nada; las validaciones esperan texto.
const texto = (valor) => (valor == null ? "" : String(valor));

// El token del enlace se guarda cifrado (hash), como una contraseña.
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

const anexoValido = (anexo) => /^\d{1,6}$/.test(anexo);

// URL del frontend para el enlace del correo. El front usa HashRouter (GitHub Pages no redirige
// rutas como /recuperar), así que el enlace siempre lleva /#/. Acepta FRONTEND_URL con o sin "/#" final.
export function baseFrontend(url = process.env.FRONTEND_URL || "http://localhost:5173") {
  return url.trim().replace(/\/?#?\/?$/, "");
}

function idDeRuta(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, { error: "El id debe ser un número entero." });
  return id;
}

// Lo que se devuelve al front. Nunca incluye passwordHash.
export function publico(u) {
  return {
    id: u.id,
    correo: u.correo,
    nombres: u.nombres,
    apellidos: u.apellidos,
    nombre: `${u.nombres} ${u.apellidos}`,
    rol: u.rol,
    estado: u.estado,
    carrera: u.carrera,
    ciclo: u.ciclo,
    celular: u.celular,
    almacen: u.almacen?.nombre ?? null,
    anexo: u.anexo,
  };
}

async function crearUsuario(data) {
  try {
    return await usuarioRepository.crear(data);
  } catch (err) {
    // P2002 = el correo ya existe (restricción @unique)
    if (err.code === "P2002") throw new HttpError(409, { errores: { correo: "Este correo ya está registrado." } });
    throw err;
  }
}

async function existeCarrera(nombre) {
  return Boolean(await carreraRepository.findOne({ nombre }));
}

// Token de sesión (JWT). El front lo envía en `Authorization: Bearer <token>`.
function crearToken(usuario, recordarme) {
  return jwt.sign({ sub: String(usuario.id), rol: usuario.rol }, process.env.JWT_SECRET, {
    expiresIn: recordarme ? "30d" : "8h",
  });
}

// ---------- registro ----------

// POST /api/estudiantes
export async function registrarEstudiante(req, res) {
  const b = req.body ?? {};
  const datos = {
    nombres: texto(b.nombres), apellidos: texto(b.apellidos), carrera: texto(b.carrera),
    ciclo: texto(b.ciclo), celular: texto(b.celular), correo: texto(b.correo),
    password: texto(b.password), confirmar: texto(b.confirmar), acepta: b.acepta === true,
  };
  const errores = validarRegistro(datos, "estudiante");
  if (!errores.carrera && !(await existeCarrera(datos.carrera))) errores.carrera = "Selecciona una carrera de la lista.";
  exigirSinErrores(errores);

  const usuario = await crearUsuario({
    correo: datos.correo.trim().toLowerCase(),
    passwordHash: await bcrypt.hash(datos.password, RONDAS_BCRYPT),
    nombres: datos.nombres.trim(),
    apellidos: datos.apellidos.trim(),
    rol: "ESTUDIANTE",
    carrera: datos.carrera,
    ciclo: Number(datos.ciclo),
    celular: datos.celular || null,
    aceptoReglamentoEn: new Date(),
  });
  res.status(201).json({ usuario: publico(usuario) });
}

// POST /api/encargados
export async function registrarEncargado(req, res) {
  const b = req.body ?? {};
  const datos = {
    nombres: texto(b.nombres), apellidos: texto(b.apellidos), almacen: texto(b.almacen),
    correo: texto(b.correo), password: texto(b.password), confirmar: texto(b.confirmar),
  };
  const anexo = texto(b.anexo).trim();
  const errores = validarRegistro(datos, "encargado");
  const almacen = datos.almacen ? await almacenRepository.findOne({ nombre: datos.almacen }) : null;
  if (!errores.almacen && !almacen) errores.almacen = "Selecciona un almacén de la lista.";
  if (anexo && !anexoValido(anexo)) errores.anexo = "El anexo solo lleva números (hasta seis).";
  exigirSinErrores(errores);

  const usuario = await crearUsuario({
    correo: datos.correo.trim().toLowerCase(),
    passwordHash: await bcrypt.hash(datos.password, RONDAS_BCRYPT),
    nombres: datos.nombres.trim(),
    apellidos: datos.apellidos.trim(),
    rol: "ENCARGADO",
    estado: "PENDIENTE", // el jefe de laboratorio debe aprobarlo
    almacenId: almacen.id,
    anexo: anexo || null,
  });
  res.status(201).json({ usuario: publico(usuario), mensaje: "Registro enviado. Queda pendiente de aprobación." });
}

// ---------- sesión ----------

// POST /api/auth/login
export async function login(req, res) {
  const b = req.body ?? {};
  const correo = texto(b.correo).trim().toLowerCase();
  const password = texto(b.password);
  if (!correo || !password) throw new HttpError(400, { error: "Completa tu correo y contraseña." });

  const usuario = await usuarioRepository.findByCorreo(correo);
  const valida = usuario && (await bcrypt.compare(password, usuario.passwordHash));
  // Mismo mensaje si el correo no existe o si la contraseña está mal (no revela cuál falló).
  if (!valida) throw new HttpError(401, { error: "Correo o contraseña incorrectos." });
  if (usuario.estado === "PENDIENTE") throw new HttpError(403, { error: "Tu cuenta está pendiente de aprobación por el jefe de laboratorio." });
  if (usuario.estado === "RECHAZADA") throw new HttpError(403, { error: "Tu registro fue rechazado. Comunícate con el laboratorio." });

  res.json({ token: crearToken(usuario, b.recordarme === true), usuario: publico(usuario) });
}

// GET /api/auth/me
export async function me(req, res) {
  const usuario = await usuarioRepository.findByIdConAlmacen(req.auth.id);
  if (!usuario || usuario.estado !== "ACTIVA") throw new HttpError(401, { error: "Inicia sesión para continuar." });
  res.json({ usuario: publico(usuario) });
}

// ---------- mi cuenta ----------

// PATCH /api/usuarios/me
export async function actualizarPerfil(req, res) {
  const b = req.body ?? {};
  const actual = await usuarioRepository.findById(req.auth.id);
  if (!actual) throw new HttpError(401, { error: "Inicia sesión para continuar." });

  const datos = {
    nombres: texto(b.nombres), apellidos: texto(b.apellidos), carrera: texto(b.carrera),
    ciclo: texto(b.ciclo), celular: texto(b.celular),
  };
  let cambios;
  if (actual.rol === "ESTUDIANTE") {
    const errores = validarPerfil(datos);
    if (!errores.carrera && !(await existeCarrera(datos.carrera))) errores.carrera = "Selecciona una carrera de la lista.";
    exigirSinErrores(errores);
    cambios = {
      nombres: datos.nombres.trim(), apellidos: datos.apellidos.trim(),
      carrera: datos.carrera, ciclo: Number(datos.ciclo), celular: datos.celular || null,
    };
  } else {
    const errores = {};
    if (!datos.nombres.trim()) errores.nombres = "Ingresa los nombres.";
    if (!datos.apellidos.trim()) errores.apellidos = "Ingresa los apellidos.";
    const anexo = texto(b.anexo).trim();
    if (anexo && !anexoValido(anexo)) errores.anexo = "El anexo solo lleva números (hasta seis).";
    exigirSinErrores(errores);
    cambios = { nombres: datos.nombres.trim(), apellidos: datos.apellidos.trim(), anexo: anexo || null };
  }
  // El correo y el rol no se pueden cambiar desde aquí.
  const usuario = await usuarioRepository.actualizar(actual.id, cambios);
  res.json({ usuario: publico(usuario) });
}

// PUT /api/usuarios/me/password
export async function cambiarPassword(req, res) {
  const b = req.body ?? {};
  const actual = texto(b.actual);
  const nueva = texto(b.nueva);
  const errores = {};
  if (!actual) errores.actual = "Ingresa la contraseña actual.";
  if (!passwordValida(nueva)) errores.nueva = "Mínimo ocho caracteres, una mayúscula y un número.";
  if (nueva !== texto(b.confirmar)) errores.confirmar = "Las contraseñas no coinciden.";
  exigirSinErrores(errores);

  const usuario = await usuarioRepository.findById(req.auth.id);
  if (!usuario || !(await bcrypt.compare(actual, usuario.passwordHash))) {
    throw new HttpError(400, { errores: { actual: "La contraseña actual no es correcta." } });
  }
  await usuarioRepository.update(usuario.id, { passwordHash: await bcrypt.hash(nueva, RONDAS_BCRYPT) });
  res.json({ mensaje: "Contraseña actualizada." });
}

// ---------- recuperación ----------

// POST /api/recuperaciones
export async function solicitarRecuperacion(req, res) {
  const correo = texto(req.body?.correo).trim().toLowerCase();
  if (!correoInstitucional(correo)) throw new HttpError(400, { errores: { correo: "Ingresa un correo institucional válido." } });

  const usuario = await usuarioRepository.findByCorreo(correo);
  if (usuario) {
    const token = crypto.randomBytes(32).toString("hex");
    const expiraEn = new Date(Date.now() + MINUTOS_ENLACE * 60 * 1000);
    await tokenRecuperacionRepository.reemplazar(usuario.id, hashToken(token), expiraEn);
    const enlace = `${baseFrontend()}/#/recuperar?token=${token}`;
    await enviarCorreo({
      para: correo,
      asunto: "Recupera tu acceso · Almacén de Equipos",
      texto: `Hola ${usuario.nombres}:\n\nPara crear una contraseña nueva abre este enlace (vence en ${MINUTOS_ENLACE} minutos):\n${enlace}\n\nSi no lo pediste, ignora este correo.`,
    });
  }
  // Siempre la misma respuesta: así nadie puede averiguar qué correos están registrados.
  res.status(202).json({ mensaje: "Si el correo está registrado, te enviamos un enlace para crear una contraseña nueva." });
}

// PATCH /api/recuperaciones/:token
export async function restablecerPassword(req, res) {
  const b = req.body ?? {};
  const nueva = texto(b.nueva);
  const errores = {};
  if (!passwordValida(nueva)) errores.nueva = "Mínimo ocho caracteres, una mayúscula y un número.";
  if (nueva !== texto(b.confirmar)) errores.confirmar = "Las contraseñas no coinciden.";
  exigirSinErrores(errores);

  const token = await tokenRecuperacionRepository.findByHash(hashToken(texto(req.params.token)));
  if (!token || token.usadoEn || token.expiraEn < new Date()) {
    throw new HttpError(400, { error: "El enlace no es válido o ya venció. Solicita uno nuevo." });
  }
  await tokenRecuperacionRepository.usar(token, await bcrypt.hash(nueva, RONDAS_BCRYPT));
  res.json({ mensaje: "Contraseña actualizada. Ya puedes iniciar sesión." });
}

// ---------- catálogos ----------

// GET /api/catalogos/carreras
export async function listarCarreras(req, res) {
  const carreras = await carreraRepository.findAll({ orderBy: { nombre: "asc" } });
  res.json(carreras.map((c) => c.nombre));
}

// GET /api/catalogos/almacenes
export async function listarAlmacenes(req, res) {
  const almacenes = await almacenRepository.findAll({ orderBy: { id: "asc" } });
  res.json(almacenes.map((a) => a.nombre));
}

// ---------- aprobación de encargados (JEFE) ----------

const ESTADOS = ["ACTIVA", "PENDIENTE", "RECHAZADA"];

// GET /api/encargados?estado=PENDIENTE
export async function listarEncargados(req, res) {
  const estado = texto(req.query.estado).toUpperCase();
  if (estado && !ESTADOS.includes(estado)) throw new HttpError(400, { error: "Estado no válido." });
  const encargados = await usuarioRepository.findEncargados(estado);
  res.json(encargados.map(publico));
}

// PATCH /api/encargados/:id   { estado: "ACTIVA" | "RECHAZADA" }
export async function cambiarEstadoEncargado(req, res) {
  const id = idDeRuta(req);
  const estado = texto(req.body?.estado).toUpperCase();
  if (!["ACTIVA", "RECHAZADA"].includes(estado)) throw new HttpError(400, { error: "El estado debe ser ACTIVA o RECHAZADA." });
  const encargado = await usuarioRepository.findEncargadoById(id);
  if (!encargado) throw new HttpError(404, { error: "Encargado no encontrado." });
  const usuario = await usuarioRepository.actualizar(id, { estado });
  res.json({ usuario: publico(usuario) });
}
