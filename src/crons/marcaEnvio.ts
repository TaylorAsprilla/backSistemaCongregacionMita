import db from "../database/connection";

/**
 * Marca idempotente de envíos de tareas programadas (tabla `cron_envio`, migración 019).
 *
 * Antes de enviar un aviso se inserta su marca con INSERT IGNORE; la clave única
 * `tarea + referencia + marca` hace que solo el primer intento la inserte. Así un reinicio,
 * una segunda instancia o un reloj desfasado no repiten el mismo aviso.
 *
 * Se usa SQL directo y no un modelo: si la migración 019 aún no se aplicó, solo estas
 * funciones degradan (se registra el aviso y se envía como antes, sin deduplicar).
 */

const MS_DIA = 24 * 60 * 60 * 1000;

let avisoTablaAusente = false;

const esTablaAusente = (error: any): boolean =>
  error?.original?.code === "ER_NO_SUCH_TABLE" ||
  error?.parent?.code === "ER_NO_SUCH_TABLE" ||
  Number(error?.original?.errno) === 1146;

/**
 * Filas afectadas de una consulta directa. Con `INSERT IGNORE` y `DELETE` Sequelize devuelve
 * la cabecera de mysql2 (`{ affectedRows }`) y no un número, así que se aceptan ambas formas.
 */
const filasAfectadas = (metadatos: any): number =>
  Number(metadatos?.affectedRows ?? metadatos) || 0;

/**
 * Reserva el envío de un aviso concreto.
 *
 * @param tarea - Tarea programada (p. ej. "caducidad-aviso")
 * @param referencia - Entidad a la que se refiere (p. ej. "solicitud:15")
 * @param marca - Aviso concreto (p. ej. "dias:8:2026-12-08" o "2026-W49")
 * @returns true si hay que enviar (marca recién insertada, o no se pudo comprobar);
 *          false si el aviso ya se había reservado antes.
 */
export const reservarEnvio = async (
  tarea: string,
  referencia: string,
  marca: string,
): Promise<boolean> => {
  try {
    const [, afectadas] = (await db.query(
      "INSERT IGNORE INTO cron_envio (tarea, referencia, marca) VALUES (?, ?, ?)",
      { replacements: [tarea, referencia, marca] },
    )) as unknown as [unknown, unknown];
    return filasAfectadas(afectadas) > 0;
  } catch (error) {
    if (esTablaAusente(error)) {
      if (!avisoTablaAusente) {
        avisoTablaAusente = true;
        console.warn(
          "[CRON] La tabla cron_envio no existe (¿migración 019 pendiente?): los avisos se envían sin control de duplicados.",
        );
      }
    } else {
      console.warn(
        `[CRON] No se pudo registrar la marca de envío (${tarea}, ${referencia}, ${marca}); se envía sin control de duplicados:`,
        error,
      );
    }
    return true;
  }
};

/**
 * Retira la marca de un aviso cuyo envío falló, para que una ejecución posterior pueda
 * reintentarlo. Nunca lanza.
 */
export const liberarEnvio = async (
  tarea: string,
  referencia: string,
  marca: string,
): Promise<void> => {
  try {
    await db.query("DELETE FROM cron_envio WHERE tarea = ? AND referencia = ? AND marca = ?", {
      replacements: [tarea, referencia, marca],
    });
  } catch (error) {
    if (!esTablaAusente(error)) {
      console.warn(
        `[CRON] No se pudo retirar la marca de envío (${tarea}, ${referencia}, ${marca}):`,
        error,
      );
    }
  }
};

/**
 * Borra las marcas con más de `dias` de antigüedad. Nunca lanza.
 * @returns Número de marcas eliminadas
 */
export const depurarMarcasEnvio = async (dias: number = 400, lote: number = 5000): Promise<number> => {
  try {
    const corte = new Date(Date.now() - dias * MS_DIA);
    const [, afectadas] = (await db.query(
      "DELETE FROM cron_envio WHERE fecha_creacion < ? LIMIT ?",
      { replacements: [corte, lote] },
    )) as unknown as [unknown, unknown];
    return filasAfectadas(afectadas);
  } catch (error) {
    if (!esTablaAusente(error)) {
      console.warn("[CRON] No se pudieron depurar las marcas de envío:", error);
    }
    return 0;
  }
};

/** Semana ISO 8601 en UTC, p. ej. "2026-W49". */
export const semanaIso = (fecha: Date): string => {
  const d = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
  const dia = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dia);
  const inicioAnio = Date.UTC(d.getUTCFullYear(), 0, 1);
  const semana = Math.ceil(((d.getTime() - inicioAnio) / MS_DIA + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(semana).padStart(2, "0")}`;
};
