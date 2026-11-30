/* 
  Path: '/api/divisa'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarDivisa,
  crearDivisa,
  getDivisa,
} from "../controllers/divisa.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.JERARQUIA));

router.get("/", validarJWT, getDivisa);
router.post(
  "/",
  [
    check("divisa", "El nombre de la divisa es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearDivisa
);
router.put("/:id", validarJWT, actualizarDivisa);

export default router;
