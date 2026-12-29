import { Agrupacion, ModoComparacion } from "../services/dashboardSupervision/periodos";
import { Variacion } from "../services/dashboardSupervision/variacion";
import {
  CategoriaActividad,
} from "../services/dashboardSupervision/clasificacion";
import { GrupoIndicador } from "../services/dashboardSupervision/metricas";
import {
  ClaveServicio,
  GrupoVariacion,
} from "../services/dashboardSupervision/variacionServicios";

/** PAIS = Congregación País, CONGREGACION = Congregación Ciudad, CAMPO = Congregación Campo. */
export type TipoUnidad = "PAIS" | "CONGREGACION" | "CAMPO";

/**
 * ENTREGADO       informe del periodo cerrado
 * EN_ELABORACION  informe del periodo abierto
 * PENDIENTE       la unidad tiene obrero asignado pero no hay informe del periodo
 * SIN_OBRERO      la unidad no tiene obrero asignado
 */
export type EstadoEntrega = "ENTREGADO" | "EN_ELABORACION" | "PENDIENTE" | "SIN_OBRERO";

export interface InformeSupervisionDTO {
  id: number;
  usuario_id: number;
  obrero: string;
  pais: string | null;
  ciudad: string | null;
  campo: string | null;
  estado: string;
  periodo: string;
  /** Solo cuando el dashboard incluye informes de práctica; se muestran con la etiqueta "(práctica)". */
  es_prueba?: boolean;
}

export interface InformesSupervisionDTO {
  informes: InformeSupervisionDTO[];
  total: number;
  pagina: number;
  porPagina: number;
  totalPaginas: number;
}

export type OrdenUnidades =
  | "NOMBRE"
  | "PAIS"
  | "CONGREGACION"
  | "MAYOR_INCREMENTO"
  | "MAYOR_DISMINUCION"
  | "MAS_ALERTAS";

export interface FiltrosDashboard {
  anio: number;
  trimestre: number;
  pais_id: number | null;
  congregacion_id: number | null;
  campo_id: number | null;
  comparacion: ModoComparacion;
  /** TRIMESTRE (por defecto), SEMESTRE o ANIO. `leerFiltros` siempre lo informa. */
  agrupacion?: Agrupacion;
  /**
   * Incluye los informes de práctica (capacitación). Solo lo informa el controlador y solo cuando
   * es `true`: por defecto el dashboard solo cuenta informes reales. Ver docs/INFORMES-PRUEBA.md.
   */
  incluirPruebas?: boolean;
}

export interface PeriodoDTO {
  anio: number;
  trimestre: number;
  /** "Q3 2026" */
  etiqueta: string;
  /** "tercer trimestre de 2026" */
  nombre: string;
  /** "2026-07-01" */
  fechaInicio: string;
}

/**
 * Periodo del contexto (`contexto.periodo` / `contexto.periodoComparacion`). Amplía `PeriodoDTO`
 * con la agrupación. En SEMESTRE y ANIO, `trimestre` es el primer trimestre del periodo,
 * `etiqueta` es "S2 2026" o "2026" y `nombre` "segundo semestre de 2026" o "año 2026".
 */
export interface PeriodoContextoDTO extends PeriodoDTO {
  agrupacion: Agrupacion;
  /** Semestre (1-2), solo en SEMESTRE. */
  semestre?: number;
  /** Último día del periodo (inclusive), "2026-12-31". */
  fechaFin: string;
  /** Trimestres que componen el periodo, p. ej. [3, 4]. */
  trimestres: number[];
}

export interface ContextoDashboard {
  filtros: FiltrosDashboard;
  periodo: PeriodoContextoDTO;
  periodoComparacion: PeriodoContextoDTO;
  descripcionComparacion: string;
  generadoEn: string;
  integridad: {
    informesSinAmbitoPeriodo: number;
    informesSinAmbitoComparacion: number;
    informesSinAmbitoHistorico: number;
  };
  coberturaTemporal: {
    inicioCobertura: string;
    sinCobertura: boolean;
    enCurso: boolean;
    comparable: boolean;
    /** El periodo (agrupado) empieza antes del inicio de cobertura: no es comparable. */
    coberturaParcial: boolean;
    mensaje: string;
  };
}

