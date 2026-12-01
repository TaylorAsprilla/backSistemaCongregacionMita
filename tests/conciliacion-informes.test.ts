import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  FilaInformeConciliacion,
  RepositorioConciliacion,
  UnidadCatalogo,
  calcularSugerencias,
  estaPendiente,
  indexarUnidades,
  normalizarNombre,
  setRepositorioConciliacion,
} from "../src/services/conciliacionInformes";
import {
  asignarConciliacion,
  listarConciliacion,
  marcarNoAtribuible,
  revertirConciliacion,
} from "../src/controllers/conciliacionInformes.controller";
import conciliacionRoutes from "../src/routes/conciliacionInformes.routes";

// ------------------------------------------------------------------ Dobles

const unidad = (
  tipo: UnidadCatalogo["tipo"],
  id: number,
  nombre: string,
  extra: Partial<UnidadCatalogo> = {},
): UnidadCatalogo => ({
  tipo,
  id,
  nombre,
  nombre_pais: tipo === "PAIS" ? nombre : null,
  nombre_congregacion: tipo === "CONGREGACION" ? nombre : null,
  nombre_campo: tipo === "CAMPO" ? nombre : null,
  obreroPrincipal: null,
  obreroAuxiliar: null,
  ...extra,
});

const CATALOGO: UnidadCatalogo[] = [
  unidad("PAIS", 1, "Colombia", { obreroPrincipal: 500 }),
  unidad("PAIS", 2, "Puerto Rico"),
  unidad("CONGREGACION", 43, "Bogotá", { nombre_pais: "Colombia", obreroPrincipal: 100, obreroAuxiliar: 101 }),
  unidad("CONGREGACION", 44, "Medellín", { nombre_pais: "Colombia", obreroPrincipal: 2182 }),
  unidad("CONGREGACION", 45, "Bogota", { nombre_pais: "Puerto Rico" }),
  unidad("CAMPO", 70, "Soacha", {
    nombre_pais: "Colombia",
    nombre_congregacion: "Bogotá",
    obreroPrincipal: 2182,
    obreroAuxiliar: 100,
  }),
];

const informe = (extra: Partial<FilaInformeConciliacion> = {}): FilaInformeConciliacion => ({
  id: 12,
  usuario_id: 2182,
  periodo: "2026-04-01",
  periodo_registrado: "2026-04-01",
  estado: "Cerrado",
  fecha_cierre: "2026-07-08T05:05:00.000Z",
  tipo_congregacion: null,
  congregacion_id: null,
  nombre_unidad: null,
  nombre_pais: null,
  nombre_congregacion: null,
  nombre_campo: null,
  autor_nombre: "Nombre Apellido",
  ...extra,
});

type Llamada = { metodo: string; args: unknown[] };

