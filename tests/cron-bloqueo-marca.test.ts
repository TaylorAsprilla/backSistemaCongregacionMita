import assert from "node:assert/strict";
import { test } from "node:test";
import db from "../src/database/connection";
import { conBloqueo, ConexionBloqueo, ProveedorConexionBloqueo } from "../src/crons/bloqueo";
import {
  depurarMarcasEnvio,
  liberarEnvio,
  reservarEnvio,
  semanaIso,
} from "../src/crons/marcaEnvio";

/** Proveedor simulado: una única conexión que registra las consultas del bloqueo. */
const proveedorSimulado = (
  opciones: { adquirido?: number | null; liberado?: number; falloAlLiberar?: boolean; falloAlAdquirir?: boolean } = {},
) => {
  const eventos: string[] = [];
  const conexiones: ConexionBloqueo[] = [];
  const proveedor: ProveedorConexionBloqueo = {
    obtener: async () => {
      const numero = conexiones.length + 1;
      const conexion: ConexionBloqueo = {
        consultar: async (sql, valores) => {
          eventos.push(`conexion${numero}: ${sql} [${valores.join(",")}]`);
          if (sql.includes("GET_LOCK")) {
            if (opciones.falloAlAdquirir) throw new Error("Conexión perdida");
            return [{ adquirido: "adquirido" in opciones ? opciones.adquirido : 1 }];
          }
          if (opciones.falloAlLiberar) throw new Error("Conexión perdida");
          return [{ liberado: opciones.liberado ?? 1 }];
        },
      };
      conexiones.push(conexion);
      eventos.push(`obtener conexion${numero}`);
      return conexion;
    },
    liberar: async (conexion) => {
      eventos.push(`devolver conexion${conexiones.indexOf(conexion) + 1}`);
    },
    destruir: async (conexion) => {
      eventos.push(`destruir conexion${conexiones.indexOf(conexion) + 1}`);
    },
  };
  return { proveedor, eventos };
};

const silenciar = (t: any, ...metodos: Array<"info" | "warn" | "error">) =>
  metodos.map((metodo) => t.mock.method(console, metodo, () => undefined));

test("conBloqueo adquiere y libera en la misma conexión y devuelve el resultado", async () => {
  const { proveedor, eventos } = proveedorSimulado();

  const resultado = await conBloqueo(
    "tarea-prueba",
    async () => {
      eventos.push("tarea");
      return 42;
    },
    proveedor,
  );

  assert.deepEqual(resultado, { adquirido: true, resultado: 42 });
  assert.deepEqual(eventos, [
    "obtener conexion1",
    "conexion1: SELECT GET_LOCK(?, 0) AS adquirido [tarea-prueba]",
    "tarea",
    "conexion1: SELECT RELEASE_LOCK(?) AS liberado [tarea-prueba]",
    "devolver conexion1",
  ]);
});

test("conBloqueo libera el bloqueo aunque la tarea falle y propaga el error", async () => {
  const { proveedor, eventos } = proveedorSimulado();

  await assert.rejects(
    conBloqueo(
      "tarea-prueba",
      async () => {
        throw new Error("Fallo de la tarea");
      },
      proveedor,
    ),
    /Fallo de la tarea/,
  );

  assert.deepEqual(eventos.slice(-2), [
    "conexion1: SELECT RELEASE_LOCK(?) AS liberado [tarea-prueba]",
    "devolver conexion1",
  ]);
});

test("conBloqueo no ejecuta la tarea si otra instancia tiene el bloqueo", async (t) => {
  silenciar(t, "info");
  for (const adquirido of [0, null]) {
    const { proveedor, eventos } = proveedorSimulado({ adquirido });
    let ejecutada = false;

    const resultado = await conBloqueo(
      "tarea-prueba",
      async () => {
        ejecutada = true;
      },
      proveedor,
    );

    assert.deepEqual(resultado, { adquirido: false });
    assert.equal(ejecutada, false);
    // No se libera un bloqueo que no se obtuvo, pero la conexión vuelve al pool.
    assert.ok(!eventos.some((evento) => evento.includes("RELEASE_LOCK")));
    assert.equal(eventos[eventos.length - 1], "devolver conexion1");
  }
});

test("conBloqueo destruye la conexión si no puede confirmar la liberación", async (t) => {
  silenciar(t, "warn", "error");
  for (const opciones of [{ falloAlLiberar: true }, { liberado: 0 }]) {
    const { proveedor, eventos } = proveedorSimulado(opciones);

    const resultado = await conBloqueo("tarea-prueba", async () => "hecho", proveedor);

    assert.deepEqual(resultado, { adquirido: true, resultado: "hecho" });
    assert.equal(eventos[eventos.length - 1], "destruir conexion1");
    assert.ok(!eventos.includes("devolver conexion1"));
  }
});

test("conBloqueo no deja la conexión en el pool si falla la consulta del bloqueo", async (t) => {
  silenciar(t, "warn");
  const { proveedor, eventos } = proveedorSimulado({ falloAlAdquirir: true });
  let ejecutada = false;

  await assert.rejects(
    conBloqueo(
      "tarea-prueba",
      async () => {
        ejecutada = true;
      },
      proveedor,
    ),
    /Conexión perdida/,
  );

  assert.equal(ejecutada, false);
  assert.equal(eventos[eventos.length - 1], "destruir conexion1");
});

