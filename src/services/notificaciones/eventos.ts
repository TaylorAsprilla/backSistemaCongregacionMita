import Congregacion from "../../models/congregacion.model";
import Informe from "../../models/informe.model";
import Pais from "../../models/pais.model";
import SolicitudMultimedia from "../../models/solicitudMultimedia.model";
import Usuario from "../../models/usuario.model";
import { ESTADO_INFORME_ENUM } from "../../enum/informe.enum";
import { NOTIFICACIONES_CONFIG } from "../../config/notificaciones.config";
import { DASHBOARD_SUPERVISION_CONFIG } from "../../config/dashboardSupervision.config";
import { obtenerFechaCierreInforme, obtenerPeriodoInformeActivo } from "../../helpers/periodoInforme";
import { leerFiltros, obtenerAlertas } from "../dashboardSupervision.service";
import { crearNotificaciones, crearParaUsuarios, NuevaNotificacion } from "./notificacion.service";
import {
  obtenerAdministradores,
  obtenerAprobadoresDeSolicitante,
  obtenerObrerosPais,
  obtenerResponsablesCongregacion,
  obtenerResponsablesPorCongregacion,
  unicos,
} from "./destinatarios";

/**
 * Emisores de notificaciones por evento. Cada uno:
 *  - solo actúa sobre eventos que existen en la plataforma;
 *  - usa una `claveEvento` estable, de modo que repetirlo no duplica nada;
 *  - nunca lanza (`seguro`): una falla de notificaciones no debe romper el flujo que la origina.
 */

const MS_DIA = 86_400_000;
const ORDINALES = ["primer", "segundo", "tercer", "cuarto"];

export const seguro =
  <A extends unknown[], R>(nombre: string, accion: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R | null> => {
    try {
      return await accion(...args);
    } catch (error) {
      console.error(`[NOTIFICACIONES] Falló "${nombre}":`, error);
      return null;
    }
  };

/** "2026-07-01" -> { anio: 2026, trimestre: 3 } */
export const periodoDeFecha = (periodo: string | Date) => {
  const iso = periodo instanceof Date ? periodo.toISOString().slice(0, 10) : String(periodo).slice(0, 10);
  const [anio, mes] = iso.split("-").map(Number);
  return { anio, trimestre: Math.floor((mes - 1) / 3) + 1, iso };
};

export const nombrePeriodo = (periodo: string | Date) => {
  const { anio, trimestre } = periodoDeFecha(periodo);
  return `${ORDINALES[trimestre - 1]} trimestre de ${anio}`;
};

export const formatearFecha = (fecha: Date) =>
  new Intl.DateTimeFormat("es-CO", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Bogota",
  }).format(fecha);

const fechaCierrePeriodo = (periodo: string | Date) => {
  const { anio, trimestre } = periodoDeFecha(periodo);
  return obtenerFechaCierreInforme(trimestre, anio);
};

// ---------------------------------------------------------------- Informes

/**
 * Solo las Congregaciones Ciudad entregan informes trimestrales a efectos de notificación:
 * no se generan avisos de entrega para Campo (ni para otros tipos).
 */
const esInformeDeCiudad = (informe: any) =>
  informe?.getDataValue("tipo_congregacion") === "CONGREGACION" &&
  // Los informes de práctica nunca generan avisos.
  !informe.getDataValue("es_prueba");

/** Confirmación para quien registra el informe, con la fecha límite real del periodo. */
export const notificarInformeCreado = seguro("informe creado", async (informeId: number) => {
  const informe = await Informe.findByPk(informeId);
  if (!informe || !esInformeDeCiudad(informe)) return 0;

  const periodo = informe.getDataValue("periodo");
  const unidad = informe.getDataValue("nombre_unidad") || "su congregación";
  return crearParaUsuarios([Number(informe.getDataValue("usuario_id"))], {
    tipo: "INFORME_REGISTRADO",
    categoria: "INFORMATIVA",
    titulo: "Informe registrado",
    mensaje: `Registró el informe de ${unidad} del ${nombrePeriodo(periodo)}. Podrá editarlo y entregarlo hasta el ${formatearFecha(fechaCierrePeriodo(periodo))}.`,
    entidadTipo: "INFORME",
    entidadId: informeId,
    urlDestino: `/sistema/ver-informe/${informeId}`,
    claveEvento: `INFORME_REGISTRADO:${informeId}`,
  });
});

