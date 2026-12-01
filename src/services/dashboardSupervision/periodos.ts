export interface Periodo {
  anio: number;
  trimestre: number;
}

/**
 * Modos de comparación. Los dos primeros son los trimestrales de siempre; los genéricos
 * (`PERIODO_ANTERIOR`, `MISMO_PERIODO_ANIO_ANTERIOR`) valen para cualquier agrupación
 * (en TRIMESTRE equivalen a los trimestrales; en ANIO solo existe `PERIODO_ANTERIOR`).
 */
export type ModoComparacion =
  | "TRIMESTRE_ANTERIOR"
  | "MISMO_TRIMESTRE_ANIO_ANTERIOR"
  | "PERIODO_ANTERIOR"
  | "MISMO_PERIODO_ANIO_ANTERIOR";

/** Unidad de tiempo del periodo analizado. */
export type Agrupacion = "TRIMESTRE" | "SEMESTRE" | "ANIO";

/** Modos trimestrales (los que devuelve `/filtros` en `comparaciones`, sin cambios). */
export const MODOS_COMPARACION: { valor: ModoComparacion; etiqueta: string }[] = [
  { valor: "TRIMESTRE_ANTERIOR", etiqueta: "Trimestre anterior" },
  {
    valor: "MISMO_TRIMESTRE_ANIO_ANTERIOR",
    etiqueta: "Mismo trimestre del año anterior",
  },
];

const MODOS_GENERICOS: ModoComparacion[] = ["PERIODO_ANTERIOR", "MISMO_PERIODO_ANIO_ANTERIOR"];

const ORDINALES_TRIMESTRE = ["primer", "segundo", "tercer", "cuarto"];
const ORDINALES_SEMESTRE = ["primer", "segundo"];

export const esModoComparacion = (valor: unknown): valor is ModoComparacion =>
  MODOS_COMPARACION.some((modo) => modo.valor === valor) ||
  MODOS_GENERICOS.includes(valor as ModoComparacion);

/** ¿El modo compara con el periodo equivalente del año anterior? */
const esMismoPeriodoAnioAnterior = (modo: ModoComparacion) =>
  modo === "MISMO_TRIMESTRE_ANIO_ANTERIOR" || modo === "MISMO_PERIODO_ANIO_ANTERIOR";

export const esPeriodoValido = (anio: number, trimestre: number): boolean =>
  Number.isInteger(anio) &&
  anio >= 2000 &&
  anio <= 2100 &&
  Number.isInteger(trimestre) &&
  trimestre >= 1 &&
  trimestre <= 4;

const indicePeriodo = (periodo: Periodo): number =>
  periodo.anio * 4 + (periodo.trimestre - 1);

const periodoDesdeIndice = (indice: number): Periodo => ({
  anio: Math.floor(indice / 4),
  trimestre: (indice % 4) + 1,
});

export const desplazarPeriodo = (periodo: Periodo, trimestres: number): Periodo =>
  periodoDesdeIndice(indicePeriodo(periodo) + trimestres);

export const periodoAnterior = (periodo: Periodo): Periodo =>
  desplazarPeriodo(periodo, -1);

export const mismoTrimestreAnioAnterior = (periodo: Periodo): Periodo => ({
  anio: periodo.anio - 1,
  trimestre: periodo.trimestre,
});

export const periodoComparacion = (
  periodo: Periodo,
  modo: ModoComparacion,
): Periodo =>
  esMismoPeriodoAnioAnterior(modo)
    ? mismoTrimestreAnioAnterior(periodo)
    : periodoAnterior(periodo);

/** Devuelve `cantidad` periodos consecutivos terminando en `periodo` (del más antiguo al más reciente). */
export const periodosHistorico = (periodo: Periodo, cantidad: number): Periodo[] =>
  Array.from({ length: cantidad }, (_, i) =>
    desplazarPeriodo(periodo, i - (cantidad - 1)),
  );

export const compararPeriodos = (a: Periodo, b: Periodo): number =>
  indicePeriodo(a) - indicePeriodo(b);

export const clavePeriodo = (periodo: Periodo): string =>
  `${periodo.anio}-Q${periodo.trimestre}`;

export const etiquetaPeriodo = (periodo: Periodo): string =>
  `Q${periodo.trimestre} ${periodo.anio}`;

export const nombrePeriodo = (periodo: Periodo): string =>
  `${ORDINALES_TRIMESTRE[periodo.trimestre - 1]} trimestre de ${periodo.anio}`;

/** Primer día del trimestre en formato `YYYY-MM-DD` (mismo formato que `informe.periodo`). */
export const fechaInicioPeriodo = (periodo: Periodo): string =>
  `${periodo.anio}-${String((periodo.trimestre - 1) * 3 + 1).padStart(2, "0")}-01`;

/** Primer día del trimestre siguiente, útil como límite exclusivo. */
export const fechaFinExclusivaPeriodo = (periodo: Periodo): string =>
  fechaInicioPeriodo(desplazarPeriodo(periodo, 1));

