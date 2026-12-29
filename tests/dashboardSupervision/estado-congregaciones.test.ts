import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import type * as Servicio from "../../src/services/dashboardSupervision.service";
import type * as ControladorAdmin from "../../src/controllers/dashboardSupervision.controller";
import type * as ControladorPais from "../../src/controllers/supervisionPais.controller";
import type * as ControladorObrero from "../../src/controllers/supervisionObrero.controller";
import { coberturaTemporal } from "../../src/services/dashboardSupervision/periodos";
import { crearAgregado } from "../../src/services/dashboardSupervision/metricas";
import {
  calcularObservaciones,
  CLAVES_ATENCION,
  CLAVES_FAVORABLES,
  contarAsuntosResueltos,
  DatosObservaciones,
} from "../../src/services/dashboardSupervision/observaciones";
import type { AlertaDTO, FiltrosDashboard } from "../../src/types/dashboardSupervision.dto";

const plano = <T>(valor: T): T => JSON.parse(JSON.stringify(valor));
const claves = (lista: { clave: string }[]) => lista.map((o) => o.clave);

/* ------------------------------------------------------------------ */
/* Observaciones (módulo puro)                                         */
/* ------------------------------------------------------------------ */

const Q4: DatosObservaciones["periodo"] = { anio: 2026, trimestre: 4 };

const informeCompleto = () => {
  const ag = crearAgregado();
  ag.informes = 1;
  ag.secciones.act = 1;
  ag.secciones.vis = 1;
  ag.valores["esp.total"] = 2;
  ag.valores["logros"] = 1;
  ag.valores["metas"] = 1;
  return ag;
};

const alerta = (tipo: AlertaDTO["tipo"], nivel: AlertaDTO["nivel"], mensaje = `Mensaje ${tipo}`): AlertaDTO => ({
  id: `CONGREGACION-1-${tipo}`, tipo, nivel, mensaje, periodo: "Q4 2026", indicador: null,
  etiquetaIndicador: null, detalle: {},
  unidad: { tipo: "CONGREGACION", id: 1, nombre: "Tuluá", pais_id: 2, pais: "Colombia", congregacion_id: 1, congregacion: "Tuluá" },
});

/** Q4 2026: el plazo vence el 8 de enero de 2027 a las 00:05 de Bogotá (05:05 UTC). */
const datos = (cambios: Partial<DatosObservaciones> = {}): DatosObservaciones => ({
  periodo: Q4,
  sinCobertura: false,
  sinAmbitoPeriodo: false,
  alertas: [],
  informes: [{ estado: "Cerrado", fecha_cierre: "2027-01-05T15:00:00Z", usuario_cierre_id: 10 }],
  cerrado: informeCompleto(),
  metasCumplidas: [],
  asuntosAnterior: null,
  asuntosActual: null,
  ...cambios,
});

