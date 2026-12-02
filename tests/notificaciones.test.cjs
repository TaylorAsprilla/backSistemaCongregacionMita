const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { Op } = require("sequelize");

/** Transpila un módulo TS y lo ejecuta en un contexto aislado con dependencias simuladas. */
function cargarModulo(rutaRelativa, dependencias, entorno = {}) {
  const archivo = path.join(__dirname, "..", rutaRelativa);
  const codigo = ts.transpileModule(fs.readFileSync(archivo, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const modulo = { exports: {} };
  vm.runInNewContext(codigo, {
    exports: modulo.exports,
    module: modulo,
    Buffer,
    console,
    Date,
    Intl,
    process: { env: entorno },
    require: (nombre) => {
      if (Object.hasOwn(dependencias, nombre)) return dependencias[nombre];
      throw new Error(`Dependencia no prevista: ${nombre}`);
    },
  });
  return modulo.exports;
}

const json = (valor) => JSON.parse(JSON.stringify(valor));

// ------------------------------------------------------------ Configuración real
const roles = cargarModulo("src/enum/roles.enum.ts", {});
const configDashboard = cargarModulo("src/config/dashboardSupervision.config.ts", {
  "../enum/roles.enum": roles,
});
const configNotificaciones = (env = {}) => cargarModulo("src/config/notificaciones.config.ts", {}, env);

// ------------------------------------------------------------ Base en memoria
/** Evalúa el subconjunto de `where` de Sequelize que usa el servicio. */
function coincide(fila, where) {
  return Reflect.ownKeys(where).every((clave) => {
    const condicion = where[clave];
    if (clave === Op.or) return condicion.some((alt) => coincide(fila, alt));
    const valor = fila[clave];
    if (condicion !== null && typeof condicion === "object" && !(condicion instanceof Date)) {
      const [operador] = Reflect.ownKeys(condicion);
      const ref = condicion[operador];
      if (operador === Op.in) return ref.includes(valor);
      if (operador === Op.ne) return valor !== ref;
      if (operador === Op.gt) return valor !== null && valor > ref;
      if (operador === Op.lt) return valor !== null && valor < ref;
      throw new Error("Operador no soportado en la prueba");
    }
    return valor === condicion;
  });
}

function crearEntorno({ permisos = {} } = {}) {
  const filas = [];
  let siguienteId = 1;
  const envolver = (f) => ({ getDataValue: (c) => f[c], ...f });

  const Notificacion = {
    CATEGORIAS_NOTIFICACION: ["INFORMATIVA", "PENDIENTE", "ADMINISTRATIVA", "SOLICITUD"],
    count: async ({ where }) => filas.filter((f) => coincide(f, where)).length,
    findAndCountAll: async ({ where, limit, offset }) => {
      const todas = filas
        .filter((f) => coincide(f, where))
        .sort((a, b) => b.fecha_creacion - a.fecha_creacion || b.id - a.id);
      return { count: todas.length, rows: todas.slice(offset, offset + limit).map(envolver) };
    },
    update: async (valores, { where }) => {
      const objetivo = filas.filter((f) => coincide(f, where));
      objetivo.forEach((f) => Object.assign(f, valores));
      return [objetivo.length];
    },
    destroy: async ({ where }) => {
      const antes = filas.length;
      for (let i = filas.length - 1; i >= 0; i--) if (coincide(filas[i], where)) filas.splice(i, 1);
      return antes - filas.length;
    },
  };

  const consultas = [];
  const db = {
    /** Simula INSERT IGNORE con el índice único (usuario_id, clave_evento). */
    query: async (sql, { replacements }) => {
      consultas.push({ sql, replacements });
      let afectadas = 0;
      for (let i = 0; i < replacements.length; i += 10) {
        const [usuario_id, tipo, categoria, titulo, mensaje, entidad_tipo, entidad_id, url_destino, clave_evento, fecha_expiracion] =
          replacements.slice(i, i + 10);
        if (filas.some((f) => f.usuario_id === usuario_id && f.clave_evento === clave_evento)) continue;
        filas.push({
          id: siguienteId++,
          usuario_id, tipo, categoria, titulo, mensaje, entidad_tipo, entidad_id, url_destino, clave_evento,
          leida: false,
          fecha_lectura: null,
          fecha_creacion: new Date(Date.now() + siguienteId),
          fecha_expiracion,
        });
        afectadas++;
      }
      return [0, afectadas];
    },
  };

  const servicio = cargarModulo(
    "src/services/notificaciones/notificacion.service.ts",
    {
      crypto: require("node:crypto"),
      sequelize: { Op },
      "../../database/connection": db,
      "../../models/notificacion.model": Notificacion,
      "../../config/notificaciones.config": configNotificaciones(),
      "../../config/dashboardSupervision.config": configDashboard,
      "../dashboardSupervision/consultas": { obtenerPermisosUsuario: async (id) => permisos[id] ?? [] },
    },
  );
  return { servicio, filas, consultas };
}

const base = (extra = {}) => ({
  tipo: "PRUEBA",
  categoria: "INFORMATIVA",
  titulo: "Título",
  mensaje: "Mensaje",
  claveEvento: "EVT:1",
  ...extra,
});

// ------------------------------------------------------------------ Servicio

test("crea una notificación y solo la ve su destinatario", async () => {
  const { servicio } = crearEntorno();
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 7, ...base() }]), 1);

  const mias = await servicio.listar(7);
  assert.equal(mias.total, 1);
  assert.equal(mias.noLeidas, 1);
  assert.equal(mias.notificaciones[0].titulo, "Título");
  assert.equal(mias.notificaciones[0].leida, false);

  const ajenas = await servicio.listar(8);
  assert.equal(ajenas.total, 0);
  assert.equal(await servicio.contarNoLeidas(8), 0);
});

test("evita duplicados: el mismo evento para el mismo usuario se crea una sola vez", async () => {
  const { servicio, filas } = crearEntorno();
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 7, ...base() }]), 1);
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 7, ...base() }]), 0);
  // El mismo evento para otro usuario sí es una notificación distinta.
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 8, ...base() }]), 1);
  // Otro evento para el mismo usuario también.
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 7, ...base({ claveEvento: "EVT:2" }) }]), 1);
  assert.equal(filas.length, 3);
  assert.equal(await servicio.contarNoLeidas(7), 2);
});

