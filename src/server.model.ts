import "./crons/notifyExpiration";
import "./crons/notifyPendingRequests";
import "./crons/notificaciones";
import { runReportClosureStartupCatchup } from "./crons/closeQuarterlyReports";

import express, { Application } from "express";
import usuarioRoutes from "./routes/usuario.routes";
import loginRoutes from "./routes/login.routes";
import generoRoutes from "./routes/genero.routes";
import categoriaProfesionRoutes from "./routes/categoriaProfesion.routes";
import busquedasRoutes from "./routes/busqueda.routes";
import tipoDocumentoRoutes from "./routes/tipoDocumento.routes";
import tipoUsuarioRoutes from "./routes/tipoUsuario.routes";
import ministerioRoutes from "./routes/ministerio.routes";
import permisoRoutes from "./routes/permiso.routes";
import tipoActividadRoutes from "./routes/tipoActividad.routes";
import actividadRoutes from "./routes/actividad.routes";
import tipoActividadEconomicaRoutes from "./routes/tipoActividadEconomica.routes";
import actividadEconomicaRoutes from "./routes/actividadEconomica.routes";
import informeRoutes from "./routes/informe.routes";
import dashboardSupervisionRoutes from "./routes/dashboardSupervision.routes";
import supervisionPaisRoutes from "./routes/supervisionPais.routes";
import supervisionObreroRoutes from "./routes/supervisionObrero.routes";
import contabilidadRoutes from "./routes/diezmo.routes";
import logroRoutes from "./routes/logro.routes";
import tipoStatusRoutes from "./routes/tipoStatus.routes";
import metaRoutes from "./routes/meta.routes";
import visitaRoutes from "./routes/visita.routes";
import paisRoutes from "./routes/pais.routes";
import divisaRoutes from "./routes/divisa.routes";
import congregacionRoutes from "./routes/congregacion.routes";
import campoRoutes from "./routes/campo.routes";
import estadoCivilRoutes from "./routes/estadoCivil.routes";
import rolCasaRoutes from "./routes/rolCasa.routes";
import situacionVisitaRoutes from "./routes/situacionVisita.routes";
import nacionalidadRoutes from "./routes/nacionalidad.routes";
import gradoAcademicoRoutes from "./routes/gradoAcademico.routes";
import tipoMiembroRoutes from "./routes/tipoMiembro.routes";
import solicitudMultimediaRoutes from "./routes/solicitudMultimedia.routes";
import voluntariadoRoutes from "./routes/voluntariado.routes";
import buscarCorreoRoutes from "./routes/buscarCorreo.routes";
import razonSolicitudRoutes from "./routes/razonSolicitud.routes";
import linkEventosRoutes from "./routes/linkEventos.routes";
import eventoEnVivoRoutes from "./routes/eventoEnVivo.routes";
import obreroRoutes from "./routes/obrero.routes";
import accesoMultimediaRoutes from "./routes/accesoMultimedia.routes";
import supervisorCongregacionRoutes from "./routes/supervisorCongregacion.routes";
import tipoEstudioRoutes from "./routes/tipoEstudio.routes";
import opcionTransporteRoutes from "./routes/opcionTransporte.routes";
import parentescoRoutes from "./routes/parentesco.routes";
import usuarioCongregacionRoutes from "./routes/usuarioCongregacion.routes";
import ayudanteRoutes from "./routes/ayudante.routes";
import emailRoutes from "./routes/email.routes";
import accesoQrRoutes from "./routes/accesoQR.routes";
import grupoGemelosRoutes from "./routes/grupoGemelos.routes";
import categoriaActividadEspiritualRoutes from "./routes/categoriaActividadEspiritual.routes";
import actividadEspiritualRoutes from "./routes/actividadEspiritual.routes";
import asuntoPendienteRoutes from "./routes/asuntoPendiente.routes";
import mensajeInformativoRoutes from "./routes/mensajeInformativo.routes";
import healthRoutes from "./routes/health.routes";
import fotoPerfilRoutes from "./routes/fotoPerfil.routes";
import notificacionRoutes from "./routes/notificacion.routes";
import preferenciasRoutes from "./routes/preferencias.routes";
import conciliacionInformesRoutes from "./routes/conciliacionInformes.routes";

import cors from "cors";
import db from "./database/connection";
import config from "./config/config";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler";
import { capturarErroresAsync, protegerProceso } from "./helpers/capturarErroresAsync";
import { moderateRateLimiter } from "./middlewares/rate-limiter";
import "./crons/cleanExpiredSessions";
import { leerTrustProxy } from "./helpers/trustProxy";

require("./database/associations");

const environment = config[process.env.NODE_ENV || "development"];
const whiteList = environment.whiteList;

