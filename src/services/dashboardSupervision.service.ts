import { DASHBOARD_SUPERVISION_CONFIG } from "../config/dashboardSupervision.config";
import { obtenerPeriodoInformeActivo } from "../helpers/periodoInforme";
import {
  AlertaDTO,
  AlertasDTO,
  AsistenciaServicioDTO,
  ContextoDashboard,
  DetalleUnidadDTO,
  EntregaPaisDTO,
  EntregaPeriodoDTO,
  EstadoCongregacionDTO,
  EstadoCongregacionesDTO,
  EstadoCongregacionesPaisDTO,
  EstadoEntrega,
  FiltroSoloObservaciones,
  FiltrosDashboard,
  FiltrosDisponiblesDTO,
  IndicadorDTO,
  OrdenUnidades,
  PeriodoContextoDTO,
  PeriodoDTO,
  ResumenDTO,
  SerieDTO,
  TendenciasDTO,
  TipoUnidad,
  UnidadFilaDTO,
  UnidadRef,
  UnidadesDTO,
} from "../types/dashboardSupervision.dto";
import {
  alertaInformePendiente,
  alertaSeccionesSinRegistros,
  alertaSinObrero,
  alertasAsuntosRecurrentes,
  alertasTendencia,
  alertasVariacion,
  contarPorTipo,
  detectarAsuntosRecurrentes,
  ordenarAlertas,
} from "./dashboardSupervision/alertas";
import {
  CATEGORIAS_SERVICIO,
  CategoriaActividad,
  clasificarActividad,
  ETIQUETAS_CATEGORIA_ACTIVIDAD,
  normalizarTexto,
} from "./dashboardSupervision/clasificacion";
import * as consultas from "./dashboardSupervision/consultas";
import {
  ciudadesDelDetalle,
  cuentaEnEstadisticas,
  unidadesInformantes,
} from "./dashboardSupervision/alcance";
import { CatalogoJerarquia, parsearFiltros, validarJerarquia } from "./dashboardSupervision/jerarquia";
import {
  calcularObservaciones,
  combinarObservaciones,
  crearConteo,
  esClaveObservacion,
  ObservacionesCongregacion,
  sumarAlConteo,
} from "./dashboardSupervision/observaciones";
import {
  agregarInformes,
  AgregadoMetricas,
  crearAgregado,
  INDICADORES,
  INDICADORES_POR_CLAVE,
  INDICADORES_TENDENCIA,
  sumarValor,
} from "./dashboardSupervision/metricas";
import {
  AGRUPACIONES,
  clavePeriodo,
  compararPeriodos,
  COMPARACIONES_POR_AGRUPACION,
  comparacionAgrupada,
  coberturaTemporal,
  descripcionComparacionAgrupada,
  etiquetaAgrupado,
  etiquetaPeriodo,
  fechaBogota,
  fechaFinAgrupado,
  fechaFinExclusivaAgrupado,
  fechaFinExclusivaPeriodo,
  fechaInicioAgrupado,
  fechaInicioPeriodo,
  MODOS_COMPARACION,
  nombreAgrupado,
  nombrePeriodo,
  Periodo,
  PeriodoAgrupado,
  periodoAgrupado,
  periodoAnterior,
  periodoDesdeFecha,
  periodosHistorico,
} from "./dashboardSupervision/periodos";
import { calcularPromedio, calcularVariacion, Variacion } from "./dashboardSupervision/variacion";
import {
  contarPorGrupo,
  grupoDeVariacion,
  gruposDeFiltro,
  SERVICIOS_VARIACION,
  servicioVariacion,
} from "./dashboardSupervision/variacionServicios";

export class ErrorDashboard extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

interface Unidad {
  clave: string;
  ref: UnidadRef;
  obreros: number[];
}

interface Catalogo extends CatalogoJerarquia {
  listaPaises: consultas.FilaPaisCatalogo[];
  listaCongregaciones: consultas.FilaCongregacion[];
  listaCampos: consultas.FilaCampo[];
  categoriasEspirituales: consultas.FilaPais[];
  nombrePais: Map<number, string>;
}

interface Dataset {
  filtros: FiltrosDashboard;
  contexto: ContextoDashboard;
  /**
   * Trimestre de referencia. En TRIMESTRE es el seleccionado; en SEMESTRE y ANIO es el último
   * trimestre del periodo que ya comenzó (base del histórico y de las alertas de tendencia).
   */
  periodo: Periodo;
  /** Trimestre de comparación en TRIMESTRE; en SEMESTRE y ANIO, el último de la comparación. */
  comparacion: Periodo;
  /** `false` en TRIMESTRE: todo se comporta como siempre. */
  esAgrupado: boolean;
  agrupado: PeriodoAgrupado;
  agrupadoComparacion: PeriodoAgrupado;
  /** Trimestres del periodo y de la comparación (en TRIMESTRE, uno solo). */
  trimestres: Periodo[];
  trimestresComparacion: Periodo[];
  /**
   * Trimestres que cuentan para la entrega. En TRIMESTRE, el seleccionado (como siempre); en
   * SEMESTRE y ANIO, los cubiertos que ya comenzaron (terminados o en curso), nunca los futuros.
   */
  trimestresEntrega: Periodo[];
  /** Informes sin ámbito por trimestre (`clavePeriodo`). */
  sinAmbitoPorTrimestre: Map<string, number>;
  historico: Periodo[];
  unidades: Unidad[];
  usuarios: Map<number, consultas.FilaUsuario>;
  informesPorUnidad: Map<string, Map<string, consultas.FilaInforme[]>>;
  metricas: Map<number, AgregadoMetricas>;
  asuntos: Map<number, consultas.FilaAsunto[]>;
  /** Fechas de cumplimiento (ISO UTC) de las metas cumplidas, por informe. */
  metasCumplidas: Map<number, string[]>;
  alertasPorUnidad: Map<string, AlertaDTO[]>;
  categoriasEspirituales: consultas.FilaPais[];
  actividades: consultas.FilaActividad[];
}

/* ------------------------------------------------------------------ */
/* Caché en memoria (por proceso)                                      */
/* ------------------------------------------------------------------ */

interface EntradaCache<T> {
  expira: number;
  valor: Promise<T>;
}

const cache = new Map<string, EntradaCache<unknown>>();

const conCache = <T>(clave: string, crear: () => Promise<T>): Promise<T> => {
  const ahora = Date.now();
  const existente = cache.get(clave) as EntradaCache<T> | undefined;
  if (existente && existente.expira > ahora) return existente.valor;

  for (const [k, entrada] of cache) {
    if (entrada.expira <= ahora) cache.delete(k);
  }

  const valor = crear();
  cache.set(clave, { expira: ahora + DASHBOARD_SUPERVISION_CONFIG.cacheSegundos * 1000, valor });
  valor.catch(() => cache.delete(clave));
  return valor;
};

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

export const periodoActivo = (fecha = new Date()): Periodo =>
  periodoDesdeFecha(obtenerPeriodoInformeActivo(fecha)) as Periodo;

const periodoDTO = (periodo: Periodo): PeriodoDTO => ({
  anio: periodo.anio,
  trimestre: periodo.trimestre,
  etiqueta: etiquetaPeriodo(periodo),
  nombre: nombrePeriodo(periodo),
  fechaInicio: fechaInicioPeriodo(periodo),
});

const periodoContextoDTO = (periodo: PeriodoAgrupado): PeriodoContextoDTO => ({
  anio: periodo.anio,
  trimestre: periodo.trimestres[0].trimestre,
  etiqueta: etiquetaAgrupado(periodo),
  nombre: nombreAgrupado(periodo),
  fechaInicio: fechaInicioAgrupado(periodo),
  agrupacion: periodo.agrupacion,
  ...(periodo.agrupacion === "SEMESTRE" ? { semestre: periodo.numero } : {}),
  fechaFin: fechaFinAgrupado(periodo),
  trimestres: periodo.trimestres.map((t) => t.trimestre),
});

/** Hoy (`YYYY-MM-DD`) en Bogotá. */
const hoy = () => fechaBogota(new Date());

const trimestreCubierto = (periodo: Periodo) =>
  fechaInicioPeriodo(periodo) >= DASHBOARD_SUPERVISION_CONFIG.inicioCobertura;

const trimestreIniciado = (periodo: Periodo) => fechaInicioPeriodo(periodo) <= hoy();

const trimestreTerminado = (periodo: Periodo) => fechaFinExclusivaPeriodo(periodo) <= hoy();

const obtenerCatalogo = (): Promise<Catalogo> =>
  conCache("catalogo", async () => {
    const [paises, congregaciones, campos, categoriasEspirituales] = await Promise.all([
      consultas.obtenerPaises(),
      consultas.obtenerCongregaciones(),
      consultas.obtenerCampos(),
      consultas.obtenerCategoriasEspirituales(),
    ]);
    return {
      listaPaises: paises,
      listaCongregaciones: congregaciones,
      listaCampos: campos,
      categoriasEspirituales,
      paises: new Map(paises.map((p) => [p.id, p])),
      congregaciones: new Map(congregaciones.map((c) => [c.id, c])),
      campos: new Map(campos.map((c) => [c.id, c])),
      nombrePais: new Map(paises.map((p) => [p.id, p.nombre])),
    };
  });