/** Cierre (entrega) del informe: confirma a los responsables y avisa al Obrero País del ámbito. */
export const notificarInformeCerrado = seguro(
  "informe cerrado",
  async (informeId: number, cerradoPorUsuarioId: number | null) => {
    const informe = await Informe.findByPk(informeId);
    if (!informe || !esInformeDeCiudad(informe)) return 0;
    if (informe.getDataValue("estado") !== ESTADO_INFORME_ENUM.CERRADO) return 0;

    const congregacion = await obtenerResponsablesCongregacion(Number(informe.getDataValue("congregacion_id")));
    const unidad = informe.getDataValue("nombre_unidad") || congregacion?.nombre || "la congregación";
    const periodo = nombrePeriodo(informe.getDataValue("periodo"));
    const automatico = cerradoPorUsuarioId === null;
    const url = `/sistema/ver-informe/${informeId}`;

    const responsables = unicos(congregacion?.responsables ?? [], informe.getDataValue("usuario_id"));
    let creadas = await crearParaUsuarios(responsables, {
      tipo: automatico ? "INFORME_CERRADO_AUTOMATICO" : "INFORME_ENTREGADO",
      categoria: "INFORMATIVA",
      titulo: automatico ? "Informe cerrado automáticamente" : "Informe entregado",
      mensaje: automatico
        ? `El periodo del ${periodo} venció y el informe de ${unidad} se cerró automáticamente.`
        : `El informe de ${unidad} del ${periodo} fue cerrado y entregado correctamente.`,
      entidadTipo: "INFORME",
      entidadId: informeId,
      urlDestino: url,
      claveEvento: `INFORME_CERRADO:${informeId}`,
    });

    if (congregacion) {
      const supervisores = (await obtenerObrerosPais(congregacion.paisId)).filter(
        (id) => !responsables.includes(id),
      );
      creadas += await crearParaUsuarios(supervisores, {
        tipo: automatico ? "INFORME_CERRADO_AUTOMATICO_PAIS" : "INFORME_ENTREGADO_PAIS",
        categoria: "INFORMATIVA",
        titulo: automatico ? "Informe cerrado automáticamente" : "Informe entregado en su país",
        mensaje: automatico
          ? `El informe de ${unidad} del ${periodo} se cerró automáticamente al vencer el periodo.`
          : `${unidad} entregó el informe del ${periodo}.`,
        entidadTipo: "INFORME",
        entidadId: informeId,
        urlDestino: url,
        claveEvento: `INFORME_CERRADO_PAIS:${informeId}`,
      });
    }
    return creadas;
  },
);

/**
 * Recordatorios por informe pendiente. Solo existe una fecha límite real por periodo
 * (`obtenerFechaCierreInforme`); se avisa cuando faltan los días configurados y una única vez por umbral.
 * Pendiente = la Congregación Ciudad no tiene informe del periodo activo o aún no lo ha cerrado.
 */
