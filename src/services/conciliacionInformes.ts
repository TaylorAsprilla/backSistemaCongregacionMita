/**
 * Conciliación de informes trimestrales antiguos sin congregación identificada.
 *
 * Un informe "sin ámbito" (pendiente de conciliar) tiene `estado <> 'Eliminado'` y
 * `tipo_congregacion IS NULL OR congregacion_id IS NULL`, sin la marca NO_ATRIBUIBLE.
 * El administrador lo asigna a una unidad (PAIS, CONGREGACION o CAMPO) o lo marca como
 * no atribuible (`tipo_congregacion = 'NO_ATRIBUIBLE'`, `congregacion_id = NULL`).
 *
 * Solo se corrigen metadatos (a qué unidad pertenece el informe), nunca el contenido
 * de sus secciones, así que también se permite en informes cerrados. Cada cambio deja
 * un registro en `informeAuditoria` (seccion = 'informe'). Ningún dato se borra.
 *
 * El acceso a datos está detrás de `RepositorioConciliacion` para poder probar las
 * reglas sin base de datos (`setRepositorioConciliacion`).
 */
import { QueryTypes, Transaction } from "sequelize";
import db from "../database/connection";
import { ESTADO_INFORME_ENUM } from "../enum/informe.enum";
import { registrarAuditoriaInforme } from "../helpers/informeAuditoria";
import Campo from "../models/campo.model";
import Congregacion from "../models/congregacion.model";
import Informe from "../models/informe.model";
import Pais from "../models/pais.model";
import { obtenerUnidadYResponsablesActuales, TipoCongregacionInforme } from "./informeResponsables";

// ------------------------------------------------------------------ Constantes

/** Marca de un informe revisado que no se puede atribuir a ninguna unidad. */
export const TIPO_NO_ATRIBUIBLE = "NO_ATRIBUIBLE";

export const TIPOS_ASIGNABLES: readonly TipoCongregacionInforme[] = ["PAIS", "CONGREGACION", "CAMPO"];

export const ESTADOS_CONCILIACION = ["PENDIENTE", "NO_ATRIBUIBLE"] as const;
export type EstadoConciliacion = (typeof ESTADOS_CONCILIACION)[number];

export const ACCION_AUDITORIA = {
  CONCILIACION: "CONCILIACION",
  NO_ATRIBUIBLE: "NO_ATRIBUIBLE",
  CONCILIACION_REVERTIDA: "CONCILIACION_REVERTIDA",
} as const;

export const MOTIVO_SUGERENCIA = {
  RESPONSABLE_AL_CIERRE: "RESPONSABLE_AL_CIERRE",
  NOMBRE_GUARDADO: "NOMBRE_GUARDADO",
  RESPONSABLE_ACTUAL: "RESPONSABLE_ACTUAL",
} as const;
export type MotivoSugerencia = (typeof MOTIVO_SUGERENCIA)[keyof typeof MOTIVO_SUGERENCIA];

export const POR_PAGINA_POR_DEFECTO = 20;
export const POR_PAGINA_MAXIMO = 100;

/**
 * Periodo efectivo del informe: el registrado o, en informes antiguos sin periodo, el
 * trimestre de su creación. Es la misma regla que usa el tablero de supervisión
 * (`SQL_PERIODO_INFORME` en `dashboardSupervision/consultas.ts`).
 */
const SQL_PERIODO_EFECTIVO =
  "COALESCE(i.periodo, DATE_ADD(MAKEDATE(YEAR(i.createdAt), 1), INTERVAL (QUARTER(i.createdAt) - 1) * 3 MONTH))";

const SQL_FILTRO_ESTADO: Record<EstadoConciliacion, string> = {
  PENDIENTE: `i.es_prueba = 0 AND i.estado <> 'Eliminado'
        AND (i.tipo_congregacion IS NULL OR i.congregacion_id IS NULL)
        AND (i.tipo_congregacion IS NULL OR i.tipo_congregacion <> '${TIPO_NO_ATRIBUIBLE}')`,
  NO_ATRIBUIBLE: `i.es_prueba = 0 AND i.estado <> 'Eliminado' AND i.tipo_congregacion = '${TIPO_NO_ATRIBUIBLE}'`,
};

const ORDEN_TIPO: Record<TipoCongregacionInforme, number> = { CONGREGACION: 0, CAMPO: 1, PAIS: 2 };

// ------------------------------------------------------------------ Tipos

