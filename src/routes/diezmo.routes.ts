/* 
  Path: '/api/contabilidad'
*/

import { Router } from "express";
import { check } from "express-validator";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import { cargarInformeIdDesdeQuery } from "../helpers/informe-autorizado";
import bloquearLecturaGlobalInforme from "../middlewares/bloquear-lectura-global-informe";
import {
  actualizarDiezmo,
  crearDiezmo,
  eliminarDiezmo,
  getDiezmos,
  getDiezmosPorInforme,
  getUnDiezmo,
} from "../controllers/diezmoscontroller";
import Diezmos from "../models/diezmos.model";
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
  "/informe/diezmos",
  validarJWT,
  cargarInformeIdDesdeQuery,
  getDiezmosPorInforme,
);
router.get("/informe/:informeId", validarJWT, getDiezmosPorInforme);
router.get("/", validarJWT, bloquearLecturaGlobalInforme, getDiezmos);
router.get("/:id", validarJWT, autorizarLecturaDeRegistro(Diezmos), getUnDiezmo);
router.post(
  "/",
  [
    check(
      "sobresRestrictos",
      "La cantidad de sobres restrictos es obligatorio ",
    )
      .not()
      .isEmpty(),
    check(
      "sobresNoRestrictos",
      "La cantidad de sobres no restrictos es obligatorio ",
    )
      .not()
      .isEmpty(),
    check("restrictos", "La cantidad de diezmos restrictos es obligatorio")
      .not()
      .isEmpty(),
    check("noRestrictos", "La cantidad de diezmos no restrictos es obligatorio")
      .not()
      .isEmpty(),
    check("informe_id", "Debe selecionar el id del informe").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  autorizarEscrituraEnInforme(),
  bloquearInformeCerradoEnCreacion(),
  crearDiezmo,
);
router.put("/:id", validarJWT, autorizarEscrituraDeRegistro(Diezmos), bloquearInformeCerradoEnEdicion(Diezmos), actualizarDiezmo);
router.delete("/:id", validarJWT, autorizarEscrituraDeRegistro(Diezmos), bloquearInformeCerradoEnEdicion(Diezmos), eliminarDiezmo);

export default router;
