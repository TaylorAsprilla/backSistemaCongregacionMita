# Conciliación de informes sin congregación

Herramienta de administración para revisar uno por uno los informes trimestrales antiguos que
no tienen congregación identificada y asignarles su unidad, o marcarlos como no atribuibles.

Código: `src/routes/conciliacionInformes.routes.ts`, `src/controllers/conciliacionInformes.controller.ts`,
`src/services/conciliacionInformes.ts`. Pruebas: `tests/conciliacion-informes.test.ts`.

## Qué es un informe sin ámbito

Un informe está **pendiente de conciliar** cuando:

```sql
estado <> 'Eliminado'
AND (tipo_congregacion IS NULL OR congregacion_id IS NULL)
AND (tipo_congregacion IS NULL OR tipo_congregacion <> 'NO_ATRIBUIBLE')
```

Son informes creados antes de que el informe guardara su unidad (migraciones 006 y 007). La
migración 010 solo los asignó cuando el autor tenía exactamente una unidad asignada; el resto
quedó sin ámbito.

## Por qué bloquea las comparaciones del tablero

El tablero de supervisión atribuye cada informe solo por `tipo_congregacion` + `congregacion_id`
(ver `docs/dashboard-supervision.md`, «Congregaciones (unidades) y estado de entrega»). Un informe
sin ámbito podría pertenecer a cualquier congregación, así que mientras exista alguno en el periodo
de comparación o en el histórico el tablero inhibe variaciones y tendencias, y si está en el periodo
seleccionado también los porcentajes de entrega y las alertas de pendientes.

## Reglas

- Solo permiso **ADMINISTRADOR** (`validarJWT` + `exigirPermisos(PERMISO.ADMINISTRADOR)` en todo el router).
  El usuario que concilia sale siempre de la sesión; los valores de usuario del cuerpo se ignoran.
- Solo se cambian metadatos (a qué unidad pertenece el informe), nunca el contenido de sus secciones.
  Por eso también se permite en informes **cerrados**. No se toca la instantánea `informeResponsable`.
- Ningún dato se borra. Cada cambio se hace en una transacción gestionada y deja un registro en
  `informeAuditoria` con `seccion = 'informe'`, `registro_id = id del informe`, el usuario de la sesión y
  `cambios = { antes, despues }` de los campos modificados.
- No puede haber dos informes de la misma unidad en el mismo periodo (`uq_informe_periodo_congregacion`,
  migración 007). Se comprueba antes de actualizar y, por si hay una carrera, también se captura la
  violación de la restricción única.
- El periodo que se compara es el **periodo efectivo**: `periodo`, o el trimestre de `createdAt` si es
  NULL (misma regla que el tablero, `SQL_PERIODO_INFORME`). La restricción única de MySQL solo protege
  filas con `periodo` informado; para informes antiguos sin periodo la comprobación previa es la única
  protección.
- La unidad elegida debe existir en su tabla (`pais`, `congregacion` o `campo`); puede estar inactiva
  porque el informe es histórico. Las sugerencias, en cambio, solo proponen unidades activas.

## Convención `NO_ATRIBUIBLE`

Un informe revisado que no se puede atribuir a ninguna unidad queda con
`tipo_congregacion = 'NO_ATRIBUIBLE'` y `congregacion_id = NULL`. La columna es `VARCHAR(20)`,
así que no requiere migración.

- No se borra ni se suma a ninguna congregación: todas las comparaciones de ámbito del backend
  usan `PAIS` / `CONGREGACION` / `CAMPO` explícitos y lo excluyen.
- Deja de contar como informe sin ámbito. **Importante:** como `congregacion_id` es NULL, cualquier
  consulta que detecte "sin ámbito" con `tipo_congregacion IS NULL OR congregacion_id IS NULL` debe
  excluir además `tipo_congregacion = 'NO_ATRIBUIBLE'` (es el caso de
  `dashboardSupervision/consultas.obtenerInformesSinAmbito`).
- Se puede asignar después a una unidad (PUT `/:id`) o devolver a pendiente (PUT `/:id/pendiente`).

## Endpoints

Base: `/api/conciliacion-informes`. Errores: `{ ok: false, code, msg }` con `code` estable y `msg`
en español; nunca se devuelve el error interno. Sin sesión de ADMINISTRADOR: `403 SIN_PERMISO`.

### `GET /?estado=PENDIENTE|NO_ATRIBUIBLE&pagina=1&porPagina=20`

`estado` por defecto `PENDIENTE` (no distingue mayúsculas). `pagina` ≥ 1; `porPagina` por defecto 20,
máximo 100 (un valor mayor se recorta a 100). Orden: periodo efectivo descendente y luego id.

```json
{
  "ok": true,
  "estado": "PENDIENTE",
  "total": 66,
  "pagina": 1,
  "porPagina": 20,
  "resumen": { "pendientes": 66, "noAtribuibles": 0 },
  "informes": [
    {
      "id": 12,
      "periodo": "2026-04-01",
      "periodoInferido": false,
      "estado": "Cerrado",
      "fecha_cierre": "2026-07-08T05:05:00.000Z",
      "autor": { "id": 2182, "nombre": "Nombre Apellido" },
      "nombresGuardados": { "unidad": "…", "pais": "…", "congregacion": "…", "campo": "…" },
      "sugerencias": [
        { "tipo": "CONGREGACION", "id": 43, "nombre": "Bogotá", "pais": "Colombia",
          "motivo": "RESPONSABLE_AL_CIERRE", "ocupada": false, "informeExistenteId": null }
      ]
    }
  ]
}
```

