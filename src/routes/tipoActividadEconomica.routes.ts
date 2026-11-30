/* 
  Path: '/api/tipoActividadEconomica'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  crearTipoActividadEconomica,
  eliminarTipoActividadEconomica,
  getTipoActividadEconomica,
  actualizarTipoActividadEconomica,
} from "../controllers/tipoActividadEconomica.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_INFORME));

router.get("/", validarJWT, getTipoActividadEconomica);

router.post(
  "/",
  [
    check("nombre", "El nombre de la actividad económica es obligatorio")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearTipoActividadEconomica,
);

router.put(
  "/:id",
  [
    check("nombre", "El nombre de la actividad económica es obligatorio")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarTipoActividadEconomica,
);

router.delete("/:id", validarJWT, eliminarTipoActividadEconomica);

export default router;