test("crearParaUsuarios descarta ids repetidos o inválidos", async () => {
  const { servicio, filas } = crearEntorno();
  const { usuarioId, ...datos } = { usuarioId: 0, ...base() };
  assert.equal(await servicio.crearParaUsuarios([7, 7, 8, 0, -1, NaN, 1.5], datos), 2);
  assert.deepEqual(filas.map((f) => f.usuario_id).sort(), [7, 8]);
});

test("valida datos obligatorios, recorta textos y solo admite rutas internas", async () => {
  const { servicio, filas } = crearEntorno();
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 7, ...base({ titulo: "" }) }]), 0);
  assert.equal(await servicio.crearNotificaciones([{ usuarioId: 7, ...base({ categoria: "OTRA" }) }]), 0);

  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base({ mensaje: "x".repeat(900), urlDestino: "https://malo.example/robo" }) },
    { usuarioId: 7, ...base({ claveEvento: "EVT:2", urlDestino: "/sistema/ver-informe/12" }) },
    { usuarioId: 7, ...base({ claveEvento: "EVT:3", urlDestino: "//malo.example" }) },
  ]);
  assert.equal(filas[0].mensaje.length, 500);
  assert.equal(filas[0].url_destino, null);
  assert.equal(filas[1].url_destino, "/sistema/ver-informe/12");
  assert.equal(filas[2].url_destino, null);
});

test("una clave de evento demasiado larga se reduce de forma estable", () => {
  const { servicio } = crearEntorno();
  const larga = "A".repeat(400);
  const a = servicio.normalizarClaveEvento(larga);
  assert.ok(a.length <= 191);
  assert.equal(a, servicio.normalizarClaveEvento(larga));
  assert.notEqual(a, servicio.normalizarClaveEvento(larga + "B"));
});

test("marcar como leída actualiza contador y es idempotente", async () => {
  const { servicio, filas } = crearEntorno();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base() },
    { usuarioId: 7, ...base({ claveEvento: "EVT:2" }) },
  ]);
  await servicio.marcarLeida(7, filas[0].id);
  assert.equal(await servicio.contarNoLeidas(7), 1);
  assert.equal(filas[0].leida, true);
  assert.ok(filas[0].fecha_lectura instanceof Date);
  await servicio.marcarLeida(7, filas[0].id); // ya leída: no falla
  assert.equal(await servicio.contarNoLeidas(7), 1);
});

test("un usuario no puede leer ni borrar notificaciones de otro (responde 404)", async () => {
  const { servicio, filas } = crearEntorno();
  await servicio.crearNotificaciones([{ usuarioId: 7, ...base() }]);
  const ajena = filas[0].id;

  await assert.rejects(() => servicio.marcarLeida(8, ajena), (e) => e.statusCode === 404);
  await assert.rejects(() => servicio.eliminar(8, ajena), (e) => e.statusCode === 404);
  assert.equal(filas[0].leida, false);
  assert.equal(filas.length, 1);
  await assert.rejects(() => servicio.marcarLeida(7, 9999), (e) => e.code === "NOTIFICACION_NO_ENCONTRADA");
});

test("marcar todas como leídas solo afecta al propio usuario", async () => {
  const { servicio } = crearEntorno();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base() },
    { usuarioId: 7, ...base({ claveEvento: "EVT:2" }) },
    { usuarioId: 8, ...base() },
  ]);
  assert.equal(await servicio.marcarTodasLeidas(7), 2);
  assert.equal(await servicio.contarNoLeidas(7), 0);
  assert.equal(await servicio.contarNoLeidas(8), 1);
});

test("filtros por estado y categoría, orden e historial paginado", async () => {
  const { servicio, filas } = crearEntorno();
  const lote = [];
  for (let i = 1; i <= 25; i++) {
    lote.push({ usuarioId: 7, ...base({ claveEvento: `E:${i}`, categoria: i % 5 === 0 ? "PENDIENTE" : "INFORMATIVA", titulo: `N${i}` }) });
  }
  await servicio.crearNotificaciones(lote);
  await servicio.marcarLeida(7, filas[24].id);

  const pagina1 = await servicio.listar(7, { porPagina: 10 });
  assert.equal(pagina1.total, 25);
  assert.equal(pagina1.totalPaginas, 3);
  assert.equal(pagina1.notificaciones.length, 10);
  assert.equal(pagina1.notificaciones[0].titulo, "N25", "la más reciente primero");

  const pagina3 = await servicio.listar(7, { porPagina: 10, pagina: 3 });
  assert.equal(pagina3.notificaciones.length, 5);

  const noLeidas = await servicio.listar(7, { estado: "no-leidas", porPagina: 50 });
  assert.equal(noLeidas.total, 24);
  assert.equal((await servicio.listar(7, { estado: "leidas" })).total, 1);
  assert.equal((await servicio.listar(7, { categoria: "PENDIENTE", porPagina: 50 })).total, 5);
  await assert.rejects(() => servicio.listar(7, { categoria: "NOPE" }), (e) => e.statusCode === 400);

  // El tamaño de página está acotado.
  assert.equal((await servicio.listar(7, { porPagina: 5000 })).porPagina, 50);
});

test("alertas administrativas: solo las ve quien conserva el permiso autorizado", async () => {
  const { servicio } = crearEntorno({ permisos: { 1: ["1"], 7: ["4"] } });
  const admin = { ...base({ categoria: "ADMINISTRATIVA", claveEvento: "ADM:1" }) };
  await servicio.crearNotificaciones([
    { usuarioId: 1, ...admin },
    { usuarioId: 7, ...admin }, // se creó, pero 7 no tiene permiso: no debe verla
    { usuarioId: 7, ...base() },
  ]);

  assert.equal((await servicio.listar(1)).total, 1);
  assert.equal(await servicio.contarNoLeidas(1), 1);

  const deSiete = await servicio.listar(7);
  assert.equal(deSiete.total, 1);
  assert.equal(deSiete.notificaciones[0].categoria, "INFORMATIVA");
  assert.equal(await servicio.contarNoLeidas(7), 1);
  assert.equal((await servicio.listar(7, { categoria: "ADMINISTRATIVA" })).total, 0);

  // "Marcar todas" tampoco toca las que no puede ver.
  assert.equal(await servicio.marcarTodasLeidas(7), 1);
});