export interface UnidadRef {
  tipo: TipoUnidad;
  id: number;
  nombre: string;
  pais_id: number | null;
  pais: string | null;
  congregacion_id: number | null;
  congregacion: string | null;
}

export interface ObreroDTO {
  id: number;
  nombre: string;
  email: string | null;
}

export interface IndicadorDTO {
  clave: string;
  etiqueta: string;
  grupo: GrupoIndicador;
  formato: "ENTERO" | "DECIMAL";
  /** Valor del periodo seleccionado considerando todos los informes del alcance. */
  valorPeriodo: number | null;
  /** Variación calculada sólo con unidades que tienen informe en ambos periodos. */
  variacion: Variacion;
}

export interface CoberturaDTO {
  unidades: number;
  /** Cantidad de congregaciones por tipo (país, ciudad y campo). */
  porTipo: Record<TipoUnidad, number>;
  conObrero: number;
  entregados: number;
  enElaboracion: number;
  pendientes: number;
  sinObrero: number;
  /** % de unidades con obrero que ya tienen informe (abierto o cerrado). */
  porcentajeConInforme: number | null;
  porcentajeEntregado: number | null;
  informesPeriodo: number;
  /** Unidades con informe en ambos periodos (base de las variaciones). */
  unidadesComparadas: number;
  /**
   * Informes esperados: Congregaciones Ciudad con obrero × trimestres de entrega del periodo.
   * En TRIMESTRE es igual a `conObrero`. Es el denominador de los porcentajes.
   */
  informesEsperados: number;
  /** Trimestres del periodo que cuentan para la entrega (en TRIMESTRE, siempre 1). */
  trimestresEntrega: number;
  /** Entregados cerrados por un usuario (`usuario_cierre_id` no NULL, con `fecha_cierre`). */
  entregadosManualmente: number;
  /** Entregados cerrados por el sistema (`usuario_cierre_id` NULL y `fecha_cierre` no NULL). */
  cerradosAutomaticamente: number;
  /** Entregados sin `fecha_cierre` (cerrados antes de la migración 006): no se sabe cómo se cerraron. */
  cerradosSinDato: number;
}

export interface AsistenciaServicioDTO {
  categoria: CategoriaActividad;
  etiqueta: string;
  cantidad: number | null;
  asistencia: number | null;
  promedio: number | null;
  variacionPromedio: Variacion;
}

export interface CategoriaEspiritualDTO {
  id: number;
  nombre: string;
  valorPeriodo: number | null;
  variacion: Variacion;
}

export interface MonedaDTO {
  disponible: boolean;
  montoRecaudado: number | null;
  mensaje: string;
}

export interface ResumenDTO {
  contexto: ContextoDashboard;
  cobertura: CoberturaDTO;
  indicadores: IndicadorDTO[];
  asistenciaPorServicio: AsistenciaServicioDTO[];
  /** Cantidad de congregaciones por tipo de variación del promedio de asistencia de cada servicio. */
  variacionPorServicio: VariacionServicioDTO[];
  /** Estado del informe trimestral de las Congregaciones Ciudad, agrupado por país. */
  entregaPorPais: EntregaPaisDTO[];
  actividadesEspiritualesPorCategoria: CategoriaEspiritualDTO[];
  actividadEconomica: MonedaDTO;
  alertas: { total: number; porTipo: Record<string, number> };
}

export interface EntregaPaisDTO {
  pais_id: number | null;
  pais: string;
  /** Total de Congregaciones Ciudad del país. */
  total: number;
  entregados: number;
  enElaboracion: number;
  pendientes: number;
  sinObrero: number;
  /** % de ciudades con informe (entregado o en elaboración) sobre las ciudades con obrero asignado. */
  porcentajeConInforme: number | null;
  /** Ciudades con obrero × trimestres de entrega (en TRIMESTRE, ciudades con obrero). */
  informesEsperados: number;
}

export interface VariacionServicioDTO {
  clave: ClaveServicio;
  etiqueta: string;
  indicador: string;
  conteo: Record<GrupoVariacion, number>;
}

export interface PuntoSerieDTO {
  periodo: string;
  valor: number | null;
}

export interface SerieDTO {
  clave: string;
  etiqueta: string;
  formato: "ENTERO" | "DECIMAL";
  puntos: PuntoSerieDTO[];
}

