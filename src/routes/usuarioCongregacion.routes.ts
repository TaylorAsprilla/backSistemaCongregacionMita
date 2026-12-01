import { Router } from "express";
import validarJWT from "../middlewares/validar-jwt";
import {
  getUsuariosPorCampo,
  getUsuariosPorCongregacion,
  getUsuariosPorPais,
} from "../controllers/usuarioCongregacion.controller";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Censo por unidad: el ámbito se toma de la sesión en el controlador.
router.use(validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES));

router.get("/pais", validarJWT, getUsuariosPorPais);
router.get("/congregacion", validarJWT, getUsuariosPorCongregacion);
router.get("/campo", validarJWT, getUsuariosPorCampo);

export default router;