export const generarRecordatoriosInformePendiente = seguro(
  "recordatorios de informe pendiente",
  async (ahora: Date = new Date()) => {
    const periodo = obtenerPeriodoInformeActivo(ahora);
    const cierre = fechaCierrePeriodo(periodo);
    const diasRestantes = Math.ceil((cierre.getTime() - ahora.getTime()) / MS_DIA);
    if (diasRestantes <= 0) return 0;

    const umbrales = NOTIFICACIONES_CONFIG.informePendiente.diasAntes.filter((d) => d >= diasRestantes);
    if (!umbrales.length) return 0;
    const umbral = Math.min(...umbrales);

    const [congregaciones, informes, paises] = await Promise.all([
      Congregacion.findAll({
        attributes: ["id", "congregacion", "pais_id", "idObreroEncargado", "idObreroEncargadoDos"],
        where: { estado: true },
      }),
      Informe.findAll({
        attributes: ["congregacion_id", "estado"],
        where: { periodo, tipo_congregacion: "CONGREGACION", es_prueba: false },
      }),
      Pais.findAll({ attributes: ["id", "pais"], where: { estado: true } }),
    ]);
    const entregados = new Set(
      informes
        .filter((i) => i.getDataValue("estado") === ESTADO_INFORME_ENUM.CERRADO)
        .map((i) => Number(i.getDataValue("congregacion_id"))),
    );
    const nombrePais = new Map(paises.map((p) => [Number(p.getDataValue("id")), p.getDataValue("pais") as string]));

    const pendientes = congregaciones
      .filter((c) => !entregados.has(Number(c.getDataValue("id"))))
      .map((c) => ({
        id: Number(c.getDataValue("id")),
        nombre: c.getDataValue("congregacion") as string,
        paisId: Number(c.getDataValue("pais_id")),
        responsables: unicos(c.getDataValue("idObreroEncargado"), c.getDataValue("idObreroEncargadoDos")),
      }))
      // Una congregación sin obrero a cargo no puede entregar: no cuenta como pendiente.
      .filter((unidad) => unidad.responsables.length > 0);
    if (!pendientes.length) return 0;

    const etiqueta = nombrePeriodo(periodo);
    const limite = formatearFecha(cierre);
    const plazo = diasRestantes === 1 ? "Falta 1 día" : `Faltan ${diasRestantes} días`;
    const notificaciones: NuevaNotificacion[] = [];

    // Responsables de cada Congregación Ciudad.
    for (const unidad of pendientes) {
      for (const usuarioId of unidad.responsables) {
        notificaciones.push({
          usuarioId,
          tipo: "INFORME_PENDIENTE",
          categoria: "PENDIENTE",
          titulo: "Informe pendiente de entrega",
          mensaje: `Aún no ha entregado el informe de ${unidad.nombre} del ${etiqueta}. ${plazo}: la fecha límite es el ${limite}.`,
          entidadTipo: "CONGREGACION",
          entidadId: unidad.id,
          urlDestino: "/sistema/informe",
          claveEvento: `INFORME_PENDIENTE:${unidad.id}:${periodo}:${umbral}`,
        });
      }
    }

    // Obrero País: resumen por país.
    const porPais = new Map<number, typeof pendientes>();
    for (const unidad of pendientes) porPais.set(unidad.paisId, [...(porPais.get(unidad.paisId) ?? []), unidad]);
    for (const [paisId, unidades] of porPais) {
      const supervisores = await obtenerObrerosPais(paisId);
      for (const usuarioId of supervisores) {
        notificaciones.push({
          usuarioId,
          tipo: "INFORME_PENDIENTE_PAIS",
          categoria: "PENDIENTE",
          titulo: "Informes pendientes en su país",
          mensaje: `${resumenUnidades(unidades.map((u) => u.nombre))} del país ${nombrePais.get(paisId) ?? ""} no ha(n) entregado el informe del ${etiqueta}. ${plazo}: fecha límite ${limite}.`,
          entidadTipo: "PAIS",
          entidadId: paisId,
          urlDestino: "/sistema/ver-informes-pais",
          claveEvento: `INFORME_PENDIENTE_PAIS:${paisId}:${periodo}:${umbral}`,
        });
      }
    }

    // Administración: resumen general (el detalle está en el Dashboard de Supervisión).
    for (const usuarioId of await obtenerAdministradores()) {
      notificaciones.push({
        usuarioId,
        tipo: "INFORME_PENDIENTE_ADMIN",
        categoria: "ADMINISTRATIVA",
        titulo: "Informes sin entregar",
        mensaje: `${pendientes.length} congregación(es) ciudad no ha(n) entregado el informe del ${etiqueta}. ${plazo}: fecha límite ${limite}.`,
        entidadTipo: "INFORME",
        urlDestino: "/sistema/dashboard-supervision",
        claveEvento: `INFORME_PENDIENTE_ADMIN:${periodo}:${umbral}`,
      });
    }

    return crearNotificaciones(notificaciones);
  },
);

const resumenUnidades = (nombres: string[]) => {
  const visibles = nombres.slice(0, 3).join(", ");
  return nombres.length > 3 ? `${nombres.length} congregaciones (${visibles} y otras)` : visibles;
};

// ------------------------------------------------------ Alertas de supervisión

