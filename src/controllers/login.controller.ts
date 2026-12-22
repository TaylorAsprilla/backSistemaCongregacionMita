import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import bcryptNativo from "bcrypt";
import CategoriaProfesion from "../models/categoriaProfesion.model";
import Usuario from "../models/usuario.model";
import generarJWT from "../helpers/tokenJwt";
import { CustomRequest } from "../middlewares/validar-jwt";
import config from "../config/config";
import * as jwt from "jsonwebtoken";
import enviarEmail from "../helpers/email";
import { Op } from "sequelize";
import generarPassword from "../helpers/generarPassword";
import UsuarioPermiso from "../models/usuarioPermiso.model";
import { ROLES_ID } from "../enum/roles.enum";
import Congregacion from "../models/congregacion.model";
import Campo from "../models/campo.model";
import { guardarInformacionConexion } from "../helpers/guardarInformacionConexion";
import Genero from "../models/genero.model";
import UsuarioCongregacion from "../models/usuarioCongregacion.model";
import Ministerio from "../models/ministerio.model";
import Permiso from "../models/permiso.model";
import Voluntariado from "../models/voluntariado.model";
import Pais from "../models/pais.model";
import TipoMiembro from "../models/tipoMiembro.model";
import EstadoCivil from "../models/estadoCivil.model";
import Nacionalidad from "../models/nacionalidad.model";
import RolCasa from "../models/rolCasa.model";
import GradoAcademico from "../models/gradoAcademico.model";
import TipoDocumento from "../models/tipoDocumento.model";
import UserSession from "../models/userSession.model";
import {
  createUserSession,
  getActiveSessionsWithUserInfo,
  getLocationFromIP,
  getActiveSessionsByEntity,
  invalidateAllUserSessions,
  invalidateSession,
} from "../helpers/session.service";
import { v4 as uuidv4 } from "uuid";
import { ESTADO_USUARIO_ENUM } from "../enum/usuario.enum";
import {
  motivoRechazoGestionDeCuenta,
  obtenerContextoAutorizacion,
  obtenerIdPermisoAdministrador,
  obtenerPermisosDeUsuario,
} from "../services/autorizacion/permisos";
import { leerIdiomaPreferido } from "../services/preferenciasUsuario";
import {
  cerrarSesionPorAdministracion,
  condicionSesiones,
  contarSesiones,
  contarSesionesFiltradas,
  leerFiltrosSesiones,
  leerPaginacionSesiones,
} from "../services/sesionesActivas";
import { GRUPO, tieneAlgunPermiso } from "../services/autorizacion/permisos";

const { verificarLink, jwtSecretReset, imagenEmail, urlCmarLive, ip } =
  config[process.env.NODE_ENV || "development"];

export const login = async (req: Request, res: Response) => {
  const { login, password } = req.body;

  const ipAddress = ip || req.ip;
  const userAgent = req.headers["user-agent"] || "";

  try {
    let entidad;
    let entidadTipo = "usuario";
    let token;

    entidad = await verificarUsuario(login);

    // Si no es un usuario, verificamos si es una congregación
    if (!entidad) {
      entidad = await verificarCongregacion(login);
      entidadTipo = "congregacion";
    }

    // La respuesta es la misma si la cuenta no existe, si la contraseña no coincide o
    // si el usuario no está activo: así no se revela qué cuentas existen.
    if (!entidad || !(await credencialesValidas(entidad, entidadTipo, password))) {
      return res.status(404).json({
        ok: false,
        code: "CREDENCIALES_INVALIDAS",
        msg: MSG_CREDENCIALES_INVALIDAS,
      });
    }

    const idEntidad = entidad.getDataValue("id");
    const emailEntidad = entidad.getDataValue("email") || "";

    // ========================================
    // NUEVA LÓGICA: Sistema de sesión única
    // ========================================

    // 1. Calcular fecha de expiración del token (12 horas por defecto)
    const expirationHours = 12;
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + expirationHours);

    // 2. Crear sesión NORMAL (invalida automáticamente sesiones NORMAL anteriores)
    const sessionParams: any = {
      tipoEntidad: entidadTipo,
      sessionType: "NORMAL",
      isLoginCodeQr: false,
      ip: ipAddress,
      userAgent: userAgent,
      expiresAt: expiresAt,
    };

    // Asignar el ID correcto según el tipo de entidad
    if (entidadTipo === "usuario") {
      sessionParams.idUsuario = idEntidad;
    } else {
      sessionParams.idCongregacion = idEntidad;
    }

    const { sessionId, session } = await createUserSession(sessionParams);

    // 3. Generar JWT con sessionId incluido en el payload
    token = await generarJWT(
      idEntidad,
      login,
      sessionId,
      emailEntidad,
      `${expirationHours}h`,
    );

    // ========================================
    // Mantener auditoría existente
    // ========================================
    try {
      await guardarInformacionConexion(
        ipAddress,
        userAgent,
        entidadTipo === "usuario" ? entidad : null,
        entidadTipo === "congregacion" ? entidad : null,
      );
    } catch (error) {
      console.error("Error al guardar información de conexión:", error);
      // No bloqueamos el login si falla la auditoría
    }

    // Idioma guardado en el perfil (null = sin preferencia). Solo los usuarios tienen perfil;
    // la lectura nunca lanza, así que no puede impedir el login.
    const idiomaPreferido =
      entidadTipo === "usuario" ? await leerIdiomaPreferido(Number(idEntidad)) : null;

    // Devolvemos la respuesta
    res.json({
      ok: true,
      token: token,
      entidadTipo,
      usuario: entidad,
      idiomaPreferido,
      sessionInfo: {
        sessionId: sessionId,
        sessionType: "NORMAL",
        isLoginCodeQr: false,
        expiresAt: expiresAt,
        device: session.getDataValue("dispositivo"),
        browser: session.getDataValue("navegador"),
        location: {
          pais: session.getDataValue("pais"),
          ciudad: session.getDataValue("ciudad"),
          region: session.getDataValue("region"),
        },
        ip: ipAddress,
      },
    });

    console.info(
      `Login exitoso: Tipo de entidad: ${entidadTipo}, ID: ${idEntidad}, Login: ${login}, SessionId: ${sessionId}, Ubicación: ${session.getDataValue("ciudad")}, ${session.getDataValue("pais")}`,
    );
  } catch (error) {
    console.error("Error al realizar el inicio de sesión:", error);
    res.status(500).json({
      ok: false,
      msg: "Hable con el administrador",
      error,
    });
  }
};