const unidadesEnAlcance = (filtros: FiltrosDashboard, catalogo: Catalogo): Unidad[] => {
  const paisRef = (p: consultas.FilaPaisCatalogo): Unidad => ({
    clave: `PAIS-${p.id}`,
    obreros: p.obreros,
    ref: {
      tipo: "PAIS",
      id: p.id,
      nombre: p.nombre,
      pais_id: p.id,
      pais: p.nombre,
      congregacion_id: null,
      congregacion: null,
    },
  });

  const congregacionRef = (c: consultas.FilaCongregacion): Unidad => ({
    clave: `CONGREGACION-${c.id}`,
    obreros: c.obreros,
    ref: {
      tipo: "CONGREGACION",
      id: c.id,
      nombre: c.nombre,
      pais_id: c.pais_id,
      pais: c.pais_id !== null ? catalogo.nombrePais.get(c.pais_id) ?? null : null,
      congregacion_id: c.id,
      congregacion: c.nombre,
    },
  });

  const campoRef = (k: consultas.FilaCampo): Unidad => {
    const congregacion =
      k.congregacion_id !== null ? catalogo.congregaciones.get(k.congregacion_id) : undefined;
    const fila = congregacion as consultas.FilaCongregacion | undefined;
    return {
      clave: `CAMPO-${k.id}`,
      obreros: k.obreros,
      ref: {
        tipo: "CAMPO",
        id: k.id,
        nombre: k.nombre,
        pais_id: fila?.pais_id ?? null,
        pais: fila?.pais_id != null ? catalogo.nombrePais.get(fila.pais_id) ?? null : null,
        congregacion_id: k.congregacion_id,
        congregacion: fila?.nombre ?? null,
      },
    };
  };

  const campoSeleccionado =
    filtros.campo_id !== null
      ? catalogo.listaCampos.find((campo) => campo.id === filtros.campo_id)
      : undefined;

  const congregaciones = catalogo.listaCongregaciones.filter(
    (c) =>
      (filtros.congregacion_id === null || c.id === filtros.congregacion_id) &&
      (campoSeleccionado === undefined || c.id === campoSeleccionado.congregacion_id) &&
      (filtros.pais_id === null || c.pais_id === filtros.pais_id),
  );
  const idsCongregacion = new Set(congregaciones.map((c) => c.id));
  const campos = catalogo.listaCampos.filter(
    (k) =>
      k.congregacion_id !== null &&
      idsCongregacion.has(k.congregacion_id) &&
      (filtros.campo_id === null || k.id === filtros.campo_id),
  );

  // Los países y campos describen la jerarquía, pero solo las ciudades entregan informes.
  const paises =
    filtros.congregacion_id === null && filtros.campo_id === null
      ? catalogo.listaPaises.filter((p) => filtros.pais_id === null || p.id === filtros.pais_id)
      : [];

  return [...paises.map(paisRef), ...congregaciones.map(congregacionRef), ...campos.map(campoRef)];
};



const nombreObreros = (unidad: Unidad, usuarios: Map<number, consultas.FilaUsuario>) =>
  unidad.obreros.map((id) => usuarios.get(id)?.nombre || `Usuario ${id}`);

/* ------------------------------------------------------------------ */
/* Construcción del dataset                                            */
/* ------------------------------------------------------------------ */

const construirMetricas = async (informes: number[]) => {
  const metricas = new Map<number, AgregadoMetricas>();
  for (const id of informes) {
    metricas.set(id, { ...crearAgregado(), informes: 1 });
  }

  const [actividades, visitas, conteos, asuntos, metasCumplidas] = await Promise.all([
    consultas.obtenerActividades(informes),
    consultas.obtenerVisitas(informes),
    consultas.obtenerConteos(informes),
    consultas.obtenerAsuntos(informes),
    consultas.obtenerMetasCumplidas(informes),
  ]);

  const tieneActividad = new Set<number>();
  for (const fila of actividades) {
    const ag = metricas.get(fila.informe_id);
    if (!ag) continue;
    const categoria = clasificarActividad(fila.nombre, fila.diaSemana);
    sumarValor(ag.valores, `act.${categoria}.cantidad`, fila.cantidad);
    sumarValor(ag.valores, `act.${categoria}.asistencia`, fila.asistencia);
    sumarValor(ag.valores, "act.registros", fila.cantidad);
    tieneActividad.add(fila.informe_id);
  }

  for (const fila of visitas) {
    const ag = metricas.get(fila.informe_id);
    if (!ag || fila.registros <= 0) continue;
    ag.secciones.vis = 1;
    sumarValor(ag.valores, "vis.registros", fila.registros);
    sumarValor(ag.valores, "vis.hogares", fila.hogares);
    sumarValor(ag.valores, "vis.hospital", fila.hospital);
    sumarValor(ag.valores, "vis.remotas", fila.remotas);
    sumarValor(ag.valores, "vis.referidas", fila.referidas);
  }

  for (const fila of conteos) {
    const ag = metricas.get(fila.informe_id);
    if (!ag) continue;
    if (fila.clave === "sit") {
      sumarValor(ag.valores, "sit.total", fila.cantidad);
      sumarValor(ag.valores, "sit.seguimiento", fila.suma1);
    } else if (fila.clave === "eco") {
      sumarValor(ag.valores, "eco.cantidad", fila.cantidad);
      sumarValor(ag.valores, "eco.asistencia", fila.suma1);
      sumarValor(ag.valores, "eco.monto", fila.suma2);
    } else if (fila.clave.startsWith("esp.cat.")) {
      sumarValor(ag.valores, fila.clave, fila.cantidad);
      sumarValor(ag.valores, "esp.total", fila.cantidad);
    } else if (fila.clave.startsWith("asuntos.")) {
      sumarValor(ag.valores, fila.clave, fila.cantidad);
      sumarValor(ag.valores, "asuntos", fila.cantidad);
    } else {
      sumarValor(ag.valores, fila.clave, fila.cantidad);
    }
  }

  for (const id of tieneActividad) {
    const ag = metricas.get(id);
    if (ag) ag.secciones.act = 1;
  }

  const asuntosPorInforme = new Map<number, consultas.FilaAsunto[]>();
  for (const fila of asuntos) {
    const lista = asuntosPorInforme.get(fila.informe_id) ?? [];
    lista.push(fila);
    asuntosPorInforme.set(fila.informe_id, lista);
  }

  const metasPorInforme = new Map<number, string[]>();
  for (const fila of metasCumplidas) {
    metasPorInforme.set(fila.informe_id, [...(metasPorInforme.get(fila.informe_id) ?? []), fila.fechaCumplimiento]);
  }

  return { metricas, asuntos: asuntosPorInforme, metasCumplidas: metasPorInforme, actividades };
};

const informesDe = (ds: Dataset, unidad: Unidad, periodo: Periodo) =>
  ds.informesPorUnidad.get(unidad.clave)?.get(clavePeriodo(periodo)) ?? [];

/** Suma los informes indicados sin duplicar en agregados de la jerarquía. */
const agregadoDeInformes = (ds: Dataset, informes: Iterable<consultas.FilaInforme>) => {
  const ids = new Set<number>();
  for (const informe of informes) ids.add(informe.id);
  return agregarInformes([...ids].map((id) => ds.metricas.get(id)));
};

const agregadoCerrado = (ds: Dataset, unidad: Unidad, periodo: Periodo) =>
  fechaInicioPeriodo(periodo) >= DASHBOARD_SUPERVISION_CONFIG.inicioCobertura &&
  fechaFinExclusivaPeriodo(periodo) <= new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" })
    ? agregadoDeInformes(ds, informesDe(ds, unidad, periodo).filter((i) => i.estado === "Cerrado"))
    : crearAgregado();

/** Informes de la unidad en varios trimestres. */
const informesEn = (ds: Dataset, unidad: Unidad, trimestres: Periodo[]) =>
  trimestres.flatMap((p) => informesDe(ds, unidad, p));

/**
 * Informes cerrados de la unidad en TODOS los trimestres indicados, o `null` si en alguno no tiene
 * informe cerrado. Un periodo agrupado incompleto no se compara: sumaría menos informes y la
 * diferencia reflejaría la cantidad de informes, no la actividad.
 */
const cerradosCompletos = (ds: Dataset, unidad: Unidad, trimestres: Periodo[]) => {
  const cerrados: consultas.FilaInforme[] = [];
  for (const p of trimestres) {
    const delTrimestre = informesDe(ds, unidad, p).filter((i) => i.estado === "Cerrado");
    if (!delTrimestre.length) return null;
    cerrados.push(...delTrimestre);
  }
  return cerrados;
};

/**
 * Agregado de los informes cerrados de un periodo (uno o varios trimestres). Con varios trimestres
 * exige las mismas reglas que `agregadoCerrado` en cada uno (cubierto y terminado) y un informe
 * cerrado en cada uno; si alguna no se cumple, devuelve un agregado vacío (sin datos).
 */
