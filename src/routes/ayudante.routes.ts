import { Router } from "express";
import validarJWT from "../middlewares/validar-jwt";
import { getUsuariosRegistradosPorElUsuario } from "../controllers/ayudante.controller";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

router.get(
  "/",
  validarJWT,
  exigirPermisos(GRUPO.GESTION_FELIGRESES),
  getUsuariosRegistradosPorElUsuario,
);

export default router;