- `periodoInferido: true` cuando la columna `periodo` es NULL y se usa el trimestre de creación.
- `autor.id` / `autor.nombre` pueden ser null si el usuario ya no existe.
- `nombresGuardados`: columnas `nombre_unidad`, `nombre_pais`, `nombre_congregacion`, `nombre_campo` (pueden ser null).
- `sugerencias`: sin duplicados (`tipo` + `id`), en este orden; dentro de cada motivo, CONGREGACION antes
  que CAMPO y que PAIS, y luego por nombre:
  1. `RESPONSABLE_AL_CIERRE`: la instantánea `informeResponsable` (migración 006) guarda **personas y su
     rol** (`usuario_id`, `tipo_responsabilidad`), no la unidad. Se sugieren las unidades activas donde
     esas personas tienen **hoy** ese mismo rol (`OBRERO_PAIS` → país; `PRINCIPAL` → `idObreroEncargado`
     y `AUXILIAR` → `idObreroEncargadoDos` de congregación o campo), primero las que reúnen a más
     responsables de la instantánea. Es una aproximación: si las asignaciones cambiaron, puede no acertar.
  2. `NOMBRE_GUARDADO`: unidades activas cuyo nombre coincide sin tildes ni mayúsculas:
     `nombre_congregacion` → CONGREGACION, `nombre_campo` → CAMPO, `nombre_pais` → PAIS y, por último,
     `nombre_unidad` contra los tres tipos. Entre homónimos van primero los del país guardado.
  3. `RESPONSABLE_ACTUAL`: unidades de las que el autor es hoy obrero encargado (país:
     `idObreroEncargado`; congregación y campo: `idObreroEncargado` o `idObreroEncargadoDos`).
- `ocupada: true` e `informeExistenteId` cuando la unidad ya tiene otro informe (en cualquier estado,
  como la restricción única) en el mismo periodo efectivo. Una sugerencia nunca se aplica sola.
- Cinco consultas por página, sin N+1: resumen, página, instantáneas, catálogo de unidades activas
  y ocupación.

Errores: `400 ESTADO_INVALIDO`, `400 PAGINACION_INVALIDA`.

### `PUT /:id` — asignar unidad

Cuerpo: `{ "tipo": "PAIS" | "CONGREGACION" | "CAMPO", "congregacion_id": 43 }`.

Solo para informes pendientes o `NO_ATRIBUIBLE`. Actualiza `tipo_congregacion`, `congregacion_id` y
los nombres guardados con los de la unidad, calculados con `obtenerUnidadYResponsablesActuales`
(los mismos que guardan `crearInforme` y el cierre). Auditoría `accion = 'CONCILIACION'`.

```json
{ "ok": true, "informe": { "id": 12, "tipo_congregacion": "CONGREGACION", "congregacion_id": 43, "nombre_unidad": "Bogotá" } }
```

| HTTP | `code`                     | Cuándo                                                        |
| ---- | -------------------------- | ------------------------------------------------------------- |
| 400  | `ID_INVALIDO`              | `:id` no es un entero positivo                                |
| 400  | `TIPO_INVALIDO`            | `tipo` no es PAIS, CONGREGACION o CAMPO                        |
| 400  | `CONGREGACION_INVALIDA`    | `congregacion_id` no es un entero positivo                     |
| 404  | `INFORME_NO_ENCONTRADO`    | El informe no existe                                          |
| 404  | `UNIDAD_NO_ENCONTRADA`     | La unidad no existe en su tabla                               |
| 409  | `INFORME_ELIMINADO`        | El informe está eliminado                                     |
| 409  | `INFORME_CON_CONGREGACION` | El informe ya tiene unidad (revertir primero si fue un error) |
| 409  | `INFORME_DUPLICADO`        | Otra fila tiene esa unidad en el mismo periodo; incluye `informeExistenteId` (null si no se pudo determinar tras una carrera) |

### `PUT /:id/no-atribuible`

Marca un informe pendiente como `NO_ATRIBUIBLE` (`congregacion_id = NULL`). Conserva los nombres
guardados. Auditoría `accion = 'NO_ATRIBUIBLE'`.

```json
{ "ok": true, "informe": { "id": 12, "tipo_congregacion": "NO_ATRIBUIBLE", "congregacion_id": null, "nombre_unidad": null } }
```

Errores: `400 ID_INVALIDO`, `404 INFORME_NO_ENCONTRADO`, `409 INFORME_ELIMINADO`,
`409 INFORME_YA_NO_ATRIBUIBLE`, `409 INFORME_CON_CONGREGACION`.

### `PUT /:id/pendiente` — revertir

Devuelve `tipo_congregacion` y `congregacion_id` a NULL y conserva los nombres guardados. Auditoría
`accion = 'CONCILIACION_REVERTIDA'`. Solo se permite si:

- el informe está marcado `NO_ATRIBUIBLE`, o
- la última acción de conciliación de su auditoría (`seccion = 'informe'`, acciones `CONCILIACION`,
  `NO_ATRIBUIBLE`, `CONCILIACION_REVERTIDA`) es `CONCILIACION` **y** su `despues` coincide con la unidad
  actual del informe.

Así no se puede vaciar el ámbito de un informe que lo obtuvo al crearse o por la migración 010.

```json
{ "ok": true, "informe": { "id": 12, "tipo_congregacion": null, "congregacion_id": null, "nombre_unidad": "Bogotá" } }
```

Errores: `400 ID_INVALIDO`, `404 INFORME_NO_ENCONTRADO`, `409 INFORME_ELIMINADO`, `409 REVERSION_NO_PERMITIDA`.

## Cómo revertir una asignación errónea

1. `PUT /api/conciliacion-informes/:id/pendiente` (vuelve a la lista PENDIENTE).
2. `PUT /api/conciliacion-informes/:id` con la unidad correcta, o `PUT /:id/no-atribuible`.

El historial completo queda en `GET /api/informe/:id/auditoria`.