const TITULOS_SUPERVISION: Record<string, string> = {
  SIN_OBRERO: "Congregación sin obrero asignado",
  SECCIONES_SIN_REGISTROS: "Informe cerrado con secciones sin registros",
  DISMINUCION: "Variación a la baja en un indicador",
  INCREMENTO: "Variación al alza en un indicador",
  TENDENCIA_DISMINUCION: "Tendencia a la baja en un indicador",
  TENDENCIA_CRECIMIENTO: "Tendencia al alza en un indicador",
  ASUNTO_RECURRENTE: "Asunto pendiente recurrente",
};

/**
 * Convierte las alertas del Dashboard de Supervisión del último trimestre cerrado en notificaciones.
 * Reutiliza el motor y los umbrales del dashboard (`DASHBOARD_SUPERVISION_CONFIG.umbrales`);
 * son datos de seguimiento, sin calificaciones ni rankings.
 *  - Administración (quien puede ver el dashboard): todas las alertas.
 *  - Responsables de cada Congregación Ciudad: solo las de su propia congregación.
 *  - Obreros País: un único resumen por país y periodo de las congregaciones con puntos de atención.
 */
export const generarAlertasSupervision = seguro("alertas de supervisión", async (ahora: Date = new Date()) => {
  const activo = periodoDeFecha(obtenerPeriodoInformeActivo(ahora));
  // El periodo activo sigue abierto: se analiza el anterior, ya cerrado y con datos definitivos.
  const anterior =
    activo.trimestre === 1 ? { anio: activo.anio - 1, trimestre: 4 } : { anio: activo.anio, trimestre: activo.trimestre - 1 };

  const inicio = `${anterior.anio}-${String((anterior.trimestre - 1) * 3 + 1).padStart(2, "0")}-01`;
  if (inicio < DASHBOARD_SUPERVISION_CONFIG.inicioCobertura) return 0;

  const filtros = leerFiltros({ anio: String(anterior.anio), trimestre: String(anterior.trimestre) });
  const resultado = await obtenerAlertas(filtros);
  if (resultado.contexto.coberturaTemporal.sinCobertura) return 0;

  return crearNotificaciones([
    ...(await notificacionesParaAdministradores(resultado, anterior)),
    ...(await notificacionesParaResponsables(resultado.alertas, anterior)),
    ...(await notificacionesParaObrerosPais(resultado.alertas, anterior)),
  ]);
});

type PeriodoCerrado = { anio: number; trimestre: number };
type AlertaSupervision = Awaited<ReturnType<typeof obtenerAlertas>>["alertas"][number];

/** Administración: una notificación por alerta, con enlace al tablero del periodo. */
const notificacionesParaAdministradores = async (
  resultado: Awaited<ReturnType<typeof obtenerAlertas>>,
  anterior: PeriodoCerrado,
): Promise<NuevaNotificacion[]> => {
  const todas = resultado.alertas.filter(
    (a) => !NOTIFICACIONES_CONFIG.supervision.tiposExcluidos.includes(a.tipo),
  );
  const alertas = todas.slice(0, NOTIFICACIONES_CONFIG.supervision.maximoPorEjecucion);
  if (!alertas.length) return [];

  const comparacion = resultado.contexto.periodoComparacion.etiqueta;
  const url = `/sistema/dashboard-supervision?anio=${anterior.anio}&trimestre=${anterior.trimestre}`;
  const administradores = await obtenerAdministradores();

  // Si hay más alertas que el tope, se avisa una vez: el resto se consulta en el tablero.
  const excedente: NuevaNotificacion[] =
    todas.length > alertas.length
      ? administradores.map((usuarioId) => ({
          usuarioId,
          tipo: "SUPERVISION_RESUMEN",
          categoria: "ADMINISTRATIVA" as const,
          titulo: "Más alertas de supervisión en el tablero",
          mensaje: `El ${nombrePeriodo(inicioDeTrimestre(anterior))} tiene ${todas.length} alertas de supervisión. Recibió las primeras ${alertas.length} como notificación; consulte el tablero para verlas todas.`,
          entidadTipo: "INFORME",
          urlDestino: url,
          claveEvento: `SUPERVISION_RESUMEN:${clavePeriodo(anterior)}`,
        }))
      : [];

  const notificaciones: NuevaNotificacion[] = administradores.flatMap((usuarioId) =>
    alertas.map((alerta) => ({
      usuarioId,
      tipo: `SUPERVISION_${alerta.tipo}`,
      categoria: "ADMINISTRATIVA" as const,
      titulo: TITULOS_SUPERVISION[alerta.tipo] ?? "Alerta de supervisión",
      // El mensaje de la alerta ya incluye periodo actual, periodo de comparación, valores y porcentaje.
      mensaje: alerta.mensaje,
      entidadTipo: alerta.unidad.tipo,
      entidadId: alerta.unidad.id,
      urlDestino: conDetalle(url, alerta),
      claveEvento: `SUPERVISION:${alerta.id}:${alerta.periodo}:${comparacion}`,
    })),
  );
  return [...notificaciones, ...excedente];
};