class Server {
  private app: Application;
  private port: string;
  private apiPaths = {
    home: "/",
    usuarios: "/api/usuarios",
    login: "/api/login",
    busquedas: "/api/busquedas",
    tipoDocumento: "/api/tipodocumento",
    genero: "/api/genero",
    categoriaProfesion: "/api/categorias-profesion",
    tipoUsuario: "/api/tipoUsuario",
    ministerio: "/api/ministerio",
    permiso: "/api/permiso",
    tipoActividad: "/api/tipoactividad",
    actividad: "/api/actividad",
    tipoActividadEconomica: "/api/tipoactividadeconomica",
    actividadEconomica: "/api/actividadeconomica",
    informe: "/api/informe",
    dashboardSupervision: "/api/dashboard-supervision",
    supervisionPais: "/api/supervision-pais",
    supervisionObrero: "/api/supervision-obrero",
    diezmos: "/api/diezmos",
    logro: "/api/logro",
    tipoStatus: "/api/tipostatus",
    meta: "/api/meta",
    visita: "/api/visita",
    pais: "/api/pais",
    divisa: "/api/divisa",
    congregacion: "/api/congregacion",
    campo: "/api/campo",
    estadoCivil: "/api/estadocivil",
    rolcasa: "/api/rolcasa",
    situacionVisita: "/api/situacionvisita",
    nacionalidad: "/api/nacionalidad",
    direccion: "/api/direccion",
    tipoDireccion: "/api/tipodireccion",
    gradoAcademico: "/api/gradoAcademico",
    tipoMiembro: "/api/tipomiembro",
    solicitudmultimedia: "/api/solicitudmultimedia",
    voluntariado: "/api/voluntariado",
    buscarCorreo: "/api/buscarcorreo",
    buscarCelular: "/api/buscarcelular",
    razonSolicitud: "/api/razonsolicitud",
    parentesco: "/api/parentesco",
    evento: "/api/evento",
    eventoEnVivo: "/api/evento-en-vivo",
    obrero: "/api/obrero",
    accesoMultimedia: "/api/accesomultimedia",
    supervisorCongregacion: "/api/supervisorcongregacion",
    tipoEstudio: "/api/tipoestudio",
    opcionTransporte: "/api/opciontransporte",
    password: "/api/password",
    usuarioCongregacion: "/api/usuariocongregacion",
    ayudante: "/api/ayudante",
    email: "/api/email",
    accesoQr: "/api/accesoqr",
    grupoGemelos: "/api/grupogemelos",
    categoriaActividadEspiritual: "/api/categoriaactividadespiritual",
    actividadEspiritual: "/api/actividadespiritual",
    asuntoPendiente: "/api/asunto-pendiente",
    mensajesInformativos: "/api/mensajes-informativos",
    cron: "/api/cron",
    fotoPerfil: "/api/foto-perfil",
    notificaciones: "/api/notificaciones",
    preferencias: "/api/preferencias",
    conciliacionInformes: "/api/conciliacion-informes",
    health: "/api/health",
  };

  constructor() {
    this.app = express();

    // Habilitar trust proxy para manejar direcciones IP detrás de un proxy
    // Con `true` Express acepta cualquier X-Forwarded-For y el cliente puede falsear su IP
    // (y con ella el límite de intentos). TRUST_PROXY permite fijar el número real de
    // proxies delante de la app (p. ej. 2 = balanceador + nginx de la instancia).
    // Sin la variable se conserva el comportamiento anterior.
    this.app.set("trust proxy", leerTrustProxy(process.env.TRUST_PROXY));
    this.port = process.env.PORT || "4000";

    // Métodos Iniciales
    this.dbConnection();
    this.middlewares();
    // Definir mis rutas
    this.routes();
  }

  async dbConnection() {
    try {
      await db.authenticate();
      console.info("Database Online");
      await runReportClosureStartupCatchup();
    } catch (error) {
      console.error(error);
    }
  }

  middlewares() {
    // CORS
    this.app.use(cors({ origin: whiteList }));

    // En desarrollo omitimos el rate limit global para no bloquear pruebas locales.
    if (process.env.NODE_ENV !== "development") {
      this.app.use(moderateRateLimiter);
    }

    // Aumenta el tamaño máximo permitido del body para JSON y formularios
    this.app.use(express.json({ limit: "10mb" }));
    this.app.use(express.urlencoded({ extended: true, limit: "10mb" }));

    // Carpeta pública
    // this.app.use(express.static("public")); //TODO Carpeta pública

    this.app.get("/", (req, res, next) =>
      res.status(200).json({ msg: "CMAR LIVE - Congregación Mita INC 2025" }),
    );
  }