export interface FilaInformeConciliacion {
  id: number;
  usuario_id: number | null;
  /** Periodo efectivo (YYYY-MM-DD). */
  periodo: string | null;
  /** Valor de la columna `periodo` (null en informes antiguos). */
  periodo_registrado: string | null;
  estado: string;
  fecha_cierre: Date | string | null;
  tipo_congregacion: string | null;
  congregacion_id: number | null;
  nombre_unidad: string | null;
  nombre_pais: string | null;
  nombre_congregacion: string | null;
  nombre_campo: string | null;
  autor_nombre?: string | null;
}

export interface UnidadCatalogo {
  tipo: TipoCongregacionInforme;
  id: number;
  nombre: string;
  nombre_pais: string | null;
  nombre_congregacion: string | null;
  nombre_campo: string | null;
  obreroPrincipal: number | null;
  obreroAuxiliar: number | null;
}

export interface ResponsableAlCierre {
  informe_id: number;
  usuario_id: number | null;
  tipo_responsabilidad: string;
}

export interface InformeEnUnidad {
  id: number;
  periodo: string;
  tipo_congregacion: string;
  congregacion_id: number;
}

export interface NombresUnidad {
  nombre_unidad: string;
  nombre_pais: string | null;
  nombre_congregacion: string | null;
  nombre_campo: string | null;
}

export interface Sugerencia {
  tipo: TipoCongregacionInforme;
  id: number;
  nombre: string;
  pais: string | null;
  motivo: MotivoSugerencia;
  ocupada: boolean;
  informeExistenteId: number | null;
}

export interface RepositorioConciliacion {
  contarPorEstado(): Promise<{ pendientes: number; noAtribuibles: number }>;
  listarInformes(estado: EstadoConciliacion, limite: number, desplazamiento: number): Promise<FilaInformeConciliacion[]>;
  listarResponsablesAlCierre(informeIds: number[]): Promise<ResponsableAlCierre[]>;
  listarUnidadesActivas(): Promise<UnidadCatalogo[]>;
  /** Informes con ámbito de esas unidades en esos periodos efectivos (cualquier estado). */
  listarInformesDeUnidades(
    periodos: string[],
    unidades: { tipo: TipoCongregacionInforme; id: number }[],
  ): Promise<InformeEnUnidad[]>;
  enTransaccion<T>(trabajo: (transaccion: Transaction | undefined) => Promise<T>): Promise<T>;
  obtenerInformeBloqueado(id: number, transaccion?: Transaction): Promise<FilaInformeConciliacion | null>;
  obtenerUnidad(
    tipo: TipoCongregacionInforme,
    id: number,
    transaccion?: Transaction,
  ): Promise<NombresUnidad | null>;
  /** Id de otro informe de la unidad en el mismo periodo efectivo, o null. */
  buscarInformeEnUnidad(
    periodo: string,
    tipo: TipoCongregacionInforme,
    unidadId: number,
    excluirInformeId: number,
    transaccion?: Transaction,
  ): Promise<number | null>;
  actualizarAmbito(id: number, campos: Record<string, unknown>, transaccion?: Transaction): Promise<void>;
  registrarAuditoria(
    datos: { informe_id: number; accion: string; usuario_id: number; cambios: unknown },
    transaccion?: Transaction,
  ): Promise<void>;
  /** Última acción de conciliación registrada en la auditoría del informe. */
  ultimaAccionDeConciliacion(
    informeId: number,
    transaccion?: Transaction,
  ): Promise<{ accion: string; cambios: unknown } | null>;
}

/** Error de negocio con código estable para el cliente. */
export class ErrorConciliacion extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    msg: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(msg);
    this.name = "ErrorConciliacion";
  }
}

// ------------------------------------------------------------------ Utilidades

const enteroPositivo = (valor: unknown): number | null => {
  const n = Number(valor);
  return valor !== null && valor !== undefined && Number.isInteger(n) && n > 0 ? n : null;
};

/** Compara nombres sin tildes, mayúsculas ni espacios repetidos. */
export const normalizarNombre = (valor: unknown): string | null => {
  if (typeof valor !== "string") return null;
  const normalizado = valor
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return normalizado || null;
};

const esTipoAsignable = (valor: unknown): valor is TipoCongregacionInforme =>
  TIPOS_ASIGNABLES.includes(valor as TipoCongregacionInforme);

const claveUnidad = (tipo: string, id: number) => `${tipo}:${id}`;