/** Repositorio en memoria. Registra cada llamada; nada toca la base de datos. */
const crearRepositorio = (datos: {
  informes?: FilaInformeConciliacion[];
  responsables?: { informe_id: number; usuario_id: number | null; tipo_responsabilidad: string }[];
  unidades?: UnidadCatalogo[];
  informesDeUnidades?: { id: number; periodo: string; tipo_congregacion: string; congregacion_id: number }[];
  auditoria?: { accion: string; cambios: unknown } | null;
  errorAlActualizar?: unknown;
}) => {
  const llamadas: Llamada[] = [];
  const registrar = (metodo: string, ...args: unknown[]) => llamadas.push({ metodo, args });
  const informes = datos.informes ?? [];
  const ocupados = datos.informesDeUnidades ?? [];
  const unidades = datos.unidades ?? CATALOGO;
  const repo: RepositorioConciliacion = {
    async contarPorEstado() {
      registrar("contarPorEstado");
      return {
        pendientes: informes.filter(estaPendiente).length,
        noAtribuibles: informes.filter((i) => i.tipo_congregacion === "NO_ATRIBUIBLE").length,
      };
    },
    async listarInformes(estado, limite, desplazamiento) {
      registrar("listarInformes", estado, limite, desplazamiento);
      return informes
        .filter((i) => (estado === "PENDIENTE" ? estaPendiente(i) : i.tipo_congregacion === "NO_ATRIBUIBLE"))
        .slice(desplazamiento, desplazamiento + limite);
    },
    async listarResponsablesAlCierre(ids) {
      registrar("listarResponsablesAlCierre", ids);
      return (datos.responsables ?? []).filter((r) => ids.includes(r.informe_id));
    },
    async listarUnidadesActivas() {
      registrar("listarUnidadesActivas");
      return unidades;
    },
    async listarInformesDeUnidades(periodos, lista) {
      registrar("listarInformesDeUnidades", periodos, lista);
      return ocupados.filter((o) => periodos.includes(o.periodo));
    },
    async enTransaccion(trabajo) {
      registrar("enTransaccion");
      return trabajo(undefined);
    },
    async obtenerInformeBloqueado(id) {
      registrar("obtenerInformeBloqueado", id);
      return informes.find((i) => i.id === id) ?? null;
    },
    async obtenerUnidad(tipo, id) {
      registrar("obtenerUnidad", tipo, id);
      const u = unidades.find((x) => x.tipo === tipo && x.id === id);
      return u
        ? {
            nombre_unidad: u.nombre,
            nombre_pais: u.nombre_pais,
            nombre_congregacion: u.nombre_congregacion,
            nombre_campo: u.nombre_campo,
          }
        : null;
    },
    async buscarInformeEnUnidad(periodo, tipo, unidadId, excluir) {
      registrar("buscarInformeEnUnidad", periodo, tipo, unidadId, excluir);
      return (
        ocupados.find(
          (o) => o.periodo === periodo && o.tipo_congregacion === tipo && o.congregacion_id === unidadId && o.id !== excluir,
        )?.id ?? null
      );
    },
    async actualizarAmbito(id, campos) {
      registrar("actualizarAmbito", id, campos);
      if (datos.errorAlActualizar) throw datos.errorAlActualizar;
    },
    async registrarAuditoria(registro) {
      registrar("registrarAuditoria", registro);
    },
    async ultimaAccionDeConciliacion(id) {
      registrar("ultimaAccionDeConciliacion", id);
      return datos.auditoria ?? null;
    },
  };
  setRepositorioConciliacion(repo);
  return llamadas;
};

afterEach(() => setRepositorioConciliacion());

const ADMIN = { usuarioId: 9, esUsuario: true, permisos: [{ id: 1, nombre: "ADMINISTRADOR" }] };

const peticion = (extra: Record<string, unknown> = {}) =>
  ({ id: 9, sessionId: "s", params: {}, query: {}, body: {}, contextoAutorizacion: Promise.resolve(ADMIN), ...extra }) as any;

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

const de = (llamadas: Llamada[], metodo: string) => llamadas.filter((l) => l.metodo === metodo);

// ------------------------------------------------------------------ Sugerencias

test("normalizarNombre ignora tildes, mayúsculas y espacios", () => {
  assert.equal(normalizarNombre("  BOGOTÁ  D.C. "), "bogota d.c.");
  assert.equal(normalizarNombre("Medellín"), normalizarNombre("medellin"));
  assert.equal(normalizarNombre(""), null);
  assert.equal(normalizarNombre(null), null);
});

test("las sugerencias siguen el orden al cierre → nombre guardado → responsable actual, sin duplicados", () => {
  const sugerencias = calcularSugerencias(
    informe({ nombre_congregacion: "bogota", nombre_pais: "COLOMBIA", nombre_unidad: "Bogotá" }),
    [
      { informe_id: 12, usuario_id: 100, tipo_responsabilidad: "PRINCIPAL" },
      { informe_id: 12, usuario_id: 101, tipo_responsabilidad: "AUXILIAR" },
      { informe_id: 99, usuario_id: 2182, tipo_responsabilidad: "PRINCIPAL" },
    ],
    indexarUnidades(CATALOGO),
  );
  assert.deepEqual(
    sugerencias.map((s) => `${s.motivo}:${s.tipo}:${s.id}`),
    [
      // Bogotá reúne a los dos responsables del cierre; Soacha solo tiene a 100 como auxiliar
      // (en el cierre era PRINCIPAL), así que no encaja por rol.
      "RESPONSABLE_AL_CIERRE:CONGREGACION:43",
      // Bogotá (43) ya está; "Bogota" de Puerto Rico (45) coincide por nombre pero no por país.
      "NOMBRE_GUARDADO:CONGREGACION:45",
      "NOMBRE_GUARDADO:PAIS:1",
      // Autor 2182: Medellín (principal) y Soacha (principal); se ordena CONGREGACION antes que CAMPO.
      "RESPONSABLE_ACTUAL:CONGREGACION:44",
      "RESPONSABLE_ACTUAL:CAMPO:70",
    ],
  );
  assert.deepEqual(sugerencias[0], {
    tipo: "CONGREGACION",
    id: 43,
    nombre: "Bogotá",
    pais: "Colombia",
    motivo: "RESPONSABLE_AL_CIERRE",
  });
});

