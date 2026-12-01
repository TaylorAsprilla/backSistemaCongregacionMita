import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import type * as Servicio from "../../src/services/dashboardSupervision.service";
import { coberturaTemporal } from "../../src/services/dashboardSupervision/periodos";
import { parsearFiltros } from "../../src/services/dashboardSupervision/jerarquia";
import type { FiltrosDashboard } from "../../src/types/dashboardSupervision.dto";

/**
 * Comparación semestral y anual, entrega agregada por periodo, entrega manual frente a cierre
 * automático y `entregaPorPeriodo`. Usa el servicio real con las consultas simuladas.
 */

const plano = <T>(valor: T): T => JSON.parse(JSON.stringify(valor));

type FilaInforme = {
  id: number; usuario_id: number; tipo_congregacion: string; congregacion_id: number | null;
  periodo: string; estado: string; fecha_cierre: string | null; usuario_cierre_id: number | null;
};

const informe = (
  id: number, congregacion_id: number, periodo: string, estado: string,
  fecha_cierre: string | null = null, usuario_cierre_id: number | null = null,
): FilaInforme => ({
  id, usuario_id: 10, tipo_congregacion: "CONGREGACION", congregacion_id, periodo, estado, fecha_cierre, usuario_cierre_id,
});

/** Q3 2026 vence el 14/10/2026 y Q4 2026 el 08/01/2027 (05:05 UTC). */
const INFORMES_S2_2026: FilaInforme[] = [
  // Tuluá: entregó a tiempo ambos trimestres.
  informe(1, 59, "2026-07-01", "Cerrado", "2026-10-05T15:00:00Z", 10),
  informe(2, 59, "2026-10-01", "Cerrado", "2027-01-05T15:00:00Z", 10),
  // Bogotá: Q3 cerrado automáticamente al vencer el plazo, Q4 aún abierto.
  informe(3, 60, "2026-07-01", "Cerrado", "2026-10-20T05:05:00Z", null),
  informe(4, 60, "2026-10-01", "Abierto"),
  // Rosario: Q3 cerrado antes de la migración 006 (sin fecha de cierre); sin informe de Q4.
  informe(5, 70, "2026-07-01", "Cerrado"),
  // Cali no tiene obrero: su informe no cuenta en la entrega.
  informe(6, 61, "2026-07-01", "Cerrado", "2026-10-05T15:00:00Z", 99),
];

const servicio = (informe_id: number, mes: string, asistencia: number) =>
  ({ informe_id, mes, nombre: "Servicio", diaSemana: 1, cantidad: 1, asistencia });

const preparar = (opciones: {
  fecha: string;
  informes: FilaInforme[];
  actividades?: ReturnType<typeof servicio>[];
  sinAmbito?: { periodo: string; cantidad: number }[];
}) => {
  const ruta = require.resolve("../../src/services/dashboardSupervision.service");
  const cargar = createRequire(ruta);
  const exports: Partial<typeof Servicio> = {};
  const { fecha } = opciones;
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
      obtenerCampos: async () => [],
      obtenerCategoriasEspirituales: async () => [],
      obtenerUsuarios: async () => [],
      obtenerInformesSinAmbito: async () => opciones.sinAmbito ?? [],
      obtenerInformes: async () => opciones.informes,
      obtenerActividades: async () => opciones.actividades ?? [],
      obtenerVisitas: async () => [],
      obtenerConteos: async () => [],
      obtenerAsuntos: async () => [],
      obtenerMetasCumplidas: async () => [],
    } : nombre === "./dashboardSupervision/periodos" ? {
      ...cargar(nombre),
      coberturaTemporal: (p: Parameters<typeof coberturaTemporal>[0], c: Parameters<typeof coberturaTemporal>[1], inicio: string) =>
        coberturaTemporal(p, c, inicio, new Date(fecha)),
    } : cargar(nombre),
  });
  return exports as typeof Servicio;
};

