import { Router } from "express";
import { check } from "express-validator";
import {
  activarEstadoCivil,
  actualizarEstadoCivil,
  crearEstadoCivil,
  eliminarEstadoCivil,
  getAllEstadoCivil,
  getUnEstadoCivil,
} from "../controllers/estadoCivil.controller";
import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_CENSO));

router.get("/", validarJWT, getAllEstadoCivil);
router.get("/:id", validarJWT, getUnEstadoCivil);
router.post(
  "/",
  [
    check("estadoCivil", "El nombre es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearEstadoCivil
);
router.put(
  "/:id",
  [
    check("estadoCivil", "El nombre es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarEstadoCivil
);
router.put("/activar/:id", validarJWT, activarEstadoCivil);
router.delete("/:id", validarJWT, eliminarEstadoCivil);

export default router;
