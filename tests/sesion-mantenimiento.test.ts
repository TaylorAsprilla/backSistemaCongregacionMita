import assert from "node:assert/strict";
import { test } from "node:test";
import { Op } from "sequelize";
import UserSession from "../src/models/userSession.model";
import DesafioAccesoQr from "../src/models/desafioAccesoQr.model";
import {
  ATRIBUTOS_VALIDACION_SESION,
  cleanExpiredSessions,
  debeActualizarActividad,
  eliminarPorLotes,
  validateUserSession,
} from "../src/helpers/session.service";
import { limpiarDesafiosQrVencidos } from "../src/crons/cleanExpiredSessions";

const MINUTO = 60 * 1000;
const DIA = 24 * 60 * MINUTO;

/** Sesión simulada: registra las escrituras que recibe. */
const sesion = (datos: Record<string, unknown>) => {
  const escrituras: Record<string, unknown>[] = [];
  return {
    escrituras,
    getDataValue: (campo: string) => datos[campo],
    update: async (cambios: Record<string, unknown>) => {
      escrituras.push(cambios);
      Object.assign(datos, cambios);
    },
  };
};

const sesionActiva = (lastActivityAt: Date) =>
  sesion({
    id: 1,
    idUsuario: 7,
    idCongregacion: null,
    tipoEntidad: "usuario",
    sessionType: "QR",
    isLoginCodeQr: true,
    isActive: true,
    invalidationReason: null,
    lastActivityAt,
    expiresAt: new Date(Date.now() + DIA),
  });

/** Modelo simulado con filas en memoria para probar el borrado por lotes. */
const modeloEnMemoria = (total: number, opciones: { borra?: boolean } = {}) => {
  let filas = Array.from({ length: total }, (_, i) => ({ id: i + 1 }));
  const consultas: any[] = [];
  const borrados: number[][] = [];
  return {
    consultas,
    borrados,
    restantes: () => filas.length,
    findAll: async (consulta: any) => {
      consultas.push(consulta);
      return filas.slice(0, consulta.limit);
    },
    destroy: async (consulta: any) => {
      const ids: number[] = consulta.where.id;
      borrados.push(ids);
      if (opciones.borra === false) return 0;
      filas = filas.filter((fila) => !ids.includes(fila.id));
      return ids.length;
    },
  };
};

test("debeActualizarActividad: solo cuando el valor guardado supera el intervalo", () => {
  const ahora = new Date("2026-11-30T12:00:00Z");
  assert.equal(debeActualizarActividad(new Date(ahora.getTime() - 4 * MINUTO), ahora, 5), false);
  assert.equal(debeActualizarActividad(new Date(ahora.getTime() - 5 * MINUTO), ahora, 5), true);
  assert.equal(debeActualizarActividad(new Date(ahora.getTime() - 60 * MINUTO), ahora, 5), true);
  // Acepta el valor como texto (así puede llegar de la base de datos).
  assert.equal(debeActualizarActividad("2026-11-30T11:59:00Z", ahora, 5), false);
  // Sin valor o con un valor inválido se escribe.
  assert.equal(debeActualizarActividad(null, ahora, 5), true);
  assert.equal(debeActualizarActividad("no es fecha", ahora, 5), true);
  // Un valor futuro (reloj desfasado) no provoca escrituras.
  assert.equal(debeActualizarActividad(new Date(ahora.getTime() + MINUTO), ahora, 5), false);
});

test("validateUserSession pide solo las columnas usadas y no escribe si la actividad es reciente", async (t) => {
  const registro = sesionActiva(new Date(Date.now() - MINUTO));
  const buscar = t.mock.method(UserSession as any, "findOne", async () => registro);

  const resultado = await validateUserSession("sesion-1", 7);

  assert.equal(resultado.isValid, true);
  assert.equal(resultado.sessionType, "QR");
  assert.equal(resultado.isLoginCodeQr, true);
  assert.equal(registro.escrituras.length, 0);

  const consulta = buscar.mock.calls[0].arguments[0] as any;
  assert.deepEqual(consulta.where, { sessionId: "sesion-1" });
  assert.deepEqual(consulta.attributes, ATRIBUTOS_VALIDACION_SESION);
  assert.ok(consulta.attributes.includes("id"));
  for (const columna of ["refreshToken", "userAgent", "ip", "latitud"]) {
    assert.ok(!consulta.attributes.includes(columna), columna);
  }
});

