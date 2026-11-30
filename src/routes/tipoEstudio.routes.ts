/* 
  Path: '/api/tipoestudio'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  activarTipoEstudio,
  actualizarTipoEstudio,
  crearTipoEstudio,
  eliminarTipoEstudio,
  getTipoEstudio,
  getUnTipoEstudio,
} from "../controllers/tipoEstudio.controller";
import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_CENSO));

router.get("/", validarJWT, getTipoEstudio);
router.get("/:id", validarJWT, getUnTipoEstudio);
router.post(
  "/",
  [
    check("estudio", "El tipo de estudio es obligatorio ").not().isEmpty(),

    validarCampos,
    validarJWT,
  ],
  crearTipoEstudio
);
router.put(
  "/:id",
  [
    check("estudio", "El tipo de estudio es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarTipoEstudio
);
router.delete("/:id", validarJWT, eliminarTipoEstudio);
router.put("/activar/:id", validarJWT, activarTipoEstudio);

export default router;
