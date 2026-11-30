import { Router } from "express";
import validarJWT from "../middlewares/validar-jwt";
import {
  emailBienvenidaObreroACongregacion,
  enviarEmailBienvenida,
} from "../controllers/email.controller";

import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

router.post("/:id", validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES), enviarEmailBienvenida);

router.post(
  "/asignarCongregacion/:id/:idCongreacion",
  validarJWT,
  exigirPermisos(GRUPO.JERARQUIA),
  emailBienvenidaObreroACongregacion
);

export default router;
