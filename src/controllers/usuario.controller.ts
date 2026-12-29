import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import Usuario from "../models/usuario.model";
import { CustomRequest } from "../middlewares/validar-jwt";
import config from "../config/config";
import enviarEmail from "../helpers/email";
import db from "../database/connection";
import {
  actualizarCongregacion,
  agregarPermisos,
  auditoriaUsuario,
  crearAsociacionesUsuario,
  crearCongregacionUsuario,
  eliminarAsociacionesUsuario,
} from "../database/usuario.associations";
import { col, fn, Model, Op, Transaction, where } from "sequelize";
import { AUDITORIAUSUARIO_ENUM } from "../enum/auditoriaUsuario.enum";
import AuditoriaUsuario from "../models/auditoriaUsuario.model";
import Congregacion from "../models/congregacion.model";
import Pais from "../models/pais.model";
import Campo from "../models/campo.model";
import UsuarioCongregacion from "../models/usuarioCongregacion.model";
import path from "path";
import fs from "fs";
import { ESTADO_USUARIO_ENUM } from "../enum/usuario.enum";
import CategoriaProfesion from "../models/categoriaProfesion.model";
import EstadoCivil from "../models/estadoCivil.model";
import Genero from "../models/genero.model";
import RolCasa from "../models/rolCasa.model";
import Nacionalidad from "../models/nacionalidad.model";
import GradoAcademico from "../models/gradoAcademico.model";
import TipoDocumento from "../models/tipoDocumento.model";
import TipoMiembro from "../models/tipoMiembro.model";
import SolicitudMultimedia from "../models/solicitudMultimedia.model";
import UbicacionConexion from "../models/ubicacionConexion.model";
import Informe from "../models/informe.model";
import Ministerio from "../models/ministerio.model";
import Permiso from "../models/permiso.model";
import Voluntariado from "../models/voluntariado.model";
import GrupoGemelos from "../models/grupoGemelos.model";
import { invalidateAllUserSessions } from "../helpers/session.service";
import {
  ambitoSinUnidades,
  consultarUnidadesACargo,
  obtenerAmbitoCenso,
  unidadEnAmbito,
  usuarioEnAmbito,
} from "../services/autorizacion/ambito";
import {
  GRUPO,
  motivoRechazoGestionDeCuenta,
  obtenerContextoAutorizacion,
  PERMISO,
  responderSinPermiso,
  soloTienePermisosMultimedia,
  tieneAlgunPermiso,
  obtenerIdPermisoAdministrador,
  obtenerPermisosDeUsuario,
} from "../services/autorizacion/permisos";
import {
  contarCensoPorEstado,
  EstadoCensoGeneral,
  leerEstadoCenso,
  pideCensoDeEliminados,
  prepararListaCenso,
} from "../services/censoEstado";

const environment = config[process.env.NODE_ENV || "development"];
const imagenEmail = environment.imagenEmail;

/** Estados desde los que un feligrés puede volver a ACTIVO. */
export const ESTADOS_REACTIVABLES = [ESTADO_USUARIO_ENUM.ELIMINADO, ESTADO_USUARIO_ENUM.TRANSCENDIO];

/** Tope de registros por página en `/usuarios/completo` (cada fila trae 18 relaciones). */
const LIMITE_MAXIMO_USUARIOS_COMPLETO = 500;

/** Datos del feligrés que se devuelven tras una operación. Nunca incluye credenciales. */
const ATRIBUTOS_USUARIO_RESPUESTA = [
  "id",
  "primerNombre",
  "segundoNombre",
  "primerApellido",
  "segundoApellido",
  "email",
  "estado",
];

/**
 * Campos que no se cambian desde el formulario de registro o de perfil: las credenciales
 * se gestionan en `/api/login` (con permiso), la foto en `/api/foto-perfil` y la autoría
 * del registro la fija el servidor.
 */
const CAMPOS_NO_EDITABLES_DE_USUARIO = [
  "id",
  "login",
  "password",
  "resetToken",
  "foto",
  "fotoTourVisto",
  "idUsuarioQueRegistra",
  "direcciones",
  "permisos",
  "createdAt",
  "updatedAt",
];

/**
 * Comprueba que quien hace la petición puede actuar sobre el feligrés indicado: tiene
 * ámbito global, el feligrés pertenece a una unidad a su cargo, lo registró él mismo o
 * (si se permite) es él mismo. Responde 403 y devuelve false cuando no puede.
 */
const autorizarSobreUsuario = async (
  req: CustomRequest,
  res: Response,
  usuarioDestinoId: number,
  opciones: { permiteASiMismo?: boolean } = {},
): Promise<boolean> => {
  const { permiteASiMismo = true } = opciones;

  if (!Number.isInteger(usuarioDestinoId) || usuarioDestinoId <= 0) {
    res.status(400).json({ ok: false, msg: "El id del usuario no es válido." });
    return false;
  }

  const ambito = await obtenerAmbitoCenso(req);
  const esElMismo = ambito.usuarioId === usuarioDestinoId;
  const autorizado =
    ambito.usuarioId > 0 &&
    (esElMismo ? permiteASiMismo || ambito.global : await usuarioEnAmbito(ambito, usuarioDestinoId));

  if (!autorizado) {
    res.status(403).json({
      ok: false,
      code: "FUERA_DE_AMBITO",
      msg: "No tiene permisos sobre este feligrés.",
    });
    return false;
  }
  return true;
};

/** Cierra las sesiones abiertas de un usuario. Un fallo aquí no revierte la operación. */
const cerrarSesionesDeUsuario = async (usuarioId: number, motivo: string) => {
  try {
    await invalidateAllUserSessions(usuarioId, undefined, motivo);
  } catch (error) {
    console.error(
      `No se pudieron cerrar las sesiones del usuario ${usuarioId}:`,
      (error as Error)?.message,
    );
  }
};

const getAuditoriaAccionPorEstado = (
  estadoAnterior?: ESTADO_USUARIO_ENUM,
  estadoNuevo?: ESTADO_USUARIO_ENUM,
): AUDITORIAUSUARIO_ENUM | null => {
  if (!estadoNuevo || estadoAnterior === estadoNuevo) {
    return null;
  }

  switch (estadoNuevo) {
    case ESTADO_USUARIO_ENUM.ACTIVO:
      return AUDITORIAUSUARIO_ENUM.ACTIVACION;
    case ESTADO_USUARIO_ENUM.DUPLICADO:
      return AUDITORIAUSUARIO_ENUM.DUPLICADO;
    case ESTADO_USUARIO_ENUM.ELIMINADO:
      return AUDITORIAUSUARIO_ENUM.ELIMINACION;
    case ESTADO_USUARIO_ENUM.TRANSCENDIO:
      return AUDITORIAUSUARIO_ENUM.TRANSCENDIO;
    default:
      return null;
  }
};

/**
 * Paginación opcional de servidor: `limit` (máx. 500) con `page` o `desde`.
 * Sin `limit` se devuelve la lista completa, como hasta ahora, para no romper las
 * pantallas que todavía paginan en el navegador.
 */
const leerPaginacion = (query: Request["query"]) => {
  const limitSolicitado = parseInt(query.limit as string);
  if (!Number.isInteger(limitSolicitado) || limitSolicitado <= 0) return {};
  const limit = Math.min(limitSolicitado, LIMITE_MAXIMO_USUARIOS_COMPLETO);
  const desde = parseInt(query.desde as string);
  const page = Math.max(1, parseInt(query.page as string) || 1);
  const offset = Number.isInteger(desde) && desde >= 0 ? desde : (page - 1) * limit;
  return { limit, offset };
};