export interface TendenciasDTO {
  contexto: ContextoDashboard;
  periodos: PeriodoDTO[];
  informesPorPeriodo: PuntoSerieDTO[];
  series: SerieDTO[];
  seriesMensuales: SerieDTO[];
  /** Entrega de informes por trimestre del histórico (Congregaciones Ciudad con obrero). */
  entregaPorPeriodo: EntregaPeriodoDTO[];
}

/**
 * Entrega de un trimestre del histórico. Los conteos son `null` si el trimestre está fuera de la
 * cobertura, aún no ha comenzado o tiene informes sin ámbito (no se puede afirmar nada).
 */
export interface EntregaPeriodoDTO {
  /** Clave del trimestre, "2026-Q3". */
  periodo: string;
  /** "Q3 2026" */
  etiqueta: string;
  anio: number;
  trimestre: number;
  esperadas: number | null;
  entregados: number | null;
  enElaboracion: number | null;
  pendientes: number | null;
  entregadosManualmente: number | null;
  cerradosAutomaticamente: number | null;
  cerradosSinDato: number | null;
}

export type TipoAlerta =
  | "INFORME_PENDIENTE"
  | "SIN_OBRERO"
  | "SECCIONES_SIN_REGISTROS"
  | "DISMINUCION"
  | "INCREMENTO"
  | "TENDENCIA_DISMINUCION"
  | "TENDENCIA_CRECIMIENTO"
  | "ASUNTO_RECURRENTE";

export type NivelAlerta = "ATENCION" | "INFORMATIVA";

export interface AlertaDTO {
  id: string;
  tipo: TipoAlerta;
  nivel: NivelAlerta;
  unidad: UnidadRef;
  indicador: string | null;
  etiquetaIndicador: string | null;
  mensaje: string;
  periodo: string;
  detalle: {
    anterior?: number | null;
    actual?: number | null;
    porcentaje?: number | null;
    variaciones?: number[];
    trimestres?: number;
    asunto?: string;
    /** Secciones del informe cerrado que quedaron sin registros. */
    secciones?: string[];
  };
}

export interface AlertasDTO {
  contexto: ContextoDashboard;
  total: number;
  porTipo: Record<string, number>;
  alertas: AlertaDTO[];
}

export interface UnidadFilaDTO {
  unidad: UnidadRef;
  obreros: string[];
  /** Ids de los obreros, en el mismo orden que `obreros` (para mostrar su fotografía). */
  obrerosIds: number[];
  estadoEntrega: EstadoEntrega;
  informes: number;
  indicadores: Record<string, Variacion>;
  alertas: number;
}

export interface UnidadesDTO {
  contexto: ContextoDashboard;
  pagina: number;
  porPagina: number;
  total: number;
  totalPaginas: number;
  unidades: UnidadFilaDTO[];
}

export interface InformeResumenDTO {
  id: number;
  periodo: string;
  estado: string;
  obrero: string;
  creado: string | null;
}

export interface DetalleUnidadDTO {
  contexto: ContextoDashboard;
  unidad: UnidadRef;
  obreros: ObreroDTO[];
  estadoEntrega: EstadoEntrega | null;
  /** Delivery breakdown when a country or field detail aggregates city units. */
  entregaAgregada?: {
    ciudades: number;
    entregados: number;
    enElaboracion: number;
    pendientes: number;
    sinObrero: number;
  };
  informes: InformeResumenDTO[];
  indicadores: IndicadorDTO[];
  asistenciaPorServicio: AsistenciaServicioDTO[];
  historico: { periodos: PeriodoDTO[]; series: SerieDTO[] };
  logros: { logro: string; responsable: string | null; fecha: string | null }[];
  metas: { meta: string; accion: string | null; fecha: string | null; fechaCumplimiento: string | null }[];
  asuntosPendientes: { asunto: string; tipoAsunto: string | null; responsable: string | null; recurrente: boolean }[];
  alertas: AlertaDTO[];
}

export interface OpcionFiltroDTO {
  id: number;
  nombre: string;
  pais_id?: number | null;
  congregacion_id?: number | null;
}

