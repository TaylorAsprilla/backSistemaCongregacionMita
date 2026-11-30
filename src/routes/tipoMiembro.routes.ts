/* 
  Path: '/api/tipomiembro'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  activarTipoMiembro,
  actualizarTipoMiembro,
  crearTipoMiembro,
  eliminarTipoMiembro,
  getTipoMiembro,
  getUnTipoMiembro,
} from "../controllers/tipoMiembro.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_CENSO));

router.get("/", validarJWT, getTipoMiembro);
router.get("/:id", validarJWT, getUnTipoMiembro);
router.post(
  "/",
  [
    check("miembro", "El nombre del tipo de miembro es obligatorio")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearTipoMiembro
);
router.put(
  "/:id",
  [
    check("miembro", "El nombre del tipo de miembro es obligatorio")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarTipoMiembro
);
router.delete("/:id", validarJWT, eliminarTipoMiembro);
router.put("/activar/:id", validarJWT, activarTipoMiembro);

export default router;