export const estaPendiente = (informe: FilaInformeConciliacion): boolean =>
  informe.estado !== ESTADO_INFORME_ENUM.ELIMINADO &&
  informe.tipo_congregacion !== TIPO_NO_ATRIBUIBLE &&
  (informe.tipo_congregacion === null ||
    informe.tipo_congregacion === undefined ||
    enteroPositivo(informe.congregacion_id) === null);

const esNoAtribuible = (informe: FilaInformeConciliacion): boolean =>
  informe.estado !== ESTADO_INFORME_ENUM.ELIMINADO && informe.tipo_congregacion === TIPO_NO_ATRIBUIBLE;

const esErrorDeUnicidad = (error: unknown): boolean => {
  const e = error as { name?: string; original?: { code?: string }; parent?: { code?: string } };
  return (
    e?.name === "SequelizeUniqueConstraintError" ||
    e?.original?.code === "ER_DUP_ENTRY" ||
    e?.parent?.code === "ER_DUP_ENTRY"
  );
};

const leerJson = (valor: unknown): any => {
  if (typeof valor !== "string") return valor ?? null;
  try {
    return JSON.parse(valor);
  } catch {
    return null;
  }
};

// ------------------------------------------------------------------ Sugerencias

type SugerenciaSinOcupacion = Omit<Sugerencia, "ocupada" | "informeExistenteId">;

const indexar = (unidades: UnidadCatalogo[]) => {
  const porNombre = new Map<string, UnidadCatalogo[]>();
  const porObrero = new Map<number, { unidad: UnidadCatalogo; rol: "PRINCIPAL" | "AUXILIAR" }[]>();
  const agregar = <K, V>(mapa: Map<K, V[]>, clave: K, valor: V) => {
    const lista = mapa.get(clave);
    if (lista) lista.push(valor);
    else mapa.set(clave, [valor]);
  };
  for (const unidad of unidades) {
    const nombre = normalizarNombre(unidad.nombre);
    if (nombre) agregar(porNombre, `${unidad.tipo}|${nombre}`, unidad);
    const principal = enteroPositivo(unidad.obreroPrincipal);
    const auxiliar = enteroPositivo(unidad.obreroAuxiliar);
    if (principal) agregar(porObrero, principal, { unidad, rol: "PRINCIPAL" as const });
    // El país solo tiene un obrero encargado.
    if (auxiliar && auxiliar !== principal && unidad.tipo !== "PAIS") {
      agregar(porObrero, auxiliar, { unidad, rol: "AUXILIAR" as const });
    }
  }
  return { porNombre, porObrero };
};

export type IndiceUnidades = ReturnType<typeof indexar>;
export const indexarUnidades = indexar;

const compararUnidades = (a: UnidadCatalogo, b: UnidadCatalogo) =>
  ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo] || a.nombre.localeCompare(b.nombre, "es") || a.id - b.id;

/** ¿Encaja la unidad con el rol guardado en la instantánea de responsables? */
const encajaRol = (tipoResponsabilidad: string, unidad: UnidadCatalogo, rol: "PRINCIPAL" | "AUXILIAR") => {
  switch (String(tipoResponsabilidad ?? "").toUpperCase()) {
    case "OBRERO_PAIS":
      return unidad.tipo === "PAIS";
    case "PRINCIPAL":
      return unidad.tipo !== "PAIS" && rol === "PRINCIPAL";
    case "AUXILIAR":
      return unidad.tipo !== "PAIS" && rol === "AUXILIAR";
    default:
      return true;
  }
};

/**
 * Sugerencias de unidad para un informe, sin duplicados y en orden de preferencia:
 * a) RESPONSABLE_AL_CIERRE, b) NOMBRE_GUARDADO, c) RESPONSABLE_ACTUAL.
 * Nunca se aplican solas: el administrador elige.
 */
