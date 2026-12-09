/**
 * Caché en memoria para las consultas de geolocalización por IP.
 *
 * En un pico de logins (cientos de usuarios en pocos minutos) cada login consultaba ip-api.com
 * hasta 3 veces, y el servicio gratuito limita por IP del servidor: las consultas se encolaban
 * o fallaban y todo el login se volvía lento. Aquí:
 *  - la misma IP se consulta una sola vez por ventana (`TTL_EXITO_MS`);
 *  - las consultas simultáneas de una misma IP comparten la misma petición;
 *  - un fallo se recuerda poco tiempo (`TTL_ERROR_MS`) para no insistir mientras el servicio limita.
 *
 * Vive en la memoria de cada proceso, igual que los limitadores de rate-limiter.ts.
 */

const TTL_EXITO_MS = 60 * 60 * 1000;
const TTL_ERROR_MS = 30 * 1000;
const MAX_ENTRADAS = 5000;

type Entrada = { promesa: Promise<unknown>; expira: number };

const entradas = new Map<string, Entrada>();

export const limpiarCacheUbicacionIp = () => entradas.clear();

export const ubicacionConCache = <T>(clave: string, consultar: () => Promise<T>): Promise<T> => {
  const ahora = Date.now();
  const existente = entradas.get(clave);
  if (existente && existente.expira > ahora) return existente.promesa as Promise<T>;

  if (entradas.size >= MAX_ENTRADAS) {
    // Map conserva el orden de inserción: se descarta la entrada más antigua.
    const masAntigua = entradas.keys().next().value;
    if (masAntigua !== undefined) entradas.delete(masAntigua);
  }

  const entrada: Entrada = {
    promesa: consultar(),
    expira: ahora + TTL_EXITO_MS,
  };
  entrada.promesa.catch(() => {
    entrada.expira = Date.now() + TTL_ERROR_MS;
  });
  entradas.set(clave, entrada);
  return entrada.promesa as Promise<T>;
};
