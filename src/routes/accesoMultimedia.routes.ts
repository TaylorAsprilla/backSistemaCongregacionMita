/* 
  Path: '/api/accesomultimedia'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  crearAccesoCongregacionMultimedia,
  crearAccesoMultimedia,
} from "../controllers/accesoMultimedia.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import {
  eliminarSolicitudMultimediaDeUnUsuario,
  obtenerSolicitudPorUsuario,
} from "../controllers/solicitudMultimedia.controller";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";
import {
  exigirAmbitoSobreSolicitante,
  exigirAmbitoSobreSolicitud,
} from "../services/autorizacion/multimedia";

const router = Router();

// ¿Tiene ya una solicitud este feligrés? Cada uno consulta la suya; la de otro, dentro del ámbito.
router.get(
  "/usuario",
  validarJWT,
  exigirAmbitoSobreSolicitante((req) => req.query.usuario_id, { permiteASiMismo: true }),
  obtenerSolicitudPorUsuario,
);

router.post(
  "/",
  [
    check("login", "Diligencia el Login del usuario ").not().isEmpty(),
    check("password", "Diligencia la contraseña del usuario").not().isEmpty(),
    check("solicitud_id", "El ID de la solicitud es obligatorio")
      .not()
      .isEmpty(),
    check("tiempoAprobacion", "Selecciona el tiempo de aprobación")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
    exigirPermisos(GRUPO.APROBACION_MULTIMEDIA),
    exigirAmbitoSobreSolicitud((req) => req.body?.solicitud_id),
  ],
  crearAccesoMultimedia
);

router.post(
  "/congregacion",
  [
    check("email", "El email de la congregación es obligatorio")
      .not()
      .isEmpty()
      .isEmail(),
    check("password", "La contraseña es obligatoria").not().isEmpty(),
    check("idCongregacion", "El ID de la congregación es obligatorio")
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
    exigirPermisos(GRUPO.JERARQUIA, GRUPO.ADMIN_MULTIMEDIA),
  ],
  crearAccesoCongregacionMultimedia
);

router.delete(
  "/usuario",
  validarJWT,
  exigirPermisos(GRUPO.APROBACION_MULTIMEDIA, GRUPO.REGISTRO_SOLICITUD),
  exigirAmbitoSobreSolicitante((req) => req.query.usuario_id),
  eliminarSolicitudMultimediaDeUnUsuario,
); // Eliminar una solicitud específica

export default router;
