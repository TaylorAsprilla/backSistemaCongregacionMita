import fs from "fs";
import path from "path";
import cron from "node-cron";
import { Op } from "sequelize";
import SolicitudMultimedia from "../models/solicitudMultimedia.model";
import Usuario from "../models/usuario.model";
import enviarEmail from "../helpers/email";
import config from "../config/config";
import db from "../database/connection";
import UsuarioPermiso from "../models/usuarioPermiso.model";
import { SOLICITUD_MULTIMEDIA_ENUM } from "../enum/solicitudMultimendia.enum";
import { conBloqueo } from "./bloqueo";
import { liberarEnvio, reservarEnvio } from "./marcaEnvio";

const environment = config[process.env.NODE_ENV || "development"];
const imagenEmail = environment.imagenEmail;

let emailTemplateNotificacion: string;
let emailAccesoCaducado: string;

// Cargar plantillas de correo una vez al inicio
const loadEmailTemplates = () => {
  const templatePathAccesoCaducado = path.join(
    __dirname,
    "../templates/accesoCaducado.html",
  );
  const templatePathNotificacion = path.join(
    __dirname,
    "../templates/notificacionCaducidad.html",
  );

  emailAccesoCaducado = fs.readFileSync(templatePathAccesoCaducado, "utf8");
  emailTemplateNotificacion = fs.readFileSync(templatePathNotificacion, "utf8");
};

const MS_DIA = 1000 * 60 * 60 * 24;
const DIAS_AVISO = [15, 8, 5, 2, 1];
const TAREA_AVISO_CADUCIDAD = "caducidad-aviso";
// Mismo nombre que usaba la versión anterior: durante un despliegue gradual, las instancias
// con el código anterior y con el nuevo se siguen excluyendo entre sí.
const BLOQUEO_CADUCIDAD = "cron-notify-expiration-cmar-live";
const ZONA_HORARIA_UTC = "UTC";

// Solo lo necesario para el correo: nunca password ni resetToken.
const ATRIBUTOS_USUARIO = [
  "id",
  "primerNombre",
  "segundoNombre",
  "primerApellido",
  "segundoApellido",
  "email",
];
const ATRIBUTOS_SOLICITUD = ["id", "tiempoAprobacion"];

const nombreCompleto = (usuario: any): string =>
  [
    usuario.primerNombre,
    usuario.segundoNombre,
    usuario.primerApellido,
    usuario.segundoApellido,
  ]
    .filter(Boolean)
    .join(" ");

/**
 * Avisos previos a la caducidad (15, 8, 5, 2 y 1 días).
 * Cada aviso se reserva en `cron_envio` (solicitud + umbral + fecha de caducidad) antes de
 * enviarse, así que un reinicio u otra instancia no lo repiten. No hay transacción abierta.
 */
const verificarFechasYEnviarCorreos = async (hoy: Date = new Date()) => {
  console.log("Verificando fechas y enviando correos...");

  const solicitudes = await SolicitudMultimedia.findAll({
    where: {
      estado: SOLICITUD_MULTIMEDIA_ENUM.APROBADA,
      emailVerificado: true,
      // Solo las que caducan dentro del mayor umbral de aviso.
      tiempoAprobacion: {
        [Op.gt]: hoy,
        [Op.lte]: new Date(hoy.getTime() + Math.max(...DIAS_AVISO) * MS_DIA),
      },
    },
    attributes: ATRIBUTOS_SOLICITUD,
    include: [{ model: Usuario, as: "usuario", attributes: ATRIBUTOS_USUARIO }],
  });

  for (const solicitud of solicitudes) {
    const tiempoAprobacion = solicitud.getDataValue("tiempoAprobacion");
    const fechaCaducidad = new Date(tiempoAprobacion);
    const diferenciaDias = Math.ceil(
      (fechaCaducidad.getTime() - hoy.getTime()) / MS_DIA,
    );
    const usuario = solicitud.getDataValue("usuario");

    if (!DIAS_AVISO.includes(diferenciaDias) || !usuario) continue;

    if (!usuario.email) {
      console.log(
        `Usuario ${usuario.id} sin correo: no se envía el aviso de caducidad.`,
      );
      continue;
    }

    const referencia = `solicitud:${solicitud.getDataValue("id")}`;
    // La fecha de caducidad forma parte de la marca: si el acceso se renueva,
    // los avisos del nuevo periodo se envían de nuevo.
    const marca = `dias:${diferenciaDias}:${fechaCaducidad.toISOString().slice(0, 10)}`;

    if (!(await reservarEnvio(TAREA_AVISO_CADUCIDAD, referencia, marca))) {
      console.log(
        `Aviso de caducidad ya enviado (${referencia}, ${marca}); se omite.`,
      );
      continue;
    }

    const personalizarEmail = emailTemplateNotificacion
      .replace("{{imagenEmail}}", imagenEmail)
      .replace("{{nombre}}", nombreCompleto(usuario))
      .replace("{{dias}}", diferenciaDias.toString())
      .replace("{{fechaCaducidad}}", tiempoAprobacion);

    console.log(
      `Enviando correo a: ${usuario.email} por caducidad en ${diferenciaDias} día(s)`,
    );

    try {
      await enviarEmail(
        usuario.email,
        "Aviso de caducidad de Acceso a CMAR LIVE",
        personalizarEmail,
        undefined,
        true,
      );

      console.log(
        `Correo enviado a ${
          usuario.email
        } el ${hoy.toISOString()} para informar de la caducidad en ${diferenciaDias} día(s).`,
      );
    } catch (error) {
      // El envío falló: se retira la marca para que otra ejecución pueda reintentarlo.
      await liberarEnvio(TAREA_AVISO_CADUCIDAD, referencia, marca);
      console.error(
        `Error al enviar el aviso de caducidad (${referencia}, ${marca}):`,
        error,
      );
    }
  }
};

