import { Request, Response } from "express";
import {
  ErrorDashboard,
  leerFiltros,
  obtenerAlertas,
  obtenerDetalleUnidad,
  obtenerEstadoCongregaciones,
  obtenerFiltrosDisponibles,
  obtenerResumen,
  obtenerTendencias,
  obtenerUnidades,
} from "../services/dashboardSupervision.service";
import { CustomRequest } from "../middlewares/validar-jwt";
import { FiltrosDisponiblesDTO, TipoUnidad } from "../types/dashboardSupervision.dto";
import {
  ordenarPaisesAsignados,
  paisPerteneceAlAlcance,
  resolverPaisSupervision,
} from "../services/supervisionPais.scope";

/** Países del Obrero País, siempre desde la sesión (`validar-supervision-pais`). */
const paisesIdsDe = (req: Request): number[] => {
  const solicitud = req as CustomRequest;
  if (solicitud.paisesSupervisionIds?.length) return solicitud.paisesSupervisionIds;
  return solicitud.paisSupervisionId ? [solicitud.paisSupervisionId] : [];
};

const obtenerFiltrosPais = async (paisesIds: number[]): Promise<FiltrosDisponiblesDTO> => {
  const filtros = await obtenerFiltrosDisponibles();
  const congregaciones = filtros.congregaciones.filter(
    (congregacion) => congregacion.pais_id != null && paisesIds.includes(congregacion.pais_id),
  );
  const idsCongregaciones = new Set(congregaciones.map((congregacion) => congregacion.id));

  return {
    ...filtros,
    paises: filtros.paises.filter((pais) => paisesIds.includes(pais.id)),
    congregaciones,
    campos: filtros.campos.filter(
      (campo) => campo.congregacion_id != null && idsCongregaciones.has(campo.congregacion_id),
    ),
    paisesAsignados: ordenarPaisesAsignados(paisesIds, filtros.paises),
  };
};

/**
 * Filtros del Obrero País. El país consultado sale de la sesión: con un solo país se impone;
 * con varios, `pais_id` debe ser uno de los suyos y, sin él, se usa el primero alfabético.
 */
const leerFiltrosPais = async (req: Request) => {
  const paisesIds = paisesIdsDe(req);
  if (!paisesIds.length) throw new ErrorDashboard("No se encontró el país asignado.", 403);

  const filtros = leerFiltros(req.query);
  if (paisesIds.length === 1) {
    if (filtros.pais_id !== null && !paisPerteneceAlAlcance(filtros.pais_id, paisesIds)) {
      throw new ErrorDashboard("No tiene permiso para consultar información de ese país.", 403);
    }
    return { ...filtros, pais_id: paisesIds[0] };
  }

  const asignados = ordenarPaisesAsignados(paisesIds, (await obtenerFiltrosDisponibles()).paises);
  const paisId = resolverPaisSupervision(asignados, filtros.pais_id);
  if (paisId === null) {
    throw new ErrorDashboard("No tiene permiso para consultar información de ese país.", 403);
  }
  return { ...filtros, pais_id: paisId };
};

const manejar =
  (accion: (req: Request, paisesIds: number[]) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try {
      const paisesIds = paisesIdsDe(req);
      if (!paisesIds.length) throw new ErrorDashboard("No se encontró el país asignado.", 403);
      const datos = await accion(req, paisesIds);
      return res.json({ ok: true, ...(datos as object) });
    } catch (error) {
      if (error instanceof ErrorDashboard) {
        return res.status(error.status).json({ ok: false, msg: error.message });
      }
      console.error("[SUPERVISION-PAIS]", error);
      return res.status(500).json({
        ok: false,
        msg: "No fue posible obtener la información de supervisión.",
      });
    }
  };

export const getFiltrosSupervisionPais = manejar(async (_req, paisesIds) => ({
  filtros: await obtenerFiltrosPais(paisesIds),
}));

export const getResumenSupervisionPais = manejar(async (req) => ({
  resumen: await obtenerResumen(await leerFiltrosPais(req)),
}));

export const getTendenciasSupervisionPais = manejar(async (req) => ({
  tendencias: await obtenerTendencias(await leerFiltrosPais(req)),
}));

export const getAlertasSupervisionPais = manejar(async (req) => ({
  alertas: await obtenerAlertas(await leerFiltrosPais(req), {
    tipo: typeof req.query.tipo === "string" ? req.query.tipo.trim() : undefined,
    nivel: typeof req.query.nivel === "string" ? req.query.nivel.trim() : undefined,
  }),
}));

const enteroPositivo = (valor: unknown) => {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero > 0 ? numero : undefined;
};

export const getUnidadesSupervisionPais = manejar(async (req) => ({
  unidades: await obtenerUnidades(await leerFiltrosPais(req), {
    busqueda: typeof req.query.busqueda === "string" ? req.query.busqueda.trim() : undefined,
    tipo: typeof req.query.tipo === "string" ? req.query.tipo.trim() : undefined,
    estado: typeof req.query.estado === "string" ? req.query.estado.trim() : undefined,
    orden: typeof req.query.orden === "string" ? req.query.orden.trim() : undefined,
    servicio: typeof req.query.servicio === "string" ? req.query.servicio.trim() : undefined,
    variacion: typeof req.query.variacion === "string" ? req.query.variacion.trim() : undefined,
    pagina: enteroPositivo(req.query.pagina),
    porPagina: enteroPositivo(req.query.porPagina),
  }),
}));

export const getEstadoCongregacionesSupervisionPais = manejar(async (req) =>
  obtenerEstadoCongregaciones(await leerFiltrosPais(req), {
    busqueda: typeof req.query.busqueda === "string" ? req.query.busqueda.trim() : undefined,
    solo: typeof req.query.solo === "string" ? req.query.solo.trim() : undefined,
    tipo: typeof req.query.tipo === "string" ? req.query.tipo.trim() : undefined,
    pagina: enteroPositivo(req.query.pagina),
    porPagina: enteroPositivo(req.query.porPagina),
  }),
);

export const getDetalleUnidadSupervisionPais = manejar(async (req, paisesIds) => {
  const tipo = String(req.params.tipo).toUpperCase() as TipoUnidad;
  const id = Number(req.params.id);
  const catalogo = await obtenerFiltrosPais(paisesIds);
  const pertenece =
    tipo === "PAIS"
      ? paisesIds.includes(id)
      : tipo === "CONGREGACION"
        ? catalogo.congregaciones.some((congregacion) => congregacion.id === id)
        : tipo === "CAMPO"
          ? catalogo.campos.some((campo) => campo.id === id)
          : false;

  if (!pertenece) {
    throw new ErrorDashboard("La unidad solicitada no existe o no pertenece al país asignado.", 404);
  }

  return {
    detalle: await obtenerDetalleUnidad(await leerFiltrosPais(req), tipo, id),
  };
});
