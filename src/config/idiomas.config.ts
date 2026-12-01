/**
 * Idiomas de la aplicación. Esta es la única lista del backend: para agregar un idioma basta
 * con añadirlo aquí (la columna `usuario.idioma_preferido` no tiene ENUM ni CHECK).
 *
 * El backend solo guarda y devuelve la preferencia; no traduce nada.
 */
export const IDIOMAS_SOPORTADOS = ["es", "en", "fr", "it"] as const;

export type Idioma = (typeof IDIOMAS_SOPORTADOS)[number];

/** Idioma por defecto y de respaldo. */
export const IDIOMA_POR_DEFECTO: Idioma = "es";

/**
 * Normaliza un código de idioma y lo valida contra la lista soportada.
 * Acepta mayúsculas y variantes regionales: "EN", "en-US" y "en_us" devuelven "en".
 * Devuelve null si el valor no es un texto o el idioma no está soportado.
 */
export const normalizarIdioma = (valor: unknown): Idioma | null => {
  if (typeof valor !== "string") return null;
  const base = valor.trim().toLowerCase().split(/[-_]/)[0];
  return (IDIOMAS_SOPORTADOS as readonly string[]).includes(base) ? (base as Idioma) : null;
};