export const getUsuarios = async (req: Request, res: Response) => {
  try {
    // `?estado=TRANSCENDIO` devuelve la sección de feligreses que transcendieron y `?estado=ELIMINADO`
    // la de eliminados, que solo ve el ADMINISTRADOR exacto (los demás roles reciben 403).
    const contexto = await obtenerContextoAutorizacion(req as CustomRequest);
    const esAdministrador = tieneAlgunPermiso(contexto, [PERMISO.ADMINISTRADOR]);
    const pideEliminados = pideCensoDeEliminados(req.query.estado);
    if (pideEliminados && !esAdministrador) return responderSinPermiso(res);
    const estadoCenso: EstadoCensoGeneral = pideEliminados
      ? ESTADO_USUARIO_ENUM.ELIMINADO
      : leerEstadoCenso(req.query.estado);
    // Obtener todos los usuarios asociados a esta congregación
    const { count, rows } = await Usuario.findAndCountAll({
      distinct: true,
      col: "id",
      order: [["id", "ASC"]],
      ...leerPaginacion(req.query),
      attributes: [
        "id",
        "primerNombre",
        "segundoNombre",
        "primerApellido",
        "segundoApellido",
        "apodo",
        "fechaNacimiento",
        "email",
        "numeroCelular",
        "direccion",
        "ciudadDireccion",
        "departamentoDireccion",
        "codigoPostalDireccion",
        "paisDireccion",
        "esJoven",
        "estado",
      ],
      include: [
        {
          model: EstadoCivil,
          as: "estadoCivil",
          attributes: ["estadoCivil"],
        },
        {
          model: Pais,
          as: "usuarioCongregacionPais",
          attributes: ["pais"],
        },
        {
          model: Congregacion,
          as: "usuarioCongregacionCongregacion",
          attributes: ["congregacion"],
        },
        {
          model: Campo,
          as: "usuarioCongregacionCampo",
          attributes: ["campo"],
        },
        {
          model: Usuario,
          as: "usuarioQueRegistra",
          attributes: [
            "id",
            "primerNombre",
            "segundoNombre",
            "primerApellido",
            "segundoApellido",
            "email",
            "numeroCelular",
          ],
        },
      ],
      where: {
        estado: estadoCenso,
      },
    });

    // Enviar respuesta al cliente
    res.json({
      ok: true,
      usuarios: await prepararListaCenso(rows, estadoCenso),
      totalUsuarios: count,
      estado: estadoCenso,
      // Activos y transcendidos del mismo censo, siempre por separado.
      resumen: await contarCensoPorEstado({}, esAdministrador),
      msg: "Usuarios registrados con paginación",
    });
  } catch (error) {
    console.error("Error al obtener usuarios:", error);
    return res.status(500).json({
      ok: false,
      msg: "Error al obtener usuarios, por favor contacta al administrador",
      error,
    });
  }
};

/**
 * GET /api/usuarios/todos (solo ADMINISTRADOR).
 * Antes devolvía el censo entero con todas las asociaciones y las credenciales. Ahora
 * devuelve los datos básicos, paginados, y nunca la contraseña ni el token de restablecimiento.
 */
export const getTodosLosUsuarios = async (req: Request, res: Response) => {
  try {
    const { limit = LIMITE_MAXIMO_USUARIOS_COMPLETO, offset = 0 } = leerPaginacion(req.query);
    const { count, rows } = await Usuario.findAndCountAll({
      attributes: { exclude: ["password", "resetToken"] },
      where: { estado: ESTADO_USUARIO_ENUM.ACTIVO },
      order: [["id", "ASC"]],
      limit,
      offset,
    });

    return res.json({
      ok: true,
      usuarios: rows,
      totalUsuarios: count,
      msg: "Todos los usuarios Registrados",
    });
  } catch (error) {
    console.error("Error al obtener todos los usuarios:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "Error al obtener usuarios, por favor contacta al administrador",
    });
  }
};

/**
 * GET /api/usuarios/completo
 * Endpoint para obtener TODA la información de los usuarios con TODAS sus relaciones
 * Incluye: datos personales, congregación, ministerios, permisos, voluntariados,
 * solicitudes multimedia, informes, grupos gemelos, ubicaciones, etc.
 *
 * Query params opcionales:
 * - page: número de página (default: 1)
 * - limit: registros por página (si no se envía, retorna todos los registros sin límite)
 * - idUsuario: filtra por países (idObreroEncargado o idAdministrador), congregaciones y campos del usuario
 */
