/* 
  Path: '/api/permiso'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarPermiso,
  crearPermiso,
  eliminarPermiso,
  getPermisos,
  getPermisoUsuario,
  getUnPermiso,
} from "../controllers/permiso.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, PERMISO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(PERMISO.ADMINISTRADOR));

router.get("/", validarJWT, getPermisos);
router.get("/:id", validarJWT, getUnPermiso);
// Cada usuario consulta sus propios permisos; los de otra persona, solo con permiso de gestión.
// Las sesiones QR y de congregación también la consultan al entrar: reciben una lista vacía.
router.get("/usuario/:id", validarJWT, getPermisoUsuario);
router.post(
  "/",
  [
    check("permiso", "El permiso es obligatorio ").not().isEmpty(),

    validarCampos,
    validarJWT,
  ],
  crearPermiso
);
router.put(
  "/:id",
  [
    check("permiso", "El permiso es obligatorio ").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  actualizarPermiso
);
router.put("/activar/:id", [validarCampos, validarJWT], actualizarPermiso);
router.delete("/:id", validarJWT, eliminarPermiso);

export default router;
