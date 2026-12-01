const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { Op } = require("sequelize");

const DIA = 24 * 60 * 60 * 1000;
const HOY = new Date("2026-11-30T15:00:00Z");

// Carga el cron con dependencias simuladas: sin base de datos y sin envío real de correos.
function cargar(entorno = "development") {
  const registro = (datos) => ({ getDataValue: (campo) => datos[campo] });
  const usuario = (id, extra = {}) => ({
    id,
    primerNombre: "Nombre",
    segundoNombre: null,
    primerApellido: "Apellido",
    segundoApellido: null,
    email: `usuario${id}@example.invalid`,
    ...extra,
  });
  const estado = {
    solicitudes: [],
    consultas: [],
    eventos: [],
    envios: [],
    logs: [],
    errores: [],
    horarios: [],
    marcas: new Set(),
    bloqueos: [],
    bloqueoDisponible: true,
    transaccionAbierta: false,
    falloCorreo: false,
    falloTransaccion: false,
  };
  const escritura = (nombre) => async (...args) => {
    const opciones = args[args.length - 1];
    estado.eventos.push({ tipo: nombre, args, enTransaccion: opciones.transaction === "tx" });
  };
  const dependencias = {
    sequelize: { Op },
    "node-cron": { schedule: (...args) => estado.horarios.push(args) },
    "../config/config": {
      [entorno]: { imagenEmail: "https://example.invalid/logo.png" },
    },
    "../enum/solicitudMultimendia.enum": {
      SOLICITUD_MULTIMEDIA_ENUM: { APROBADA: "APROBADA", CADUCADA: "CADUCADA" },
    },
    "../database/connection": {
      transaction: async (fn) => {
        estado.transaccionAbierta = true;
        try {
          if (estado.falloTransaccion) throw new Error("Fallo de base de datos simulado");
          const resultado = await fn("tx");
          estado.eventos.push({ tipo: "commit" });
          return resultado;
        } finally {
          estado.transaccionAbierta = false;
        }
      },
    },
    "../models/usuario.model": { update: escritura("usuario.update") },
    "../models/usuarioPermiso.model": { destroy: escritura("permiso.destroy") },
    "../models/solicitudMultimedia.model": {
      findAll: async (opciones) => {
        estado.consultas.push(opciones);
        const limite = opciones.where.tiempoAprobacion;
        return estado.solicitudes.filter((solicitud) => {
          const fecha = solicitud.getDataValue("tiempoAprobacion").getTime();
          if (limite[Op.gt] && !(fecha > limite[Op.gt].getTime())) return false;
          return fecha <= limite[Op.lte].getTime();
        });
      },
      update: escritura("solicitud.update"),
    },
    "./bloqueo": {
      conBloqueo: async (nombre, fn) => {
        estado.bloqueos.push(nombre);
        if (!estado.bloqueoDisponible) return { adquirido: false };
        return { adquirido: true, resultado: await fn() };
      },
    },
    "./marcaEnvio": {
      reservarEnvio: async (...clave) => {
        const marca = clave.join("|");
        if (estado.marcas.has(marca)) return false;
        estado.marcas.add(marca);
        return true;
      },
      liberarEnvio: async (...clave) => {
        estado.marcas.delete(clave.join("|"));
      },
    },
    "../helpers/email": async (...args) => {
      estado.envios.push({ args, transaccionAbierta: estado.transaccionAbierta });
      estado.eventos.push({ tipo: "correo", para: args[0] });
      if (estado.falloCorreo) throw new Error("Rechazo SMTP simulado");
    },
  };
  const archivo = path.join(__dirname, "../src/crons/notifyExpiration.ts");
  const codigo = ts.transpileModule(fs.readFileSync(archivo, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const modulo = { exports: {} };
  vm.runInNewContext(codigo, {
    exports: modulo.exports,
    module: modulo,
    __dirname: path.dirname(archivo),
    process: { env: { NODE_ENV: entorno } },
    console: {
      log: (...args) => estado.logs.push(args.join(" ")),
      info: (...args) => estado.logs.push(args.join(" ")),
      error: (...args) => estado.errores.push(args),
    },
    require: (nombre) => {
      if (Object.hasOwn(dependencias, nombre)) return dependencias[nombre];
      if (nombre === "fs" || nombre === "path") return require(nombre);
      throw new Error(`Dependencia no simulada: ${nombre}`);
    },
  }, { filename: archivo });
  const solicitud = (id, dias, datosUsuario = usuario(id * 10)) =>
    registro({
      id,
      tiempoAprobacion: new Date(HOY.getTime() + dias * DIA),
      usuario: datosUsuario,
    });
  return { estado, solicitud, usuario, modulo: modulo.exports };
}

const plano = (valor) => JSON.parse(JSON.stringify(valor));

test("los avisos previos solo cargan los atributos necesarios del usuario", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, 8)];
  await modulo.verificarFechasYEnviarCorreos(HOY);

  const consulta = estado.consultas[0];
  const atributosUsuario = plano(consulta.include[0].attributes);
  assert.deepEqual(atributosUsuario, [
    "id", "primerNombre", "segundoNombre", "primerApellido", "segundoApellido", "email",
  ]);
  assert.ok(!atributosUsuario.includes("password"));
  assert.ok(!atributosUsuario.includes("resetToken"));
  assert.deepEqual(plano(consulta.attributes), ["id", "tiempoAprobacion"]);
  assert.equal(consulta.where.estado, "APROBADA");
  assert.equal(consulta.where.emailVerificado, true);
  // Solo se consultan las que caducan dentro de los próximos 15 días.
  assert.equal(consulta.where.tiempoAprobacion[Op.gt].getTime(), HOY.getTime());
  assert.equal(consulta.where.tiempoAprobacion[Op.lte].getTime(), HOY.getTime() + 15 * DIA);
});