export const renewToken = async (req: CustomRequest, res: Response) => {
  const idUsuario = req.id;
  const login = req.login;

  const { body } = req;

  let token;
  let buscarUsuario;
  let buscarCongregacion;

  try {
    buscarUsuario = await Usuario.findOne({
      include: [
        {
          model: Genero,
          as: "genero",
          attributes: ["id", "genero"],
          required: false,
        },
        {
          model: EstadoCivil,
          as: "estadoCivil",
          attributes: ["id", "estadoCivil", "estado"],
          required: false,
        },
        {
          model: Nacionalidad,
          as: "nacionalidad",
          attributes: ["nombre"],
          required: false,
        },
        {
          model: RolCasa,
          as: "rolCasa",
          attributes: ["id", "rolCasa", "estado"],
          required: false,
        },
        {
          model: TipoMiembro,
          as: "tipoMiembro",
          attributes: ["id", "miembro", "estado"],
          required: false,
        },
        {
          model: GradoAcademico,
          as: "gradoAcademico",
          attributes: ["id", "gradoAcademico", "estado"],
          required: false,
        },
        {
          model: TipoDocumento,
          as: "tipoDocumento",
          attributes: ["id", "documento", "estado"],
          required: false,
        },
        {
          model: CategoriaProfesion,
          as: "categoriaProfesion",
          attributes: ["id", "nombre", "descripcion"],
          required: false,
        },
        {
          model: UsuarioCongregacion,
          as: "usuarioCongregacion",
          attributes: ["usuario_id", "pais_id", "congregacion_id", "campo_id"],
          required: false,
        },
        {
          model: Ministerio,
          as: "usuarioMinisterio",
          attributes: ["id", "ministerio"],
          required: false,
        },
        {
          model: Permiso,
          as: "usuarioPermiso",
          attributes: ["id", "permiso"],
          required: false,
        },
        {
          model: Voluntariado,
          as: "usuarioVoluntariado",
          attributes: ["id", "nombreVoluntariado"],
          required: false,
        },
        {
          model: Pais,
          as: "usuarioCongregacionPais",
          attributes: ["id", "pais", "idDivisa", "idObreroEncargado"],
          through: {
            attributes: [
              "usuario_id",
              "pais_id",
              "congregacion_id",
              "campo_id",
            ],
          },
          required: true,
        },
        {
          model: Congregacion,
          as: "usuarioCongregacionCongregacion",
          attributes: [
            "id",
            "congregacion",
            "idObreroEncargado",
            "idObreroEncargadoDos",
          ],
          through: {
            attributes: [
              "usuario_id",
              "pais_id",
              "congregacion_id",
              "campo_id",
            ],
          },
          required: true,
        },
      ],
      attributes: [
        "id",
        "primerNombre",
        "segundoNombre",
        "primerApellido",
        "segundoApellido",
        "fechaNacimiento",
        "numeroCelular",
        "numeroDocumento",
        "telefonoCasa",
        "direccion",
        "ciudadDireccion",
        "departamentoDireccion",
        "codigoPostalDireccion",
        "paisDireccion",
        "direccionPostal",
        "ciudadPostal",
        "departamentoPostal",
        "codigoPostal",
        "paisPostal",
        "anoConocimiento",
        "ocupacion",
        "esJoven",
        "foto",
        "estado",
        "email",
        "login",
        "especializacionEmpleo",
      ],
      where: {
        login: login,
      },
    });

    if (buscarUsuario) {
      // Reutilizar sessionId existente del token actual
      const sessionId = req.sessionId || "";
      const email = buscarUsuario.getDataValue("email") || "";

      token = await generarJWT(
        idUsuario,
        buscarUsuario.getDataValue("login"),
        sessionId,
        email,
      );

      res.json({
        ok: true,
        token,
        usuario: buscarUsuario,
        // Idioma guardado en el perfil (null = sin preferencia); la lectura nunca lanza.
        idiomaPreferido: await leerIdiomaPreferido(Number(buscarUsuario.getDataValue("id"))),
      });
    } else {
      buscarCongregacion = await Congregacion.findOne({
        where: {
          email: login,
        },
      });

      if (buscarCongregacion) {
        // Reutilizar sessionId existente del token actual
        const sessionId = req.sessionId || "";
        const email = buscarCongregacion.getDataValue("email") || "";

        token = await generarJWT(idUsuario, email, sessionId, email);
        res.json({
          ok: true,
          token,
          congregacion: buscarCongregacion,
          // Las congregaciones no tienen perfil: el idioma queda solo en el navegador.
          idiomaPreferido: null,
        });
      } else {
        res.status(404).json({
          ok: false,
          msg: "Usuario o congregación no encontrados",
        });
      }
    }
  } catch (error) {
    console.error("Error al renovar el token:", error);
    return res.status(500).json({
      ok: false,
      msg: "Error interno del servidor",
      error: error || "Error desconocido",
    });
  }
};

