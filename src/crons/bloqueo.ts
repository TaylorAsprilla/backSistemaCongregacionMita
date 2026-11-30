import db from "../database/connection";

/**
 * Bloqueo entre instancias para tareas programadas, basado en GET_LOCK / RELEASE_LOCK de MySQL.
 *
 * GET_LOCK pertenece a la conexión que lo adquiere. Por eso se toma UNA conexión del pool,
 * se usa solo para adquirir y liberar el bloqueo y se devuelve al pool al terminar. No se abre
 * ninguna transacción: la tarea usa sus propias conexiones y transacciones cortas.
 *
 * Si la conexión se pierde, MySQL libera el bloqueo solo. Si no se puede confirmar la
 * liberación, la conexión se destruye en lugar de volver al pool con el bloqueo tomado.
 */

export interface ConexionBloqueo {
  consultar(sql: string, valores: unknown[]): Promise<Array<Record<string, unknown>>>;
}

export interface ProveedorConexionBloqueo {
  obtener(): Promise<ConexionBloqueo>;
  /** Devuelve la conexión al pool. */
  liberar(conexion: ConexionBloqueo): Promise<void>;
  /** Cierra la conexión (MySQL libera sus bloqueos) y la retira del pool. */
  destruir(conexion: ConexionBloqueo): Promise<void>;
}

export type ResultadoBloqueo<T> = { adquirido: true; resultado: T } | { adquirido: false };

/** Conexión dedicada del pool de Sequelize (mysql2), sin transacción. */
const proveedorSequelize: ProveedorConexionBloqueo = {
  async obtener() {
    const cruda: any = await db.connectionManager.getConnection({ type: "write" });
    return {
      cruda,
      consultar: (sql: string, valores: unknown[]) =>
        new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          cruda.query(sql, valores, (error: unknown, filas: Array<Record<string, unknown>>) =>
            error ? reject(error) : resolve(filas),
          );
        }),
    } as ConexionBloqueo;
  },
  async liberar(conexion) {
    await db.connectionManager.releaseConnection((conexion as any).cruda);
  },
  async destruir(conexion) {
    await (db.connectionManager as any).destroyConnection((conexion as any).cruda);
  },
};

/**
 * Ejecuta `fn` solo si esta instancia obtiene el bloqueo `nombre` (sin esperar).
 *
 * - Si otra instancia lo tiene, no ejecuta `fn` y devuelve `{ adquirido: false }`.
 * - El bloqueo se libera siempre en `finally`, también si `fn` lanza un error (que se propaga).
 *
 * @param nombre - Nombre del bloqueo (máximo 64 caracteres en MySQL)
 */
export const conBloqueo = async <T>(
  nombre: string,
  fn: () => Promise<T>,
  proveedor: ProveedorConexionBloqueo = proveedorSequelize,
): Promise<ResultadoBloqueo<T>> => {
  const conexion = await proveedor.obtener();
  let adquirido = false;
  let conexionSana = true;

  try {
    const [fila] = await conexion.consultar("SELECT GET_LOCK(?, 0) AS adquirido", [nombre]);
    adquirido = Number(fila?.adquirido) === 1;

    if (!adquirido) {
      console.info(`[CRON] "${nombre}" omitido: otra instancia ya está ejecutando la tarea.`);
      return { adquirido: false };
    }

    return { adquirido: true, resultado: await fn() };
  } catch (error) {
    // Si falló la propia consulta del bloqueo, no se sabe en qué estado quedó la conexión.
    if (!adquirido) conexionSana = false;
    throw error;
  } finally {
    if (adquirido) {
      try {
        const [fila] = await conexion.consultar("SELECT RELEASE_LOCK(?) AS liberado", [nombre]);
        conexionSana = Number(fila?.liberado) === 1;
      } catch (error) {
        conexionSana = false;
        console.error(`[CRON] Error al liberar el bloqueo "${nombre}":`, error);
      }
    }

    try {
      if (conexionSana) {
        await proveedor.liberar(conexion);
      } else {
        console.warn(`[CRON] Se descarta la conexión del bloqueo "${nombre}" para garantizar su liberación.`);
        await proveedor.destruir(conexion);
      }
    } catch (error) {
      console.error(`[CRON] Error al devolver la conexión del bloqueo "${nombre}":`, error);
    }
  }
};