test("con nombres homónimos se prefiere la unidad del país guardado", () => {
  const sugerencias = calcularSugerencias(
    informe({ usuario_id: null, nombre_congregacion: "Bogota", nombre_pais: "Puerto Rico" }),
    [],
    indexarUnidades(CATALOGO),
  );
  assert.deepEqual(
    sugerencias.map((s) => `${s.tipo}:${s.id}`),
    ["CONGREGACION:45", "CONGREGACION:43", "PAIS:2"],
  );
});

test("nombre_campo sugiere CAMPO y el obrero país solo encaja con PAIS", () => {
  const sugerencias = calcularSugerencias(
    informe({ usuario_id: 500, nombre_campo: "soacha" }),
    [{ informe_id: 12, usuario_id: 500, tipo_responsabilidad: "OBRERO_PAIS" }],
    indexarUnidades(CATALOGO),
  );
  assert.deepEqual(
    sugerencias.map((s) => `${s.motivo}:${s.tipo}:${s.id}`),
    ["RESPONSABLE_AL_CIERRE:PAIS:1", "NOMBRE_GUARDADO:CAMPO:70"],
  );
});

test("sin datos útiles no hay sugerencias", () => {
  assert.deepEqual(calcularSugerencias(informe({ usuario_id: 1 }), [], indexarUnidades(CATALOGO)), []);
});

// ------------------------------------------------------------------ Listado

test("el listado resuelve la página por lotes y marca las sugerencias ocupadas", async () => {
  const llamadas = crearRepositorio({
    informes: [
      informe({ nombre_congregacion: "Bogotá", nombre_pais: "Colombia" }),
      informe({ id: 13, usuario_id: 1, periodo: "2026-01-01", periodo_registrado: null, nombre_congregacion: "Bogotá", nombre_pais: "Colombia" }),
      informe({ id: 14, tipo_congregacion: "NO_ATRIBUIBLE" }),
      informe({ id: 15, tipo_congregacion: "CONGREGACION", congregacion_id: 43 }),
    ],
    informesDeUnidades: [{ id: 30, periodo: "2026-04-01", tipo_congregacion: "CONGREGACION", congregacion_id: 43 }],
  });
  const res = respuesta();
  await listarConciliacion(peticion({ query: {} }), res);

  assert.equal(res.estado, 200);
  assert.equal(res.cuerpo.ok, true);
  assert.equal(res.cuerpo.estado, "PENDIENTE");
  assert.equal(res.cuerpo.total, 2);
  assert.deepEqual(res.cuerpo.resumen, { pendientes: 2, noAtribuibles: 1 });
  assert.equal(res.cuerpo.pagina, 1);
  assert.equal(res.cuerpo.porPagina, 20);
  assert.deepEqual(
    res.cuerpo.informes.map((i: any) => i.id),
    [12, 13],
  );

  const [primero, segundo] = res.cuerpo.informes;
  assert.deepEqual(primero.autor, { id: 2182, nombre: "Nombre Apellido" });
  assert.deepEqual(primero.nombresGuardados, { unidad: null, pais: "Colombia", congregacion: "Bogotá", campo: null });
  assert.equal(primero.periodoInferido, false);
  assert.deepEqual(primero.sugerencias[0], {
    tipo: "CONGREGACION",
    id: 43,
    nombre: "Bogotá",
    pais: "Colombia",
    motivo: "NOMBRE_GUARDADO",
    ocupada: true,
    informeExistenteId: 30,
  });
  // Otro periodo: la misma unidad está libre.
  assert.equal(segundo.periodoInferido, true);
  assert.equal(segundo.sugerencias[0].ocupada, false);
  assert.equal(segundo.sugerencias[0].informeExistenteId, null);

  // Una consulta por tipo de dato, no una por informe.
  for (const metodo of [
    "contarPorEstado",
    "listarInformes",
    "listarResponsablesAlCierre",
    "listarUnidadesActivas",
    "listarInformesDeUnidades",
  ]) {
    assert.equal(de(llamadas, metodo).length, 1, metodo);
  }
  assert.deepEqual(de(llamadas, "listarResponsablesAlCierre")[0].args[0], [12, 13]);
  assert.deepEqual(de(llamadas, "listarInformesDeUnidades")[0].args[0], ["2026-04-01", "2026-01-01"]);
});