export const calcularSugerencias = (
  informe: FilaInformeConciliacion,
  responsablesAlCierre: ResponsableAlCierre[],
  indice: IndiceUnidades,
): SugerenciaSinOcupacion[] => {
  const resultado = new Map<string, SugerenciaSinOcupacion>();
  const agregar = (unidades: UnidadCatalogo[], motivo: MotivoSugerencia) => {
    for (const unidad of unidades) {
      const clave = claveUnidad(unidad.tipo, unidad.id);
      if (resultado.has(clave)) continue;
      resultado.set(clave, {
        tipo: unidad.tipo,
        id: unidad.id,
        nombre: unidad.nombre,
        pais: unidad.nombre_pais ?? null,
        motivo,
      });
    }
  };

  // a) La instantánea guarda personas y su rol, no la unidad: se sugieren las unidades
  //    donde esas personas tienen hoy ese mismo rol, primero las que reúnen a más de ellas.
  const coincidencias = new Map<string, { unidad: UnidadCatalogo; votos: number }>();
  for (const responsable of responsablesAlCierre) {
    if (Number(responsable.informe_id) !== Number(informe.id)) continue;
    const usuarioId = enteroPositivo(responsable.usuario_id);
    if (!usuarioId) continue;
    for (const { unidad, rol } of indice.porObrero.get(usuarioId) ?? []) {
      if (!encajaRol(responsable.tipo_responsabilidad, unidad, rol)) continue;
      const clave = claveUnidad(unidad.tipo, unidad.id);
      const actual = coincidencias.get(clave);
      if (actual) actual.votos += 1;
      else coincidencias.set(clave, { unidad, votos: 1 });
    }
  }
  agregar(
    [...coincidencias.values()]
      .sort((a, b) => b.votos - a.votos || compararUnidades(a.unidad, b.unidad))
      .map(({ unidad }) => unidad),
    MOTIVO_SUGERENCIA.RESPONSABLE_AL_CIERRE,
  );

  // b) Nombres guardados en el informe.
  const pais = normalizarNombre(informe.nombre_pais);
  const congregacion = normalizarNombre(informe.nombre_congregacion);
  const porNombre = (tipo: TipoCongregacionInforme, nombre: string | null) =>
    nombre ? [...(indice.porNombre.get(`${tipo}|${nombre}`) ?? [])] : [];
  /** Primero las unidades cuya jerarquía también coincide con los nombres guardados. */
  const afinidad = (unidad: UnidadCatalogo) =>
    (pais && normalizarNombre(unidad.nombre_pais) === pais ? 1 : 0) +
    (unidad.tipo === "CAMPO" && congregacion && normalizarNombre(unidad.nombre_congregacion) === congregacion ? 1 : 0);
  const ordenarPorAfinidad = (unidades: UnidadCatalogo[]) =>
    unidades.sort((a, b) => afinidad(b) - afinidad(a) || compararUnidades(a, b));

  agregar(ordenarPorAfinidad(porNombre("CONGREGACION", congregacion)), MOTIVO_SUGERENCIA.NOMBRE_GUARDADO);
  agregar(
    ordenarPorAfinidad(porNombre("CAMPO", normalizarNombre(informe.nombre_campo))),
    MOTIVO_SUGERENCIA.NOMBRE_GUARDADO,
  );
  agregar(porNombre("PAIS", pais), MOTIVO_SUGERENCIA.NOMBRE_GUARDADO);
  const unidad = normalizarNombre(informe.nombre_unidad);
  agregar(
    ordenarPorAfinidad([
      ...porNombre("CONGREGACION", unidad),
      ...porNombre("CAMPO", unidad),
      ...porNombre("PAIS", unidad),
    ]),
    MOTIVO_SUGERENCIA.NOMBRE_GUARDADO,
  );

  // c) Unidades de las que el autor es hoy obrero encargado.
  const autorId = enteroPositivo(informe.usuario_id);
  agregar(
    autorId ? (indice.porObrero.get(autorId) ?? []).map(({ unidad: u }) => u).sort(compararUnidades) : [],
    MOTIVO_SUGERENCIA.RESPONSABLE_ACTUAL,
  );

  return [...resultado.values()];
};

// ------------------------------------------------------------------ Repositorio por defecto

const seleccionar = <T>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  db.query(sql, { replacements, type: QueryTypes.SELECT, transaction }) as Promise<T[]>;

const COLUMNAS_INFORME = `i.id, i.usuario_id,
       DATE_FORMAT(${SQL_PERIODO_EFECTIVO}, '%Y-%m-%d') AS periodo,
       DATE_FORMAT(i.periodo, '%Y-%m-%d') AS periodo_registrado,
       i.estado, i.fecha_cierre, i.tipo_congregacion, i.congregacion_id,
       i.nombre_unidad, i.nombre_pais, i.nombre_congregacion, i.nombre_campo`;

const MODELO_UNIDAD = { PAIS: Pais, CONGREGACION: Congregacion, CAMPO: Campo } as const;

