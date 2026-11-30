/* 
  Path: '/api/todo/:busquedas'
*/

import { Router } from "express";
import { getTodo } from "../controllers/busqueda.controller";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// La búsqueda recorre todo el censo: solo para quien tiene ámbito global.
router.get("/:busqueda", validarJWT, exigirPermisos(GRUPO.CENSO_GLOBAL), getTodo);

export default router;
