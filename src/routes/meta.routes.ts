/* 
  Path: '/api/meta'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  actualizarMeta,
  crearMeta,
  eliminarMeta,
  getMeta,
  getMetas,
  getMetasPorInforme,
  getMetasPendientesPorInforme,
  getMetasPendientesPorUsuario,
  copiarMetaANuevoInforme,
  marcarMetaComoCumplida,
} from "../controllers/meta.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import { cargarInformeIdDesdeQuery } from "../helpers/informe-autorizado";
import bloquearLecturaGlobalInforme from "../middlewares/bloquear-lectura-global-informe";
import Meta from "../models/meta.model";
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

router.get("/", validarJWT, bloquearLecturaGlobalInforme, getMetas);
router.get("/:id", validarJWT, autorizarLecturaDeRegistro(Meta), getMeta);

// Nuevas rutas para seguimiento de metas
router.get(
  "/informe/metas",
  validarJWT,
  cargarInformeIdDesdeQuery,
  getMetasPorInforme,
);
router.get(
  "/informe/:informeId/pendientes",
  validarJWT,
  getMetasPendientesPorInforme,
);
router.get("/informe/:informeId", validarJWT, getMetasPorInforme);
router.get(
  "/pendientes/usuario/:usuarioId",
  validarJWT,
  bloquearLecturaGlobalInforme,
  getMetasPendientesPorUsuario,
);

router.post(
  "/",
  [
    check("meta", "Debe describir la meta").not().isEmpty(),
    check("fecha", "La fecha de la meta es obligatoria").not().isEmpty(),
    check("informe_id", "Debe selecionar el informe de la actividad")
      .not()
      .isEmpty(),
    check("tipoStatus_id", "Debe selecionar el tipo de status").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  autorizarEscrituraEnInforme(),
  bloquearInformeCerradoEnCreacion(),
  crearMeta,
);

router.post(
  "/copiar",
  [
    check(
      "meta_id_original",
      "El ID de la meta original es obligatorio",
    ).isNumeric(),
    check(
      "nuevo_informe_id",
      "El ID del nuevo informe es obligatorio",
    ).isNumeric(),
    validarCampos,
    validarJWT,
  ],
  autorizarEscrituraEnInforme("nuevo_informe_id"),
  bloquearInformeCerradoEnCreacion("nuevo_informe_id"),
  copiarMetaANuevoInforme,
);

router.put("/:id", validarJWT, autorizarEscrituraDeRegistro(Meta), bloquearInformeCerradoEnEdicion(Meta), actualizarMeta);

router.put(
  "/:id/cumplir",
  validarJWT,
  autorizarEscrituraDeRegistro(Meta), bloquearInformeCerradoEnEdicion(Meta),
  marcarMetaComoCumplida,
);

router.delete("/:id", validarJWT, autorizarEscrituraDeRegistro(Meta), bloquearInformeCerradoEnEdicion(Meta), eliminarMeta);

export default router;
