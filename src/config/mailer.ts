import config from "./config";
import nodemailer from "nodemailer";

const environment = config[process.env.NODE_ENV || "development"];
const { service, host, port, email, password } = environment.email;

export const transporter = nodemailer.createTransport({
  service,
  host,
  port,
  pool: true,
  maxConnections: 3,
  maxMessages: 30,
  // 465 usa TLS desde el inicio; el resto de puertos (587) sube a TLS con STARTTLS.
  secure: Number(port) === 465,
  requireTLS: Number(port) !== 465,
  auth: {
    user: email,
    pass: password,
  },
  // Se valida el certificado del servidor de correo. EMAIL_TLS_INSEGURO=true restaura el
  // comportamiento anterior (sin validar) solo como salida de emergencia.
  tls: {
    rejectUnauthorized: process.env.EMAIL_TLS_INSEGURO !== "true",
    minVersion: "TLSv1.2",
  },
});

transporter.verify().then(() => {
  console.info("Ready for send emails");
});