test("validateUserSession actualiza lastActivityAt cuando el valor guardado es antiguo", async (t) => {
  const registro = sesionActiva(new Date(Date.now() - 6 * MINUTO));
  t.mock.method(UserSession as any, "findOne", async () => registro);

  const antes = Date.now();
  const resultado = await validateUserSession("sesion-1", 7);

  assert.equal(resultado.isValid, true);
  assert.equal(registro.escrituras.length, 1);
  assert.deepEqual(Object.keys(registro.escrituras[0]), ["lastActivityAt"]);
  assert.ok((registro.escrituras[0].lastActivityAt as Date).getTime() >= antes);

  // La siguiente petición ya ve el valor reciente y no vuelve a escribir.
  await validateUserSession("sesion-1", 7);
  assert.equal(registro.escrituras.length, 1);
});

test("validateUserSession sigue rechazando de inmediato una sesión reemplazada y arma newSessionInfo", async (t) => {
  const reemplazada = sesion({
    id: 1,
    idUsuario: 7,
    tipoEntidad: "usuario",
    isActive: false,
    invalidationReason: "NEW_LOGIN",
    lastActivityAt: new Date(),
    expiresAt: new Date(Date.now() + DIA),
  });
  const nueva = sesion({
    navegador: "Firefox",
    so: "Linux",
    dispositivo: "PC",
    tipoDispositivo: "desktop",
    pais: "Colombia",
    ciudad: "Cali",
    region: "Valle",
    ip: "203.0.113.5",
    isp: "ISP de prueba",
    createdAt: new Date("2026-11-30T10:00:00Z"),
  });
  const buscar = t.mock.method(UserSession as any, "findOne", async (consulta: any) =>
    consulta.where.sessionId ? reemplazada : nueva,
  );

  const resultado = await validateUserSession("sesion-1", 7);

  assert.equal(resultado.isValid, false);
  assert.equal(resultado.code, "SESSION_REPLACED");
  assert.match(String(resultado.error), /Cali, Colombia usando Firefox en Linux/);
  assert.deepEqual(resultado.newSessionInfo, {
    location: { pais: "Colombia", ciudad: "Cali", region: "Valle" },
    device: { navegador: "Firefox", so: "Linux", dispositivo: "PC", tipoDispositivo: "desktop" },
    ip: "203.0.113.5",
    isp: "ISP de prueba",
    createdAt: new Date("2026-11-30T10:00:00Z"),
  });
  assert.equal(reemplazada.escrituras.length, 0);
  // La búsqueda de la sesión nueva filtra por la entidad de la sesión reemplazada.
  assert.deepEqual((buscar.mock.calls[1].arguments[0] as any).where, { isActive: true, idUsuario: 7 });
});

test("validateUserSession marca como expirada una sesión vencida y rechaza la de otra entidad", async (t) => {
  const vencida = sesion({
    id: 1,
    idUsuario: 7,
    isActive: true,
    lastActivityAt: new Date(Date.now() - DIA),
    expiresAt: new Date(Date.now() - MINUTO),
  });
  t.mock.method(UserSession as any, "findOne", async () => vencida);

  const expirada = await validateUserSession("sesion-1", 7);
  assert.equal(expirada.code, "SESSION_EXPIRED");
  assert.equal(vencida.escrituras.length, 1);
  assert.equal(vencida.escrituras[0].isActive, false);
  assert.equal(vencida.escrituras[0].invalidationReason, "EXPIRED");

  const ajena = await validateUserSession("sesion-1", 99);
  assert.equal(ajena.code, "SESSION_NOT_FOUND");
});