const filtros = (query: Record<string, string>, activo = { anio: 2026, trimestre: 4 }): FiltrosDashboard => {
  const r = parsearFiltros(query, activo);
  if (!r.ok) throw new Error(r.msg);
  return r.valor;
};

describe("agrupación SEMESTRE: contexto y entrega", () => {
  const ds = () => preparar({ fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026 });
  const s2 = filtros({ anio: "2026", trimestre: "4", agrupacion: "SEMESTRE" });

  it("contexto.periodo y periodoComparacion reflejan el semestre", async () => {
    const resumen = plano(await ds().obtenerResumen(s2));
    assert.deepEqual(resumen.contexto.periodo, {
      anio: 2026, trimestre: 3, etiqueta: "S2 2026", nombre: "segundo semestre de 2026",
      fechaInicio: "2026-07-01", agrupacion: "SEMESTRE", semestre: 2, fechaFin: "2026-12-31", trimestres: [3, 4],
    });
    assert.equal(resumen.contexto.periodoComparacion.etiqueta, "S1 2026");
    assert.equal(resumen.contexto.periodoComparacion.fechaFin, "2026-06-30");
    assert.equal(resumen.contexto.descripcionComparacion, "semestre anterior (S1 2026)");
    assert.equal(resumen.contexto.filtros.agrupacion, "SEMESTRE");
    // S1 2026 es anterior a la cobertura: no se calculan variaciones.
    assert.equal(resumen.contexto.coberturaTemporal.comparable, false);
    assert.equal(resumen.contexto.coberturaTemporal.coberturaParcial, false);
  });

  it("entrega: informes esperados = ciudades con obrero × trimestres de entrega", async () => {
    const { cobertura } = plano(await ds().obtenerResumen(s2));
    assert.equal(cobertura.conObrero, 3);
    assert.equal(cobertura.sinObrero, 1);
    assert.equal(cobertura.trimestresEntrega, 2);
    assert.equal(cobertura.informesEsperados, 6);
    assert.equal(cobertura.entregados, 4);
    assert.equal(cobertura.enElaboracion, 1);
    assert.equal(cobertura.pendientes, 1);
    assert.equal(cobertura.porcentajeEntregado, 66.7);
    assert.equal(cobertura.porcentajeConInforme, 83.3);
    // Entregados: 2 de Tuluá a mano, Bogotá Q3 automático y Rosario Q3 sin dato.
    assert.equal(cobertura.entregadosManualmente, 2);
    assert.equal(cobertura.cerradosAutomaticamente, 1);
    assert.equal(cobertura.cerradosSinDato, 1);
    assert.equal(cobertura.entregadosManualmente + cobertura.cerradosAutomaticamente + cobertura.cerradosSinDato,
      cobertura.entregados);
  });

  it("entrega por país usa la misma regla", async () => {
    const { entregaPorPais } = plano(await ds().obtenerResumen(s2));
    assert.deepEqual(entregaPorPais.map((p) => [p.pais, p.total, p.informesEsperados, p.entregados, p.enElaboracion, p.pendientes, p.sinObrero, p.porcentajeConInforme]), [
      ["Argentina", 1, 2, 1, 0, 1, 0, 50],
      ["Colombia", 3, 4, 3, 1, 0, 1, 100],
    ]);
  });

  it("el estado de cada congregación resume sus trimestres y la alerta de pendiente lleva su trimestre", async () => {
    const servicioDs = ds();
    const unidades = plano(await servicioDs.obtenerUnidades(s2, { tipo: "CONGREGACION" }));
    const estado = (nombre: string) => unidades.unidades.find((u) => u.unidad.nombre === nombre)!.estadoEntrega;
    assert.equal(estado("Tuluá"), "ENTREGADO");
    assert.equal(estado("Bogotá"), "EN_ELABORACION");
    assert.equal(estado("Rosario"), "PENDIENTE");
    assert.equal(unidades.unidades.find((u) => u.unidad.nombre === "Tuluá")!.informes, 2);

    const alertas = plano(await servicioDs.obtenerAlertas(s2, { tipo: "INFORME_PENDIENTE" }));
    assert.equal(alertas.total, 1);
    assert.equal(alertas.alertas[0].id, "CONGREGACION-70-INFORME_PENDIENTE-2026-Q4");
    assert.match(alertas.alertas[0].mensaje, /informe de Q4 2026 para la congregación ciudad Rosario/);
  });

  it("estado de las congregaciones: observa cada trimestre de entrega con su etiqueta", async () => {
    const estado = plano(await ds().obtenerEstadoCongregaciones(s2));
    const fila = (nombre: string) => estado.unidades.find((u) => u.unidad.nombre === nombre)!;
    const entregas = fila("Tuluá").favorables.filter((o) => o.clave === "ENTREGA_A_TIEMPO").map((o) => o.mensaje);
    assert.equal(entregas.length, 2);
    assert.match(entregas[0], /Q3 2026/);
    assert.match(entregas[1], /Q4 2026/);
    assert.ok(fila("Bogotá").atencion.some((o) => o.clave === "CERRADO_AUTOMATICAMENTE" && /Q3 2026/.test(o.mensaje)));
    // Rosario: falta el informe de Q4 y el de Q3 se cerró sin registros.
    assert.deepEqual(fila("Rosario").atencion.map((o) => o.clave), ["INFORME_PENDIENTE", "SECCIONES_SIN_REGISTROS"]);
    assert.match(fila("Rosario").atencion[0].mensaje, /Q4 2026/);
    assert.match(fila("Rosario").atencion[1].mensaje, /informe de Q3 2026/);
    // Una congregación cuenta una vez por clave aunque tenga dos observaciones iguales.
    assert.equal(estado.totales.favorablesPorTipo.ENTREGA_A_TIEMPO, 1);
  });

  it("los informes sin ámbito del periodo inhiben los porcentajes de entrega", async () => {
    const servicioDs = preparar({
      fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026,
      sinAmbito: [{ periodo: "2026-10-01", cantidad: 2 }],
    });
    const resumen = plano(await servicioDs.obtenerResumen(s2));
    assert.equal(resumen.contexto.integridad.informesSinAmbitoPeriodo, 2);
    assert.equal(resumen.cobertura.porcentajeEntregado, null);
    assert.equal(resumen.cobertura.porcentajeConInforme, null);
  });
});