const agregadoCerradoPeriodo = (ds: Dataset, unidad: Unidad, trimestres: Periodo[]) => {
  if (trimestres.length === 1) return agregadoCerrado(ds, unidad, trimestres[0]);
  if (!trimestres.every((p) => trimestreCubierto(p) && trimestreTerminado(p))) return crearAgregado();
  const cerrados = cerradosCompletos(ds, unidad, trimestres);
  return cerrados ? agregadoDeInformes(ds, cerrados) : crearAgregado();
};

const variacionPeriodo = (ds: Dataset, anterior: number | null, actual: number | null): Variacion => {
  const cobertura = ds.contexto.coberturaTemporal;
  if (cobertura.comparable) return calcularVariacion(anterior, actual);
  return {
    ...calcularVariacion(null, actual),
    anterior,
    diferencia: null,
    mensaje: cobertura.mensaje,
  };
};

export const estadoEntrega = (
  tieneObrero: boolean,
  estados: string[],
): EstadoEntrega => {
  if (!tieneObrero) return "SIN_OBRERO";
  if (estados.includes("Cerrado")) return "ENTREGADO";
  if (estados.includes("Abierto")) return "EN_ELABORACION";
  return "PENDIENTE";
};

const estadoEn = (ds: Dataset, unidad: Unidad, periodo: Periodo): EstadoEntrega =>
  estadoEntrega(
    unidad.obreros.length > 0,
    informesDe(ds, unidad, periodo).map((i) => i.estado),
  );

/**
 * Estado de entrega de la unidad en el periodo. En SEMESTRE y ANIO resume los trimestres de
 * entrega: PENDIENTE si falta alguno, EN_ELABORACION si alguno sigue abierto y ENTREGADO si
 * todos están cerrados.
 */
const estadoUnidad = (ds: Dataset, unidad: Unidad): EstadoEntrega => {
  if (!ds.esAgrupado) return estadoEn(ds, unidad, ds.periodo);
  if (!unidad.obreros.length) return "SIN_OBRERO";
  const trimestres = ds.trimestresEntrega.length ? ds.trimestresEntrega : ds.trimestres;
  const estados = trimestres.map((p) => estadoEn(ds, unidad, p));
  if (estados.includes("PENDIENTE")) return "PENDIENTE";
  if (estados.includes("EN_ELABORACION")) return "EN_ELABORACION";
  return "ENTREGADO";
};

type FormaCierre = "MANUAL" | "AUTOMATICO" | "SIN_DATO";

/**
 * Cómo se cerró el informe entregado: MANUAL (cerrado por un usuario), AUTOMATICO (cerrado por el
 * sistema al vencer el plazo) o SIN_DATO (sin `fecha_cierre`, anterior a la migración 006).
 */
const formaCierre = (informes: consultas.FilaInforme[]): FormaCierre => {
  const cerrados = informes.filter((i) => i.estado === "Cerrado" && i.fecha_cierre);
  if (cerrados.some((i) => i.usuario_cierre_id !== null && i.usuario_cierre_id !== undefined)) return "MANUAL";
  if (cerrados.length) return "AUTOMATICO";
  return "SIN_DATO";
};

interface ConteoEntrega {
  ciudades: number;
  sinObrero: number;
  conObrero: number;
  /** Ciudades con obrero × trimestres. */
  esperados: number;
  entregados: number;
  enElaboracion: number;
  pendientes: number;
  entregadosManualmente: number;
  cerradosAutomaticamente: number;
  cerradosSinDato: number;
}

/**
 * Cuenta la entrega de informes de las Congregaciones Ciudad indicadas en los trimestres
 * indicados: cada ciudad con obrero espera un informe por trimestre. Las ciudades sin obrero
 * solo suman en `sinObrero` (una vez, no por trimestre).
 */
const contarEntrega = (ds: Dataset, ciudades: Unidad[], trimestres: Periodo[]): ConteoEntrega => {
  const conteo: ConteoEntrega = {
    ciudades: ciudades.length, sinObrero: 0, conObrero: 0, esperados: 0, entregados: 0,
    enElaboracion: 0, pendientes: 0, entregadosManualmente: 0, cerradosAutomaticamente: 0, cerradosSinDato: 0,
  };
  for (const ciudad of ciudades) {
    if (!ciudad.obreros.length) {
      conteo.sinObrero++;
      continue;
    }
    conteo.conObrero++;
    for (const periodo of trimestres) {
      conteo.esperados++;
      const informes = informesDe(ds, ciudad, periodo);
      const estado = estadoEntrega(true, informes.map((i) => i.estado));
      if (estado === "EN_ELABORACION") conteo.enElaboracion++;
      else if (estado === "PENDIENTE") conteo.pendientes++;
      else if (estado === "ENTREGADO") {
        conteo.entregados++;
        const forma = formaCierre(informes);
        if (forma === "MANUAL") conteo.entregadosManualmente++;
        else if (forma === "AUTOMATICO") conteo.cerradosAutomaticamente++;
        else conteo.cerradosSinDato++;
      }
    }
  }
  return conteo;
};

/** Porcentaje de entrega (un decimal), o `null` sin denominador, sin cobertura o con informes sin ámbito. */
const porcentajeEntrega = (ds: Dataset, numerador: number, denominador: number) =>
  denominador > 0 && !ds.contexto.coberturaTemporal.sinCobertura &&
  !ds.contexto.integridad.informesSinAmbitoPeriodo
    ? Math.round((numerador / denominador) * 1000) / 10
    : null;

const sinAmbitoEn = (ds: Dataset, periodo: Periodo) => ds.sinAmbitoPorTrimestre.get(clavePeriodo(periodo)) ?? 0;

/**
 * Alertas de la unidad. En TRIMESTRE se calculan como siempre. En SEMESTRE y ANIO:
 *  - INFORME_PENDIENTE y SECCIONES_SIN_REGISTROS se evalúan en cada trimestre de entrega, con la
 *    etiqueta de ese trimestre (y un `id` que la distingue);
 *  - SIN_OBRERO y las de variación usan el periodo agregado;
 *  - las de tendencia y asunto recurrente siguen siendo trimestrales (histórico hasta el trimestre
 *    de referencia).
 */
const calcularAlertasUnidad = (ds: Dataset, unidad: Unidad): AlertaDTO[] => {
  if (ds.contexto.coberturaTemporal.sinCobertura) return [];
  const etiqueta = ds.contexto.periodo.etiqueta;
  const etiquetaComparacion = ds.contexto.periodoComparacion.etiqueta;
  const etiquetaReferencia = etiquetaPeriodo(ds.periodo);
  const alertas: AlertaDTO[] = [];
  const conTrimestre = (alerta: AlertaDTO, periodo: Periodo): AlertaDTO =>
    ds.esAgrupado ? { ...alerta, id: `${alerta.id}-${clavePeriodo(periodo)}` } : alerta;

  for (const periodo of ds.trimestresEntrega) {
    if (estadoEn(ds, unidad, periodo) === "PENDIENTE" && !sinAmbitoEn(ds, periodo)) {
      alertas.push(conTrimestre(alertaInformePendiente(unidad.ref, etiquetaPeriodo(periodo)), periodo));
    }
  }

  // Alertas que no dependen de comparar periodos. Igual que el estado de entrega, no se
  // calculan si el periodo tiene informes antiguos sin congregación asignada: no se puede
  // saber a qué unidad pertenecen.
  if (!ds.contexto.integridad.informesSinAmbitoPeriodo && !unidad.obreros.length) {
    alertas.push(alertaSinObrero(unidad.ref, etiqueta));
  }
  for (const periodo of ds.trimestresEntrega) {
    if (sinAmbitoEn(ds, periodo)) continue;
    const seccionesSinRegistros = alertaSeccionesSinRegistros(
      unidad.ref,
      agregadoCerrado(ds, unidad, periodo),
      etiquetaPeriodo(periodo),
    );
    if (seccionesSinRegistros) alertas.push(conTrimestre(seccionesSinRegistros, periodo));
  }

  if (ds.contexto.coberturaTemporal.comparable) alertas.push(
    ...alertasVariacion(
      unidad.ref,
      agregadoCerradoPeriodo(ds, unidad, ds.trimestres),
      agregadoCerradoPeriodo(ds, unidad, ds.trimestresComparacion),
      etiqueta,
      etiquetaComparacion,
    ),
  );

  if (!ds.contexto.integridad.informesSinAmbitoHistorico) alertas.push(
    ...alertasTendencia(
      unidad.ref,
      ds.historico.map((p) => agregadoCerrado(ds, unidad, p)),
      etiquetaReferencia,
    ),
  );

  const asuntosPorPeriodo = ds.historico.map((p) => {
    const informes = informesDe(ds, unidad, p);
    if (!informes.length) return null;
    return informes.flatMap((i) => (ds.asuntos.get(i.id) ?? []).map((a) => a.asunto));
  });
  alertas.push(
    ...alertasAsuntosRecurrentes(unidad.ref, detectarAsuntosRecurrentes(asuntosPorPeriodo), etiquetaReferencia),
  );

  return alertas;
};