/**
 * Retira el acceso de las solicitudes caducadas.
 * Primero confirma los cambios en la base de datos (transacción corta) y después envía los
 * correos: un fallo de correo no revierte ni repite el cambio de estado.
 */
const eliminarCredenciales = async (hoy: Date = new Date()) => {
  console.log("Eliminando credenciales...");

  let caducadas: any[] = [];

  try {
    const solicitudes = await SolicitudMultimedia.findAll({
      where: {
        tiempoAprobacion: {
          [Op.lte]: hoy,
        },
        estado: SOLICITUD_MULTIMEDIA_ENUM.APROBADA,
      },
      attributes: ATRIBUTOS_SOLICITUD,
      include: [{ model: Usuario, as: "usuario", attributes: ATRIBUTOS_USUARIO }],
    });

    caducadas = solicitudes.filter((solicitud) =>
      Boolean(solicitud.getDataValue("usuario")),
    );

    if (!caducadas.length) {
      console.log("No hay accesos caducados.");
      return;
    }

    const usuarioIds = [
      ...new Set(
        caducadas.map((solicitud) => solicitud.getDataValue("usuario").id),
      ),
    ];
    const solicitudIds = caducadas.map((solicitud) =>
      solicitud.getDataValue("id"),
    );

    await db.transaction(async (transaction) => {
      await Usuario.update(
        { login: "" },
        {
          where: {
            id: {
              [Op.in]: usuarioIds,
            },
          },
          transaction,
        },
      );

      await UsuarioPermiso.destroy({
        where: {
          usuario_id: {
            [Op.in]: usuarioIds,
          },
        },
        transaction,
      });

      await SolicitudMultimedia.update(
        { estado: SOLICITUD_MULTIMEDIA_ENUM.CADUCADA },
        {
          where: {
            id: {
              [Op.in]: solicitudIds,
            },
          },
          transaction,
        },
      );
    });

    console.log("Transacción completada exitosamente.");
  } catch (error) {
    console.error("Error al eliminar credenciales:", error);
    return;
  }

  // Cambios ya confirmados: ahora se notifica, fuera de cualquier transacción.
  for (const solicitud of caducadas) {
    const usuario = solicitud.getDataValue("usuario");
    const nombre = nombreCompleto(usuario);

    console.info(
      `Credenciales eliminadas a, ${usuario.id}, ${nombre}, ${usuario.email}`,
    );

    if (!usuario.email) continue;

    const fechaCaducidad = new Date(
      solicitud.getDataValue("tiempoAprobacion"),
    ).toLocaleDateString();

    const personalizarEmail = emailAccesoCaducado
      .replace("{{imagenEmail}}", imagenEmail)
      .replace("{{nombre}}", nombre)
      .replace("{{fechaCaducidad}}", fechaCaducidad);

    console.log(`Enviando notificación a: ${usuario.email}`);

    try {
      await enviarEmail(
        usuario.email,
        "Notificación de Caducidad de Acceso a CMAR LIVE",
        personalizarEmail,
        undefined,
        true,
      );
    } catch (error) {
      console.error(
        `Error al enviar la notificación de acceso caducado al usuario ${usuario.id}:`,
        error,
      );
    }
  }
};

/** Ejecuta la tarea completa si ninguna otra instancia la está ejecutando. */
const ejecutarTareaCaducidad = () =>
  conBloqueo(BLOQUEO_CADUCIDAD, async () => {
    console.log("Ejecutando tarea cron...");
    await verificarFechasYEnviarCorreos();
    await eliminarCredenciales();
  });

loadEmailTemplates();

// Desglose de la expresión cron:
// 0: El primer campo indica el minuto (minuto 0).
// 15: El segundo campo indica la hora (15:00 horas, que es 3:00 PM) en UTC.
// *: El tercer campo indica el día del mes (todos los días).
// *: El cuarto campo indica el mes (todos los meses).
// *: El quinto campo indica el día de la semana (todos los días de la semana).

const nodeEnv = process.env.NODE_ENV || "development";

if (nodeEnv === "production") {
  // Zona horaria explícita. Antes no se indicaba y se usaba la del servidor; se fija UTC
  // (la de los demás crons y la habitual en Elastic Beanstalk) para no mover la hora efectiva.
  cron.schedule(
    "0 15 * * *",
    async () => {
      try {
        await ejecutarTareaCaducidad();
      } catch (error) {
        console.error("Error al ejecutar el cron de caducidad:", error);
      }
    },
    { timezone: ZONA_HORARIA_UTC },
  );

  // cron.schedule("* * * * *", async () => {
  //   console.log("Ejecutando tarea cron...");
  //   await verificarFechasYEnviarCorreos();
  //   await eliminarCredenciales();
  // });

  console.info("Cron job configurado para ejecutarse.");
} else {
  console.info(
    `Cron job de notificación de expiración desactivado en entorno: ${nodeEnv}`,
  );
}

export {
  verificarFechasYEnviarCorreos,
  eliminarCredenciales,
  ejecutarTareaCaducidad,
};
