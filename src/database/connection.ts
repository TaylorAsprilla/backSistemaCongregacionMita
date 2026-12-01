import { DataTypes, Model, Sequelize } from "sequelize";
import config from "../config/config";
import { informeAuditContext } from "../helpers/informeAuditContext";
import { instalarProteccionCredenciales } from "../helpers/sinCredenciales";
require("dotenv").config();

const environment = config[process.env.NODE_ENV || "development"];

const sectionNames: Record<string, string> = {
  Actividad: "actividades",
  ActividadEspiritual: "aspectoEspiritual",
  ActividadEconomica: "actividadesEconomicas",
  AsuntoPendiente: "asuntosPendientes",
  Diezmos: "aspectoContable",
  Logro: "logros",
  Meta: "metas",
  SituacionVisita: "situacionVisitas",
  Visita: "visitas",
};

/**
 * Ejecuta `accion` dentro de una transacción GESTIONADA si quien llama no pasó una: Sequelize la
 * confirma al terminar y la revierte si algo falla, así que nunca queda abierta.
 *
 * Antes los hooks abrían la transacción en `before*` y solo la cerraban en `after*`. Si la
 * escritura fallaba (dato demasiado largo, clave foránea, bloqueo) o el `update` no tenía cambios,
 * `after*` no se ejecutaba y la conexión quedaba retenida hasta reiniciar el proceso.
 */
export const enTransaccionPropia = async <T>(
  sequelize: Pick<Sequelize, "transaction">,
  options: any,
  accion: (opciones: any) => Promise<T>,
): Promise<T> => {
  if (options?.transaction) return accion(options);
  return sequelize.transaction((transaction) => accion({ ...(options ?? {}), transaction }));
};

/**
 * En los modelos de sección del informe, toda escritura (crear, actualizar, eliminar y crear en
 * lote) va en una transacción, y los hooks `after*` guardan la auditoría en esa misma
 * transacción: el dato y su auditoría se guardan juntos o no se guarda ninguno.
 */
export const protegerModeloDeSeccion = (modelo: any) => {
  if (modelo.__escrituraConTransaccion) return;
  modelo.__escrituraConTransaccion = true;

  const save = modelo.prototype.save;
  modelo.prototype.save = function (this: any, opciones?: any) {
    return enTransaccionPropia(this.sequelize, opciones, (o) => save.call(this, o));
  };
  const destroy = modelo.prototype.destroy;
  modelo.prototype.destroy = function (this: any, opciones?: any) {
    return enTransaccionPropia(this.sequelize, opciones, (o) => destroy.call(this, o));
  };
  const bulkCreate = modelo.bulkCreate;
  modelo.bulkCreate = function (this: any, registros: unknown[], opciones?: any) {
    return enTransaccionPropia(this.sequelize, opciones, (o) => bulkCreate.call(this, registros, o));
  };
};

const guardarAuditoriaEscrituraInforme = async (
  instance: Model,
  accion: "CREAR" | "ACTUALIZAR" | "ELIMINAR",
  options: any,
) => {
  const modelo = instance.constructor as typeof Model;
  const seccion = sectionNames[modelo.name];
  if (!seccion || modelo.name === "InformeAuditoria") return;
  const informeId = Number(instance.getDataValue("informe_id"));
  if (!Number.isInteger(informeId) || informeId <= 0) return;

  const sequelize = instance.sequelize;
  if (!sequelize) throw new Error("No hay conexión para guardar auditoría del informe.");
  const auditModel =
    sequelize.models.InformeAuditoria ??
    sequelize.define(
      "InformeAuditoria",
      {
        id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
        informe_id: { type: DataTypes.INTEGER, allowNull: false },
        seccion: { type: DataTypes.STRING(40), allowNull: false },
        registro_id: { type: DataTypes.INTEGER, allowNull: true },
        accion: { type: DataTypes.STRING(30), allowNull: false },
        usuario_id: { type: DataTypes.INTEGER, allowNull: true },
        cambios: { type: DataTypes.JSON, allowNull: true },
        fecha: { type: DataTypes.DATE, allowNull: false },
      } as any,
      { freezeTableName: true, tableName: "informeAuditoria", timestamps: false },
    );
  const cambios =
    accion === "ACTUALIZAR"
      ? Object.fromEntries(
          (instance.changed() || []).map((campo) => [
            campo,
            {
              anterior: instance.previous(campo),
              nuevo: instance.getDataValue(campo),
            },
          ]),
        )
      : instance.get({ plain: true });
  // Se escribe en la transacción de la escritura (siempre presente en los modelos de sección):
  // si la auditoría falla, la escritura también se revierte. Aquí no se confirma ni se revierte nada.
  await auditModel.create(
    {
      informe_id: informeId,
      seccion,
      registro_id: Number(instance.getDataValue("id")) || null,
      accion,
      usuario_id: informeAuditContext.getStore() ?? null,
      cambios,
      fecha: new Date(),
    },
    options.transaction ? { transaction: options.transaction } : undefined,
  );
};

const db = new Sequelize(
  environment.database.database,
  environment.database.username,
  environment.database.password,
  {
    host: environment.database.host,
    dialect: "mysql",
    logging: process.env.NODE_ENV === "development" ? console.log : false,
    pool: {
      max: 30,
      min: 0,
      acquire: 60000, // Tiempo máximo de espera para adquirir una conexión antes de lanzar un error (ms)
      idle: 10000, // Tiempo máximo que una conexión puede estar inactiva antes de ser liberada (ms)
    },
    define: {
      hooks: {
        afterCreate: (instance: Model, options: any) =>
          guardarAuditoriaEscrituraInforme(instance, "CREAR", options),
        afterUpdate: (instance: Model, options: any) =>
          guardarAuditoriaEscrituraInforme(instance, "ACTUALIZAR", options),
        afterDestroy: (instance: Model, options: any) =>
          guardarAuditoriaEscrituraInforme(instance, "ELIMINAR", options),
        afterBulkCreate: async (instances: Model[], options: any) => {
          for (const instance of instances) {
            await guardarAuditoriaEscrituraInforme(instance, "CREAR", options);
          }
        },
      },
    },
  }
);

// Los modelos de sección se protegen al definirse (los modelos importan `db` después de esto).
db.addHook("afterDefine", (modelo: any) => {
  if (sectionNames[modelo.name]) protegerModeloDeSeccion(modelo);
});

// Ninguna respuesta de la API incluye la contraseña ni el token de restablecimiento.
instalarProteccionCredenciales();

export default db;
