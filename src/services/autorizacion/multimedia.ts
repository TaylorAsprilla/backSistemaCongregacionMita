/**
 * Autorización sobre las solicitudes de acceso multimedia.
 *
 * - La administración de multimedia (ADMINISTRADOR, ADMINISTRADOR MULTIMEDIA) gestiona
 *   todas las solicitudes.
 * - El resto de aprobadores solo gestiona las de los feligreses de las unidades que tiene
 *   a cargo, y nunca la suya propia.
 * - La identidad de quien aprobó solo se entrega al permiso exacto ADMINISTRADOR (mismo
 *   criterio que la exportación completa de auditoría).
 * - Los datos de salud los sigue viendo quien gestiona la solicitud, porque los necesita
 *   para decidir; lo que se cierra es que cualquier sesión pudiera listarlos.
 */
import { NextFunction, Response } from "express";
import { QueryTypes } from "sequelize";
import db from "../../database/connection";
import type { CustomRequest } from "../../middlewares/validar-jwt";
import { obtenerAmbitoCenso, usuarioEnAmbito } from "./ambito";
import { GRUPO, obtenerContextoAutorizacion, PERMISO, tieneAlgunPermiso } from "./permisos";

export const esAdministracionMultimedia = async (req: CustomRequest): Promise<boolean> =>
  tieneAlgunPermiso(await obtenerContextoAutorizacion(req), GRUPO.ADMIN_MULTIMEDIA);

/** Solo el permiso exacto ADMINISTRADOR ve quién aprobó. */
export const puedeVerDatosDeAuditoriaMultimedia = async (req: CustomRequest): Promise<boolean> =>
  tieneAlgunPermiso(await obtenerContextoAutorizacion(req), [PERMISO.ADMINISTRADOR]);

export const puedeGestionarSolicitudDe = async (
  req: CustomRequest,
  usuarioSolicitanteId: number,
): Promise<boolean> => {
  if (await esAdministracionMultimedia(req)) return true;
  const ambito = await obtenerAmbitoCenso(req);
  if (!ambito.usuarioId || ambito.usuarioId === Number(usuarioSolicitanteId)) return false;
  return usuarioEnAmbito(ambito, Number(usuarioSolicitanteId));
};

/** Responde 403 y devuelve false cuando la solicitud queda fuera del ámbito. */
export const autorizarSobreSolicitudDe = async (
  req: CustomRequest,
  res: Response,
  usuarioSolicitanteId: number,
): Promise<boolean> => {
  if (await puedeGestionarSolicitudDe(req, usuarioSolicitanteId)) return true;
  res.status(403).json({
    ok: false,
    code: "FUERA_DE_AMBITO",
    msg: "No tiene permisos sobre esta solicitud.",
  });
  return false;
};

type LectorDeId = (req: CustomRequest) => unknown;

const responderErrorDeValidacion = (res: Response, error: unknown) => {
  console.error("[AUTH] Error validando el ámbito de la solicitud:", (error as Error)?.message);
  return res.status(500).json({ ok: false, msg: "No fue posible validar los permisos." });
};

/**
 * Middleware: la solicitud indicada debe pertenecer a un feligrés del ámbito de quien
 * hace la petición. Si la solicitud no existe se deja pasar: el controlador responde 404.
 */
export const exigirAmbitoSobreSolicitud =
  (leerSolicitudId: LectorDeId) => async (req: CustomRequest, res: Response, next: NextFunction) => {
    try {
      const solicitudId = Number(leerSolicitudId(req));
      if (!Number.isInteger(solicitudId) || solicitudId <= 0) {
        return res.status(400).json({ ok: false, msg: "El id de la solicitud no es válido." });
      }
      const [fila] = await db.query<{ usuario_id: number }>(
        "SELECT usuario_id FROM solicitudMultimedia WHERE id = :solicitudId",
        { replacements: { solicitudId }, type: QueryTypes.SELECT },
      );
      if (!fila) return next();
      if (!(await autorizarSobreSolicitudDe(req, res, Number(fila.usuario_id)))) return;
      return next();
    } catch (error) {
      return responderErrorDeValidacion(res, error);
    }
  };

/**
 * Middleware: el feligrés indicado (el solicitante) debe estar en el ámbito de quien hace
 * la petición. Con `permiteASiMismo`, cada usuario puede consultar lo suyo.
 */
export const exigirAmbitoSobreSolicitante =
  (leerUsuarioId: LectorDeId, opciones: { permiteASiMismo?: boolean } = {}) =>
  async (req: CustomRequest, res: Response, next: NextFunction) => {
    try {
      const usuarioId = Number(leerUsuarioId(req));
      if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
        return res.status(400).json({ ok: false, msg: "El número Mita no es válido." });
      }
      if (opciones.permiteASiMismo && usuarioId === Number(req.id)) {
        const contexto = await obtenerContextoAutorizacion(req);
        if (contexto.esUsuario) return next();
      }
      if (!(await autorizarSobreSolicitudDe(req, res, usuarioId))) return;
      return next();
    } catch (error) {
      return responderErrorDeValidacion(res, error);
    }
  };
