import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parsearFiltros } from "../../src/services/dashboardSupervision/jerarquia";
import {
  coberturaTemporal,
  comparacionAgrupada,
  descripcionComparacion,
  descripcionComparacionAgrupada,
  etiquetaAgrupado,
  fechaFinAgrupado,
  fechaFinExclusivaAgrupado,
  fechaInicioAgrupado,
  nombreAgrupado,
  periodoAgrupado,
  etiquetaPeriodo,
  fechaInicioPeriodo,
  mismoTrimestreAnioAnterior,
  nombrePeriodo,
  periodoAnterior,
  periodoComparacion,
  periodoDesdeFecha,
  periodosHistorico,
} from "../../src/services/dashboardSupervision/periodos";

describe("periodos", () => {
  it("Q3 2026 se compara con Q2 2026", () => {
    assert.deepEqual(periodoAnterior({ anio: 2026, trimestre: 3 }), { anio: 2026, trimestre: 2 });
  });

  it("Q1 2026 se compara con Q4 2025", () => {
    assert.deepEqual(periodoAnterior({ anio: 2026, trimestre: 1 }), { anio: 2025, trimestre: 4 });
  });

  it("Q3 2026 se compara con Q3 2025 en modo anual", () => {
    assert.deepEqual(mismoTrimestreAnioAnterior({ anio: 2026, trimestre: 3 }), {
      anio: 2025,
      trimestre: 3,
    });
    assert.deepEqual(
      periodoComparacion({ anio: 2026, trimestre: 3 }, "MISMO_TRIMESTRE_ANIO_ANTERIOR"),
      { anio: 2025, trimestre: 3 },
    );
  });

  it("genera histórico ordenado cruzando años", () => {
    const historico = periodosHistorico({ anio: 2026, trimestre: 2 }, 4);
    assert.deepEqual(historico.map(etiquetaPeriodo), ["Q3 2025", "Q4 2025", "Q1 2026", "Q2 2026"]);
  });

  it("etiquetas y fechas", () => {
    assert.equal(nombrePeriodo({ anio: 2026, trimestre: 3 }), "tercer trimestre de 2026");
    assert.equal(fechaInicioPeriodo({ anio: 2026, trimestre: 4 }), "2026-10-01");
  });

  it("convierte fechas al trimestre", () => {
    assert.deepEqual(periodoDesdeFecha("2026-07-01"), { anio: 2026, trimestre: 3 });
    assert.deepEqual(periodoDesdeFecha("2026-12-31"), { anio: 2026, trimestre: 4 });
    assert.equal(periodoDesdeFecha("fecha"), null);
  });
});

