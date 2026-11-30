/* 
  Path: '/api/evento'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  activarLinkEvento,
  actualizarLinkEvento,
  agregarALaBiblioteca,
  crearLinkEvento,
  eliminarDeLaBiblioteca,
  eliminarLinkEvento,
  getLinkEventos,
  getUltimoEvento,
  getUnLinkEvento,
} from "../controllers/linkEvento.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";

import { exigirPermisosParaEscritura, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Lectura para cualquier sesión válida; crear, editar o eliminar exige permiso.
router.use(exigirPermisosParaEscritura(GRUPO.ADMIN_MULTIMEDIA));

router.get("/", validarJWT, getLinkEventos);
router.get("/:id", validarJWT, getUnLinkEvento);
router.get("/link/servicio", validarJWT, getUltimoEvento);
router.post(
  "/",
  [
    check("link", "El link es obligatorio").not().isEmpty(),
    check("fecha", "La fecha del evento es obligatoria").not().isEmpty(),
    check("titulo", "El título del evento es obligatorio").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  crearLinkEvento,
);
router.put("/:id", validarJWT, actualizarLinkEvento);
router.put("/activar/:id", validarJWT, activarLinkEvento);
router.put("/agregarbiblioteca/:id", validarJWT, agregarALaBiblioteca);
router.put("/eliminarDeBiblioteca/:id", validarJWT, eliminarDeLaBiblioteca);
router.delete("/:id", validarJWT, eliminarLinkEvento);

export default router;
