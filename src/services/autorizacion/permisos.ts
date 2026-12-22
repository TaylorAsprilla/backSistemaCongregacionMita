/**
 * Autorización por permisos para las rutas de la API.
 *
 * Los permisos se comparan por NOMBRE normalizado (tabla `permiso`), igual que hace el
 * frontend en `PermisosDirective`, porque no todos tienen un id conocido en `ROLES_ID`
 * (por ejemplo SUPERVISOR). La normalización iguala "OBRERO_CIUDAD" con "OBRERO CIUDAD"
 * y "OBRERO PAÍS" con "OBRERO PAIS".
 *
 * Solo una sesión NORMAL de un usuario ACTIVO tiene permisos: las sesiones QR y las de
 * congregación firman el token con el id de la congregación, que no es un id de usuario.
 */
import { NextFunction, Response } from "express";
import { QueryTypes } from "sequelize";
import db from "../../database/connection";
import validarJWT, { CustomRequest } from "../../middlewares/validar-jwt";

export const normalizarPermiso = (permiso: unknown): string =>
  String(permiso ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[_\s]+/g, " ")
    .trim()
    .toUpperCase();

/** Nombres de permiso ya normalizados. */
export const PERMISO = {
  ADMINISTRADOR: "ADMINISTRADOR",
  ADMINISTRADOR_PAIS: "ADMINISTRADOR PAIS",
  ADMINISTRADOR_MULTIMEDIA: "ADMINISTRADOR MULTIMEDIA",
  APROBADOR_MULTIMEDIA: "APROBADOR MULTIMEDIA",
  ASISTENTE_OOTS: "ASISTENTE OOTS",
  AYUDANTE: "AYUDANTE",
  COMITE_RECTOR: "COMITE RECTOR",
  MULTIMEDIA: "MULTIMEDIA",
  OBRERO_PAIS: "OBRERO PAIS",
  OBRERO_CIUDAD: "OBRERO CIUDAD",
  OBRERO_CONGREGACION: "OBRERO CONGREGACION",
  OBRERO_CAMPO: "OBRERO CAMPO",
  PRUEBA_INFORMES: "PRUEBA INFORMES",
  SUPERVISOR: "SUPERVISOR",
  SUPERVISOR_LOCAL: "SUPERVISOR LOCAL",
} as const;

/**
 * Grupos de permisos. Reflejan los roles que `menu-items.ts` del frontend asigna a cada
 * pantalla: el servidor exige lo mismo que el menú ya muestra.
 */
export const GRUPO = {
  /** Asignar permisos, crear acceso y restablecer contraseñas (menú "Permisos"). */
  GESTION_PERMISOS: [PERMISO.ADMINISTRADOR, PERMISO.ASISTENTE_OOTS],
  /** Catálogos del censo (género, estado civil, ministerios, tipo de documento…). */
  CATALOGOS_CENSO: [PERMISO.ADMINISTRADOR, PERMISO.ASISTENTE_OOTS],
  /** Catálogos de multimedia (razón de solicitud, parentesco, transporte). */
  CATALOGOS_MULTIMEDIA: [PERMISO.ADMINISTRADOR],
  /** Catálogos del informe (tipo de actividad, estatus, actividad económica). */
  CATALOGOS_INFORME: [
    PERMISO.ADMINISTRADOR,
    PERMISO.SUPERVISOR,
    PERMISO.SUPERVISOR_LOCAL,
    PERMISO.ASISTENTE_OOTS,
    PERMISO.OBRERO_PAIS,
  ],
  /** Países, congregaciones y campos. */
  JERARQUIA: [
    PERMISO.ADMINISTRADOR,
    PERMISO.SUPERVISOR,
    PERMISO.SUPERVISOR_LOCAL,
    PERMISO.ASISTENTE_OOTS,
  ],
  /** Ven el censo completo, sin límite de ámbito. */
  CENSO_GLOBAL: [
    PERMISO.ADMINISTRADOR,
    PERMISO.ASISTENTE_OOTS,
    PERMISO.SUPERVISOR,
    PERMISO.SUPERVISOR_LOCAL,
  ],
  /** Registran y mantienen feligreses, cada uno dentro de su ámbito. */
  GESTION_FELIGRESES: [
    PERMISO.ADMINISTRADOR,
    PERMISO.ASISTENTE_OOTS,
    PERMISO.SUPERVISOR,
    PERMISO.SUPERVISOR_LOCAL,
    PERMISO.ADMINISTRADOR_PAIS,
    PERMISO.OBRERO_PAIS,
    PERMISO.OBRERO_CIUDAD,
    PERMISO.OBRERO_CONGREGACION,
    PERMISO.OBRERO_CAMPO,
    PERMISO.AYUDANTE,
  ],
  /** Administración global de multimedia (solicitudes, eventos, sesiones). */
  ADMIN_MULTIMEDIA: [PERMISO.ADMINISTRADOR, PERMISO.ADMINISTRADOR_MULTIMEDIA],
  /** Aprueban o rechazan solicitudes de acceso de su ámbito. */
  APROBACION_MULTIMEDIA: [
    PERMISO.ADMINISTRADOR,
    PERMISO.ADMINISTRADOR_MULTIMEDIA,
    PERMISO.ADMINISTRADOR_PAIS,
    PERMISO.APROBADOR_MULTIMEDIA,
    PERMISO.OBRERO_PAIS,
    PERMISO.OBRERO_CIUDAD,
    PERMISO.OBRERO_CONGREGACION,
    PERMISO.OBRERO_CAMPO,
  ],
  /** Registran una solicitud de acceso en nombre de un feligrés. */
  REGISTRO_SOLICITUD: [
    PERMISO.ADMINISTRADOR,
    PERMISO.ADMINISTRADOR_MULTIMEDIA,
    PERMISO.ADMINISTRADOR_PAIS,
    PERMISO.OBRERO_PAIS,
    PERMISO.OBRERO_CIUDAD,
    PERMISO.OBRERO_CONGREGACION,
    PERMISO.OBRERO_CAMPO,
    PERMISO.SUPERVISOR,
    PERMISO.SUPERVISOR_LOCAL,
  ],
  /** Mensajes informativos de la pantalla de inicio. */
  MENSAJES_INFORMATIVOS: [PERMISO.ADMINISTRADOR, PERMISO.ASISTENTE_OOTS],
  /** Grupos de gemelos. */
  GRUPO_GEMELOS: [PERMISO.ADMINISTRADOR, PERMISO.ASISTENTE_OOTS],
} as const;