const ALERTAS_CON_INDICACION_PROPIA: string[] = ["SECCIONES_SIN_REGISTROS"];

/**
 * Enlace al tablero con el detalle de la congregación de la alerta: añade `pais_id` (si se conoce)
 * y `detalle=CONGREGACION:{id}`. Los dos puntos van codificados (`%3A`) porque las rutas de destino
 * solo admiten caracteres seguros (`sanitizarUrlDestino`). La `claveEvento` no cambia.
 */
export const conDetalle = (url: string, alerta: Pick<AlertaSupervision, "unidad">): string => {
  if (alerta.unidad?.tipo !== "CONGREGACION" || !Number.isInteger(Number(alerta.unidad.id))) return url;
  const paisId = Number(alerta.unidad.pais_id);
  const pais = Number.isInteger(paisId) && paisId > 0 ? `&pais_id=${paisId}` : "";
  return `${url}${pais}&detalle=${encodeURIComponent(`CONGREGACION:${Number(alerta.unidad.id)}`)}`;
};

const inicioDeTrimestre = ({ anio, trimestre }: PeriodoCerrado) =>
  `${anio}-${String((trimestre - 1) * 3 + 1).padStart(2, "0")}-01`;

/** Clave estable del periodo ("2026-T3"); no depende de etiquetas ni de idioma. */
const clavePeriodo = ({ anio, trimestre }: PeriodoCerrado) => `${anio}-T${trimestre}`;

/**
 * Responsables de cada Congregación Ciudad: reciben las alertas de SU congregación, tanto los
 * puntos de atención como los aspectos favorables. Cada alerta compara a la congregación solo
 * consigo misma en periodos anteriores; no hay calificaciones ni comparación con otras.
 * No usan la categoría ADMINISTRATIVA, que solo ve quien tiene acceso al tablero general.
 */
const notificacionesParaResponsables = async (
  alertas: AlertaSupervision[],
  anterior: PeriodoCerrado,
): Promise<NuevaNotificacion[]> => {
  const config = NOTIFICACIONES_CONFIG.supervision;
  if (!config.notificarResponsables) return [];

  const porCongregacion = new Map<number, AlertaSupervision[]>();
  for (const alerta of alertas) {
    if (alerta.unidad.tipo !== "CONGREGACION") continue;
    const id = Number(alerta.unidad.id);
    porCongregacion.set(id, [...(porCongregacion.get(id) ?? []), alerta]);
  }
  if (!porCongregacion.size) return [];

  const responsables = await obtenerResponsablesPorCongregacion([...porCongregacion.keys()]);
  const url = `/sistema/dashboard-informes-obrero?anio=${anterior.anio}&trimestre=${anterior.trimestre}`;
  const periodo = clavePeriodo(anterior);
  const notificaciones: NuevaNotificacion[] = [];

  for (const [congregacionId, lista] of porCongregacion) {
    const usuarios = responsables.get(congregacionId) ?? [];
    if (!usuarios.length) continue;

    // Primero los puntos de atención; el tope evita saturar la campana de un obrero.
    const ordenadas = [...lista]
      .sort((a, b) => Number(b.nivel === "ATENCION") - Number(a.nivel === "ATENCION"))
      .slice(0, config.maximoPorCongregacion);

    for (const alerta of ordenadas) {
      const atencion = alerta.nivel === "ATENCION";
      // Las alertas que ya traen su propia indicación no repiten la recomendación.
      const mensaje =
        atencion && !ALERTAS_CON_INDICACION_PROPIA.includes(alerta.tipo)
          ? `${alerta.mensaje} Le recomendamos revisarlo en el panel de informes de su congregación.`
          : alerta.mensaje;
      for (const usuarioId of usuarios) {
        notificaciones.push({
          usuarioId,
          tipo: `SUPERVISION_CIUDAD_${alerta.tipo}`,
          categoria: "INFORMATIVA",
          titulo: atencion
            ? "Punto de atención en su congregación"
            : "Aspecto favorable en su congregación",
          mensaje: mensaje.slice(0, 500),
          entidadTipo: "CONGREGACION",
          entidadId: congregacionId,
          urlDestino: conDetalle(url, alerta),
          claveEvento: `SUPERVISION_CIUDAD:${alerta.id}:${periodo}`,
        });
      }
    }
  }
  return notificaciones;
};