const construirDataset = async (filtros: FiltrosDashboard): Promise<Dataset> => {
  const catalogo = await obtenerCatalogo();
  const error = validarJerarquia(filtros, catalogo);
  if (error) throw new ErrorDashboard(error);

  const seleccionado: Periodo = { anio: filtros.anio, trimestre: filtros.trimestre };
  const agrupacion = filtros.agrupacion ?? "TRIMESTRE";
  const esAgrupado = agrupacion !== "TRIMESTRE";
  const agrupado = periodoAgrupado(seleccionado, agrupacion);
  const agrupadoComparacion = comparacionAgrupada(agrupado, filtros.comparacion);
  if (!agrupadoComparacion) {
    throw new ErrorDashboard("El modo de comparación no es válido para la agrupación seleccionada.");
  }
  const ultimo = (lista: Periodo[]) => lista[lista.length - 1];
  // Trimestre de referencia del histórico: el último del periodo que ya comenzó (en un periodo
  // futuro, su primer trimestre). En TRIMESTRE, el seleccionado.
  const periodo: Periodo = esAgrupado
    ? ultimo(agrupado.trimestres.filter((p) => trimestreIniciado(p))) ?? agrupado.trimestres[0]
    : seleccionado;
  const comparacion = esAgrupado
    ? ultimo(agrupadoComparacion.trimestres)
    : agrupadoComparacion.trimestres[0];
  const historico = periodosHistorico(periodo, DASHBOARD_SUPERVISION_CONFIG.trimestresHistorico)
    .filter((p) => fechaFinExclusivaPeriodo(p) > DASHBOARD_SUPERVISION_CONFIG.inicioCobertura);
  const inicio = [
    historico[0] ?? periodo,
    agrupadoComparacion.trimestres[0],
    // Asuntos resueltos de cada trimestre del periodo: necesitan el trimestre anterior.
    ...(esAgrupado ? [periodoAnterior(agrupado.trimestres[0])] : []),
  ].sort(compararPeriodos)[0];
  const finExclusivo = esAgrupado ? fechaFinExclusivaAgrupado(agrupado) : fechaFinExclusivaPeriodo(periodo);
  const trimestresEntrega = esAgrupado
    ? agrupado.trimestres.filter((p) => trimestreCubierto(p) && trimestreIniciado(p))
    : [periodo];

  const unidades = unidadesEnAlcance(filtros, catalogo);
  const idsObreros = [...new Set(unidades.flatMap((u) => u.obreros))];

  const [informes, usuarios, sinAmbito] = await Promise.all([
    consultas.obtenerInformes(idsObreros, fechaInicioPeriodo(inicio), finExclusivo,
      unidades.map((u) => ({ tipo: u.ref.tipo, id: u.ref.id })), filtros.incluirPruebas === true),
    consultas.obtenerUsuarios(idsObreros),
    consultas.obtenerInformesSinAmbito(fechaInicioPeriodo(inicio), finExclusivo),
  ]);
  const contarSinAmbito = (p: Periodo) =>
    sinAmbito.find((fila) => fila.periodo === fechaInicioPeriodo(p))?.cantidad ?? 0;
  const sumarSinAmbito = (lista: Periodo[]) => lista.reduce((total, p) => total + contarSinAmbito(p), 0);
  const sinAmbitoPorTrimestre = new Map<string, number>();
  for (const p of [...historico, ...agrupado.trimestres, ...agrupadoComparacion.trimestres]) {
    sinAmbitoPorTrimestre.set(clavePeriodo(p), contarSinAmbito(p));
  }
  const integridad = {
    informesSinAmbitoPeriodo: sumarSinAmbito(agrupado.trimestres),
    informesSinAmbitoComparacion: sumarSinAmbito(agrupadoComparacion.trimestres),
    informesSinAmbitoHistorico: sumarSinAmbito(historico),
  };
  const temporal = esAgrupado
    ? coberturaTemporal(agrupado, agrupadoComparacion, DASHBOARD_SUPERVISION_CONFIG.inicioCobertura)
    : coberturaTemporal(periodo, comparacion, DASHBOARD_SUPERVISION_CONFIG.inicioCobertura);
  if (temporal.comparable &&
    (integridad.informesSinAmbitoPeriodo || integridad.informesSinAmbitoComparacion)) {
    temporal.comparable = false;
    temporal.mensaje = "Comparación no disponible: hay informes sin Congregación identificada pendientes de conciliación.";
  }

  const informesPorAmbito = new Map<string, consultas.FilaInforme[]>();
  for (const informe of informes) {
    if (informe.periodo < DASHBOARD_SUPERVISION_CONFIG.inicioCobertura) continue;
    const clave = `${informe.tipo_congregacion}-${informe.congregacion_id}`;
    const lista = informesPorAmbito.get(clave) ?? [];
    lista.push(informe);
    informesPorAmbito.set(clave, lista);
  }

  const informesPorUnidad = new Map<string, Map<string, consultas.FilaInforme[]>>();
  for (const unidad of unidades) {
    const porPeriodo = new Map<string, consultas.FilaInforme[]>();
    for (const informe of informesPorAmbito.get(unidad.clave) ?? []) {
      const p = periodoDesdeFecha(informe.periodo);
      if (!p) continue;
      const clave = clavePeriodo(p);
      porPeriodo.set(clave, [...(porPeriodo.get(clave) ?? []), informe]);
    }
    informesPorUnidad.set(unidad.clave, porPeriodo);
  }

  const { metricas, asuntos, metasCumplidas, actividades } = await construirMetricas(informes.map((i) => i.id));

  const ds: Dataset = {
    filtros,
    periodo,
    comparacion,
    esAgrupado,
    agrupado,
    agrupadoComparacion,
    trimestres: agrupado.trimestres,
    trimestresComparacion: agrupadoComparacion.trimestres,
    trimestresEntrega,
    sinAmbitoPorTrimestre,
    historico,
    unidades,
    usuarios: new Map(usuarios.map((u) => [u.id, u])),
    informesPorUnidad,
    metricas,
    asuntos,
    metasCumplidas,
    alertasPorUnidad: new Map(),
    categoriasEspirituales: catalogo.categoriasEspirituales,
    actividades,
    contexto: {
      filtros,
      periodo: periodoContextoDTO(agrupado),
      periodoComparacion: periodoContextoDTO(agrupadoComparacion),
      descripcionComparacion: descripcionComparacionAgrupada(filtros.comparacion, agrupadoComparacion),
      generadoEn: new Date().toISOString(),
      integridad,
      coberturaTemporal: temporal,
    },
  };

  for (const unidad of unidades) {
    ds.alertasPorUnidad.set(unidad.clave, calcularAlertasUnidad(ds, unidad));
  }

  return ds;
};

const obtenerDataset = (filtros: FiltrosDashboard) =>
  conCache(`dataset:${JSON.stringify(filtros)}`, () => construirDataset(filtros));

/** Convierte los parámetros HTTP en filtros validados (lanza ErrorDashboard si no son válidos). */
export const leerFiltros = (query: Record<string, unknown>): FiltrosDashboard => {
  const resultado = parsearFiltros(query, periodoActivo());
  if (!resultado.ok) throw new ErrorDashboard(resultado.msg);
  return resultado.valor;
};

export const obtenerListadoInformes = async (
  filtros: FiltrosDashboard,
  consulta: { busqueda?: string; pagina?: number; porPagina?: number },
) => {
  const catalogo = await obtenerCatalogo();
  const jerarquia = validarJerarquia(filtros, catalogo);
  if (jerarquia) throw new ErrorDashboard(jerarquia);
  const unidades = unidadesEnAlcance(filtros, catalogo).filter(
    (unidad) => filtros.campo_id === null || unidad.ref.tipo === "CAMPO",
  );
  const usuarios = [...new Set(unidades.flatMap((unidad) => unidad.obreros))];
  const agrupado = periodoAgrupado(filtros, filtros.agrupacion ?? "TRIMESTRE");
  const resultado = await consultas.obtenerListadoInformes(
    fechaInicioAgrupado(agrupado),
    fechaFinExclusivaAgrupado(agrupado),
    consulta.busqueda ?? "",
    consulta.pagina ?? 1,
    Math.min(
      consulta.porPagina ?? DASHBOARD_SUPERVISION_CONFIG.paginacion.porPaginaDefecto,
      DASHBOARD_SUPERVISION_CONFIG.paginacion.porPaginaMaximo,
    ),
    usuarios,
    filtros.incluirPruebas === true,
  );
  const unidadesPorClave = new Map(
    unidades.map((unidad) => [`${unidad.ref.tipo}:${unidad.ref.id}`, unidad.ref]),
  );
  return {
    ...resultado,
    informes: resultado.informes.map((informe) => {
      const {
        tipo_congregacion, congregacion_id,
        nombre_pais, nombre_congregacion, nombre_campo,
        ...datos
      } = informe;
      const unidad = unidadesPorClave.get(`${tipo_congregacion}:${congregacion_id}`);
      const usarActual = informe.estado === "Abierto" && unidad !== undefined;
      const tieneAmbito = tipo_congregacion === "PAIS" ||
        tipo_congregacion === "CONGREGACION" || tipo_congregacion === "CAMPO";
      return {
        ...datos,
        pais: tieneAmbito ? (usarActual ? unidad.pais : nombre_pais ?? null) : null,
        ciudad: tipo_congregacion === "CONGREGACION" || tipo_congregacion === "CAMPO"
          ? (usarActual ? unidad.congregacion : nombre_congregacion ?? null)
          : null,
        campo: tipo_congregacion === "CAMPO"
          ? (usarActual ? unidad.nombre : nombre_campo ?? null)
          : null,
      };
    }),
  };
};