export const crearLogin = async (req: CustomRequest, res: Response) => {
  const { idUsuario, login, password } = req.body;

  let actualizacionUsuario = {};
  let email: string = "";
  let nombre: string = "";

  try {
    const usuarioDestinoId = Number(idUsuario);
    if (!Number.isInteger(usuarioDestinoId) || usuarioDestinoId <= 0) {
      return res.status(400).json({ ok: false, msg: "El número Mita no es válido." });
    }
    const motivo = await motivoRechazoCredenciales(req, usuarioDestinoId);
    if (motivo) {
      return res.status(403).json({ ok: false, code: "SIN_PERMISO", msg: motivo });
    }

    const loginExistente = await verificarUsuario(login);

    if (loginExistente) {
      return res.status(404).json({
        ok: false,
        msg: "Ya existe un usuario con ese nombre de usuario. Por favor, seleccione otro nombre de usuario",
      });
    }

    // Actualiza la contraseña si se proporcionó
    if (login && password) {
      const salt = bcrypt.genSaltSync();
      const hashedPassword = bcrypt.hashSync(password, salt);
      actualizacionUsuario = { login, password: hashedPassword };
    } else {
      actualizacionUsuario = { login };
    }

    // Actualiza el usuario
    const usuarioActualizado = await Usuario.update(actualizacionUsuario, {
      where: { id: idUsuario },
    });

    if (usuarioActualizado[0] === 0) {
      return res.status(404).json({
        ok: false,
        msg: `No se encontró un usuario con el número Mita ${idUsuario}`,
      });
    }

    // Las credenciales cambiaron: se cierran las sesiones abiertas de esa cuenta.
    await cerrarSesionesDeUsuario(usuarioDestinoId, "Cambio de credenciales");

    const usuario = await Usuario.findByPk(idUsuario);
    email = usuario?.getDataValue("email");
    nombre = `${usuario?.getDataValue("primerNombre") || ""} 
    ${usuario?.getDataValue("segundoNombre") || ""}
    ${usuario?.getDataValue("primerApellido") || ""} 
    ${usuario?.getDataValue("segundoApellido") || ""}`;

    const html = `
            <div
                style="
                  max-width: 100%;
                  width: 600px;
                  margin: 0 auto;
                  box-sizing: border-box;
                  font-family: Arial, Helvetica, 'sans-serif';
                  font-weight: normal;
                  font-size: 16px;
                  line-height: 22px;
                  color: #252525;
                  word-wrap: break-word;
                  word-break: break-word;
                  text-align: justify;
                "
              >
                <div style="text-align: center">
                  <img
                    src="${imagenEmail}"
                    alt="CMAR Multimedia"
                    style="text-align: center; width: 100px"
                  />
                </div>
                <h3>Bienvenido(a) a CMAR LIVE</h3>
                <p>Hola, ${nombre}</p>
                <p>
                  Le damos la bienvenida a <b>CMAR LIVE</b> donde podrá disfrutar de los servicios,
                  vigilias y eventos especiales de la Congregación Mita.
                </p>
              
                <div>
                  <p><b>Credenciales de ingreso:</b></p>
                  <ul style="list-style: none">
                    <li>
                      <b>Link de Acceso:&nbsp; </b> <a href="${urlCmarLive}">cmar.live</a>
                    </li>
                    <li><b>Usuario:&nbsp; </b> ${email}</li>
                    <li><b>Contraseña:&nbsp;</b> ${password}</li>
                  </ul>
              
                  <p>
                    Recuerde que estas credenciales son personales, para uso único y exclusivo
                    del beneficiario solicitante; si notamos un uso inadecuado de la cuenta
                    aprobada, nos veremos en la necesidad de cancelar su acceso a la
                    plataforma indefinidamente.
                  </p>
                  <p
                    style="
                      margin: 30px 0 12px 0;
                      padding: 0;
                      color: #252525;
                      font-family: Arial, Helvetica, 'sans-serif';
                      font-weight: normal;
                      word-wrap: break-word;
                      word-break: break-word;
                      font-size: 12px;
                      line-height: 16px;
                      color: #909090;
                    "
                  >
                    Nota: No responda a este correo electrónico. Si tiene alguna duda, póngase
                    en contacto con nosotros mediante nuestro correo electrónico
                    <a href="mailto:cmar.live@congregacionmita.com">
                      cmar.live@congregacionmita.com</a
                    >
                  </p>
              
                  <br />
                  Cordialmente, <br />
                  <b>Congregación Mita, Inc.</b>
                </div>
              </div>`;

    await enviarEmail(email, "Acceso a CMAR Live", html);

    return res.json({
      ok: true,
      msg: "Credenciales actualizadas con éxito",
      usuario: usuarioActualizado,
    });
  } catch (error) {
    console.error("Error al actualizar las credenciales:", error);
    return res.status(500).json({
      ok: false,
      msg: "Error al actualizar las credenciales, por favor contacta al administrador",
      error,
    });
  }
};

export const forgotPassword = async (req: Request, res: Response) => {
  const { body } = req;
  const { login } = body;
  const mensaje =
    "Verifique su correo electrónico para obtener el enlace para restablecer su contraseña";

  let usuario: any;
  let token: any;
  let email: string = "";
  let nombre: string = "";
  let isUsuario: boolean = true;
  let linkVerificarToken: string = "";

  try {
    usuario = await verificarUsuario(login);

    // Si no se encuentra el usuario, verificar si pertenece a una congregación
    if (!usuario) {
      usuario = await verificarCongregacion(login);
      isUsuario = false;

      // Si tampoco se encuentra la congregación, devolver error

      if (!usuario) {
        return res.status(404).json({
          ok: false,
          msg: "No se encuentra registrada la cuenta de usuario",
        });
      }
    }

    // Generar token de reset con sessionId temporal
    const sessionId = uuidv4();
    // Se asigna a la variable externa (no se declara otra): es el destinatario del correo.
    email = usuario.getDataValue("email") || "";

    // Sin correo registrado no hay a dónde enviar el enlace: se avisa en vez de fingir el envío.
    if (!email) {
      return res.status(400).json({
        ok: false,
        msg: "La cuenta no tiene un correo electrónico registrado. Comuníquese con el administrador.",
      });
    }

    token = await generarJWT(
      usuario.getDataValue("id"),
      login,
      sessionId,
      email,
      "10m",
      jwtSecretReset,
    );

    // Actualizar el token de restablecimiento en la base de datos
    if (isUsuario) {
      await Usuario.update(
        { resetToken: token },
        { where: { id: usuario.id } },
      );
    } else {
      await Congregacion.update(
        { resetToken: token },
        { where: { id: usuario.id } },
      );
    }

    usuario.getDataValue("resetToken");

    linkVerificarToken = verificarLink + token;

    nombre = isUsuario
      ? ["primerNombre", "segundoNombre", "primerApellido", "segundoApellido"]
          .map((campo) => usuario.getDataValue(campo))
          .filter(Boolean)
          .join(" ")
      : usuario.getDataValue("congregacion");
  } catch (error) {
    console.error("Error al preparar el restablecimiento de contraseña:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "Hable con el administrador",
    });
  }

  try {
    // Envío de Email
    const html = `
            <div
              style="
                max-width: 100%;
                width: 600px;
                margin: 0 auto;
                box-sizing: border-box;
                font-family: Arial, Helvetica, 'sans-serif';
                font-weight: normal;
                font-size: 16px;
                line-height: 22px;
                color: #252525;
                word-wrap: break-word;
                word-break: break-word;
                text-align: justify;
              "
            >
              <div style="text-align: center">
                <img
                  src="${imagenEmail}"
                  alt="CMAR Multimedia"
                  style="text-align: center; width: 100px"
                />
              </div>
              <h3>Restablece tu contraseña</h3>
              <p>Hola, ${nombre}</p>
              <p>
                Has solicitado restablecer tu contraseña y se te ha enviado un correo para
                restablecerla. Haz clic en el siguiente enlace para completar el
                restablecimiento de tu contraseña.
              </p>
            
              <div
                title="Restablecer Contraseña"
                style="text-align: center; margin: 24px 0 40px 0; padding: 0"
              >
                <a
                  href="${linkVerificarToken}"
                  style="
                    display: inline-block;
                    margin: 0 auto;
                    min-width: 180px;
                    line-height: 28px;
                    border-radius: 22px;
                    padding: 8px 16px 7px 16px;
                    vertical-align: middle;
                    background-color: #0072de;
                    color: #fff;
                    box-sizing: border-box;
                    text-align: center;
                    text-decoration: none;
                    font-family: Arial, Helvetica, 'sans-serif';
                    font-weight: normal;
                    word-wrap: break-word;
                    word-break: break-all;
                  "
                  target="_blank"
                >
                  Restablecer contraseña
                </a>
              </div>
            
              <p>
                Si el enlace anterior no funciona, introduzca la dirección su navegador.
              </p>
            
              <a href="${linkVerificarToken}">${linkVerificarToken}</a>
            
              <p>
                Este vínculo de restablecimiento de contraseña solo es válido durante 10
                minutos tras la recepción de este correo electrónico. <br />Si no nos has
                pedido restablecer tu contraseña, restablécela ahora para mantener protegida
                la cuenta.
              </p>
            
              <p
                style="
                  margin: 0 0 24px 0;
                  padding: 0;
                  color: #252525;
                  font-family: Arial, Helvetica, 'sans-serif';
                  font-weight: normal;
                  word-wrap: break-word;
                  word-break: break-word;
                  font-size: 12px;
                  line-height: 16px;
                  color: #909090;
                "
              >
                Nota: No responda a este correo electrónico. Si tiene alguna duda, póngase
                en contacto con nosotros mediante nuestro correo electrónico <a href="mailto:cmar.live@congregacionmita.com">
                  cmar.live@congregacionmita.com</a
                >
              </p>
            
                <br />
                <b>Congregación Mita, Inc.</b>
              </p>
            </div>`;
    // exigirEntrega: si el servidor de correo no acepta el mensaje, se informa en vez de responder "OK".
    await enviarEmail(email, "Restablece tu contraseña", html, undefined, true);
  } catch (error) {
    console.error("No se pudo enviar el correo de restablecimiento:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "No se pudo enviar el correo electrónico",
    });
  }

  // El enlace de restablecimiento viaja SOLO por correo. Nunca se devuelve en la respuesta:
  // quien lo recibiera podría cambiar la contraseña sin tener acceso al correo de la cuenta.
  res.json({
    ok: true,
    msg: mensaje,
  });
};