export interface FiltrosDisponiblesDTO {
  periodoActivo: PeriodoDTO;
  anios: number[];
  trimestres: { valor: number; etiqueta: string }[];
  comparaciones: { valor: ModoComparacion; etiqueta: string }[];
  /** Agrupaciones disponibles y las comparaciones que admite cada una (la primera es la de defecto). */
  agrupaciones: {
    valor: Agrupacion;
    etiqueta: string;
    comparaciones: { valor: ModoComparacion; etiqueta: string }[];
  }[];
  semestres: { valor: number; etiqueta: string; trimestres: number[] }[];
  paises: OpcionFiltroDTO[];
  congregaciones: OpcionFiltroDTO[];
  campos: OpcionFiltroDTO[];
  umbrales: { significativo: number; moderado: number };
  /** Reglas usadas para generar alertas (para explicarlas en pantalla). */
  reglasAlertas: {
    trimestresTendencia: number;
    trimestresAsuntoRecurrente: number;
    trimestresHistorico: number;
  };
  /** Solo en `/api/supervision-pais`: países del Obrero País (orden alfabético). */
  paisesAsignados?: { id: number; nombre: string }[];
}

/* ------------------------------------------------------------------ */
/* Estado de las congregaciones                                        */
/* ------------------------------------------------------------------ */

/**
 * Puntos de atención: alertas de nivel ATENCION de la congregación (su `tipo`) y el cierre
 * automático del informe al vencer el plazo.
 */
export type ClaveObservacionAtencion =
  | "INFORME_PENDIENTE"
  | "CERRADO_AUTOMATICAMENTE"
  | "SECCIONES_SIN_REGISTROS"
  | "TENDENCIA_DISMINUCION"
  | "DISMINUCION"
  | "ASUNTO_RECURRENTE";

/** Aspectos favorables: hechos del propio informe y alertas de nivel INFORMATIVA (su `tipo`). */
export type ClaveObservacionFavorable =
  | "ENTREGA_A_TIEMPO"
  | "SECCIONES_COMPLETAS"
  | "METAS_CUMPLIDAS"
  | "ASUNTOS_RESUELTOS"
  | "TENDENCIA_CRECIMIENTO"
  | "INCREMENTO";

export type ClaveObservacion = ClaveObservacionAtencion | ClaveObservacionFavorable;

/**
 * Observación sobre una Congregación Ciudad. Compara a la congregación solo consigo misma o con
 * un hecho (fecha límite, secciones esperadas); nunca con otras congregaciones ni la califica.
 */
export interface ObservacionDTO<C extends ClaveObservacion = ClaveObservacion> {
  clave: C;
  mensaje: string;
}

/** Filtro `solo` del estado de las congregaciones. */
export type FiltroSoloObservaciones = "ATENCION" | "FAVORABLE" | "TODAS";

export interface EstadoCongregacionDTO {
  unidad: UnidadRef;
  obreros: string[];
  /** Ids de los obreros, en el mismo orden que `obreros`. */
  obrerosIds: number[];
  estadoEntrega: EstadoEntrega;
  favorables: ObservacionDTO<ClaveObservacionFavorable>[];
  atencion: ObservacionDTO<ClaveObservacionAtencion>[];
}

/**
 * Conteos de congregaciones: cada congregación cuenta una sola vez en `conAtencion`,
 * `conFavorables` y en cada clave de `atencionPorTipo` / `favorablesPorTipo`, aunque tenga
 * varias observaciones de la misma clave.
 */
export interface ConteoEstadoCongregacionesDTO {
  congregaciones: number;
  conAtencion: number;
  conFavorables: number;
  atencionPorTipo: Record<ClaveObservacionAtencion, number>;
  favorablesPorTipo: Record<ClaveObservacionFavorable, number>;
}

export interface EstadoCongregacionesPaisDTO extends ConteoEstadoCongregacionesDTO {
  pais_id: number | null;
  pais: string;
}

export interface EstadoCongregacionesDTO {
  contexto: ContextoDashboard;
  /** Congregaciones que cumplen `busqueda`, `solo` y `tipo` (antes de paginar). */
  total: number;
  pagina: number;
  porPagina: number;
  totalPaginas: number;
  unidades: EstadoCongregacionDTO[];
  /** Calculado sobre todas las congregaciones del alcance, antes de `busqueda`, `solo`, `tipo` y paginación. */
  resumenPorPais: EstadoCongregacionesPaisDTO[];
  /** Igual que `resumenPorPais`, para todo el alcance. */
  totales: ConteoEstadoCongregacionesDTO;
}
