import { Router } from "express";
import { check } from "express-validator";
import {
  activarUsuario,
  actualizarPermisos,
  actualizarUsuario,
  crearUsuario,
  transferirUsuario,
  getTodosLosUsuarios,
  getUsuario,
  getResponsabilidadesObrero,
  getUsuarios,
  getUsuariosCompleto,
  eliminarUsuario,
  transcendioUsuario,
  buscarNumerosMitas,
  buscarPorNumeroDocumento,
  buscarPorNumeroMita,
  getAuditoriaDeUsuario,
} from "../controllers/usuario.controller";
import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import validarAdministracionQr from "../middlewares/validar-administracion-qr";
import {
  exigirPermisos,
  exigirSesionDeUsuario,
  GRUPO,
  PERMISO,
} from "../services/autorizacion/permisos";

const router = Router();

// ==========================================
// RUTAS GET - Consultas
// ==========================================
router.get("/", validarJWT, exigirPermisos(GRUPO.CENSO_GLOBAL), getUsuarios);
router.get("/todos", validarJWT, exigirPermisos(PERMISO.ADMINISTRADOR), getTodosLosUsuarios);
// Historial de acciones (quién, qué, cuándo, estados) sobre un feligrés: solo ADMINISTRADOR.
router.get("/:id/auditoria", validarJWT, exigirPermisos(PERMISO.ADMINISTRADOR), getAuditoriaDeUsuario);

// Ruta para obtener usuarios con TODA la información completa y todas las relaciones
router.get("/completo", validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES), getUsuariosCompleto);

// Búsqueda por número de documento o número Mita (query params)
router.get(
  "/buscar-documento",

  [
    check("numeroDocumento").custom((value, { req }) => {
      if (!req.query?.numeroDocumento && !req.query?.numeroMita) {
        throw new Error(
          "Debe proporcionar el número de documento o el número Mita",
        );
      }
      return true;
    }),
    check("paisId").custom((value, { req }) => {
      if (req.query?.paisId && isNaN(Number(req.query?.paisId))) {
        throw new Error("El ID del país debe ser un número válido");
      }
      return true;
    }),
  ],
  validarCampos,
  buscarPorNumeroDocumento,
);

router.get("/buscarnumeromita", validarJWT, validarAdministracionQr, buscarPorNumeroMita);

router.get(
  "/:id/responsabilidades-obrero",
  validarJWT,
  exigirPermisos(GRUPO.GESTION_PERMISOS),
  getResponsabilidadesObrero,
);
router.get("/:id", validarJWT, exigirSesionDeUsuario, getUsuario);

// ==========================================
// RUTAS POST - Creación y búsquedas complejas
// ==========================================
router.post(
  "/buscar-numeros-mitas",
  validarJWT,
  exigirPermisos(GRUPO.GRUPO_GEMELOS),
  buscarNumerosMitas,
);

router.post(
  "/",
  validarJWT,
  exigirPermisos(GRUPO.GESTION_FELIGRESES),
  [
    check("primerNombre", "El primer nombre es obligatorio").not().isEmpty(),
    check("primerApellido", "El primer apellido es obligatorio")
      .not()
      .isEmpty(),
    check("fechaNacimiento", "La fecha de nacimiento es obligatoria")
      .not()
      .isEmpty(),
    check("nacionalidad_id", "La nacionalidad es obligatoria").not().isEmpty(),
    check("direccion", "La dirección de residencia es obligatoria")
      .not()
      .isEmpty(),
    check(
      "ciudadDireccion",
      "La ciudad de la dirección de residencia es obligatoria",
    )
      .not()
      .isEmpty(),
    check(
      "paisDireccion",
      "El país de la dirección de residencia es obligatorio",
    )
      .not()
      .isEmpty(),
    check("esJoven", "Selecciones si es o no joven").not().isEmpty(),
    check("genero_id", "El género es obligatorio").not().isEmpty(),
    check("estadoCivil_id", "El estado civil es obligatorio").not().isEmpty(),
    check("rolCasa_id", "El rol es obligatorio").not().isEmpty(),
    check("nacionalidad_id", "Selecciona una nacionalidad").not().isEmpty(),
    check("gradoAcademico_id", "Selecione un grado académico").not().isEmpty(),
    check("categoriaProfesion_id", "Seleccione una categoría de profesión")
      .not()
      .isEmpty(),
    check("tipoMiembro_id", "Seleccione un tipo de miembro (MN, MA, MNA, ME)")
      .not()
      .isEmpty(),
    check("congregacion", "Indique a que congregación pertenece")
      .not()
      .isEmpty(),
    validarCampos,
  ],
  crearUsuario,
);

// ==========================================
// RUTAS PUT - Actualizaciones
// ==========================================
router.put("/transcender/:id", validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES), transcendioUsuario);
router.put("/transferir/:id", validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES), transferirUsuario);
router.put("/activar/:id", validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES), activarUsuario);
router.put(
  "/actualizarpermisos/:id",
  validarJWT,
  exigirPermisos(GRUPO.GESTION_PERMISOS),
  actualizarPermisos,
);
// El propio usuario edita su perfil; el resto necesita al feligrés dentro de su ámbito.
router.put("/:id", validarJWT, exigirSesionDeUsuario, actualizarUsuario);

// ==========================================
// RUTAS DELETE - Eliminación
// ==========================================
router.delete("/:id", validarJWT, exigirPermisos(GRUPO.GESTION_FELIGRESES), eliminarUsuario);

export default router;
