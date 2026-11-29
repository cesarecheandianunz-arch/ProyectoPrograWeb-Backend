// Catálogos de los formularios de registro. Solo necesitan el CRUD genérico.
import { prisma } from "../config/database.js";
import { RepositoryBase } from "../repositories/RepositoryBase.js";

export const carreraRepository = new RepositoryBase(prisma.carrera);
export const almacenRepository = new RepositoryBase(prisma.almacen);
