import { DataTypes } from "sequelize";
import db from "../database/connection";
import { AUDITORIAUSUARIO_ENUM } from "../enum/auditoriaUsuario.enum";

const AuditoriaUsuario = db.define(
  "AuditoriaUsuario",
  {
    accion: {
      type: DataTypes.ENUM(
        AUDITORIAUSUARIO_ENUM.CREACION,
        AUDITORIAUSUARIO_ENUM.ACTUALIZACION,
        AUDITORIAUSUARIO_ENUM.ELIMINACION,
        AUDITORIAUSUARIO_ENUM.DESACTIVACION,
        AUDITORIAUSUARIO_ENUM.ACTIVACION,
        AUDITORIAUSUARIO_ENUM.DUPLICADO,
        AUDITORIAUSUARIO_ENUM.ACTUALIZACION_DE_PERMISOS,
        AUDITORIAUSUARIO_ENUM.APROBAR_SOLICITUD,
        AUDITORIAUSUARIO_ENUM.DENEGAR_SOLICITUD,
        AUDITORIAUSUARIO_ENUM.ELIMINAR_SOLICITUD,
        AUDITORIAUSUARIO_ENUM.CREACION_SOLICITUD_MULTIMEDIA,
        AUDITORIAUSUARIO_ENUM.TRANSFERENCIA,
        AUDITORIAUSUARIO_ENUM.TRANSCENDIO,
      ),
      allowNull: false,
    },
    usuario_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: "Usuario Registrado, actualizado, eliminado o deshabilitado",
    },
    usuarioQueRegistra_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: "Usuario que realiza la accion",
    },
    estado_anterior: {
      type: DataTypes.STRING(20),
      allowNull: true,
      comment: "Estado del usuario antes de la acción (solo si la acción cambió el estado)",
    },
    estado_nuevo: {
      type: DataTypes.STRING(20),
      allowNull: true,
      comment: "Estado del usuario después de la acción (solo si la acción cambió el estado)",
    },
  },
  {
    freezeTableName: true,
    tableName: "auditoriaUsuario",
  },
);

export default AuditoriaUsuario;
