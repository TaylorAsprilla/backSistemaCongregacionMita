/* 
  Path: '/api/rolcasa'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  activarRolCasa,
  actualizarRolCasa,
  crearRolCasa,
  eliminarRolCasa,
  getRolCasa,
} from "../controllers/rolCasa.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_CENSO));

router.get("/", validarJWT, getRolCasa);
router.post(
  "/",
  [
    check("rolCasa", "El nombre es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearRolCasa
);
router.put(
  "/:id",
  [
    check("rolCasa", "El nombre es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarRolCasa
);

router.put("/activar/:id", validarJWT, activarRolCasa);
router.delete("/:id", validarJWT, eliminarRolCasa);

export default router;