test("el listado NO_ATRIBUIBLE y la paginación (porPagina máximo 100)", async () => {
  const llamadas = crearRepositorio({ informes: [informe({ id: 14, tipo_congregacion: "NO_ATRIBUIBLE" })] });
  const res = respuesta();
  await listarConciliacion(peticion({ query: { estado: "no_atribuible", pagina: "3", porPagina: "500" } }), res);
  assert.equal(res.estado, 200);
  assert.equal(res.cuerpo.estado, "NO_ATRIBUIBLE");
  assert.equal(res.cuerpo.total, 1);
  assert.equal(res.cuerpo.porPagina, 100);
  assert.deepEqual(de(llamadas, "listarInformes")[0].args, ["NO_ATRIBUIBLE", 100, 200]);
  assert.deepEqual(res.cuerpo.informes, []);
  // Página vacía: no consulta sugerencias.
  assert.equal(de(llamadas, "listarUnidadesActivas").length, 0);
});

test("el listado valida estado y paginación", async () => {
  crearRepositorio({});
  for (const [query, code] of [
    [{ estado: "TODOS" }, "ESTADO_INVALIDO"],
    [{ pagina: "0" }, "PAGINACION_INVALIDA"],
    [{ pagina: "1.5" }, "PAGINACION_INVALIDA"],
    [{ porPagina: "-3" }, "PAGINACION_INVALIDA"],
    [{ porPagina: "abc" }, "PAGINACION_INVALIDA"],
  ] as const) {
    const res = respuesta();
    await listarConciliacion(peticion({ query }), res);
    assert.equal(res.estado, 400, JSON.stringify(query));
    assert.equal(res.cuerpo.code, code);
  }
});

// ------------------------------------------------------------------ Asignación

test("asigna la unidad con sus nombres y deja auditoría con antes y después", async () => {
  const llamadas = crearRepositorio({ informes: [informe({ nombre_unidad: "Bogota viejo" })] });
  const res = respuesta();
  await asignarConciliacion(
    peticion({ params: { id: "12" }, body: { tipo: "CONGREGACION", congregacion_id: 43, usuario_id: 1 } }),
    res,
  );

  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo, {
    ok: true,
    informe: { id: 12, tipo_congregacion: "CONGREGACION", congregacion_id: 43, nombre_unidad: "Bogotá" },
  });
  const despues = {
    tipo_congregacion: "CONGREGACION",
    congregacion_id: 43,
    nombre_unidad: "Bogotá",
    nombre_pais: "Colombia",
    nombre_congregacion: "Bogotá",
    nombre_campo: null,
  };
  assert.deepEqual(de(llamadas, "actualizarAmbito")[0].args, [12, despues]);
  assert.deepEqual(de(llamadas, "registrarAuditoria")[0].args[0], {
    informe_id: 12,
    accion: "CONCILIACION",
    // Sale de la sesión, nunca del cuerpo.
    usuario_id: 9,
    cambios: {
      antes: {
        tipo_congregacion: null,
        congregacion_id: null,
        nombre_unidad: "Bogota viejo",
        nombre_pais: null,
        nombre_congregacion: null,
        nombre_campo: null,
      },
      despues,
    },
  });
  // Todo dentro de una transacción.
  assert.equal(llamadas[0].metodo, "enTransaccion");
});

