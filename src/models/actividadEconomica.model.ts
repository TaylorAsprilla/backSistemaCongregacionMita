import { DataTypes } from "sequelize";
import db from "../database/connection";

const ActividadEconomica = db.define(
  "ActividadEconomica",
  {
    fecha: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    // Importe con centavos (migración 018). DECIMAL sin precisión equivale a DECIMAL(10,0).
    cantidadRecaudada: {
      type: DataTypes.DECIMAL(14, 2),
    },
    responsable: {
      type: DataTypes.STRING,
    },
    asistencia: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    observaciones: {
      type: DataTypes.TEXT,
    },
    informe_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    tipoActividadEconomica_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
  },
  {
    freezeTableName: true,
    tableName: "actividadEconomica",
  },
);

export default ActividadEconomica;
