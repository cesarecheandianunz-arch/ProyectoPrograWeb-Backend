// CORS: qué páginas (orígenes) pueden llamar a esta API desde el navegador.
// Se configura con la variable CORS_ORIGINS, separada por comas, sin barra final.
//   Local:  http://localhost:5173
//   Render: https://usuario.github.io
const origenes = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origen) => origen.trim())
  .filter(Boolean);

export const corsOptions = {
  origin: origenes, // solo estos clientes
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
};
