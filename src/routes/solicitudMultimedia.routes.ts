/* 
  Path: '/api/solicitudmultimedia'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  activarSolicitudMultimedia,
  actualizarSolicitudMultimedia,
  buscarCorreoElectronico,
  crearSolicitudMultimedia,
  getSolicitudesMultimedia,
  getUnaSolicitudMultimedia,
  obtenerUsuariosConSolicitudesPorCongregacion,
  validarEmail,
} from "../controllers/solicitudMultimedia.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import {
  denegarSolicitudMultimedia,
  eliminarSolicitudMultimedia,
} from "../controllers/accesoMultimedia.controller";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";
import { exigirAmbitoSobreSolicitud } from "../services/autorizacion/multimedia";

const router = Router();

// Quienes aprueban, rechazan o registran solicitudes. El ámbito se comprueba por solicitud.
const gestionDeSolicitudes = exigirPermisos(GRUPO.APROBACION_MULTIMEDIA);
const consultaDeSolicitudes = exigirPermisos(GRUPO.APROBACION_MULTIMEDIA, GRUPO.REGISTRO_SOLICITUD);
const ambitoPorId = exigirAmbitoSobreSolicitud((req) => req.params.id);

// Rutas específicas
router.get(
  "/pendientes",
  validarJWT,
  gestionDeSolicitudes,
  obtenerUsuariosConSolicitudesPorCongregacion
);
router.get("/buscarcorreo/:email", buscarCorreoElectronico);
router.put("/validaremail/:id", validarEmail);
router.put("/activar/:id", validarJWT, gestionDeSolicitudes, ambitoPorId, activarSolicitudMultimedia);
router.post(
  "/denegarSolicitud",
  [
    check("solicitud_id", "El Id de la solicitud es obligatoria")
      .not()
      .isEmpty(),
    check(
      "motivoDeNegacion",
      "El motivo de negacion de la solicitud es obligatoria"
    )
      .not()
      .isEmpty(),
    validarCampos,
    validarJWT,
    gestionDeSolicitudes,
    exigirAmbitoSobreSolicitud((req) => req.body?.solicitud_id),
  ],
  denegarSolicitudMultimedia
);

// Rutas principales
// Listado global: solo la administración de multimedia.
router.get("/", validarJWT, exigirPermisos(GRUPO.ADMIN_MULTIMEDIA), getSolicitudesMultimedia);
router.get("/:id", validarJWT, consultaDeSolicitudes, ambitoPorId, getUnaSolicitudMultimedia);
router.post(
  "/",
  [
    check("razonSolicitud_id", "Seleccione la razón de la solicitud")
      .not()
      .isEmpty(),
    validarCampos,
  ],
  crearSolicitudMultimedia // Crear una nueva solicitud
);
router.put("/:id", validarJWT, gestionDeSolicitudes, ambitoPorId, actualizarSolicitudMultimedia); // Actualizar una solicitud específica
router.delete("/:id", validarJWT, gestionDeSolicitudes, ambitoPorId, eliminarSolicitudMultimedia); // Eliminar una solicitud específica

export default router;
