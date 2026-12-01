/**
 * /api/conciliacion-informes — conciliación de informes trimestrales sin congregación.
 * Solo ADMINISTRADOR (lo exige el router). El usuario que concilia sale de la sesión.
 * Ver docs/CONCILIACION-INFORMES.md.
 */
import { Response } from "express";
import { CustomRequest } from "../middlewares/validar-jwt";
import { obtenerContextoAutorizacion } from "../services/autorizacion/permisos";
import {
  ESTADOS_CONCILIACION,
  ErrorConciliacion,
  EstadoConciliacion,
  POR_PAGINA_MAXIMO,
  POR_PAGINA_POR_DEFECTO,
  TIPOS_ASIGNABLES,
  asignarUnidadInforme,
  listarInformesConciliacion,
  marcarInformeNoAtribuible,
  revertirConciliacionInforme,
} from "../services/conciliacionInformes";
import { TipoCongregacionInforme } from "../services/informeResponsables";

const ENTERO_POSITIVO = /^[1-9]\d{0,9}$/;

/** Entero positivo recibido como texto (params, query) o número (cuerpo JSON). */
const leerEnteroPositivo = (valor: unknown): number | null => {
  if (typeof valor === "number") return Number.isSafeInteger(valor) && valor > 0 ? valor : null;
  if (typeof valor === "string" && ENTERO_POSITIVO.test(valor.trim())) {
    const n = Number(valor.trim());
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
};

const responderError = (res: Response, status: number, code: string, msg: string, extra = {}) =>
  res.status(status).json({ ok: false, code, msg, ...extra });

const manejarError = (res: Response, error: unknown, contexto: string) => {
  if (error instanceof ErrorConciliacion) {
    return responderError(res, error.status, error.code, error.message, error.extra);
  }
  console.error(`[CONCILIACION] Error al ${contexto}:`, (error as Error)?.message);
  return responderError(res, 500, "ERROR_INTERNO", "No fue posible completar la conciliación. Intente más tarde.");
};

const leerIdInforme = (req: CustomRequest, res: Response): number | null => {
  const id = leerEnteroPositivo(req.params?.id);
  if (id === null) {
    responderError(res, 400, "ID_INVALIDO", "El id del informe debe ser un entero positivo.");
  }
  return id;
};

/** Usuario de la sesión (exigirPermisos ya validó que es una sesión de usuario). */
const usuarioDeLaSesion = async (req: CustomRequest): Promise<number> =>
  (await obtenerContextoAutorizacion(req)).usuarioId;

/** GET /api/conciliacion-informes?estado=PENDIENTE|NO_ATRIBUIBLE&pagina=1&porPagina=20 */
export const listarConciliacion = async (req: CustomRequest, res: Response) => {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const estado = (query.estado === undefined || query.estado === ""
    ? "PENDIENTE"
    : String(query.estado).trim().toUpperCase()) as EstadoConciliacion;
  if (!ESTADOS_CONCILIACION.includes(estado)) {
    return responderError(res, 400, "ESTADO_INVALIDO", "El estado debe ser PENDIENTE o NO_ATRIBUIBLE.");
  }
  const pagina = query.pagina === undefined || query.pagina === "" ? 1 : leerEnteroPositivo(query.pagina);
  const porPaginaRecibido =
    query.porPagina === undefined || query.porPagina === ""
      ? POR_PAGINA_POR_DEFECTO
      : leerEnteroPositivo(query.porPagina);
  if (pagina === null || porPaginaRecibido === null) {
    return responderError(res, 400, "PAGINACION_INVALIDA", "pagina y porPagina deben ser enteros positivos.");
  }
  const porPagina = Math.min(porPaginaRecibido, POR_PAGINA_MAXIMO);

  try {
    const resultado = await listarInformesConciliacion({ estado, pagina, porPagina });
    return res.json({ ok: true, ...resultado });
  } catch (error) {
    return manejarError(res, error, "listar los informes por conciliar");
  }
};

/** PUT /api/conciliacion-informes/:id  { tipo: "PAIS"|"CONGREGACION"|"CAMPO", congregacion_id } */
export const asignarConciliacion = async (req: CustomRequest, res: Response) => {
  const informeId = leerIdInforme(req, res);
  if (informeId === null) return res;
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!TIPOS_ASIGNABLES.includes(body.tipo as TipoCongregacionInforme)) {
    return responderError(res, 400, "TIPO_INVALIDO", "El tipo debe ser PAIS, CONGREGACION o CAMPO.");
  }
  const unidadId = leerEnteroPositivo(body.congregacion_id);
  if (unidadId === null) {
    return responderError(res, 400, "CONGREGACION_INVALIDA", "congregacion_id debe ser un entero positivo.");
  }

  try {
    const informe = await asignarUnidadInforme({
      informeId,
      tipo: body.tipo as TipoCongregacionInforme,
      unidadId,
      usuarioId: await usuarioDeLaSesion(req),
    });
    return res.json({ ok: true, informe });
  } catch (error) {
    return manejarError(res, error, "asignar la congregación del informe");
  }
};

/** PUT /api/conciliacion-informes/:id/no-atribuible */
export const marcarNoAtribuible = async (req: CustomRequest, res: Response) => {
  const informeId = leerIdInforme(req, res);
  if (informeId === null) return res;
  try {
    const informe = await marcarInformeNoAtribuible({ informeId, usuarioId: await usuarioDeLaSesion(req) });
    return res.json({ ok: true, informe });
  } catch (error) {
    return manejarError(res, error, "marcar el informe como no atribuible");
  }
};

/** PUT /api/conciliacion-informes/:id/pendiente */
export const revertirConciliacion = async (req: CustomRequest, res: Response) => {
  const informeId = leerIdInforme(req, res);
  if (informeId === null) return res;
  try {
    const informe = await revertirConciliacionInforme({ informeId, usuarioId: await usuarioDeLaSesion(req) });
    return res.json({ ok: true, informe });
  } catch (error) {
    return manejarError(res, error, "devolver el informe a pendiente");
  }
};
