// Repositorio de la tabla Usuario: todas las consultas de usuarios de HU-1 están aquí.
import { prisma } from "../config/database.js";
import { RepositoryBase } from "../repositories/RepositoryBase.js";

// Siempre traemos el almacén del encargado junto con el usuario (JOIN con include).
const conAlmacen = { include: { almacen: true } };

class UsuarioRepository extends RepositoryBase {
  constructor() {
    super(prisma.usuario);
  }

  findByCorreo(correo) {
    return this.modelo.findUnique({ where: { correo }, ...conAlmacen });
  }

  findByIdConAlmacen(id) {
    return this.findById(id, conAlmacen);
  }

  crear(data) {
    return this.create(data, conAlmacen);
  }

  actualizar(id, data) {
    return this.update(id, data, conAlmacen);
  }

  findEncargados(estado) {
    return this.findAll({
      where: { rol: "ENCARGADO", ...(estado ? { estado } : {}) },
      orderBy: { creadoEn: "desc" },
      ...conAlmacen,
    });
  }

  findEncargadoById(id) {
    return this.findOne({ id, rol: "ENCARGADO" });
  }
}

export const usuarioRepository = new UsuarioRepository();
