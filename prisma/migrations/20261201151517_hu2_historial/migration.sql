-- CreateTable
CREATE TABLE "CambioEstadoUnidad" (
    "id" SERIAL NOT NULL,
    "unidadCodigo" TEXT NOT NULL,
    "anterior" "EstadoUnidad" NOT NULL,
    "nuevo" "EstadoUnidad" NOT NULL,
    "motivo" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CambioEstadoUnidad_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "CambioEstadoUnidad" ADD CONSTRAINT "CambioEstadoUnidad_unidadCodigo_fkey" FOREIGN KEY ("unidadCodigo") REFERENCES "Unidad"("codigo") ON DELETE CASCADE ON UPDATE CASCADE;