test("se puede asignar un informe marcado NO_ATRIBUIBLE, también si está cerrado", async () => {
  crearRepositorio({ informes: [informe({ tipo_congregacion: "NO_ATRIBUIBLE", estado: "Cerrado" })] });
  const res = respuesta();
  await asignarConciliacion(peticion({ params: { id: "12" }, body: { tipo: "CAMPO", congregacion_id: "70" } }), res);
  assert.equal(res.estado, 200);
  assert.equal(res.cuerpo.informe.tipo_congregacion, "CAMPO");
});

test("409 INFORME_DUPLICADO si la unidad ya tiene informe en el periodo", async () => {
  const llamadas = crearRepositorio({
    informes: [informe()],
    informesDeUnidades: [{ id: 30, periodo: "2026-04-01", tipo_congregacion: "CONGREGACION", congregacion_id: 43 }],
  });
  const res = respuesta();
  await asignarConciliacion(peticion({ params: { id: "12" }, body: { tipo: "CONGREGACION", congregacion_id: 43 } }), res);
  assert.equal(res.estado, 409);
  assert.equal(res.cuerpo.ok, false);
  assert.equal(res.cuerpo.code, "INFORME_DUPLICADO");
  assert.equal(res.cuerpo.informeExistenteId, 30);
  assert.equal(typeof res.cuerpo.msg, "string");
  assert.equal(de(llamadas, "actualizarAmbito").length, 0);
  assert.equal(de(llamadas, "registrarAuditoria").length, 0);
});

test("409 INFORME_DUPLICADO también ante la violación de la restricción única (carrera)", async () => {
  crearRepositorio({
    informes: [informe()],
    errorAlActualizar: Object.assign(new Error("Duplicate entry"), {
      name: "SequelizeUniqueConstraintError",
      original: { code: "ER_DUP_ENTRY", sqlMessage: "secreto interno" },
    }),
  });
  const res = respuesta();
  await asignarConciliacion(peticion({ params: { id: "12" }, body: { tipo: "CONGREGACION", congregacion_id: 43 } }), res);
  assert.equal(res.estado, 409);
  assert.equal(res.cuerpo.code, "INFORME_DUPLICADO");
  assert.equal(res.cuerpo.informeExistenteId, null);
  assert.doesNotMatch(JSON.stringify(res.cuerpo), /secreto|Duplicate/);
});

test("no asigna informes con congregación, eliminados, inexistentes ni unidades inexistentes", async () => {
  crearRepositorio({
    informes: [
      informe({ id: 1, tipo_congregacion: "CONGREGACION", congregacion_id: 44 }),
      informe({ id: 2, estado: "Eliminado" }),
      informe({ id: 3 }),
    ],
  });
  const casos: [string, Record<string, unknown>, number, string][] = [
    ["1", { tipo: "CONGREGACION", congregacion_id: 43 }, 409, "INFORME_CON_CONGREGACION"],
    ["2", { tipo: "CONGREGACION", congregacion_id: 43 }, 409, "INFORME_ELIMINADO"],
    ["404", { tipo: "CONGREGACION", congregacion_id: 43 }, 404, "INFORME_NO_ENCONTRADO"],
    ["3", { tipo: "CONGREGACION", congregacion_id: 999 }, 404, "UNIDAD_NO_ENCONTRADA"],
  ];
  for (const [id, body, estado, code] of casos) {
    const res = respuesta();
    await asignarConciliacion(peticion({ params: { id }, body }), res);
    assert.equal(res.estado, estado, `${id} ${code}`);
    assert.equal(res.cuerpo.code, code);
  }
});

