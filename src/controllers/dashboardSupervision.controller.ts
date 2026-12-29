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
  obtenerListadoInformes,
} from "../services/dashboardSupervision.service";

import { FiltrosDashboard } from "../types/dashboardSupervision.dto";
import { incluirPruebasEnDashboard } from "../helpers/informePrueba";
import {
  obtenerContextoAutorizacion,
  PERMISO,
  tieneAlgunPermiso,
} from "../services/autorizacion/permisos";

const texto = (valor: unknown) =>
  typeof valor === "string" && valor.trim() ? valor.trim() : undefined;

const entero = (valor: unknown) => {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
};

/**
 * Filtros validados de la petición. Los informes de práctica solo se incluyen si el interruptor
 * `INFORMES_PRUEBA_EN_ESTADISTICAS` está activo, o si un ADMINISTRADOR lo pide con `incluir_pruebas=true`.
 * Cualquier otro usuario que envíe el parámetro lo ve ignorado.
 */
const filtrosDe = async (req: Request): Promise<FiltrosDashboard> => {
  const filtros = leerFiltros(req.query);
  const esAdministrador = tieneAlgunPermiso(await obtenerContextoAutorizacion(req), [
    PERMISO.ADMINISTRADOR,
  ]);
  return incluirPruebasEnDashboard(req.query.incluir_pruebas, esAdministrador)
    ? { ...filtros, incluirPruebas: true }
    : filtros;
};

const manejar =
  (accion: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const datos = await accion(req);
      res.json({ ok: true, ...(datos as object) });
    } catch (error) {
      if (error instanceof ErrorDashboard) {
        return res.status(error.status).json({ ok: false, msg: error.message });
      }
      console.error("[DASHBOARD-SUPERVISION]", error);
      res.status(500).json({
        ok: false,
        msg: "No fue posible obtener la información del dashboard. Intente nuevamente.",
      });
    }
  };

export const getFiltros = manejar(async () => ({ filtros: await obtenerFiltrosDisponibles() }));

export const getInformes = manejar(async (req) => ({
  informes: await obtenerListadoInformes(await filtrosDe(req), {
    busqueda: texto(req.query.busqueda),
    pagina: entero(req.query.pagina),
    porPagina: entero(req.query.porPagina),
  }),
}));

export const getResumen = manejar(async (req) => ({
  resumen: await obtenerResumen(await filtrosDe(req)),
}));

export const getTendencias = manejar(async (req) => ({
  tendencias: await obtenerTendencias(await filtrosDe(req)),
}));

export const getAlertas = manejar(async (req) => ({
  alertas: await obtenerAlertas(await filtrosDe(req), {
    tipo: texto(req.query.tipo),
    nivel: texto(req.query.nivel),
  }),
}));

export const getUnidades = manejar(async (req) => ({
  unidades: await obtenerUnidades(await filtrosDe(req), {
    busqueda: texto(req.query.busqueda),
    tipo: texto(req.query.tipo),
    estado: texto(req.query.estado),
    orden: texto(req.query.orden),
    servicio: texto(req.query.servicio),
    variacion: texto(req.query.variacion),
    pagina: entero(req.query.pagina),
    porPagina: entero(req.query.porPagina),
  }),
}));

export const getEstadoCongregaciones = manejar(async (req) =>
  obtenerEstadoCongregaciones(await filtrosDe(req), {
    busqueda: texto(req.query.busqueda),
    solo: texto(req.query.solo),
    tipo: texto(req.query.tipo),
    pagina: entero(req.query.pagina),
    porPagina: entero(req.query.porPagina),
  }),
);

export const getDetalleUnidad = manejar(async (req) => ({
  detalle: await obtenerDetalleUnidad(
    await filtrosDe(req),
    String(req.params.tipo).toUpperCase(),
    Number(req.params.id),
  ),
}));
