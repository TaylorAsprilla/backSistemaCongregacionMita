import assert from "node:assert/strict";
import { test } from "node:test";
import AuditoriaUsuario from "../src/models/auditoriaUsuario.model";
import Usuario from "../src/models/usuario.model";
import {
  agregarFechaTranscendio,
  armarResumenCenso,
  contarCensoPorEstado,
  leerEstadoCenso,
  leerEstadoCensoDeObrero,
  pideCensoDeEliminados,
  prepararListaCenso,
  prepararListaCensoDeObrero,
  seIndicoEstadoCenso,
} from "../src/services/censoEstado";

const fila = (datos: Record<string, unknown>) => ({ toJSON: () => ({ ...datos }) });

test("solo TRANSCENDIO abre la sección de transcendidos; el resto es el censo de activos", () => {
  assert.equal(leerEstadoCenso("TRANSCENDIO"), "TRANSCENDIO");
  assert.equal(leerEstadoCenso(" transcendio "), "TRANSCENDIO");
  assert.equal(leerEstadoCenso(undefined), "ACTIVO");
  assert.equal(leerEstadoCenso("ELIMINADO"), "ACTIVO", "no se pueden listar otros estados");
  assert.equal(leerEstadoCenso("ACTIVO"), "ACTIVO");
  assert.equal(seIndicoEstadoCenso(undefined), false);
  assert.equal(seIndicoEstadoCenso("ACTIVO"), true);
});

test("el resumen separa activos y transcendidos, y vale cero cuando no hay", () => {
  assert.deepEqual(
    armarResumenCenso([
      { estado: "ACTIVO", total: "120" },
      { estado: "TRANSCENDIO", total: 7 },
    ]),
    { activos: 120, transcendieron: 7 },
  );
  assert.deepEqual(armarResumenCenso([]), { activos: 0, transcendieron: 0 });
});

test("el conteo respeta el ámbito y solo considera activos y transcendidos", async (t) => {
  let consulta: any;
  t.mock.method(Usuario, "findAll", async (opciones: any) => {
    consulta = opciones;
    return [{ estado: "ACTIVO", total: 3 }];
  });
  const resumen = await contarCensoPorEstado({ idUsuarioQueRegistra: 9 });

  assert.deepEqual(resumen, { activos: 3, transcendieron: 0 });
  assert.equal(consulta.where.idUsuarioQueRegistra, 9);
  const [operador] = Object.getOwnPropertySymbols(consulta.where.estado);
  assert.deepEqual(consulta.where.estado[operador], ["ACTIVO", "TRANSCENDIO"]);
  assert.deepEqual(consulta.group, ["estado"]);
});

test("la sección de transcendidos trae la fecha y quién lo registró; null si no hay auditoría", async (t) => {
  t.mock.method(AuditoriaUsuario, "findAll", async () => [
    { usuario_id: 5, usuarioQueRegistra_id: 9, createdAt: "2026-03-10T12:00:00.000Z" },
  ]);
  t.mock.method(Usuario, "findAll", async () => [
    { id: 9, primerNombre: "Luis", segundoNombre: "", primerApellido: "Gómez", segundoApellido: null, numeroCelular: "+573001112233" },
  ]);
  const lista = await agregarFechaTranscendio([fila({ id: 5, primerNombre: "Ana" }), fila({ id: 6 })]);

  assert.equal(lista[0].fechaTranscendio, "2026-03-10T12:00:00.000Z");
  assert.equal(lista[0].primerNombre, "Ana");
  assert.deepEqual(lista[0].transcendidoPor, { id: 9, nombre: "Luis Gómez", numeroCelular: "+573001112233" });
  assert.equal(lista[1].fechaTranscendio, null);
  assert.equal(lista[1].transcendidoPor, null);
});

test("el censo de activos no consulta la auditoría", async (t) => {
  const auditoria = t.mock.method(AuditoriaUsuario, "findAll", async () => []);
  const activos = [fila({ id: 1 })];
  assert.equal(await prepararListaCenso(activos, "ACTIVO" as any), activos);
  assert.equal(auditoria.mock.callCount(), 0);

  await prepararListaCenso(activos, "TRANSCENDIO" as any);
  assert.equal(auditoria.mock.callCount(), 1);
  assert.deepEqual(await agregarFechaTranscendio([]), []);
});

test("ELIMINADO solo se pide de forma expresa y leerEstadoCenso nunca lo devuelve", () => {
  assert.equal(pideCensoDeEliminados(" eliminado "), true);
  assert.equal(pideCensoDeEliminados("TRANSCENDIO"), false);
  assert.equal(pideCensoDeEliminados(undefined), false);
  assert.equal(leerEstadoCenso("ELIMINADO"), "ACTIVO", "los demás censos no listan eliminados");
});

