/* 
  Path: '/api/razonsolicitud'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  activarRazonSolicitud,
  actualizarRazonSolicitud,
  crearUnaRazonSolicitud,
  eliminarRazonSolicitud,
  getRazonSolitudes,
  getUnaRazonSolicitud,
} from "../controllers/razonSolicitud.controller";
import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.CATALOGOS_MULTIMEDIA));

router.get("/", getRazonSolitudes);
router.get("/:id", getUnaRazonSolicitud);
router.post(
  "/",
  [
    check("solicitud", "El nombre es obligatorio").not().isEmpty(),

    validarCampos,
    validarJWT,
  ],
  crearUnaRazonSolicitud
);
router.put("/:id", validarJWT, actualizarRazonSolicitud);
router.delete("/:id", validarJWT, eliminarRazonSolicitud);
router.put("/activar/:id", validarJWT, activarRazonSolicitud);

export default router;