/** Convierte `YYYY-MM-DD` al trimestre calendario que lo contiene. */
export const periodoDesdeFecha = (fecha: string): Periodo | null => {
  const coincidencia = /^(\d{4})-(\d{2})-/.exec(fecha);
  if (!coincidencia) {
    return null;
  }

  const anio = Number(coincidencia[1]);
  const mes = Number(coincidencia[2]);
  if (mes < 1 || mes > 12) {
    return null;
  }

  return { anio, trimestre: Math.floor((mes - 1) / 3) + 1 };
};

export const descripcionComparacion = (
  modo: ModoComparacion,
  comparacion: Periodo,
): string =>
  esMismoPeriodoAnioAnterior(modo)
    ? `mismo trimestre del año anterior (${etiquetaPeriodo(comparacion)})`
    : `trimestre anterior (${etiquetaPeriodo(comparacion)})`;

/* ------------------------------------------------------------------ */
/* Periodos agrupados: trimestre, semestre y año                       */
/* ------------------------------------------------------------------ */

export const AGRUPACIONES: { valor: Agrupacion; etiqueta: string }[] = [
  { valor: "TRIMESTRE", etiqueta: "Trimestre" },
  { valor: "SEMESTRE", etiqueta: "Semestre" },
  { valor: "ANIO", etiqueta: "Año" },
];

export const esAgrupacion = (valor: unknown): valor is Agrupacion =>
  AGRUPACIONES.some((a) => a.valor === valor);

/** Comparaciones admitidas por cada agrupación (la primera es la de defecto). */
export const COMPARACIONES_POR_AGRUPACION: Record<Agrupacion, { valor: ModoComparacion; etiqueta: string }[]> = {
  TRIMESTRE: [
    ...MODOS_COMPARACION,
    { valor: "PERIODO_ANTERIOR", etiqueta: "Trimestre anterior" },
    { valor: "MISMO_PERIODO_ANIO_ANTERIOR", etiqueta: "Mismo trimestre del año anterior" },
  ],
  SEMESTRE: [
    { valor: "PERIODO_ANTERIOR", etiqueta: "Semestre anterior" },
    { valor: "MISMO_PERIODO_ANIO_ANTERIOR", etiqueta: "Mismo semestre del año anterior" },
  ],
  ANIO: [{ valor: "PERIODO_ANTERIOR", etiqueta: "Año anterior" }],
};

export const comparacionPorDefecto = (agrupacion: Agrupacion): ModoComparacion =>
  COMPARACIONES_POR_AGRUPACION[agrupacion][0].valor;

export const esComparacionValida = (agrupacion: Agrupacion, modo: ModoComparacion): boolean =>
  COMPARACIONES_POR_AGRUPACION[agrupacion].some((m) => m.valor === modo);

/**
 * Periodo de análisis: uno o varios trimestres consecutivos del mismo año.
 * `numero` es el trimestre (1-4), el semestre (1-2) o 1 para el año.
 */
export interface PeriodoAgrupado {
  agrupacion: Agrupacion;
  anio: number;
  numero: number;
  /** Trimestres del periodo, del más antiguo al más reciente. */
  trimestres: Periodo[];
}

const trimestresDe = (anio: number, desde: number, hasta: number): Periodo[] =>
  Array.from({ length: hasta - desde + 1 }, (_, i) => ({ anio, trimestre: desde + i }));

const construirAgrupado = (agrupacion: Agrupacion, anio: number, numero: number): PeriodoAgrupado => {
  if (agrupacion === "ANIO") return { agrupacion, anio, numero: 1, trimestres: trimestresDe(anio, 1, 4) };
  if (agrupacion === "SEMESTRE") {
    return { agrupacion, anio, numero, trimestres: trimestresDe(anio, numero * 2 - 1, numero * 2) };
  }
  return { agrupacion, anio, numero, trimestres: [{ anio, trimestre: numero }] };
};

/** Periodo de la agrupación que contiene el trimestre (S1 = T1+T2, S2 = T3+T4; ANIO = T1..T4). */
export const periodoAgrupado = (trimestre: Periodo, agrupacion: Agrupacion): PeriodoAgrupado =>
  construirAgrupado(
    agrupacion,
    trimestre.anio,
    agrupacion === "SEMESTRE" ? (trimestre.trimestre <= 2 ? 1 : 2) : trimestre.trimestre,
  );

/**
 * Periodo de comparación de un periodo agrupado. Devuelve `null` si el modo no es válido para la
 * agrupación (por ejemplo, `MISMO_PERIODO_ANIO_ANTERIOR` con ANIO).
 */
export const comparacionAgrupada = (periodo: PeriodoAgrupado, modo: ModoComparacion): PeriodoAgrupado | null => {
  if (!esComparacionValida(periodo.agrupacion, modo)) return null;
  if (periodo.agrupacion === "TRIMESTRE") {
    const anterior = periodoComparacion(periodo.trimestres[0], modo);
    return construirAgrupado("TRIMESTRE", anterior.anio, anterior.trimestre);
  }
  if (periodo.agrupacion === "ANIO") return construirAgrupado("ANIO", periodo.anio - 1, 1);
  if (esMismoPeriodoAnioAnterior(modo)) return construirAgrupado("SEMESTRE", periodo.anio - 1, periodo.numero);
  return periodo.numero === 1
    ? construirAgrupado("SEMESTRE", periodo.anio - 1, 2)
    : construirAgrupado("SEMESTRE", periodo.anio, 1);
};

