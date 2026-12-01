import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertaSeccionesSinRegistros,
  alertaSinObrero,
  ORDEN_TIPOS_ALERTA,
} from "../../src/services/dashboardSupervision/alertas";
import { crearAgregado } from "../../src/services/dashboardSupervision/metricas";

const unidad = { tipo: "CONGREGACION", id: 3, nombre: "Bogotá" } as any;

const informeCompleto = () => {
  const ag = crearAgregado();
  ag.informes = 1;
  ag.secciones.act = 1;
  ag.secciones.vis = 1;
  ag.valores["esp.total"] = 4;
  ag.valores["logros"] = 2;
  ag.valores["metas"] = 3;
  return ag;
};

test("un informe cerrado con todas las secciones esperadas no genera alerta", () => {
  assert.equal(alertaSeccionesSinRegistros(unidad, informeCompleto(), "Q3 2026"), null);
});

test("sin informe cerrado no se evalúan las secciones", () => {
  assert.equal(alertaSeccionesSinRegistros(unidad, crearAgregado(), "Q3 2026"), null);
});

test("lista las secciones sin registros y aclara que puede no requerir acción", () => {
  const ag = informeCompleto();
  ag.secciones.vis = 0;
  delete ag.valores["metas"];
  const alerta = alertaSeccionesSinRegistros(unidad, ag, "Q3 2026")!;

  assert.equal(alerta.tipo, "SECCIONES_SIN_REGISTROS");
  assert.equal(alerta.nivel, "ATENCION");
  assert.equal(alerta.id, "CONGREGACION-3-SECCIONES_SIN_REGISTROS");
  assert.deepEqual(alerta.detalle.secciones, ["Visitas", "Metas"]);
  assert.match(alerta.mensaje, /Q3 2026.*congregación ciudad Bogotá.*secciones: Visitas, Metas/);
  assert.match(alerta.mensaje, /no requiere acción/);
});

test("una sola sección usa el singular", () => {
  const ag = informeCompleto();
  ag.valores["logros"] = 0;
  const alerta = alertaSeccionesSinRegistros(unidad, ag, "Q3 2026")!;
  assert.deepEqual(alerta.detalle.secciones, ["Logros"]);
  assert.match(alerta.mensaje, /en la sección Logros\./);
});

test("congregación sin obrero: alerta de atención con el periodo", () => {
  const alerta = alertaSinObrero(unidad, "Q3 2026");
  assert.equal(alerta.tipo, "SIN_OBRERO");
  assert.equal(alerta.nivel, "ATENCION");
  assert.match(alerta.mensaje, /^La congregación ciudad Bogotá no tiene obrero asignado.*Q3 2026/);
});

test("las alertas nuevas se ordenan junto a las de atención", () => {
  assert.ok(ORDEN_TIPOS_ALERTA.indexOf("SIN_OBRERO") < ORDEN_TIPOS_ALERTA.indexOf("INCREMENTO"));
  assert.ok(ORDEN_TIPOS_ALERTA.indexOf("SECCIONES_SIN_REGISTROS") < ORDEN_TIPOS_ALERTA.indexOf("INCREMENTO"));
});

import { cuentaEnEstadisticas } from "../../src/services/dashboardSupervision/alcance";

test("las Congregaciones Ciudad y Campo sin obrero no cuentan en las estadísticas; País siempre", () => {
  const unidadDe = (tipo: string, obreros: number[]) => ({ ref: { tipo }, obreros });
  assert.equal(cuentaEnEstadisticas(unidadDe("CONGREGACION", [])), false);
  assert.equal(cuentaEnEstadisticas(unidadDe("CAMPO", [])), false);
  assert.equal(cuentaEnEstadisticas(unidadDe("CONGREGACION", [5])), true);
  assert.equal(cuentaEnEstadisticas(unidadDe("CAMPO", [5, 6])), true);
  assert.equal(cuentaEnEstadisticas(unidadDe("PAIS", [])), true);
});
