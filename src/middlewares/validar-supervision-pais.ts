import { NextFunction, Response } from "express";
import { CustomRequest } from "./validar-jwt";
import { obtenerContextoObreroPais } from "../services/supervisionPais.authorization";

const validarSupervisionPais = async (
  req: CustomRequest,
  res: Response,
  next: NextFunction,
) => {
  if (!req.id) {
    return res.status(401).json({ ok: false, msg: "Usuario no autenticado." });
  }

  try {
    const contexto = await obtenerContextoObreroPais(req.id);
    if (!contexto) {
      return res.status(403).json({
        ok: false,
        msg: "No tiene permiso para acceder a la supervisión del país.",
      });
    }
    if (!contexto.paises.length) {
      return res.status(403).json({
        ok: false,
        msg: "Se requiere al menos un país activo asignado para usar esta supervisión.",
      });
    }

    // Con varios países, el controlador elige el solicitado (`pais_id`, si es suyo) o el primero
    // en orden alfabético. Con uno solo, todo funciona como siempre.
    req.paisesSupervisionIds = [...contexto.paises];
    if (contexto.paises.length === 1) req.paisSupervisionId = contexto.paises[0];
    return next();
  } catch (error) {
    console.error("[SUPERVISION-PAIS] Error validando el alcance del usuario:", error);
    return res.status(500).json({
      ok: false,
      msg: "No fue posible validar el país asignado.",
    });
  }
};

export default validarSupervisionPais;
