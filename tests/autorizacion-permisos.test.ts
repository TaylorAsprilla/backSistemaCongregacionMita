import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GRUPO,
  PERMISO,
  exigirPermisos,
  exigirPermisosParaEscritura,
  motivoRechazoGestionDeCuenta,
  normalizarPermiso,
  soloTienePermisosMultimedia,
  tieneAlgunPermiso,
} from "../src/services/autorizacion/permisos";
import {
  ambitoSinUnidades,
  condicionUsuarioCongregacion,
  unidadEnAmbito,
  usuarioEnAmbito,
} from "../src/services/autorizacion/ambito";
import { crearLimitadorPorCuenta } from "../src/middlewares/rate-limiter";
import { leerTrustProxy } from "../src/helpers/trustProxy";

const permiso = (id: number, nombre: string) => ({ id, nombre });
const usuario = (...permisos: { id: number; nombre: string }[]) => ({ esUsuario: true, permisos });

/** Petición con el contexto de autorización ya resuelto (sin base de datos). */
const peticion = (contexto: unknown, extra: Record<string, unknown> = {}) =>
  ({ id: 7, sessionId: "s", method: "GET", contextoAutorizacion: Promise.resolve(contexto), ...extra }) as any;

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

test("normaliza acentos, guiones bajos, espacios y mayúsculas", () => {
  assert.equal(normalizarPermiso("OBRERO_CIUDAD"), PERMISO.OBRERO_CIUDAD);
  assert.equal(normalizarPermiso("  obrero  ciudad "), PERMISO.OBRERO_CIUDAD);
  assert.equal(normalizarPermiso("OBRERO PAÍS"), PERMISO.OBRERO_PAIS);
  assert.equal(normalizarPermiso("Administrador País"), PERMISO.ADMINISTRADOR_PAIS);
  assert.equal(normalizarPermiso(null), "");
});

test("ADMINISTRADOR PAÍS no cuenta como ADMINISTRADOR", () => {
  const actor = usuario(permiso(15, "ADMINISTRADOR PAÍS"));
  assert.equal(tieneAlgunPermiso(actor, [PERMISO.ADMINISTRADOR]), false);
  assert.equal(tieneAlgunPermiso(actor, [PERMISO.ADMINISTRADOR_PAIS]), true);
});

test("una sesión que no es de usuario nunca tiene permisos", () => {
  const sesionQr = { esUsuario: false, permisos: [permiso(1, "ADMINISTRADOR")] };
  assert.equal(tieneAlgunPermiso(sesionQr, [PERMISO.ADMINISTRADOR]), false);
});

test("exigirPermisos responde 403 sin el permiso y deja pasar con él", async () => {
  const exigir = exigirPermisos(GRUPO.GESTION_PERMISOS);

  const sinPermiso = respuesta();
  let paso = false;
  await exigir(peticion(usuario(permiso(6, "MULTIMEDIA"))), sinPermiso, () => {
    paso = true;
  });
  assert.equal(paso, false);
  assert.equal(sinPermiso.estado, 403);
  assert.equal(sinPermiso.cuerpo.code, "SIN_PERMISO");

  const conPermiso = respuesta();
  await exigir(peticion(usuario(permiso(8, "ASISTENTE OOTS"))), conPermiso, () => {
    paso = true;
  });
  assert.equal(paso, true);
});

test("exigirPermisosParaEscritura deja leer y exige permiso para modificar", async () => {
  const guard = exigirPermisosParaEscritura(GRUPO.CATALOGOS_CENSO);
  const obrero = usuario(permiso(4, "OBRERO_CIUDAD"));

  let lecturas = 0;
  await guard(peticion(obrero, { method: "GET" }), respuesta(), () => {
    lecturas++;
  });
  assert.equal(lecturas, 1);

  const res = respuesta();
  let escrituras = 0;
  await guard(peticion(obrero, { method: "DELETE" }), res, () => {
    escrituras++;
  });
  assert.equal(escrituras, 0);
  assert.equal(res.estado, 403);

  await guard(peticion(usuario(permiso(1, "ADMINISTRADOR")), { method: "PUT" }), respuesta(), () => {
    escrituras++;
  });
  assert.equal(escrituras, 1);
});

