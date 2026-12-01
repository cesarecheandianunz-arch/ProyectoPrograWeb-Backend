
import { prisma } from '../config/database.js';
import { RepositoryBase } from '../repositories/RepositoryBase.js';

// relaciones necesarias para mostrar los datos de una solicitud
const relacionesSolicitud = {
  equipo: {
    include: {
      categoria: {
        select: {
          nombre: true,
        },
      },
    },
  },
  prestamo: {
    select: {
      estado: true,
    },
  },
};

// consultas relacionadas con las solicitudes
class SolicitudRepository extends RepositoryBase {
  constructor() {
    super(prisma.solicitud);
  }

  // obtiene las solicitudes de un estudiante
  listarDelEstudiante(estudianteId) {
    return this.findAll({
      where: {
        estudianteId,
      },
      include: relacionesSolicitud,
      orderBy: {
        creadaEn: 'desc',
      },
    });
  }

  // busca una solicitud y verifica que pertenezca al estudiante
  buscarDelEstudiante(codigo, estudianteId) {
    return this.modelo.findFirst({
      where: {
        codigo,
        estudianteId,
      },
      include: relacionesSolicitud,
    });
  }

  // registra una nueva solicitud
  registrar(data) {
    return this.create(data, {
      include: relacionesSolicitud,
    });
  }

  // actualiza los datos de una solicitud
  actualizar(id, data) {
    return this.update(id, data, {
      include: relacionesSolicitud,
    });
  }
}

// consultas relacionadas con los cursos
class CursoRepository extends RepositoryBase {
  constructor() {
    super(prisma.curso);
  }

  // obtiene todos los cursos ordenados alfabéticamente
  listar() {
    return this.findAll({
      orderBy: {
        nombre: 'asc',
      },
    });
  }

  // busca un curso por su nombre
  buscarPorNombre(nombre) {
    return this.findOne({
      nombre,
    });
  }
}

// instancias que pueden reutilizar los controladores
const solicitudRepository = new SolicitudRepository();
const cursoRepository = new CursoRepository();

// métodos disponibles para trabajar con las solicitudes
export function listarSolicitudesEstudiante(estudianteId) {
  return solicitudRepository.listarDelEstudiante(estudianteId);
}

export function buscarSolicitudEstudiante(codigo, estudianteId) {
  return solicitudRepository.buscarDelEstudiante(
    codigo,
    estudianteId,
  );
}

export function listarCursos() {
  return cursoRepository.listar();
}

export { solicitudRepository, cursoRepository };
