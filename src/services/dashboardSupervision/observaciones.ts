import { obtenerFechaCierreInforme } from "../../helpers/periodoInforme";
import {
  AlertaDTO,
  ClaveObservacion,
  ClaveObservacionAtencion,
  ClaveObservacionFavorable,
  ConteoEstadoCongregacionesDTO,
  ObservacionDTO,
} from "../../types/dashboardSupervision.dto";
import { SECCIONES_ESPERADAS } from "./alertas";
import { normalizarTexto } from "./clasificacion";
import { AgregadoMetricas } from "./metricas";
import { etiquetaPeriodo, fechaInicioPeriodo, Periodo } from "./periodos";

/**
 * Observaciones del «Estado de las congregaciones». Cada una compara a la Congregación Ciudad
 * solo consigo misma (su informe anterior, sus propias alertas) o con un hecho (la fecha límite
 * del periodo, las secciones esperadas). No hay puntajes, calificaciones ni comparación entre
 * congregaciones. Si un hecho no se puede afirmar con los datos disponibles, no se afirma.
 */

/** Orden de presentación de los puntos de atención. */
export const CLAVES_ATENCION: ClaveObservacionAtencion[] = [
  "INFORME_PENDIENTE",
  "CERRADO_AUTOMATICAMENTE",
  "SECCIONES_SIN_REGISTROS",
  "TENDENCIA_DISMINUCION",
  "DISMINUCION",
  "ASUNTO_RECURRENTE",
];

/** Orden de presentación de los aspectos favorables. */
export const CLAVES_FAVORABLES: ClaveObservacionFavorable[] = [
  "ENTREGA_A_TIEMPO",
  "SECCIONES_COMPLETAS",
  "METAS_CUMPLIDAS",
  "ASUNTOS_RESUELTOS",
  "TENDENCIA_CRECIMIENTO",
  "INCREMENTO",
];

export const CLAVES_OBSERVACION: ClaveObservacion[] = [...CLAVES_ATENCION, ...CLAVES_FAVORABLES];

export const esClaveObservacion = (valor: unknown): valor is ClaveObservacion =>
  CLAVES_OBSERVACION.includes(valor as ClaveObservacion);

/** Inicio del trimestre a las 00:00 de Bogotá (UTC−5, sin horario de verano). */
const inicioPeriodoUTC = (periodo: Periodo) => new Date(`${fechaInicioPeriodo(periodo)}T05:00:00Z`);

