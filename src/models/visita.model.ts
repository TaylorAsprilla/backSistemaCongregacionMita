import { DataTypes } from "sequelize";
import db from "../database/connection";

const Visita = db.define(
  "Visita",
  {
    mes: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    referidasOots: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    visitasHogares: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    visitaHospital: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    visitaRemota: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    // Visitas realizadas por las diaconizas. Las columnas de arriba son las del Obrero encargado.
    visitasHogaresDiaconizas: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    referidasOotsDiaconizas: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    visitaHospitalDiaconizas: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    visitaRemotaDiaconizas: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    observaciones: {
      type: DataTypes.TEXT,
    },
    estado: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    informe_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
  },
  {
    freezeTableName: true,
    tableName: "visita",
  },
);

export default Visita;