test("reservarEnvio envía solo la primera vez (INSERT IGNORE con clave única)", async (t) => {
  const marcas = new Set<string>();
  const consultas: any[] = [];
  t.mock.method(db as any, "query", async (sql: string, opciones: any) => {
    consultas.push({ sql, opciones });
    const clave = opciones.replacements.join("|");
    const nueva = !marcas.has(clave);
    marcas.add(clave);
    // Forma real de Sequelize para INSERT IGNORE: cabecera de mysql2 con affectedRows.
    const cabecera = { affectedRows: nueva ? 1 : 0 };
    return [cabecera, cabecera];
  });

  assert.equal(await reservarEnvio("caducidad-aviso", "solicitud:15", "dias:8:2026-12-08"), true);
  assert.equal(await reservarEnvio("caducidad-aviso", "solicitud:15", "dias:8:2026-12-08"), false);
  // Otro umbral u otra solicitud son avisos distintos.
  assert.equal(await reservarEnvio("caducidad-aviso", "solicitud:15", "dias:5:2026-12-08"), true);
  assert.equal(await reservarEnvio("caducidad-aviso", "solicitud:16", "dias:8:2026-12-08"), true);

  assert.match(consultas[0].sql, /^INSERT IGNORE INTO cron_envio \(tarea, referencia, marca\)/);
  assert.deepEqual(consultas[0].opciones.replacements, [
    "caducidad-aviso",
    "solicitud:15",
    "dias:8:2026-12-08",
  ]);
});

test("reservarEnvio acepta también el número de filas afectadas como metadato", async (t) => {
  const respuestas = [1, 0];
  t.mock.method(db as any, "query", async () => [undefined, respuestas.shift()]);
  assert.equal(await reservarEnvio("tarea", "ref", "marca"), true);
  assert.equal(await reservarEnvio("tarea", "ref", "marca"), false);
});

test("sin la tabla cron_envio (migración 019 pendiente) se avisa y se sigue enviando", async (t) => {
  const [avisos] = silenciar(t, "warn");
  t.mock.method(db as any, "query", async () => {
    throw Object.assign(new Error("Table 'cron_envio' doesn't exist"), {
      original: { code: "ER_NO_SUCH_TABLE", errno: 1146 },
    });
  });

  assert.equal(await reservarEnvio("tarea", "ref", "marca-1"), true);
  assert.equal(await reservarEnvio("tarea", "ref", "marca-2"), true);
  // El aviso se registra una sola vez por proceso.
  assert.equal(avisos.mock.callCount(), 1);
  assert.match(String(avisos.mock.calls[0].arguments[0]), /migración 019/);

  // Liberar y depurar tampoco fallan sin la tabla.
  await liberarEnvio("tarea", "ref", "marca-1");
  assert.equal(await depurarMarcasEnvio(), 0);
  assert.equal(avisos.mock.callCount(), 1);
});

test("un error distinto al registrar la marca no impide el envío", async (t) => {
  const [avisos] = silenciar(t, "warn");
  t.mock.method(db as any, "query", async () => {
    throw new Error("Conexión perdida");
  });
  assert.equal(await reservarEnvio("tarea", "ref", "marca"), true);
  assert.equal(avisos.mock.callCount(), 1);
});

test("liberarEnvio retira la marca y depurarMarcasEnvio borra por antigüedad con límite", async (t) => {
  const consultas: any[] = [];
  t.mock.method(db as any, "query", async (sql: string, opciones: any) => {
    consultas.push({ sql, opciones });
    return [{ affectedRows: 3 }, { affectedRows: 3 }];
  });

  await liberarEnvio("tarea", "ref", "marca");
  assert.match(consultas[0].sql, /^DELETE FROM cron_envio WHERE tarea = \? AND referencia = \? AND marca = \?/);
  assert.deepEqual(consultas[0].opciones.replacements, ["tarea", "ref", "marca"]);

  const antes = Date.now();
  assert.equal(await depurarMarcasEnvio(400, 500), 3);
  assert.match(consultas[1].sql, /fecha_creacion < \? LIMIT \?/);
  const [corte, lote] = consultas[1].opciones.replacements;
  assert.ok(Math.abs(antes - 400 * 24 * 60 * 60 * 1000 - corte.getTime()) < 5000);
  assert.equal(lote, 500);
});

test("semanaIso devuelve la semana ISO 8601 en UTC", () => {
  assert.equal(semanaIso(new Date("2026-11-30T09:00:00Z")), "2026-W49");
  assert.equal(semanaIso(new Date("2026-12-06T23:59:59Z")), "2026-W49");
  assert.equal(semanaIso(new Date("2026-12-07T00:00:00Z")), "2026-W50");
  // El 1 de enero de 2027 (viernes) pertenece a la última semana ISO de 2026.
  assert.equal(semanaIso(new Date("2027-01-01T12:00:00Z")), "2026-W53");
  assert.equal(semanaIso(new Date("2024-12-30T12:00:00Z")), "2025-W01");
});