/* ------------------------------------------------------------------ */
/* Cálculos compartidos                                                */
/* ------------------------------------------------------------------ */

/** Compara las mismas unidades con informes cerrados y datos de la métrica en ambos periodos. */
const conjuntosComparables = (
  ds: Dataset,
  unidades: Unidad[],
  extraer?: (agregado: AgregadoMetricas) => number | null,
) => {
  const actuales: consultas.FilaInforme[] = [];
  const anteriores: consultas.FilaInforme[] = [];
  let unidadesComparadas = 0;

  if (!ds.contexto.coberturaTemporal.comparable) {
    return { actual: crearAgregado(), anterior: crearAgregado(), unidadesComparadas };
  }
  for (const unidad of unidades) {
    // En SEMESTRE y ANIO la unidad debe tener informe cerrado en cada trimestre de ambos periodos.
    const actual = cerradosCompletos(ds, unidad, ds.trimestres) ?? [];
    const anterior = cerradosCompletos(ds, unidad, ds.trimestresComparacion) ?? [];
    if (actual.length && anterior.length) {
      if (extraer && (extraer(agregadoDeInformes(ds, actual)) === null ||
        extraer(agregadoDeInformes(ds, anterior)) === null)) continue;
      unidadesComparadas++;
      actuales.push(...actual);
      anteriores.push(...anterior);
    }
  }

  return {
    actual: agregadoDeInformes(ds, actuales),
    anterior: agregadoDeInformes(ds, anteriores),
    unidadesComparadas,
  };
};

const informesPeriodo = (ds: Dataset, unidades: Unidad[], periodo: Periodo) =>
  unidades.flatMap((u) => informesDe(ds, u, periodo));

/** Informes de las unidades en todos los trimestres del periodo seleccionado. */
const informesDelPeriodo = (ds: Dataset, unidades: Unidad[]) =>
  unidades.flatMap((u) => informesEn(ds, u, ds.trimestres));

const construirIndicadores = (
  ds: Dataset,
  total: AgregadoMetricas,
  unidades: Unidad[],
): IndicadorDTO[] =>
  INDICADORES.map((indicador) => {
    const { actual, anterior } = conjuntosComparables(ds, unidades, indicador.extraer);
    return {
      clave: indicador.clave,
      etiqueta: indicador.etiqueta,
      grupo: indicador.grupo,
      formato: indicador.formato,
      valorPeriodo: indicador.extraer(total),
      variacion: variacionPeriodo(ds, indicador.extraer(anterior), indicador.extraer(actual)),
    };
  });

const CATEGORIAS_ASISTENCIA: CategoriaActividad[] = [...CATEGORIAS_SERVICIO, "CONSEJERO", "VIGILIA"];

const construirAsistenciaPorServicio = (
  ds: Dataset,
  total: AgregadoMetricas,
  unidades: Unidad[],
): AsistenciaServicioDTO[] => {
  const leer = (ag: AgregadoMetricas, cat: CategoriaActividad) => {
    if (ag.informes <= 0 || ag.secciones.act <= 0) {
      return { cantidad: null, asistencia: null, promedio: null };
    }
    const cantidad = ag.valores[`act.${cat}.cantidad`] ?? 0;
    const asistencia = ag.valores[`act.${cat}.asistencia`] ?? 0;
    return { cantidad, asistencia, promedio: calcularPromedio(asistencia, cantidad) };
  };

  return CATEGORIAS_ASISTENCIA.map((categoria) => {
    const periodo = leer(total, categoria);
    const { actual, anterior } = conjuntosComparables(ds, unidades, (ag) => leer(ag, categoria).promedio);
    return {
      categoria,
      etiqueta: ETIQUETAS_CATEGORIA_ACTIVIDAD[categoria],
      ...periodo,
      variacionPromedio: variacionPeriodo(ds,
        leer(anterior, categoria).promedio,
        leer(actual, categoria).promedio,
      ),
    };
  });
};

const construirSeries = (
  ds: Dataset,
  agregados: AgregadoMetricas[],
  claves: string[] = INDICADORES_TENDENCIA,
): SerieDTO[] =>
  claves
    .map((clave) => INDICADORES_POR_CLAVE.get(clave))
    .filter((i): i is NonNullable<typeof i> => !!i)
    .map((indicador) => ({
      clave: indicador.clave,
      etiqueta: indicador.etiqueta,
      formato: indicador.formato,
      puntos: ds.historico.map((p, i) => ({
        periodo: etiquetaPeriodo(p),
        valor: indicador.extraer(agregados[i]),
      })),
    }));

/** Variación de los indicadores indicados para una unidad (periodo actual vs comparación). */
const variacionesUnidad = (
  ds: Dataset,
  unidad: (typeof ds.unidades)[number],
  claves: string[],
): Record<string, Variacion> => {
  const actual = agregadoCerradoPeriodo(ds, unidad, ds.trimestres);
  const anterior = agregadoCerradoPeriodo(ds, unidad, ds.trimestresComparacion);
  const resultado: Record<string, Variacion> = {};
  for (const clave of claves) {
    const indicador = INDICADORES_POR_CLAVE.get(clave)!;
    resultado[clave] = variacionPeriodo(ds, indicador.extraer(anterior), indicador.extraer(actual));
  }
  return resultado;
};

const INDICADORES_SERVICIO = SERVICIOS_VARIACION.map((s) => s.indicador);

/** Las alertas del dashboard se limitan a las Congregaciones Ciudad. */
const TIPO_UNIDAD_ALERTAS = "CONGREGACION";

const todasLasAlertas = (ds: Dataset) =>
  ordenarAlertas(
    ds.unidades
      .filter((u) => u.ref.tipo === TIPO_UNIDAD_ALERTAS)
      .flatMap((u) => ds.alertasPorUnidad.get(u.clave) ?? []),
  );

/**
 * Estado del informe de las Congregaciones Ciudad, agrupado por país (orden alfabético). En
 * SEMESTRE y ANIO los conteos de entrega son informes (ciudad con obrero × trimestre de entrega);
 * `total` y `sinObrero` siguen contando ciudades.
 */
const construirEntregaPorPais = (ds: Dataset): EntregaPaisDTO[] => {
  const grupos = new Map<string, { pais_id: number | null; pais: string; ciudades: Unidad[] }>();
  for (const unidad of unidadesInformantes(ds.unidades)) {
    const clave = String(unidad.ref.pais_id ?? "sin-pais");
    let grupo = grupos.get(clave);
    if (!grupo) {
      grupo = { pais_id: unidad.ref.pais_id, pais: unidad.ref.pais ?? "Sin país", ciudades: [] };
      grupos.set(clave, grupo);
    }
    grupo.ciudades.push(unidad);
  }

  return [...grupos.values()]
    .map((g) => {
      const conteo = contarEntrega(ds, g.ciudades, ds.trimestresEntrega);
      return {
        pais_id: g.pais_id,
        pais: g.pais,
        total: conteo.ciudades,
        entregados: conteo.entregados,
        enElaboracion: conteo.enElaboracion,
        pendientes: conteo.pendientes,
        sinObrero: conteo.sinObrero,
        porcentajeConInforme: porcentajeEntrega(ds, conteo.entregados + conteo.enElaboracion, conteo.esperados),
        informesEsperados: conteo.esperados,
      };
    })
    .sort((a, b) => a.pais.localeCompare(b.pais, "es"));
};

/* ------------------------------------------------------------------ */
/* API pública del servicio                                            */
/* ------------------------------------------------------------------ */