export const repositorioConciliacionSql: RepositorioConciliacion = {
  async contarPorEstado() {
    const [fila] = await seleccionar<{ pendientes: unknown; noAtribuibles: unknown }>(
      `SELECT COALESCE(SUM(CASE WHEN ${SQL_FILTRO_ESTADO.PENDIENTE} THEN 1 ELSE 0 END), 0) AS pendientes,
              COALESCE(SUM(CASE WHEN ${SQL_FILTRO_ESTADO.NO_ATRIBUIBLE} THEN 1 ELSE 0 END), 0) AS noAtribuibles
         FROM informe i
        WHERE i.es_prueba = 0
          AND i.estado <> 'Eliminado'
          AND (i.tipo_congregacion IS NULL OR i.congregacion_id IS NULL)`,
    );
    return { pendientes: Number(fila?.pendientes ?? 0), noAtribuibles: Number(fila?.noAtribuibles ?? 0) };
  },

  listarInformes(estado, limite, desplazamiento) {
    return seleccionar<FilaInformeConciliacion>(
      `SELECT ${COLUMNAS_INFORME},
              NULLIF(TRIM(CONCAT_WS(' ',
                NULLIF(TRIM(u.primerNombre), ''), NULLIF(TRIM(u.segundoNombre), ''),
                NULLIF(TRIM(u.primerApellido), ''), NULLIF(TRIM(u.segundoApellido), ''))), '') AS autor_nombre
         FROM informe i
         LEFT JOIN usuario u ON u.id = i.usuario_id
        WHERE ${SQL_FILTRO_ESTADO[estado]}
        ORDER BY ${SQL_PERIODO_EFECTIVO} DESC, i.id ASC
        LIMIT :limite OFFSET :desplazamiento`,
      { limite, desplazamiento },
    );
  },

  async listarResponsablesAlCierre(informeIds) {
    if (!informeIds.length) return [];
    return seleccionar<ResponsableAlCierre>(
      `SELECT informe_id, usuario_id, tipo_responsabilidad
         FROM informeResponsable
        WHERE informe_id IN (:informeIds)`,
      { informeIds },
    );
  },

  async listarUnidadesActivas() {
    const filas = await seleccionar<any>(
      `SELECT 'PAIS' AS tipo, p.id, p.pais AS nombre, p.pais AS nombre_pais,
              NULL AS nombre_congregacion, NULL AS nombre_campo,
              p.idObreroEncargado AS obreroPrincipal, NULL AS obreroAuxiliar
         FROM pais p
        WHERE p.estado = 1
       UNION ALL
       SELECT 'CONGREGACION', c.id, c.congregacion, p.pais, c.congregacion, NULL,
              c.idObreroEncargado, c.idObreroEncargadoDos
         FROM congregacion c
         LEFT JOIN pais p ON p.id = c.pais_id
        WHERE c.estado = 1
       UNION ALL
       SELECT 'CAMPO', f.id, f.campo, p.pais, c.congregacion, f.campo,
              f.idObreroEncargado, f.idObreroEncargadoDos
         FROM campo f
         LEFT JOIN congregacion c ON c.id = f.congregacion_id
         LEFT JOIN pais p ON p.id = c.pais_id
        WHERE f.estado = 1`,
    );
    return filas.map((fila) => ({
      tipo: fila.tipo,
      id: Number(fila.id),
      nombre: String(fila.nombre ?? ""),
      nombre_pais: fila.nombre_pais ?? null,
      nombre_congregacion: fila.nombre_congregacion ?? null,
      nombre_campo: fila.nombre_campo ?? null,
      obreroPrincipal: enteroPositivo(fila.obreroPrincipal),
      obreroAuxiliar: enteroPositivo(fila.obreroAuxiliar),
    }));
  },

  async listarInformesDeUnidades(periodos, unidades) {
    if (!periodos.length || !unidades.length) return [];
    const filas = await seleccionar<any>(
      `SELECT i.id, DATE_FORMAT(${SQL_PERIODO_EFECTIVO}, '%Y-%m-%d') AS periodo,
              i.tipo_congregacion, i.congregacion_id
         FROM informe i
        WHERE i.es_prueba = 0
          AND i.tipo_congregacion IN ('PAIS', 'CONGREGACION', 'CAMPO')
          AND i.congregacion_id IN (:ids)
          AND ${SQL_PERIODO_EFECTIVO} IN (:periodos)`,
      { ids: [...new Set(unidades.map((u) => u.id))], periodos },
    );
    return filas.map((fila) => ({
      id: Number(fila.id),
      periodo: fila.periodo,
      tipo_congregacion: fila.tipo_congregacion,
      congregacion_id: Number(fila.congregacion_id),
    }));
  },

  enTransaccion(trabajo) {
    return db.transaction((transaccion) => trabajo(transaccion));
  },

  async obtenerInformeBloqueado(id, transaccion) {
    const [fila] = await seleccionar<FilaInformeConciliacion>(
      `SELECT ${COLUMNAS_INFORME} FROM informe i WHERE i.id = :id FOR UPDATE`,
      { id },
      transaccion,
    );
    return fila ?? null;
  },

  async obtenerUnidad(tipo, id, transaccion) {
    const existe = await (MODELO_UNIDAD[tipo] as any).findByPk(id, { attributes: ["id"], transaction: transaccion });
    if (!existe) return null;
    // Mismos nombres que guardan crearInforme y el cierre del informe.
    const ambito = await obtenerUnidadYResponsablesActuales(tipo, id, transaccion);
    return {
      nombre_unidad: ambito.nombre_unidad,
      nombre_pais: ambito.nombre_pais,
      nombre_congregacion: ambito.nombre_congregacion,
      nombre_campo: ambito.nombre_campo,
    };
  },

  async buscarInformeEnUnidad(periodo, tipo, unidadId, excluirInformeId, transaccion) {
    const [fila] = await seleccionar<{ id: number }>(
      `SELECT i.id
         FROM informe i
        WHERE i.es_prueba = 0
          AND i.tipo_congregacion = :tipo
          AND i.congregacion_id = :unidadId
          AND i.id <> :excluirInformeId
          AND ${SQL_PERIODO_EFECTIVO} = :periodo
        ORDER BY i.id
        LIMIT 1`,
      { periodo, tipo, unidadId, excluirInformeId },
      transaccion,
    );
    return fila ? Number(fila.id) : null;
  },

  async actualizarAmbito(id, campos, transaccion) {
    await Informe.update(campos, { where: { id }, transaction: transaccion });
  },

  async registrarAuditoria(datos, transaccion) {
    await registrarAuditoriaInforme({
      informe_id: datos.informe_id,
      seccion: "informe",
      registro_id: datos.informe_id,
      accion: datos.accion,
      usuario_id: datos.usuario_id,
      cambios: datos.cambios,
      transaction: transaccion,
    });
  },

  async ultimaAccionDeConciliacion(informeId, transaccion) {
    const [fila] = await seleccionar<{ accion: string; cambios: unknown }>(
      `SELECT accion, cambios
         FROM informeAuditoria
        WHERE informe_id = :informeId
          AND seccion = 'informe'
          AND accion IN (:acciones)
        ORDER BY fecha DESC, id DESC
        LIMIT 1`,
      { informeId, acciones: Object.values(ACCION_AUDITORIA) },
      transaccion,
    );
    return fila ? { accion: fila.accion, cambios: leerJson(fila.cambios) } : null;
  },
};