test("las notificaciones expiradas no se muestran ni cuentan", async () => {
  const { servicio } = crearEntorno();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base({ expiraEn: new Date(Date.now() - 1000) }) },
    { usuarioId: 7, ...base({ claveEvento: "EVT:2", expiraEn: new Date(Date.now() + 3_600_000) }) },
    { usuarioId: 7, ...base({ claveEvento: "EVT:3" }) },
  ]);
  assert.equal((await servicio.listar(7)).total, 2);
  assert.equal(await servicio.contarNoLeidas(7), 2);
});

test("la depuración respeta la política de conservación", async () => {
  const { servicio, filas } = crearEntorno();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base({ claveEvento: "vieja-leida" }) },
    { usuarioId: 7, ...base({ claveEvento: "vieja-no-leida" }) },
    { usuarioId: 7, ...base({ claveEvento: "reciente" }) },
    { usuarioId: 7, ...base({ claveEvento: "expirada", expiraEn: new Date("2020-01-01") }) },
  ]);
  const dia = 86_400_000;
  filas[0].leida = true;
  filas[0].fecha_creacion = new Date(Date.now() - 100 * dia); // leída > 90 días
  filas[1].fecha_creacion = new Date(Date.now() - 100 * dia); // no leída < 365 días: se conserva
  const borradas = await servicio.depurar();
  assert.equal(borradas, 2);
  assert.deepEqual(filas.map((f) => f.clave_evento).sort(), ["reciente", "vieja-no-leida"]);
});

// --------------------------------------------------------------- Controlador

function crearControlador(opciones) {
  const entorno = crearEntorno(opciones);
  const controlador = cargarModulo("src/controllers/notificacion.controller.ts", {
    "../middlewares/validar-jwt": {},
    "../services/notificaciones/notificacion.service": entorno.servicio,
  });
  return { ...entorno, controlador };
}

const res = () => {
  const r = { codigo: 200, cuerpo: undefined };
  r.status = (c) => ((r.codigo = c), r);
  r.json = (b) => ((r.cuerpo = json(b)), r);
  return r;
};
const req = (extra = {}) => ({ id: 7, sessionType: "NORMAL", query: {}, params: {}, ...extra });

test("controlador: lista solo las notificaciones del usuario del JWT, ignorando usuario_id enviado", async () => {
  const { controlador, servicio } = crearControlador();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base() },
    { usuarioId: 8, ...base({ titulo: "AJENA" }) },
  ]);
  const r = res();
  await controlador.listarNotificaciones(req({ query: { usuario_id: "8", usuarioId: "8" } }), r);
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.cuerpo.notificaciones.map((n) => n.titulo), ["Título"]);
  assert.equal(r.cuerpo.noLeidas, 1);
});

test("controlador: contador de no leídas y marcado individual", async () => {
  const { controlador, servicio, filas } = crearControlador();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base() },
    { usuarioId: 7, ...base({ claveEvento: "EVT:2" }) },
  ]);
  let r = res();
  await controlador.contarNotificacionesNoLeidas(req(), r);
  assert.equal(r.cuerpo.noLeidas, 2);

  r = res();
  await controlador.marcarNotificacionLeida(req({ params: { id: String(filas[0].id) } }), r);
  assert.equal(r.codigo, 200);
  assert.equal(r.cuerpo.noLeidas, 1);
});

test("controlador: manipular el id de otra persona devuelve 404 y no modifica nada", async () => {
  const { controlador, servicio, filas } = crearControlador();
  await servicio.crearNotificaciones([{ usuarioId: 8, ...base() }]);
  const idAjeno = String(filas[0].id);

  let r = res();
  await controlador.marcarNotificacionLeida(req({ params: { id: idAjeno } }), r);
  assert.equal(r.codigo, 404);
  r = res();
  await controlador.eliminarNotificacion(req({ params: { id: idAjeno } }), r);
  assert.equal(r.codigo, 404);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].leida, false);
});

test("controlador: marcar todas, eliminar propia y validación de entradas", async () => {
  const { controlador, servicio, filas } = crearControlador();
  await servicio.crearNotificaciones([
    { usuarioId: 7, ...base() },
    { usuarioId: 7, ...base({ claveEvento: "EVT:2" }) },
  ]);
  let r = res();
  await controlador.marcarNotificacionesLeidas(req(), r);
  assert.equal(r.cuerpo.marcadas, 2);
  assert.equal(r.cuerpo.noLeidas, 0);

  r = res();
  await controlador.eliminarNotificacion(req({ params: { id: String(filas[0].id) } }), r);
  assert.equal(r.codigo, 200);
  assert.equal(filas.length, 1);

  for (const id of ["abc", "-3", "0", "1.5"]) {
    r = res();
    await controlador.marcarNotificacionLeida(req({ params: { id } }), r);
    assert.equal(r.codigo, 400, `id ${id}`);
  }
  r = res();
  await controlador.listarNotificaciones(req({ query: { estado: "otro" } }), r);
  assert.equal(r.codigo, 400);
  r = res();
  await controlador.listarNotificaciones(req({ query: { categoria: "NOPE" } }), r);
  assert.equal(r.codigo, 400);
});

test("controlador: las sesiones QR y sin usuario no tienen notificaciones (403)", async () => {
  const { controlador } = crearControlador();
  for (const sesion of [{ sessionType: "QR" }, { id: undefined }]) {
    for (const accion of ["listarNotificaciones", "contarNotificacionesNoLeidas", "marcarNotificacionesLeidas"]) {
      const r = res();
      await controlador[accion](req(sesion), r);
      assert.equal(r.codigo, 403, `${accion} ${JSON.stringify(sesion)}`);
    }
  }
});