export const obtenerFiltrosDisponibles = async (): Promise<FiltrosDisponiblesDTO> => {
  const catalogo = await obtenerCatalogo();
  const activo = periodoActivo();
  const anios: number[] = [];
  for (let anio = activo.anio; anio >= Number(DASHBOARD_SUPERVISION_CONFIG.inicioCobertura.slice(0, 4)); anio--) anios.push(anio);

  return {
    periodoActivo: periodoDTO(activo),
    anios,
    trimestres: [1, 2, 3, 4].map((t) => ({ valor: t, etiqueta: `Q${t}` })),
    comparaciones: MODOS_COMPARACION,
    agrupaciones: AGRUPACIONES.map((a) => ({
      valor: a.valor,
      etiqueta: a.etiqueta,
      comparaciones: COMPARACIONES_POR_AGRUPACION[a.valor],
    })),
    semestres: [
      { valor: 1, etiqueta: "S1", trimestres: [1, 2] },
      { valor: 2, etiqueta: "S2", trimestres: [3, 4] },
    ],
    paises: catalogo.listaPaises.map((p) => ({ id: p.id, nombre: p.nombre })),
    congregaciones: catalogo.listaCongregaciones.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      pais_id: c.pais_id,
    })),
    campos: catalogo.listaCampos.map((k) => ({
      id: k.id,
      nombre: k.nombre,
      congregacion_id: k.congregacion_id,
    })),
    umbrales: { ...DASHBOARD_SUPERVISION_CONFIG.umbrales },
    reglasAlertas: {
      trimestresTendencia: DASHBOARD_SUPERVISION_CONFIG.tendencia.periodosConsecutivos,
      trimestresAsuntoRecurrente: DASHBOARD_SUPERVISION_CONFIG.asuntosRecurrentes.trimestresConsecutivos,
      trimestresHistorico: DASHBOARD_SUPERVISION_CONFIG.trimestresHistorico,
    },
  };
};

export const obtenerResumen = async (filtros: FiltrosDashboard): Promise<ResumenDTO> => {
  const ds = await obtenerDataset(filtros);
  const ciudades = unidadesInformantes(ds.unidades);
  const entrega = contarEntrega(ds, ciudades, ds.trimestresEntrega);

  const total = agregadoDeInformes(ds, informesDelPeriodo(ds, ciudades));
  const { unidadesComparadas } = conjuntosComparables(ds, ciudades);
  const alertas = todasLasAlertas(ds);
  const unidadesContadas = ds.unidades.filter(cuentaEnEstadisticas);
  const ciudadesContadas = ciudades.filter(cuentaEnEstadisticas);

  const unSoloPais =
    filtros.pais_id !== null || filtros.congregacion_id !== null || filtros.campo_id !== null;

  return {
    contexto: ds.contexto,
    cobertura: {
      // Los totales no cuentan las Congregaciones Ciudad y Campo sin obrero a cargo;
      // las ciudades sin obrero se informan aparte en `sinObrero`.
      unidades: unidadesContadas.length,
      porTipo: {
        PAIS: unidadesContadas.filter((u) => u.ref.tipo === "PAIS").length,
        CONGREGACION: unidadesContadas.filter((u) => u.ref.tipo === "CONGREGACION").length,
        CAMPO: unidadesContadas.filter((u) => u.ref.tipo === "CAMPO").length,
      },
      conObrero: entrega.conObrero,
      entregados: entrega.entregados,
      enElaboracion: entrega.enElaboracion,
      pendientes: entrega.pendientes,
      sinObrero: entrega.sinObrero,
      porcentajeConInforme: porcentajeEntrega(ds, entrega.entregados + entrega.enElaboracion, entrega.esperados),
      porcentajeEntregado: porcentajeEntrega(ds, entrega.entregados, entrega.esperados),
      informesPeriodo: total.informes,
      unidadesComparadas,
      informesEsperados: entrega.esperados,
      trimestresEntrega: ds.trimestresEntrega.length,
      entregadosManualmente: entrega.entregadosManualmente,
      cerradosAutomaticamente: entrega.cerradosAutomaticamente,
      cerradosSinDato: entrega.cerradosSinDato,
    },
    indicadores: construirIndicadores(ds, total, ciudades),
    asistenciaPorServicio: construirAsistenciaPorServicio(ds, total, ciudades),
    variacionPorServicio: (() => {
      // La distribución por variación cuenta congregaciones: solo las que tienen obrero.
      const porUnidad = ciudadesContadas.map((u) => variacionesUnidad(ds, u, INDICADORES_SERVICIO));
      return SERVICIOS_VARIACION.map((s) => ({
        clave: s.clave,
        etiqueta: s.etiqueta,
        indicador: s.indicador,
        conteo: contarPorGrupo(porUnidad.map((v) => v[s.indicador])),
      }));
    })(),
    entregaPorPais: construirEntregaPorPais(ds),
    actividadesEspiritualesPorCategoria: ds.categoriasEspirituales.map((cat) => {
      const leer = (ag: AgregadoMetricas) =>
        ag.informes > 0 && ag.valores["esp.total"] !== undefined ? ag.valores[`esp.cat.${cat.id}`] ?? 0 : null;
      const { actual, anterior } = conjuntosComparables(ds, ciudades, leer);
      return {
        id: cat.id,
        nombre: cat.nombre,
        valorPeriodo: leer(total),
        variacion: variacionPeriodo(ds, leer(anterior), leer(actual)),
      };
    }),
    actividadEconomica: unSoloPais
      ? {
          disponible: true,
          montoRecaudado: total.informes > 0 ? total.valores["eco.monto"] ?? null : null,
          mensaje: "Monto expresado en la moneda local del país seleccionado.",
        }
      : {
          disponible: false,
          montoRecaudado: null,
          mensaje:
            "Seleccione un país para ver montos: cada país registra en su moneda local y no se suman entre sí.",
        },
    alertas: { total: alertas.length, porTipo: contarPorTipo(alertas) },
  };
};

/**
 * Entrega de informes por trimestre del histórico, sobre las Congregaciones Ciudad con obrero del
 * alcance. Sin cobertura, sin haber comenzado o con informes sin ámbito, los conteos son `null`.
 */
const construirEntregaPorPeriodo = (ds: Dataset, ciudades: Unidad[]): EntregaPeriodoDTO[] =>
  ds.historico.map((p) => {
    const base = { periodo: clavePeriodo(p), etiqueta: etiquetaPeriodo(p), anio: p.anio, trimestre: p.trimestre };
    if (!trimestreCubierto(p) || !trimestreIniciado(p) || sinAmbitoEn(ds, p) > 0) {
      return {
        ...base, esperadas: null, entregados: null, enElaboracion: null, pendientes: null,
        entregadosManualmente: null, cerradosAutomaticamente: null, cerradosSinDato: null,
      };
    }
    const conteo = contarEntrega(ds, ciudades, [p]);
    return {
      ...base,
      esperadas: conteo.esperados,
      entregados: conteo.entregados,
      enElaboracion: conteo.enElaboracion,
      pendientes: conteo.pendientes,
      entregadosManualmente: conteo.entregadosManualmente,
      cerradosAutomaticamente: conteo.cerradosAutomaticamente,
      cerradosSinDato: conteo.cerradosSinDato,
    };
  });

export const obtenerTendencias = async (filtros: FiltrosDashboard): Promise<TendenciasDTO> => {
  const ds = await obtenerDataset(filtros);
  const ciudades = unidadesInformantes(ds.unidades);
  const agregados = ds.historico.map((p) =>
    agregadoDeInformes(ds, informesPeriodo(ds, ciudades, p)),
  );
  const ids = new Set(ds.historico.flatMap((p) => informesPeriodo(ds, ciudades, p)).map((i) => i.id));
  const porMes = new Map<string, { cantidad: number; asistencia: number }>();
  for (const actividad of ds.actividades) {
    if (!ids.has(actividad.informe_id) ||
      !CATEGORIAS_SERVICIO.includes(clasificarActividad(actividad.nombre, actividad.diaSemana))) continue;
    const total = porMes.get(actividad.mes) ?? { cantidad: 0, asistencia: 0 };
    total.cantidad += actividad.cantidad;
    total.asistencia += actividad.asistencia;
    porMes.set(actividad.mes, total);
  }
  const meses: string[] = [];
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" }).slice(0, 7);
  const fin = fechaFinExclusivaPeriodo(ds.periodo).slice(0, 7);
  const inicioHistorico = fechaInicioPeriodo(ds.historico[0] ?? ds.periodo);
  const inicio = inicioHistorico < DASHBOARD_SUPERVISION_CONFIG.inicioCobertura
    ? DASHBOARD_SUPERVISION_CONFIG.inicioCobertura : inicioHistorico;
  for (let fecha = inicio; fecha.slice(0, 7) < fin && fecha.slice(0, 7) <= hoy;) {
    meses.push(fecha.slice(0, 7));
    const siguiente = new Date(`${fecha}T12:00:00Z`);
    siguiente.setUTCMonth(siguiente.getUTCMonth() + 1);
    fecha = siguiente.toISOString().slice(0, 10);
  }

  return {
    contexto: ds.contexto,
    periodos: ds.historico.map(periodoDTO),
    informesPorPeriodo: ds.historico.map((p, i) => ({
      periodo: etiquetaPeriodo(p),
      valor: agregados[i].informes,
    })),
    series: construirSeries(ds, agregados),
    entregaPorPeriodo: construirEntregaPorPeriodo(ds, ciudades),
    seriesMensuales: [
      { clave: "asistenciaMensual", etiqueta: "Asistencia acumulada a servicios (no personas únicas)", formato: "ENTERO",
        puntos: meses.map((mes) => ({ periodo: mes, valor: porMes.get(mes)?.asistencia ?? null })) },
      { clave: "serviciosMensuales", etiqueta: "Servicios registrados por mes", formato: "ENTERO",
        puntos: meses.map((mes) => ({ periodo: mes, valor: porMes.get(mes)?.cantidad ?? null })) },
      { clave: "promedioMensual", etiqueta: "Promedio de asistencia por servicio", formato: "DECIMAL",
        puntos: meses.map((mes) => ({ periodo: mes, valor: porMes.has(mes)
          ? calcularPromedio(porMes.get(mes)!.asistencia, porMes.get(mes)!.cantidad) : null })) },
    ],
  };
};