/** "5 de octubre de 2026" en la fecha local de Bogotá. */
export const formatearFecha = (fecha: Date) =>
  fecha.toLocaleDateString("es-CO", {
    timeZone: "America/Bogota",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

const fechaValida = (valor: string | null | undefined): Date | null => {
  if (!valor) return null;
  const fecha = new Date(valor);
  return Number.isFinite(fecha.getTime()) ? fecha : null;
};

export interface InformeObservado {
  estado: string;
  /** ISO 8601 UTC. */
  fecha_cierre: string | null;
  usuario_cierre_id: number | null;
}

export interface DatosObservaciones {
  periodo: Periodo;
  /** El periodo seleccionado es anterior al inicio de cobertura: no se afirma nada. */
  sinCobertura: boolean;
  /** Hay informes sin congregación identificada en el periodo (`contexto.integridad`). */
  sinAmbitoPeriodo: boolean;
  /** Alertas ya calculadas para la congregación (`alertasPorUnidad`). */
  alertas: AlertaDTO[];
  /** Informes de la congregación en el periodo seleccionado. */
  informes: InformeObservado[];
  /** Agregado de los informes cerrados de un trimestre terminado y cubierto (`agregadoCerrado`). */
  cerrado: AgregadoMetricas;
  /** Fechas de cumplimiento (ISO 8601 UTC) de las metas cumplidas de los informes del periodo. */
  metasCumplidas: string[];
  /**
   * Asuntos pendientes del trimestre inmediatamente anterior y del actual. `null` si el informe
   * de ese trimestre no existe o no está cerrado.
   */
  asuntosAnterior: string[] | null;
  asuntosActual: string[] | null;
}

export interface ObservacionesCongregacion {
  favorables: ObservacionDTO<ClaveObservacionFavorable>[];
  atencion: ObservacionDTO<ClaveObservacionAtencion>[];
}

const plural = (n: number, singular: string, varios: string) => (n === 1 ? singular : varios);

/** Asuntos del trimestre anterior (texto normalizado) que ya no figuran en el actual. */
export const contarAsuntosResueltos = (anterior: string[], actual: string[]): number => {
  const actuales = new Set(actual.map(normalizarTexto).filter(Boolean));
  const previos = new Set(anterior.map(normalizarTexto).filter(Boolean));
  let resueltos = 0;
  for (const asunto of previos) if (!actuales.has(asunto)) resueltos++;
  return resueltos;
};

export const calcularObservaciones = (datos: DatosObservaciones): ObservacionesCongregacion => {
  const favorables: ObservacionDTO<ClaveObservacionFavorable>[] = [];
  const atencion: ObservacionDTO<ClaveObservacionAtencion>[] = [];
  if (datos.sinCobertura) return { favorables, atencion };

  const etiqueta = etiquetaPeriodo(datos.periodo);
  const limite = obtenerFechaCierreInforme(datos.periodo.trimestre, datos.periodo.anio);
  const textoLimite = formatearFecha(limite);
  const cerrado = datos.informes.find((i) => i.estado === "Cerrado");
  const fechaCierre = fechaValida(cerrado?.fecha_cierre);

  // Alertas de nivel ATENCION (SIN_OBRERO no aplica: esas congregaciones no se listan).
  for (const alerta of datos.alertas) {
    if (alerta.nivel !== "ATENCION" || alerta.tipo === "SIN_OBRERO") continue;
    atencion.push({ clave: alerta.tipo as ClaveObservacionAtencion, mensaje: alerta.mensaje });
  }

  if (cerrado && fechaCierre) {
    if (cerrado.usuario_cierre_id !== null && fechaCierre < limite) {
      favorables.push({
        clave: "ENTREGA_A_TIEMPO",
        mensaje: `El informe de ${etiqueta} se entregó el ${formatearFecha(fechaCierre)}, antes del vencimiento del plazo (${textoLimite}).`,
      });
    } else if (cerrado.usuario_cierre_id === null && fechaCierre >= limite) {
      // Solo el sistema cierra sin usuario, y únicamente al vencer el plazo.
      atencion.push({
        clave: "CERRADO_AUTOMATICAMENTE",
        mensaje: `El informe de ${etiqueta} se cerró automáticamente al vencer el plazo (${textoLimite}); no se registró una entrega manual.`,
      });
    }
  }

  // Mismas condiciones que SECCIONES_SIN_REGISTROS: informe cerrado de un trimestre terminado
  // y sin informes sin ámbito en el periodo.
  if (
    !datos.sinAmbitoPeriodo &&
    datos.cerrado.informes > 0 &&
    !datos.alertas.some((a) => a.tipo === "SECCIONES_SIN_REGISTROS") &&
    SECCIONES_ESPERADAS.every((s) => !s.sinRegistros(datos.cerrado))
  ) {
    const secciones = SECCIONES_ESPERADAS.map((s) => s.etiqueta);
    favorables.push({
      clave: "SECCIONES_COMPLETAS",
      mensaje: `El informe de ${etiqueta} se cerró con registros en todas las secciones esperadas (${secciones.slice(0, -1).join(", ")} y ${secciones[secciones.length - 1]}).`,
    });
  }

  const inicio = inicioPeriodoUTC(datos.periodo);
  const metas = datos.metasCumplidas
    .map(fechaValida)
    .filter((fecha): fecha is Date => fecha !== null && fecha >= inicio && fecha < limite).length;
  if (metas > 0) {
    favorables.push({
      clave: "METAS_CUMPLIDAS",
      mensaje: `${plural(metas, "Se registró", "Se registraron")} ${metas} ${plural(metas, "meta cumplida", "metas cumplidas")} en el informe de ${etiqueta}.`,
    });
  }

  if (datos.asuntosAnterior && datos.asuntosActual) {
    const resueltos = contarAsuntosResueltos(datos.asuntosAnterior, datos.asuntosActual);
    if (resueltos > 0) {
      favorables.push({
        clave: "ASUNTOS_RESUELTOS",
        mensaje: `${resueltos} ${plural(resueltos, "asunto pendiente", "asuntos pendientes")} del informe del trimestre anterior ya no ${plural(resueltos, "figura", "figuran")} en el informe de ${etiqueta}.`,
      });
    }
  }

  for (const alerta of datos.alertas) {
    if (alerta.nivel !== "INFORMATIVA") continue;
    favorables.push({ clave: alerta.tipo as ClaveObservacionFavorable, mensaje: alerta.mensaje });
  }

  const orden = <C extends ClaveObservacion>(claves: C[]) =>
    (a: ObservacionDTO<C>, b: ObservacionDTO<C>) => claves.indexOf(a.clave) - claves.indexOf(b.clave);
  return {
    favorables: favorables.sort(orden(CLAVES_FAVORABLES)),
    atencion: atencion.sort(orden(CLAVES_ATENCION)),
  };
};

/**
 * Une las observaciones de varios cálculos (en SEMESTRE y ANIO, uno por trimestre del periodo más
 * el de las alertas del periodo) conservando el orden de presentación de cada lista.
 */
export const combinarObservaciones = (lista: ObservacionesCongregacion[]): ObservacionesCongregacion => {
  const orden = <C extends ClaveObservacion>(claves: C[]) =>
    (a: ObservacionDTO<C>, b: ObservacionDTO<C>) => claves.indexOf(a.clave) - claves.indexOf(b.clave);
  return {
    favorables: lista.flatMap((o) => o.favorables).sort(orden(CLAVES_FAVORABLES)),
    atencion: lista.flatMap((o) => o.atencion).sort(orden(CLAVES_ATENCION)),
  };
};

export const crearConteo = (): ConteoEstadoCongregacionesDTO => ({
  congregaciones: 0,
  conAtencion: 0,
  conFavorables: 0,
  atencionPorTipo: Object.fromEntries(CLAVES_ATENCION.map((c) => [c, 0])) as ConteoEstadoCongregacionesDTO["atencionPorTipo"],
  favorablesPorTipo: Object.fromEntries(CLAVES_FAVORABLES.map((c) => [c, 0])) as ConteoEstadoCongregacionesDTO["favorablesPorTipo"],
});

/** Suma una congregación al conteo (una sola vez por clave). */
export const sumarAlConteo = (conteo: ConteoEstadoCongregacionesDTO, obs: ObservacionesCongregacion) => {
  conteo.congregaciones++;
  if (obs.atencion.length) conteo.conAtencion++;
  if (obs.favorables.length) conteo.conFavorables++;
  for (const clave of new Set(obs.atencion.map((o) => o.clave))) conteo.atencionPorTipo[clave]++;
  for (const clave of new Set(obs.favorables.map((o) => o.clave))) conteo.favorablesPorTipo[clave]++;
};