test("envía un aviso por umbral de días y no lo repite en una segunda ejecución", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [
    solicitud(1, 15), solicitud(2, 8), solicitud(3, 5), solicitud(4, 2), solicitud(5, 1),
    solicitud(6, 10), // No es un umbral de aviso.
    solicitud(7, 30), // Fuera del rango consultado.
  ];

  await modulo.verificarFechasYEnviarCorreos(HOY);
  assert.deepEqual(
    estado.envios.map((envio) => envio.args[0]),
    [10, 20, 30, 40, 50].map((id) => `usuario${id}@example.invalid`),
  );
  assert.ok(estado.marcas.has("caducidad-aviso|solicitud:2|dias:8:2026-12-08"));
  assert.match(estado.envios[1].args[2], /Nombre Apellido/);
  assert.doesNotMatch(estado.envios[1].args[2], /null/);
  assert.equal(estado.envios[1].args[4], true);

  // Reinicio, otra instancia o reloj desfasado: la misma corrida no repite ningún aviso.
  await modulo.verificarFechasYEnviarCorreos(HOY);
  assert.equal(estado.envios.length, 5);
  assert.equal(estado.logs.filter((log) => log.includes("ya enviado")).length, 5);
});

test("un acceso renovado vuelve a recibir el aviso del mismo umbral en su nuevo periodo", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, 8)];
  await modulo.verificarFechasYEnviarCorreos(HOY);

  // La misma solicitud, renovada: caduca 8 días después de una fecha posterior.
  const masTarde = new Date(HOY.getTime() + 90 * DIA);
  estado.solicitudes = [solicitud(1, 98)];
  await modulo.verificarFechasYEnviarCorreos(masTarde);

  assert.equal(estado.envios.length, 2);
  assert.equal(estado.marcas.size, 2);
});

test("si falla el correo de aviso se retira la marca y se continúa con los demás", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, 8), solicitud(2, 5)];
  estado.falloCorreo = true;

  await modulo.verificarFechasYEnviarCorreos(HOY);

  assert.equal(estado.envios.length, 2);
  assert.equal(estado.errores.length, 2);
  assert.equal(estado.marcas.size, 0);
  assert.ok(!estado.logs.some((log) => log.includes("Correo enviado")));
});

