import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import db from "../src/database/connection";
import { IDIOMAS_SOPORTADOS, IDIOMA_POR_DEFECTO, normalizarIdioma } from "../src/config/idiomas.config";
import { actualizarIdiomaPreferido, obtenerIdiomaPreferido } from "../src/controllers/preferencias.controller";
import {
  IdiomaNoDisponibleError,
  guardarIdiomaPreferido,
  leerIdiomaPreferido,
} from "../src/services/preferenciasUsuario";

// ------------------------------------------------------------------ Dobles

type Consulta = { sql: string; replacements: Record<string, unknown> };

const consultaOriginal = db.query;
let consultas: Consulta[] = [];

/** Sustituye db.query por un doble: no se abre ninguna conexión a la base de datos. */
const simularBaseDeDatos = (responder: (consulta: Consulta) => unknown) => {
  consultas = [];
  (db as any).query = async (sql: string, opciones: { replacements?: Record<string, unknown> } = {}) => {
    const consulta = { sql, replacements: opciones.replacements ?? {} };
    consultas.push(consulta);
    return responder(consulta);
  };
};

/** Error que produce Sequelize cuando la columna no existe (migración 020 pendiente). */
const errorColumnaInexistente = () =>
  Object.assign(new Error("Unknown column 'idioma_preferido' in 'field list'"), {
    name: "SequelizeDatabaseError",
    original: { code: "ER_BAD_FIELD_ERROR", errno: 1054 },
  });

afterEach(() => {
  (db as any).query = consultaOriginal;
});

const SESION_USUARIO = { usuarioId: 7, esUsuario: true, permisos: [] };
/** Sesión QR o de congregación: el id del token es el de la congregación. */
const SESION_SIN_PERFIL = { usuarioId: 7, esUsuario: false, permisos: [] };

/** Petición con el contexto de autorización ya resuelto (sin base de datos). */
const peticion = (contexto: unknown, body?: unknown) =>
  ({ id: 7, sessionId: "s", body, contextoAutorizacion: Promise.resolve(contexto) }) as any;

const respuesta = () => {
  const res: any = { estado: 200, cuerpo: undefined };
  res.status = (codigo: number) => {
    res.estado = codigo;
    return res;
  };
  res.json = (cuerpo: unknown) => {
    res.cuerpo = cuerpo;
    return res;
  };
  return res;
};

// ------------------------------------------------- Normalización y validación

test("la lista de idiomas es es, en, fr, it y el idioma por defecto es español", () => {
  assert.deepEqual([...IDIOMAS_SOPORTADOS], ["es", "en", "fr", "it"]);
  assert.equal(IDIOMA_POR_DEFECTO, "es");
});

test("normaliza mayúsculas, espacios y variantes regionales", () => {
  assert.equal(normalizarIdioma("en"), "en");
  assert.equal(normalizarIdioma("EN"), "en");
  assert.equal(normalizarIdioma("en-US"), "en");
  assert.equal(normalizarIdioma("es_PR"), "es");
  assert.equal(normalizarIdioma(" fr-CA "), "fr");
  assert.equal(normalizarIdioma("IT"), "it");
});

test("un idioma no soportado o un valor que no es texto devuelve null", () => {
  for (const valor of ["de", "pt-BR", "", "  ", "english", "e", "-en", null, undefined, 5, true, {}, ["en"]]) {
    assert.equal(normalizarIdioma(valor), null, `valor: ${JSON.stringify(valor)}`);
  }
});

// ------------------------------------------------------------------ Servicio

test("leerIdiomaPreferido devuelve el idioma guardado y usa una consulta parametrizada", async () => {
  simularBaseDeDatos(() => [{ idioma_preferido: "fr" }]);
  assert.equal(await leerIdiomaPreferido(7), "fr");
  assert.equal(consultas.length, 1);
  assert.match(consultas[0].sql, /SELECT idioma_preferido FROM usuario WHERE id = :id/);
  assert.deepEqual(consultas[0].replacements, { id: 7 });
});

test("leerIdiomaPreferido devuelve null sin preferencia, sin usuario o con un valor ya no soportado", async () => {
  simularBaseDeDatos(() => [{ idioma_preferido: null }]);
  assert.equal(await leerIdiomaPreferido(7), null);
  simularBaseDeDatos(() => []);
  assert.equal(await leerIdiomaPreferido(7), null);
  simularBaseDeDatos(() => [{ idioma_preferido: "de" }]);
  assert.equal(await leerIdiomaPreferido(7), null);
});

test("leerIdiomaPreferido nunca lanza: columna ausente u otro fallo devuelven null", async () => {
  simularBaseDeDatos(() => {
    throw errorColumnaInexistente();
  });
  assert.equal(await leerIdiomaPreferido(7), null);
  simularBaseDeDatos(() => {
    throw new Error("conexión perdida");
  });
  assert.equal(await leerIdiomaPreferido(7), null);
});

