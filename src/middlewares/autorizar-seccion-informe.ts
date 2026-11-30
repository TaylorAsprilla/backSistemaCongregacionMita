/**
 * Autorización de las secciones del informe (diezmos, logros, metas, visitas…).
 *
 * Estas rutas solo comprobaban que el informe no estuviera cerrado; no comprobaban de quién
 * era. Aquí se exige que el informe del registro sea uno que el usuario puede consultar
 * (`obtenerInformeAutorizado`) o editar (`obtenerInformeEditable`), las mismas reglas que
 * ya aplicaba `actividad.controller.ts`.
 *
 * Van siempre después de `validarJWT` y antes de los guards de informe cerrado.
 */
import { NextFunction, Response } from "express";
import { Model, ModelStatic } from "sequelize";
import { CustomRequest } from "./validar-jwt";
import { obtenerInformeAutorizado, obtenerInformeEditable } from "../helpers/informe-autorizado";

const responderFueraDeAmbito = (res: Response) =>
  res.status(403).json({
    ok: false,
    code: "FUERA_DE_AMBITO",
    msg: "No tiene permisos sobre este informe.",
  });

const responderError = (res: Response, error: unknown) => {
  console.error("[INFORME_AUTH] Error validando el acceso a la sección:", (error as Error)?.message);
  return res.status(500).json({ ok: false, msg: "No fue posible validar el acceso al informe." });
};

const tieneValor = (valor: unknown): valor is string | number =>
  (typeof valor === "string" && valor.trim() !== "") || typeof valor === "number";

/**
 * Creación: el informe indicado en el cuerpo debe ser editable por el usuario.
 * Sin id de informe se deja pasar: la validación de campos o el controlador lo rechazan.
 */
export const autorizarEscrituraEnInforme =
  (campoIdInforme = "informe_id") =>
  async (req: CustomRequest, res: Response, next: NextFunction) => {
    const informeId = req.body?.[campoIdInforme];
    if (!tieneValor(informeId)) return next();
    try {
      if (!(await obtenerInformeEditable(req, String(informeId)))) return responderFueraDeAmbito(res);
      return next();
    } catch (error) {
      return responderError(res, error);
    }
  };

const autorizarRegistro =
  <T extends Model>(modelo: ModelStatic<T>, modo: "lectura" | "escritura") =>
  async (req: CustomRequest, res: Response, next: NextFunction) => {
    try {
      const registro = await modelo.findByPk(req.params.id, { attributes: ["id", "informe_id"] });
      // Si el registro no existe, el controlador responde 404.
      if (!registro) return next();

      const informeId = registro.getDataValue("informe_id");
      const comprobar = modo === "lectura" ? obtenerInformeAutorizado : obtenerInformeEditable;
      if (!tieneValor(informeId) || !(await comprobar(req, String(informeId)))) {
        return responderFueraDeAmbito(res);
      }

      // Si se intenta mover el registro a otro informe, ese también debe ser editable.
      const informeIdNuevo = req.body?.informe_id;
      if (
        modo === "escritura" &&
        tieneValor(informeIdNuevo) &&
        String(informeIdNuevo) !== String(informeId) &&
        !(await obtenerInformeEditable(req, String(informeIdNuevo)))
      ) {
        return responderFueraDeAmbito(res);
      }
      return next();
    } catch (error) {
      return responderError(res, error);
    }
  };

/** Edición o eliminación de un registro de sección: su informe debe ser editable. */
export const autorizarEscrituraDeRegistro = <T extends Model>(modelo: ModelStatic<T>) =>
  autorizarRegistro(modelo, "escritura");

/** Consulta de un registro de sección por id: su informe debe ser consultable. */
export const autorizarLecturaDeRegistro = <T extends Model>(modelo: ModelStatic<T>) =>
  autorizarRegistro(modelo, "lectura");
