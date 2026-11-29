// Patrón Repositorio: la única capa que habla con la base de datos.
// RepositoryBase tiene el CRUD genérico; cada entidad lo hereda y agrega sus consultas propias.
//
//   const repo = new RepositoryBase(prisma.carrera);
//   await repo.findAll({ orderBy: { nombre: "asc" } });
//
// `modelo` es el delegado de Prisma de una tabla: prisma.usuario, prisma.carrera, etc.
export class RepositoryBase {
  constructor(modelo) {
    this.modelo = modelo;
  }

  findAll(opciones = {}) {
    return this.modelo.findMany(opciones);
  }

  findById(id, opciones = {}) {
    return this.modelo.findUnique({ where: { id }, ...opciones });
  }

  findOne(where, opciones = {}) {
    return this.modelo.findFirst({ where, ...opciones });
  }

  create(data, opciones = {}) {
    return this.modelo.create({ data, ...opciones });
  }

  update(id, data, opciones = {}) {
    return this.modelo.update({ where: { id }, data, ...opciones });
  }

  delete(id) {
    return this.modelo.delete({ where: { id } });
  }
}
