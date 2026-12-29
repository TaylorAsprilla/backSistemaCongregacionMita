import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { Request } from "express";
import type * as Autorizacion from "../../src/helpers/informe-autorizado";

const preparar = (
  permisos: string[],
  paises: number[] | null = null,
  fallo = false,
  propietarioInforme = 1,
  informeDePrueba = false,
) => {
  const llamadas: { where: { id: string; usuario_id?: { in: number[] } } }[] = [];
  const exports: Partial<typeof Autorizacion> = {};
  let consultasContexto = 0;
  const paisesConsultados: number[][] = [];
  runInNewContext(readFileSync(require.resolve("../../src/helpers/informe-autorizado"), "utf8"), {
    exports,
    console,
    require: (nombre: string) => {
      switch (nombre) {
        case "sequelize": return { Op: { in: "in" } };
        case "../enum/roles.enum": return { ROLES_ID: { ADMINISTRADOR: "1" } };
        case "../enum/informe.enum": return {
          ESTADO_INFORME_ENUM: { CERRADO: "Cerrado" },
        };
        case "../models/informe.model": return {
          __esModule: true,
          default: {
            findOne: async (opciones: typeof llamadas[number]) => {
              llamadas.push(opciones);
              return {
                getDataValue: (campo: string) =>
                  campo === "id" ? 12
                    : campo === "usuario_id" ? propietarioInforme
                    : campo === "es_prueba" ? informeDePrueba
                    : null,
              };
            },
          },
        };
        case "../models/informeResponsable.model": return {
          __esModule: true,
          default: { findOne: async () => null },
        };
        case "../services/dashboardSupervision/consultas": return {
          obtenerPermisosUsuario: async () => {
            if (fallo) throw new Error("permisos no disponibles");
            return permisos;
          },
        };
        case "../services/supervisionPais.authorization": return {
          obtenerContextoObreroPais: async () => {
            consultasContexto++;
            return paises ? { paises } : null;
          },
          obtenerObrerosAsignadosAlPais: async (ids: number[]) => {
            paisesConsultados.push([...ids]);
            return [8, 9];
          },
        };
        case "../services/supervisionObrero.authorization": return {
          obtenerContextoObrero: async () => null,
        };
        case "../services/informeResponsables": return {
          obtenerAmbitosResponsabilidad: async () => [],
        };
        case "./informePrueba": return require("../../src/helpers/informePrueba");
        default: throw new Error(`Dependencia inesperada: ${nombre}`);
      }
    },
  });
  const consultar = exports.obtenerInformeAutorizado;
  if (!consultar) throw new Error("Falta obtenerInformeAutorizado");
  const request = (id?: number) => ({ id } as Request & { id?: number });
  return {
    consultar, llamadas, request,
    consultasContexto: () => consultasContexto,
    paisesConsultados: () => paisesConsultados,
  };
};

describe("lectura de informes por rol", () => {
  it("el administrador puede consultar otro obrero aunque también tenga rol de obrero país", async () => {
    const prueba = preparar(["1", "2"], [1]);
    await prueba.consultar(prueba.request(1), "12");
    assert.equal(prueba.llamadas[0].where.id, "12");
    assert.equal(prueba.llamadas[0].where.usuario_id, undefined);
    assert.equal(prueba.consultasContexto(), 0);
  });

  it("un usuario no administrador solo consulta sus informes o unidades asignadas", async () => {
    const prueba = preparar(["4"]);
    await prueba.consultar(prueba.request(1), "12");
    assert.equal(prueba.llamadas[0].where.id, "12");
  });

  it("el obrero país conserva exclusivamente los autores de su alcance", async () => {
    const prueba = preparar(["2"], [1], false, 8);
    await prueba.consultar(prueba.request(1), "12");
    assert.equal(prueba.llamadas[0].where.id, "12");
  });

  it("el obrero país con varios países consulta los autores de todos sus países y de ningún otro", async () => {
    const prueba = preparar(["2"], [1, 2], false, 8);
    await prueba.consultar(prueba.request(1), "12");
    assert.deepEqual(JSON.parse(JSON.stringify(prueba.paisesConsultados())), [[1, 2]]);
    const porPropietario = prueba.llamadas.find((llamada) => llamada.where.usuario_id);
    assert.deepEqual(JSON.parse(JSON.stringify(porPropietario?.where.usuario_id)), { in: [1, 8, 9] });
  });

  describe("informes de práctica", () => {
    it("el dueño lo lee", async () => {
      const prueba = preparar(["4"], null, false, 5, true);
      assert.ok(await prueba.consultar(prueba.request(5), "12"));
    });

    it("el Obrero País no lee el de un obrero de su alcance", async () => {
      const prueba = preparar(["2"], [1], false, 8, true);
      assert.equal(await prueba.consultar(prueba.request(1), "12"), null);
    });

    it("otro obrero de la misma unidad tampoco lo lee", async () => {
      const prueba = preparar(["4"], null, false, 5, true);
      assert.equal(await prueba.consultar(prueba.request(6), "12"), null);
    });

    it("el ADMINISTRADOR sí lo lee", async () => {
      const prueba = preparar(["1"], null, false, 5, true);
      assert.ok(await prueba.consultar(prueba.request(99), "12"));
    });
  });

  it("no consulta informes sin usuario autenticado", async () => {
    const prueba = preparar(["1"]);
    assert.equal(await prueba.consultar(prueba.request(), "12"), null);
    assert.equal(prueba.llamadas.length, 0);
  });

  it("no concede acceso si falla la consulta de permisos", async () => {
    const prueba = preparar([], null, true);
    await assert.rejects(prueba.consultar(prueba.request(1), "12"), /permisos no disponibles/);
    assert.equal(prueba.llamadas.length, 0);
  });
});
