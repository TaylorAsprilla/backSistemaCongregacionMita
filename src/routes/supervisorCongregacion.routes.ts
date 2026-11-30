/* 
  Path: '/api/supervisorcongregacion'
*/

import { Router } from "express";
import { getFeligreses } from "../controllers/supervisorCongregacion.controller";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

router.get("/:id", validarJWT, exigirPermisos(GRUPO.CENSO_GLOBAL), getFeligreses);

export default router;