// --------------------------------------------------------- Emisores de eventos

function crearEmisores({
  informes = {},
  informesPeriodo = [],
  congregaciones = {},
  listaCongregaciones = [],
  paises = [],
  obrerosPais = {},
  administradores = [],
  responsablesPorCongregacion = {},
  alertas = [],
  contextoAlertas = {},
  env = {},
} = {}) {
  const creadas = [];
  const guardar = async (items) => {
    let nuevas = 0;
    for (const n of items) {
      if (!creadas.some((c) => c.usuarioId === n.usuarioId && c.claveEvento === n.claveEvento)) {
        creadas.push(n);
        nuevas++;
      }
    }
    return nuevas;
  };
  const registro = (obj) => ({ ...obj, getDataValue: (c) => obj[c] });
  const filtrosPedidos = [];

  const eventos = cargarModulo("src/services/notificaciones/eventos.ts", {
    "../../models/congregacion.model": { findAll: async () => listaCongregaciones.map(registro) },
    "../../models/informe.model": {
      findByPk: async (id) => (informes[id] ? registro(informes[id]) : null),
      findAll: async () => informesPeriodo.map(registro),
    },
    "../../models/pais.model": { findAll: async () => paises.map(registro) },
    "../../models/solicitudMultimedia.model": { findByPk: async () => null },
    "../../models/usuario.model": { findByPk: async () => null },
    "../../enum/informe.enum": { ESTADO_INFORME_ENUM: { ABIERTO: "Abierto", CERRADO: "Cerrado", ELIMINADO: "Eliminado" } },
    "../../config/notificaciones.config": configNotificaciones(env),
    "../../config/dashboardSupervision.config": configDashboard,
    "../../helpers/periodoInforme": cargarModulo("src/helpers/periodoInforme.ts", {}),
    "../dashboardSupervision.service": {
      leerFiltros: (q) => (filtrosPedidos.push(q), { anio: Number(q.anio), trimestre: Number(q.trimestre) }),
      obtenerAlertas: async () => ({
        contexto: {
          periodoComparacion: { etiqueta: "Q2 2026" },
          coberturaTemporal: { sinCobertura: false },
          ...contextoAlertas,
        },
        alertas,
      }),
    },
    "./notificacion.service": {
      crearNotificaciones: guardar,
      crearParaUsuarios: (ids, datos) => guardar([...new Set(ids)].map((usuarioId) => ({ ...datos, usuarioId }))),
    },
    "./destinatarios": {
      obtenerAdministradores: async () => administradores,
      obtenerAprobadoresDeSolicitante: async () => [],
      obtenerObrerosPais: async (paisId) => obrerosPais[paisId] ?? [],
      obtenerResponsablesCongregacion: async (id) => congregaciones[id] ?? null,
      obtenerResponsablesPorCongregacion: async (ids) =>
        new Map(ids.filter((id) => responsablesPorCongregacion[id]).map((id) => [id, responsablesPorCongregacion[id]])),
      unicos: (...v) => [...new Set(v.flat().map(Number).filter((n) => Number.isInteger(n) && n > 0))],
    },
  });
  return { eventos, creadas, filtrosPedidos };
}

const informeCiudad = (extra = {}) => ({
  id: 10,
  usuario_id: 5,
  tipo_congregacion: "CONGREGACION",
  congregacion_id: 3,
  nombre_unidad: "Congregación Bogotá",
  estado: "Cerrado",
  periodo: "2026-07-01",
  ...extra,
});

test("informe cerrado: confirma a los responsables y avisa al Obrero País sin duplicar", async () => {
  const { eventos, creadas } = crearEmisores({
    informes: { 10: informeCiudad() },
    congregaciones: { 3: { nombre: "Bogotá", paisId: 1, responsables: [5, 6] } },
    obrerosPais: { 1: [20] },
  });
  await eventos.notificarInformeCerrado(10, 5);
  const porUsuario = Object.fromEntries(creadas.map((c) => [c.usuarioId, c.tipo]));
  assert.deepEqual(porUsuario, { 5: "INFORME_ENTREGADO", 6: "INFORME_ENTREGADO", 20: "INFORME_ENTREGADO_PAIS" });
  assert.ok(creadas.every((c) => c.urlDestino === "/sistema/ver-informe/10"));

  // Repetir el evento no crea nada nuevo.
  const total = creadas.length;
  await eventos.notificarInformeCerrado(10, 5);
  assert.equal(creadas.length, total);
});

test("informe cerrado automáticamente usa un mensaje propio", async () => {
  const { eventos, creadas } = crearEmisores({
    informes: { 10: informeCiudad() },
    congregaciones: { 3: { nombre: "Bogotá", paisId: 1, responsables: [5] } },
  });
  await eventos.notificarInformeCerrado(10, null);
  assert.equal(creadas[0].tipo, "INFORME_CERRADO_AUTOMATICO");
  assert.match(creadas[0].mensaje, /tercer trimestre de 2026/);
});

test("no se generan avisos de entrega para Congregación Campo, País ni informes abiertos", async () => {
  const { eventos, creadas } = crearEmisores({
    informes: {
      11: informeCiudad({ id: 11, tipo_congregacion: "CAMPO" }),
      12: informeCiudad({ id: 12, tipo_congregacion: "PAIS" }),
      13: informeCiudad({ id: 13, estado: "Abierto" }),
    },
    congregaciones: { 3: { nombre: "Bogotá", paisId: 1, responsables: [5] } },
    obrerosPais: { 1: [20] },
  });
  for (const id of [11, 12, 13]) await eventos.notificarInformeCerrado(id, 5);
  for (const id of [11, 12]) await eventos.notificarInformeCreado(id);
  assert.equal(creadas.length, 0);
});

test("informe creado: confirmación al autor con la fecha límite real del periodo", async () => {
  const { eventos, creadas } = crearEmisores({ informes: { 10: informeCiudad({ estado: "Abierto" }) } });
  await eventos.notificarInformeCreado(10);
  assert.equal(creadas.length, 1);
  assert.equal(creadas[0].usuarioId, 5);
  assert.equal(creadas[0].claveEvento, "INFORME_REGISTRADO:10");
  assert.match(creadas[0].mensaje, /14 de octubre de 2026/, "el cierre del Q3 2026 es el 14 de octubre");
});

