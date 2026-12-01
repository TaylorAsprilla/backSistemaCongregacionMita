import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type * as ControladorPais from "../../src/controllers/supervisionPais.controller";
import type * as Middleware from "../../src/middlewares/validar-supervision-pais";
import * as alcance from "../../src/services/supervisionPais.scope";

/** Obrero País con más de un país activo asignado. */

const plano = <T>(valor: T): T => JSON.parse(JSON.stringify(valor));

describe("alcance de países del Obrero País", () => {
  const catalogo = [
    { id: 4, nombre: "Perú" },
    { id: 2, nombre: "Colombia" },
    { id: 3, nombre: "Argentina" },
    { id: 9, nombre: "Ecuador" },
  ];

  it("ordena sus países alfabéticamente y omite los que no son suyos", () => {
    assert.deepEqual(alcance.ordenarPaisesAsignados([4, 2], catalogo), [
      { id: 2, nombre: "Colombia" },
      { id: 4, nombre: "Perú" },
    ]);
  });

  it("elige el solicitado si es suyo, rechaza uno ajeno y por defecto usa el primero alfabético", () => {
    const asignados = alcance.ordenarPaisesAsignados([4, 2], catalogo);
    assert.equal(alcance.resolverPaisSupervision(asignados, 4), 4);
    assert.equal(alcance.resolverPaisSupervision(asignados, 3), null);
    assert.equal(alcance.resolverPaisSupervision(asignados, null), 2);
    assert.equal(alcance.resolverPaisSupervision([], null), null);
  });
});

const cargarMiddleware = (paises: number[] | null) => {
  const exports: Partial<typeof Middleware> & { default?: typeof Middleware.default } = {};
  runInNewContext(readFileSync(require.resolve("../../src/middlewares/validar-supervision-pais"), "utf8"), {
    exports, console,
    require: (nombre: string) => {
      if (nombre === "../services/supervisionPais.authorization") {
        return { obtenerContextoObreroPais: async () => (paises ? { paises } : null) };
      }
      throw new Error(`Dependencia inesperada: ${nombre}`);
    },
  });
  return exports.default!;
};

const ejecutarMiddleware = async (paises: number[] | null) => {
  const req: Record<string, unknown> = { id: 7 };
  const respuesta = { status: 200, body: null as unknown, siguiente: false };
  const res = {
    status(codigo: number) { respuesta.status = codigo; return res; },
    json(body: unknown) { respuesta.body = body; return res; },
  };
  await cargarMiddleware(paises)(req as never, res as never, () => { respuesta.siguiente = true; });
  return { req, respuesta };
};

describe("validar-supervision-pais", () => {
  it("con varios países deja pasar y entrega todos sus países", async () => {
    const { req, respuesta } = await ejecutarMiddleware([4, 2]);
    assert.equal(respuesta.siguiente, true);
    assert.deepEqual(plano(req.paisesSupervisionIds), [4, 2]);
    assert.equal(req.paisSupervisionId, undefined);
  });

  it("con un solo país, igual que siempre", async () => {
    const { req, respuesta } = await ejecutarMiddleware([2]);
    assert.equal(respuesta.siguiente, true);
    assert.equal(req.paisSupervisionId, 2);
  });

  it("sin países o sin permiso de Obrero País responde 403", async () => {
    for (const paises of [[], null]) {
      const { respuesta } = await ejecutarMiddleware(paises);
      assert.equal(respuesta.status, 403);
      assert.equal(respuesta.siguiente, false);
    }
  });
});

class ErrorDashboardFalso extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

const cargarControlador = () => {
  const llamadas: Record<string, unknown>[] = [];
  const exports: Partial<typeof ControladorPais> = {};
  const entero = (valor: unknown) => (valor === undefined ? null : Number(valor));
  const filtrosDisponibles = {
    paises: [{ id: 4, nombre: "Perú" }, { id: 2, nombre: "Colombia" }, { id: 3, nombre: "Argentina" }],
    congregaciones: [
      { id: 59, nombre: "Tuluá", pais_id: 2 },
      { id: 80, nombre: "Lima", pais_id: 4 },
      { id: 70, nombre: "Rosario", pais_id: 3 },
    ],
    campos: [{ id: 111, nombre: "Campo Lima", congregacion_id: 80 }, { id: 112, nombre: "Campo Rosario", congregacion_id: 70 }],
  };
  runInNewContext(readFileSync(require.resolve("../../src/controllers/supervisionPais.controller"), "utf8"), {
    exports, console,
    require: (nombre: string) => {
      switch (nombre) {
        case "../services/dashboardSupervision.service": return {
          ErrorDashboard: ErrorDashboardFalso,
          leerFiltros: (query: Record<string, unknown>) => ({
            anio: 2026, trimestre: 4, comparacion: "TRIMESTRE_ANTERIOR", agrupacion: "TRIMESTRE",
            pais_id: entero(query.pais_id), congregacion_id: entero(query.congregacion_id), campo_id: entero(query.campo_id),
          }),
          obtenerFiltrosDisponibles: async () => filtrosDisponibles,
          obtenerResumen: async (filtros: Record<string, unknown>) => {
            llamadas.push(filtros);
            return { ok: true };
          },
          obtenerDetalleUnidad: async (filtros: Record<string, unknown>) => {
            llamadas.push(filtros);
            return { ok: true };
          },
        };
        case "../services/supervisionPais.scope": return alcance;
        default: return {};
      }
    },
  });
  return { controlador: exports as typeof ControladorPais, llamadas };
};

