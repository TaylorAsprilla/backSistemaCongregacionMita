import "./soporte/mailer-falso";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as emailHelper from "../src/helpers/email";
import * as tokenHelper from "../src/helpers/tokenJwt";
import Usuario from "../src/models/usuario.model";
import { forgotPassword } from "../src/controllers/login.controller";

const respuesta = () => {
  const res: any = { codigo: 200, cuerpo: undefined };
  res.status = (c: number) => {
    res.codigo = c;
    return res;
  };
  res.json = (b: unknown) => {
    res.cuerpo = b;
    return res;
  };
  return res;
};

const usuarioConCorreo = (email: string | null) => ({
  id: 7,
  getDataValue: (campo: string) =>
    ({ id: 7, email, primerNombre: "Ana", segundoNombre: null, primerApellido: "Pérez", segundoApellido: "" })[
      campo as "id"
    ],
});

// La firma del token depende de secretos de entorno que no existen en CI: aquí no se prueba.
const sinSecretos = (t: any) => t.mock.method(tokenHelper, "default", async () => "token-de-prueba");

test("el correo de restablecimiento se envía al email de la cuenta (no a una cadena vacía)", async (t) => {
  sinSecretos(t);
  t.mock.method(Usuario, "findOne", async () => usuarioConCorreo("ana@example.com"));
  t.mock.method(Usuario, "update", async () => [1]);
  const envio = t.mock.method(emailHelper, "default", async () => undefined);
  const res = respuesta();

  await forgotPassword({ body: { login: "ana@example.com" } } as any, res);

  assert.equal(res.codigo, 200);
  assert.equal(envio.mock.callCount(), 1);
  const [destinatario, , html, , exigirEntrega] = envio.mock.calls[0].arguments as any[];
  assert.equal(destinatario, "ana@example.com");
  assert.equal(exigirEntrega, true, "debe exigir que el servidor acepte el mensaje");
  assert.ok(!html.includes("null"), "el saludo no debe incluir nombres vacíos como «null»");
});

test("si el correo no se puede enviar responde 500 en vez de aparentar éxito", async (t) => {
  sinSecretos(t);
  t.mock.method(Usuario, "findOne", async () => usuarioConCorreo("ana@example.com"));
  t.mock.method(Usuario, "update", async () => [1]);
  t.mock.method(emailHelper, "default", async () => {
    throw new Error("rechazado");
  });
  const res = respuesta();

  await forgotPassword({ body: { login: "ana@example.com" } } as any, res);

  assert.equal(res.codigo, 500);
  assert.equal(res.cuerpo.ok, false);
});

test("una cuenta sin correo registrado recibe un aviso claro y no se envía nada", async (t) => {
  sinSecretos(t);
  t.mock.method(Usuario, "findOne", async () => usuarioConCorreo(null));
  const envio = t.mock.method(emailHelper, "default", async () => undefined);
  const res = respuesta();

  await forgotPassword({ body: { login: "sin-correo" } } as any, res);

  assert.equal(res.codigo, 400);
  assert.equal(envio.mock.callCount(), 0);
});