const escenarioPendientes = () => ({
  listaCongregaciones: [
    { id: 3, congregacion: "Bogotá", pais_id: 1, idObreroEncargado: 5, idObreroEncargadoDos: 6 },
    { id: 4, congregacion: "Cali", pais_id: 1, idObreroEncargado: 8, idObreroEncargadoDos: null },
  ],
  informesPeriodo: [{ congregacion_id: 4, estado: "Cerrado" }],
  paises: [{ id: 1, pais: "Colombia" }],
  obrerosPais: { 1: [20] },
  administradores: [1],
});

test("recordatorio de informe pendiente: solo cuando falta poco para la fecha límite real", async () => {
  const { eventos, creadas } = crearEmisores(escenarioPendientes());
  // Q3 2026 cierra el 14 de octubre: faltando ~2 días aplica el umbral de 3.
  await eventos.generarRecordatoriosInformePendiente(new Date("2026-10-12T15:00:00Z"));

  const responsables = creadas.filter((c) => c.tipo === "INFORME_PENDIENTE");
  assert.deepEqual(responsables.map((c) => c.usuarioId).sort(), [5, 6], "solo la congregación sin informe cerrado");
  assert.ok(responsables.every((c) => c.categoria === "PENDIENTE" && c.claveEvento === "INFORME_PENDIENTE:3:2026-07-01:3"));
  assert.match(responsables[0].mensaje, /14 de octubre de 2026/);

  const pais = creadas.find((c) => c.tipo === "INFORME_PENDIENTE_PAIS");
  assert.equal(pais.usuarioId, 20);
  assert.match(pais.mensaje, /Bogotá/);
  assert.doesNotMatch(pais.mensaje, /Cali/);

  const admin = creadas.find((c) => c.tipo === "INFORME_PENDIENTE_ADMIN");
  assert.equal(admin.usuarioId, 1);
  assert.equal(admin.categoria, "ADMINISTRATIVA");
});

test("recordatorio de informe pendiente: no se repite el mismo día ni fuera de la ventana", async () => {
  const { eventos, creadas } = crearEmisores(escenarioPendientes());
  const ahora = new Date("2026-10-12T15:00:00Z");
  await eventos.generarRecordatoriosInformePendiente(ahora);
  const total = creadas.length;
  await eventos.generarRecordatoriosInformePendiente(new Date("2026-10-12T20:00:00Z"));
  assert.equal(creadas.length, total, "mismo umbral: sin duplicados");

  // Un día después ya aplica el umbral de 1: es otro aviso.
  await eventos.generarRecordatoriosInformePendiente(new Date("2026-10-13T15:00:00Z"));
  assert.ok(creadas.length > total);
  assert.ok(creadas.some((c) => c.claveEvento === "INFORME_PENDIENTE:3:2026-07-01:1"));

  // Lejos de la fecha límite y con el periodo ya vencido no se avisa.
  const otro = crearEmisores(escenarioPendientes());
  await otro.eventos.generarRecordatoriosInformePendiente(new Date("2026-09-20T15:00:00Z"));
  await otro.eventos.generarRecordatoriosInformePendiente(new Date("2026-10-14T06:00:00Z"));
  assert.equal(otro.creadas.length, 0);
});

test("recordatorio de informe pendiente: una congregación sin obrero no cuenta como pendiente", async () => {
  const { eventos, creadas } = crearEmisores({
    listaCongregaciones: [
      { id: 3, congregacion: "Bogotá", pais_id: 1, idObreroEncargado: 5, idObreroEncargadoDos: null },
      { id: 4, congregacion: "Sin obrero", pais_id: 1, idObreroEncargado: null, idObreroEncargadoDos: null },
    ],
    paises: [{ id: 1, pais: "Colombia" }],
    obrerosPais: { 1: [20] },
    administradores: [1],
  });
  await eventos.generarRecordatoriosInformePendiente(new Date("2026-10-12T15:00:00Z"));

  const admin = creadas.find((c) => c.tipo === "INFORME_PENDIENTE_ADMIN");
  assert.match(admin.mensaje, /^1 congregación/, "solo cuenta la que tiene obrero");
  const pais = creadas.find((c) => c.tipo === "INFORME_PENDIENTE_PAIS");
  assert.match(pais.mensaje, /Bogotá/);
  assert.doesNotMatch(pais.mensaje, /Sin obrero/);

  // Si ninguna congregación pendiente tiene obrero, no se avisa a nadie.
  const soloSinObrero = crearEmisores({
    listaCongregaciones: [{ id: 4, congregacion: "Sin obrero", pais_id: 1, idObreroEncargado: null, idObreroEncargadoDos: null }],
    paises: [{ id: 1, pais: "Colombia" }],
    administradores: [1],
  });
  await soloSinObrero.eventos.generarRecordatoriosInformePendiente(new Date("2026-10-12T15:00:00Z"));
  assert.equal(soloSinObrero.creadas.length, 0);
});

test("umbrales de recordatorio configurables por entorno", async () => {
  const { eventos, creadas } = crearEmisores({ ...escenarioPendientes(), env: { NOTIF_INFORME_DIAS_ANTES: "10, 5" } });
  await eventos.generarRecordatoriosInformePendiente(new Date("2026-10-08T15:00:00Z")); // faltan ~6 días
  assert.ok(creadas.some((c) => c.claveEvento === "INFORME_PENDIENTE:3:2026-07-01:10"));
});

const alerta = (extra = {}) => ({
  id: "CONGREGACION-3-DISMINUCION-asistenciaGeneral",
  tipo: "DISMINUCION",
  nivel: "ATENCION",
  unidad: { tipo: "CONGREGACION", id: 3, nombre: "Bogotá" },
  mensaje: "Asistencia general disminuyó 12,5 % en Q3 2026 respecto a Q2 2026 (120 → 105).",
  periodo: "Q3 2026",
  ...extra,
});