export const crearNuevoPassword = async (req: Request, res: Response) => {
  const { nuevoPassword } = req.body;
  const resetToken = req.header("x-reset") as string;

  let usuario;
  let entidad;
  let salt;
  let hashedPassword;
  let tokenPayload;

  if (!resetToken || !nuevoPassword) {
    return res.status(404).json({
      ok: false,
      msg: "Todos los campos son requeridos",
    });
  }

  try {
    tokenPayload = jwt.verify(resetToken, jwtSecretReset);
    usuario = await Usuario.findOne({
      where: {
        resetToken,
      },
    });

    if (!usuario) {
      entidad = await Congregacion.findOne({
        where: {
          resetToken,
        },
      });
    } else {
      entidad = usuario;
    }

    if (!entidad) {
      return res.status(404).json({
        ok: false,
        msg: "El vínculo de restablecimiento de contraseña ha expirado o es inválido. Por favor, vuelva a solicitar el restablecimiento de la contraseña.",
      });
    }
  } catch (error) {
    return res.status(404).json({
      ok: false,
      msg: `El vínculo de restablecimiento de contraseña ha <b>expirado.</b>
             Recuerda que el vínculo es válido durante 10 minutos tras la recepción del correo electrónico.</p>
            <p> Por favor vuelva a reestablecer la contraseña</p>`,
    });
  }

  try {
    hashedPassword = await bcrypt.hash(String(nuevoPassword), 10);

    // Actualizar la contraseña y anular el enlace: es de un solo uso.
    await entidad.update({ password: hashedPassword, resetToken: null });

    // La contraseña anterior deja de servir: se cierran las sesiones abiertas de la cuenta.
    try {
      await invalidateAllUserSessions(
        usuario ? Number(entidad.getDataValue("id")) : undefined,
        usuario ? undefined : Number(entidad.getDataValue("id")),
        "Restablecimiento de contraseña",
      );
    } catch (error) {
      console.error("No se pudieron cerrar las sesiones tras el restablecimiento.");
    }
  } catch (error) {
    console.error("Error al restablecer la contraseña:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "Hable con el administrador",
    });
  }
  // No se devuelve la cuenta: incluiría la contraseña cifrada.
  res.json({
    ok: true,
    msg: "La contraseña se cambió satisfactoriamente",
  });
};

export const cambiarPassword = async (req: CustomRequest, res: Response) => {
  const { passwordAntiguo, passwordNuevo, login } = req.body;

  let entidad;
  let entidadActualizada;
  let isUsuario;

  if (!passwordAntiguo || !passwordNuevo || !login) {
    return res.status(400).json({
      ok: false,
      msg: "Todos los campos son requeridos",
    });
  }

  try {
    entidad = await verificarUsuario(login);

    // Si no se encuentra el usuario, verificar si pertenece a una congregación
    if (!entidad) {
      entidad = await verificarCongregacion(login);
      isUsuario = false;

      if (!entidad) {
        return res.status(404).json({
          ok: false,
          msg: "No se encuentra registrada la cuenta de usuario",
        });
      }
    }
  } catch (error) {
    return res.status(500).json({
      ok: false,
      msg: `No existe el usuario ${login}`,
      error: error,
    });
  }

  // Cada quien cambia solo su propia contraseña: la cuenta debe ser la de la sesión.
  if (Number(entidad.getDataValue("id")) !== Number(req.id)) {
    return res.status(403).json({
      ok: false,
      code: "SIN_PERMISO",
      msg: "Solo puede cambiar su propia contraseña.",
    });
  }

  try {
    const validarPassword = await bcrypt.compare(
      String(passwordAntiguo),
      entidad.getDataValue("password") || HASH_SIN_CUENTA,
    );

    if (!validarPassword) {
      return res.status(400).json({
        ok: false,
        msg: "La contraseña antigua no es válida",
      });
    }

    const passwordHashed = await bcrypt.hash(String(passwordNuevo), 10);

    // Actualizar la contraseña en la base de datos
    await entidad.update({ password: passwordHashed });

    res.json({
      ok: true,
      msg: "La contraseña se cambió satisfactoriamente",
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      msg: "No se cambió la contraseña, hable con el administrador",
      error: error,
    });
  }
};

export const resetPassword = async (req: CustomRequest, res: Response) => {
  const { body } = req;
  const { passwordNuevo, login } = body;

  try {
    const usuario = await Usuario.findOne({
      attributes: ["id", "login"],
      where: {
        login: login,
      },
    });
    if (!usuario) {
      return res.status(404).json({
        ok: false,
        msg: "Usuario no encontrado",
      });
    }

    const usuarioId = Number(usuario.getDataValue("id"));
    const motivo = await motivoRechazoCredenciales(req, usuarioId);
    if (motivo) {
      return res.status(403).json({ ok: false, code: "SIN_PERMISO", msg: motivo });
    }

    const passwordHash = await bcrypt.hash(String(passwordNuevo), 10);
    await usuario.update({ password: passwordHash, resetToken: null });

    // La contraseña anterior deja de servir: se cierran las sesiones abiertas.
    await cerrarSesionesDeUsuario(usuarioId, "Restablecimiento de contraseña");

    res.json({
      ok: true,
      msg: "La contraseña se cambió satisfactoriamente",
      usuario: { id: usuarioId, login: usuario.getDataValue("login") },
    });
  } catch (error) {
    console.error("Error al cambiar la contraseña:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: "Hubo un problema al cambiar la contraseña",
    });
  }
};

