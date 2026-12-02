export const paisPerteneceAlAlcance = (paisId: number, paisesAutorizados: number[]): boolean =>
  paisesAutorizados.includes(paisId);

const normalizarPermiso = (permiso: string): string =>
  permiso
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();

export const tienePermisoObreroPais = (
  permisosIds: string[],
  nombresPermisos: string[],
  permisoObreroPaisId: string,
): boolean =>
  permisosIds.includes(permisoObreroPaisId) ||
  nombresPermisos.some((permiso) => normalizarPermiso(permiso) === "OBRERO PAIS");

export interface PaisAsignado {
  id: number;
  nombre: string;
}

/** Países asignados al Obrero País con su nombre (del catálogo activo), en orden alfabético. */
export const ordenarPaisesAsignados = (
  paisesIds: number[],
  catalogo: { id: number; nombre: string }[],
): PaisAsignado[] =>
  catalogo
    .filter((pais) => paisesIds.includes(pais.id))
    .map((pais) => ({ id: pais.id, nombre: pais.nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es") || a.id - b.id);

/**
 * País que consulta el Obrero País: el solicitado (`pais_id`) si es uno de los suyos o, sin
 * `pais_id`, el primero en orden alfabético. `null` = sin permiso (país ajeno o sin países).
 */
export const resolverPaisSupervision = (
  paisesAsignados: PaisAsignado[],
  paisSolicitado: number | null,
): number | null => {
  if (!paisesAsignados.length) return null;
  if (paisSolicitado === null) return paisesAsignados[0].id;
  return paisPerteneceAlAlcance(paisSolicitado, paisesAsignados.map((pais) => pais.id))
    ? paisSolicitado
    : null;
};