test("alertas de supervisión: solo administradores, periodo cerrado, con valores y comparación", async () => {
  const { eventos, creadas, filtrosPedidos } = crearEmisores({
    administradores: [1, 2],
    alertas: [alerta(), alerta({ id: "CONGREGACION-3-INFORME_PENDIENTE", tipo: "INFORME_PENDIENTE" })],
  });
  // 2026-11-18: el periodo activo es Q4; se analiza Q3 (ya cerrado).
  await eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));

  assert.deepEqual(json(filtrosPedidos), [{ anio: "2026", trimestre: "3" }]);
  assert.equal(creadas.length, 2, "una por administrador; INFORME_PENDIENTE se excluye");
  assert.deepEqual(creadas.map((c) => c.usuarioId).sort(), [1, 2]);
  assert.ok(creadas.every((c) => c.categoria === "ADMINISTRATIVA"));
  assert.match(creadas[0].mensaje, /12,5 %.*Q3 2026.*Q2 2026.*120 → 105/);
  // Abre el detalle de la congregación de la alerta (los dos puntos van codificados).
  assert.equal(creadas[0].urlDestino, "/sistema/dashboard-supervision?anio=2026&trimestre=3&detalle=CONGREGACION%3A3");
  assert.equal(creadas[0].claveEvento, "SUPERVISION:CONGREGACION-3-DISMINUCION-asistenciaGeneral:Q3 2026:Q2 2026");

  // Ejecutarlo de nuevo no repite las alertas.
  await eventos.generarAlertasSupervision(new Date("2026-11-19T10:00:00Z"));
  assert.equal(creadas.length, 2);
});

test("alertas de supervisión: respeta cobertura, tope por ejecución y sin administradores no crea nada", async () => {
  const sinCobertura = crearEmisores({
    administradores: [1],
    alertas: [alerta()],
    contextoAlertas: { coberturaTemporal: { sinCobertura: true } },
  });
  await sinCobertura.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(sinCobertura.creadas.length, 0);

  // Antes del inicio de cobertura (2026-07-01) no se analiza.
  const antiguo = crearEmisores({ administradores: [1], alertas: [alerta()] });
  await antiguo.eventos.generarAlertasSupervision(new Date("2026-07-20T10:00:00Z")); // analizaría Q1/Q2
  assert.equal(antiguo.creadas.length, 0);

  const muchas = crearEmisores({
    administradores: [1],
    env: { NOTIF_SUPERVISION_MAX: "3" },
    alertas: Array.from({ length: 10 }, (_, i) => alerta({ id: `X-${i}` })),
  });
  await muchas.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  const individuales = muchas.creadas.filter((c) => c.tipo !== "SUPERVISION_RESUMEN");
  assert.equal(individuales.length, 3);
  // Las que superan el tope no se pierden: un único aviso remite al tablero.
  const resumen = muchas.creadas.filter((c) => c.tipo === "SUPERVISION_RESUMEN");
  assert.equal(resumen.length, 1);
  assert.match(resumen[0].mensaje, /10 alertas.*primeras 3/);
  assert.equal(resumen[0].claveEvento, "SUPERVISION_RESUMEN:2026-T3");

  const sinAdmins = crearEmisores({ administradores: [], alertas: [alerta()] });
  await sinAdmins.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(sinAdmins.creadas.length, 0);
});

test("alertas de supervisión: el obrero de Ciudad recibe todas las de su congregación y solo las suyas", async () => {
  const favorable = alerta({
    id: "CONGREGACION-3-INCREMENTO-visitasTotales",
    tipo: "INCREMENTO",
    nivel: "INFORMATIVA",
    mensaje: "Visitas pastorales totales aumentó 20 % en Q3 2026 respecto a Q2 2026 (10 → 12).",
  });
  const sinInforme = alerta({ id: "CONGREGACION-3-INFORME_PENDIENTE", tipo: "INFORME_PENDIENTE" });
  const deOtra = alerta({ id: "CONGREGACION-9-DISMINUCION-asistenciaGeneral", unidad: { tipo: "CONGREGACION", id: 9, nombre: "Cali" } });
  const deCampo = alerta({ id: "CAMPO-4-DISMINUCION-asistenciaGeneral", unidad: { tipo: "CAMPO", id: 3, nombre: "Campo" } });

  const { eventos, creadas } = crearEmisores({
    administradores: [1],
    responsablesPorCongregacion: { 3: [5, 6], 9: [7] },
    alertas: [alerta(), favorable, sinInforme, deOtra, deCampo],
  });
  await eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));

  const paraObreros = creadas.filter((c) => c.tipo.startsWith("SUPERVISION_CIUDAD_"));
  const de = (usuarioId) => paraObreros.filter((c) => c.usuarioId === usuarioId);

  // Cada responsable de la congregación 3 recibe sus tres alertas, incluida la de informe no entregado.
  assert.equal(de(5).length, 3);
  assert.equal(de(6).length, 3);
  // El responsable de la congregación 9 solo ve la suya; los campos no generan avisos.
  assert.equal(de(7).length, 1);
  assert.match(de(7)[0].claveEvento, /CONGREGACION-9-/);
  assert.ok(paraObreros.every((c) => c.entidadTipo === "CONGREGACION"));

  // Nunca en la categoría administrativa, que solo ve quien entra al tablero general.
  assert.ok(paraObreros.every((c) => c.categoria === "INFORMATIVA"));
  assert.ok(paraObreros.every((c) =>
    c.urlDestino === `/sistema/dashboard-informes-obrero?anio=2026&trimestre=3&detalle=CONGREGACION%3A${c.entidadId}`));

  const atencion = de(5).find((c) => c.tipo === "SUPERVISION_CIUDAD_DISMINUCION");
  assert.equal(atencion.titulo, "Punto de atención en su congregación");
  assert.match(atencion.mensaje, /12,5 %.*Le recomendamos revisarlo/);
  assert.equal(atencion.claveEvento, "SUPERVISION_CIUDAD:CONGREGACION-3-DISMINUCION-asistenciaGeneral:2026-T3");

  const bueno = de(5).find((c) => c.tipo === "SUPERVISION_CIUDAD_INCREMENTO");
  assert.equal(bueno.titulo, "Aspecto favorable en su congregación");
  assert.doesNotMatch(bueno.mensaje, /recomendamos/);

  // Repetir la tarea no duplica nada.
  const total = creadas.length;
  await eventos.generarAlertasSupervision(new Date("2026-11-19T10:00:00Z"));
  assert.equal(creadas.length, total);
});