describe("periodos agrupados (semestre y año)", () => {
  it("el semestre contiene el trimestre indicado: S1 = T1+T2, S2 = T3+T4", () => {
    const s2 = periodoAgrupado({ anio: 2026, trimestre: 3 }, "SEMESTRE");
    assert.deepEqual(s2.trimestres, [{ anio: 2026, trimestre: 3 }, { anio: 2026, trimestre: 4 }]);
    assert.deepEqual(periodoAgrupado({ anio: 2026, trimestre: 4 }, "SEMESTRE"), s2);
    const s1 = periodoAgrupado({ anio: 2027, trimestre: 2 }, "SEMESTRE");
    assert.equal(s1.numero, 1);
    assert.deepEqual(s1.trimestres.map((t) => t.trimestre), [1, 2]);
  });

  it("etiquetas, nombres y fechas de inicio y fin", () => {
    const s2 = periodoAgrupado({ anio: 2026, trimestre: 3 }, "SEMESTRE");
    assert.equal(etiquetaAgrupado(s2), "S2 2026");
    assert.equal(nombreAgrupado(s2), "segundo semestre de 2026");
    assert.equal(fechaInicioAgrupado(s2), "2026-07-01");
    assert.equal(fechaFinAgrupado(s2), "2026-12-31");
    assert.equal(fechaFinExclusivaAgrupado(s2), "2027-01-01");

    const s1 = periodoAgrupado({ anio: 2028, trimestre: 1 }, "SEMESTRE");
    assert.equal(fechaFinAgrupado(s1), "2028-06-30");

    const anio = periodoAgrupado({ anio: 2027, trimestre: 2 }, "ANIO");
    assert.equal(etiquetaAgrupado(anio), "2027");
    assert.equal(nombreAgrupado(anio), "año 2027");
    assert.equal(fechaInicioAgrupado(anio), "2027-01-01");
    assert.equal(fechaFinAgrupado(anio), "2027-12-31");
    assert.equal(anio.trimestres.length, 4);
  });

  it("comparaciones válidas de cada agrupación", () => {
    const s1 = periodoAgrupado({ anio: 2027, trimestre: 1 }, "SEMESTRE");
    assert.equal(etiquetaAgrupado(comparacionAgrupada(s1, "PERIODO_ANTERIOR")!), "S2 2026");
    assert.equal(etiquetaAgrupado(comparacionAgrupada(s1, "MISMO_PERIODO_ANIO_ANTERIOR")!), "S1 2026");
    const s2 = periodoAgrupado({ anio: 2027, trimestre: 4 }, "SEMESTRE");
    assert.equal(etiquetaAgrupado(comparacionAgrupada(s2, "PERIODO_ANTERIOR")!), "S1 2027");
    assert.equal(descripcionComparacionAgrupada("PERIODO_ANTERIOR", comparacionAgrupada(s2, "PERIODO_ANTERIOR")!),
      "semestre anterior (S1 2027)");
    assert.equal(descripcionComparacionAgrupada("MISMO_PERIODO_ANIO_ANTERIOR", comparacionAgrupada(s2, "MISMO_PERIODO_ANIO_ANTERIOR")!),
      "mismo semestre del año anterior (S2 2026)");

    const anio = periodoAgrupado({ anio: 2027, trimestre: 1 }, "ANIO");
    const anterior = comparacionAgrupada(anio, "PERIODO_ANTERIOR")!;
    assert.equal(etiquetaAgrupado(anterior), "2026");
    assert.equal(descripcionComparacionAgrupada("PERIODO_ANTERIOR", anterior), "año anterior (2026)");
  });

  it("comparaciones no válidas devuelven null (y 400 al leer los filtros)", () => {
    const anio = periodoAgrupado({ anio: 2027, trimestre: 1 }, "ANIO");
    assert.equal(comparacionAgrupada(anio, "MISMO_PERIODO_ANIO_ANTERIOR"), null);
    const s1 = periodoAgrupado({ anio: 2027, trimestre: 1 }, "SEMESTRE");
    assert.equal(comparacionAgrupada(s1, "TRIMESTRE_ANTERIOR"), null);
    assert.equal(comparacionAgrupada(s1, "MISMO_TRIMESTRE_ANIO_ANTERIOR"), null);

    const activo = { anio: 2027, trimestre: 1 };
    const anual = parsearFiltros({ agrupacion: "ANIO", comparacion: "MISMO_PERIODO_ANIO_ANTERIOR" }, activo);
    assert.equal(anual.ok, false);
    assert.equal(parsearFiltros({ agrupacion: "SEMESTRE", comparacion: "TRIMESTRE_ANTERIOR" }, activo).ok, false);
    assert.equal(parsearFiltros({ agrupacion: "MES" }, activo).ok, false);
  });

  it("por defecto SEMESTRE y ANIO comparan con el periodo anterior", () => {
    const activo = { anio: 2027, trimestre: 1 };
    const semestre = parsearFiltros({ agrupacion: "semestre" }, activo);
    assert.ok(semestre.ok && semestre.valor.agrupacion === "SEMESTRE" && semestre.valor.comparacion === "PERIODO_ANTERIOR");
    const anio = parsearFiltros({ agrupacion: "ANIO", comparacion: "PERIODO_ANTERIOR" }, activo);
    assert.ok(anio.ok && anio.valor.agrupacion === "ANIO");
  });

  it("TRIMESTRE sin cambios: mismos valores por defecto y comparaciones antiguas y genéricas equivalentes", () => {
    const activo = { anio: 2026, trimestre: 3 };
    const r = parsearFiltros({}, activo);
    assert.ok(r.ok && r.valor.agrupacion === "TRIMESTRE" && r.valor.comparacion === "TRIMESTRE_ANTERIOR");
    for (const [antiguo, generico] of [
      ["TRIMESTRE_ANTERIOR", "PERIODO_ANTERIOR"],
      ["MISMO_TRIMESTRE_ANIO_ANTERIOR", "MISMO_PERIODO_ANIO_ANTERIOR"],
    ] as const) {
      assert.ok(parsearFiltros({ comparacion: antiguo }, activo).ok);
      assert.ok(parsearFiltros({ comparacion: generico }, activo).ok);
      assert.deepEqual(periodoComparacion(activo, generico), periodoComparacion(activo, antiguo));
      assert.equal(descripcionComparacion(generico, periodoComparacion(activo, generico)),
        descripcionComparacion(antiguo, periodoComparacion(activo, antiguo)));
    }
    const trimestre = periodoAgrupado(activo, "TRIMESTRE");
    assert.deepEqual(trimestre.trimestres, [activo]);
    assert.equal(etiquetaAgrupado(trimestre), "Q3 2026");
    assert.equal(nombreAgrupado(trimestre), "tercer trimestre de 2026");
    assert.equal(etiquetaAgrupado(comparacionAgrupada(trimestre, "TRIMESTRE_ANTERIOR")!), "Q2 2026");
    assert.equal(etiquetaAgrupado(comparacionAgrupada(trimestre, "MISMO_TRIMESTRE_ANIO_ANTERIOR")!), "Q3 2025");
    assert.equal(fechaFinAgrupado(trimestre), "2026-09-30");
  });

  it("cobertura: un periodo agrupado que empieza antes del inicio de cobertura es parcial y no comparable", () => {
    const fecha = new Date("2027-03-01T15:00:00Z");
    const anio2026 = periodoAgrupado({ anio: 2026, trimestre: 1 }, "ANIO");
    const cobertura = coberturaTemporal(anio2026, comparacionAgrupada(anio2026, "PERIODO_ANTERIOR")!, "2026-07-01", fecha);
    assert.equal(cobertura.sinCobertura, false);
    assert.equal(cobertura.coberturaParcial, true);
    assert.equal(cobertura.comparable, false);
    assert.match(cobertura.mensaje, /Cobertura parcial/);

    const s1 = periodoAgrupado({ anio: 2026, trimestre: 1 }, "SEMESTRE");
    assert.equal(coberturaTemporal(s1, comparacionAgrupada(s1, "PERIODO_ANTERIOR")!, "2026-07-01", fecha).sinCobertura, true);

    // S1 2027 terminado frente a S2 2026 (cubierto): comparable.
    const s1b = periodoAgrupado({ anio: 2027, trimestre: 1 }, "SEMESTRE");
    const julio = new Date("2027-07-20T15:00:00Z");
    assert.equal(coberturaTemporal(s1b, comparacionAgrupada(s1b, "PERIODO_ANTERIOR")!, "2026-07-01", julio).comparable, true);
    assert.equal(coberturaTemporal(s1b, comparacionAgrupada(s1b, "PERIODO_ANTERIOR")!, "2026-07-01", fecha).enCurso, true);
  });
});