export const getUsuariosCompleto = async (req: CustomRequest, res: Response) => {
  try {
    // Paginación: sin `limit` se aplica un tope para no devolver el censo entero de una vez.
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limitSolicitado = parseInt(req.query.limit as string);
    const limit: number | null =
      Number.isInteger(limitSolicitado) && limitSolicitado > 0
        ? Math.min(limitSolicitado, LIMITE_MAXIMO_USUARIOS_COMPLETO)
        : null;
    const offset = limit ? (page - 1) * limit : 0;

    // El ámbito sale de la sesión. Solo quien tiene ámbito global puede consultar las
    // unidades de otro obrero con `idUsuario`; para el resto ese parámetro se ignora.
    const ambito = await obtenerAmbitoCenso(req);
    const idSolicitado = parseInt(req.query.idUsuario as string);
    const idUsuario: number | null = ambito.global
      ? Number.isInteger(idSolicitado) && idSolicitado > 0
        ? idSolicitado
        : null
      : ambito.usuarioId;

    let whereCondition: any = {
      estado: ESTADO_USUARIO_ENUM.ACTIVO,
    };

    if (idUsuario) {
      const unidades = ambito.global ? await consultarUnidadesACargo(idUsuario) : ambito;
      const paisIds = unidades.paises;
      const congregacionIds = unidades.congregaciones;
      const campoIds = unidades.campos;

      // Si no tiene países, congregaciones ni campos asignados, retornar vacío
      if (
        paisIds.length === 0 &&
        congregacionIds.length === 0 &&
        campoIds.length === 0
      ) {
        return res.json({
          ok: true,
          data: [],
          meta: {
            total: 0,
            ...(limit ? { page, limit, totalPages: 0 } : {}),
          },
          msg: `El usuario con id ${idUsuario} no tiene ningún país, congregación ni campo asignado como Obrero Encargado, Obrero Auxiliar o Administrador de País.`,
        });
      }

      // Buscar usuarios que pertenezcan a esos países, congregaciones o campos
      const usuariosCongregacion = await UsuarioCongregacion.findAll({
        where: {
          [Op.or]: [
            ...(paisIds.length > 0 ? [{ pais_id: { [Op.in]: paisIds } }] : []),
            ...(congregacionIds.length > 0
              ? [{ congregacion_id: { [Op.in]: congregacionIds } }]
              : []),
            ...(campoIds.length > 0
              ? [{ campo_id: { [Op.in]: campoIds } }]
              : []),
          ],
        },
        attributes: ["usuario_id"],
      });

      const usuarioIds = [
        ...new Set(
          usuariosCongregacion.map((uc) => uc.getDataValue("usuario_id")),
        ),
      ];

      // Si no hay feligreses en esos países, congregaciones o campos, retornar vacío
      if (usuarioIds.length === 0) {
        return res.json({
          ok: true,
          data: [],
          meta: {
            total: 0,
            ...(limit ? { page, limit, totalPages: 0 } : {}),
          },
          msg: `No se encontraron feligreses activos asignados al usuario con id ${idUsuario}.`,
        });
      }

      // Agregar filtro de IDs de usuarios
      whereCondition.id = { [Op.in]: usuarioIds };
    }

    // ✅ OPTIMIZACIÓN 2: Count separado más eficiente
    let totalCount: number;

    if (idUsuario && whereCondition.id) {
      // Si hay filtro activo, el total es el tamaño del array de IDs
      totalCount = (whereCondition.id[Op.in] as number[]).length;
    } else {
      // Si no hay filtro, hacer count simple sin includes
      totalCount = await Usuario.count({
        where: whereCondition,
      });
    }

    // Consultar usuarios con TODAS las relaciones (sin distinct)
    const rows = await Usuario.findAll({
      // Incluir todos los campos excepto los sensibles, asegurando que estado esté presente
      attributes: {
        exclude: ["password", "resetToken"],
      },
      // Incluir todas las asociaciones del modelo Usuario
      include: [
        // =================================================================
        // RELACIONES HASONE - Datos básicos del usuario
        // =================================================================
        {
          model: Usuario,
          as: "usuarioQueRegistra",
          attributes: [
            "id",
            "primerNombre",
            "segundoNombre",
            "primerApellido",
            "segundoApellido",
            "email",
            "numeroCelular",
          ],
          required: false,
        },
        {
          model: Genero,
          as: "genero",
          attributes: ["id", "genero"],
          required: false,
        },
        {
          model: EstadoCivil,
          as: "estadoCivil",
          attributes: ["id", "estadoCivil"],
          required: false,
        },
        {
          model: RolCasa,
          as: "rolCasa",
          attributes: ["id", "rolCasa"],
          required: false,
        },
        {
          model: Nacionalidad,
          as: "nacionalidad",
          attributes: ["id", "nombre", "iso2", "iso3"],
          required: false,
        },
        {
          model: GradoAcademico,
          as: "gradoAcademico",
          attributes: ["id", "gradoAcademico"],
          required: false,
        },
        {
          model: TipoDocumento,
          as: "tipoDocumento",
          attributes: ["id", "documento", "pais_id"],
          required: false,
        },
        {
          model: TipoMiembro,
          as: "tipoMiembro",
          attributes: ["id", "miembro"],
          required: false,
        },
        {
          model: UsuarioCongregacion,
          as: "usuarioCongregacion",
          required: false,
        },
        // =================================================================
        // RELACIONES HASMANY - Colecciones del usuario
        // =================================================================
        {
          model: SolicitudMultimedia,
          as: "solicitudes",
          required: false,
          attributes: [
            "id",
            "createdAt",
            "tiempoAprobacion",
            "estado",
            "razonSolicitud_id",
            "tipoDeEstudio_id",
            "parentesco_id",
            "opcionTransporte_id",
          ],
        },
        {
          model: UbicacionConexion,
          as: "ubicaciones",
          required: false,
          attributes: [
            "id",
            "ip",
            "ciudad",
            "pais",
            "latitud",
            "longitud",
            "createdAt",
          ],
        },
        {
          model: Informe,
          as: "informes",
          required: false,
          // Los informes de práctica no cuentan como actividad real del usuario.
          where: { es_prueba: false },
          attributes: ["id", "usuario_id", "estado", "createdAt", "updatedAt"],
        },
        // =================================================================
        // RELACIONES BELONGSTOMANY - Muchos a muchos
        // =================================================================
        {
          model: Congregacion,
          as: "usuarioCongregacionCongregacion",
          attributes: ["id", "congregacion", "pais_id", "estado"],
          through: { attributes: [] }, // No incluir campos de la tabla intermedia
          required: false,
        },
        {
          model: Campo,
          as: "usuarioCongregacionCampo",
          attributes: ["id", "campo", "congregacion_id"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: Pais,
          as: "usuarioCongregacionPais",
          attributes: ["id", "pais"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: Ministerio,
          as: "usuarioMinisterio",
          attributes: ["id", "ministerio", "estado"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: Permiso,
          as: "usuarioPermiso",
          attributes: ["id", "permiso", "estado"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: Voluntariado,
          as: "usuarioVoluntariado",
          attributes: ["id", "nombreVoluntariado", "estado"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: GrupoGemelos,
          as: "gruposGemelos",
          attributes: ["id", "tipo", "descripcion", "fechaNacimientoComun"],
          through: { attributes: [] },
          required: false,
        },
      ],
      where: whereCondition,
      ...(limit ? { limit, offset } : {}),
      order: [["id", "ASC"]],
    });

    // Mapear los datos para asegurar que el estado esté presente
    const dataWithEstado = rows.map((usuario) => {
      const usuarioData = usuario.toJSON();
      return {
        ...usuarioData,
        estado: usuario.getDataValue("estado"), // Explícitamente incluir estado
      };
    });

    // Respuesta con metadatos de paginación
    res.json({
      ok: true,
      data: dataWithEstado,
      meta: {
        total: totalCount,
        ...(limit
          ? {
              page,
              limit,
              totalPages: Math.ceil(totalCount / limit),
            }
          : {}),
      },
      // Estadística del mismo ámbito: activos actualmente y transcendidos, por separado.
      resumen: await contarCensoPorEstado(whereCondition.id ? { id: whereCondition.id } : {}),
      msg: "Usuarios con información completa obtenidos exitosamente",
    });
  } catch (error) {
    console.error("Error al obtener usuarios completos:", error);
    res.status(500).json({
      ok: false,
      msg: "Error al obtener usuarios completos. Por favor contacta al administrador.",
      error: process.env.NODE_ENV === "development" ? error : undefined,
    });
  }
};

export const getResponsabilidadesObrero = async (req: Request, res: Response) => {
  const usuarioId = Number(req.params.id);
  if (!Number.isSafeInteger(usuarioId) || usuarioId <= 0) {
    return res.status(400).json({ ok: false, msg: "El ID del usuario debe ser un entero positivo." });
  }

  try {
    const usuario = await Usuario.findByPk(usuarioId, { attributes: ["id"] });
    if (!usuario) {
      return res.status(404).json({ ok: false, msg: "No se encuentra el usuario solicitado." });
    }

    const [paises, congregaciones, campos] = await Promise.all([
      Pais.findAll({
        attributes: ["id", "pais", "estado"],
        where: { idObreroEncargado: usuarioId },
        order: [["pais", "ASC"]],
      }),
      Congregacion.findAll({
        attributes: ["id", "congregacion", "estado", "idObreroEncargado", "idObreroEncargadoDos"],
        where: { [Op.or]: [{ idObreroEncargado: usuarioId }, { idObreroEncargadoDos: usuarioId }] },
        order: [["congregacion", "ASC"]],
      }),
      Campo.findAll({
        attributes: ["id", "campo", "estado", "idObreroEncargado", "idObreroEncargadoDos"],
        where: { [Op.or]: [{ idObreroEncargado: usuarioId }, { idObreroEncargadoDos: usuarioId }] },
        order: [["campo", "ASC"]],
      }),
    ]);
    const responsabilidades: {
      id: number;
      nombre: string;
      tipo: "PAIS" | "CIUDAD" | "CAMPO";
      rol: "PRINCIPAL" | "SEGUNDO";
      activo: boolean;
    }[] = [];
    const agregar = (
      unidad: Model,
      tipo: "PAIS" | "CIUDAD" | "CAMPO",
      nombreCampo: string,
      rol: "PRINCIPAL" | "SEGUNDO",
    ) => responsabilidades.push({
      id: Number(unidad.getDataValue("id")),
      nombre: String(unidad.getDataValue(nombreCampo)),
      tipo,
      rol,
      activo: Boolean(unidad.getDataValue("estado")),
    });
    paises.forEach((pais) => agregar(pais, "PAIS", "pais", "PRINCIPAL"));
    for (const [unidades, tipo, nombreCampo] of [
      [congregaciones, "CIUDAD", "congregacion"],
      [campos, "CAMPO", "campo"],
    ] as const) {
      for (const unidad of unidades) {
        if (Number(unidad.getDataValue("idObreroEncargado")) === usuarioId) {
          agregar(unidad, tipo, nombreCampo, "PRINCIPAL");
        }
        if (Number(unidad.getDataValue("idObreroEncargadoDos")) === usuarioId) {
          agregar(unidad, tipo, nombreCampo, "SEGUNDO");
        }
      }
    }
    return res.json({ ok: true, responsabilidades });
  } catch (error) {
    console.error("Error al obtener responsabilidades del obrero:", error);
    return res.status(500).json({
      ok: false,
      msg: "No se pudieron consultar las congregaciones a cargo del usuario.",
    });
  }
};

export const getUsuario = async (req: CustomRequest, res: Response) => {
  const { id } = req.params;

  try {
    // Lectura: uno mismo, ámbito global, administración de multimedia o feligrés del propio ámbito.
    const contexto = await obtenerContextoAutorizacion(req);
    const lecturaGlobal = tieneAlgunPermiso(contexto, GRUPO.ADMIN_MULTIMEDIA);
    if (!lecturaGlobal && !(await autorizarSobreUsuario(req, res, Number(id)))) return;

    const usuario = await Usuario.findByPk(id, {
      attributes: { exclude: ["resetToken", "password"] },
      include: [
        {
          model: EstadoCivil,
          as: "estadoCivil",
          attributes: ["id", "estadoCivil"],
          required: false,
        },
        {
          model: Genero,
          as: "genero",
          attributes: ["id", "genero"],
          required: false,
        },
        {
          model: RolCasa,
          as: "rolCasa",
          attributes: ["id", "rolCasa"],
          required: false,
        },
        {
          model: Nacionalidad,
          as: "nacionalidad",
          attributes: ["id", "nombre", "iso2", "iso3"],
          required: false,
        },
        {
          model: GradoAcademico,
          as: "gradoAcademico",
          attributes: ["id", "gradoAcademico"],
          required: false,
        },
        {
          model: TipoDocumento,
          as: "tipoDocumento",
          attributes: ["id", "documento"],
          required: false,
        },
        {
          model: TipoMiembro,
          as: "tipoMiembro",
          attributes: ["id", "miembro"],
          required: false,
        },
        {
          model: CategoriaProfesion,
          as: "categoriaProfesion",
          attributes: ["id", "nombre", "descripcion"],
          required: false,
        },
        {
          model: Pais,
          as: "usuarioCongregacionPais",
          attributes: ["id", "pais"],
          required: false,
        },
        {
          model: Congregacion,
          as: "usuarioCongregacionCongregacion",
          attributes: ["id", "congregacion"],
          required: false,
        },
        {
          model: Campo,
          as: "usuarioCongregacionCampo",
          attributes: ["id", "campo"],
          required: false,
        },
        {
          model: Usuario,
          as: "usuarioQueRegistra",
          attributes: [
            "id",
            "primerNombre",
            "segundoNombre",
            "primerApellido",
            "segundoApellido",
            "email",
            "numeroCelular",
          ],
          required: false,
        },
        {
          model: Permiso,
          as: "usuarioPermiso",
          attributes: ["id", "permiso", "estado"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: Ministerio,
          as: "usuarioMinisterio",
          attributes: ["id", "ministerio", "estado"],
          through: { attributes: [] },
          required: false,
        },
        {
          model: Voluntariado,
          as: "usuarioVoluntariado",
          attributes: ["id", "nombreVoluntariado", "estado"],
          through: { attributes: [] },
          required: false,
        },
      ],
    });

    if (usuario) {
      res.json({
        ok: true,
        usuario,
        msg: "Usuario encontrado",
      });
    } else {
      res.status(404).json({
        ok: false,
        msg: `No se encuentra el usuario con número Mita ${id}`,
      });
    }
  } catch (error) {
    console.error("Error al obtener usuario:", error);
    res.status(500).json({
      ok: false,
      msg: "Error al obtener usuario, contacte al administrador",
      error,
    });
  }
};

export const buscarNumerosMitas = async (req: Request, res: Response) => {
  const { numerosMitas, fechaNacimiento } = req.body; // Recibe un array de números Mitas y una fecha de nacimiento en el cuerpo de la solicitud

  // Validar que `numerosMitas` sea un array y que `fechaNacimiento` sea proporcionada
  if (!Array.isArray(numerosMitas) || numerosMitas.length === 0) {
    return res.status(400).json({
      ok: false,
      msg: "Debe proporcionar un array de números Mitas.",
    });
  }

  if (!fechaNacimiento) {
    return res.status(400).json({
      ok: false,
      msg: "Debe proporcionar una fecha de nacimiento.",
    });
  }

  try {
    // Buscar usuarios cuyos IDs coincidan con los números Mitas proporcionados y tengan la misma fecha de nacimiento
    const usuarios = await Usuario.findAll({
      attributes: [
        "id",
        "primerNombre",
        "segundoNombre",
        "primerApellido",
        "segundoApellido",
        "fechaNacimiento",
      ],
      where: {
        id: numerosMitas,
        [Op.and]: [
          where(fn("DATE", col("fechaNacimiento")), fechaNacimiento), // Compara solo la parte de la fecha
        ],
      },
    });

    if (usuarios.length === 0) {
      return res.status(404).json({
        ok: false,
        msg: "No se encontraron usuarios con los números Mitas y la fecha de nacimiento proporcionados.",
      });
    }

    res.json({
      ok: true,
      usuarios,
    });
  } catch (error) {
    console.error("Error al buscar números Mitas:", error);
    res.status(500).json({
      ok: false,
      msg: "Error interno, contacte al administrador.",
      error,
    });
  }
};

export const buscarPorNumeroDocumento = async (req: Request, res: Response) => {
  const { numeroDocumento, numeroMita, paisId } = req.query;

  if (!numeroDocumento && !numeroMita) {
    return res.status(400).json({
      ok: false,
      msg: "Debe proporcionar el número de documento o el número Mita.",
    });
  }

  const includes = [
    {
      model: Pais,
      as: "usuarioCongregacionPais",
      attributes: ["id", "pais"],
      ...(paisId ? { where: { id: Number(paisId) } } : {}),
      required: paisId ? true : false,
    },
    {
      model: Congregacion,
      as: "usuarioCongregacionCongregacion",
      attributes: ["id", "congregacion"],
      required: false,
    },
    {
      model: Campo,
      as: "usuarioCongregacionCampo",
      attributes: ["id", "campo"],
      required: false,
    },
    {
      model: EstadoCivil,
      as: "estadoCivil",
      attributes: ["id", "estadoCivil"],
      required: false,
    },
    {
      model: Genero,
      as: "genero",
      attributes: ["id", "genero"],
      required: false,
    },
  ];

  const attributes = [
    "id",
    "primerNombre",
    "segundoNombre",
    "primerApellido",
    "segundoApellido",
    "numeroDocumento",
    "fechaNacimiento",
    "email",
    "direccion",
    "ciudadDireccion",
    "departamentoDireccion",
    "codigoPostalDireccion",
    "paisDireccion",
    "numeroCelular",
    "estado",
    "genero_id",
  ];

  try {
    let usuario: any;

    if (numeroMita) {
      // Buscar por número Mita (id)
      usuario = await Usuario.findOne({
        attributes,
        include: includes,
        where: {
          id: numeroMita as string,
          estado: ESTADO_USUARIO_ENUM.ACTIVO,
        },
      });
    } else {
      // Buscar por número de documento
      usuario = await Usuario.findOne({
        attributes,
        include: includes,
        where: {
          numeroDocumento: numeroDocumento as string,
          estado: ESTADO_USUARIO_ENUM.ACTIVO,
        },
      });
    }

    if (!usuario) {
      const criterio = numeroMita
        ? `número Mita ${numeroMita}`
        : `número de documento ${numeroDocumento}`;
      return res.status(404).json({
        ok: false,
        msg: `No se encontró ningún usuario con el ${criterio}.`,
      });
    }

    const { codigoPostalDireccion, ...usuarioData } = (usuario as any).toJSON();
    res.json({
      ok: true,
      usuario: { ...usuarioData, zipCode: codigoPostalDireccion },
      msg: "Usuario encontrado correctamente.",
    });
  } catch (error) {
    console.error(
      "Error al buscar usuario por número de documento o Mita:",
      error,
    );
    res.status(500).json({
      ok: false,
      msg: "Error interno, contacte al administrador.",
      error,
    });
  }
};

export const buscarPorNumeroMita = async (req: Request, res: Response) => {
  const { numeroMita } = req.query;

  if (!numeroMita) {
    return res.status(400).json({
      ok: false,
      msg: "Debe proporcionar un número Mita.",
    });
  }

  try {
    const usuario = await Usuario.findByPk(numeroMita as string, {
      attributes: [
        "id",
        "primerNombre",
        "segundoNombre",
        "primerApellido",
        "segundoApellido",
        "email",
      ],
    });

    if (!usuario) {
      return res.status(404).json({
        ok: false,
        msg: "No se encontró un usuario con el número Mita proporcionado.",
      });
    }

    res.json({
      ok: true,
      usuario,
    });
  } catch (error) {
    console.error("Error al buscar usuarios por número Mita:", error);
    res.status(500).json({
      ok: false,
      msg: "Error interno, contacte al administrador.",
      error,
    });
  }
};

export const crearUsuario = async (req: CustomRequest, res: Response) => {
  const idUsuarioActual = Number(req.id);

  try {
    const { body } = req;
    const {
      email,
      numeroDocumento,
      primerNombre,
      segundoNombre,
      primerApellido,
      segundoApellido,
      ministerios,
      voluntariados,
      congregacion,
    } = body;

    const { pais_id, congregacion_id, campo_id } = congregacion ?? {};

    // Las credenciales y el estado no se fijan al registrar un feligrés.
    const datosUsuario: Record<string, unknown> = { ...body };
    for (const campo of CAMPOS_NO_EDITABLES_DE_USUARIO) delete datosUsuario[campo];
    datosUsuario.idUsuarioQueRegistra = idUsuarioActual;

    // =======================================================================
    //             Validaciones (antes de abrir la transacción)
    // =======================================================================

    const ambito = await obtenerAmbitoCenso(req);
    if (
      !ambito.global &&
      !ambitoSinUnidades(ambito) &&
      !(await unidadEnAmbito(ambito, { pais_id, congregacion_id, campo_id }))
    ) {
      return res.status(403).json({
        ok: false,
        code: "FUERA_DE_AMBITO",
        msg: "Solo puede registrar feligreses en las congregaciones que tiene a cargo.",
      });
    }

    const validarExistencia = async (campo: string, valor: string) => {
      if (!valor) return null;
      const existe = await Usuario.findOne({ attributes: ["id"], where: { [campo]: valor } });
      return existe ? `Ya existe un usuario con el ${campo} ${valor}` : null;
    };

    const errores = await Promise.all([
      validarExistencia("email", email),
      validarExistencia("numeroDocumento", numeroDocumento),
    ]);

    const mensajeError = errores.find((error) => error !== null);
    if (mensajeError) {
      return res.status(400).json({ ok: false, msg: mensajeError });
    }

    // =======================================================================
    //                          Guardar Usuario
    // =======================================================================

    const id: number = await db.transaction(async (transaction) => {
      const nuevoUsuario = await Usuario.create(datosUsuario, { transaction });
      const nuevoId = nuevoUsuario.getDataValue("id");

      await eliminarAsociacionesUsuario(nuevoId, transaction);
      await crearAsociacionesUsuario(nuevoId, ministerios, voluntariados, transaction);
      await crearCongregacionUsuario(nuevoId, pais_id, congregacion_id, campo_id, transaction);
      await auditoriaUsuario(nuevoId, idUsuarioActual, AUDITORIAUSUARIO_ENUM.CREACION, transaction);

      return nuevoId;
    });

    const nombre: string = `${primerNombre} ${segundoNombre} ${primerApellido} ${segundoApellido}`;

    res.status(201).json({
      ok: true,
      id,
      msg: `Se creó el usuario correctamente, ${nombre}, con el número Mita ${id}`,
    });

    // =======================================================================
    //     Correo de bienvenida: después de responder y fuera de la transacción
    // =======================================================================
    if (email) {
      const templatePath = path.join(__dirname, "../templates/bienvenidoCmarLive.html");
      const personalizarEmail = fs
        .readFileSync(templatePath, "utf8")
        .replace("{{imagenEmail}}", imagenEmail)
        .replace("{{nombre}}", nombre)
        .replace("{{id}}", String(id));

      void Promise.resolve(
        enviarEmail(email, "Bienvenido al censo de la Congregación Mita", personalizarEmail),
      ).catch(() => console.error(`No se pudo enviar el correo de bienvenida del usuario ${id}.`));
    }
  } catch (error) {
    console.error("Error al crear el usuario:", (error as Error)?.message);

    if (!res.headersSent) {
      res.status(500).json({ ok: false, msg: "Error al crear el usuario" });
    }
  }
};

export const actualizarUsuario = async (req: CustomRequest, res: Response) => {
  const idUsuarioActual = Number(req.id);
  const id = Number(req.params.id);
  const { body } = req;
  const {
    email,
    numeroDocumento,
    ministerios,
    voluntariados,
    congregacion,
    ...resto
  } = body;

  // Las credenciales, el estado y la foto tienen sus propios endpoints y permisos.
  const campos: Record<string, unknown> = { ...resto };
  for (const campo of CAMPOS_NO_EDITABLES_DE_USUARIO) delete campos[campo];
  campos.email = email;
  // Nadie cambia su propio estado desde su perfil.
  if (id === idUsuarioActual) delete campos.estado;

  try {
    // Quien solo tiene permisos de multimedia consulta su perfil, pero no cambia sus datos.
    if (soloTienePermisosMultimedia(await obtenerContextoAutorizacion(req))) {
      return res.status(403).json({
        ok: false,
        code: "PERFIL_SOLO_LECTURA",
        msg: "Con permisos de multimedia no puede modificar la información del perfil.",
      });
    }

    if (!(await autorizarSobreUsuario(req, res, id))) return;

    const usuario = await Usuario.findByPk(id);
    if (!usuario) {
      return res.status(404).json({
        ok: false,
        msg: `No existe un usuario con el id ${id}`,
      });
    }

    const estadoAnterior = usuario.getDataValue("estado") as ESTADO_USUARIO_ENUM | undefined;
    const accionAuditoriaEstado = getAuditoriaAccionPorEstado(
      estadoAnterior,
      campos.estado as ESTADO_USUARIO_ENUM | undefined,
    );

    // =======================================================================
    //             Validaciones (antes de abrir la transacción)
    // =======================================================================

    if (email && usuario.getDataValue("email") !== email) {
      const existeEmail = await Usuario.findOne({
        attributes: ["id"],
        where: { email, id: { [Op.ne]: id } },
      });
      if (existeEmail) {
        return res.status(400).json({
          ok: false,
          msg: `Ya existe un usuario con este email ${email}`,
        });
      }
      // Si el login era el correo, sigue al correo nuevo.
      if (
        usuario.getDataValue("login") &&
        usuario.getDataValue("login") === usuario.getDataValue("email")
      ) {
        campos.login = email;
      }
    }

    if (!!numeroDocumento && usuario.getDataValue("numeroDocumento") !== numeroDocumento) {
      const existeNumeroDocumento = await Usuario.findOne({
        attributes: ["id"],
        where: { numeroDocumento, id: { [Op.ne]: id } },
      });
      if (existeNumeroDocumento) {
        return res.status(400).json({
          ok: false,
          msg: `Ya existe un usuario con este número de documento ${numeroDocumento}`,
        });
      }
      campos.numeroDocumento = numeroDocumento;
    }

    // =======================================================================
    //                          Actualizar Usuario
    // =======================================================================

    await db.transaction(async (transaction) => {
      await usuario.update(campos, { transaction });
      await eliminarAsociacionesUsuario(id, transaction);
      await crearAsociacionesUsuario(id, ministerios, voluntariados, transaction);

      if (congregacion) {
        await actualizarCongregacion(
          id,
          congregacion.pais_id,
          congregacion.congregacion_id,
          congregacion.campo_id,
          transaction,
        );
      }

      await auditoriaUsuario(
        id,
        idUsuarioActual,
        accionAuditoriaEstado ?? AUDITORIAUSUARIO_ENUM.ACTUALIZACION,
        transaction,
        accionAuditoriaEstado
          ? { estadoAnterior, estadoNuevo: campos.estado as string }
          : undefined,
      );
    });

    if (accionAuditoriaEstado && campos.estado !== ESTADO_USUARIO_ENUM.ACTIVO) {
      await cerrarSesionesDeUsuario(id, "Cambio de estado del usuario");
    }

    const usuarioActualizado = await Usuario.findByPk(id, {
      attributes: { exclude: ["password", "resetToken"] },
    });

    return res.json({
      ok: true,
      msg: "Usuario Actualizado",
      usuario: usuarioActualizado,
      id,
    });
  } catch (error) {
    console.error("Error al actualizar el usuario:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "Hable con el administrador, no se logró actualizar el usuario",
    });
  }
};

export const transferirUsuario = async (req: CustomRequest, res: Response) => {
  const { body } = req;
  const { id } = req.params;
  const { campo_id, congregacion_id, pais_id } = body;
  const idUsuarioActual = req.id;

  // Solo se transfiere a un feligrés del propio ámbito (se comprueba antes de abrir la transacción).
  try {
    if (!(await autorizarSobreUsuario(req, res, Number(id), { permiteASiMismo: false }))) return;
  } catch (error) {
    console.error("Error al validar la transferencia:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "No fue posible validar los permisos." });
  }

  const transaction = await db.transaction();

  try {
    // =======================================================================
    //                   Obtener datos del usuario y ubicación anterior
    // =======================================================================

    const usuario = await Usuario.findByPk(id, { transaction });
    if (!usuario) {
      await transaction.rollback();
      return res.status(404).json({
        ok: false,
        msg: `No existe un usuario con el id ${id}`,
      });
    }

    // Obtener la congregación anterior del usuario
    const congregacionAnterior = await UsuarioCongregacion.findOne({
      where: { usuario_id: Number(id) },
      transaction,
    });

    const datosUsuario = {
      nombre: `${usuario.getDataValue("primerNombre") || ""} ${
        usuario.getDataValue("segundoNombre") || ""
      } ${usuario.getDataValue("primerApellido") || ""} ${
        usuario.getDataValue("segundoApellido") || ""
      }`
        .replace(/\s+/g, " ")
        .trim(),
      email: usuario.getDataValue("email") || "No disponible",
      celular: usuario.getDataValue("numeroCelular") || "No disponible",
    };

    // =======================================================================
    //                   Actualizar congregación del usuario
    // =======================================================================

    await actualizarCongregacion(
      Number(id),
      pais_id,
      congregacion_id,
      campo_id,
      transaction,
    );

    await auditoriaUsuario(
      Number(id),
      Number(idUsuarioActual),
      AUDITORIAUSUARIO_ENUM.TRANSFERENCIA,
      transaction,
    );

    // =======================================================================
    //                   Obtener información de las nuevas ubicaciones
    // =======================================================================

    const [nuevoPais, nuevaCongregacion, nuevoCampo] = await Promise.all([
      Pais.findByPk(pais_id, { transaction }),
      Congregacion.findByPk(congregacion_id, { transaction }),
      Campo.findByPk(campo_id, { transaction }),
    ]);

    if (!nuevoPais || !nuevaCongregacion || !nuevoCampo) {
      await transaction.rollback();
      return res.status(400).json({
        ok: false,
        msg: "Error: País, congregación o campo no encontrados",
      });
    }

    const nuevaUbicacion = {
      pais: nuevoPais.getDataValue("pais"),
      congregacion: nuevaCongregacion.getDataValue("congregacion"),
      campo: nuevoCampo.getDataValue("campo"),
    };

    await transaction.commit();

    // =======================================================================
    //                   Enviar notificaciones por email
    // =======================================================================

    // Helper para renderizar plantillas de email
    function renderTemplate(
      template: string,
      variables: Record<string, string>,
    ) {
      let result = template;
      for (const key in variables) {
        const value = variables[key] ?? "";
        result = result.replace(new RegExp(`{{${key}}}`, "g"), value);
      }
      return result;
    }

    // Determinar qué cambió para enviar emails condicionales
    const paisAnterior = congregacionAnterior
      ? congregacionAnterior.getDataValue("pais_id")
      : null;
    const congregacionAnteriorId = congregacionAnterior
      ? congregacionAnterior.getDataValue("congregacion_id")
      : null;
    const campoAnterior = congregacionAnterior
      ? congregacionAnterior.getDataValue("campo_id")
      : null;

    const paisCambio = paisAnterior !== pais_id;
    const congregacionCambio = congregacionAnteriorId !== congregacion_id;
    const campoCambio = campoAnterior !== campo_id;

    console.log("Validación de cambios:");
    console.log(`País: ${paisAnterior} -> ${pais_id} (cambió: ${paisCambio})`);
    console.log(
      `Congregación: ${congregacionAnteriorId} -> ${congregacion_id} (cambió: ${congregacionCambio})`,
    );
    console.log(
      `Campo: ${campoAnterior} -> ${campo_id} (cambió: ${campoCambio})`,
    );

    // Cargar template de email
    const templatePath = path.join(
      __dirname,
      "../templates/nuevoFeligresTransferido.html",
    );
    const emailTemplate = fs.readFileSync(templatePath, "utf8");

    // Variables comunes para el email
    const variablesComunes = {
      imagenEmail,
      nombreFeligres: datosUsuario.nombre,
      emailFeligres: datosUsuario.email,
      celularFeligres: datosUsuario.celular,
      nuevoPais: nuevaUbicacion.pais,
      nuevaCongregacion: nuevaUbicacion.congregacion,
      nuevoCampo: nuevaUbicacion.campo,
    };

    const emailPromises: Promise<void>[] = [];

    // =======================================================================
    //                   Notificar al Obrero País (si el país cambió)
    // =======================================================================
    if (
      paisCambio &&
      congregacionAnterior &&
      nuevoPais.getDataValue("idObreroEncargado")
    ) {
      const obreroPromise = Usuario.findByPk(
        nuevoPais.getDataValue("idObreroEncargado"),
      )
        .then(async (obreroPais) => {
          if (obreroPais && obreroPais.getDataValue("email")) {
            const nombreObrero = `${
              obreroPais.getDataValue("primerNombre") || ""
            } ${obreroPais.getDataValue("segundoNombre") || ""} ${
              obreroPais.getDataValue("primerApellido") || ""
            } ${obreroPais.getDataValue("segundoApellido") || ""}`
              .replace(/\s+/g, " ")
              .trim();

            const emailPersonalizado = renderTemplate(emailTemplate, {
              ...variablesComunes,
              nombreObrero,
              tipoJurisdiccion: "país",
            });

            await enviarEmail(
              obreroPais.getDataValue("email"),
              "Nuevo Feligrés Transferido - País",
              emailPersonalizado,
            );
            console.log(`Email enviado al Obrero País: ${nombreObrero}`);
          }
        })
        .catch((error) =>
          console.error("Error enviando email al Obrero País:", error),
        );

      emailPromises.push(obreroPromise);
    }

    // =======================================================================
    //                   Notificar al Obrero Congregación (si la congregación cambió)
    // =======================================================================
    if (congregacionCambio && congregacionAnterior) {
      // Obrero Encargado Principal
      if (nuevaCongregacion.getDataValue("idObreroEncargado")) {
        const obreroPromise = Usuario.findByPk(
          nuevaCongregacion.getDataValue("idObreroEncargado"),
        )
          .then(async (obreroCongregacion) => {
            if (
              obreroCongregacion &&
              obreroCongregacion.getDataValue("email")
            ) {
              const nombreObrero = `${
                obreroCongregacion.getDataValue("primerNombre") || ""
              } ${obreroCongregacion.getDataValue("segundoNombre") || ""} ${
                obreroCongregacion.getDataValue("primerApellido") || ""
              } ${obreroCongregacion.getDataValue("segundoApellido") || ""}`
                .replace(/\s+/g, " ")
                .trim();

              const emailPersonalizado = renderTemplate(emailTemplate, {
                ...variablesComunes,
                nombreObrero,
                tipoJurisdiccion: "congregación",
              });

              await enviarEmail(
                obreroCongregacion.getDataValue("email"),
                "Nuevo Feligrés Transferido - Congregación",
                emailPersonalizado,
              );
              console.log(
                `Email enviado al Obrero Congregación Principal: ${nombreObrero}`,
              );
            }
          })
          .catch((error) =>
            console.error(
              "Error enviando email al Obrero Congregación Principal:",
              error,
            ),
          );

        emailPromises.push(obreroPromise);
      }

      // Obrero Encargado Secundario
      if (nuevaCongregacion.getDataValue("idObreroEncargadoDos")) {
        const obreroPromise = Usuario.findByPk(
          nuevaCongregacion.getDataValue("idObreroEncargadoDos"),
        )
          .then(async (obreroCongregacionDos) => {
            if (
              obreroCongregacionDos &&
              obreroCongregacionDos.getDataValue("email")
            ) {
              const nombreObrero = `${
                obreroCongregacionDos.getDataValue("primerNombre") || ""
              } ${obreroCongregacionDos.getDataValue("segundoNombre") || ""} ${
                obreroCongregacionDos.getDataValue("primerApellido") || ""
              } ${obreroCongregacionDos.getDataValue("segundoApellido") || ""}`
                .replace(/\s+/g, " ")
                .trim();

              const emailPersonalizado = renderTemplate(emailTemplate, {
                ...variablesComunes,
                nombreObrero,
                tipoJurisdiccion: "congregación",
              });

              await enviarEmail(
                obreroCongregacionDos.getDataValue("email"),
                "Nuevo Feligrés Transferido - Congregación",
                emailPersonalizado,
              );
              console.log(
                `Email enviado al Obrero Congregación Secundario: ${nombreObrero}`,
              );
            }
          })
          .catch((error) =>
            console.error(
              "Error enviando email al Obrero Congregación Secundario:",
              error,
            ),
          );

        emailPromises.push(obreroPromise);
      }
    }

    // =======================================================================
    //                   Notificar al Obrero Campo (si el campo cambió)
    // =======================================================================
    if (campoCambio && congregacionAnterior) {
      // Obrero Encargado Principal
      if (nuevoCampo.getDataValue("idObreroEncargado")) {
        const obreroPromise = Usuario.findByPk(
          nuevoCampo.getDataValue("idObreroEncargado"),
        )
          .then(async (obreroCampo) => {
            if (obreroCampo && obreroCampo.getDataValue("email")) {
              const nombreObrero = `${
                obreroCampo.getDataValue("primerNombre") || ""
              } ${obreroCampo.getDataValue("segundoNombre") || ""} ${
                obreroCampo.getDataValue("primerApellido") || ""
              } ${obreroCampo.getDataValue("segundoApellido") || ""}`
                .replace(/\s+/g, " ")
                .trim();

              const emailPersonalizado = renderTemplate(emailTemplate, {
                ...variablesComunes,
                nombreObrero,
                tipoJurisdiccion: "campo",
              });

              await enviarEmail(
                obreroCampo.getDataValue("email"),
                "Nuevo Feligrés Transferido - Campo",
                emailPersonalizado,
              );
              console.log(
                `Email enviado al Obrero Campo Principal: ${nombreObrero}`,
              );
            }
          })
          .catch((error) =>
            console.error(
              "Error enviando email al Obrero Campo Principal:",
              error,
            ),
          );

        emailPromises.push(obreroPromise);
      }

      // Obrero Encargado Secundario
      if (nuevoCampo.getDataValue("idObreroEncargadoDos")) {
        const obreroPromise = Usuario.findByPk(
          nuevoCampo.getDataValue("idObreroEncargadoDos"),
        )
          .then(async (obreroCampoDos) => {
            if (obreroCampoDos && obreroCampoDos.getDataValue("email")) {
              const nombreObrero = `${
                obreroCampoDos.getDataValue("primerNombre") || ""
              } ${obreroCampoDos.getDataValue("segundoNombre") || ""} ${
                obreroCampoDos.getDataValue("primerApellido") || ""
              } ${obreroCampoDos.getDataValue("segundoApellido") || ""}`
                .replace(/\s+/g, " ")
                .trim();

              const emailPersonalizado = renderTemplate(emailTemplate, {
                ...variablesComunes,
                nombreObrero,
                tipoJurisdiccion: "campo",
              });

              await enviarEmail(
                obreroCampoDos.getDataValue("email"),
                "Nuevo Feligrés Transferido - Campo",
                emailPersonalizado,
              );
              console.log(
                `Email enviado al Obrero Campo Secundario: ${nombreObrero}`,
              );
            }
          })
          .catch((error) =>
            console.error(
              "Error enviando email al Obrero Campo Secundario:",
              error,
            ),
          );

        emailPromises.push(obreroPromise);
      }
    }

    // Ejecutar todos los emails secuencialmente para evitar conflictos
    for (const emailPromise of emailPromises) {
      await emailPromise;
    }

    let mensajeEmails = "";
    if (emailPromises.length === 0) {
      if (!congregacionAnterior) {
        mensajeEmails =
          "No se enviaron emails porque este es un usuario nuevo (primera asignación).";
      } else if (!paisCambio && !congregacionCambio && !campoCambio) {
        mensajeEmails =
          "No se enviaron emails porque no hubo cambios en la ubicación del usuario.";
      } else {
        mensajeEmails =
          "No se enviaron emails porque los obreros correspondientes no tienen emails configurados.";
      }
    } else {
      mensajeEmails = `Se enviaron ${emailPromises.length} notificaciones a los obreros correspondientes.`;
    }

    console.log(
      `Usuario transferido: ${datosUsuario.nombre}. ${mensajeEmails}`,
    );

    res.json({
      ok: true,
      msg: "Usuario transferido satisfactoriamente",
      mensajeEmails,
      id,
      usuario,
      transferencia: {
        ubicacionAnterior: congregacionAnterior
          ? {
              pais_id: paisAnterior,
              congregacion_id: congregacionAnteriorId,
              campo_id: campoAnterior,
            }
          : null,
        ubicacionNueva: {
          pais_id,
          congregacion_id,
          campo_id,
        },
        cambios: {
          paisCambio,
          congregacionCambio,
          campoCambio,
        },
        emailsEnviados: emailPromises.length,
      },
    });
  } catch (error) {
    console.log("Error en transferirUsuario:", error);

    // Solo hacer rollback si la transacción no ha sido committed
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      console.log(
        "Error durante rollback (posiblemente ya committed):",
        rollbackError,
      );
    }

    res.status(500).json({
      ok: false,
      msg: "Hable con el administrador",
      error: error instanceof Error ? error.message : "Error desconocido",
    });
  }
};

/**
 * Cambia el estado de un feligrés dentro de una transacción gestionada.
 * La transacción se confirma o se revierte siempre; nunca queda abierta.
 */
const cambiarEstadoUsuario = async (
  usuarioId: number,
  idUsuarioActual: number,
  estado: ESTADO_USUARIO_ENUM,
  accion: AUDITORIAUSUARIO_ENUM,
  soloDesde?: ESTADO_USUARIO_ENUM[],
) =>
  db.transaction(async (transaction) => {
    const usuario = await Usuario.findByPk(usuarioId, {
      attributes: ATRIBUTOS_USUARIO_RESPUESTA,
      transaction,
    });
    if (!usuario) return { usuario: null, cambiado: false };
    if (soloDesde && !soloDesde.includes(usuario.getDataValue("estado"))) {
      return { usuario, cambiado: false };
    }

    const estadoAnterior = usuario.getDataValue("estado") as ESTADO_USUARIO_ENUM;
    // Si ya estaba en ese estado no hay cambio que auditar (evita filas repetidas, p. ej. otra fecha de transcendió).
    if (estadoAnterior === estado) return { usuario, cambiado: false };

    await usuario.update({ estado }, { transaction });
    await auditoriaUsuario(usuarioId, idUsuarioActual, accion, transaction, {
      estadoAnterior,
      estadoNuevo: estado,
    });
    return { usuario, cambiado: true };
  });

export const transcendioUsuario = async (req: CustomRequest, res: Response) => {
  const id = Number(req.params.id);

  try {
    if (!(await autorizarSobreUsuario(req, res, id, { permiteASiMismo: false }))) return;

    const { usuario } = await cambiarEstadoUsuario(
      id,
      Number(req.id),
      ESTADO_USUARIO_ENUM.TRANSCENDIO,
      AUDITORIAUSUARIO_ENUM.TRANSCENDIO,
    );
    if (!usuario) {
      return res.status(404).json({ ok: false, msg: `Error al trasender el feligrés` });
    }

    await cerrarSesionesDeUsuario(id, "Usuario marcado como transcendido");
    return res.json({ ok: true, msg: `El feligrés transcendió`, id, usuario });
  } catch (error) {
    console.error("Error al marcar al feligrés como transcendido:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "Hable con el administrador" });
  }
};

export const eliminarUsuario = async (req: CustomRequest, res: Response) => {
  const id = Number(req.params.id);

  try {
    if (!(await autorizarSobreUsuario(req, res, id, { permiteASiMismo: false }))) return;

    const { usuario } = await cambiarEstadoUsuario(
      id,
      Number(req.id),
      ESTADO_USUARIO_ENUM.ELIMINADO,
      AUDITORIAUSUARIO_ENUM.ELIMINACION,
    );
    if (!usuario) {
      return res.status(404).json({ ok: false, msg: `No existe un usuario con el id ${id}` });
    }

    await cerrarSesionesDeUsuario(id, "Usuario eliminado");
    return res.json({ ok: true, msg: `Se elminó el usuario ${id}`, id, usuario });
  } catch (error) {
    console.error("Error al eliminar el usuario:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "Hable con el administrador" });
  }
};

export const actualizarPermisos = async (req: CustomRequest, res: Response) => {
  const id = Number(req.params.id);
  const { usuarioPermiso } = req.body;

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ ok: false, msg: "El id del usuario no es válido." });
  }
  if (
    !Array.isArray(usuarioPermiso) ||
    usuarioPermiso.some((permisoId) => !Number.isInteger(Number(permisoId)) || Number(permisoId) <= 0)
  ) {
    return res.status(400).json({ ok: false, msg: "La lista de permisos no es válida." });
  }
  const permisosNuevos = [...new Set<number>(usuarioPermiso.map(Number))];

  try {
    // La ruta ya exige un permiso de gestión; aquí se protege el permiso ADMINISTRADOR.
    const [actor, permisosActualesDestino, idPermisoAdministrador] = await Promise.all([
      obtenerContextoAutorizacion(req),
      obtenerPermisosDeUsuario(id),
      obtenerIdPermisoAdministrador(),
    ]);
    const motivo = motivoRechazoGestionDeCuenta({
      actor,
      permisosActualesDestino,
      permisosNuevosDestino: permisosNuevos,
      idPermisoAdministrador,
    });
    if (motivo) {
      return res.status(403).json({ ok: false, code: "SIN_PERMISO", msg: motivo });
    }

    const usuario = await db.transaction(async (transaction) => {
      const encontrado = await Usuario.findByPk(id, {
        attributes: ATRIBUTOS_USUARIO_RESPUESTA,
        transaction,
      });
      if (!encontrado) return null;

      await agregarPermisos(id, permisosNuevos, transaction);
      await auditoriaUsuario(
        id,
        Number(req.id),
        AUDITORIAUSUARIO_ENUM.ACTUALIZACION_DE_PERMISOS,
        transaction,
      );
      return encontrado;
    });

    if (!usuario) {
      return res.status(404).json({ ok: false, msg: `No existe un usuario con el id ${id}` });
    }

    // Los permisos nuevos deben regir de inmediato: se cierran las sesiones abiertas.
    await cerrarSesionesDeUsuario(id, "Cambio de permisos");
    return res.json({ ok: true, msg: `Se agregaron los permisos al usuario`, id, usuario });
  } catch (error) {
    console.error("Error al actualizar los permisos:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "Hable con el administrador" });
  }
};

export const activarUsuario = async (req: CustomRequest, res: Response) => {
  const id = Number(req.params.id);

  try {
    if (!(await autorizarSobreUsuario(req, res, id, { permiteASiMismo: false }))) return;

    const { usuario, cambiado } = await cambiarEstadoUsuario(
      id,
      Number(req.id),
      ESTADO_USUARIO_ENUM.ACTIVO,
      AUDITORIAUSUARIO_ENUM.ACTIVACION,
      // Se reactiva a un feligrés eliminado o a uno marcado como transcendido por error.
      ESTADOS_REACTIVABLES,
    );
    if (!usuario) {
      return res.status(404).json({ ok: false, msg: `No existe un usuario con el id ${id}` });
    }

    const nombre = `${usuario.getDataValue("primerNombre")} ${usuario.getDataValue("segundoNombre")} ${usuario.getDataValue("primerApellido")}`;
    if (!cambiado) {
      return res.status(404).json({ ok: false, msg: `El usuario ${nombre} esta activo`, usuario });
    }
    return res.json({ ok: true, msg: `El usuario ${nombre} se activó`, usuario, id: req.id });
  } catch (error) {
    console.error("Error al activar el usuario:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "Hable con el administrador" });
  }
};

export const buscarCorreoElectronico = async (req: Request, res: Response) => {
  const email = req.query.email as string;
  const idUsuario = req.query.idUsuario as string;

  if (!email) {
    return res.status(400).json({
      ok: false,
      msg: `No existe parametro en la petición`,
    });
  }

  try {
    const correoElectronico = await Usuario.findOne({
      attributes: ["email"],
      where: {
        email: email,
        id: { [Op.ne]: idUsuario },
      },
    });

    if (correoElectronico) {
      return res.json({
        ok: false,
        msg: `Ya se encuentra registrado el correo electrónico ${email}`,
      });
    }

    return res.json({
      ok: true,
      msg: `Correo electrónico válido`,
    });
  } catch (error) {
    console.error("Error al buscar el correo electrónico:", error);
    return res.status(500).json({
      ok: false,
      error,
      msg: "Hable con el administrador",
    });
  }
};

/**
 * GET /api/usuarios/:id/auditoria (solo ADMINISTRADOR).
 * Historial de acciones sobre un feligrés: qué se hizo, quién lo hizo y cuándo. En los cambios de
 * estado incluye el estado anterior y el nuevo. Los registros anteriores a la migración 021 los traen en null.
 */
export const getAuditoriaDeUsuario = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ ok: false, msg: "El id del usuario no es válido." });
  }

  try {
    const { limit, offset } = leerPaginacion(req.query);
    const { count, rows } = await AuditoriaUsuario.findAndCountAll({
      where: { usuario_id: id },
      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],
      limit,
      offset,
      raw: true,
    });

    const registros = rows as unknown as Record<string, any>[];
    const idsActores = [...new Set(registros.map((r) => Number(r.usuarioQueRegistra_id)))];
    const actores = idsActores.length
      ? await Usuario.findAll({
          attributes: ["id", "primerNombre", "segundoNombre", "primerApellido", "segundoApellido"],
          where: { id: { [Op.in]: idsActores } },
          raw: true,
        })
      : [];
    const nombrePorId = new Map(
      (actores as unknown as Record<string, any>[]).map((u) => [
        Number(u.id),
        [u.primerNombre, u.segundoNombre, u.primerApellido, u.segundoApellido].filter(Boolean).join(" "),
      ]),
    );

    return res.json({
      ok: true,
      total: count,
      auditoria: registros.map((r) => ({
        id: r.id,
        accion: r.accion,
        estadoAnterior: r.estado_anterior ?? null,
        estadoNuevo: r.estado_nuevo ?? null,
        fecha: r.createdAt,
        realizadoPor: {
          id: r.usuarioQueRegistra_id,
          nombre: nombrePorId.get(Number(r.usuarioQueRegistra_id)) ?? null,
        },
      })),
    });
  } catch (error) {
    console.error("Error al consultar la auditoría del usuario:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "Hable con el administrador" });
  }
};
