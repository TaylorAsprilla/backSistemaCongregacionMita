/*
  Path: '/api/preferencias'
  Preferencias del perfil. El usuario sale siempre de la sesión; no hay parámetros para operar sobre otro usuario.
*/
import { Router } from "express";
import validarJWT from "../middlewares/validar-jwt";
import { actualizarIdiomaPreferido, obtenerIdiomaPreferido } from "../controllers/preferencias.controller";

const router = Router();

router.use(validarJWT);

// El controlador distingue la sesión de usuario de las sesiones QR o de congregación.
router.get("/idioma", obtenerIdiomaPreferido);
router.put("/idioma", actualizarIdiomaPreferido);

export default router;
