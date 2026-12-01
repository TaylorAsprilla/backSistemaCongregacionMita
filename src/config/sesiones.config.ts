const entero = (valor: string | undefined, porDefecto: number, minimo = 1): number => {
  const n = Number(valor);
  return Number.isInteger(n) && n >= minimo ? n : porDefecto;
};

/**
 * Parámetros de mantenimiento de sesiones (`userSession`) y de desafíos de acceso QR.
 * Todo es configurable por variable de entorno; los valores por defecto son conservadores.
 */
export const SESIONES_CONFIG = {
  /**
   * Minutos mínimos entre dos escrituras de `lastActivityAt` para una misma sesión.
   * La validación de la sesión sigue consultando la base de datos en cada petición;
   * solo se evita la escritura repetida.
   */
  actividadIntervaloMinutos: entero(process.env.SESION_ACTIVIDAD_INTERVALO_MIN, 5),

  /**
   * Días que se conservan las sesiones vencidas o invalidadas antes de borrarlas.
   * Nunca baja de 2 días: el listado de sesiones muestra las inactivas de las últimas 48 horas.
   */
  retencionDias: entero(process.env.SESION_RETENCION_DIAS, 30, 2),

  /** Días que se conservan los desafíos de acceso QR después de su fecha de expiración. */
  desafioQrRetencionDias: entero(process.env.DESAFIO_QR_RETENCION_DIAS, 7),

  /** Filas borradas por lote y tope de lotes por ejecución (lo pendiente se borra en la siguiente). */
  limpiezaLote: entero(process.env.SESION_LIMPIEZA_LOTE, 1000),
  limpiezaMaxLotes: entero(process.env.SESION_LIMPIEZA_MAX_LOTES, 200),
};
