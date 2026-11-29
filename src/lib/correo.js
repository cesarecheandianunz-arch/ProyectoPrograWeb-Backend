import nodemailer from "nodemailer";

// Envío de correos (recuperación de contraseña).
// En local llegan a Mailpit (http://localhost:8026), no a buzones reales.
// Si no hay SMTP_HOST (por ejemplo en Render), el contenido se escribe en los logs.
export async function enviarCorreo({ para, asunto, texto }) {
  if (!process.env.SMTP_HOST) {
    console.log(`[correo] SMTP no configurado. Para ${para}:\n${texto}`);
    return;
  }
  try {
    const transporte = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 1025,
      secure: false,
    });
    await transporte.sendMail({ from: process.env.CORREO_REMITENTE, to: para, subject: asunto, text: texto });
  } catch (err) {
    // Si el servidor de correo no responde, el flujo sigue y el contenido queda en los logs.
    console.warn(`[correo] No se pudo enviar a ${para} (${err.code || err.message}). Contenido:\n${texto}`);
  }
}