export const envioDeCredenciales = async (req: Request, res: Response) => {
  const { body } = req;
  let usuarios = [];
  let cantidad;
  let permisosObreroCongregacion: string = ROLES_ID.OBRERO_CIUDAD;
  let permisosObreroCampo: string = ROLES_ID.OBRERO_CAMPO;

  try {
    const { count, rows } = await Usuario.findAndCountAll({
      attributes: [
        "id",
        "primerNombre",
        "segundoNombre",
        "primerApellido",
        "segundoApellido",
        "email",
        "login",
      ],
      where: {
        login: "",
        email: { [Op.ne]: "" },
      },
    });
    usuarios = rows;
    cantidad = count;
  } catch (error) {
    console.error("Error en la búsqueda de usuarios sin login:", (error as Error)?.message);
    return res.status(500).json({
      ok: false,
      msg: `Error en la busqueda de usuarios sin login`,
    });
  }

  // Antes se usaba `forEach(async …)`: las promesas no se esperaban, la respuesta salía antes de
  // terminar y un error intentaba responder dos veces o quedaba sin capturar (y podía tumbar el
  // proceso). Ahora se procesa de uno en uno y los fallos se acumulan en el resultado.
  const errores: { id: number; etapa: "credenciales" | "permisos" | "correo" }[] = [];
  let enviadas = 0;

  if (!!usuarios.length) {
    for (const usuario of usuarios) {
      let email = usuario.getDataValue("email");
      let login = usuario.getDataValue("login");
      let id = usuario.getDataValue("id");
      let nombre = `
              ${usuario.getDataValue("primerNombre")}
              ${usuario.getDataValue("segundoNombre")}
              ${usuario.getDataValue("primerApellido")}
              ${usuario.getDataValue("segundoApellido")}
              `;

      let obreroEncargadoCongregacion = await Congregacion.findOne({
        where: { idObreroEncargado: id },
      });

      let obreroEncargadoCampo = await Campo.findOne({
        where: { idObreroEncargado: id },
      });

      if (!!email && !login) {
        const salt = bcrypt.genSaltSync();
        const password = generarPassword();
        const passwordEncriptada = bcrypt.hashSync(password, salt);
        try {
          await usuario.update({
            login: email,
            password: passwordEncriptada,
          });
        } catch (error) {
          console.error(`Error al crear las credenciales del usuario ${id}:`, (error as Error)?.message);
          errores.push({ id, etapa: "credenciales" });
          continue;
        }

        try {
          // Guarda los permisos
          if (!!obreroEncargadoCongregacion) {
            await UsuarioPermiso.create({
              usuario_id: id,
              permiso_id: permisosObreroCongregacion,
            });
          } else if (!!obreroEncargadoCampo) {
            await UsuarioPermiso.create({
              usuario_id: id,
              permiso_id: permisosObreroCampo,
            });
          }
        } catch (error) {
          console.error(`Error al asignar permisos al usuario ${id}:`, (error as Error)?.message);
          errores.push({ id, etapa: "permisos" });
        }

        try {
          const html = `
            <div
                style="
                  max-width: 100%;
                  width: 600px;
                  margin: 0 auto;
                  box-sizing: border-box;
                  font-family: Arial, Helvetica, 'sans-serif';
                  font-weight: normal;
                  font-size: 16px;
                  line-height: 22px;
                  color: #252525;
                  word-wrap: break-word;
                  word-break: break-word;
                  text-align: justify;
                "
              >
                <div style="text-align: center">
                  <img
                    src="${imagenEmail}"
                    alt="CMAR Multimedia"
                    style="text-align: center; width: 100px"
                  />
                </div>
                <h3>Bienvenido(a) a CMAR LIVE</h3>
                <p>Hola, ${nombre}</p>
                <p>
                  Le damos la bienvenida a <b>CMAR LIVE</b> donde podrá disfrutar de los servicios,
                  vigilias y eventos especiales de la Congregación Mita.
                </p>
              
                <div>
                  <p><b>Credenciales de ingreso:</b></p>
                  <ul style="list-style: none">
                    <li>
                      <b>Link de Acceso:&nbsp; </b> <a href="${urlCmarLive}">cmar.live</a>
                    </li>
                    <li><b>Usuario:&nbsp; </b> ${email}</li>
                    <li><b>Contraseña:&nbsp;</b> ${password}</li>
                  </ul>
              
                  <p>
                    Recuerde que estas credenciales son personales, para uso único y exclusivo
                    del beneficiario solicitante; si notamos un uso inadecuado de la cuenta
                    aprobada, nos veremos en la necesidad de cancelar su acceso a la
                    plataforma indefinidamente.
                  </p>
                  <p
                    style="
                      margin: 30px 0 12px 0;
                      padding: 0;
                      color: #252525;
                      font-family: Arial, Helvetica, 'sans-serif';
                      font-weight: normal;
                      word-wrap: break-word;
                      word-break: break-word;
                      font-size: 12px;
                      line-height: 16px;
                      color: #909090;
                    "
                  >
                    Nota: No responda a este correo electrónico. Si tiene alguna duda, póngase
                    en contacto con nosotros mediante nuestro correo electrónico
                    <a href="mailto:cmar.live@congregacionmita.com">
                      cmar.live@congregacionmita.com</a
                    >
                  </p>
              
                  <br />
                  Cordialmente, <br />
                  <b>Congregación Mita, Inc.</b>
                </div>
              </div>`;

          await enviarEmail(email, "Registro Exitoso", html);
          enviadas++;
        } catch (error) {
          console.error(`Error al enviar el correo de credenciales al usuario ${id}:`, (error as Error)?.message);
          errores.push({ id, etapa: "correo" });
        }
      }
    }
  }
  res.json({
    cantidad,
    ok: errores.length === 0,
    msg: errores.length ? "Credenciales creadas con errores" : "Credenciales creadas",
    enviadas,
    errores,
    usuarios,
  });
};

/**
 * Endpoint de Logout
 *
 * Invalida la sesión actual del usuario, evitando que el token
 * pueda ser usado nuevamente en futuras peticiones.
 *
 * Requiere autenticación JWT (validarJWT middleware)
 *
 * Respuesta exitosa:
 * {
 *   success: true,
 *   message: "Sesión cerrada correctamente"
 * }
 *
 * Respuesta de error:
 * {
 *   success: false,
 *   code: "LOGOUT_ERROR",
 *   message: "Error al cerrar sesión"
 * }
 */
export const logout = async (req: CustomRequest, res: Response) => {
  try {
    const sessionId = req.sessionId;
    const idUsuario = req.id;

    // Validar que tenemos sessionId (debería estar presente por el middleware)
    if (!sessionId || !idUsuario) {
      return res.status(400).json({
        success: false,
        code: "INVALID_REQUEST",
        message: "Sesión no válida",
      });
    }

    // Importar el servicio de sesiones
    const { invalidateSession } = require("../helpers/session.service");

    // Invalidar la sesión actual
    const wasInvalidated = await invalidateSession(sessionId, idUsuario);

    if (!wasInvalidated) {
      return res.status(404).json({
        success: false,
        code: "SESSION_NOT_FOUND",
        message: "No se encontró la sesión activa",
      });
    }

    console.info(
      `Logout exitoso: Usuario ${idUsuario}, SessionId: ${sessionId}`,
    );

    res.json({
      success: true,
      message: "Sesión cerrada correctamente",
    });
  } catch (error) {
    console.error("Error en logout:", error);
    res.status(500).json({
      success: false,
      code: "LOGOUT_ERROR",
      message: "Error al cerrar sesión",
      error: error instanceof Error ? error.message : "Error desconocido",
    });
  }
};