test("la caducidad confirma los cambios en la base de datos antes de enviar correos", async () => {
  const { estado, solicitud, usuario, modulo } = cargar();
  const compartido = usuario(10);
  estado.solicitudes = [
    solicitud(1, -1, compartido),
    solicitud(2, -2, compartido),
    solicitud(3, 0, usuario(30)),
    solicitud(4, -3, null), // Sin usuario: no se toca, como antes.
    solicitud(5, 3), // Aún vigente.
  ];

  await modulo.eliminarCredenciales(HOY);

  assert.deepEqual(
    estado.eventos.map((evento) => evento.tipo),
    ["usuario.update", "permiso.destroy", "solicitud.update", "commit", "correo", "correo", "correo"],
  );
  // Todas las escrituras van dentro de la transacción; ningún correo.
  assert.ok(estado.eventos.slice(0, 3).every((evento) => evento.enTransaccion));
  assert.ok(estado.envios.every((envio) => envio.transaccionAbierta === false));

  const [usuarios, permisos, solicitudes] = estado.eventos;
  assert.deepEqual(plano(usuarios.args[0]), { login: "" });
  assert.deepEqual(plano(usuarios.args[1].where.id[Op.in]), [10, 30]);
  assert.deepEqual(plano(permisos.args[0].where.usuario_id[Op.in]), [10, 30]);
  assert.deepEqual(plano(solicitudes.args[0]), { estado: "CADUCADA" });
  assert.deepEqual(plano(solicitudes.args[1].where.id[Op.in]), [1, 2, 3]);

  const consulta = estado.consultas[0];
  assert.ok(!plano(consulta.include[0].attributes).includes("password"));
  assert.equal(consulta.where.estado, "APROBADA");
});

test("un fallo de correo no revierte ni repite la caducidad", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, -1), solicitud(2, -1)];
  estado.falloCorreo = true;

  await modulo.eliminarCredenciales(HOY);

  // La transacción se confirmó una sola vez y se intentaron ambos correos.
  assert.equal(estado.eventos.filter((evento) => evento.tipo === "commit").length, 1);
  assert.equal(estado.eventos.filter((evento) => evento.tipo === "solicitud.update").length, 1);
  assert.equal(estado.envios.length, 2);
  assert.equal(estado.errores.length, 2);
});

test("si falla la base de datos no se envía ningún correo de caducidad", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, -1)];
  estado.falloTransaccion = true;

  await modulo.eliminarCredenciales(HOY);

  assert.equal(estado.envios.length, 0);
  assert.equal(estado.errores.length, 1);
});

test("sin accesos caducados no abre transacción", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, 3)];
  await modulo.eliminarCredenciales(HOY);
  assert.equal(estado.eventos.length, 0);
});

test("la tarea usa el bloqueo entre instancias y no hace nada si no lo obtiene", async () => {
  const { estado, solicitud, modulo } = cargar();
  estado.solicitudes = [solicitud(1, -1)];
  estado.bloqueoDisponible = false;

  const resultado = await modulo.ejecutarTareaCaducidad();

  assert.equal(resultado.adquirido, false);
  assert.deepEqual(estado.bloqueos, ["cron-notify-expiration-cmar-live"]);
  assert.equal(estado.consultas.length, 0);
  assert.equal(estado.envios.length, 0);
});

test("el cron se programa solo en producción, a la misma hora y con zona horaria UTC", async () => {
  assert.equal(cargar().estado.horarios.length, 0);
  const { estado } = cargar("production");
  assert.equal(estado.horarios.length, 1);
  assert.equal(estado.horarios[0][0], "0 15 * * *");
  assert.equal(estado.horarios[0][2].timezone, "UTC");
  await estado.horarios[0][1]();
  assert.deepEqual(estado.bloqueos, ["cron-notify-expiration-cmar-live"]);
});