export interface PermisoAsignado {
  id: number;
  nombre: string;
}

export interface ContextoAutorizacion {
  usuarioId: number;
  /** true solo para una sesión NORMAL de un usuario ACTIVO. */
  esUsuario: boolean;
  permisos: PermisoAsignado[];
}

type RequestConContexto = CustomRequest & {
  contextoAutorizacion?: Promise<ContextoAutorizacion>;
};

const consultarContexto = async (req: CustomRequest): Promise<ContextoAutorizacion> => {
  const usuarioId = Number(req.id);
  if (!Number.isInteger(usuarioId) || usuarioId <= 0 || !req.sessionId) {
    return { usuarioId: 0, esUsuario: false, permisos: [] };
  }

  const filas = await db.query<{ usuario_id: number; permiso_id: number | null; permiso: string | null }>(
    `SELECT u.id AS usuario_id, p.id AS permiso_id, p.permiso
       FROM userSession s
       INNER JOIN usuario u ON u.id = s.idUsuario AND COALESCE(u.estado, 'ACTIVO') = 'ACTIVO'
       LEFT JOIN usuarioPermiso up ON up.usuario_id = u.id
       LEFT JOIN permiso p ON p.id = up.permiso_id AND COALESCE(p.estado, 1) = 1
      WHERE s.sessionId = :sessionId
        AND s.idUsuario = :usuarioId
        AND s.tipoEntidad = 'usuario'
        AND s.sessionType = 'NORMAL'
        AND s.isActive = 1`,
    { replacements: { sessionId: req.sessionId, usuarioId }, type: QueryTypes.SELECT },
  );

  return {
    usuarioId,
    esUsuario: filas.length > 0,
    permisos: filas
      .filter((fila) => fila.permiso_id !== null && fila.permiso !== null)
      .map((fila) => ({ id: Number(fila.permiso_id), nombre: normalizarPermiso(fila.permiso) })),
  };
};

/** Contexto de autorización de la petición. Se consulta una sola vez por petición. */
export const obtenerContextoAutorizacion = (req: CustomRequest): Promise<ContextoAutorizacion> => {
  const peticion = req as RequestConContexto;
  if (!peticion.contextoAutorizacion) {
    peticion.contextoAutorizacion = consultarContexto(req);
  }
  return peticion.contextoAutorizacion;
};

export const tieneAlgunPermiso = (
  contexto: Pick<ContextoAutorizacion, "esUsuario" | "permisos">,
  requeridos: readonly string[],
): boolean => {
  if (!contexto.esUsuario) return false;
  const buscados = new Set(requeridos.map(normalizarPermiso));
  return contexto.permisos.some((permiso) => buscados.has(normalizarPermiso(permiso.nombre)));
};

/** Permisos de multimedia: quien solo tiene estos no gestiona feligreses ni edita datos del perfil. */
export const PERMISOS_SOLO_MULTIMEDIA: readonly string[] = [
  PERMISO.MULTIMEDIA,
  PERMISO.ADMINISTRADOR_MULTIMEDIA,
  PERMISO.APROBADOR_MULTIMEDIA,
];

/**
 * ¿Es una sesión de usuario cuyos permisos son todos de multimedia? Si tiene algún otro permiso
 * (obrero, supervisor, administrador…) o ninguno, devuelve false.
 */
export const soloTienePermisosMultimedia = (
  contexto: Pick<ContextoAutorizacion, "esUsuario" | "permisos">,
): boolean => {
  if (!contexto.esUsuario || contexto.permisos.length === 0) return false;
  const multimedia = new Set(PERMISOS_SOLO_MULTIMEDIA.map(normalizarPermiso));
  return contexto.permisos.every((permiso) => multimedia.has(normalizarPermiso(permiso.nombre)));
};