/**
 * Endpoint para verificar el estado de la sesión actual
 *
 * Permite al frontend verificar periódicamente si la sesión sigue activa.
 * Útil para implementar polling y detectar cuando la sesión fue invalidada.
 *
 * Requiere autenticación JWT (validarJWT middleware)
 *
 * Respuesta exitosa:
 * {
 *   ok: true,
 *   sessionActive: true,
 *   message: "Sesión activa",
 *   sessionInfo: {
 *     sessionId: string,
 *     location: { pais, ciudad, region },
 *     device: { navegador, so, dispositivo },
 *     ip: string,
 *     createdAt: Date,
 *     lastActivityAt: Date
 *   }
 * }
 *
 * Si la sesión fue invalidada, el middleware validarJWT retornará 401
 */
export const checkSession = async (req: CustomRequest, res: Response) => {
  try {
    const sessionId = req.sessionId;
    const idUsuario = req.id;

    // Si llegamos aquí, es porque el middleware validarJWT ya validó la sesión
    // y confirmó que está activa. Ahora obtenemos los detalles completos.

    const session = await UserSession.findOne({
      where: {
        sessionId,
        idUsuario,
        isActive: true,
      },
      attributes: [
        "sessionId",
        "navegador",
        "so",
        "dispositivo",
        "tipoDispositivo",
        "pais",
        "ciudad",
        "region",
        "ip",
        "isp",
        "createdAt",
        "lastActivityAt",
        "expiresAt",
      ],
    });

    if (!session) {
      return res.status(404).json({
        ok: false,
        sessionActive: false,
        message: "Sesión no encontrada",
      });
    }

    res.json({
      ok: true,
      sessionActive: true,
      message: "Sesión activa",
      sessionInfo: {
        sessionId: session.getDataValue("sessionId"),
        location: {
          pais: session.getDataValue("pais"),
          ciudad: session.getDataValue("ciudad"),
          region: session.getDataValue("region"),
        },
        device: {
          navegador: session.getDataValue("navegador"),
          so: session.getDataValue("so"),
          dispositivo: session.getDataValue("dispositivo"),
          tipoDispositivo: session.getDataValue("tipoDispositivo"),
        },
        ip: session.getDataValue("ip"),
        isp: session.getDataValue("isp"),
        createdAt: session.getDataValue("createdAt"),
        lastActivityAt: session.getDataValue("lastActivityAt"),
        expiresAt: session.getDataValue("expiresAt"),
      },
    });
  } catch (error) {
    console.error("Error en checkSession:", error);
    return res.status(500).json({
      ok: false,
      message: "Error al verificar la sesión",
    });
  }
};

/**
 * Obtiene todas las sesiones activas con información de usuario y congregación
 *
 * Endpoint para administradores que muestra:
 * - Total de sesiones activas
 * - Sesiones inactivas de las últimas 48 horas
 * - Nombre completo del usuario
 * - Congregación (país, ciudad/congregación, campo)
 * - Ubicación del login (país, ciudad, región)
 * - Dispositivo (navegador, SO, tipo)
 * - Red (IP, ISP)
 * - Fechas (creación, última actividad, expiración)
 *
 * GET /api/login/active-sessions
 */
export const getActiveSessions = async (req: CustomRequest, res: Response) => {
  try {
    // Los contadores son reales (COUNT sobre la tabla), no el tamaño de la página.
    const conteo = await contarSesiones();

    // El detalle (nombres, correos, IP, ubicación) es solo para la administración de
    // multimedia. El resto de sesiones recibe únicamente los números: la pantalla de
    // inicio los usa para mostrar cuántas personas están conectadas.
    const contexto = await obtenerContextoAutorizacion(req);
    if (!tieneAlgunPermiso(contexto, GRUPO.ADMIN_MULTIMEDIA)) {
      return res.json({ ok: true, ...conteo, sessions: [] });
    }

    const consulta = req.query as Record<string, unknown>;
    const { limit, offset } = leerPaginacionSesiones(consulta);
    const filtros = leerFiltrosSesiones(consulta);
    const ahora = new Date();
    const [stats, totalFiltrado] = await Promise.all([
      getActiveSessionsWithUserInfo(limit, offset, condicionSesiones(filtros, ahora)),
      contarSesionesFiltradas(filtros, ahora),
    ]);

    return res.json({
      ok: true,
      ...conteo,
      // Total de sesiones que cumplen los filtros `tipo` y `estado` (base de la paginación).
      totalFiltrado,
      filtros,
      limit,
      offset,
      sessions: stats.sessions,
    });
  } catch (error) {
    console.error("Error al obtener sesiones activas:", error);
    return res.status(500).json({
      ok: false,
      message: "Error al obtener sesiones activas",
    });
  }
};

/**
 * Verifica si hay sesiones activas antes de hacer login
 *
 * Este endpoint valida las credenciales del usuario/congregación
 * y retorna información sobre sesiones activas existentes sin cerrarlas.
 * Permite al frontend mostrar una modal de confirmación.
 *
 * POST /api/login/check-sessions-before-login
 *
 * Body:
 * {
 *   login: string,
 *   password: string
 * }
 *
 * Response con sesiones activas:
 * {
 *   ok: true,
 *   hasActiveSessions: true,
 *   activeSessions: [
 *     {
 *       sessionId: "uuid",
 *       device: { tipoDispositivo, navegador, so },
 *       sessionLocation: { ciudad, pais, region }
 *     }
 *   ],
 *   newLocation: { ciudad, pais }
 * }
 *
 * Response sin sesiones activas:
 * {
 *   ok: true,
 *   hasActiveSessions: false
 * }
 */
