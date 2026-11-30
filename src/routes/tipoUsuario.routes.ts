/* 
  Path: '/api/tipousuario'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarTipoUsuario,
  crearTipoUsuario,
  eliminarTipoUsuario,
  getTipoUsuario,
  getUnTipoUsuario,
} from "../controllers/tipoUsuario.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_CENSO));

router.get("/", validarJWT, getTipoUsuario);
router.get("/:id", validarJWT, getUnTipoUsuario);
router.post(
  "/",
  [
    check("tipo", "El tipo de usuario es obligatorio ").not().isEmpty(),

    validarCampos,
    validarJWT,
  ],
  crearTipoUsuario
);
router.put(
  "/:id",
  [
    check("tipo", "El tipo de usuario es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarTipoUsuario
);
router.delete("/:id", validarJWT, eliminarTipoUsuario);

export default router;
