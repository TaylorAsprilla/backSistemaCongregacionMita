/* 
  Path: '/api/login'
*/

import { Router } from "express";
import { check } from "express-validator";
import {
  cambiarPassword,
  crearLogin,
  crearNuevoPassword,
  envioDeCredenciales,
  forgotPassword,
  login,
  logout,
  renewToken,
  resetPassword,
  checkSession,
  getActiveSessions,
  checkSessionsBeforeLogin,
  closeOtherSessions,
  getActiveSessionsByType,
  getActiveQrSessions,
  logoutQrSession,
  closeSessionByAdmin,
} from "../controllers/login.controller";

import validarCampos from "../middlewares/validar-campos";
import validarJWT from "../middlewares/validar-jwt";
import {
  strictRateLimiter,
  permissiveRateLimiter,
  limitadorPorCuenta,
  rateLimiter,
} from "../middlewares/rate-limiter";
import { exigirPermisos, GRUPO } from "../services/autorizacion/permisos";

const router = Router();

// La pantalla de acceso llama a este endpoint justo antes del login. Lleva su propio
// contador para no consumir el cupo del login.
const limitadorVerificacionDeSesiones = rateLimiter(
  20,
  60 * 1000,
  "Demasiados intentos. Por favor espere antes de reintentar",
);

// Renew Token
router.get("/renew", validarJWT, renewToken);

// Check Session - Verificar estado de sesión
router.get("/check-session", validarJWT, checkSession);

// Get Active Sessions - Limitar a 50 requests/min para evitar respuestas grandes
// Exige sesión. El detalle solo lo recibe la administración de multimedia; el resto, los contadores.
router.get("/active-sessions", permissiveRateLimiter, validarJWT, getActiveSessions);

// Sesiones activas agrupadas por tipo (NORMAL / QR)
router.get(
  "/active-sessions/by-type",
  validarJWT,
  exigirPermisos(GRUPO.ADMIN_MULTIMEDIA),
  getActiveSessionsByType,
);

// Sesiones QR activas en tiempo real
router.get("/active-sessions/qr", validarJWT, exigirPermisos(GRUPO.ADMIN_MULTIMEDIA), getActiveQrSessions);

// Check Sessions Before Login - Verificar sesiones antes de hacer login
router.post(
  "/check-sessions-before-login",
  [
    limitadorVerificacionDeSesiones, // Valida usuario y contraseña: también se limita
    limitadorPorCuenta,
    check("login", "El nombre de usuario es obligatorio").not().isEmpty(),
    check("password", "El password es obligatorio").not().isEmpty(),
    validarCampos,
  ],
  checkSessionsBeforeLogin,
);

// Close Other Sessions - Cerrar otras sesiones NORMAL del usuario actual
router.post("/close-other-sessions", validarJWT, closeOtherSessions);

// Logout QR - Cerrar una sesión QR específica por sessionId
router.post("/logout-qr", validarJWT, exigirPermisos(GRUPO.ADMIN_MULTIMEDIA), logoutQrSession);

// Cerrar cualquier sesión abierta (NORMAL o QR) desde el monitoreo de sesiones
router.post(
  "/close-session",
  validarJWT,
  exigirPermisos(GRUPO.ADMIN_MULTIMEDIA),
  closeSessionByAdmin,
);

// Logout - Cerrar sesión
router.post("/logout", validarJWT, logout);

// Login - Protegido contra fuerza bruta (10 intentos/min)
router.post(
  "/",
  [
    strictRateLimiter, // Rate limiting estricto
    limitadorPorCuenta, // Límite por cuenta, aunque cambie la IP
    check("login", "El nombre de usuario es obligatorio").not().isEmpty(),
    check("password", "El password es obligatorio").not().isEmpty(),
    validarCampos,
  ],
  login,
);

// Se olvidó la contraseña - Protegido contra abuso
router.put(
  "/forgotpassword",
  [
    strictRateLimiter, // Rate limiting estricto
    check("login", "Se requiere la cuenta de usuario").not().isEmpty(),
    validarCampos,
  ],
  forgotPassword,
);

// Crear una nueva contraseña
router.put(
  "/cambiarpassword",
  [
    check("nuevoPassword", "Se requiere la nueva contraseña").not().isEmpty(),
    validarCampos,
  ],
  crearNuevoPassword,
);

//El usuario cambia su contraseña
router.put(
  "/cambiarpasswordusuario",
  [
    check("login", "El login del usuario es obligatorio").not().isEmpty(),
    check("passwordNuevo", "Se requiere la nueva contraseña").not().isEmpty(),
    validarCampos,
    validarJWT,
  ],
  cambiarPassword,
);

// Envío de credenciales
router.put("/enviocredenciales", envioDeCredenciales);

// El Administrador hace un Reset Password
router.put(
  "/resetpassword",
  [
    check("login", "El login del usuario es obligatorio").not().isEmpty(),
    check("passwordNuevo", "Se requiere la nueva contraseña").not().isEmpty(),
    validarCampos,
    validarJWT,
    exigirPermisos(GRUPO.GESTION_PERMISOS),
  ],
  resetPassword,
);

router.put(
  "/crearlogin",
  [
    check("idUsuario", "Se requiere el número Mita del usuario")
      .not()
      .isEmpty(),
    check("login", "El login del usuario es obligatorio").not().isEmpty(),
    check("password", "La contraseña es obligatoria").not().isEmpty(),
    validarCampos,
    validarJWT,
    exigirPermisos(GRUPO.GESTION_PERMISOS),
  ],
  crearLogin,
);

export default router;