test("solo ADMINISTRADOR concede el permiso ADMINISTRADOR", () => {
  const asistente = usuario(permiso(8, "ASISTENTE OOTS"));
  const base = { permisosActualesDestino: [], idPermisoAdministrador: 1 };

  assert.match(
    motivoRechazoGestionDeCuenta({ ...base, actor: asistente, permisosNuevosDestino: [4, 1] }) ?? "",
    /conceder el permiso ADMINISTRADOR/,
  );
  assert.equal(
    motivoRechazoGestionDeCuenta({ ...base, actor: asistente, permisosNuevosDestino: [4, 6] }),
    null,
  );
  assert.equal(
    motivoRechazoGestionDeCuenta({
      ...base,
      actor: usuario(permiso(1, "ADMINISTRADOR")),
      permisosNuevosDestino: [1],
    }),
    null,
  );
});

test("solo ADMINISTRADOR modifica la cuenta de otro ADMINISTRADOR", () => {
  const motivo = motivoRechazoGestionDeCuenta({
    actor: usuario(permiso(8, "ASISTENTE OOTS")),
    permisosActualesDestino: [permiso(1, "ADMINISTRADOR")],
    idPermisoAdministrador: 1,
  });
  assert.match(motivo ?? "", /otro administrador/);
});

test("el ámbito sin unidades no coincide con ningún feligrés", () => {
  const ambito = { usuarioId: 7, global: false, paises: [], congregaciones: [], campos: [] };
  assert.equal(ambitoSinUnidades(ambito), true);
  assert.deepEqual(condicionUsuarioCongregacion(ambito), { usuario_id: -1 });
  assert.equal(condicionUsuarioCongregacion({ ...ambito, global: true }), null);
});

test("ámbito: uno mismo y el ámbito global no consultan la base de datos", async () => {
  const propio = { usuarioId: 7, global: false, paises: [], congregaciones: [], campos: [] };
  assert.equal(await usuarioEnAmbito(propio, 7), true);
  assert.equal(await usuarioEnAmbito({ ...propio, global: true }, 99), true);
  assert.equal(await usuarioEnAmbito(propio, 0), false);
  assert.equal(await unidadEnAmbito({ ...propio, congregaciones: [3] }, { congregacion_id: 3 }), true);
  assert.equal(await unidadEnAmbito({ ...propio, campos: [9] }, { campo_id: 9, congregacion_id: 4 }), true);
});

test("el límite por cuenta corta los intentos aunque cambie la IP", () => {
  const limitador = crearLimitadorPorCuenta(3, 60_000);
  const intento = (ip: string) => {
    const res = respuesta();
    let paso = false;
    limitador({ body: { login: " Obrero@Correo.com " }, ip, path: "/" } as any, res, () => {
      paso = true;
    });
    return { paso, res };
  };

  assert.equal(intento("1.1.1.1").paso, true);
  assert.equal(intento("2.2.2.2").paso, true);
  assert.equal(intento("3.3.3.3").paso, true);
  const cuarto = intento("4.4.4.4");
  assert.equal(cuarto.paso, false);
  assert.equal(cuarto.res.estado, 429);
});

test("TRUST_PROXY: número de saltos, false o, por defecto, true", () => {
  assert.equal(leerTrustProxy(undefined), true);
  assert.equal(leerTrustProxy(""), true);
  assert.equal(leerTrustProxy("2"), 2);
  assert.equal(leerTrustProxy("false"), false);
  assert.equal(leerTrustProxy("cualquiera"), true);
});

test("solo-multimedia: únicamente si TODOS sus permisos son de multimedia", () => {
  const ctx = (esUsuario: boolean, ...nombres: string[]) => ({
    esUsuario,
    permisos: nombres.map((nombre, i) => permiso(i + 1, nombre)),
  });

  assert.equal(soloTienePermisosMultimedia(ctx(true, "MULTIMEDIA")), true);
  assert.equal(soloTienePermisosMultimedia(ctx(true, "Multimedia", "Administrador Multimedia")), true);
  assert.equal(soloTienePermisosMultimedia(ctx(true, "APROBADOR MULTIMEDIA")), true);
  assert.equal(soloTienePermisosMultimedia(ctx(true, "MULTIMEDIA", "OBRERO CIUDAD")), false, "otro permiso: edita");
  assert.equal(soloTienePermisosMultimedia(ctx(true, "ADMINISTRADOR", "MULTIMEDIA")), false);
  assert.equal(soloTienePermisosMultimedia(ctx(true)), false, "sin permisos no es solo multimedia");
  assert.equal(soloTienePermisosMultimedia(ctx(false, "MULTIMEDIA")), false, "QR/congregación no es usuario");
});