describe("agrupación ANIO: trimestres de entrega y cobertura parcial", () => {
  it("solo cuentan los trimestres cubiertos que ya comenzaron; el año 2026 tiene cobertura parcial", async () => {
    const servicioDs = preparar({ fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026 });
    const resumen = plano(await servicioDs.obtenerResumen(filtros({ anio: "2026", agrupacion: "ANIO" })));
    assert.equal(resumen.contexto.periodo.etiqueta, "2026");
    assert.equal(resumen.contexto.periodo.nombre, "año 2026");
    assert.deepEqual(resumen.contexto.periodo.trimestres, [1, 2, 3, 4]);
    assert.equal(resumen.contexto.periodoComparacion.etiqueta, "2025");
    assert.equal(resumen.contexto.coberturaTemporal.coberturaParcial, true);
    assert.equal(resumen.contexto.coberturaTemporal.comparable, false);
    // Q1 y Q2 2026 son anteriores a la cobertura: no se esperan informes de ellos.
    assert.equal(resumen.cobertura.trimestresEntrega, 2);
    assert.equal(resumen.cobertura.informesEsperados, 6);

    // 2027 (en enero): solo Q1 ha comenzado; los trimestres futuros no se esperan.
    const anio2027 = plano(await servicioDs.obtenerResumen(filtros({ anio: "2027", agrupacion: "ANIO" })));
    assert.equal(anio2027.cobertura.trimestresEntrega, 1);
    assert.equal(anio2027.cobertura.informesEsperados, 3);
    assert.equal(anio2027.cobertura.pendientes, 3);
    assert.equal(anio2027.contexto.coberturaTemporal.enCurso, true);
  });

  it("ANIO con MISMO_PERIODO_ANIO_ANTERIOR responde 400", () => {
    const servicioDs = preparar({ fecha: "2027-01-20T15:00:00Z", informes: [] });
    assert.throws(
      () => servicioDs.leerFiltros({ agrupacion: "ANIO", comparacion: "MISMO_PERIODO_ANIO_ANTERIOR" }),
      (error: { status: number }) => error.status === 400,
    );
    assert.throws(
      () => servicioDs.leerFiltros({ agrupacion: "SEMESTRE", comparacion: "MISMO_TRIMESTRE_ANIO_ANTERIOR" }),
      (error: { status: number }) => error.status === 400,
    );
  });
});