export const checkSessionsBeforeLogin = async (req: Request, res: Response) => {
  const { login, password } = req.body;
  const ipAddress = ip || req.ip;

  try {
    let entidad;
    let entidadTipo = "usuario";

    // Verificar usuario
    entidad = await verificarUsuario(login);

    // Si no es un usuario, verificar si es una congregación
    if (!entidad) {
      entidad = await verificarCongregacion(login);
      entidadTipo = "congregacion";
    }

    if (!entidad || !(await credencialesValidas(entidad, entidadTipo, password))) {
      return res.status(404).json({
        ok: false,
        code: "CREDENCIALES_INVALIDAS",
        msg: MSG_CREDENCIALES_INVALIDAS,
      });
    }

    const idEntidad = entidad.getDataValue("id");

    // Obtener sesiones activas de la entidad
    const activeSessions = await getActiveSessionsByEntity(
      entidadTipo === "usuario" ? idEntidad : undefined,
      entidadTipo === "congregacion" ? idEntidad : undefined,
    );

    // Obtener ubicación del nuevo login
    const newLocation = await getLocationFromIP(ipAddress);

    if (activeSessions.length > 0) {
      return res.json({
        ok: true,
        hasActiveSessions: true,
        activeSessions: activeSessions.map((session) => ({
          sessionId: session.sessionId,
          device: session.device,
          sessionLocation: session.sessionLocation,
          timestamps: session.timestamps,
        })),
        newLocation: {
          ciudad: newLocation.ciudad || "Desconocida",
          pais: newLocation.pais || "Desconocido",
          region: newLocation.region,
        },
      });
    } else {
      return res.json({
        ok: true,
        hasActiveSessions: false,
        newLocation: {
          ciudad: newLocation.ciudad || "Desconocida",
          pais: newLocation.pais || "Desconocido",
          region: newLocation.region,
        },
      });
    }
  } catch (error) {
    console.error("Error al verificar sesiones antes del login:", error);
    return res.status(500).json({
      ok: false,
      msg: "Error al verificar sesiones",
    });
  }
};

/**
 * Cierra todas las sesiones activas de la entidad actual excepto la sesión actual
 *
 * Este endpoint permite al usuario/congregación cerrar todas sus otras sesiones activas,
 * útil cuando se detecta que hay sesiones no reconocidas.
 *
 * POST /api/login/close-other-sessions
 *
 * Headers:
 * x-token: JWT token
 *
 * Response:
 * {
 *   ok: true,
 *   closedSessions: 2,
 *   message: "Sesiones cerradas exitosamente"
 * }
 */
export const closeOtherSessions = async (req: CustomRequest, res: Response) => {
  try {
    const sessionId = req.sessionId;
    const idEntidad = req.id;

    if (!sessionId || !idEntidad) {
      return res.status(400).json({
        ok: false,
        message: "Sesión no válida",
      });
    }

    // Buscar la sesión actual para determinar el tipo de entidad
    const currentSession = await UserSession.findOne({
      where: {
        sessionId,
        isActive: true,
      },
    });

    if (!currentSession) {
      return res.status(404).json({
        ok: false,
        message: "Sesión actual no encontrada",
      });
    }

    const tipoEntidad = currentSession.getDataValue("tipoEntidad");
    const idUsuario = currentSession.getDataValue("idUsuario");
    const idCongregacion = currentSession.getDataValue("idCongregacion");

    // Construir la condición where según el tipo de entidad
    // Solo se cierran sesiones NORMAL — las QR son independientes
    const whereClause: any = {
      isActive: true,
      sessionType: "NORMAL",
      sessionId: {
        [Op.ne]: sessionId, // No cerrar la sesión actual
      },
    };

    if (tipoEntidad === "usuario") {
      whereClause.idUsuario = idUsuario;
    } else {
      whereClause.idCongregacion = idCongregacion;
    }

    // Cerrar todas las sesiones excepto la actual
    const result = await UserSession.update(
      {
        isActive: false,
        invalidationReason: "CLOSED_BY_USER",
        invalidatedAt: new Date(),
      },
      {
        where: whereClause,
      },
    );

    const closedSessions = result[0];

    console.info(
      `${tipoEntidad} ${idEntidad} cerró ${closedSessions} sesiones remotas. Sesión actual: ${sessionId}`,
    );

    return res.json({
      ok: true,
      closedSessions,
      message:
        closedSessions > 0
          ? `${closedSessions} sesión(es) cerrada(s) exitosamente`
          : "No había otras sesiones activas",
    });
  } catch (error) {
    console.error("Error al cerrar otras sesiones:", error);
    return res.status(500).json({
      ok: false,
      message: "Error al cerrar sesiones",
    });
  }
};

async function verificarUsuario(login: string) {
  return await Usuario.findOne({
    where: {
      login: login,
    },
    include: [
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
        model: Nacionalidad,
        as: "nacionalidad",
        attributes: ["nombre"],
        required: false,
      },
      {
        model: RolCasa,
        as: "rolCasa",
        attributes: ["id", "rolCasa"],
        required: false,
      },
      {
        model: TipoMiembro,
        as: "tipoMiembro",
        attributes: ["id", "miembro"],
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
        model: CategoriaProfesion,
        as: "categoriaProfesion",
        attributes: ["id", "nombre", "descripcion"],
        required: false,
      },
      {
        model: UsuarioCongregacion,
        as: "usuarioCongregacion",
        attributes: ["usuario_id", "pais_id", "congregacion_id", "campo_id"],
        required: false,
      },
      {
        model: Ministerio,
        as: "usuarioMinisterio",
        attributes: ["id", "ministerio"],
        required: false,
      },
      {
        model: Permiso,
        as: "usuarioPermiso",
        attributes: ["id", "permiso"],
        required: false,
      },
      {
        model: Voluntariado,
        as: "usuarioVoluntariado",
        attributes: ["id", "nombreVoluntariado"],
        required: false,
      },
      {
        model: Pais,
        as: "usuarioCongregacionPais",
        attributes: ["id", "pais", "idDivisa", "idObreroEncargado"],
        required: false,
      },
      {
        model: Congregacion,
        as: "usuarioCongregacionCongregacion",
        attributes: [
          "id",
          "congregacion",
          "idObreroEncargado",
          "idObreroEncargadoDos",
        ],
        required: false,
      },
    ],
  });
}

async function verificarCongregacion(email: string) {
  return await Congregacion.findOne({
    where: {
      email: email,
    },
  });
}

// La comparación del login usa bcrypt nativo (hilos de libuv): bcryptjs es JavaScript puro y,
// con cientos de logins a la vez, saturaba el hilo principal. Los hashes son compatibles.
async function verificarPassword(password: string, hashedPassword: string) {
  return bcryptNativo.compare(String(password ?? ""), hashedPassword);
}

const MSG_CREDENCIALES_INVALIDAS = "Usuario o contraseña no válidos";

/** Hash de relleno: se compara contra él cuando la cuenta no existe o no tiene contraseña. */
const HASH_SIN_CUENTA = bcrypt.hashSync(uuidv4(), 10);

const ESTADOS_SIN_ACCESO: string[] = [
  ESTADO_USUARIO_ENUM.ELIMINADO,
  ESTADO_USUARIO_ENUM.TRANSCENDIO,
  ESTADO_USUARIO_ENUM.DUPLICADO,
];

/**
 * Valida la contraseña y que la cuenta pueda iniciar sesión. Un usuario eliminado,
 * transcendido o duplicado no entra aunque su contraseña sea correcta.
 */