const ejecutar = async (manejador: (req: never, res: never) => unknown, req: Record<string, unknown>) => {
  const respuesta: { status: number; body: Record<string, any> } = { status: 200, body: {} };
  const res = {
    status(codigo: number) { respuesta.status = codigo; return res; },
    json(body: Record<string, unknown>) { respuesta.body = body; return res; },
  };
  await manejador(req as never, res as never);
  return respuesta;
};

describe("/api/supervision-pais con varios países", () => {
  const sesion = { paisesSupervisionIds: [4, 2] };

  it("/filtros devuelve paisesAsignados en orden alfabético y solo sus congregaciones", async () => {
    const { controlador } = cargarControlador();
    const r = await ejecutar(controlador.getFiltrosSupervisionPais, { ...sesion, query: {} });
    assert.equal(r.status, 200);
    assert.deepEqual(plano(r.body.filtros.paisesAsignados), [{ id: 2, nombre: "Colombia" }, { id: 4, nombre: "Perú" }]);
    assert.deepEqual(plano(r.body.filtros.paises.map((p: { id: number }) => p.id)).sort(), [2, 4]);
    assert.deepEqual(plano(r.body.filtros.congregaciones.map((c: { id: number }) => c.id)), [59, 80]);
    assert.deepEqual(plano(r.body.filtros.campos.map((c: { id: number }) => c.id)), [111]);
  });

  it("elige el país indicado, por defecto el primero alfabético, y rechaza uno ajeno", async () => {
    const { controlador, llamadas } = cargarControlador();
    const peru = await ejecutar(controlador.getResumenSupervisionPais, { ...sesion, query: { pais_id: "4" } });
    assert.equal(peru.status, 200);
    assert.equal(llamadas[0].pais_id, 4);

    const porDefecto = await ejecutar(controlador.getResumenSupervisionPais, { ...sesion, query: {} });
    assert.equal(porDefecto.status, 200);
    assert.equal(llamadas[1].pais_id, 2);

    const ajeno = await ejecutar(controlador.getResumenSupervisionPais, { ...sesion, query: { pais_id: "3" } });
    assert.equal(ajeno.status, 403);
    assert.equal(llamadas.length, 2);
  });

  it("el detalle admite unidades de cualquiera de sus países, nunca de otro", async () => {
    const { controlador, llamadas } = cargarControlador();
    const lima = await ejecutar(controlador.getDetalleUnidadSupervisionPais,
      { ...sesion, params: { tipo: "CONGREGACION", id: "80" }, query: { pais_id: "4" } });
    assert.equal(lima.status, 200);
    const pais = await ejecutar(controlador.getDetalleUnidadSupervisionPais,
      { ...sesion, params: { tipo: "PAIS", id: "4" }, query: {} });
    assert.equal(pais.status, 200);
    const rosario = await ejecutar(controlador.getDetalleUnidadSupervisionPais,
      { ...sesion, params: { tipo: "CONGREGACION", id: "70" }, query: {} });
    assert.equal(rosario.status, 404);
    const otroPais = await ejecutar(controlador.getDetalleUnidadSupervisionPais,
      { ...sesion, params: { tipo: "PAIS", id: "3" }, query: {} });
    assert.equal(otroPais.status, 404);
    assert.equal(llamadas.length, 2);
  });

  it("con un solo país todo funciona como siempre (se impone su país)", async () => {
    const { controlador, llamadas } = cargarControlador();
    const r = await ejecutar(controlador.getResumenSupervisionPais, { paisSupervisionId: 2, query: {} });
    assert.equal(r.status, 200);
    assert.equal(llamadas[0].pais_id, 2);
    const ajeno = await ejecutar(controlador.getResumenSupervisionPais, { paisSupervisionId: 2, query: { pais_id: "4" } });
    assert.equal(ajeno.status, 403);
    const filtros = await ejecutar(controlador.getFiltrosSupervisionPais, { paisSupervisionId: 2, query: {} });
    assert.deepEqual(plano(filtros.body.filtros.paisesAsignados), [{ id: 2, nombre: "Colombia" }]);
    const sinPais = await ejecutar(controlador.getResumenSupervisionPais, { query: {} });
    assert.equal(sinPais.status, 403);
  });
});