export const responderSinPermiso = (res: Response) =>
  res.status(403).json({
    ok: false,
    code: "SIN_PERMISO",
    msg: "No tiene permisos para realizar esta acción.",
  });

/**
 * Middleware: exige una sesión de usuario con al menos uno de los permisos indicados.
 * Debe ir después de `validarJWT`.
 */
export const exigirPermisos =
  (...requeridos: (string | readonly string[])[]) =>
  async (req: CustomRequest, res: Response, next: NextFunction) => {
    try {
      const contexto = await obtenerContextoAutorizacion(req);
      if (!tieneAlgunPermiso(contexto, requeridos.flat())) {
        return responderSinPermiso(res);
      }
      return next();
    } catch (error) {
      console.error("[AUTH] Error validando permisos:", (error as Error)?.message);
      return res.status(500).json({ ok: false, msg: "No fue posible validar los permisos." });
    }
  };

const METODOS_DE_LECTURA = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Middleware de router: deja pasar las lecturas y exige sesión y permiso para cualquier
 * otro método (crear, editar, activar, eliminar). Se usa con `router.use(...)` en los
 * catálogos, donde todos consultan y solo unos pocos roles modifican.
 */
export const exigirPermisosParaEscritura = (...requeridos: (string | readonly string[])[]) => {
  const exigir = exigirPermisos(...requeridos);
  return (req: CustomRequest, res: Response, next: NextFunction) => {
    if (METODOS_DE_LECTURA.has(req.method)) return next();
    return validarJWT(req, res, (error?: unknown) => (error ? next(error) : exigir(req, res, next)));
  };
};

/**
 * Middleware: exige una sesión NORMAL de un usuario ACTIVO, sin importar sus permisos.
 * Excluye las sesiones QR y las de congregación.
 */
export const exigirSesionDeUsuario = async (req: CustomRequest, res: Response, next: NextFunction) => {
  try {
    const contexto = await obtenerContextoAutorizacion(req);
    if (!contexto.esUsuario) return responderSinPermiso(res);
    return next();
  } catch (error) {
    console.error("[AUTH] Error validando la sesión:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "No fue posible validar la sesión." });
  }
};

/**
 * Regla para asignar permisos o credenciales a otra persona.
 *
 * - Solo ADMINISTRADOR puede conceder o retirar el permiso ADMINISTRADOR.
 * - Solo ADMINISTRADOR puede modificar los permisos o credenciales de un ADMINISTRADOR.
 *
 * Devuelve el motivo del rechazo, o null si la operación está permitida.
 */
export const motivoRechazoGestionDeCuenta = (parametros: {
  actor: Pick<ContextoAutorizacion, "esUsuario" | "permisos">;
  permisosActualesDestino: PermisoAsignado[];
  /** Ids de permiso que quedarían asignados. Omitir si la operación no cambia permisos. */
  permisosNuevosDestino?: number[];
  idPermisoAdministrador: number | null;
}): string | null => {
  const { actor, permisosActualesDestino, permisosNuevosDestino, idPermisoAdministrador } = parametros;
  if (tieneAlgunPermiso(actor, [PERMISO.ADMINISTRADOR])) return null;

  const destinoEsAdministrador = permisosActualesDestino.some(
    (permiso) => normalizarPermiso(permiso.nombre) === PERMISO.ADMINISTRADOR,
  );
  if (destinoEsAdministrador) {
    return "Solo un administrador puede modificar la cuenta de otro administrador.";
  }

  if (
    permisosNuevosDestino &&
    idPermisoAdministrador !== null &&
    permisosNuevosDestino.map(Number).includes(Number(idPermisoAdministrador))
  ) {
    return "Solo un administrador puede conceder el permiso ADMINISTRADOR.";
  }

  return null;
};

/** Permisos activos de un usuario cualquiera (para evaluar la cuenta destino). */
export const obtenerPermisosDeUsuario = async (usuarioId: number): Promise<PermisoAsignado[]> => {
  const filas = await db.query<{ id: number; permiso: string }>(
    `SELECT p.id, p.permiso
       FROM usuarioPermiso up
       INNER JOIN permiso p ON p.id = up.permiso_id
      WHERE up.usuario_id = :usuarioId`,
    { replacements: { usuarioId }, type: QueryTypes.SELECT },
  );
  return filas.map((fila) => ({ id: Number(fila.id), nombre: normalizarPermiso(fila.permiso) }));
};

/** Id del permiso ADMINISTRADOR en la tabla `permiso`, o null si no existe. */
export const obtenerIdPermisoAdministrador = async (): Promise<number | null> => {
  const filas = await db.query<{ id: number; permiso: string }>("SELECT id, permiso FROM permiso", {
    type: QueryTypes.SELECT,
  });
  const fila = filas.find((permiso) => normalizarPermiso(permiso.permiso) === PERMISO.ADMINISTRADOR);
  return fila ? Number(fila.id) : null;
};
