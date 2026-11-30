/* 
  Path: '/api/actividadEconomica'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarActividadEconomica,
  crearActividadEconomica,
  getActividadEconomica,
  getActividadEconomicaPorInforme,
  getUnaActividadEconomica,
  eliminarActividadEconomica,
} from "../controllers/actividadEconomica.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import { cargarInformeIdDesdeQuery } from "../helpers/informe-autorizado";
import bloquearLecturaGlobalInforme from "../middlewares/bloquear-lectura-global-informe";
import ActividadEconomica from "../models/actividadEconomica.model";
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
  "/informe/actividades-economicas",
  validarJWT,
  cargarInformeIdDesdeQuery,
  getActividadEconomicaPorInforme,
);
router.get("/informe/:informeId", validarJWT, getActividadEconomicaPorInforme);
router.get("/", validarJWT, bloquearLecturaGlobalInforme, getActividadEconomica);

router.get("/:id", validarJWT, autorizarLecturaDeRegistro(ActividadEconomica), getUnaActividadEconomica);

router.post(
  "/",
  [
    check("fecha", "La fecha de la actividad económica es obligatoria")
      .not()
      .isEmpty(),
    check(
      "asistencia",
      "La asistencia de la actividad económica es obligatoria",
    )
      .not()
      .isEmpty(),
    check("informe_id", "Debe selecionar el informe de la actividad")
      .not()
      .isEmpty(),
    check(
      "tipoActividadEconomica_id",
      "Debe selecionar el tipo de actividad económica",
    )
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
  ],
  autorizarEscrituraEnInforme(),
  bloquearInformeCerradoEnCreacion(),
  crearActividadEconomica,
);

router.put(
  "/:id",
  validarJWT,
  autorizarEscrituraDeRegistro(ActividadEconomica), bloquearInformeCerradoEnEdicion(ActividadEconomica),
  actualizarActividadEconomica,
);

router.delete(
  "/:id",
  validarJWT,
  autorizarEscrituraDeRegistro(ActividadEconomica), bloquearInformeCerradoEnEdicion(ActividadEconomica),
  eliminarActividadEconomica,
);

export default router;