/** "Q3 2026", "S2 2026" o "2026". */
export const etiquetaAgrupado = (periodo: PeriodoAgrupado): string =>
  periodo.agrupacion === "TRIMESTRE"
    ? etiquetaPeriodo(periodo.trimestres[0])
    : periodo.agrupacion === "SEMESTRE"
      ? `S${periodo.numero} ${periodo.anio}`
      : `${periodo.anio}`;

/** "tercer trimestre de 2026", "segundo semestre de 2026" o "año 2026". */
export const nombreAgrupado = (periodo: PeriodoAgrupado): string =>
  periodo.agrupacion === "TRIMESTRE"
    ? nombrePeriodo(periodo.trimestres[0])
    : periodo.agrupacion === "SEMESTRE"
      ? `${ORDINALES_SEMESTRE[periodo.numero - 1]} semestre de ${periodo.anio}`
      : `año ${periodo.anio}`;

export const fechaInicioAgrupado = (periodo: PeriodoAgrupado): string =>
  fechaInicioPeriodo(periodo.trimestres[0]);

export const fechaFinExclusivaAgrupado = (periodo: PeriodoAgrupado): string =>
  fechaFinExclusivaPeriodo(periodo.trimestres[periodo.trimestres.length - 1]);

/** Último día del periodo (inclusive), `YYYY-MM-DD`. */
export const fechaFinAgrupado = (periodo: PeriodoAgrupado): string => {
  const fin = new Date(`${fechaFinExclusivaAgrupado(periodo)}T12:00:00Z`);
  fin.setUTCDate(fin.getUTCDate() - 1);
  return fin.toISOString().slice(0, 10);
};

export const descripcionComparacionAgrupada = (
  modo: ModoComparacion,
  comparacion: PeriodoAgrupado,
): string => {
  if (comparacion.agrupacion === "TRIMESTRE") return descripcionComparacion(modo, comparacion.trimestres[0]);
  const etiqueta = etiquetaAgrupado(comparacion);
  if (comparacion.agrupacion === "ANIO") return `año anterior (${etiqueta})`;
  return esMismoPeriodoAnioAnterior(modo)
    ? `mismo semestre del año anterior (${etiqueta})`
    : `semestre anterior (${etiqueta})`;
};

/* ------------------------------------------------------------------ */
/* Cobertura temporal                                                  */
/* ------------------------------------------------------------------ */

/** Trimestre o periodo agrupado: lo que necesita `coberturaTemporal` para conocer sus fechas. */
export type RangoPeriodo = Periodo | PeriodoAgrupado;

const esAgrupado = (rango: RangoPeriodo): rango is PeriodoAgrupado =>
  Array.isArray((rango as PeriodoAgrupado).trimestres);

const inicioRango = (rango: RangoPeriodo) =>
  esAgrupado(rango) ? fechaInicioAgrupado(rango) : fechaInicioPeriodo(rango);

const finExclusivoRango = (rango: RangoPeriodo) =>
  esAgrupado(rango) ? fechaFinExclusivaAgrupado(rango) : fechaFinExclusivaPeriodo(rango);

/** Fecha (`YYYY-MM-DD`) en Bogotá. */
export const fechaBogota = (fecha: Date): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(fecha);

/**
 * Cobertura temporal de un periodo (trimestre o agrupado) y de su comparación. Un periodo agrupado
 * que empieza antes del inicio de cobertura tiene cobertura parcial y no es comparable.
 */
export const coberturaTemporal = (
  periodo: RangoPeriodo,
  comparacion: RangoPeriodo,
  inicioCobertura: string,
  fecha = new Date(),
) => {
  const hoy = fechaBogota(fecha);
  const sinCobertura = finExclusivoRango(periodo) <= inicioCobertura;
  const enCurso = finExclusivoRango(periodo) > hoy;
  const coberturaParcial = !sinCobertura && inicioRango(periodo) < inicioCobertura;
  const comparable = !sinCobertura && !enCurso &&
    inicioRango(periodo) >= inicioCobertura &&
    inicioRango(comparacion) >= inicioCobertura;
  return {
    inicioCobertura,
    sinCobertura,
    enCurso,
    comparable,
    coberturaParcial,
    mensaje: sinCobertura
      ? "Periodo anterior al inicio de cobertura; no representa cero actividad."
      : enCurso
        ? "Periodo en curso o futuro: datos provisionales, sin porcentajes de crecimiento."
        : !comparable
          ? coberturaParcial
            ? "Cobertura parcial: el periodo comienza antes del inicio de cobertura; sin porcentajes de crecimiento."
            : "Historial insuficiente: el periodo de comparación no tiene cobertura completa."
          : "Comparaciones entre informes cerrados de la misma Congregación en ambos periodos.",
  };
};
