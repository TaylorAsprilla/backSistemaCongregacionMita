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
  /** Feligreses eliminados. Solo se informa al ADMINISTRADOR; para el resto no existe la clave. */
  eliminados?: number;
}

/** Secciones del censo general: la de eliminados solo la ve (y la pide) el ADMINISTRADOR. */
export type EstadoCensoGeneral = EstadoCenso | ESTADO_USUARIO_ENUM.ELIMINADO;

/** ¿Se pidió expresamente la sección de eliminados (`?estado=ELIMINADO`)? */
export const pideCensoDeEliminados = (valor: unknown): boolean =>
  String(valor ?? "").trim().toUpperCase() === ESTADO_USUARIO_ENUM.ELIMINADO;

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
export const contarCensoPorEstado = async (
  ambito: WhereOptions = {},
  incluirEliminados: boolean = false,
): Promise<ResumenCenso> => {
  const estados = [ESTADO_USUARIO_ENUM.ACTIVO, ESTADO_USUARIO_ENUM.TRANSCENDIO];
  if (incluirEliminados) estados.push(ESTADO_USUARIO_ENUM.ELIMINADO);
  const filas = (await Usuario.findAll({
    attributes: ["estado", [fn("COUNT", col("id")), "total"]],
    where: {
      ...(ambito as object),
      estado: { [Op.in]: estados },
    },
    group: ["estado"],
    raw: true,
  })) as unknown as { estado: string; total: unknown }[];
  const resumen = armarResumenCenso(filas);
  if (!incluirEliminados) return resumen;
  return {
    ...resumen,
    eliminados: Number(filas.find((fila) => fila.estado === ESTADO_USUARIO_ENUM.ELIMINADO)?.total ?? 0) || 0,
  };
};

/**
 * Añade a cada feligrés la fecha de su última acción de auditoría `accion` bajo la clave `campo`.
 * Es null si no hay registro (datos anteriores a la auditoría). Devuelve objetos planos.
 */
const agregarFechaDeAccion = async <T extends { toJSON: () => any }>(
  usuarios: T[],
  accion: AUDITORIAUSUARIO_ENUM,
  campo: string,
) => {
  const datos = usuarios.map((usuario) => usuario.toJSON());
  const ids = datos.map((usuario) => Number(usuario.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return datos;

  const registros = (await AuditoriaUsuario.findAll({
    attributes: ["usuario_id", [fn("MAX", col("createdAt")), "fecha"]],
    where: { accion, usuario_id: { [Op.in]: ids } },
    group: ["usuario_id"],
    raw: true,
  })) as unknown as { usuario_id: number; fecha: Date | string | null }[];

  const fechaPorUsuario = new Map(registros.map((r) => [Number(r.usuario_id), r.fecha ?? null]));
  return datos.map((usuario) => ({
    ...usuario,
    [campo]: fechaPorUsuario.get(Number(usuario.id)) ?? null,
  }));
};

/** Fecha en que se registró que el feligrés transcendió (`fechaTranscendio`). */
export const agregarFechaTranscendio = <T extends { toJSON: () => any }>(usuarios: T[]) =>
  agregarFechaDeAccion(usuarios, AUDITORIAUSUARIO_ENUM.TRANSCENDIO, "fechaTranscendio");

/**
 * Añade a cada feligrés eliminado la fecha de su eliminación (`fechaEliminacion`) y quién la hizo
 * (`eliminadoPor`: id, nombre y celular), según la última acción ELIMINACION de la auditoría.
 * Ambos son null si no hay registro (datos anteriores a la auditoría). Solo la ve el ADMINISTRADOR.
 */
export const agregarFechaEliminacion = async <T extends { toJSON: () => any }>(usuarios: T[]) => {
  const datos = usuarios.map((usuario) => usuario.toJSON());
  const ids = datos.map((usuario) => Number(usuario.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return datos;

  const registros = (await AuditoriaUsuario.findAll({
    attributes: ["usuario_id", "usuarioQueRegistra_id", "createdAt"],
    where: { accion: AUDITORIAUSUARIO_ENUM.ELIMINACION, usuario_id: { [Op.in]: ids } },
    order: [
      ["createdAt", "DESC"],
      ["id", "DESC"],
    ],
    raw: true,
  })) as unknown as { usuario_id: number; usuarioQueRegistra_id: number; createdAt: Date | string | null }[];

  // Ordenados del más reciente al más antiguo: se conserva el primero de cada feligrés.
  const ultimoPorUsuario = new Map<number, (typeof registros)[number]>();
  for (const registro of registros) {
    if (!ultimoPorUsuario.has(Number(registro.usuario_id))) ultimoPorUsuario.set(Number(registro.usuario_id), registro);
  }

  const idsActores = [...new Set([...ultimoPorUsuario.values()].map((r) => Number(r.usuarioQueRegistra_id)))].filter(
    (id) => Number.isInteger(id) && id > 0,
  );
  const actores = idsActores.length
    ? ((await Usuario.findAll({
        attributes: ["id", "primerNombre", "segundoNombre", "primerApellido", "segundoApellido", "numeroCelular"],
        where: { id: { [Op.in]: idsActores } },
        raw: true,
      })) as unknown as Record<string, any>[])
    : [];
  const actorPorId = new Map(actores.map((actor) => [Number(actor.id), actor]));

  return datos.map((usuario) => {
    const registro = ultimoPorUsuario.get(Number(usuario.id));
    const actor = registro ? actorPorId.get(Number(registro.usuarioQueRegistra_id)) : undefined;
    return {
      ...usuario,
      fechaEliminacion: registro?.createdAt ?? null,
      eliminadoPor: registro
        ? {
            id: Number(registro.usuarioQueRegistra_id),
            nombre: actor
              ? [actor.primerNombre, actor.segundoNombre, actor.primerApellido, actor.segundoApellido]
                  .filter(Boolean)
                  .join(" ")
              : null,
            numeroCelular: actor?.numeroCelular || null,
          }
        : null,
    };
  });
};

/** Lista para responder: en la sección de transcendidos incluye la fecha. */
export const prepararListaCenso = async <T extends { toJSON: () => any }>(
  usuarios: T[],
  estado: EstadoCensoGeneral,
) => {
  if (estado === ESTADO_USUARIO_ENUM.TRANSCENDIO) return agregarFechaTranscendio(usuarios);
  if (estado === ESTADO_USUARIO_ENUM.ELIMINADO) return agregarFechaEliminacion(usuarios);
  return usuarios;
};