  routes() {
    // Health check (sin autenticación)
    this.app.use(this.apiPaths.health, healthRoutes);

    // this.app.use(this.apiPaths.home, homeRoutes);
    this.app.use(this.apiPaths.usuarios, usuarioRoutes);
    this.app.use(this.apiPaths.login, loginRoutes);
    this.app.use(this.apiPaths.busquedas, busquedasRoutes);
    this.app.use(this.apiPaths.tipoDocumento, tipoDocumentoRoutes);
    this.app.use(this.apiPaths.genero, generoRoutes);
    this.app.use(this.apiPaths.categoriaProfesion, categoriaProfesionRoutes);
    this.app.use(this.apiPaths.tipoUsuario, tipoUsuarioRoutes);
    this.app.use(this.apiPaths.ministerio, ministerioRoutes);
    this.app.use(this.apiPaths.permiso, permisoRoutes);
    this.app.use(this.apiPaths.tipoActividad, tipoActividadRoutes);
    this.app.use(this.apiPaths.actividad, actividadRoutes);
    this.app.use(
      this.apiPaths.tipoActividadEconomica,
      tipoActividadEconomicaRoutes,
    );
    this.app.use(this.apiPaths.actividadEconomica, actividadEconomicaRoutes);
    this.app.use(this.apiPaths.informe, informeRoutes);
    this.app.use(this.apiPaths.dashboardSupervision, dashboardSupervisionRoutes);
    this.app.use(this.apiPaths.supervisionPais, supervisionPaisRoutes);
    this.app.use(this.apiPaths.supervisionObrero, supervisionObreroRoutes);
    this.app.use(this.apiPaths.diezmos, contabilidadRoutes);
    this.app.use(this.apiPaths.logro, logroRoutes);
    this.app.use(this.apiPaths.tipoStatus, tipoStatusRoutes);
    this.app.use(this.apiPaths.meta, metaRoutes);
    this.app.use(this.apiPaths.visita, visitaRoutes);
    this.app.use(this.apiPaths.pais, paisRoutes);
    this.app.use(this.apiPaths.divisa, divisaRoutes);
    this.app.use(this.apiPaths.congregacion, congregacionRoutes);
    this.app.use(this.apiPaths.campo, campoRoutes);
    this.app.use(this.apiPaths.estadoCivil, estadoCivilRoutes);
    this.app.use(this.apiPaths.rolcasa, rolCasaRoutes);
    this.app.use(this.apiPaths.situacionVisita, situacionVisitaRoutes);
    this.app.use(this.apiPaths.nacionalidad, nacionalidadRoutes);
    this.app.use(this.apiPaths.gradoAcademico, gradoAcademicoRoutes);
    this.app.use(this.apiPaths.tipoMiembro, tipoMiembroRoutes);
    this.app.use(this.apiPaths.solicitudmultimedia, solicitudMultimediaRoutes);
    this.app.use(this.apiPaths.voluntariado, voluntariadoRoutes);
    this.app.use(this.apiPaths.buscarCorreo, buscarCorreoRoutes);
    this.app.use(this.apiPaths.razonSolicitud, razonSolicitudRoutes);
    this.app.use(this.apiPaths.evento, linkEventosRoutes);
    this.app.use(this.apiPaths.eventoEnVivo, eventoEnVivoRoutes);
    this.app.use(this.apiPaths.obrero, obreroRoutes);
    this.app.use(this.apiPaths.accesoMultimedia, accesoMultimediaRoutes);
    this.app.use(
      this.apiPaths.supervisorCongregacion,
      supervisorCongregacionRoutes,
    );
    this.app.use(this.apiPaths.tipoEstudio, tipoEstudioRoutes);
    this.app.use(this.apiPaths.opcionTransporte, opcionTransporteRoutes);
    this.app.use(this.apiPaths.parentesco, parentescoRoutes);
    this.app.use(this.apiPaths.usuarioCongregacion, usuarioCongregacionRoutes);
    this.app.use(this.apiPaths.ayudante, ayudanteRoutes);
    this.app.use(this.apiPaths.email, emailRoutes);
    this.app.use(this.apiPaths.accesoQr, accesoQrRoutes);
    this.app.use(this.apiPaths.grupoGemelos, grupoGemelosRoutes);
    this.app.use(
      this.apiPaths.categoriaActividadEspiritual,
      categoriaActividadEspiritualRoutes,
    );
    this.app.use(this.apiPaths.actividadEspiritual, actividadEspiritualRoutes);
    this.app.use(this.apiPaths.asuntoPendiente, asuntoPendienteRoutes);
    this.app.use(this.apiPaths.mensajesInformativos, mensajeInformativoRoutes);
    this.app.use(this.apiPaths.fotoPerfil, fotoPerfilRoutes);
    this.app.use(this.apiPaths.notificaciones, notificacionRoutes);
    this.app.use(this.apiPaths.preferencias, preferenciasRoutes);
    this.app.use(this.apiPaths.conciliacionInformes, conciliacionInformesRoutes);

    // Un error en un controlador asíncrono llega al errorHandler en vez de tumbar el proceso.
    capturarErroresAsync(this.app);
    protegerProceso();

    // Middleware para rutas no encontradas (404)
    this.app.use(notFoundHandler);

    // Middleware de manejo de errores (debe ser el último)
    this.app.use(errorHandler);
  }

  listen() {
    this.app.listen(this.port, () => {
      console.info(`Servidor corriendo en puerto ${this.port}`);
    });
  }
}

export default Server;
