// Configuración del CLI de Prisma 7 (igual que en clase).
// La URL de la base NO va en schema.prisma: se lee del .env aquí.
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.js",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
