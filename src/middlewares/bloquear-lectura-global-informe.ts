import { NextFunction, Response } from "express";
import { CustomRequest } from "./validar-jwt";
import {
  obtenerContextoAutorizacion,
  PERMISO,
  tieneAlgunPermiso,
} from "../services/autorizacion/permisos";

/**
 * Protege los listados que no se piden por informe (todos los diezmos, todas las metas…)
 * y los pendientes por usuario.
 *
 * Antes solo se bloqueaba al Obrero País y cualquier otra sesión veía los datos de todas
 * las congregaciones. Ahora es una lista de permitidos:
 * - ADMINISTRADOR: sin restricción.
 * - Rutas con `:usuarioId`: cada usuario consulta lo suyo.
 * - El resto: 403. Los datos de un informe se consultan por informe autorizado.
 */
const bloquearLecturaGlobalInforme = async (
  req: CustomRequest,
  res: Response,
  next: NextFunction,
) => {
  if (!req.id) {
    return res.status(401).json({ ok: false, msg: "Usuario no autenticado." });
  }

  try {
    const contexto = await obtenerContextoAutorizacion(req);
    if (tieneAlgunPermiso(contexto, [PERMISO.ADMINISTRADOR])) return next();

    const usuarioIdSolicitado = Number(req.params?.usuarioId);
    if (contexto.esUsuario && usuarioIdSolicitado > 0 && usuarioIdSolicitado === contexto.usuarioId) {
      return next();
    }

    return res.status(403).json({
      ok: false,
      code: "FUERA_DE_AMBITO",
      msg: "Consulte los datos mediante el informe autorizado.",
    });
  } catch (error) {
    console.error("[INFORME_AUTH] Error validando acceso a informes:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "No fue posible validar el acceso al informe.",
    });
  }
};

export default bloquearLecturaGlobalInforme;