describe("agrupación SEMESTRE: indicadores y variaciones agregadas", () => {
  // S1 2027 (terminado) frente a S2 2026.
  const informes = [
    // Tuluá: informe cerrado en los cuatro trimestres.
    informe(11, 59, "2026-07-01", "Cerrado", "2026-10-05T15:00:00Z", 10),
    informe(12, 59, "2026-10-01", "Cerrado", "2027-01-05T15:00:00Z", 10),
    informe(13, 59, "2027-01-01", "Cerrado", "2027-04-05T15:00:00Z", 10),
    informe(14, 59, "2027-04-01", "Cerrado", "2027-07-05T15:00:00Z", 10),
    // Bogotá: le falta Q2 2027, así que no se compara (sumaría menos informes).
    informe(21, 60, "2026-07-01", "Cerrado", "2026-10-05T15:00:00Z", 11),
    informe(22, 60, "2026-10-01", "Cerrado", "2027-01-05T15:00:00Z", 11),
    informe(23, 60, "2027-01-01", "Cerrado", "2027-04-05T15:00:00Z", 11),
  ];
  const actividades = [
    servicio(11, "2026-08", 100), servicio(12, "2026-11", 100),
    servicio(13, "2027-02", 60), servicio(14, "2027-05", 60),
    servicio(21, "2026-08", 10), servicio(22, "2026-11", 10), servicio(23, "2027-02", 1000),
  ];
  const ds = () => preparar({ fecha: "2027-07-20T15:00:00Z", informes, actividades });
  const s1 = filtros({ anio: "2027", trimestre: "2", agrupacion: "SEMESTRE" });

  it("agrega todos los informes del semestre y compara solo congregaciones completas en ambos periodos", async () => {
    const resumen = plano(await ds().obtenerResumen(s1));
    assert.equal(resumen.contexto.periodo.etiqueta, "S1 2027");
    assert.equal(resumen.contexto.periodoComparacion.etiqueta, "S2 2026");
    assert.equal(resumen.contexto.coberturaTemporal.comparable, true);
    const asistencia = resumen.indicadores.find((i) => i.clave === "asistenciaGeneral")!;
    // valorPeriodo: todos los informes del semestre (60 + 60 + 1000).
    assert.equal(asistencia.valorPeriodo, 1120);
    // Variación: solo Tuluá (informe cerrado en los dos trimestres de cada semestre).
    assert.equal(asistencia.variacion.anterior, 200);
    assert.equal(asistencia.variacion.actual, 120);
    assert.equal(asistencia.variacion.porcentaje, -40);
    assert.equal(resumen.cobertura.unidadesComparadas, 1);
  });

  it("las alertas de variación usan el periodo agregado; las de tendencia siguen siendo trimestrales", async () => {
    const servicioDs = ds();
    const alertas = plano(await servicioDs.obtenerAlertas(s1));
    const disminucion = alertas.alertas.find((a) => a.tipo === "DISMINUCION" && a.unidad.nombre === "Tuluá")!;
    assert.match(disminucion.mensaje, /disminuyó 40 % en S1 2027 respecto a S2 2026 \(200 → 120\)/);
    assert.equal(disminucion.periodo, "S1 2027");
    assert.ok(!alertas.alertas.some((a) => a.unidad.nombre === "Bogotá" && (a.tipo === "INCREMENTO" || a.tipo === "DISMINUCION")),
      "una congregación con un trimestre sin informe cerrado no se compara");

    const unidades = plano(await servicioDs.obtenerUnidades(s1, { tipo: "CONGREGACION" }));
    const bogota = unidades.unidades.find((u) => u.unidad.nombre === "Bogotá")!;
    assert.equal(bogota.indicadores.asistenciaGeneral.porcentaje, null);
    const tulua = unidades.unidades.find((u) => u.unidad.nombre === "Tuluá")!;
    assert.equal(tulua.indicadores.asistenciaGeneral.porcentaje, -40);

    // El histórico de tendencias sigue siendo trimestral y termina en el último trimestre del periodo.
    const tendencias = plano(await servicioDs.obtenerTendencias(s1));
    assert.deepEqual(tendencias.periodos.map((p) => p.etiqueta), ["Q3 2026", "Q4 2026", "Q1 2027", "Q2 2027"]);
  });

  it("MISMO_PERIODO_ANIO_ANTERIOR compara con S1 2026 (sin cobertura: no comparable)", async () => {
    const resumen = plano(await ds().obtenerResumen(
      filtros({ anio: "2027", trimestre: "1", agrupacion: "SEMESTRE", comparacion: "MISMO_PERIODO_ANIO_ANTERIOR" })));
    assert.equal(resumen.contexto.periodoComparacion.etiqueta, "S1 2026");
    assert.equal(resumen.contexto.descripcionComparacion, "mismo semestre del año anterior (S1 2026)");
    assert.equal(resumen.contexto.coberturaTemporal.comparable, false);
    assert.equal(resumen.indicadores.find((i) => i.clave === "asistenciaGeneral")!.variacion.porcentaje, null);
  });

  it("ANIO 2027 en curso agrega los informes del año y no calcula variaciones", async () => {
    const resumen = plano(await ds().obtenerResumen(filtros({ anio: "2027", agrupacion: "ANIO" })));
    assert.equal(resumen.indicadores.find((i) => i.clave === "asistenciaGeneral")!.valorPeriodo, 1120);
    assert.equal(resumen.contexto.coberturaTemporal.enCurso, true);
    assert.equal(resumen.indicadores.find((i) => i.clave === "asistenciaGeneral")!.variacion.porcentaje, null);
  });

  it("/filtros devuelve las agrupaciones y sus comparaciones", async () => {
    const disponibles = plano(await ds().obtenerFiltrosDisponibles());
    assert.deepEqual(disponibles.agrupaciones.map((a) => [a.valor, a.comparaciones.map((c) => c.valor)]), [
      ["TRIMESTRE", ["TRIMESTRE_ANTERIOR", "MISMO_TRIMESTRE_ANIO_ANTERIOR", "PERIODO_ANTERIOR", "MISMO_PERIODO_ANIO_ANTERIOR"]],
      ["SEMESTRE", ["PERIODO_ANTERIOR", "MISMO_PERIODO_ANIO_ANTERIOR"]],
      ["ANIO", ["PERIODO_ANTERIOR"]],
    ]);
    // `comparaciones` conserva los dos modos trimestrales de siempre.
    assert.deepEqual(disponibles.comparaciones.map((c) => c.valor), ["TRIMESTRE_ANTERIOR", "MISMO_TRIMESTRE_ANIO_ANTERIOR"]);
    assert.deepEqual(disponibles.semestres.map((s) => s.trimestres), [[1, 2], [3, 4]]);
  });
});

