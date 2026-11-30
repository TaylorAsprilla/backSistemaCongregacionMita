import { Router } from "express";
import { getObreros } from "../controllers/obrero.controller";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Listado de obreros: lo usan las pantallas de países, congregaciones, campos y permisos.
router.get(
  "/",
  validarJWT,
  exigirPermisos(GRUPO.JERARQUIA, GRUPO.GESTION_PERMISOS),
  getObreros,
);

export default router;