/** Cómo se nombra cada punto de atención en el resumen al Obrero País (por congregaciones). */
const DESCRIPCION_ATENCION_PAIS: Record<string, string> = {
  INFORME_PENDIENTE: "con informe pendiente",
  SECCIONES_SIN_REGISTROS: "con secciones sin registros",
  TENDENCIA_DISMINUCION: "con tendencia a la baja",
  DISMINUCION: "con variación a la baja",
  ASUNTO_RECURRENTE: "con asuntos pendientes recurrentes",
};

const unirLista = (partes: string[]) =>
  partes.length <= 1 ? partes.join("") : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;

/**
 * Obreros País: un único resumen por país y periodo con las Congregaciones Ciudad de su país que
 * tienen puntos de atención (alertas de nivel ATENCION). Solo se cuentan congregaciones: nunca se
 * comparan ni se ordenan. Las congregaciones sin obrero (alerta SIN_OBRERO) no cuentan en las
 * estadísticas, así que no entran en el resumen. Categoría INFORMATIVA: la ADMINISTRATIVA solo la
 * ve quien tiene acceso al tablero general. Es independiente de los avisos por alerta que el mismo
 * usuario reciba como responsable de una congregación (son otros eventos, con otra clave).
 */
const notificacionesParaObrerosPais = async (
  alertas: AlertaSupervision[],
  anterior: PeriodoCerrado,
): Promise<NuevaNotificacion[]> => {
  if (!NOTIFICACIONES_CONFIG.supervision.notificarObrerosPais) return [];

  const sinObrero = new Set(
    alertas
      .filter((a) => a.tipo === "SIN_OBRERO" && a.unidad.tipo === "CONGREGACION")
      .map((a) => Number(a.unidad.id)),
  );
  const paises = new Map<number, { nombre: string; congregaciones: Map<number, Set<string>> }>();
  for (const alerta of alertas) {
    if (alerta.nivel !== "ATENCION" || alerta.tipo === "SIN_OBRERO" || alerta.unidad.tipo !== "CONGREGACION") continue;
    const congregacionId = Number(alerta.unidad.id);
    const paisId = Number(alerta.unidad.pais_id);
    if (sinObrero.has(congregacionId) || !Number.isInteger(paisId) || paisId <= 0) continue;
    let pais = paises.get(paisId);
    if (!pais) {
      pais = { nombre: alerta.unidad.pais || "su país", congregaciones: new Map() };
      paises.set(paisId, pais);
    }
    const tipos = pais.congregaciones.get(congregacionId) ?? new Set<string>();
    tipos.add(alerta.tipo);
    pais.congregaciones.set(congregacionId, tipos);
  }
  if (!paises.size) return [];

  const periodo = nombrePeriodo(inicioDeTrimestre(anterior));
  const notificaciones: NuevaNotificacion[] = [];
  const enviados = new Set<string>();
  for (const [paisId, pais] of paises) {
    const n = pais.congregaciones.size;
    const partes = Object.entries(DESCRIPCION_ATENCION_PAIS)
      .map(([tipo, descripcion]) => {
        const k = [...pais.congregaciones.values()].filter((tipos) => tipos.has(tipo)).length;
        return k > 0 ? `${k} ${descripcion}` : null;
      })
      .filter((parte): parte is string => parte !== null);
    const mensaje =
      `En el ${periodo} hay ${n} ${n === 1 ? "congregación" : "congregaciones"} de ${pais.nombre} ` +
      `con puntos de atención${partes.length ? `: ${unirLista(partes)}` : ""}.`;

    for (const usuarioId of unicos(await obtenerObrerosPais(paisId))) {
      const clave = `${usuarioId}:${paisId}`;
      if (enviados.has(clave)) continue;
      enviados.add(clave);
      notificaciones.push({
        usuarioId,
        tipo: "SUPERVISION_PAIS_RESUMEN",
        categoria: "INFORMATIVA",
        titulo: "Puntos de atención en su país",
        mensaje: mensaje.slice(0, 500),
        entidadTipo: "PAIS",
        entidadId: paisId,
        urlDestino: `/sistema/ver-informes-pais?anio=${anterior.anio}&trimestre=${anterior.trimestre}`,
        claveEvento: `SUPERVISION_PAIS:${paisId}:${clavePeriodo(anterior)}`,
      });
    }
  }
  return notificaciones;
};

