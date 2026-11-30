/**
 * Ámbito de responsabilidad sobre el censo.
 *
 * El ámbito de quien consulta sale SIEMPRE de su sesión, nunca de un id enviado por el
 * cliente. Un obrero ve y gestiona a los feligreses de los países, congregaciones y campos
 * que tiene a cargo; un ayudante, a los que él mismo registró.
 */
import { Op, QueryTypes } from "sequelize";
import db from "../../database/connection";
import type { CustomRequest } from "../../middlewares/validar-jwt";
import { ContextoAutorizacion, GRUPO, obtenerContextoAutorizacion, tieneAlgunPermiso } from "./permisos";

export interface AmbitoCenso {
  usuarioId: number;
  /** Ve el censo completo. */
  global: boolean;
  paises: number[];
  congregaciones: number[];
  campos: number[];
}

type RequestConAmbito = CustomRequest & { ambitoCenso?: Promise<AmbitoCenso> };

const ids = (filas: { id: number }[]) => filas.map((fila) => Number(fila.id));

export const consultarUnidadesACargo = async (usuarioId: number) => {
  const opciones = { replacements: { usuarioId }, type: QueryTypes.SELECT } as const;
  const [paises, congregaciones, campos] = await Promise.all([
    db.query<{ id: number }>(
      "SELECT id FROM pais WHERE idObreroEncargado = :usuarioId OR idAdministrador = :usuarioId",
      opciones,
    ),
    db.query<{ id: number }>(
      "SELECT id FROM congregacion WHERE idObreroEncargado = :usuarioId OR idObreroEncargadoDos = :usuarioId",
      opciones,
    ),
    db.query<{ id: number }>(
      "SELECT id FROM campo WHERE idObreroEncargado = :usuarioId OR idObreroEncargadoDos = :usuarioId",
      opciones,
    ),
  ]);
  return { paises: ids(paises), congregaciones: ids(congregaciones), campos: ids(campos) };
};

export const construirAmbito = async (contexto: ContextoAutorizacion): Promise<AmbitoCenso> => {
  const vacio = { usuarioId: contexto.usuarioId, paises: [], congregaciones: [], campos: [] };
  if (!contexto.esUsuario) return { ...vacio, global: false };
  if (tieneAlgunPermiso(contexto, GRUPO.CENSO_GLOBAL)) return { ...vacio, global: true };
  return { usuarioId: contexto.usuarioId, global: false, ...(await consultarUnidadesACargo(contexto.usuarioId)) };
};

/** Ámbito de la petición. Se calcula una sola vez por petición. */
export const obtenerAmbitoCenso = (req: CustomRequest): Promise<AmbitoCenso> => {
  const peticion = req as RequestConAmbito;
  if (!peticion.ambitoCenso) {
    peticion.ambitoCenso = obtenerContextoAutorizacion(req).then(construirAmbito);
  }
  return peticion.ambitoCenso;
};

export const ambitoSinUnidades = (ambito: AmbitoCenso): boolean =>
  !ambito.global && !ambito.paises.length && !ambito.congregaciones.length && !ambito.campos.length;

/** Condición sobre `usuarioCongregacion` que limita al ámbito. null = sin restricción. */
export const condicionUsuarioCongregacion = (ambito: AmbitoCenso): Record<string | symbol, unknown> | null => {
  if (ambito.global) return null;
  const condiciones: Record<string, unknown>[] = [];
  if (ambito.paises.length) condiciones.push({ pais_id: { [Op.in]: ambito.paises } });
  if (ambito.congregaciones.length) condiciones.push({ congregacion_id: { [Op.in]: ambito.congregaciones } });
  if (ambito.campos.length) condiciones.push({ campo_id: { [Op.in]: ambito.campos } });
  // Sin unidades a cargo no debe coincidir ninguna fila.
  if (!condiciones.length) return { usuario_id: -1 };
  return { [Op.or]: condiciones };
};

/**
 * ¿Puede quien consulta ver o gestionar a este feligrés?
 * Sí cuando es él mismo, cuando tiene ámbito global, cuando el feligrés pertenece a una
 * unidad a su cargo o cuando él mismo lo registró.
 */
export const usuarioEnAmbito = async (ambito: AmbitoCenso, usuarioDestinoId: number): Promise<boolean> => {
  if (!Number.isInteger(usuarioDestinoId) || usuarioDestinoId <= 0) return false;
  if (ambito.global || ambito.usuarioId === usuarioDestinoId) return true;

  const filas = await db.query<{ pais_id: number; congregacion_id: number; campo_id: number; registrador: number | null }>(
    `SELECT uc.pais_id, uc.congregacion_id, uc.campo_id, u.idUsuarioQueRegistra AS registrador
       FROM usuario u
       LEFT JOIN usuarioCongregacion uc ON uc.usuario_id = u.id
      WHERE u.id = :usuarioDestinoId`,
    { replacements: { usuarioDestinoId }, type: QueryTypes.SELECT },
  );

  return filas.some(
    (fila) =>
      Number(fila.registrador) === ambito.usuarioId ||
      ambito.paises.includes(Number(fila.pais_id)) ||
      ambito.congregaciones.includes(Number(fila.congregacion_id)) ||
      ambito.campos.includes(Number(fila.campo_id)),
  );
};

/** ¿Está la unidad indicada (país, congregación o campo) dentro del ámbito? */
export const unidadEnAmbito = async (
  ambito: AmbitoCenso,
  unidad: { pais_id?: number | null; congregacion_id?: number | null; campo_id?: number | null },
): Promise<boolean> => {
  if (ambito.global) return true;
  const paisId = Number(unidad.pais_id) || 0;
  const congregacionId = Number(unidad.congregacion_id) || 0;
  const campoId = Number(unidad.campo_id) || 0;

  if (paisId && ambito.paises.includes(paisId)) return true;
  if (congregacionId && ambito.congregaciones.includes(congregacionId)) return true;
  if (campoId && ambito.campos.includes(campoId)) return true;

  // Una congregación o un campo también está en el ámbito si cuelga de un país o de una
  // congregación a cargo.
  if (congregacionId && ambito.paises.length) {
    const [fila] = await db.query<{ pais_id: number }>(
      "SELECT pais_id FROM congregacion WHERE id = :congregacionId",
      { replacements: { congregacionId }, type: QueryTypes.SELECT },
    );
    if (fila && ambito.paises.includes(Number(fila.pais_id))) return true;
  }
  if (campoId && (ambito.paises.length || ambito.congregaciones.length)) {
    const [fila] = await db.query<{ congregacion_id: number; pais_id: number }>(
      `SELECT ca.congregacion_id, co.pais_id
         FROM campo ca
         LEFT JOIN congregacion co ON co.id = ca.congregacion_id
        WHERE ca.id = :campoId`,
      { replacements: { campoId }, type: QueryTypes.SELECT },
    );
    if (fila && ambito.congregaciones.includes(Number(fila.congregacion_id))) return true;
    if (fila && ambito.paises.includes(Number(fila.pais_id))) return true;
  }
  return false;
};