describe("TRIMESTRE sin cambios y entrega manual frente a cierre automático", () => {
  const ds = () => preparar({ fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026 });

  it("/resumen distingue entregados manualmente, cerrados automáticamente y sin dato", async () => {
    const { cobertura, contexto } = plano(await ds().obtenerResumen(filtros({ anio: "2026", trimestre: "3" })));
    assert.equal(contexto.periodo.etiqueta, "Q3 2026");
    assert.equal(contexto.periodo.agrupacion, "TRIMESTRE");
    assert.equal(contexto.descripcionComparacion, "trimestre anterior (Q2 2026)");
    assert.equal(cobertura.entregados, 3);
    assert.equal(cobertura.conObrero, 3);
    assert.equal(cobertura.informesEsperados, 3);
    assert.equal(cobertura.trimestresEntrega, 1);
    assert.equal(cobertura.entregadosManualmente, 1);
    assert.equal(cobertura.cerradosAutomaticamente, 1);
    assert.equal(cobertura.cerradosSinDato, 1);
    assert.equal(cobertura.porcentajeEntregado, 100);
  });

  it("PERIODO_ANTERIOR en TRIMESTRE equivale a TRIMESTRE_ANTERIOR", async () => {
    const servicioDs = ds();
    const antiguo = plano(await servicioDs.obtenerResumen(filtros({ anio: "2026", trimestre: "4" })));
    const generico = plano(await servicioDs.obtenerResumen(
      filtros({ anio: "2026", trimestre: "4", comparacion: "PERIODO_ANTERIOR" })));
    const sinMarcas = (r: typeof antiguo) => ({
      ...r, contexto: { ...r.contexto, generadoEn: null, filtros: { ...r.contexto.filtros, comparacion: null } },
    });
    assert.deepEqual(sinMarcas(generico), sinMarcas(antiguo));
  });
});

