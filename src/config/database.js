// Conexión a PostgreSQL con Prisma 7 (igual que src/lib/prisma.js de la clase).
// El adaptador @prisma/adapter-pg usa el driver `pg` para hablar con la base.
// Todos los repositorios importan `prisma` desde aquí: una sola conexión para toda la API.
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client.js";

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});

export const prisma = new PrismaClient({ adapter });
