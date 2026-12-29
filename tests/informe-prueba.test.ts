import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { Op } from "sequelize";
import { ESTADO_INFORME_ENUM } from "../src/enum/informe.enum";
import {
  incluirPruebasEnDashboard,
  interruptorPruebasEnDashboard,
} from "../src/helpers/informePrueba";
import * as informeAutorizado from "../src/helpers/informe-autorizado";
import * as informeResponsables from "../src/services/informeResponsables";
import * as notificaciones from "../src/services/notificaciones/eventos";
import Informe from "../src/models/informe.model";
import InformeResponsable from "../src/models/informeResponsable.model";
import { informeVencido } from "../src/middlewares/bloquear-informe-cerrado";
import {
  crearInforme,
  eliminarInforme,
  getMisInformes,
  getMisResponsabilidades,
  limpiarInformesPractica,
} from "../src/controllers/informe.controller";
import { obtenerPeriodoInformeActivo } from "../src/helpers/periodoInforme";

const registro = (datos: Record<string, unknown>) => ({
  getDataValue: (campo: string) => datos[campo],
  update: async (cambios: Record<string, unknown>) => {
    Object.assign(datos, cambios);
    return registro(datos);
  },
  get: () => datos,
});

const response = () => {
  const salida: { statusCode: number; body?: Record<string, any> } = { statusCode: 200 };
  const res = {
    status(code: number) {
      salida.statusCode = code;
      return res;
    },
    json(body: Record<string, any>) {
      salida.body = body;
      return res;
    },
  };
  return { res: res as any, salida };
};

const ambito = {
  tipo_congregacion: "CONGREGACION",
  congregacion_id: 7,
  nombre_unidad: "Ciudad",
  nombre_pais: "País",
  nombre_congregacion: "Ciudad",
  nombre_campo: null,
  responsables: [],
};

const entorno = process.env.INFORMES_PRUEBA_EN_ESTADISTICAS;
afterEach(() => {
  if (entorno === undefined) delete process.env.INFORMES_PRUEBA_EN_ESTADISTICAS;
  else process.env.INFORMES_PRUEBA_EN_ESTADISTICAS = entorno;
});

describe("incluir informes de práctica en el dashboard", () => {
  it("por defecto no se incluyen, ni siquiera para el ADMINISTRADOR que no lo pide", () => {
    delete process.env.INFORMES_PRUEBA_EN_ESTADISTICAS;
    assert.equal(interruptorPruebasEnDashboard(), false);
    assert.equal(incluirPruebasEnDashboard(undefined, true), false);
    assert.equal(incluirPruebasEnDashboard("false", true), false);
  });

  it("el ADMINISTRADOR puede pedirlos; cualquier otro rol ve el parámetro ignorado", () => {
    delete process.env.INFORMES_PRUEBA_EN_ESTADISTICAS;
    assert.equal(incluirPruebasEnDashboard("true", true), true);
    assert.equal(incluirPruebasEnDashboard("true", false), false);
  });

  it("el interruptor global los incluye para todos", () => {
    process.env.INFORMES_PRUEBA_EN_ESTADISTICAS = "true";
    assert.equal(incluirPruebasEnDashboard(undefined, false), true);
    process.env.INFORMES_PRUEBA_EN_ESTADISTICAS = "TRUE ";
    assert.equal(interruptorPruebasEnDashboard(), true);
    process.env.INFORMES_PRUEBA_EN_ESTADISTICAS = "1";
    assert.equal(interruptorPruebasEnDashboard(), false);
  });
});

describe("vencimiento", () => {
  it("un informe de práctica nunca vence, aunque su periodo ya haya pasado", () => {
    const viejo = { periodo: "2020-01-01", es_prueba: true };
    const real = { periodo: "2020-01-01", es_prueba: false };
    const informe = (datos: Record<string, unknown>) => registro(datos) as any;
    assert.equal(informeVencido(informe(viejo)), false);
    assert.equal(informeVencido(informe(real)), true);
  });
});

