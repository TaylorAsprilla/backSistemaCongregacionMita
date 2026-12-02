import assert from "node:assert/strict";
import { test } from "node:test";
import { Model } from "sequelize";
import db, { enTransaccionPropia, protegerModeloDeSeccion } from "../src/database/connection";
import Meta from "../src/models/meta.model";
import Usuario from "../src/models/usuario.model";
import Congregacion from "../src/models/congregacion.model";
import Genero from "../src/models/genero.model";
import { quitarCredenciales } from "../src/helpers/sinCredenciales";

/* ------------------------------------------------------------------ */
/* B1: las escrituras de sección nunca dejan transacciones abiertas    */
/* ------------------------------------------------------------------ */

/** Sequelize de prueba que cuenta transacciones abiertas y cerradas, con semántica gestionada. */
const sequelizeContador = () => {
  const estado = { abiertas: 0, confirmadas: 0, revertidas: 0 };
  const sequelize = {
    transaction: async (accion: (t: unknown) => Promise<unknown>) => {
      estado.abiertas++;
      try {
        const resultado = await accion({ id: estado.abiertas });
        estado.confirmadas++;
        return resultado;
      } catch (error) {
        estado.revertidas++;
        throw error;
      }
    },
  };
  return { sequelize, estado };
};

test("sin transacción del llamador se usa una propia y siempre se cierra", async () => {
  const { sequelize, estado } = sequelizeContador();

  const recibidas: any[] = [];
  await enTransaccionPropia(sequelize as any, { campo: 1 }, async (o) => recibidas.push(o));
  assert.equal(recibidas[0].campo, 1, "conserva las opciones del llamador");
  assert.deepEqual(recibidas[0].transaction, { id: 1 });

  // La escritura falla (dato demasiado largo, clave foránea, bloqueo…): se revierte.
  await assert.rejects(() =>
    enTransaccionPropia(sequelize as any, {}, async () => {
      throw new Error("ER_DATA_TOO_LONG");
    }),
  );
  assert.equal(estado.abiertas, estado.confirmadas + estado.revertidas, "ninguna queda abierta");
  assert.equal(estado.revertidas, 1);
});

test("con la transacción del llamador no abre otra", async () => {
  const { sequelize, estado } = sequelizeContador();
  const transaction = { id: "del-llamador" };
  let usada: unknown;
  await enTransaccionPropia(sequelize as any, { transaction }, async (o) => {
    usada = o.transaction;
  });
  assert.equal(usada, transaction);
  assert.equal(estado.abiertas, 0);
});

test("los modelos de sección del informe quedan protegidos; los demás no", () => {
  assert.notEqual(Meta.prototype.save, Model.prototype.save);
  assert.notEqual(Meta.prototype.destroy, Model.prototype.destroy);
  assert.equal(Genero.prototype.save, Model.prototype.save);
  assert.equal(Usuario.prototype.save, Model.prototype.save);
});

test("save, destroy y bulkCreate de un modelo protegido van en una transacción que siempre se cierra", async () => {
  const { sequelize, estado } = sequelizeContador();
  const opcionesRecibidas: any[] = [];

  class ModeloFalso {
    static sequelize = sequelize;
    sequelize = sequelize;
    async save(o: any) {
      opcionesRecibidas.push(o);
      return this;
    }
    async destroy(o: any) {
      opcionesRecibidas.push(o);
      throw new Error("fallo al eliminar");
    }
    static async bulkCreate(_registros: unknown[], o: any) {
      opcionesRecibidas.push(o);
      return [];
    }
  }
  protegerModeloDeSeccion(ModeloFalso);
  protegerModeloDeSeccion(ModeloFalso); // idempotente

  const instancia: any = new ModeloFalso();
  await instancia.save();
  await assert.rejects(() => instancia.destroy());
  await (ModeloFalso as any).bulkCreate([{}]);

  assert.equal(opcionesRecibidas.length, 3);
  assert.ok(opcionesRecibidas.every((o) => o.transaction), "todas reciben transacción");
  assert.equal(estado.abiertas, 3);
  assert.equal(estado.confirmadas + estado.revertidas, 3, "ninguna queda abierta");
  assert.equal(estado.revertidas, 1);
});

test("la auditoría ya no abre transacciones en before*", () => {
  const hooks = (db as any).options.define.hooks;
  assert.equal(hooks.beforeCreate, undefined);
  assert.equal(hooks.beforeUpdate, undefined);
  assert.equal(hooks.beforeDestroy, undefined);
  assert.equal(hooks.beforeBulkCreate, undefined);
  assert.equal(typeof hooks.afterUpdate, "function");
});

/* ------------------------------------------------------------------ */
/* S5: ninguna respuesta incluye la contraseña ni el token             */
/* ------------------------------------------------------------------ */

test("al serializar un usuario o una congregación no salen la contraseña ni el token", () => {
  const usuario = Usuario.build({ id: 5, primerNombre: "Ana", login: "ana", password: "$2a$10$hash", resetToken: "tkn" } as any);
  const congregacion = Congregacion.build({ id: 3, congregacion: "Bogotá", password: "$2a$10$hash", resetToken: "tkn" } as any);

  const comoJson = (valor: unknown) => JSON.parse(JSON.stringify(valor));
  for (const datos of [comoJson(usuario), comoJson({ ok: true, usuario }), comoJson([congregacion])]) {
    const texto = JSON.stringify(datos);
    assert.doesNotMatch(texto, /password|resetToken|\$2a\$10/);
  }
  assert.equal(comoJson(usuario).primerNombre, "Ana");
  assert.equal(comoJson(usuario).login, "ana");

  // El servidor sigue pudiendo leerla para validar credenciales.
  assert.equal(usuario.getDataValue("password"), "$2a$10$hash");
});

test("quitarCredenciales recorre objetos y listas anidados sin tocar fechas", () => {
  const fecha = new Date("2026-12-01T00:00:00Z");
  const limpio = quitarCredenciales({
    usuario: { id: 1, password: "x", sesiones: [{ resetToken: "y", fecha }] },
  });
  assert.deepEqual(limpio, { usuario: { id: 1, sesiones: [{ fecha }] } });
  assert.ok((limpio as any).usuario.sesiones[0].fecha instanceof Date);
});
