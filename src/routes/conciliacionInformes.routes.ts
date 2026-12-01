/*
  Path: '/api/conciliacion-informes'
  Conciliación de informes trimestrales antiguos sin congregación identificada.
  Solo ADMINISTRADOR. El usuario que concilia sale siempre de la sesión.
  Ver docs/CONCILIACION-INFORMES.md.
*/
import { Router } from "express";
import validarJWT from "../middlewares/validar-jwt";
import { PERMISO, exigirPermisos } from "../services/autorizacion/permisos";
import {
  asignarConciliacion,
  listarConciliacion,
  marcarNoAtribuible,
  revertirConciliacion,
} from "../controllers/conciliacionInformes.controller";

const router = Router();

router.use(validarJWT, exigirPermisos(PERMISO.ADMINISTRADOR));

router.get("/", listarConciliacion);
// Las rutas fijas van antes que la que solo recibe :id.
router.put("/:id/no-atribuible", marcarNoAtribuible);
router.put("/:id/pendiente", revertirConciliacion);
router.put("/:id", asignarConciliacion);

export default router;
