import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { capturarErroresAsync, envolverManejador } from "../src/helpers/capturarErroresAsync";

const respuesta = (enviada = false) => ({ headersSent: enviada }) as any;

test("un controlador async que lanza llega a next(error) en vez de quedar sin manejar", async () => {
  const fallo = new Error("SequelizeConnectionAcquireTimeoutError");
  const envuelto = envolverManejador(async () => {
    throw fallo;
  });
  let recibido: unknown;
  await envuelto({} as any, respuesta(), (error?: unknown) => {
    recibido = error;
  });
  assert.equal(recibido, fallo);
});

test("un error síncrono también llega a next", () => {
  const fallo = new Error("síncrono");
  let recibido: unknown;
  envolverManejador(() => {
    throw fallo;
  })({} as any, respuesta(), (error?: unknown) => {
    recibido = error;
  });
  assert.equal(recibido, fallo);
});

test("si ya se respondió, el error se registra y no se llama a next", async () => {
  const log = console.error;
  const registros: unknown[] = [];
  console.error = (...args: unknown[]) => registros.push(args);
  try {
    let llamado = false;
    await envolverManejador(async () => {
      throw new Error("después de responder");
    })({ method: "GET", path: "/x" } as any, respuesta(true), () => {
      llamado = true;
    });
    assert.equal(llamado, false);
    assert.equal(registros.length, 1);
  } finally {
    console.error = log;
  }
});

test("no envuelve dos veces y conserva el resultado normal", async () => {
  const original = async () => "ok";
  const envuelto = envolverManejador(original);
  assert.equal(envolverManejador(envuelto), envuelto);
  assert.equal(await envuelto({} as any, respuesta(), () => undefined), "ok");
});

test("capturarErroresAsync envuelve las rutas de los routers montados, no los manejadores de error", () => {
  const app = express();
  const router = express.Router();
  const controlador = async () => undefined;
  const manejadorDeError = (_e: unknown, _q: unknown, _r: unknown, _n: unknown) => undefined;
  router.get("/a", controlador);
  router.get("/b", controlador, manejadorDeError as any);
  app.use("/api/prueba", router);
  app.get("/directa", controlador);

  capturarErroresAsync(app);

  const capaA = router.stack[0].route!.stack[0] as any;
  const capasB = router.stack[1].route!.stack as any[];
  assert.notEqual(capaA.handle, controlador);
  assert.notEqual(capasB[0].handle, controlador);
  assert.equal(capasB[1].handle, manejadorDeError, "los de 4 argumentos no se tocan");
  const directa = (app as any)._router.stack.find((c: any) => c.route?.path === "/directa");
  assert.notEqual(directa.route.stack[0].handle, controlador);
});
