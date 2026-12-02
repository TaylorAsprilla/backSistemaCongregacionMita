/**
 * Las credenciales nunca salen en una respuesta de la API.
 *
 * Varios endpoints devolvían el hash de la contraseña o el token de restablecimiento porque
 * serializaban el modelo completo (login, renovación de sesión, búsquedas, listados con
 * `include: { all: true }`…). En lugar de corregir cada consulta, `instalarProteccionCredenciales`
 * hace que la serialización de CUALQUIER modelo (incluidos los modelos anidados por `include`)
 * quite estos campos. El código del servidor sigue pudiendo leerlos con `getDataValue`.
 */
import { Model } from "sequelize";

export const CAMPOS_CREDENCIALES = ["password", "resetToken"] as const;

const esObjetoPlano = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" &&
  valor !== null &&
  !(valor instanceof Date) &&
  !Buffer.isBuffer(valor) &&
  !Array.isArray(valor);

/** Devuelve una copia sin los campos de credenciales, a cualquier profundidad. */
export const quitarCredenciales = <T>(valor: T): T => {
  if (Array.isArray(valor)) return valor.map((elemento) => quitarCredenciales(elemento)) as unknown as T;
  if (!esObjetoPlano(valor)) return valor;

  const copia: Record<string, unknown> = {};
  for (const [clave, contenido] of Object.entries(valor)) {
    if ((CAMPOS_CREDENCIALES as readonly string[]).includes(clave)) continue;
    copia[clave] = quitarCredenciales(contenido);
  }
  return copia as T;
};

let instalada = false;

/** Sustituye `Model.prototype.toJSON` por una versión que nunca incluye credenciales. Idempotente. */
export const instalarProteccionCredenciales = () => {
  if (instalada) return;
  instalada = true;
  const toJSONOriginal = Model.prototype.toJSON;
  Model.prototype.toJSON = function toJSONSinCredenciales(this: Model) {
    return quitarCredenciales(toJSONOriginal.call(this));
  };
};
