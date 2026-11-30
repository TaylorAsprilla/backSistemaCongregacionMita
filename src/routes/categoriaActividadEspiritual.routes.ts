/* 
  Path: '/api/categoriaActividadEspiritual'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  getCategoriaActividadEspiritual,
  crearCategoriaActividadEspiritual,
  actualizarCategoriaActividadEspiritual,
  eliminarCategoriaActividadEspiritual,
} from "../controllers/categoriaActividadEspiritual.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_INFORME));

router.get("/", validarJWT, getCategoriaActividadEspiritual);

router.post(
  "/",
  [
    check("nombre", "El nombre de la categoría es obligatorio").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearCategoriaActividadEspiritual,
);

router.put(
  "/:id",
  [
    check("nombre", "El nombre de la categoría es obligatorio").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarCategoriaActividadEspiritual,
);

router.delete("/:id", validarJWT, eliminarCategoriaActividadEspiritual);

export default router;