export const obtenerAlertas = async (
  filtros: FiltrosDashboard,
  opciones: { tipo?: string; nivel?: string } = {},
): Promise<AlertasDTO> => {
  const ds = await obtenerDataset(filtros);
  const todas = todasLasAlertas(ds);
  const alertas = todas.filter(
    (a) => (!opciones.tipo || a.tipo === opciones.tipo) && (!opciones.nivel || a.nivel === opciones.nivel),
  );
  return { contexto: ds.contexto, total: alertas.length, porTipo: contarPorTipo(todas), alertas };
};

const INDICADORES_TABLA = [
  "asistenciaGeneral",
  "visitasTotales",
  "actividadesEspirituales",
  ...INDICADORES_SERVICIO,
];

const ORDENES: OrdenUnidades[] = [
  "NOMBRE",
  "PAIS",
  "CONGREGACION",
  "MAYOR_INCREMENTO",
  "MAYOR_DISMINUCION",
  "MAS_ALERTAS",
];

export interface OpcionesUnidades {
  busqueda?: string;
  tipo?: string;
  estado?: string;
  orden?: string;
  /** Clave de servicio (general, martes, jueves, domingo, otros). */
  servicio?: string;
  /** Grupo de variación (tendencia, DISMINUYO, AUMENTO o SIN_COMPARACION). Requiere `servicio`. */
  variacion?: string;
  pagina?: number;
  porPagina?: number;
}

export const obtenerUnidades = async (
  filtros: FiltrosDashboard,
  opciones: OpcionesUnidades = {},
): Promise<UnidadesDTO> => {
  const ds = await obtenerDataset(filtros);
  const busqueda = normalizarTexto(opciones.busqueda);
  const servicio = servicioVariacion(opciones.servicio);
  const grupos = servicio ? gruposDeFiltro(opciones.variacion) : null;
  const indicadorOrden = servicio?.indicador ?? "asistenciaGeneral";

  let filas: UnidadFilaDTO[] = ds.unidades.map((unidad) => ({
    unidad: unidad.ref,
    obreros: nombreObreros(unidad, ds.usuarios),
    obrerosIds: [...unidad.obreros],
    estadoEntrega: estadoUnidad(ds, unidad),
    informes: agregadoDeInformes(ds, informesEn(ds, unidad, ds.trimestres)).informes,
    indicadores: variacionesUnidad(ds, unidad, INDICADORES_TABLA),
    alertas: ds.alertasPorUnidad.get(unidad.clave)?.length ?? 0,
  }));

  // Las Congregaciones Ciudad y Campo sin obrero no aparecen en la tabla, salvo que se pida
  // expresamente ese estado para consultarlas.
  const pideSinObrero = opciones.estado === "SIN_OBRERO";
  filas = filas.filter(
    (f) =>
      (pideSinObrero || f.unidad.tipo === "PAIS" || f.obrerosIds.length > 0) &&
      (!opciones.tipo || f.unidad.tipo === opciones.tipo) &&
      (!opciones.estado || f.estadoEntrega === opciones.estado) &&
      (!grupos || grupos.includes(grupoDeVariacion(f.indicadores[servicio!.indicador]))) &&
      (!busqueda ||
        normalizarTexto(
          [f.unidad.nombre, f.unidad.pais, f.unidad.congregacion, ...f.obreros].join(" "),
        ).includes(busqueda)),
  );

  const orden: OrdenUnidades = ORDENES.includes(opciones.orden as OrdenUnidades)
    ? (opciones.orden as OrdenUnidades)
    : "NOMBRE";
  const texto = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "", "es");
  const porcentaje = (f: UnidadFilaDTO) => f.indicadores[indicadorOrden]?.porcentaje ?? null;
  const porNombre = (a: UnidadFilaDTO, b: UnidadFilaDTO) => texto(a.unidad.nombre, b.unidad.nombre);

  filas.sort((a, b) => {
    switch (orden) {
      case "PAIS":
        return texto(a.unidad.pais, b.unidad.pais) || porNombre(a, b);
      case "CONGREGACION":
        return texto(a.unidad.congregacion, b.unidad.congregacion) || a.unidad.tipo.localeCompare(b.unidad.tipo) || porNombre(a, b);
      case "MAYOR_INCREMENTO":
      case "MAYOR_DISMINUCION": {
        const pa = porcentaje(a);
        const pb = porcentaje(b);
        if (pa === null && pb === null) return porNombre(a, b);
        if (pa === null) return 1;
        if (pb === null) return -1;
        return (orden === "MAYOR_INCREMENTO" ? pb - pa : pa - pb) || porNombre(a, b);
      }
      case "MAS_ALERTAS":
        return b.alertas - a.alertas || porNombre(a, b);
      default:
        return porNombre(a, b);
    }
  });

  const { porPaginaDefecto, porPaginaMaximo } = DASHBOARD_SUPERVISION_CONFIG.paginacion;
  const porPagina = Math.min(
    Math.max(1, Math.floor(opciones.porPagina || porPaginaDefecto)),
    porPaginaMaximo,
  );
  const totalPaginas = Math.max(1, Math.ceil(filas.length / porPagina));
  const pagina = Math.min(Math.max(1, Math.floor(opciones.pagina || 1)), totalPaginas);

  return {
    contexto: ds.contexto,
    pagina,
    porPagina,
    total: filas.length,
    totalPaginas,
    unidades: filas.slice((pagina - 1) * porPagina, pagina * porPagina),
  };
};

export const obtenerDetalleUnidad = async (
  filtros: FiltrosDashboard,
  tipo: string,
  id: number,
): Promise<DetalleUnidadDTO> => {
  if (tipo !== "PAIS" && tipo !== "CONGREGACION" && tipo !== "CAMPO") {
    throw new ErrorDashboard("El tipo debe ser PAIS, CONGREGACION o CAMPO.");
  }
  if (!Number.isInteger(id) || id <= 0) {
    throw new ErrorDashboard("El identificador de la unidad no es válido.");
  }

  const catalogo = await obtenerCatalogo();
  const existe =
    tipo === "CAMPO"
      ? catalogo.campos.has(id)
      : tipo === "PAIS"
        ? catalogo.paises.has(id)
        : catalogo.congregaciones.has(id);
  if (!existe) throw new ErrorDashboard("La congregación solicitada no existe o está inactiva.", 404);

  const alcance: FiltrosDashboard = {
    ...filtros,
    pais_id: tipo === "PAIS" ? id : null,
    congregacion_id: tipo === "CONGREGACION" ? id : null,
    campo_id: tipo === "CAMPO" ? id : null,
  };
  const ds = await obtenerDataset(alcance);
  const unidad = ds.unidades.find((u) => u.clave === `${tipo as TipoUnidad}-${id}`);
  if (!unidad) throw new ErrorDashboard("La unidad solicitada no existe o está inactiva.", 404);

  const ciudades = tipo === "CONGREGACION" ? [unidad] : ciudadesDelDetalle(ds.unidades, tipo, id);
  const informesDeCiudades = (periodo: Periodo) => {
    const informes = new Map<number, consultas.FilaInforme>();
    for (const ciudad of ciudades) {
      for (const informe of informesDe(ds, ciudad, periodo)) informes.set(informe.id, informe);
    }
    return [...informes.values()];
  };
  const informesActuales = [...new Map(
    ds.trimestres.flatMap((p) => informesDeCiudades(p)).map((i) => [i.id, i] as const),
  ).values()];
  const total = agregadoDeInformes(ds, informesActuales);
  const idsActuales = [...new Set(informesActuales.map((i) => i.id))];

  const [logros, metas] = await Promise.all([
    consultas.obtenerLogros(idsActuales),
    consultas.obtenerMetas(idsActuales),
  ]);

  const alertas = ordenarAlertas(
    ciudades.flatMap((ciudad) => ds.alertasPorUnidad.get(ciudad.clave) ?? []),
  );
  const recurrentes = new Set(
    alertas
      .filter((a) => a.tipo === "ASUNTO_RECURRENTE" && a.detalle.asunto)
      .map((a) => normalizarTexto(a.detalle.asunto)),
  );

  const informesHistorico = ds.historico
    .flatMap((p) => informesDeCiudades(p))
    .sort((a, b) => b.periodo.localeCompare(a.periodo) || b.id - a.id);
  const estados = ciudades.map((ciudad) => estadoUnidad(ds, ciudad));
  const contarEstado = (estado: EstadoEntrega) => estados.filter((valor) => valor === estado).length;
  const entregaAgregada =
    tipo === "CONGREGACION"
      ? undefined
      : {
          ciudades: ciudades.length,
          entregados: contarEstado("ENTREGADO"),
          enElaboracion: contarEstado("EN_ELABORACION"),
          pendientes: contarEstado("PENDIENTE"),
          sinObrero: contarEstado("SIN_OBRERO"),
        };

  return {
    contexto: ds.contexto,
    unidad: unidad.ref,
    obreros: [...new Set(ciudades.flatMap((ciudad) => ciudad.obreros))].map((idObrero) => ({
      id: idObrero,
      nombre: ds.usuarios.get(idObrero)?.nombre || `Usuario ${idObrero}`,
      email: ds.usuarios.get(idObrero)?.email ?? null,
    })),
    estadoEntrega: entregaAgregada ? null : estadoUnidad(ds, unidad),
    entregaAgregada,
    informes: informesHistorico.map((i) => ({
      id: i.id,
      periodo: etiquetaPeriodo(periodoDesdeFecha(i.periodo) as Periodo),
      estado: i.estado,
      obrero: ds.usuarios.get(i.usuario_id)?.nombre || `Usuario ${i.usuario_id}`,
      creado: i.createdAt,
    })),
    indicadores: construirIndicadores(ds, total, ciudades),
    asistenciaPorServicio: construirAsistenciaPorServicio(ds, total, ciudades),
    historico: {
      periodos: ds.historico.map(periodoDTO),
      series: construirSeries(
        ds,
        ds.historico.map((p) => agregadoDeInformes(ds, informesDeCiudades(p))),
      ),
    },
    logros,
    metas,
    asuntosPendientes: idsActuales
      .flatMap((idInforme) => ds.asuntos.get(idInforme) ?? [])
      .map((a) => ({
        asunto: a.asunto,
        tipoAsunto: a.tipoAsunto,
        responsable: a.responsable,
        recurrente: recurrentes.has(normalizarTexto(a.asunto)),
      })),
    alertas,
  };
};

