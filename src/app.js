import express from "express";
import cors from "cors";
import { corsOptions } from "./config/cors.js";
import { manejarErrores } from "./lib/errores.js";

// Historias de usuario
import hu1 from "./hu1-cuentas/hu1.routes.js";
import hu2 from "./hu2-inventario/hu2.routes.js";
import hu3 from "./hu3-solicitudes/hu3.routes.js";
import hu4 from "./hu4-prestamos/hu4.routes.js";
import hu5 from "./hu5-devoluciones/hu5.routes.js";

export const app = express();

app.use(cors(corsOptions));
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true }));

// Informacion general de la API REST
app.get("/", (req, res) => {
    res.json({
        message: "API REST - Almacen de Equipos",
        proyecto: "Programacion Web - Grupo 5",
        status: "ok",
        version: "1.0.0",
        health: "/health",
        endpoints: {
            equipos: "/api/equipos",
            categorias: "/api/catalogos/categorias",
            cursos: "/api/catalogos/cursos"
        }
    });
});

// Health Check de Render
app.get("/health", (req, res) => {
    res.json({ status: "ok" });
});

// Rutas de las cinco HU
app.use("/api", hu1);
app.use("/api", hu2);
app.use("/api", hu3);
app.use("/api", hu4);
app.use("/api", hu5);

// Manejo de rutas inexistentes
app.use((req, res) => {
    res.status(404).json({
        error: "Ruta no encontrada."
    });
});

app.use(manejarErrores);