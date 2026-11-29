// Levanta la API en un puerto libre y da un `pedir` que guarda el token de sesión.
import "dotenv/config";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";

export async function iniciarServidor() {
  const servidor = app.listen(0);
  await new Promise((r) => servidor.once("listening", r));
  const base = `http://localhost:${servidor.address().port}`;
  return {
    base,
    cerrar: async () => { servidor.close(); await prisma.$disconnect(); },
  };
}

// Cliente que se comporta como el front: después del login envía `Authorization: Bearer <token>`.
export function cliente(base) {
  let token = "";
  return async function pedir(metodo, ruta, cuerpo) {
    const res = await fetch(base + ruta, {
      method: metodo,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await res.text();
    const body = texto ? JSON.parse(texto) : null;
    if (body?.token) token = body.token;
    return { status: res.status, body, headers: res.headers };
  };
}