// ----------------------------------------------------------------- Solicitudes

const nombreCompleto = (usuario: any) =>
  ["primerNombre", "primerApellido"]
    .map((c) => usuario?.getDataValue?.(c) ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim() || "Una persona";

/** Nueva solicitud multimedia (con el correo ya verificado): avisa a los aprobadores del ámbito. */
export const notificarSolicitudNueva = seguro("solicitud nueva", async (solicitudId: number) => {
  const solicitud = await SolicitudMultimedia.findByPk(solicitudId);
  if (!solicitud) return 0;
  const solicitanteId = Number(solicitud.getDataValue("usuario_id"));
  const [solicitante, aprobadores] = await Promise.all([
    Usuario.findByPk(solicitanteId, { attributes: ["id", "primerNombre", "primerApellido"] }),
    obtenerAprobadoresDeSolicitante(solicitanteId),
  ]);
  return crearParaUsuarios(
    aprobadores.filter((id) => id !== solicitanteId),
    {
      tipo: "SOLICITUD_NUEVA",
      categoria: "SOLICITUD",
      titulo: "Nueva solicitud multimedia",
      mensaje: `${nombreCompleto(solicitante)} solicitó acceso a CMAR LIVE y está pendiente de su revisión.`,
      entidadTipo: "SOLICITUD_MULTIMEDIA",
      entidadId: solicitudId,
      // Pantalla del aprobador (sus pendientes), no el listado global de administración.
      urlDestino: "/sistema/solicitudes-multimedia-pendientes",
      claveEvento: `SOLICITUD_NUEVA:${solicitudId}`,
    },
  );
});

const marcaMinuto = (fecha: Date) => fecha.toISOString().slice(0, 16).replace(/[-T:]/g, "");

/** Solicitud aprobada o denegada: informa a la persona que la hizo (usuario involucrado). */
export const notificarSolicitudResuelta = seguro(
  "solicitud resuelta",
  async (solicitudId: number, solicitanteId: number, estado: "APROBADA" | "DENEGADA", ahora: Date = new Date()) => {
    const aprobada = estado === "APROBADA";
    return crearParaUsuarios([solicitanteId], {
      tipo: aprobada ? "SOLICITUD_APROBADA" : "SOLICITUD_RECHAZADA",
      categoria: "SOLICITUD",
      titulo: aprobada ? "Solicitud aprobada" : "Solicitud rechazada",
      mensaje: aprobada
        ? "Su solicitud de acceso a CMAR LIVE fue aprobada."
        : "Su solicitud de acceso a CMAR LIVE fue rechazada. Si cree que es un error, comuníquese con su congregación.",
      entidadTipo: "SOLICITUD_MULTIMEDIA",
      entidadId: solicitudId,
      urlDestino: "/sistema/inicio",
      claveEvento: `SOLICITUD_${estado}:${solicitudId}:${marcaMinuto(ahora)}`,
    });
  },
);

/** Semana ISO simple (año-semana) para deduplicar el recordatorio semanal. */
export const claveSemana = (fecha: Date) => {
  const d = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
  const dia = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dia);
  const inicioAnio = Date.UTC(d.getUTCFullYear(), 0, 1);
  const semana = Math.ceil(((d.getTime() - inicioAnio) / MS_DIA + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(semana).padStart(2, "0")}`;
};