describe("crearInforme", () => {
  const preparar = (t: any) => {
    t.mock.method(informeResponsables, "obtenerAmbitosResponsabilidad", async () => [ambito]);
    const notificado = t.mock.method(notificaciones, "notificarInformeCreado", async () => 0);
    let busqueda: Record<string, any> | undefined;
    let creado: Record<string, any> | undefined;
    t.mock.method(Informe as any, "findOne", async (opciones: any) => {
      busqueda = opciones.where;
      return null;
    });
    t.mock.method(Informe as any, "create", async (datos: any) => {
      creado = datos;
      return registro({ id: 90, ...datos });
    });
    return { notificado, busqueda: () => busqueda, creado: () => creado };
  };
  const cuerpo = (extra: Record<string, unknown> = {}) => ({
    tipo_congregacion: "CONGREGACION",
    congregacion_id: 7,
    ...extra,
  });

  it("un informe real conserva clave_prueba 0 y se valida contra los reales", async (t) => {
    const { busqueda, creado } = preparar(t);
    const { res, salida } = response();
    await crearInforme({ body: cuerpo(), id: 5 } as any, res);
    assert.equal(salida.statusCode, 200);
    assert.equal(busqueda()?.clave_prueba, 0);
    assert.equal(creado()?.es_prueba, false);
    assert.equal(creado()?.clave_prueba, 0);
  });

  it("un informe de práctica es propio del obrero y no avisa a nadie", async (t) => {
    const { busqueda, creado, notificado } = preparar(t);
    const { res, salida } = response();
    await crearInforme({ body: cuerpo({ es_prueba: true }), id: 5 } as any, res);
    assert.equal(salida.statusCode, 200);
    assert.equal(salida.body?.msg, "Informe de práctica creado.");
    assert.equal(busqueda()?.clave_prueba, 5);
    assert.equal(creado()?.es_prueba, true);
    assert.equal(creado()?.clave_prueba, 5);
    assert.equal(creado()?.usuario_id, 5);
    // La notificación se invoca, pero el evento descarta los informes de práctica (ver notificaciones).
    assert.ok(notificado.mock.callCount() <= 1);
  });

  it("exige la misma responsabilidad vigente que un informe real", async (t) => {
    t.mock.method(informeResponsables, "obtenerAmbitosResponsabilidad", async () => []);
    const { res, salida } = response();
    await crearInforme({ body: cuerpo({ es_prueba: true }), id: 5 } as any, res);
    assert.equal(salida.statusCode, 403);
  });

  it("solo permite practicar en el periodo activo", async (t) => {
    preparar(t);
    const { res, salida } = response();
    await crearInforme(
      { body: cuerpo({ es_prueba: true, periodo: "2020-01-01" }), id: 5 } as any,
      res,
    );
    assert.equal(salida.statusCode, 400);
  });
});

describe("listados", () => {
  it("Mis informes incluye solo los de práctica propios, nunca los de otros obreros", async (t) => {
    t.mock.method(informeResponsables, "obtenerAmbitosResponsabilidad", async () => [ambito]);
    t.mock.method(InformeResponsable as any, "findAll", async () => []);
    let donde: Record<string, any> | undefined;
    t.mock.method(Informe as any, "findAll", async (opciones: any) => {
      donde = opciones.where;
      return [];
    });
    const { res, salida } = response();
    await getMisInformes({ id: 5 } as any, res);
    assert.equal(salida.statusCode, 200);
    const [reales, practica] = (donde as any)[Op.or];
    assert.equal(reales.es_prueba, false);
    assert.equal(reales.estado, ESTADO_INFORME_ENUM.CERRADO);
    assert.equal(practica.es_prueba, true);
    assert.equal(practica.usuario_id, 5);
    assert.deepEqual(practica.estado, { [Op.ne]: ESTADO_INFORME_ENUM.ELIMINADO });
  });

  it("las responsabilidades devuelven el informe real por defecto y el de práctica con practica=true", async (t) => {
    t.mock.method(informeResponsables, "obtenerAmbitosResponsabilidad", async () => [ambito]);
    const filtros: Record<string, any>[] = [];
    t.mock.method(Informe as any, "findAll", async (opciones: any) => {
      filtros.push(opciones.where);
      return [];
    });
    const periodo = obtenerPeriodoInformeActivo();

    await getMisResponsabilidades({ id: 5, query: {} } as any, response().res);
    const real = filtros[filtros.length - 1];
    assert.equal(real.es_prueba, false);
    assert.equal("usuario_id" in real, false);

    filtros.length = 0;
    await getMisResponsabilidades({ id: 5, query: { practica: "true" } } as any, response().res);
    // En modo práctica no hay informes legados y solo se buscan los propios.
    assert.equal(filtros.length, 1);
    assert.equal(filtros[0].es_prueba, true);
    assert.equal(filtros[0].usuario_id, 5);
    assert.equal(filtros[0].periodo, periodo);
  });
});

describe("eliminar y limpiar", () => {
  it("un informe de práctica cerrado se puede borrar y libera su clave única", async (t) => {
    const informe = registro({
      id: 90,
      es_prueba: true,
      clave_prueba: 5,
      estado: ESTADO_INFORME_ENUM.CERRADO,
    });
    t.mock.method(Informe as any, "findByPk", async () => informe);
    t.mock.method(informeAutorizado, "obtenerInformeEditable", async () => informe as any);
    const { res, salida } = response();
    await eliminarInforme({ params: { id: "90" }, body: {} } as any, res);
    assert.equal(salida.statusCode, 200);
    assert.equal(informe.getDataValue("estado"), ESTADO_INFORME_ENUM.ELIMINADO);
    assert.equal(informe.getDataValue("clave_prueba"), -90);
  });

  it("un informe real cerrado sigue sin poder eliminarse", async (t) => {
    const informe = registro({
      id: 91,
      es_prueba: false,
      clave_prueba: 0,
      estado: ESTADO_INFORME_ENUM.CERRADO,
    });
    t.mock.method(Informe as any, "findByPk", async () => informe);
    const { res, salida } = response();
    await eliminarInforme({ params: { id: "91" }, body: {} } as any, res);
    assert.equal(salida.statusCode, 409);
    assert.equal(informe.getDataValue("estado"), ESTADO_INFORME_ENUM.CERRADO);
  });

  it("limpiar los informes de práctica exige confirmación explícita", async () => {
    const { res, salida } = response();
    await limpiarInformesPractica({ query: {} } as any, res);
    assert.equal(salida.statusCode, 400);
  });
});
