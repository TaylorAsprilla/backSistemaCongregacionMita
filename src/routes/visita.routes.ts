/* 
  Path: '/api/visita'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarVisita,
  crearVisita,
  eliminarVisita,
  getUnaVisita,
  getVisitas,
  getVisitasPorInforme,
} from "../controllers/visita.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import { cargarInformeIdDesdeQuery } from "../helpers/informe-autorizado";
import bloquearLecturaGlobalInforme from "../middlewares/bloquear-lectura-global-informe";
import Visita from "../models/visita.model";
import {
  bloquearInformeCerradoEnCreacion,
  bloquearInformeCerradoEnEdicion,
} from "../middlewares/bloquear-informe-cerrado";

import {
  autorizarEscrituraDeRegistro,
  autorizarEscrituraEnInforme,
  autorizarLecturaDeRegistro,
} from "../middlewares/autorizar-seccion-informe";

const router = Router();

router.get(
  "/informe/visitas",
  validarJWT,
  cargarInformeIdDesdeQuery,
  getVisitasPorInforme,
);
router.get("/informe/:informeId", validarJWT, getVisitasPorInforme);
router.get("/", validarJWT, bloquearLecturaGlobalInforme, getVisitas);
router.get("/:id", validarJWT, autorizarLecturaDeRegistro(Visita), getUnaVisita);
router.post(
  "/",
  [
    check("mes", "El mes de la visita es obligatorio").not().isEmpty(),
    check("referidasOots", "Las situaciones referidas a OOTS es obligatorio")
      .not()
      .isEmpty(),
    check("visitasHogares", "El número de visitas a hogares es obligatorio")
      .not()
      .isEmpty(),
    check("visitaHospital", "El número de visitas a hospitales es obligatorio")
      .not()
      .isEmpty(),
    check("informe_id", "Debe selecionar el informe de la actividad")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  autorizarEscrituraEnInforme(),
  bloquearInformeCerradoEnCreacion(),
  crearVisita,
);
router.put("/:id", validarJWT, autorizarEscrituraDeRegistro(Visita), bloquearInformeCerradoEnEdicion(Visita), actualizarVisita);
router.delete("/:id", validarJWT, autorizarEscrituraDeRegistro(Visita), bloquearInformeCerradoEnEdicion(Visita), eliminarVisita);

export default router;
