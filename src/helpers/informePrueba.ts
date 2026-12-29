/**
 * Informes de práctica (capacitación de obreros). Ver docs/INFORMES-PRUEBA.md.
 *
 * Un informe de práctica es una fila de `informe` con `es_prueba = 1` y `clave_prueba = id del obrero`.
 * Nunca es un dato real: toda consulta de datos reales debe excluirlo (`es_prueba = 0`).
 * Solo el dashboard de supervisión puede incluirlos, y únicamente por decisión explícita
 * (`incluirPruebasEnDashboard`).
 */
import { Model } from "sequelize";

/** Fragmento SQL para consultas sobre `informe` con alias `i`: solo informes reales. */
export const SQL_SOLO_INFORMES_REALES = "i.es_prueba = 0";

export const esInformeDePrueba = (informe: Model | null | undefined): boolean =>
  Boolean(informe) && Boolean(informe!.getDataValue("es_prueba"));

/**
 * Interruptor global: con `INFORMES_PRUEBA_EN_ESTADISTICAS=true` el dashboard de supervisión incluye
 * los informes de práctica para todos sus usuarios. Por defecto está apagado.
 * Se lee en cada llamada para poder cambiarlo con un reinicio sin tocar código.
 */
export const interruptorPruebasEnDashboard = (): boolean =>
  String(process.env.INFORMES_PRUEBA_EN_ESTADISTICAS ?? "").trim().toLowerCase() === "true";

/**
 * Decide si una consulta del dashboard incluye informes de práctica:
 * el interruptor global, o bien el ADMINISTRADOR que lo pide con `incluir_pruebas=true`.
 */
export const incluirPruebasEnDashboard = (
  pidioIncluir: unknown,
  esAdministrador: boolean,
): boolean =>
  interruptorPruebasEnDashboard() ||
  (esAdministrador && String(pidioIncluir ?? "").trim().toLowerCase() === "true");