test("guardarIdiomaPreferido distingue la columna ausente de otros errores", async () => {
  simularBaseDeDatos(() => {
    throw errorColumnaInexistente();
  });
  await assert.rejects(guardarIdiomaPreferido(7, "en"), IdiomaNoDisponibleError);

  simularBaseDeDatos(() => {
    throw new Error("conexión perdida");
  });
  await assert.rejects(guardarIdiomaPreferido(7, "en"), (error: Error) => {
    assert.equal(error instanceof IdiomaNoDisponibleError, false);
    assert.equal(error.message, "conexión perdida");
    return true;
  });
});

// --------------------------------------------------------------- Controlador

test("GET devuelve el idioma guardado del usuario de la sesión", async () => {
  simularBaseDeDatos(() => [{ idioma_preferido: "en" }]);
  const res = respuesta();
  await obtenerIdiomaPreferido(peticion(SESION_USUARIO), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo, { ok: true, idioma: "en" });
  assert.deepEqual(consultas[0].replacements, { id: 7 });
});

test("GET devuelve null cuando el usuario no tiene preferencia", async () => {
  simularBaseDeDatos(() => [{ idioma_preferido: null }]);
  const res = respuesta();
  await obtenerIdiomaPreferido(peticion(SESION_USUARIO), res);
  assert.deepEqual(res.cuerpo, { ok: true, idioma: null });
});

test("GET con la columna ausente responde 200 con null", async () => {
  simularBaseDeDatos(() => {
    throw errorColumnaInexistente();
  });
  const res = respuesta();
  await obtenerIdiomaPreferido(peticion(SESION_USUARIO), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo, { ok: true, idioma: null });
});

test("GET en una sesión QR o de congregación devuelve null sin consultar la tabla usuario", async () => {
  simularBaseDeDatos(() => [{ idioma_preferido: "en" }]);
  const res = respuesta();
  await obtenerIdiomaPreferido(peticion(SESION_SIN_PERFIL), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo, { ok: true, idioma: null });
  assert.equal(consultas.length, 0);
});

test("PUT guarda un idioma válido, normalizado, para el usuario de la sesión", async () => {
  simularBaseDeDatos(() => [undefined, 1]);
  const res = respuesta();
  // El idUsuario del cuerpo se ignora: el usuario sale de la sesión.
  await actualizarIdiomaPreferido(peticion(SESION_USUARIO, { idioma: "EN-us", idUsuario: 99 }), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo, { ok: true, idioma: "en" });
  assert.equal(consultas.length, 1);
  assert.match(consultas[0].sql, /UPDATE usuario SET idioma_preferido = :idioma WHERE id = :id/);
  assert.deepEqual(consultas[0].replacements, { id: 7, idioma: "en" });
});

test("PUT con null borra la preferencia", async () => {
  simularBaseDeDatos(() => [undefined, 1]);
  const res = respuesta();
  await actualizarIdiomaPreferido(peticion(SESION_USUARIO, { idioma: null }), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo, { ok: true, idioma: null });
  assert.deepEqual(consultas[0].replacements, { id: 7, idioma: null });
});

test("PUT con un idioma no soportado o sin el campo responde 400 y no escribe", async () => {
  for (const body of [{ idioma: "de" }, { idioma: "" }, { idioma: 5 }, {}, undefined]) {
    simularBaseDeDatos(() => [undefined, 1]);
    const res = respuesta();
    await actualizarIdiomaPreferido(peticion(SESION_USUARIO, body), res);
    assert.equal(res.estado, 400, `cuerpo: ${JSON.stringify(body)}`);
    assert.equal(res.cuerpo.ok, false);
    assert.equal(res.cuerpo.code, "IDIOMA_NO_SOPORTADO");
    assert.equal(typeof res.cuerpo.msg, "string");
    assert.equal(consultas.length, 0);
  }
});

test("PUT en una sesión QR o de congregación responde 403 y no escribe", async () => {
  simularBaseDeDatos(() => [undefined, 1]);
  const res = respuesta();
  await actualizarIdiomaPreferido(peticion(SESION_SIN_PERFIL, { idioma: "en" }), res);
  assert.equal(res.estado, 403);
  assert.equal(res.cuerpo.ok, false);
  assert.equal(res.cuerpo.code, "SIN_PERMISO");
  assert.equal(consultas.length, 0);
});

test("PUT con la columna ausente responde 503 IDIOMA_NO_DISPONIBLE", async () => {
  simularBaseDeDatos(() => {
    throw errorColumnaInexistente();
  });
  const res = respuesta();
  await actualizarIdiomaPreferido(peticion(SESION_USUARIO, { idioma: "it" }), res);
  assert.equal(res.estado, 503);
  assert.equal(res.cuerpo.ok, false);
  assert.equal(res.cuerpo.code, "IDIOMA_NO_DISPONIBLE");
  assert.equal(typeof res.cuerpo.msg, "string");
});

test("PUT con otro fallo de base de datos responde 500 sin exponer el error", async () => {
  simularBaseDeDatos(() => {
    throw new Error("conexión perdida");
  });
  const res = respuesta();
  await actualizarIdiomaPreferido(peticion(SESION_USUARIO, { idioma: "it" }), res);
  assert.equal(res.estado, 500);
  assert.equal(res.cuerpo.ok, false);
  assert.equal(JSON.stringify(res.cuerpo).includes("conexión perdida"), false);
});