async function credencialesValidas(entidad: any, entidadTipo: string, password: string) {
  const hash = entidad?.getDataValue("password") || HASH_SIN_CUENTA;
  const coincide = await verificarPassword(password, hash);
  if (!entidad || !entidad.getDataValue("password") || !coincide) return false;
  if (entidadTipo === "usuario" && ESTADOS_SIN_ACCESO.includes(entidad.getDataValue("estado"))) {
    return false;
  }
  return true;
}

/**
 * Comprueba que quien hace la petición puede cambiar las credenciales de otra persona.
 * La ruta ya exige un permiso de gestión; aquí se protege a las cuentas ADMINISTRADOR.
 * Devuelve el motivo del rechazo, o null si puede.
 */
async function motivoRechazoCredenciales(req: CustomRequest, usuarioDestinoId: number) {
  const [actor, permisosActualesDestino, idPermisoAdministrador] = await Promise.all([
    obtenerContextoAutorizacion(req),
    obtenerPermisosDeUsuario(usuarioDestinoId),
    obtenerIdPermisoAdministrador(),
  ]);
  return motivoRechazoGestionDeCuenta({ actor, permisosActualesDestino, idPermisoAdministrador });
}

/** Cierra las sesiones abiertas de un usuario. Un fallo aquí no revierte la operación. */
async function cerrarSesionesDeUsuario(usuarioId: number, motivo: string) {
  try {
    await invalidateAllUserSessions(usuarioId, undefined, motivo);
  } catch (error) {
    console.error(
      `No se pudieron cerrar las sesiones del usuario ${usuarioId}:`,
      (error as Error)?.message,
    );
  }
}

// ============================================================
// Endpoints adicionales de sesiones
// ============================================================

/**
 * GET /api/login/active-sessions/by-type
 *
 * Retorna el conteo de sesiones activas agrupadas por tipo (NORMAL / QR).
 * Útil para dashboards de monitoreo.
 */
export const getActiveSessionsByType = async (req: Request, res: Response) => {
  try {
    const now = new Date();
    const [totalNormal, totalQr] = await Promise.all([
      UserSession.count({
        where: {
          isActive: true,
          sessionType: "NORMAL",
          expiresAt: { [Op.gt]: now },
        },
      }),
      UserSession.count({
        where: {
          isActive: true,
          sessionType: "QR",
          expiresAt: { [Op.gt]: now },
        },
      }),
    ]);

    return res.json({
      ok: true,
      activeNormalSessions: totalNormal,
      activeQrSessions: totalQr,
      totalActiveSessions: totalNormal + totalQr,
    });
  } catch (error) {
    console.error("Error al obtener sesiones por tipo:", error);
    return res.status(500).json({
      ok: false,
      message: "Error al obtener sesiones por tipo",
    });
  }
};

/**
 * GET /api/login/active-sessions/qr
 *
 * Retorna todas las sesiones activas de tipo QR con información de entidad.
 * Permite monitorear cuántas personas están conectadas por QR en tiempo real.
 */
export const getActiveQrSessions = async (req: Request, res: Response) => {
  try {
    const now = new Date();

    const qrSessions = await UserSession.findAll({
      where: {
        isActive: true,
        sessionType: "QR",
        expiresAt: { [Op.gt]: now },
      },
      attributes: [
        "id",
        "sessionId",
        "tipoEntidad",
        "sessionType",
        "isLoginCodeQr",
        "qrCode",
        "idCongregacion",
        "navegador",
        "so",
        "dispositivo",
        "tipoDispositivo",
        "pais",
        "ciudad",
        "region",
        "ip",
        "isp",
        "createdAt",
        "lastActivityAt",
        "expiresAt",
      ],
      include: [
        {
          model: Congregacion,
          as: "congregacion",
          attributes: ["id", "congregacion", "email"],
          required: false,
        },
      ],
      order: [["createdAt", "DESC"]],
    });

    return res.json({
      ok: true,
      total: qrSessions.length,
      sessions: qrSessions,
    });
  } catch (error) {
    console.error("Error al obtener sesiones QR activas:", error);
    return res.status(500).json({
      ok: false,
      message: "Error al obtener sesiones QR activas",
    });
  }
};

/**
 * POST /api/login/logout-qr
 *
 * Cierra una sesión QR específica por sessionId.
 * Solo afecta esa sesión; el resto de sesiones QR permanecen activas.
 *
 * Body: { sessionId: string }
 * Header: x-token (JWT válido del administrador u operador)
 */
/**
 * POST /api/login/close-session  (administración de multimedia)
 *
 * Cierra una sesión abierta, NORMAL o QR, por su sessionId. La persona afectada verá el
 * aviso de sesión cerrada en su siguiente petición.
 */
export const closeSessionByAdmin = async (req: CustomRequest, res: Response) => {
  const sessionId = String(req.body?.sessionId ?? "").trim();
  if (!sessionId) {
    return res.status(400).json({
      ok: false,
      code: "INVALID_REQUEST",
      msg: "Se requiere el identificador de la sesión a cerrar.",
    });
  }

  try {
    const resultado = await cerrarSesionPorAdministracion(sessionId, req.sessionId);
    if (resultado === "ES_LA_PROPIA") {
      return res.status(400).json({
        ok: false,
        code: "ES_LA_PROPIA_SESION",
        msg: "Para cerrar su propia sesión use la opción Cerrar sesión.",
      });
    }
    if (resultado === "NO_ENCONTRADA") {
      return res.status(404).json({
        ok: false,
        code: "SESSION_NOT_FOUND",
        msg: "La sesión ya no está activa.",
      });
    }

    console.info(`Sesión cerrada por administración. Usuario que la cerró: ${req.id}`);
    return res.json({ ok: true, msg: "La sesión se cerró correctamente." });
  } catch (error) {
    console.error("Error al cerrar la sesión:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "No fue posible cerrar la sesión." });
  }
};

export const logoutQrSession = async (req: CustomRequest, res: Response) => {
  try {
    const { sessionId: targetSessionId } = req.body;
    const requesterId = req.id;

    if (!targetSessionId) {
      return res.status(400).json({
        ok: false,
        code: "INVALID_REQUEST",
        message: "Se requiere el sessionId de la sesión QR a cerrar",
      });
    }

    const session = await UserSession.findOne({
      where: { sessionId: targetSessionId, isActive: true, sessionType: "QR" },
    });

    if (!session) {
      return res.status(404).json({
        ok: false,
        code: "SESSION_NOT_FOUND",
        message: "Sesión QR activa no encontrada",
      });
    }

    await session.update({
      isActive: false,
      invalidationReason: "LOGOUT",
      invalidatedAt: new Date(),
    });

    console.info(
      `Sesión QR ${targetSessionId} cerrada por usuario ${requesterId}`,
    );

    return res.json({
      ok: true,
      message: "Sesión QR cerrada correctamente",
    });
  } catch (error) {
    console.error("Error al cerrar sesión QR:", error);
    return res.status(500).json({
      ok: false,
      code: "LOGOUT_ERROR",
      message: "Error al cerrar la sesión QR",
    });
  }
};