test("valida :id y el cuerpo antes de tocar datos", async () => {
  const llamadas = crearRepositorio({ informes: [informe()] });
  const casos: [unknown, Record<string, unknown>, string][] = [
    ["abc", { tipo: "CONGREGACION", congregacion_id: 43 }, "ID_INVALIDO"],
    ["0", { tipo: "CONGREGACION", congregacion_id: 43 }, "ID_INVALIDO"],
    ["-1", { tipo: "CONGREGACION", congregacion_id: 43 }, "ID_INVALIDO"],
    ["12", { tipo: "NO_ATRIBUIBLE", congregacion_id: 43 }, "TIPO_INVALIDO"],
    ["12", { tipo: "congregacion", congregacion_id: 43 }, "TIPO_INVALIDO"],
    ["12", { congregacion_id: 43 }, "TIPO_INVALIDO"],
    ["12", { tipo: "PAIS", congregacion_id: 0 }, "CONGREGACION_INVALIDA"],
    ["12", { tipo: "PAIS", congregacion_id: 1.5 }, "CONGREGACION_INVALIDA"],
    ["12", { tipo: "PAIS", congregacion_id: "1e3" }, "CONGREGACION_INVALIDA"],
    ["12", { tipo: "PAIS" }, "CONGREGACION_INVALIDA"],
  ];
  for (const [id, body, code] of casos) {
    const res = respuesta();
    await asignarConciliacion(peticion({ params: { id }, body }), res);
    assert.equal(res.estado, 400, `${id} ${JSON.stringify(body)}`);
    assert.equal(res.cuerpo.code, code);
  }
  for (const manejador of [marcarNoAtribuible, revertirConciliacion]) {
    const res = respuesta();
    await manejador(peticion({ params: { id: "x" } }), res);
    assert.equal(res.estado, 400);
    assert.equal(res.cuerpo.code, "ID_INVALIDO");
  }
  assert.equal(llamadas.length, 0);
});

test("un error inesperado responde 500 sin exponer el error interno", async () => {
  crearRepositorio({ informes: [informe()], errorAlActualizar: new Error("ECONNRESET host interno") });
  const original = console.error;
  console.error = () => undefined;
  try {
    const res = respuesta();
    await asignarConciliacion(peticion({ params: { id: "12" }, body: { tipo: "PAIS", congregacion_id: 1 } }), res);
    assert.equal(res.estado, 500);
    assert.equal(res.cuerpo.code, "ERROR_INTERNO");
    assert.doesNotMatch(JSON.stringify(res.cuerpo), /ECONNRESET/);
  } finally {
    console.error = original;
  }
});

// ------------------------------------------------------------------ No atribuible

test("marca un informe pendiente como NO_ATRIBUIBLE con auditoría", async () => {
  const llamadas = crearRepositorio({ informes: [informe({ tipo_congregacion: "CONGREGACION", congregacion_id: null })] });
  const res = respuesta();
  await marcarNoAtribuible(peticion({ params: { id: "12" } }), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo.informe, {
    id: 12,
    tipo_congregacion: "NO_ATRIBUIBLE",
    congregacion_id: null,
    nombre_unidad: null,
  });
  assert.deepEqual(de(llamadas, "actualizarAmbito")[0].args, [
    12,
    { tipo_congregacion: "NO_ATRIBUIBLE", congregacion_id: null },
  ]);
  assert.deepEqual(de(llamadas, "registrarAuditoria")[0].args[0], {
    informe_id: 12,
    accion: "NO_ATRIBUIBLE",
    usuario_id: 9,
    cambios: {
      antes: { tipo_congregacion: "CONGREGACION", congregacion_id: null },
      despues: { tipo_congregacion: "NO_ATRIBUIBLE", congregacion_id: null },
    },
  });
});

test("no marca NO_ATRIBUIBLE un informe con congregación ni uno ya marcado", async () => {
  crearRepositorio({
    informes: [
      informe({ id: 1, tipo_congregacion: "CONGREGACION", congregacion_id: 43 }),
      informe({ id: 2, tipo_congregacion: "NO_ATRIBUIBLE" }),
    ],
  });
  for (const [id, code] of [
    ["1", "INFORME_CON_CONGREGACION"],
    ["2", "INFORME_YA_NO_ATRIBUIBLE"],
  ]) {
    const res = respuesta();
    await marcarNoAtribuible(peticion({ params: { id } }), res);
    assert.equal(res.estado, 409);
    assert.equal(res.cuerpo.code, code);
  }
});

// ------------------------------------------------------------------ Revertir