test("alertas de supervisión al obrero: tope por congregación, primero los puntos de atención, y se puede desactivar", async () => {
  const favorables = Array.from({ length: 4 }, (_, i) => alerta({ id: `CONGREGACION-3-INCREMENTO-${i}`, tipo: "INCREMENTO", nivel: "INFORMATIVA" }));
  const atencion = alerta({ id: "CONGREGACION-3-DISMINUCION-x" });
  const conTope = crearEmisores({
    responsablesPorCongregacion: { 3: [5] },
    env: { NOTIF_SUPERVISION_MAX_CONGREGACION: "2" },
    alertas: [...favorables, atencion],
  });
  await conTope.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(conTope.creadas.length, 2);
  assert.ok(conTope.creadas.some((c) => c.tipo === "SUPERVISION_CIUDAD_DISMINUCION"), "el punto de atención entra aunque llegue al final");

  const desactivado = crearEmisores({
    responsablesPorCongregacion: { 3: [5] },
    env: { NOTIF_SUPERVISION_RESPONSABLES: "false" },
    alertas: [alerta()],
  });
  await desactivado.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(desactivado.creadas.length, 0);

  // Sin responsables asignados no se crea nada.
  const sinResponsables = crearEmisores({ alertas: [alerta()] });
  await sinResponsables.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(sinResponsables.creadas.length, 0);
});

test("alertas sin comparación: sin obrero solo a administración; secciones sin registros también al obrero", async () => {
  const sinObrero = alerta({
    id: "CONGREGACION-9-SIN_OBRERO",
    tipo: "SIN_OBRERO",
    unidad: { tipo: "CONGREGACION", id: 9, nombre: "Cali" },
    mensaje: "La congregación ciudad Cali no tiene obrero asignado, por lo que nadie puede entregar su informe de Q3 2026.",
  });
  const secciones = alerta({
    id: "CONGREGACION-3-SECCIONES_SIN_REGISTROS",
    tipo: "SECCIONES_SIN_REGISTROS",
    mensaje: "El informe de Q3 2026 de la congregación ciudad Bogotá se cerró sin registros en las secciones: Visitas, Metas. Si no hubo novedades en ellas, no requiere acción.",
  });
  const { eventos, creadas } = crearEmisores({
    administradores: [1],
    responsablesPorCongregacion: { 3: [5] },
    alertas: [sinObrero, secciones],
  });
  await eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));

  const admin = creadas.filter((c) => c.usuarioId === 1);
  assert.deepEqual(admin.map((c) => c.titulo).sort(), [
    "Congregación sin obrero asignado",
    "Informe cerrado con secciones sin registros",
  ]);

  const obrero = creadas.filter((c) => c.usuarioId === 5);
  assert.equal(obrero.length, 1, "una congregación sin obrero no tiene a quién avisar");
  assert.equal(obrero[0].tipo, "SUPERVISION_CIUDAD_SECCIONES_SIN_REGISTROS");
  assert.match(obrero[0].mensaje, /no requiere acción.$/, "no repite la recomendación genérica");
});

test("enlaces de supervisión: abren el detalle de la congregación con su país y no cambian la clave", async () => {
  const colombia = { tipo: "CONGREGACION", id: 3, nombre: "Bogotá", pais_id: 2, pais: "Colombia" };
  const { eventos, creadas } = crearEmisores({
    administradores: [1],
    responsablesPorCongregacion: { 3: [5] },
    alertas: [alerta({ unidad: colombia })],
  });
  await eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));

  const admin = creadas.find((c) => c.usuarioId === 1);
  assert.equal(admin.urlDestino, "/sistema/dashboard-supervision?anio=2026&trimestre=3&pais_id=2&detalle=CONGREGACION%3A3");
  assert.equal(admin.claveEvento, "SUPERVISION:CONGREGACION-3-DISMINUCION-asistenciaGeneral:Q3 2026:Q2 2026");
  const obrero = creadas.find((c) => c.usuarioId === 5);
  assert.equal(obrero.urlDestino, "/sistema/dashboard-informes-obrero?anio=2026&trimestre=3&pais_id=2&detalle=CONGREGACION%3A3");
  assert.equal(obrero.claveEvento, "SUPERVISION_CIUDAD:CONGREGACION-3-DISMINUCION-asistenciaGeneral:2026-T3");

  // La URL pasa el filtro de rutas internas del servicio real.
  const servicio = cargarModulo("src/services/notificaciones/notificacion.service.ts", {
    crypto: require("node:crypto"),
    sequelize: { Op },
    "../../models/notificacion.model": {},
    "../../database/connection": {},
    "../../config/notificaciones.config": configNotificaciones(),
    "../../config/dashboardSupervision.config": configDashboard,
    "../dashboardSupervision/consultas": {},
  });
  assert.equal(servicio.sanitizarUrlDestino(admin.urlDestino), admin.urlDestino);

  // El aviso de excedente (sin congregación concreta) conserva su enlace.
  assert.equal(eventos.conDetalle("/sistema/dashboard-supervision?anio=2026&trimestre=3", { unidad: { tipo: "PAIS", id: 2 } }),
    "/sistema/dashboard-supervision?anio=2026&trimestre=3");
});

const enPais = (id, nombre, paisId, pais) => ({ tipo: "CONGREGACION", id, nombre, pais_id: paisId, pais });

