import assert from "node:assert/strict";
import { test } from "node:test";
import { ipExenta, rateLimiter } from "../src/middlewares/rate-limiter";

test("ipExenta: coincide con la lista, ignora espacios y el prefijo IPv4-mapeado", () => {
  assert.equal(ipExenta("203.0.113.10", "1.1.1.1, 203.0.113.10"), true);
  assert.equal(ipExenta("::ffff:203.0.113.10", "203.0.113.10"), true);
  assert.equal(ipExenta("203.0.113.11", "203.0.113.10"), false);
});

test("ipExenta: sin lista, vacía o sin IP no exime a nadie", () => {
  assert.equal(ipExenta("203.0.113.10", ""), false);
  assert.equal(ipExenta("203.0.113.10", undefined), false);
  assert.equal(ipExenta(undefined, "203.0.113.10"), false);
  assert.equal(ipExenta("unknown", " , "), false);
});

test("rateLimiter: una IP exenta no recibe 429 y una normal sí", () => {
  const anterior = process.env.RATE_LIMIT_IPS_EXENTAS;
  process.env.RATE_LIMIT_IPS_EXENTAS = "203.0.113.10";
  try {
    const limitador = rateLimiter(2, 60_000);
    const ejecutar = (ip: string) => {
      let estado = 0;
      let siguio = false;
      const res: any = {
        setHeader() {},
        status(codigo: number) {
          estado = codigo;
          return { json() {} };
        },
      };
      limitador({ ip, path: "/" } as any, res, () => {
        siguio = true;
      });
      return { estado, siguio };
    };
    for (let i = 0; i < 50; i++) assert.equal(ejecutar("203.0.113.10").siguio, true);
    ejecutar("198.51.100.5");
    ejecutar("198.51.100.5");
    assert.equal(ejecutar("198.51.100.5").estado, 429);
  } finally {
    if (anterior === undefined) delete process.env.RATE_LIMIT_IPS_EXENTAS;
    else process.env.RATE_LIMIT_IPS_EXENTAS = anterior;
  }
});