test("el conteo de eliminados solo se informa al pedirlo (ADMINISTRADOR)", async (t) => {
  let consulta: any;
  t.mock.method(Usuario, "findAll", async (opciones: any) => {
    consulta = opciones;
    return [
      { estado: "ACTIVO", total: 3 },
      { estado: "ELIMINADO", total: 2 },
    ];
  });

  const conEliminados = await contarCensoPorEstado({}, true);
  assert.deepEqual(conEliminados, { activos: 3, transcendieron: 0, eliminados: 2 });
  const [operador] = Object.getOwnPropertySymbols(consulta.where.estado);
  assert.deepEqual(consulta.where.estado[operador], ["ACTIVO", "TRANSCENDIO", "ELIMINADO"]);

  const sinEliminados = await contarCensoPorEstado();
  assert.equal("eliminados" in sinEliminados, false, "el resto de roles no recibe la clave");
  assert.deepEqual(consulta.where.estado[operador], ["ACTIVO", "TRANSCENDIO"]);
});

test("la sección de eliminados trae fecha y quién eliminó (el último registro); null si no hay auditoría", async (t) => {
  let consulta: any;
  t.mock.method(AuditoriaUsuario, "findAll", async (opciones: any) => {
    consulta = opciones;
    // Más reciente primero: el feligrés 5 se eliminó dos veces, vale la última (actor 9).
    return [
      { usuario_id: 5, usuarioQueRegistra_id: 9, createdAt: "2026-05-01T10:00:00.000Z" },
      { usuario_id: 5, usuarioQueRegistra_id: 8, createdAt: "2026-01-01T10:00:00.000Z" },
    ];
  });
  t.mock.method(Usuario, "findAll", async () => [
    { id: 9, primerNombre: "Luis", segundoNombre: "", primerApellido: "Gómez", segundoApellido: null, numeroCelular: "+573001112233" },
  ]);
  const lista: any[] = await prepararListaCenso([fila({ id: 5 }), fila({ id: 6 })], "ELIMINADO" as any);

  assert.equal(consulta.where.accion, "ELIMINACION");
  assert.equal(lista[0].fechaEliminacion, "2026-05-01T10:00:00.000Z");
  assert.deepEqual(lista[0].eliminadoPor, { id: 9, nombre: "Luis Gómez", numeroCelular: "+573001112233" });
  assert.equal(lista[1].fechaEliminacion, null);
  assert.equal(lista[1].eliminadoPor, null);
  assert.equal("fechaTranscendio" in lista[0], false);
});

test("el censo de un obrero admite ELIMINADO y TRANSCENDIO; cualquier otro valor son los activos", () => {
  assert.equal(leerEstadoCensoDeObrero("ELIMINADO"), "ELIMINADO");
  assert.equal(leerEstadoCensoDeObrero(" eliminado "), "ELIMINADO");
  assert.equal(leerEstadoCensoDeObrero("TRANSCENDIO"), "TRANSCENDIO");
  assert.equal(leerEstadoCensoDeObrero(undefined), "ACTIVO");
  assert.equal(leerEstadoCensoDeObrero("OTRO"), "ACTIVO");
});

test("la lista de eliminados de un obrero trae la fecha pero nunca quién eliminó", async (t) => {
  t.mock.method(AuditoriaUsuario, "findAll", async () => [
    { usuario_id: 5, usuarioQueRegistra_id: 9, createdAt: "2026-05-01T10:00:00.000Z" },
  ]);
  t.mock.method(Usuario, "findAll", async () => [
    { id: 9, primerNombre: "Luis", segundoNombre: "", primerApellido: "Gómez", segundoApellido: null, numeroCelular: "+573001112233" },
  ]);
  const lista: any[] = await prepararListaCensoDeObrero([fila({ id: 5 })], "ELIMINADO" as any);

  assert.equal(lista[0].fechaEliminacion, "2026-05-01T10:00:00.000Z");
  assert.equal("eliminadoPor" in lista[0], false, "el actor de la eliminación es solo del ADMINISTRADOR");
});

test("la lista de transcendidos de un obrero conserva quién lo registró", async (t) => {
  t.mock.method(AuditoriaUsuario, "findAll", async () => [
    { usuario_id: 5, usuarioQueRegistra_id: 9, createdAt: "2026-05-01T10:00:00.000Z" },
  ]);
  t.mock.method(Usuario, "findAll", async () => [
    { id: 9, primerNombre: "Luis", segundoNombre: "", primerApellido: "Gómez", segundoApellido: null, numeroCelular: null },
  ]);
  const lista: any[] = await prepararListaCensoDeObrero([fila({ id: 5 })], "TRANSCENDIO" as any);
  assert.equal(lista[0].transcendidoPor.id, 9);
});
