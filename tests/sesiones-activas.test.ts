import assert from "node:assert/strict";
import { test } from "node:test";
import UserSession from "../src/models/userSession.model";
import {
  cerrarSesionPorAdministracion,
  contarSesiones,
  leerPaginacionSesiones,
  LIMITE_MAXIMO_SESIONES,
} from "../src/services/sesionesActivas";

test("los contadores salen de COUNT sobre la tabla, separados por tipo", async (t) => {
  const consultas: any[] = [];
  t.mock.method(UserSession, "count", async (opciones: any) => {
    consultas.push(opciones.where);
    if (opciones.where.sessionType === "NORMAL") return 1500;
    if (opciones.where.sessionType === "QR") return 40;
    return 300;
  });

  const conteo = await contarSesiones(new Date("2026-12-01T12:00:00Z"));

  assert.deepEqual(conteo, {
    currentlyActiveSessions: 1540,
    activeNormalSessions: 1500,
    activeQrSessions: 40,
    inactiveSessions: 300,
    totalSessions: 1840,
  });
  // Abiertas = activas y sin vencer; cerradas = inactivas de las últimas 48 horas.
  assert.equal(consultas[0].isActive, true);
  assert.equal(consultas[2].isActive, false);
  const [operador] = Object.getOwnPropertySymbols(consultas[2].createdAt);
  assert.equal(consultas[2].createdAt[operador].toISOString(), "2026-11-29T12:00:00.000Z");
});

test("la paginación tiene tope y valores por defecto seguros", () => {
  assert.deepEqual(leerPaginacionSesiones({ limit: "50", offset: "100" }), { limit: 50, offset: 100 });
  assert.deepEqual(leerPaginacionSesiones({ limit: "5000" }), { limit: LIMITE_MAXIMO_SESIONES, offset: 0 });
  assert.deepEqual(leerPaginacionSesiones({ limit: "-1", offset: "x" }), { limit: LIMITE_MAXIMO_SESIONES, offset: 0 });
  assert.deepEqual(leerPaginacionSesiones({}), { limit: LIMITE_MAXIMO_SESIONES, offset: 0 });
});

test("cerrar una sesión: solo abiertas, nunca la propia", async (t) => {
  let actualizacion: any;
  const update = t.mock.method(UserSession, "update", async (datos: any, opciones: any) => {
    actualizacion = { datos, where: opciones.where };
    return [opciones.where.sessionId === "abierta" ? 1 : 0];
  });

  assert.equal(await cerrarSesionPorAdministracion("mia", "mia"), "ES_LA_PROPIA");
  assert.equal(update.mock.callCount(), 0, "la propia sesión no se toca");

  assert.equal(await cerrarSesionPorAdministracion("abierta", "mia"), "CERRADA");
  assert.equal(actualizacion.datos.isActive, false);
  assert.equal(actualizacion.datos.invalidationReason, "ADMIN");
  assert.deepEqual(actualizacion.where, { sessionId: "abierta", isActive: true });

  assert.equal(await cerrarSesionPorAdministracion("ya-cerrada", "mia"), "NO_ENCONTRADA");
});

import { condicionSesiones, leerFiltrosSesiones } from "../src/services/sesionesActivas";

test("filtros del monitoreo: solo valores conocidos; sin filtros, abiertas más cerradas recientes", () => {
  assert.deepEqual(leerFiltrosSesiones({ tipo: "qr", estado: "activas" }), { tipo: "QR", estado: "ACTIVAS" });
  assert.deepEqual(leerFiltrosSesiones({ tipo: "otro", estado: "x" }), {});

  const ahora = new Date("2026-12-01T12:00:00Z");
  const activasQr: any = condicionSesiones({ tipo: "QR", estado: "ACTIVAS" }, ahora);
  assert.equal(activasQr.isActive, true);
  assert.equal(activasQr.sessionType, "QR");

  const cerradas: any = condicionSesiones({ estado: "CERRADAS" }, ahora);
  assert.equal(cerradas.isActive, false);
  assert.equal(cerradas.sessionType, undefined);

  const todas: any = condicionSesiones({}, ahora);
  const [operador] = Object.getOwnPropertySymbols(todas);
  assert.equal(todas[operador].length, 2);
});