test("revierte un NO_ATRIBUIBLE a pendiente conservando los nombres guardados", async () => {
  const llamadas = crearRepositorio({
    informes: [informe({ tipo_congregacion: "NO_ATRIBUIBLE", nombre_unidad: "Bogotá" })],
  });
  const res = respuesta();
  await revertirConciliacion(peticion({ params: { id: "12" } }), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(res.cuerpo.informe, { id: 12, tipo_congregacion: null, congregacion_id: null, nombre_unidad: "Bogotá" });
  assert.deepEqual(de(llamadas, "actualizarAmbito")[0].args, [12, { tipo_congregacion: null, congregacion_id: null }]);
  assert.equal((de(llamadas, "registrarAuditoria")[0].args[0] as any).accion, "CONCILIACION_REVERTIDA");
});

test("revierte una asignación hecha por conciliación", async () => {
  const llamadas = crearRepositorio({
    informes: [informe({ tipo_congregacion: "CONGREGACION", congregacion_id: 43 })],
    auditoria: {
      accion: "CONCILIACION",
      cambios: JSON.stringify({ antes: {}, despues: { tipo_congregacion: "CONGREGACION", congregacion_id: 43 } }),
    },
  });
  const res = respuesta();
  await revertirConciliacion(peticion({ params: { id: "12" } }), res);
  assert.equal(res.estado, 200);
  assert.deepEqual(de(llamadas, "registrarAuditoria")[0].args[0], {
    informe_id: 12,
    accion: "CONCILIACION_REVERTIDA",
    usuario_id: 9,
    cambios: {
      antes: { tipo_congregacion: "CONGREGACION", congregacion_id: 43 },
      despues: { tipo_congregacion: null, congregacion_id: null },
    },
  });
});

test("no revierte informes normales, ya revertidos, pendientes ni con auditoría que no coincide", async () => {
  const casos: { auditoria: { accion: string; cambios: unknown } | null; fila: Partial<FilaInformeConciliacion> }[] = [
    // Informe normal: nunca pasó por conciliación.
    { auditoria: null, fila: { tipo_congregacion: "CONGREGACION", congregacion_id: 43 } },
    // Ya revertido y vuelto a asignar por otra vía.
    {
      auditoria: { accion: "CONCILIACION_REVERTIDA", cambios: { despues: { tipo_congregacion: null } } },
      fila: { tipo_congregacion: "CONGREGACION", congregacion_id: 43 },
    },
    // La conciliación asignó otra unidad distinta a la actual.
    {
      auditoria: { accion: "CONCILIACION", cambios: { despues: { tipo_congregacion: "CONGREGACION", congregacion_id: 44 } } },
      fila: { tipo_congregacion: "CONGREGACION", congregacion_id: 43 },
    },
    // Pendiente: no hay nada que revertir.
    { auditoria: { accion: "CONCILIACION", cambios: {} }, fila: {} },
  ];
  for (const caso of casos) {
    const llamadas = crearRepositorio({ informes: [informe(caso.fila)], auditoria: caso.auditoria });
    const res = respuesta();
    await revertirConciliacion(peticion({ params: { id: "12" } }), res);
    assert.equal(res.estado, 409, JSON.stringify(caso));
    assert.equal(res.cuerpo.code, "REVERSION_NO_PERMITIDA");
    assert.equal(de(llamadas, "actualizarAmbito").length, 0);
  }
});

// ------------------------------------------------------------------ Router

test("el router exige JWT y el permiso ADMINISTRADOR antes de cualquier ruta", () => {
  const capas = (conciliacionRoutes as any).stack as any[];
  assert.equal(capas[0].route, undefined);
  assert.equal(capas[1].route, undefined);
  assert.equal(capas[0].handle.name, "validarJWT");
  const rutas = capas
    .filter((c) => c.route)
    .map((c) => `${Object.keys(c.route.methods)[0].toUpperCase()} ${c.route.path}`);
  assert.deepEqual(rutas, ["GET /", "PUT /:id/no-atribuible", "PUT /:id/pendiente", "PUT /:id"]);
});

test("el middleware de permisos rechaza a quien no es ADMINISTRADOR", async () => {
  const capas = (conciliacionRoutes as any).stack as any[];
  const exigir = capas[1].handle;
  const res = respuesta();
  let siguio = false;
  await exigir(
    peticion({ contextoAutorizacion: Promise.resolve({ usuarioId: 9, esUsuario: true, permisos: [{ id: 3, nombre: "SUPERVISOR" }] }) }),
    res,
    () => (siguio = true),
  );
  assert.equal(siguio, false);
  assert.equal(res.estado, 403);
  assert.equal(res.cuerpo.code, "SIN_PERMISO");
});