let repositorio: RepositorioConciliacion = repositorioConciliacionSql;

/** Sustituye el acceso a datos (pruebas). Sin argumento restablece el repositorio SQL. */
export const setRepositorioConciliacion = (nuevo?: RepositorioConciliacion) => {
  repositorio = nuevo ?? repositorioConciliacionSql;
};

// ------------------------------------------------------------------ Casos de uso

export interface ResultadoListado {
  estado: EstadoConciliacion;
  total: number;
  pagina: number;
  porPagina: number;
  resumen: { pendientes: number; noAtribuibles: number };
  informes: {
    id: number;
    periodo: string | null;
    periodoInferido: boolean;
    estado: string;
    fecha_cierre: Date | string | null;
    autor: { id: number | null; nombre: string | null };
    nombresGuardados: { unidad: string | null; pais: string | null; congregacion: string | null; campo: string | null };
    sugerencias: Sugerencia[];
  }[];
}

/** Lista una página de informes por conciliar, con sugerencias. Cinco consultas por página. */
export const listarInformesConciliacion = async (parametros: {
  estado: EstadoConciliacion;
  pagina: number;
  porPagina: number;
}): Promise<ResultadoListado> => {
  const { estado, pagina, porPagina } = parametros;
  const [resumen, filas] = await Promise.all([
    repositorio.contarPorEstado(),
    repositorio.listarInformes(estado, porPagina, (pagina - 1) * porPagina),
  ]);
  const base = {
    estado,
    total: estado === "PENDIENTE" ? resumen.pendientes : resumen.noAtribuibles,
    pagina,
    porPagina,
    resumen,
  };
  if (!filas.length) return { ...base, informes: [] };

  const [responsables, unidades] = await Promise.all([
    repositorio.listarResponsablesAlCierre(filas.map((fila) => Number(fila.id))),
    repositorio.listarUnidadesActivas(),
  ]);
  const indice = indexar(unidades);
  const sugerenciasPorInforme = filas.map((fila) => calcularSugerencias(fila, responsables, indice));

  const periodos = [...new Set(filas.map((fila) => fila.periodo).filter((p): p is string => !!p))];
  const unidadesSugeridas = sugerenciasPorInforme.flat().map(({ tipo, id }) => ({ tipo, id }));
  const ocupacion = new Map<string, number[]>();
  for (const informe of await repositorio.listarInformesDeUnidades(periodos, unidadesSugeridas)) {
    const clave = `${informe.periodo}|${claveUnidad(informe.tipo_congregacion, Number(informe.congregacion_id))}`;
    ocupacion.set(clave, [...(ocupacion.get(clave) ?? []), Number(informe.id)].sort((a, b) => a - b));
  }

  return {
    ...base,
    informes: filas.map((fila, indiceFila) => ({
      id: Number(fila.id),
      periodo: fila.periodo ?? null,
      periodoInferido: !fila.periodo_registrado,
      estado: fila.estado,
      fecha_cierre: fila.fecha_cierre ?? null,
      autor: { id: enteroPositivo(fila.usuario_id), nombre: fila.autor_nombre ?? null },
      nombresGuardados: {
        unidad: fila.nombre_unidad ?? null,
        pais: fila.nombre_pais ?? null,
        congregacion: fila.nombre_congregacion ?? null,
        campo: fila.nombre_campo ?? null,
      },
      sugerencias: sugerenciasPorInforme[indiceFila].map((sugerencia) => {
        const otros = (fila.periodo
          ? ocupacion.get(`${fila.periodo}|${claveUnidad(sugerencia.tipo, sugerencia.id)}`) ?? []
          : []
        ).filter((id) => id !== Number(fila.id));
        return { ...sugerencia, ocupada: otros.length > 0, informeExistenteId: otros[0] ?? null };
      }),
    })),
  };
};

