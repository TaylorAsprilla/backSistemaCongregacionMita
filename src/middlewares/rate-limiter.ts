import { Request, Response, NextFunction } from "express";

/**
 * Simple Rate Limiter basado en IP
 *
 * Limita el número de requests por IP en una ventana de tiempo
 */

interface RateLimitStore {
  [key: string]: {
    count: number;
    resetTime: number;
  };
}

/**
 * IPs exentas de los límites POR IP (p. ej. la red de un taller con muchas personas).
 * Se define en RATE_LIMIT_IPS_EXENTAS, separadas por comas. No afecta al límite por cuenta.
 * Solo es fiable si TRUST_PROXY está bien configurado, porque `req.ip` sale de ahí.
 */
const normalizarIp = (ip: string) => ip.trim().replace(/^::ffff:/i, "");

export const ipExenta = (ip: string | undefined, lista = process.env.RATE_LIMIT_IPS_EXENTAS): boolean => {
  if (!ip || !lista) return false;
  const actual = normalizarIp(ip);
  return lista
    .split(",")
    .map(normalizarIp)
    .some((permitida) => permitida !== "" && permitida === actual);
};

/**
 * Rate Limiter Middleware
 *
 * @param maxRequests - Número máximo de requests permitidas
 * @param windowMs - Ventana de tiempo en milisegundos
 * @param message - Mensaje personalizado
 */
export const rateLimiter = (
  maxRequests: number = 100,
  windowMs: number = 60 * 1000,
  message: string = "Demasiadas solicitudes desde esta IP, por favor intente más tarde",
) => {
  const store: RateLimitStore = {};
  setInterval(() => {
    const now = Date.now();
    Object.keys(store).forEach((key) => {
      if (store[key].resetTime < now) delete store[key];
    });
  }, 5 * 60 * 1000).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || "unknown";
    if (ipExenta(ip)) return next();
    const now = Date.now();

    // Inicializar o resetear contador si expiró
    if (!store[ip] || store[ip].resetTime < now) {
      store[ip] = {
        count: 1,
        resetTime: now + windowMs,
      };
      return next();
    }

    // Incrementar contador
    store[ip].count++;

    // Verificar límite
    if (store[ip].count > maxRequests) {
      const timeLeft = Math.ceil((store[ip].resetTime - now) / 1000);

      console.warn(
        `[RATE_LIMIT] IP: ${ip} | Path: ${req.path} | Count: ${store[ip].count}/${maxRequests} | Retry in: ${timeLeft}s`,
      );

      return res.status(429).json({
        success: false,
        code: "RATE_LIMIT_EXCEEDED",
        message: message,
        retryAfter: timeLeft,
      });
    }

    // Headers informativos
    res.setHeader("X-RateLimit-Limit", maxRequests.toString());
    res.setHeader(
      "X-RateLimit-Remaining",
      (maxRequests - store[ip].count).toString(),
    );
    res.setHeader(
      "X-RateLimit-Reset",
      new Date(store[ip].resetTime).toISOString(),
    );

    next();
  };
};

/**
 * Rate Limiter estricto para endpoints sensibles
 */
export const strictRateLimiter = rateLimiter(
  10, // 10 requests
  60 * 1000, // por minuto
  "Demasiados intentos. Por favor espere antes de reintentar",
);

/**
 * Límite de intentos por CUENTA (campo `login` del cuerpo), independiente de la IP.
 *
 * El límite por IP se puede esquivar cambiando de IP; este cuenta los intentos contra una
 * misma cuenta. La pantalla de acceso hace dos peticiones por intento (comprobar sesiones
 * y entrar), así que 30 peticiones equivalen a unos 15 intentos cada 15 minutos.
 * Como el resto de limitadores, vive en memoria de cada proceso.
 */
export const crearLimitadorPorCuenta = (
  maxSolicitudes: number = 30,
  ventanaMs: number = 15 * 60 * 1000,
) => {
  const intentos = new Map<string, { cuenta: number; reinicio: number }>();
  setInterval(() => {
    const ahora = Date.now();
    intentos.forEach((valor, clave) => {
      if (valor.reinicio < ahora) intentos.delete(clave);
    });
  }, 5 * 60 * 1000).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const cuenta = String(req.body?.login ?? "").trim().toLowerCase();
    if (!cuenta) return next();

    const ahora = Date.now();
    const registro = intentos.get(cuenta);
    if (!registro || registro.reinicio < ahora) {
      intentos.set(cuenta, { cuenta: 1, reinicio: ahora + ventanaMs });
      return next();
    }

    registro.cuenta++;
    if (registro.cuenta > maxSolicitudes) {
      const espera = Math.ceil((registro.reinicio - ahora) / 1000);
      console.warn(`[RATE_LIMIT] Demasiados intentos sobre una misma cuenta | Path: ${req.path}`);
      return res.status(429).json({
        success: false,
        ok: false,
        code: "RATE_LIMIT_EXCEEDED",
        message: "Demasiados intentos con esta cuenta. Por favor espere antes de reintentar",
        msg: "Demasiados intentos con esta cuenta. Por favor espere antes de reintentar",
        retryAfter: espera,
      });
    }
    return next();
  };
};

export const limitadorPorCuenta = crearLimitadorPorCuenta();

/**
 * Rate Limiter moderado para endpoints generales
 */
export const moderateRateLimiter = rateLimiter(
  100, // 100 requests
  60 * 1000, // por minuto
  "Límite de solicitudes excedido",
);

/**
 * Rate Limiter permisivo para lectura
 */
export const permissiveRateLimiter = rateLimiter(
  300, // 300 requests
  60 * 1000, // por minuto
);
