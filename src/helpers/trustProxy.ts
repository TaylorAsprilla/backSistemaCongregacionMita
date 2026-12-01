/**
 * Interpreta la variable TRUST_PROXY para `app.set("trust proxy", ...)`:
 * un número de saltos ("1", "2"), "false" o, por defecto, true (comportamiento anterior).
 */
export const leerTrustProxy = (valor?: string): boolean | number => {
  const texto = String(valor ?? "").trim().toLowerCase();
  if (texto === "false") return false;
  const saltos = Number(texto);
  if (texto !== "" && Number.isInteger(saltos) && saltos >= 0) return saltos;
  return true;
};
