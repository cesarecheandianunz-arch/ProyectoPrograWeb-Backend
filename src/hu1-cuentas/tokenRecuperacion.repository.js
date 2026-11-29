// Repositorio de TokenRecuperacion (enlaces para crear una contraseña nueva).
import { prisma } from "../config/database.js";
import { RepositoryBase } from "../repositories/RepositoryBase.js";

class TokenRecuperacionRepository extends RepositoryBase {
  constructor() {
    super(prisma.tokenRecuperacion);
  }

  findByHash(tokenHash) {
    return this.modelo.findUnique({ where: { tokenHash } });
  }

  // Transacción: invalida los enlaces anteriores del usuario y crea uno nuevo.
  reemplazar(usuarioId, tokenHash, expiraEn) {
    return prisma.$transaction([
      prisma.tokenRecuperacion.updateMany({
        where: { usuarioId, usadoEn: null },
        data: { usadoEn: new Date() },
      }),
      prisma.tokenRecuperacion.create({ data: { usuarioId, tokenHash, expiraEn } }),
    ]);
  }

  // Transacción: cambia la contraseña y marca el enlace como usado. O se hacen las dos, o ninguna.
  usar(token, passwordHash) {
    return prisma.$transaction([
      prisma.usuario.update({ where: { id: token.usuarioId }, data: { passwordHash } }),
      prisma.tokenRecuperacion.update({ where: { id: token.id }, data: { usadoEn: new Date() } }),
    ]);
  }
}

export const tokenRecuperacionRepository = new TokenRecuperacionRepository();
