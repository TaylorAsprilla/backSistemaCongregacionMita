interface UnidadDeAlcance {
  ref: {
    tipo: string;
    id?: number;
    pais_id?: number | null;
    congregacion_id?: number | null;
  };
}

/** Only Congregación Ciudad units are expected to submit quarterly reports. */
export const unidadesInformantes = <T extends UnidadDeAlcance>(unidades: T[]): T[] =>
  unidades.filter((unidad) => unidad.ref.tipo === "CONGREGACION");

/**
 * ¿Cuenta la unidad en las estadísticas de congregaciones?
 * Una Congregación Ciudad o Campo sin obrero a cargo no cuenta en los totales, en la tabla ni
 * en la distribución por variación: no tiene quién la represente. La Congregación País cuenta
 * siempre. Los datos de informes ya entregados no se descartan por esta regla.
 */
export const cuentaEnEstadisticas = (unidad: { ref: { tipo: string }; obreros: unknown[] }): boolean =>
  unidad.ref.tipo === "PAIS" || unidad.obreros.length > 0;

/** Returns the city units represented by a selected organizational unit. */
export const ciudadesDelDetalle = <T extends UnidadDeAlcance>(
  unidades: T[],
  tipo: string,
  id: number,
): T[] => {
  const seleccionada = unidades.find((unidad) => unidad.ref.tipo === tipo && unidad.ref.id === id);
  if (!seleccionada) return [];

  if (tipo === "CONGREGACION") return [seleccionada];
  if (tipo === "PAIS") {
    return unidades.filter(
      (unidad) => unidad.ref.tipo === "CONGREGACION" && unidad.ref.pais_id === id,
    );
  }
  if (tipo === "CAMPO") {
    const congregacionId = seleccionada.ref.congregacion_id;
    return unidades.filter(
      (unidad) =>
        unidad.ref.tipo === "CONGREGACION" &&
        unidad.ref.id === congregacionId,
    );
  }
  return [];
};
