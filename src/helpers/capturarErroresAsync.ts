/**
 * Errores de los controladores asíncronos.
 *
 * Express 4 no captura las promesas rechazadas: si un controlador `async` lanza fuera de su
 * try/catch (por ejemplo, al no poder obtener una conexión con `await db.transaction()`), el
 * rechazo queda sin manejar y, desde Node 15, termina el proceso. Eso tumbaba la API entera
 * por el error de una sola petición.
 *
 * `capturarErroresAsync` recorre las rutas ya registradas y envuelve cada manejador para que un
 * rechazo llegue a `next(error)`, es decir, al `errorHandler` central, que responde 500 sin
 * detalles internos. Los manejadores que ya responden por su cuenta no cambian de comportamiento.
 */
import type { Application, NextFunction, Request, Response } from "express";

type Manejador = (req: Request, res: Response, next: NextFunction) => unknown;

const MARCA = Symbol("erroresAsyncCapturados");

/** Envuelve un manejador de ruta para que sus promesas rechazadas lleguen a `next`. */
export const envolverManejador = (manejador: Manejador): Manejador => {
  if ((manejador as any)[MARCA]) return manejador;
  const envuelto: Manejador = function (this: unknown, req, res, next) {
    try {
      const resultado = manejador.call(this, req, res, next) as any;
      if (resultado && typeof resultado.then === "function") {
        return resultado.catch((error: unknown) => (res.headersSent ? registrar(req, error) : next(error)));
      }
      return resultado;
    } catch (error) {
      if (res.headersSent) return registrar(req, error);
      return next(error);
    }
  };
  (envuelto as any)[MARCA] = true;
  return envuelto;
};

const registrar = (req: Request, error: unknown) =>
  console.error(
    `[ERROR] Fallo después de responder | ${req.method} ${req.originalUrl ?? req.path}:`,
    (error as Error)?.message ?? error,
  );

/** Recorre una pila de Express (app o router) y envuelve los manejadores de cada ruta. */
const envolverPila = (pila: any[] | undefined) => {
  for (const capa of pila ?? []) {
    if (capa.route) {
      for (const capaRuta of capa.route.stack ?? []) {
        // Los manejadores de error tienen 4 argumentos: Express los distingue por su aridad.
        if (typeof capaRuta.handle === "function" && capaRuta.handle.length < 4) {
          capaRuta.handle = envolverManejador(capaRuta.handle);
        }
      }
    } else if (capa.handle?.stack) {
      // Router montado con app.use(ruta, router)
      envolverPila(capa.handle.stack);
    }
  }
};

/** Llamar después de registrar todas las rutas. */
export const capturarErroresAsync = (app: Application) => {
  envolverPila((app as any)._router?.stack);
};

let procesoProtegido = false;

/**
 * Último recurso: registra los rechazos no manejados en lugar de dejar que terminen el proceso.
 * Los errores síncronos no capturados sí terminan el proceso (el estado puede ser inconsistente),
 * pero antes se registran.
 */
export const protegerProceso = () => {
  if (procesoProtegido) return;
  procesoProtegido = true;
  process.on("unhandledRejection", (motivo) => {
    console.error("[PROCESO] Promesa rechazada sin manejar:", (motivo as Error)?.stack ?? motivo);
  });
  process.on("uncaughtException", (error) => {
    console.error("[PROCESO] Excepción no capturada; el proceso se reiniciará:", error?.stack ?? error);
    process.exit(1);
  });
};
