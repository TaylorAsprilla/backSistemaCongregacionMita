/**
 * Conteo y cierre administrativo de sesiones.
 *
 * Los contadores se calculan con COUNT sobre toda la tabla, no sobre la página que se
 * devuelve: antes el "total" era el tamaño de la página (máximo 100), así que con más
 * sesiones el número mostrado quedaba corto.
 */
import { Op, WhereOptions } from "sequelize";
import UserSession from "../models/userSession.model";

const HORAS_HISTORIAL = 48;
export const LIMITE_MAXIMO_SESIONES = 100;

export interface ConteoSesiones {
  /** Sesiones abiertas y sin vencer en este momento. */
  currentlyActiveSessions: number;
  activeNormalSessions: number;
  activeQrSessions: number;
  /** Sesiones cerradas en las últimas 48 horas (historial reciente). */
  inactiveSessions: number;
  /** Abiertas más cerradas recientes: lo que abarca el listado. */
  totalSessions: number;
}

export const contarSesiones = async (ahora: Date = new Date()): Promise<ConteoSesiones> => {
  const desde = new Date(ahora.getTime() - HORAS_HISTORIAL * 60 * 60 * 1000);
  const abiertas = { isActive: true, expiresAt: { [Op.gt]: ahora } };

  const [normales, qr, cerradas] = await Promise.all([
    UserSession.count({ where: { ...abiertas, sessionType: "NORMAL" } }),
    UserSession.count({ where: { ...abiertas, sessionType: "QR" } }),
    UserSession.count({ where: { isActive: false, createdAt: { [Op.gte]: desde } } }),
  ]);

  return {
    currentlyActiveSessions: normales + qr,
    activeNormalSessions: normales,
    activeQrSessions: qr,
    inactiveSessions: cerradas,
    totalSessions: normales + qr + cerradas,
  };
};

export type FiltroTipoSesion = "NORMAL" | "QR";
export type FiltroEstadoSesion = "ACTIVAS" | "CERRADAS";

export interface FiltrosSesiones {
  tipo?: FiltroTipoSesion;
  estado?: FiltroEstadoSesion;
}

/** Lee `tipo` (NORMAL | QR) y `estado` (ACTIVAS | CERRADAS); cualquier otro valor se ignora. */
export const leerFiltrosSesiones = (query: Record<string, unknown>): FiltrosSesiones => {
  const tipo = String(query.tipo ?? "").trim().toUpperCase();
  const estado = String(query.estado ?? "").trim().toUpperCase();
  return {
    ...(tipo === "NORMAL" || tipo === "QR" ? { tipo } : {}),
    ...(estado === "ACTIVAS" || estado === "CERRADAS" ? { estado } : {}),
  } as FiltrosSesiones;
};

/**
 * Condición del listado según los filtros. Sin filtros abarca lo mismo que antes:
 * las sesiones abiertas y las cerradas en las últimas 48 horas.
 */
export const condicionSesiones = (filtros: FiltrosSesiones, ahora: Date = new Date()): WhereOptions => {
  const desde = new Date(ahora.getTime() - HORAS_HISTORIAL * 60 * 60 * 1000);
  const abiertas = { isActive: true, expiresAt: { [Op.gt]: ahora } };
  const cerradas = { isActive: false, createdAt: { [Op.gte]: desde } };
  const porEstado =
    filtros.estado === "ACTIVAS"
      ? abiertas
      : filtros.estado === "CERRADAS"
        ? cerradas
        : { [Op.or]: [abiertas, cerradas] };
  return filtros.tipo ? { ...porEstado, sessionType: filtros.tipo } : porEstado;
};

/** Total de sesiones que cumplen los filtros (para paginar). */
export const contarSesionesFiltradas = (filtros: FiltrosSesiones, ahora: Date = new Date()) =>
  UserSession.count({ where: condicionSesiones(filtros, ahora) });

/** Lee `limit` y `offset` de la consulta, con tope. */
export const leerPaginacionSesiones = (query: Record<string, unknown>) => {
  const limite = Number.parseInt(String(query.limit ?? ""), 10);
  const desplazamiento = Number.parseInt(String(query.offset ?? ""), 10);
  return {
    limit:
      Number.isInteger(limite) && limite > 0 ? Math.min(limite, LIMITE_MAXIMO_SESIONES) : LIMITE_MAXIMO_SESIONES,
    offset: Number.isInteger(desplazamiento) && desplazamiento > 0 ? desplazamiento : 0,
  };
};

export type ResultadoCierre = "CERRADA" | "NO_ENCONTRADA" | "ES_LA_PROPIA";

/**
 * Cierra una sesión abierta (NORMAL o QR) por decisión de administración.
 * No permite cerrar la sesión con la que se hace la petición: para eso está "Cerrar sesión".
 */
export const cerrarSesionPorAdministracion = async (
  sessionId: string,
  sesionDeQuienPide: string | undefined,
): Promise<ResultadoCierre> => {
  if (sessionId === sesionDeQuienPide) return "ES_LA_PROPIA";

  const [afectadas] = await UserSession.update(
    { isActive: false, invalidationReason: "ADMIN", invalidatedAt: new Date() },
    { where: { sessionId, isActive: true } },
  );
  return afectadas > 0 ? "CERRADA" : "NO_ENCONTRADA";
};