test("eliminarPorLotes borra por clave primaria en lotes hasta agotar las filas", async () => {
  const modelo = modeloEnMemoria(25);
  const where = { expiresAt: { [Op.lt]: new Date() } };

  const eliminadas = await eliminarPorLotes(modelo, where, { lote: 10, maxLotes: 50 });

  assert.equal(eliminadas, 25);
  assert.equal(modelo.restantes(), 0);
  assert.deepEqual(modelo.borrados.map((ids) => ids.length), [10, 10, 5]);
  for (const consulta of modelo.consultas) {
    assert.equal(consulta.where, where);
    assert.equal(consulta.limit, 10);
    assert.deepEqual(consulta.attributes, ["id"]);
    assert.equal(consulta.raw, true);
  }
});

test("eliminarPorLotes respeta el tope de lotes y no insiste si no se borra nada", async () => {
  const conTope = modeloEnMemoria(100);
  assert.equal(await eliminarPorLotes(conTope, {}, { lote: 10, maxLotes: 3 }), 30);
  assert.equal(conTope.restantes(), 70);

  const sinBorrar = modeloEnMemoria(100, { borra: false });
  assert.equal(await eliminarPorLotes(sinBorrar, {}, { lote: 10, maxLotes: 50 }), 0);
  assert.equal(sinBorrar.borrados.length, 1);

  const vacio = modeloEnMemoria(0);
  assert.equal(await eliminarPorLotes(vacio, {}, { lote: 10, maxLotes: 50 }), 0);
  assert.equal(vacio.borrados.length, 0);
});

test("cleanExpiredSessions borra invalidadas y vencidas sin invalidar, conservando la retención", async (t) => {
  const consultas: any[] = [];
  t.mock.method(UserSession as any, "findAll", async (consulta: any) => {
    consultas.push(consulta);
    return consultas.length === 1 ? [{ id: 1 }, { id: 2 }] : [];
  });
  const borrar = t.mock.method(UserSession as any, "destroy", async () => 2);

  const antes = Date.now();
  assert.equal(await cleanExpiredSessions(30, { lote: 2, maxLotes: 5 }), 2);

  const [invalidadas, vencidas] = consultas[0].where[Op.or];
  assert.equal(invalidadas.isActive, false);
  const corte: Date = invalidadas.invalidatedAt[Op.lt];
  assert.equal(vencidas.expiresAt[Op.lt], corte);
  assert.equal(vencidas.isActive, undefined);
  assert.ok(Math.abs(antes - 30 * DIA - corte.getTime()) < 5000);
  assert.deepEqual((borrar.mock.calls[0].arguments[0] as any).where, { id: [1, 2] });

  // Nunca se conserva menos de 2 días: el listado de sesiones usa las últimas 48 horas.
  consultas.length = 0;
  await cleanExpiredSessions(0, { lote: 2, maxLotes: 5 });
  const corteMinimo: Date = consultas[0].where[Op.or][1].expiresAt[Op.lt];
  assert.ok(Math.abs(Date.now() - 2 * DIA - corteMinimo.getTime()) < 5000);
});

test("cleanExpiredSessions registra el error y devuelve 0 si falla la base de datos", async (t) => {
  t.mock.method(UserSession as any, "findAll", async () => {
    throw new Error("Fallo simulado");
  });
  const errores = t.mock.method(console, "error", () => undefined);
  assert.equal(await cleanExpiredSessions(), 0);
  assert.equal(errores.mock.callCount(), 1);
});

test("limpiarDesafiosQrVencidos borra solo los desafíos vencidos hace más de 7 días", async (t) => {
  const consultas: any[] = [];
  t.mock.method(DesafioAccesoQr as any, "findAll", async (consulta: any) => {
    consultas.push(consulta);
    return [{ id: "a" }, { id: "b" }, { id: "c" }];
  });
  const borrar = t.mock.method(DesafioAccesoQr as any, "destroy", async () => 3);
  const ahora = new Date("2026-11-30T06:15:00Z");

  assert.equal(await limpiarDesafiosQrVencidos(7, ahora), 3);

  assert.deepEqual(consultas[0].where.fechaExpiracion[Op.lt], new Date("2026-11-23T06:15:00Z"));
  assert.deepEqual((borrar.mock.calls[0].arguments[0] as any).where, { id: ["a", "b", "c"] });
});