describe("/tendencias: entregaPorPeriodo", () => {
  it("un elemento por trimestre del histórico, con entrega manual y automática", async () => {
    const tendencias = plano(await preparar({ fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026 })
      .obtenerTendencias(filtros({ anio: "2026", trimestre: "4" })));
    assert.deepEqual(tendencias.entregaPorPeriodo, [
      { periodo: "2026-Q3", etiqueta: "Q3 2026", anio: 2026, trimestre: 3, esperadas: 3, entregados: 3, enElaboracion: 0,
        pendientes: 0, entregadosManualmente: 1, cerradosAutomaticamente: 1, cerradosSinDato: 1 },
      { periodo: "2026-Q4", etiqueta: "Q4 2026", anio: 2026, trimestre: 4, esperadas: 3, entregados: 1, enElaboracion: 1,
        pendientes: 1, entregadosManualmente: 1, cerradosAutomaticamente: 0, cerradosSinDato: 0 },
    ]);
  });

  it("los trimestres con informes sin ámbito o que aún no comienzan llevan los conteos en null", async () => {
    const tendencias = plano(await preparar({
      fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026,
      sinAmbito: [{ periodo: "2026-07-01", cantidad: 1 }],
    }).obtenerTendencias(filtros({ anio: "2027", trimestre: "2" })));
    const porEtiqueta = new Map(tendencias.entregaPorPeriodo.map((e) => [e.etiqueta, e]));
    assert.deepEqual([...porEtiqueta.keys()], ["Q3 2026", "Q4 2026", "Q1 2027", "Q2 2027"]);
    assert.equal(porEtiqueta.get("Q3 2026")!.esperadas, null);
    assert.equal(porEtiqueta.get("Q3 2026")!.entregadosManualmente, null);
    assert.equal(porEtiqueta.get("Q4 2026")!.entregados, 1);
    // Q1 2027 en curso cuenta (como el trimestre en curso de siempre); Q2 2027 aún no comienza.
    assert.equal(porEtiqueta.get("Q1 2027")!.pendientes, 3);
    assert.equal(porEtiqueta.get("Q2 2027")!.esperadas, null);
    assert.equal(porEtiqueta.get("Q2 2027")!.pendientes, null);
  });

  it("respeta el alcance: solo las Congregaciones Ciudad con obrero del filtro", async () => {
    const tendencias = plano(await preparar({ fecha: "2027-01-20T15:00:00Z", informes: INFORMES_S2_2026 })
      .obtenerTendencias(filtros({ anio: "2026", trimestre: "4", pais_id: "3" })));
    assert.deepEqual(tendencias.entregaPorPeriodo.map((e) => [e.etiqueta, e.esperadas, e.entregados, e.pendientes]), [
      ["Q3 2026", 1, 1, 0],
      ["Q4 2026", 1, 0, 1],
    ]);
  });
});