const noEncontrado = () => new ErrorConciliacion(404, "INFORME_NO_ENCONTRADO", "El informe no existe.");

const obtenerInformeConciliable = async (id: number, transaccion?: Transaction) => {
  const informe = await repositorio.obtenerInformeBloqueado(id, transaccion);
  if (!informe) throw noEncontrado();
  if (informe.estado === ESTADO_INFORME_ENUM.ELIMINADO) {
    throw new ErrorConciliacion(409, "INFORME_ELIMINADO", "El informe está eliminado y no se puede conciliar.");
  }
  return informe;
};

const ambitoDe = (informe: FilaInformeConciliacion) => ({
  tipo_congregacion: informe.tipo_congregacion ?? null,
  congregacion_id: informe.congregacion_id === null || informe.congregacion_id === undefined
    ? null
    : Number(informe.congregacion_id),
});

const errorDuplicado = (informeExistenteId: number | null) =>
  new ErrorConciliacion(
    409,
    "INFORME_DUPLICADO",
    "Esa congregación ya tiene otro informe en el mismo periodo. Revise ese informe antes de asignar este.",
    { informeExistenteId },
  );

/** Asigna la unidad a un informe sin ámbito o marcado NO_ATRIBUIBLE. */
export const asignarUnidadInforme = async (parametros: {
  informeId: number;
  tipo: TipoCongregacionInforme;
  unidadId: number;
  usuarioId: number;
}) => {
  const { informeId, tipo, unidadId, usuarioId } = parametros;
  let periodo: string | null = null;
  try {
    return await repositorio.enTransaccion(async (transaccion) => {
      const informe = await obtenerInformeConciliable(informeId, transaccion);
      if (!estaPendiente(informe) && !esNoAtribuible(informe)) {
        throw new ErrorConciliacion(
          409,
          "INFORME_CON_CONGREGACION",
          "El informe ya tiene congregación asignada. Si fue una conciliación errónea, reviértala primero.",
        );
      }
      periodo = informe.periodo ?? null;

      const nombres = await repositorio.obtenerUnidad(tipo, unidadId, transaccion);
      if (!nombres) {
        throw new ErrorConciliacion(404, "UNIDAD_NO_ENCONTRADA", "La congregación indicada no existe.");
      }
      if (periodo) {
        const existente = await repositorio.buscarInformeEnUnidad(periodo, tipo, unidadId, informeId, transaccion);
        if (existente) throw errorDuplicado(existente);
      }

      const despues = {
        tipo_congregacion: tipo,
        congregacion_id: unidadId,
        nombre_unidad: nombres.nombre_unidad,
        nombre_pais: nombres.nombre_pais,
        nombre_congregacion: nombres.nombre_congregacion,
        nombre_campo: nombres.nombre_campo,
      };
      const antes = {
        ...ambitoDe(informe),
        nombre_unidad: informe.nombre_unidad ?? null,
        nombre_pais: informe.nombre_pais ?? null,
        nombre_congregacion: informe.nombre_congregacion ?? null,
        nombre_campo: informe.nombre_campo ?? null,
      };
      await repositorio.actualizarAmbito(informeId, despues, transaccion);
      await repositorio.registrarAuditoria(
        { informe_id: informeId, accion: ACCION_AUDITORIA.CONCILIACION, usuario_id: usuarioId, cambios: { antes, despues } },
        transaccion,
      );
      return {
        id: informeId,
        tipo_congregacion: tipo,
        congregacion_id: unidadId,
        nombre_unidad: nombres.nombre_unidad,
      };
    });
  } catch (error) {
    if (!esErrorDeUnicidad(error)) throw error;
    // Carrera: otra fila tomó la unidad en el mismo periodo entre la comprobación y el UPDATE.
    const existente = periodo
      ? await repositorio.buscarInformeEnUnidad(periodo, tipo, unidadId, informeId).catch(() => null)
      : null;
    throw errorDuplicado(existente);
  }
};

