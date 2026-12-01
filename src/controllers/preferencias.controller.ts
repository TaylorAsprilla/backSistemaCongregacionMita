import { Response } from "express";
import { CustomRequest } from "../middlewares/validar-jwt";
import { IDIOMAS_SOPORTADOS, normalizarIdioma } from "../config/idiomas.config";
import { obtenerContextoAutorizacion } from "../services/autorizacion/permisos";
import {
  IdiomaNoDisponibleError,
  guardarIdiomaPreferido,
  leerIdiomaPreferido,
} from "../services/preferenciasUsuario";

/**
 * GET /api/preferencias/idioma — idioma guardado en el perfil del usuario de la sesión.
 * null = sin preferencia. Las sesiones QR y de congregación no tienen perfil: siempre null.
 */
export const obtenerIdiomaPreferido = async (req: CustomRequest, res: Response) => {
  try {
    const contexto = await obtenerContextoAutorizacion(req);
    if (!contexto.esUsuario) {
      return res.json({ ok: true, idioma: null });
    }
    return res.json({ ok: true, idioma: await leerIdiomaPreferido(contexto.usuarioId) });
  } catch (error) {
    console.error("[IDIOMA] Error al consultar el idioma preferido:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "No fue posible consultar el idioma preferido." });
  }
};

/**
 * PUT /api/preferencias/idioma  { idioma: "en" | null }
 * Guarda el idioma en el perfil del usuario de la sesión; null borra la preferencia.
 * El usuario sale siempre de la sesión, nunca del cuerpo ni de la URL.
 */
export const actualizarIdiomaPreferido = async (req: CustomRequest, res: Response) => {
  try {
    const contexto = await obtenerContextoAutorizacion(req);
    if (!contexto.esUsuario) {
      return res.status(403).json({
        ok: false,
        code: "SIN_PERMISO",
        msg: "Esta sesión no tiene un perfil donde guardar el idioma.",
      });
    }

    const recibido = req.body?.idioma;
    const idioma = recibido === null ? null : normalizarIdioma(recibido);
    if (recibido !== null && idioma === null) {
      return res.status(400).json({
        ok: false,
        code: "IDIOMA_NO_SOPORTADO",
        msg: `El idioma no está soportado. Idiomas disponibles: ${IDIOMAS_SOPORTADOS.join(", ")}.`,
      });
    }

    await guardarIdiomaPreferido(contexto.usuarioId, idioma);
    return res.json({ ok: true, idioma });
  } catch (error) {
    if (error instanceof IdiomaNoDisponibleError) {
      return res.status(503).json({
        ok: false,
        code: error.code,
        msg: "La preferencia de idioma todavía no se puede guardar. Intente más tarde.",
      });
    }
    console.error("[IDIOMA] Error al guardar el idioma preferido:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "No fue posible guardar el idioma preferido." });
  }
};
