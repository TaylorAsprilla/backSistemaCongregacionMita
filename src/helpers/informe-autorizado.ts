import { NextFunction, Request, Response } from "express";
import { Op } from "sequelize";
import Informe from "../models/informe.model";
import InformeResponsable from "../models/informeResponsable.model";
import { ROLES_ID } from "../enum/roles.enum";
import { ESTADO_INFORME_ENUM } from "../enum/informe.enum";
import { obtenerPermisosUsuario } from "../services/dashboardSupervision/consultas";
import {
  obtenerContextoObreroPais,
  obtenerObrerosAsignadosAlPais,
} from "../services/supervisionPais.authorization";
import { obtenerContextoObrero } from "../services/supervisionObrero.authorization";
import { obtenerAmbitosResponsabilidad } from "../services/informeResponsables";
import { esInformeDePrueba } from "./informePrueba";

type AuthenticatedRequest = Request & { id?: number };

/**
 * Memo por petición. Una misma petición consulta la autorización del mismo informe varias
 * veces (guard de la ruta, guard de informe cerrado y controlador); se resuelve una sola vez.
 * Vive lo que vive el objeto `req`, así que nunca se comparte entre peticiones ni usuarios.
 */
const memoPorPeticion = new WeakMap<Request, Map<string, Promise<unknown>>>();

const unaVezPorPeticion = <T>(req: Request, clave: string, calcular: () => Promise<T>): Promise<T> => {
  let memo = memoPorPeticion.get(req);
  if (!memo) {
    memo = new Map();
    memoPorPeticion.set(req, memo);
  }
  if (!memo.has(clave)) memo.set(clave, calcular());
  return memo.get(clave) as Promise<T>;
};

const permisosDeLaPeticion = (req: Request, usuarioId: number) =>
  unaVezPorPeticion(req, "permisos", () => obtenerPermisosUsuario(usuarioId));

export const obtenerInformeAutorizado = (req: Request, informeId: string) =>
  unaVezPorPeticion(req, `autorizado:${informeId}`, () => buscarInformeAutorizado(req, informeId));

const buscarInformeAutorizado = async (
  req: Request,
  informeId: string,
) => {
  const usuarioId = (req as AuthenticatedRequest).id;

  if (!usuarioId) {
    return null;
  }

  const permisos = await permisosDeLaPeticion(req, usuarioId);
  if (permisos.includes(ROLES_ID.ADMINISTRADOR)) {
    return Informe.findOne({ where: { id: informeId } });
  }

  // Informe de práctica: solo su dueño (o un ADMINISTRADOR, arriba). Ni el Obrero País ni los
  // demás responsables de la unidad lo ven.
  const informeBase = await Informe.findOne({ where: { id: informeId } });
  if (informeBase && esInformeDePrueba(informeBase)) {
    return Number(informeBase.getDataValue("usuario_id")) === usuarioId ? informeBase : null;
  }

  const contexto = await obtenerContextoObreroPais(usuarioId);
  const usuariosAutorizados = contexto
    ? [usuarioId, ...await obtenerObrerosAsignadosAlPais(contexto.paises)]
    : [usuarioId];
  const informePorPropietario = await Informe.findOne({
    where: {
      id: informeId,
      usuario_id: { [Op.in]: usuariosAutorizados },
    },
  });
  if (informePorPropietario) return informePorPropietario;

  const informe = await Informe.findOne({ where: { id: informeId } });
  if (!informe) return null;

  const tipoCongregacion = informe.getDataValue("tipo_congregacion");
  const congregacionId = Number(informe.getDataValue("congregacion_id"));
  if (
    (tipoCongregacion === "PAIS" ||
      tipoCongregacion === "CONGREGACION" ||
      tipoCongregacion === "CAMPO") &&
    Number.isInteger(congregacionId)
  ) {
    const ambitos = await obtenerAmbitosResponsabilidad(usuarioId);
    if (
      ambitos.some(
        (ambito) =>
          ambito.tipo_congregacion === tipoCongregacion &&
          ambito.congregacion_id === congregacionId,
      )
    ) {
      return informe;
    }
  }

  if (
    informe.getDataValue("estado") === ESTADO_INFORME_ENUM.CERRADO &&
    (await InformeResponsable.findOne({
      where: {
        informe_id: informe.getDataValue("id"),
        usuario_id: usuarioId,
      },
    }))
  ) {
    return informe;
  }

  console.warn("[INFORME_AUTH] DENEGADO", {
    usuarioId,
    informeId,
    esObreroPais: contexto !== null,
    paises: contexto?.paises ?? [],
    totalUsuariosAutorizados: usuariosAutorizados.length,
  });
  return null;
};

export const obtenerInformeEditable = (req: Request, informeId: string) =>
  unaVezPorPeticion(req, `editable:${informeId}`, () => buscarInformeEditable(req, informeId));

const buscarInformeEditable = async (
  req: Request,
  informeId: string,
) => {
  const usuarioId = (req as AuthenticatedRequest).id;
  if (!usuarioId) return null;

  const informe = await obtenerInformeAutorizado(req, informeId);
  if (!informe) return null;

  if (Number(informe.getDataValue("usuario_id")) === usuarioId) return informe;

  const permisos = await permisosDeLaPeticion(req, usuarioId);
  if (permisos.includes(ROLES_ID.ADMINISTRADOR)) return informe;

  if (informe.getDataValue("tipo_congregacion") !== "CONGREGACION") {
    return null;
  }

  const congregacionId = Number(informe.getDataValue("congregacion_id"));
  const contexto = await obtenerContextoObrero(usuarioId);
  return contexto?.unidades.some(
    (unidad) => unidad.tipo === "CONGREGACION" && unidad.id === congregacionId,
  )
    ? informe
    : null;
};

export const esResponsableActualDelInforme = async (
  usuarioId: number,
  informe: Awaited<ReturnType<typeof Informe.findByPk>>,
): Promise<boolean> => {
  if (!informe) return false;
  if (Number(informe.getDataValue("usuario_id")) === usuarioId) return true;
  const permisos = await obtenerPermisosUsuario(usuarioId);
  if (permisos.includes(ROLES_ID.ADMINISTRADOR)) return true;
  // Un informe de práctica no tiene "responsables vigentes": solo su dueño o un ADMINISTRADOR.
  if (esInformeDePrueba(informe)) return false;

  const tipoCongregacion = informe.getDataValue("tipo_congregacion");
  const congregacionId = Number(informe.getDataValue("congregacion_id"));
  if (
    (tipoCongregacion !== "PAIS" &&
      tipoCongregacion !== "CONGREGACION" &&
      tipoCongregacion !== "CAMPO") ||
    !Number.isInteger(congregacionId) ||
    congregacionId <= 0
  ) {
    return false;
  }
  const ambitos = await obtenerAmbitosResponsabilidad(usuarioId);
  return ambitos.some(
    (ambito) =>
      ambito.tipo_congregacion === tipoCongregacion &&
      ambito.congregacion_id === congregacionId,
  );
};

export const cargarInformeIdDesdeQuery = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const { informeId } = req.query;

  if (typeof informeId !== "string" || !informeId.trim()) {
    return res.status(400).json({
      ok: false,
      msg: "El parámetro informeId es obligatorio",
    });
  }

  req.params.informeId = informeId;
  return next();
};
