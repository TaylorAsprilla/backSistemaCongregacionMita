import { Router } from "express";
import {
  crearGrupoGemelos,
  obtenerGruposGemelos,
  obtenerGrupoPorId,
  agregarUsuarioAGrupo,
  eliminarGrupoGemelos,
  CrearGrupoConUsuarios,
} from "../controllers/grupoGemelos.controller";

import validarJWT from "../middlewares/validar-jwt";
import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// Todo el módulo exige sesión y el permiso del menú "Grupo de gemelos".
router.use(validarJWT, exigirPermisos(GRUPO.GRUPO_GEMELOS));

// Crear un nuevo grupo de gemelos
router.post("/crear-grupo-usuarios", CrearGrupoConUsuarios);

// Crear un nuevo grupo de gemelos
router.post("/nuevo-grupo", crearGrupoGemelos);

// Obtener todos los grupos
router.get("/", obtenerGruposGemelos);

// Obtener un grupo por ID
router.get("/:id", obtenerGrupoPorId);

// Agregar un usuario a un grupo existente
router.post("/agregar-usuario", agregarUsuarioAGrupo);

// Eliminar un grupo
router.delete("/grupo-gemelos/:id", eliminarGrupoGemelos);

export default router;