test("resumen al Obrero País: uno por país y periodo, solo con puntos de atención", async () => {
  const bogota = enPais(3, "Bogotá", 2, "Colombia");
  const cali = enPais(4, "Cali", 2, "Colombia");
  const tulua = enPais(5, "Tuluá", 2, "Colombia");
  const rosario = enPais(7, "Rosario", 6, "Argentina");
  const lima = enPais(8, "Lima", 9, "Perú");
  const { eventos, creadas } = crearEmisores({
    // El obrero País 20 es además responsable de Bogotá: recibe el resumen y sus avisos, sin repetir el resumen.
    responsablesPorCongregacion: { 3: [20] },
    obrerosPais: { 2: [20, 20], 6: [21], 9: [22] },
    alertas: [
      alerta({ id: "CONGREGACION-3-INFORME_PENDIENTE", tipo: "INFORME_PENDIENTE", unidad: bogota }),
      alerta({ id: "CONGREGACION-3-DISMINUCION-asistenciaGeneral", unidad: bogota }),
      alerta({ id: "CONGREGACION-3-DISMINUCION-visitasTotales", unidad: bogota }),
      alerta({ id: "CONGREGACION-4-INFORME_PENDIENTE", tipo: "INFORME_PENDIENTE", unidad: cali }),
      // Aspecto favorable: no es un punto de atención.
      alerta({ id: "CONGREGACION-5-INCREMENTO-x", tipo: "INCREMENTO", nivel: "INFORMATIVA", unidad: tulua }),
      // Sin obrero: no cuenta en las estadísticas.
      alerta({ id: "CONGREGACION-7-SIN_OBRERO", tipo: "SIN_OBRERO", unidad: rosario }),
      alerta({ id: "CONGREGACION-7-ASUNTO_RECURRENTE-x", tipo: "ASUNTO_RECURRENTE", unidad: rosario }),
      // Perú solo tiene aspectos favorables.
      alerta({ id: "CONGREGACION-8-INCREMENTO-x", tipo: "INCREMENTO", nivel: "INFORMATIVA", unidad: lima }),
    ],
  });
  await eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));

  const resumenes = creadas.filter((c) => c.tipo === "SUPERVISION_PAIS_RESUMEN");
  assert.equal(resumenes.length, 1, "Argentina (solo sin obrero) y Perú (solo favorables) no generan resumen");
  const [resumen] = resumenes;
  assert.equal(resumen.usuarioId, 20);
  assert.equal(resumen.categoria, "INFORMATIVA");
  assert.equal(resumen.entidadTipo, "PAIS");
  assert.equal(resumen.entidadId, 2);
  assert.equal(resumen.claveEvento, "SUPERVISION_PAIS:2:2026-T3");
  assert.equal(resumen.urlDestino, "/sistema/ver-informes-pais?anio=2026&trimestre=3");
  assert.equal(resumen.mensaje,
    "En el tercer trimestre de 2026 hay 2 congregaciones de Colombia con puntos de atención: 2 con informe pendiente y 1 con variación a la baja.");
  assert.doesNotMatch(resumen.mensaje, /puntaje|ranking|mejor|peor/i);

  // Como responsable de Bogotá recibe además las alertas de su congregación (otros eventos).
  assert.equal(creadas.filter((c) => c.usuarioId === 20 && c.tipo.startsWith("SUPERVISION_CIUDAD_")).length, 3);

  // Repetir la tarea no duplica el resumen.
  const total = creadas.length;
  await eventos.generarAlertasSupervision(new Date("2026-11-19T10:00:00Z"));
  assert.equal(creadas.length, total);
});

test("resumen al Obrero País: una congregación en singular y se puede desactivar", async () => {
  const bogota = enPais(3, "Bogotá", 2, "Colombia");
  const una = crearEmisores({
    obrerosPais: { 2: [20] },
    alertas: [alerta({ id: "CONGREGACION-3-SECCIONES_SIN_REGISTROS", tipo: "SECCIONES_SIN_REGISTROS", unidad: bogota })],
  });
  await una.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(una.creadas.length, 1);
  assert.equal(una.creadas[0].mensaje,
    "En el tercer trimestre de 2026 hay 1 congregación de Colombia con puntos de atención: 1 con secciones sin registros.");

  const desactivado = crearEmisores({
    obrerosPais: { 2: [20] },
    env: { NOTIF_SUPERVISION_PAIS: "false" },
    alertas: [alerta({ unidad: bogota })],
  });
  await desactivado.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(desactivado.creadas.length, 0);

  // Sin Obrero País para ese país no se crea nada.
  const sinObreroPais = crearEmisores({ alertas: [alerta({ unidad: bogota })] });
  await sinObreroPais.eventos.generarAlertasSupervision(new Date("2026-11-18T10:00:00Z"));
  assert.equal(sinObreroPais.creadas.length, 0);
});

test("solicitud aprobada/rechazada: informa a la persona que la hizo", async () => {
  const { eventos, creadas } = crearEmisores();
  const ahora = new Date("2026-11-18T10:05:30Z");
  await eventos.notificarSolicitudResuelta(44, 9, "APROBADA", ahora);
  await eventos.notificarSolicitudResuelta(45, 9, "DENEGADA", ahora);
  assert.deepEqual(
    creadas.map((c) => [c.usuarioId, c.tipo, c.categoria]),
    [
      [9, "SOLICITUD_APROBADA", "SOLICITUD"],
      [9, "SOLICITUD_RECHAZADA", "SOLICITUD"],
    ],
  );
  // La misma resolución en el mismo minuto no se duplica.
  await eventos.notificarSolicitudResuelta(44, 9, "APROBADA", ahora);
  assert.equal(creadas.length, 2);
});

test("un fallo al notificar nunca rompe el flujo que lo origina", async () => {
  const { eventos } = crearEmisores();
  const explota = eventos.seguro("prueba", async () => {
    throw new Error("BD caída");
  });
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await explota(), null);
  } finally {
    console.error = original;
  }
});

test("claveSemana agrupa por semana ISO", () => {
  const { eventos } = crearEmisores();
  assert.equal(eventos.claveSemana(new Date("2026-11-16T10:00:00Z")), eventos.claveSemana(new Date("2026-11-22T23:00:00Z")));
  assert.notEqual(eventos.claveSemana(new Date("2026-11-22T23:00:00Z")), eventos.claveSemana(new Date("2026-11-23T01:00:00Z")));
});
