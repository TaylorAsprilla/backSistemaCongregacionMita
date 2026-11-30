/* 
  Path: '/api/tipoActividad'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  crearTipoActividad,
  eliminarTipoActividad,
  getTipoActividad,
  actualizarTipoActividad,
} from "../controllers/tipoActividad.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_INFORME));

router.get("/", validarJWT, getTipoActividad);
router.post(
  "/",
  [
    check("nombre", "El nombre de la actividad es obligatorio ")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearTipoActividad,
);
router.put(
  "/:id",
  [
    check("nombre", "El nombre de la actividad es obligatorio ")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarTipoActividad,
);
router.delete("/:id", validarJWT, eliminarTipoActividad);

export default router;
