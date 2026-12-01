import cron from "node-cron";
import { Op } from "sequelize";
import DesafioAccesoQr from "../models/desafioAccesoQr.model";
import { SESIONES_CONFIG } from "../config/sesiones.config";
import { cleanExpiredSessions, eliminarPorLotes } from "../helpers/session.service";
import { conBloqueo } from "./bloqueo";
import { depurarMarcasEnvio } from "./marcaEnvio";

/**
 * Depuración diaria de datos temporales vencidos:
 *
 * - `userSession`: sesiones invalidadas o vencidas hace más de SESION_RETENCION_DIAS (30 por defecto).
 * - `desafioAccesoQr`: desafíos vencidos hace más de DESAFIO_QR_RETENCION_DIAS (7 por defecto);
 *   usa el índice `idx_desafio_qr_expiracion` (migración 012).
 * - `cron_envio`: marcas de envío de los crons con más de 400 días (si la tabla existe).
 *
 * NO borra `ubicacionConexion`, `qrAccesos` ni tablas de auditoría: su retención es una
 * decisión del dueño del sistema.
 */

const MS_DIA = 24 * 60 * 60 * 1000;
const BLOQUEO_LIMPIEZA = "cron-clean-expired-sessions-cmar-live";
const ZONA_HORARIA_UTC = "UTC";

/** Borra por lotes los desafíos de acceso QR vencidos hace más de `dias` días. */
export const limpiarDesafiosQrVencidos = async (
  dias: number = SESIONES_CONFIG.desafioQrRetencionDias,
  ahora: Date = new Date(),
): Promise<number> => {
  try {
    const corte = new Date(ahora.getTime() - dias * MS_DIA);
    const eliminados = await eliminarPorLotes(DesafioAccesoQr, {
      fechaExpiracion: { [Op.lt]: corte },
    });
    console.info(`Limpieza de desafíos QR: ${eliminados} desafíos eliminados`);
    return eliminados;
  } catch (error) {
    console.error("Error al limpiar desafíos de acceso QR vencidos:", error);
    return 0;
  }
};

/** Ejecuta todas las limpiezas. Cada una registra sus errores y no impide las demás. */
export const ejecutarLimpieza = async () => {
  const sesiones = await cleanExpiredSessions();
  const desafios = await limpiarDesafiosQrVencidos();
  const marcas = await depurarMarcasEnvio();
  console.info(
    `[LIMPIEZA] sesiones=${sesiones}, desafiosQr=${desafios}, marcasEnvio=${marcas}`,
  );
  return { sesiones, desafios, marcas };
};

/** Ejecuta la limpieza si ninguna otra instancia la está ejecutando. */
export const ejecutarLimpiezaConBloqueo = () => conBloqueo(BLOQUEO_LIMPIEZA, ejecutarLimpieza);

const nodeEnv = process.env.NODE_ENV || "development";

if (nodeEnv === "production") {
  // Diario 06:15 UTC, después del cierre de informes (05:05 UTC) y de las notificaciones (05:30 UTC).
  cron.schedule(
    "15 6 * * *",
    async () => {
      try {
        await ejecutarLimpiezaConBloqueo();
      } catch (error) {
        console.error("Error al ejecutar el cron de limpieza de sesiones:", error);
      }
    },
    { timezone: ZONA_HORARIA_UTC },
  );
  console.info(
    "Cron de limpieza de sesiones configurado para ejecutarse diariamente a las 06:15 UTC.",
  );
} else {
  console.info(`Cron de limpieza de sesiones desactivado en entorno: ${nodeEnv}`);
}