/* ------------------------------------------------------------------ */
/* Estado de las congregaciones                                        */
/* ------------------------------------------------------------------ */

export interface OpcionesEstadoCongregaciones {
  busqueda?: string;
  /** ATENCION | FAVORABLE | TODAS (por defecto). */
  solo?: string;
  /** Clave de observación (ver `CLAVES_OBSERVACION`). */
  tipo?: string;
  pagina?: number;
  porPagina?: number;
}

const FILTROS_SOLO: FiltroSoloObservaciones[] = ["ATENCION", "FAVORABLE", "TODAS"];

/** Observaciones de una Congregación Ciudad, a partir del dataset en caché. */
const observacionesUnidad = (ds: Dataset, unidad: Unidad): ObservacionesCongregacion => {
  // Asuntos resueltos: siempre respecto al trimestre inmediatamente anterior, con ambos
  // informes cerrados. Los informes previos al inicio de cobertura no están en el dataset.
  const asuntosCerrados = (periodo: Periodo) => {
    const cerrados = informesDe(ds, unidad, periodo).filter((i) => i.estado === "Cerrado");
    return cerrados.length
      ? cerrados.flatMap((i) => (ds.asuntos.get(i.id) ?? []).map((a) => a.asunto))
      : null;
  };
  const delTrimestre = (periodo: Periodo, alertas: AlertaDTO[], sinAmbitoPeriodo: boolean) => {
    const informesActuales = informesDe(ds, unidad, periodo);
    return calcularObservaciones({
      periodo,
      sinCobertura: ds.contexto.coberturaTemporal.sinCobertura,
      sinAmbitoPeriodo,
      alertas,
      informes: informesActuales.map((i) => ({
        estado: i.estado,
        fecha_cierre: i.fecha_cierre ?? null,
        usuario_cierre_id: i.usuario_cierre_id ?? null,
      })),
      cerrado: agregadoCerrado(ds, unidad, periodo),
      metasCumplidas: informesActuales.flatMap((i) => ds.metasCumplidas.get(i.id) ?? []),
      asuntosAnterior: asuntosCerrados(periodoAnterior(periodo)),
      asuntosActual: asuntosCerrados(periodo),
    });
  };
  const alertas = ds.alertasPorUnidad.get(unidad.clave) ?? [];
  if (!ds.esAgrupado) {
    return delTrimestre(ds.periodo, alertas, ds.contexto.integridad.informesSinAmbitoPeriodo > 0);
  }

  // SEMESTRE y ANIO: los hechos del informe (entrega, secciones, metas, asuntos) se observan en
  // cada trimestre de entrega con su etiqueta; las alertas del periodo se añaden una sola vez.
  if (ds.contexto.coberturaTemporal.sinCobertura) return { favorables: [], atencion: [] };
  return combinarObservaciones([
    ...ds.trimestresEntrega.map((p) => delTrimestre(p, [], sinAmbitoEn(ds, p) > 0)),
    calcularObservaciones({
      periodo: ds.periodo,
      sinCobertura: false,
      // Solo interesan las alertas: sin informes ni agregado no se afirma ningún hecho.
      sinAmbitoPeriodo: true,
      alertas,
      informes: [],
      cerrado: crearAgregado(),
      metasCumplidas: [],
      asuntosAnterior: null,
      asuntosActual: null,
    }),
  ]);
};

/**
 * «Estado de las congregaciones»: aspectos favorables y puntos de atención de cada Congregación
 * Ciudad del alcance, sin calificarlas ni compararlas entre sí. Las congregaciones sin obrero no
 * se incluyen. `resumenPorPais` y `totales` cubren todo el alcance filtrado; `unidades` es la
 * página que cumple `busqueda`, `solo` y `tipo`.
 */
export const obtenerEstadoCongregaciones = async (
  filtros: FiltrosDashboard,
  opciones: OpcionesEstadoCongregaciones = {},
): Promise<EstadoCongregacionesDTO> => {
  const solo = (opciones.solo ? opciones.solo.toUpperCase() : "TODAS") as FiltroSoloObservaciones;
  if (!FILTROS_SOLO.includes(solo)) {
    throw new ErrorDashboard("El parámetro solo debe ser ATENCION, FAVORABLE o TODAS.");
  }
  const tipo = opciones.tipo ? opciones.tipo.toUpperCase() : undefined;
  if (tipo !== undefined && !esClaveObservacion(tipo)) {
    throw new ErrorDashboard("El tipo de observación no es válido.");
  }

  const ds = await obtenerDataset(filtros);
  const texto = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "", "es");
  const congregaciones = unidadesInformantes(ds.unidades)
    .filter(cuentaEnEstadisticas)
    .sort((a, b) => texto(a.ref.pais, b.ref.pais) || texto(a.ref.nombre, b.ref.nombre));

  const totales = crearConteo();
  const paises = new Map<string, EstadoCongregacionesPaisDTO>();
  const filas: EstadoCongregacionDTO[] = congregaciones.map((unidad) => {
    const obs = observacionesUnidad(ds, unidad);
    sumarAlConteo(totales, obs);
    const clavePais = String(unidad.ref.pais_id ?? "sin-pais");
    let pais = paises.get(clavePais);
    if (!pais) {
      pais = { pais_id: unidad.ref.pais_id, pais: unidad.ref.pais ?? "Sin país", ...crearConteo() };
      paises.set(clavePais, pais);
    }
    sumarAlConteo(pais, obs);
    return {
      unidad: unidad.ref,
      obreros: nombreObreros(unidad, ds.usuarios),
      obrerosIds: [...unidad.obreros],
      estadoEntrega: estadoUnidad(ds, unidad),
      favorables: obs.favorables,
      atencion: obs.atencion,
    };
  });

  const busqueda = normalizarTexto(opciones.busqueda);
  const filtradas = filas.filter(
    (f) =>
      (solo !== "ATENCION" || f.atencion.length > 0) &&
      (solo !== "FAVORABLE" || f.favorables.length > 0) &&
      (!tipo || [...f.atencion, ...f.favorables].some((o) => o.clave === tipo)) &&
      (!busqueda ||
        normalizarTexto([f.unidad.nombre, f.unidad.pais, ...f.obreros].join(" ")).includes(busqueda)),
  );

  const { porPaginaDefecto, porPaginaMaximo } = DASHBOARD_SUPERVISION_CONFIG.paginacion;
  const porPagina = Math.min(
    Math.max(1, Math.floor(opciones.porPagina || porPaginaDefecto)),
    porPaginaMaximo,
  );
  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / porPagina));
  const pagina = Math.min(Math.max(1, Math.floor(opciones.pagina || 1)), totalPaginas);

  return {
    contexto: ds.contexto,
    total: filtradas.length,
    pagina,
    porPagina,
    totalPaginas,
    unidades: filtradas.slice((pagina - 1) * porPagina, pagina * porPagina),
    resumenPorPais: [...paises.values()].sort((a, b) => a.pais.localeCompare(b.pais, "es")),
    totales,
  };
};

/** Vacía la caché (útil tras cambios masivos de datos). */
export const limpiarCacheDashboard = () => cache.clear();