describe("observaciones del estado de las congregaciones", () => {
  it("ENTREGA_A_TIEMPO: cierre manual antes de la fecha límite, con la fecha de entrega", () => {
    const obs = calcularObservaciones(datos());
    const entrega = obs.favorables.find((o) => o.clave === "ENTREGA_A_TIEMPO")!;
    assert.match(entrega.mensaje, /Q4 2026 se entregó el 5 de enero de 2027, antes del vencimiento del plazo \(8 de enero de 2027\)/);
    assert.ok(!claves(obs.atencion).includes("CERRADO_AUTOMATICAMENTE"));
  });

  it("ENTREGA_A_TIEMPO no se afirma si el cierre fue tardío, el informe está abierto o no consta la fecha", () => {
    for (const informes of [
      [{ estado: "Cerrado", fecha_cierre: "2027-01-08T05:06:00Z", usuario_cierre_id: 10 }],
      [{ estado: "Abierto", fecha_cierre: null, usuario_cierre_id: null }],
      [{ estado: "Cerrado", fecha_cierre: null, usuario_cierre_id: 10 }],
      [],
    ]) {
      const obs = calcularObservaciones(datos({ informes }));
      assert.ok(!claves(obs.favorables).includes("ENTREGA_A_TIEMPO"), JSON.stringify(informes));
      assert.ok(!claves(obs.atencion).includes("CERRADO_AUTOMATICAMENTE"), JSON.stringify(informes));
    }
  });

  it("CERRADO_AUTOMATICAMENTE: cerrado sin usuario al vencer el plazo", () => {
    const obs = calcularObservaciones(datos({
      informes: [{ estado: "Cerrado", fecha_cierre: "2027-01-08T05:05:00Z", usuario_cierre_id: null }],
    }));
    const cierre = obs.atencion.find((o) => o.clave === "CERRADO_AUTOMATICAMENTE")!;
    assert.match(cierre.mensaje, /se cerró automáticamente al vencer el plazo \(8 de enero de 2027\); no se registró una entrega manual/);
    assert.ok(!claves(obs.favorables).includes("ENTREGA_A_TIEMPO"));
  });

  it("CERRADO_AUTOMATICAMENTE no se afirma con cierre manual ni sin fecha de cierre registrada", () => {
    for (const informe of [
      { estado: "Cerrado", fecha_cierre: "2027-01-09T00:00:00Z", usuario_cierre_id: 10 },
      { estado: "Cerrado", fecha_cierre: null, usuario_cierre_id: null },
      { estado: "Cerrado", fecha_cierre: "2027-01-02T00:00:00Z", usuario_cierre_id: null },
    ]) {
      const obs = calcularObservaciones(datos({ informes: [informe] }));
      assert.ok(!claves(obs.atencion).includes("CERRADO_AUTOMATICAMENTE"), JSON.stringify(informe));
    }
  });

  it("SECCIONES_COMPLETAS: informe cerrado de trimestre terminado con todas las secciones", () => {
    const obs = calcularObservaciones(datos());
    const completas = obs.favorables.find((o) => o.clave === "SECCIONES_COMPLETAS")!;
    assert.match(completas.mensaje, /todas las secciones esperadas \(Actividades eclesiásticas, Aspecto espiritual, Visitas, Logros y Metas\)/);
  });

  it("SECCIONES_COMPLETAS no se afirma con secciones vacías, sin informe cerrado o con informes sin ámbito", () => {
    const sinVisitas = informeCompleto();
    sinVisitas.secciones.vis = 0;
    for (const cambios of [
      { cerrado: sinVisitas },
      { alertas: [alerta("SECCIONES_SIN_REGISTROS", "ATENCION")] },
      { cerrado: crearAgregado() },
      { sinAmbitoPeriodo: true },
    ]) {
      assert.ok(!claves(calcularObservaciones(datos(cambios)).favorables).includes("SECCIONES_COMPLETAS"));
    }
  });

  it("METAS_CUMPLIDAS: cuenta solo las cumplidas dentro del periodo del informe", () => {
    const obs = calcularObservaciones(datos({
      metasCumplidas: ["2026-10-01T05:00:00Z", "2026-12-20T18:00:00Z", "2026-09-30T12:00:00Z", "2027-01-08T05:05:00Z"],
    }));
    assert.equal(obs.favorables.find((o) => o.clave === "METAS_CUMPLIDAS")!.mensaje,
      "Se registraron 2 metas cumplidas en el informe de Q4 2026.");
    const una = calcularObservaciones(datos({ metasCumplidas: ["2026-11-02T12:00:00Z"] }));
    assert.equal(una.favorables.find((o) => o.clave === "METAS_CUMPLIDAS")!.mensaje,
      "Se registró 1 meta cumplida en el informe de Q4 2026.");
  });

  it("METAS_CUMPLIDAS no aparece sin metas cumplidas en el periodo", () => {
    assert.ok(!claves(calcularObservaciones(datos()).favorables).includes("METAS_CUMPLIDAS"));
    assert.ok(!claves(calcularObservaciones(datos({ metasCumplidas: ["2026-06-01T12:00:00Z"] })).favorables)
      .includes("METAS_CUMPLIDAS"));
  });

  it("ASUNTOS_RESUELTOS: asuntos del trimestre anterior que ya no figuran (texto normalizado)", () => {
    const obs = calcularObservaciones(datos({
      asuntosAnterior: ["Reparar el techo", "Comprar sillas", "Pintar fachada"],
      asuntosActual: ["  comprar SILLAS ", "Nuevo asunto"],
    }));
    assert.equal(obs.favorables.find((o) => o.clave === "ASUNTOS_RESUELTOS")!.mensaje,
      "2 asuntos pendientes del informe del trimestre anterior ya no figuran en el informe de Q4 2026.");
    assert.equal(contarAsuntosResueltos(["Reparación"], ["reparacion"]), 0);
  });

  it("ASUNTOS_RESUELTOS requiere ambos informes cerrados y algún asunto que ya no figure", () => {
    for (const cambios of [
      { asuntosAnterior: null, asuntosActual: [] },
      { asuntosAnterior: ["Techo"], asuntosActual: null },
      { asuntosAnterior: ["Techo"], asuntosActual: ["techo"] },
      { asuntosAnterior: [], asuntosActual: [] },
    ]) {
      assert.ok(!claves(calcularObservaciones(datos(cambios)).favorables).includes("ASUNTOS_RESUELTOS"));
    }
  });

  it("las alertas de atención pasan a puntos de atención y las informativas a favorables, con su mensaje", () => {
    const obs = calcularObservaciones(datos({
      informes: [],
      cerrado: crearAgregado(),
      alertas: [
        alerta("INCREMENTO", "INFORMATIVA", "Asistencia aumentó"),
        alerta("TENDENCIA_CRECIMIENTO", "INFORMATIVA"),
        alerta("INFORME_PENDIENTE", "ATENCION", "No se ha registrado el informe"),
        alerta("DISMINUCION", "ATENCION"),
        alerta("TENDENCIA_DISMINUCION", "ATENCION"),
        alerta("ASUNTO_RECURRENTE", "ATENCION"),
        alerta("SIN_OBRERO", "ATENCION"),
      ],
    }));
    assert.deepEqual(claves(obs.atencion), ["INFORME_PENDIENTE", "TENDENCIA_DISMINUCION", "DISMINUCION", "ASUNTO_RECURRENTE"]);
    assert.deepEqual(claves(obs.favorables), ["TENDENCIA_CRECIMIENTO", "INCREMENTO"]);
    assert.equal(obs.atencion[0].mensaje, "No se ha registrado el informe");
    assert.equal(obs.favorables[1].mensaje, "Asistencia aumentó");
  });

  it("sin cobertura no se afirma ninguna observación", () => {
    const obs = calcularObservaciones(datos({
      sinCobertura: true, metasCumplidas: ["2026-11-02T12:00:00Z"],
      alertas: [alerta("INFORME_PENDIENTE", "ATENCION")],
    }));
    assert.deepEqual(plano(obs), { favorables: [], atencion: [] });
  });

  it("las claves no incluyen puntajes ni comparaciones entre congregaciones", () => {
    for (const clave of [...CLAVES_ATENCION, ...CLAVES_FAVORABLES]) {
      assert.doesNotMatch(clave, /PUNTAJE|RANKING|CALIFICACION|MEJOR|PEOR|PROMEDIO_PAIS/);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Servicio: dataset en caché                                          */
/* ------------------------------------------------------------------ */

const filtros: FiltrosDashboard = {
  anio: 2026, trimestre: 4, pais_id: null, congregacion_id: null, campo_id: null,
  comparacion: "TRIMESTRE_ANTERIOR",
};

const prepararServicio = (fecha = "2027-01-20T15:00:00Z") => {
  const ruta = require.resolve("../../src/services/dashboardSupervision.service");
  const cargar = createRequire(ruta);
  const exports: Partial<typeof Servicio> = {};
  const informes = [
    // Tuluá: entregado a tiempo, completo; Q3 cerrado con dos asuntos.
    { id: 1, usuario_id: 10, tipo_congregacion: "CONGREGACION", congregacion_id: 59, periodo: "2026-10-01", estado: "Cerrado", fecha_cierre: "2027-01-05T15:00:00Z", usuario_cierre_id: 10 },
    { id: 2, usuario_id: 10, tipo_congregacion: "CONGREGACION", congregacion_id: 59, periodo: "2026-07-01", estado: "Cerrado", fecha_cierre: "2026-10-10T15:00:00Z", usuario_cierre_id: 10 },
    // Bogotá: solo el informe anterior.
    { id: 3, usuario_id: 11, tipo_congregacion: "CONGREGACION", congregacion_id: 60, periodo: "2026-07-01", estado: "Cerrado", fecha_cierre: "2026-10-10T15:00:00Z", usuario_cierre_id: 11 },
    // Cali (sin obrero): informe entregado, no se lista.
    { id: 4, usuario_id: 99, tipo_congregacion: "CONGREGACION", congregacion_id: 61, periodo: "2026-10-01", estado: "Cerrado", fecha_cierre: "2027-01-05T15:00:00Z", usuario_cierre_id: 99 },
    // Rosario: cerrado automáticamente, con menos asistencia que en Q3.
    { id: 5, usuario_id: 12, tipo_congregacion: "CONGREGACION", congregacion_id: 70, periodo: "2026-10-01", estado: "Cerrado", fecha_cierre: "2027-01-08T05:05:00Z", usuario_cierre_id: null },
    { id: 6, usuario_id: 12, tipo_congregacion: "CONGREGACION", congregacion_id: 70, periodo: "2026-07-01", estado: "Cerrado", fecha_cierre: "2026-10-10T15:00:00Z", usuario_cierre_id: 12 },
    // Informe antiguo marcado como no atribuible: no pertenece a ninguna congregación.
    { id: 7, usuario_id: 10, tipo_congregacion: "NO_ATRIBUIBLE", congregacion_id: null, periodo: "2026-10-01", estado: "Cerrado", fecha_cierre: null, usuario_cierre_id: null },
  ];
  const servicio = (informe_id: number, mes: string, asistencia: number) =>
    ({ informe_id, mes, nombre: "Servicio", diaSemana: 1, cantidad: 1, asistencia });
  const actividades = [
    servicio(1, "2026-11", 100), servicio(2, "2026-08", 30),
    servicio(5, "2026-11", 50), servicio(6, "2026-08", 100),
    servicio(7, "2026-11", 5000),
  ];
  const visitas = [{ informe_id: 1, registros: 2, hogares: 2, hospital: 0, remotas: 0, referidas: 0 }];
  const conteos = [
    { informe_id: 1, clave: "esp.cat.1", cantidad: 3, suma1: 0, suma2: 0 },
    { informe_id: 1, clave: "logros", cantidad: 1, suma1: 0, suma2: 0 },
    { informe_id: 1, clave: "metas", cantidad: 2, suma1: 0, suma2: 0 },
  ];
  const asuntos = [
    { informe_id: 2, asunto: "Reparar el techo", tipoAsunto: null, responsable: null },
    { informe_id: 2, asunto: "Comprar sillas", tipoAsunto: null, responsable: null },
    { informe_id: 1, asunto: "comprar sillas", tipoAsunto: null, responsable: null },
  ];
  const metasCumplidas = [
    { informe_id: 1, fechaCumplimiento: "2026-11-15T15:00:00Z" },
    { informe_id: 1, fechaCumplimiento: "2026-12-01T15:00:00Z" },
    { informe_id: 4, fechaCumplimiento: "2026-12-01T15:00:00Z" },
  ];
  let consultasMetas: number[] = [];
  const FechaReal = Date;
  class FechaFija extends FechaReal {
    constructor(value?: string | number) { super(value ?? fecha); }
    static now() { return new FechaReal(fecha).getTime(); }
  }
  runInNewContext(readFileSync(ruta, "utf8"), {
    exports, console, Date: FechaFija,
    require: (nombre: string) => nombre === "./dashboardSupervision/consultas" ? {
      obtenerPaises: async () => [
        { id: 3, nombre: "Argentina", obreros: [30] },
        { id: 2, nombre: "Colombia", obreros: [] },
      ],
      obtenerCongregaciones: async () => [
        { id: 59, nombre: "Tuluá", pais_id: 2, obreros: [10] },
        { id: 60, nombre: "Bogotá", pais_id: 2, obreros: [11] },
        { id: 61, nombre: "Cali", pais_id: 2, obreros: [] },
        { id: 70, nombre: "Rosario", pais_id: 3, obreros: [12] },
      ],
      obtenerCampos: async () => [{ id: 111, nombre: "Campo Tuluá", congregacion_id: 59, obreros: [13] }],
      obtenerCategoriasEspirituales: async () => [],
      obtenerUsuarios: async () => [
        { id: 10, nombre: "Ana Pérez", email: null },
        { id: 11, nombre: "Luis Gómez", email: null },
        { id: 12, nombre: "Marta Díaz", email: null },
      ],
      obtenerInformesSinAmbito: async () => [],
      obtenerInformes: async () => informes,
      obtenerActividades: async () => actividades,
      obtenerVisitas: async () => visitas,
      obtenerConteos: async () => conteos,
      obtenerAsuntos: async () => asuntos,
      obtenerMetasCumplidas: async (ids: number[]) => {
        consultasMetas = [...ids];
        return metasCumplidas;
      },
    } : nombre === "./dashboardSupervision/periodos" ? {
      ...cargar(nombre),
      coberturaTemporal: (p: Parameters<typeof coberturaTemporal>[0], c: Parameters<typeof coberturaTemporal>[1], inicio: string) =>
        coberturaTemporal(p, c, inicio, new Date(fecha)),
    } : cargar(nombre),
  });
  return { servicio: exports as typeof Servicio, consultasMetas: () => consultasMetas };
};

describe("GET /estado-congregaciones (servicio)", () => {
  it("lista solo Congregaciones Ciudad con obrero, ordenadas por país y nombre", async () => {
    const { servicio } = prepararServicio();
    const estado = plano(await servicio.obtenerEstadoCongregaciones(filtros));
    assert.deepEqual(estado.unidades.map((u) => u.unidad.nombre), ["Rosario", "Bogotá", "Tuluá"]);
    assert.ok(estado.unidades.every((u) => u.unidad.tipo === "CONGREGACION" && u.obrerosIds.length > 0));
    assert.equal(estado.total, 3);
    assert.equal(estado.pagina, 1);
    assert.equal(estado.porPagina, 10);
    assert.equal(estado.contexto.periodo.etiqueta, "Q4 2026");
  });

  it("calcula las observaciones de cada congregación con el dataset", async () => {
    const { servicio, consultasMetas } = prepararServicio();
    const estado = plano(await servicio.obtenerEstadoCongregaciones(filtros));
    const fila = (nombre: string) => estado.unidades.find((u) => u.unidad.nombre === nombre)!;

    const tulua = fila("Tuluá");
    assert.equal(tulua.estadoEntrega, "ENTREGADO");
    assert.deepEqual(tulua.obreros, ["Ana Pérez"]);
    assert.deepEqual([...new Set(claves(tulua.favorables))],
      ["ENTREGA_A_TIEMPO", "SECCIONES_COMPLETAS", "METAS_CUMPLIDAS", "ASUNTOS_RESUELTOS", "INCREMENTO"]);
    assert.deepEqual(tulua.atencion, []);
    assert.match(tulua.favorables.find((o) => o.clave === "METAS_CUMPLIDAS")!.mensaje, /2 metas cumplidas/);
    assert.match(tulua.favorables.find((o) => o.clave === "ASUNTOS_RESUELTOS")!.mensaje, /^1 asunto pendiente/);

    const bogota = fila("Bogotá");
    assert.equal(bogota.estadoEntrega, "PENDIENTE");
    assert.deepEqual(claves(bogota.atencion), ["INFORME_PENDIENTE"]);
    assert.deepEqual(bogota.favorables, []);

    const rosario = fila("Rosario");
    assert.deepEqual([...new Set(claves(rosario.atencion))],
      ["CERRADO_AUTOMATICAMENTE", "SECCIONES_SIN_REGISTROS", "DISMINUCION"]);
    assert.deepEqual(rosario.favorables, []);

    // Las metas se consultan en lote para todos los informes del dataset.
    assert.deepEqual(consultasMetas().sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
  });

  it("resumenPorPais y totales cubren todo el alcance antes de filtrar y paginar", async () => {
    const { servicio } = prepararServicio();
    const estado = plano(await servicio.obtenerEstadoCongregaciones(filtros, { solo: "FAVORABLE", porPagina: 1 }));
    assert.equal(estado.total, 1);
    assert.equal(estado.totales.congregaciones, 3);
    assert.equal(estado.totales.conAtencion, 2);
    assert.equal(estado.totales.conFavorables, 1);
    assert.equal(estado.totales.atencionPorTipo.INFORME_PENDIENTE, 1);
    assert.equal(estado.totales.atencionPorTipo.CERRADO_AUTOMATICAMENTE, 1);
    // Una congregación cuenta una sola vez por clave aunque tenga varias disminuciones.
    assert.equal(estado.totales.atencionPorTipo.DISMINUCION, 1);
    assert.equal(estado.totales.atencionPorTipo.ASUNTO_RECURRENTE, 0);
    assert.equal(estado.totales.favorablesPorTipo.ENTREGA_A_TIEMPO, 1);
    assert.equal(estado.totales.favorablesPorTipo.INCREMENTO, 1);
    assert.deepEqual(Object.keys(estado.totales.atencionPorTipo), CLAVES_ATENCION);
    assert.deepEqual(Object.keys(estado.totales.favorablesPorTipo), CLAVES_FAVORABLES);

    assert.deepEqual(estado.resumenPorPais.map((p) => [p.pais_id, p.pais, p.congregaciones, p.conAtencion, p.conFavorables]), [
      [3, "Argentina", 1, 1, 0],
      [2, "Colombia", 2, 1, 1],
    ]);
    assert.equal(estado.resumenPorPais[1].atencionPorTipo.INFORME_PENDIENTE, 1);
    assert.equal(estado.resumenPorPais[1].favorablesPorTipo.METAS_CUMPLIDAS, 1);
  });

  it("filtra por solo, tipo y búsqueda (nombre, país u obrero)", async () => {
    const { servicio } = prepararServicio();
    const nombres = async (opciones: Servicio.OpcionesEstadoCongregaciones) =>
      plano((await servicio.obtenerEstadoCongregaciones(filtros, opciones)).unidades.map((u) => u.unidad.nombre));
    assert.deepEqual(await nombres({ solo: "ATENCION" }), ["Rosario", "Bogotá"]);
    assert.deepEqual(await nombres({ solo: "FAVORABLE" }), ["Tuluá"]);
    assert.deepEqual(await nombres({ solo: "todas" }), ["Rosario", "Bogotá", "Tuluá"]);
    assert.deepEqual(await nombres({ tipo: "METAS_CUMPLIDAS" }), ["Tuluá"]);
    assert.deepEqual(await nombres({ tipo: "CERRADO_AUTOMATICAMENTE" }), ["Rosario"]);
    assert.deepEqual(await nombres({ solo: "FAVORABLE", tipo: "INFORME_PENDIENTE" }), []);
    assert.deepEqual(await nombres({ busqueda: "tulua" }), ["Tuluá"]);
    assert.deepEqual(await nombres({ busqueda: "argentina" }), ["Rosario"]);
    assert.deepEqual(await nombres({ busqueda: "luis gomez" }), ["Bogotá"]);
    assert.deepEqual(await nombres({ busqueda: "Cali" }), []);
  });

  it("pagina como /unidades", async () => {
    const { servicio } = prepararServicio();
    const pagina = await servicio.obtenerEstadoCongregaciones(filtros, { pagina: 2, porPagina: 1 });
    assert.equal(pagina.total, 3);
    assert.equal(pagina.totalPaginas, 3);
    assert.equal(pagina.pagina, 2);
    assert.deepEqual(plano(pagina.unidades.map((u) => u.unidad.nombre)), ["Bogotá"]);
    const fuera = await servicio.obtenerEstadoCongregaciones(filtros, { pagina: 9, porPagina: 500 });
    assert.equal(fuera.porPagina, 100);
    assert.equal(fuera.pagina, 1);
  });

  it("rechaza valores de solo y tipo no válidos con 400", async () => {
    const { servicio } = prepararServicio();
    await assert.rejects(servicio.obtenerEstadoCongregaciones(filtros, { solo: "MEJORES" }),
      (error: { status: number; message: string }) => error.status === 400 && /solo/.test(error.message));
    await assert.rejects(servicio.obtenerEstadoCongregaciones(filtros, { tipo: "PUNTAJE" }),
      (error: { status: number }) => error.status === 400);
  });

  it("el filtro geográfico limita filas y conteos al alcance", async () => {
    const { servicio } = prepararServicio();
    const colombia = plano(await servicio.obtenerEstadoCongregaciones({ ...filtros, pais_id: 2 }));
    assert.deepEqual(colombia.unidades.map((u) => u.unidad.nombre), ["Bogotá", "Tuluá"]);
    assert.deepEqual(colombia.resumenPorPais.map((p) => p.pais), ["Colombia"]);
    assert.equal(colombia.totales.congregaciones, 2);
    const campo = plano(await servicio.obtenerEstadoCongregaciones({ ...filtros, congregacion_id: 59, campo_id: 111 }));
    assert.deepEqual(campo.unidades.map((u) => u.unidad.nombre), ["Tuluá"]);
  });

  it("los informes NO_ATRIBUIBLE no se atribuyen a ninguna congregación", async () => {
    const { servicio } = prepararServicio();
    const resumen = await servicio.obtenerResumen(filtros);
    // 100 (Tuluá) + 50 (Rosario) + Cali sin obrero (sin actividades); nunca los 5000 del no atribuible.
    assert.equal(resumen.indicadores.find((i) => i.clave === "asistenciaGeneral")!.valorPeriodo, 150);
    assert.equal(resumen.contexto.integridad.informesSinAmbitoPeriodo, 0);
  });

  it("sin cobertura temporal no se afirman observaciones", async () => {
    const { servicio } = prepararServicio();
    const estado = plano(await servicio.obtenerEstadoCongregaciones({ ...filtros, trimestre: 2 }));
    assert.equal(estado.totales.congregaciones, 3);
    assert.equal(estado.totales.conAtencion, 0);
    assert.equal(estado.totales.conFavorables, 0);
  });
});

/* ------------------------------------------------------------------ */
/* Controladores: cada alcance conserva su ámbito                      */
/* ------------------------------------------------------------------ */

class ErrorDashboardFalso extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

const cargarControlador = <T>(ruta: string) => {
  const llamadas: { filtros: Record<string, unknown>; opciones: Record<string, unknown> }[] = [];
  const exports: Partial<T> = {};
  const entero = (valor: unknown) => (valor === undefined ? null : Number(valor));
  runInNewContext(readFileSync(require.resolve(ruta), "utf8"), {
    exports, console,
    require: (nombre: string) => {
      switch (nombre) {
        case "../services/dashboardSupervision.service": return {
          ErrorDashboard: ErrorDashboardFalso,
          leerFiltros: (query: Record<string, unknown>) => ({
            anio: 2026, trimestre: 4, comparacion: "TRIMESTRE_ANTERIOR",
            pais_id: entero(query.pais_id), congregacion_id: entero(query.congregacion_id), campo_id: entero(query.campo_id),
          }),
          obtenerEstadoCongregaciones: async (filtros: Record<string, unknown>, opciones: Record<string, unknown>) => {
            llamadas.push({ filtros, opciones });
            return { total: 0, unidades: [] };
          },
        };
        case "../services/supervisionPais.scope": return {
          paisPerteneceAlAlcance: (id: number, paises: number[]) => paises.includes(id),
        };
        case "../models/campo.model": return { findByPk: async () => null };
        case "../helpers/informePrueba": return require("../../src/helpers/informePrueba");
        case "../services/autorizacion/permisos": return {
          PERMISO: { ADMINISTRADOR: "ADMINISTRADOR" },
          obtenerContextoAutorizacion: async (req: { esAdmin?: boolean }) => ({ esAdmin: Boolean(req.esAdmin) }),
          tieneAlgunPermiso: (contexto: { esAdmin: boolean }) => contexto.esAdmin,
        };
        default: return {};
      }
    },
  });
  return { controlador: exports as T, llamadas };
};

const ejecutar = async (
  manejador: (req: never, res: never) => unknown,
  req: Record<string, unknown>,
) => {
  const respuesta: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = {
    status(codigo: number) { respuesta.status = codigo; return res; },
    json(body: Record<string, unknown>) { respuesta.body = body; return res; },
  };
  await manejador(req as never, res as never);
  return respuesta;
};

describe("GET /estado-congregaciones (alcances)", () => {
  it("administrador: usa los filtros recibidos y las opciones de la vista", async () => {
    const { controlador, llamadas } = cargarControlador<typeof ControladorAdmin>(
      "../../src/controllers/dashboardSupervision.controller");
    const r = await ejecutar(controlador.getEstadoCongregaciones, {
      query: { pais_id: "2", busqueda: " tulua ", solo: "ATENCION", tipo: "INFORME_PENDIENTE", pagina: "2", porPagina: "5" },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.total, 0);
    assert.equal(llamadas[0].filtros.pais_id, 2);
    assert.deepEqual(plano(llamadas[0].opciones),
      { busqueda: "tulua", solo: "ATENCION", tipo: "INFORME_PENDIENTE", pagina: 2, porPagina: 5 });
  });

  it("obrero País: fuerza su país y rechaza otro", async () => {
    const { controlador, llamadas } = cargarControlador<typeof ControladorPais>(
      "../../src/controllers/supervisionPais.controller");
    const propio = await ejecutar(controlador.getEstadoCongregacionesSupervisionPais,
      { paisSupervisionId: 2, query: { solo: "FAVORABLE" } });
    assert.equal(propio.status, 200);
    assert.equal(llamadas[0].filtros.pais_id, 2);
    assert.equal(llamadas[0].opciones.solo, "FAVORABLE");

    const ajeno = await ejecutar(controlador.getEstadoCongregacionesSupervisionPais,
      { paisSupervisionId: 2, query: { pais_id: "3" } });
    assert.equal(ajeno.status, 403);
    const sinPais = await ejecutar(controlador.getEstadoCongregacionesSupervisionPais, { query: {} });
    assert.equal(sinPais.status, 403);
    assert.equal(llamadas.length, 1);
  });

  it("obrero de Ciudad: solo su unidad asignada", async () => {
    const { controlador, llamadas } = cargarControlador<typeof ControladorObrero>(
      "../../src/controllers/supervisionObrero.controller");
    const contextoObrero = { unidades: [{ tipo: "CONGREGACION", id: 59 }] };
    const propia = await ejecutar(controlador.getEstadoCongregacionesSupervisionObrero,
      { contextoObrero, query: { congregacion_id: "59" } });
    assert.equal(propia.status, 200);
    assert.equal(llamadas[0].filtros.congregacion_id, 59);

    for (const query of [{ congregacion_id: "60" }, { pais_id: "2" }, {}]) {
      const r = await ejecutar(controlador.getEstadoCongregacionesSupervisionObrero, { contextoObrero, query });
      assert.equal(r.status, 403, JSON.stringify(query));
    }
    assert.equal(llamadas.length, 1);
  });
});
