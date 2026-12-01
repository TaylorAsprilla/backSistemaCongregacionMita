/**
 * Estado de los feligreses en el censo.
 *
 * Cada censo tiene dos listas: los feligreses ACTIVOS (la de siempre) y, en una sección
 * aparte, los que TRANSCENDIERON. Las estadísticas informan ambos números por separado: un
 * feligrés que transcendió nunca se cuenta como activo.
 */
import { col, fn, Op, WhereOptions } from "sequelize";
import AuditoriaUsuario from "../models/auditoriaUsuario.model";
import Usuario from "../models/usuario.model";
import { AUDITORIAUSUARIO_ENUM } from "../enum/auditoriaUsuario.enum";
import { ESTADO_USUARIO_ENUM } from "../enum/usuario.enum";

export type EstadoCenso = ESTADO_USUARIO_ENUM.ACTIVO | ESTADO_USUARIO_ENUM.TRANSCENDIO;

export interface ResumenCenso {
  /** Feligreses activos actualmente. */
  activos: number;
  /** Feligreses que transcendieron. */
  transcendieron: number;
}

/** Lee `?estado=`: solo admite TRANSCENDIO; cualquier otro valor es el censo de activos. */
export const leerEstadoCenso = (valor: unknown): EstadoCenso =>
  String(valor ?? "").trim().toUpperCase() === ESTADO_USUARIO_ENUM.TRANSCENDIO
    ? ESTADO_USUARIO_ENUM.TRANSCENDIO
    : ESTADO_USUARIO_ENUM.ACTIVO;

/** ¿Se pidió expresamente un estado? (el censo del ayudante no filtra si no se pide). */
export const seIndicoEstadoCenso = (valor: unknown): boolean => String(valor ?? "").trim() !== "";

export const armarResumenCenso = (filas: { estado: string; total: unknown }[]): ResumenCenso => {
  const total = (estado: string) =>
    Number(filas.find((fila) => fila.estado === estado)?.total ?? 0) || 0;
  return {
    activos: total(ESTADO_USUARIO_ENUM.ACTIVO),
    transcendieron: total(ESTADO_USUARIO_ENUM.TRANSCENDIO),
  };
};

/**
 * Cuántos feligreses activos y cuántos transcendidos hay dentro de un ámbito.
 * @param ambito condición sobre `usuario` que delimita el censo (sin el estado).
 */
export const contarCensoPorEstado = async (ambito: WhereOptions = {}): Promise<ResumenCenso> => {
  const filas = (await Usuario.findAll({
    attributes: ["estado", [fn("COUNT", col("id")), "total"]],
    where: {
      ...(ambito as object),
      estado: { [Op.in]: [ESTADO_USUARIO_ENUM.ACTIVO, ESTADO_USUARIO_ENUM.TRANSCENDIO] },
    },
    group: ["estado"],
    raw: true,
  })) as unknown as { estado: string; total: unknown }[];
  return armarResumenCenso(filas);
};

/**
 * Añade a cada feligrés la fecha en que se registró que transcendió (`fechaTranscendio`),
 * tomada de la auditoría de usuarios. Es null si no hay registro (datos anteriores a la
 * auditoría). Devuelve objetos planos.
 */
export const agregarFechaTranscendio = async <T extends { toJSON: () => any }>(usuarios: T[]) => {
  const datos = usuarios.map((usuario) => usuario.toJSON());
  const ids = datos.map((usuario) => Number(usuario.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return datos;

  const registros = (await AuditoriaUsuario.findAll({
    attributes: ["usuario_id", [fn("MAX", col("createdAt")), "fecha"]],
    where: { accion: AUDITORIAUSUARIO_ENUM.TRANSCENDIO, usuario_id: { [Op.in]: ids } },
    group: ["usuario_id"],
    raw: true,
  })) as unknown as { usuario_id: number; fecha: Date | string | null }[];

  const fechaPorUsuario = new Map(registros.map((r) => [Number(r.usuario_id), r.fecha ?? null]));
  return datos.map((usuario) => ({
    ...usuario,
    fechaTranscendio: fechaPorUsuario.get(Number(usuario.id)) ?? null,
  }));
};

/** Lista para responder: en la sección de transcendidos incluye la fecha. */
export const prepararListaCenso = async <T extends { toJSON: () => any }>(
  usuarios: T[],
  estado: EstadoCenso,
) => (estado === ESTADO_USUARIO_ENUM.TRANSCENDIO ? agregarFechaTranscendio(usuarios) : usuarios);