/** Marca un informe sin ámbito como NO_ATRIBUIBLE. */
export const marcarInformeNoAtribuible = async (parametros: { informeId: number; usuarioId: number }) => {
  const { informeId, usuarioId } = parametros;
  return repositorio.enTransaccion(async (transaccion) => {
    const informe = await obtenerInformeConciliable(informeId, transaccion);
    if (esNoAtribuible(informe)) {
      throw new ErrorConciliacion(409, "INFORME_YA_NO_ATRIBUIBLE", "El informe ya está marcado como no atribuible.");
    }
    if (!estaPendiente(informe)) {
      throw new ErrorConciliacion(
        409,
        "INFORME_CON_CONGREGACION",
        "El informe ya tiene congregación asignada. Si fue una conciliación errónea, reviértala primero.",
      );
    }
    const despues = { tipo_congregacion: TIPO_NO_ATRIBUIBLE, congregacion_id: null };
    await repositorio.actualizarAmbito(informeId, despues, transaccion);
    await repositorio.registrarAuditoria(
      {
        informe_id: informeId,
        accion: ACCION_AUDITORIA.NO_ATRIBUIBLE,
        usuario_id: usuarioId,
        cambios: { antes: ambitoDe(informe), despues },
      },
      transaccion,
    );
    return { id: informeId, ...despues, nombre_unidad: informe.nombre_unidad ?? null };
  });
};

/**
 * Devuelve a pendiente un informe NO_ATRIBUIBLE o asignado por conciliación. Conserva los
 * nombres guardados. No vacía el ámbito de un informe que lo obtuvo de otra forma.
 */
export const revertirConciliacionInforme = async (parametros: { informeId: number; usuarioId: number }) => {
  const { informeId, usuarioId } = parametros;
  return repositorio.enTransaccion(async (transaccion) => {
    const informe = await obtenerInformeConciliable(informeId, transaccion);
    const antes = ambitoDe(informe);
    if (!esNoAtribuible(informe)) {
      const ultima = estaPendiente(informe)
        ? null
        : await repositorio.ultimaAccionDeConciliacion(informeId, transaccion);
      const asignado = ultima?.accion === ACCION_AUDITORIA.CONCILIACION ? leerJson(ultima.cambios)?.despues : null;
      const coincide =
        asignado &&
        asignado.tipo_congregacion === antes.tipo_congregacion &&
        Number(asignado.congregacion_id) === antes.congregacion_id;
      if (!coincide) {
        throw new ErrorConciliacion(
          409,
          "REVERSION_NO_PERMITIDA",
          "Solo se puede devolver a pendiente un informe marcado como no atribuible o cuya congregación se asignó por conciliación.",
        );
      }
    }
    const despues = { tipo_congregacion: null, congregacion_id: null };
    await repositorio.actualizarAmbito(informeId, despues, transaccion);
    await repositorio.registrarAuditoria(
      {
        informe_id: informeId,
        accion: ACCION_AUDITORIA.CONCILIACION_REVERTIDA,
        usuario_id: usuarioId,
        cambios: { antes, despues },
      },
      transaccion,
    );
    return { id: informeId, ...despues, nombre_unidad: informe.nombre_unidad ?? null };
  });
};

export { esTipoAsignable, enteroPositivo };
