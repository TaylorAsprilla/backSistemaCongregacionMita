/**
 * Preferencias del usuario guardadas en su perfil. Por ahora, solo el idioma
 * (columna `usuario.idioma_preferido`, migración 020).
 *
 * Se usa SQL directo y no el modelo `Usuario`: así, si la migración 020 aún no se aplicó,
 * solo estas funciones degradan y ninguna otra consulta de usuario se rompe.
 */
import { QueryTypes } from "sequelize";
import db from "../database/connection";
import { Idioma, normalizarIdioma } from "../config/idiomas.config";

/** La columna `usuario.idioma_preferido` no existe todavía (migración 020 pendiente). */
export class IdiomaNoDisponibleError extends Error {
  readonly code = "IDIOMA_NO_DISPONIBLE";

  constructor() {
    super("La preferencia de idioma todavía no está disponible.");
    this.name = "IdiomaNoDisponibleError";
  }
}

/** MySQL / MariaDB: "Unknown column" (ER_BAD_FIELD_ERROR, 1054). */
const esColumnaInexistente = (error: unknown): boolean => {
  const e = error as { original?: { code?: string; errno?: number }; parent?: { code?: string; errno?: number } };
  const origen = e?.original ?? e?.parent;
  return origen?.code === "ER_BAD_FIELD_ERROR" || origen?.errno === 1054;
};

let avisoMigracionEmitido = false;

/** La falta de la columna se avisa una sola vez por proceso para no llenar el log en cada login. */
const avisarMigracionPendiente = () => {
  if (avisoMigracionEmitido) return;
  avisoMigracionEmitido = true;
  console.warn("[IDIOMA] La columna usuario.idioma_preferido no existe (migración 020 pendiente).");
};

/**
 * Idioma guardado en el perfil, o null si el usuario no eligió ninguno.
 * Nunca lanza: si la columna no existe o la consulta falla, devuelve null
 * (el frontend usa entonces el idioma del navegador).
 */
export const leerIdiomaPreferido = async (usuarioId: number): Promise<Idioma | null> => {
  try {
    const filas = (await db.query("SELECT idioma_preferido FROM usuario WHERE id = :id", {
      type: QueryTypes.SELECT,
      replacements: { id: usuarioId },
    })) as Array<{ idioma_preferido: string | null }>;
    // Un valor guardado que ya no esté soportado se trata como "sin preferencia".
    return filas.length ? normalizarIdioma(filas[0].idioma_preferido) : null;
  } catch (error) {
    if (esColumnaInexistente(error)) {
      avisarMigracionPendiente();
    } else {
      console.warn("[IDIOMA] No se pudo leer el idioma preferido:", (error as Error)?.message);
    }
    return null;
  }
};

/**
 * Guarda el idioma del perfil; null borra la preferencia.
 * Quien llama debe pasar un idioma ya validado con `normalizarIdioma`.
 * Lanza `IdiomaNoDisponibleError` si la columna no existe; cualquier otro error se propaga.
 */
export const guardarIdiomaPreferido = async (usuarioId: number, idioma: Idioma | null): Promise<void> => {
  try {
    await db.query("UPDATE usuario SET idioma_preferido = :idioma WHERE id = :id", {
      replacements: { id: usuarioId, idioma },
    });
  } catch (error) {
    if (esColumnaInexistente(error)) {
      avisarMigracionPendiente();
      throw new IdiomaNoDisponibleError();
    }
    throw error;
  }
};
