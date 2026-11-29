import "dotenv/config";
import { app } from "./app.js";

if (!process.env.JWT_SECRET) {
  console.error("Falta JWT_SECRET. Copia .env.example como .env");
  process.exit(1);
}

// Render define PORT (por defecto 10000); en local usamos 3000.
const PORT = process.env.PORT || 3000;

// 0.0.0.0 para que Render pueda llegar al servidor
app.listen(PORT, "0.0.0.0", () => console.log(`Servidor funcionando en puerto ${PORT}`));
