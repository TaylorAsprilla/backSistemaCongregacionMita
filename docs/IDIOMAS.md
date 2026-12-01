# Idioma preferido del usuario

CMAR LIVE es multiidioma: `es`, `en`, `fr`, `it`. El español es el idioma por defecto y de respaldo.

El backend **solo guarda y devuelve** la preferencia del usuario; no traduce nada (mensajes de la API y
correos siguen en español).

- Lista de idiomas y normalización: `src/config/idiomas.config.ts` (único lugar; para agregar un idioma basta añadirlo ahí).
- Lectura y escritura: `src/services/preferenciasUsuario.ts`.
- Endpoints: `src/routes/preferencias.routes.ts`, `src/controllers/preferencias.controller.ts`.

## Regla de prioridad (la aplica el frontend)

1. Selección manual guardada en el navegador.
2. Idioma guardado en el perfil (`idiomaPreferido` del login / `GET /api/preferencias/idioma`).
3. Idioma del navegador, si está soportado.
4. `es`.

## Significado de NULL

`usuario.idioma_preferido = NULL` (y `idioma: null` / `idiomaPreferido: null` en la API) significa
**sin preferencia guardada**: el frontend sigue con el idioma del navegador y, si no lo soporta, español.
No equivale a español.

También se devuelve `null` cuando la sesión no tiene perfil (QR o congregación), cuando la migración 020
no está aplicada y cuando el valor guardado ya no está en la lista de idiomas soportados.

## Endpoints (`/api/preferencias`, requieren `x-token`)

El usuario sale **siempre de la sesión**; no hay parámetros para operar sobre otro usuario. Solo una sesión
NORMAL de un usuario activo tiene perfil (`obtenerContextoAutorizacion`).

### `GET /api/preferencias/idioma`

```json
{ "ok": true, "idioma": "en" }
```

`idioma` es `"es" | "en" | "fr" | "it" | null`. Sesión QR o de congregación: `{ "ok": true, "idioma": null }`.

### `PUT /api/preferencias/idioma`

Cuerpo: `{ "idioma": "en" }` o `{ "idioma": null }` (borra la preferencia). El valor se normaliza:
`"EN"`, `"en-US"` y `"en_us"` se guardan como `"en"`.

| Caso | Estado | Respuesta |
| --- | --- | --- |
| Guardado | `200` | `{ "ok": true, "idioma": "en" }` (el valor normalizado, o `null`) |
| Idioma no soportado, vacío, ausente o que no es texto | `400` | `{ "ok": false, "code": "IDIOMA_NO_SOPORTADO", "msg": "..." }` |
| Sesión QR o de congregación | `403` | `{ "ok": false, "code": "SIN_PERMISO", "msg": "..." }` |
| Migración 020 sin aplicar | `503` | `{ "ok": false, "code": "IDIOMA_NO_DISPONIBLE", "msg": "..." }` |
| Otro error | `500` | `{ "ok": false, "msg": "..." }` |

Las sesiones QR y de congregación guardan el idioma solo en el navegador.

## Login y renovación de token

`POST /api/login` y `GET /api/login/renew` agregan a su respuesta un campo de primer nivel:

```json
{ "ok": true, "token": "...", "idiomaPreferido": "en" }
```

`idiomaPreferido` es `"es" | "en" | "fr" | "it" | null`. Para una congregación siempre es `null`. Un fallo al
leerlo nunca impide el login ni la renovación (se devuelve `null`). El resto de la respuesta no cambió.

## Base de datos y orden de despliegue

Migración `migrations/020-usuario-idioma-preferido.sql`: agrega `usuario.idioma_preferido VARCHAR(5) NULL`
(sin ENUM ni CHECK; es idempotente).

La columna **no está declarada en el modelo Sequelize `Usuario`** a propósito: se lee y escribe con SQL
directo parametrizado. Por eso la migración puede aplicarse **antes o después** de desplegar el backend:

- Sin la migración, el sistema funciona igual que antes; `idiomaPreferido` e `idioma` son `null` y el `PUT`
  responde `503 IDIOMA_NO_DISPONIBLE` (el frontend conserva el idioma en el navegador). El log registra un
  único aviso por proceso.
- Con la migración, la preferencia se guarda y viaja entre navegadores y equipos.

No declarar la columna en el modelo mientras exista algún ambiente sin la migración 020.

## Pruebas

`tests/preferencias-idioma.test.ts` (sin base de datos; se ejecuta con `npm test`).
