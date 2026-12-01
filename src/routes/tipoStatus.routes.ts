/* 
  Path: '/api/tipostatus'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarTipoStatus,
  crearTipostatus,
  eliminarTipoStatus,
  getTipostatus,
} from "../controllers/tipoStatus.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_INFORME));

router.get("/", validarJWT, getTipostatus);
router.post(
  "/",
  [
    check("status", "El nombre del status es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearTipostatus
);
router.put("/:id", validarJWT, actualizarTipoStatus);
router.delete("/:id", validarJWT, eliminarTipoStatus);

export default router;
