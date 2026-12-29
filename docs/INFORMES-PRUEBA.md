# Informes de práctica

Permiten que los obreros ensayen el informe trimestral completo (capacitación) sin tocar datos reales.
Requiere la migración `022-informe-prueba.sql` (ver `migrations/README.md`).

## Modelo

Un informe de práctica es una fila de `informe` con `es_prueba = 1` y `clave_prueba = id del obrero`.
Los reales tienen `es_prueba = 0` y `clave_prueba = 0`. El índice único es
`(periodo, tipo_congregacion, congregacion_id, clave_prueba)`:

- cada unidad conserva un solo informe **real** por periodo;
- cada obrero puede tener uno **de práctica** por unidad y periodo, sin chocar con el real ni con los
  de sus compañeros de la misma unidad;
- al eliminar uno de práctica, `clave_prueba` pasa a `-id` para liberar el índice y poder volver a practicar.

## Reglas

- **Crear:** `POST /api/informe` con `es_prueba: true`. Exige la misma responsabilidad vigente
  (`obtenerAmbitosResponsabilidad`) y el mismo periodo activo que un informe real.
- **Visibilidad:** solo su dueño y el ADMINISTRADOR lo ven o editan (`helpers/informe-autorizado.ts`).
  El Obrero País y los demás responsables de la unidad **no** lo ven. Las secciones (diezmos, metas,
  logros…) heredan la regla porque pasan por `obtenerInformeAutorizado` / `obtenerInformeEditable`.
- **Ciclo de vida:** se edita y se cierra a mano como uno real, pero **nunca vence ni se cierra solo**
  (`informeVencido` devuelve `false`; el cron de cierre filtra `es_prueba = 0`). Un informe de práctica
  se puede eliminar aunque esté cerrado.
- **Sin avisos:** `notificaciones/eventos.ts` descarta los informes de práctica (creación, cierre y
  recordatorios de pendientes; tampoco cuentan como entregados).
- **Arrastre aislado:** las metas y los asuntos pendientes solo se continúan entre informes del mismo
  tipo (reales con reales; práctica con la práctica del mismo obrero).
- **Mis informes:** `GET /api/informe/mios` añade los informes de práctica **propios** (abiertos o
  cerrados, no eliminados) con `es_prueba = true`. Nunca los de otros obreros.
- **Responsabilidades:** `GET /api/informe/responsabilidades?practica=true` devuelve, por unidad, el
  informe de práctica propio; sin el parámetro devuelve el real y nunca uno de práctica.

## Qué los excluye siempre

Cron de cierre, notificaciones, conciliación, `GET /api/informe` (listado), `verificar-abierto`,
resumen sin `informeId`, `trimestre-pais`, "Ver informes del país", conteo de informes en el censo de
usuarios, listados globales de metas y asuntos pendientes, y las alertas de supervisión
(que construyen sus propios filtros sin la marca).

## Dashboard de supervisión

Por defecto solo cuenta informes reales. Pueden incluirse de dos formas:

1. **Interruptor global:** variable de entorno `INFORMES_PRUEBA_EN_ESTADISTICAS=true`. Todos los
   usuarios del dashboard verán los informes de práctica mientras esté activa. Se lee en cada petición;
   en Elastic Beanstalk basta cambiar la variable (reinicia la aplicación). **Apagarla después de la
   capacitación.**
2. **Filtro del ADMINISTRADOR:** `incluir_pruebas=true` en la consulta. Si lo envía otro rol se ignora.

Con cualquiera de las dos, `contexto.filtros.incluirPruebas` es `true` y el listado de informes marca
cada fila con `es_prueba`. Las cifras mezclan práctica y realidad mientras esté activo: úselo solo
para demostrar el dashboard.

## Limpieza

`DELETE /api/informe/practica?confirmar=true` (solo ADMINISTRADOR) borra de forma definitiva todos los
informes de práctica con sus secciones, responsables y auditoría. Está acotado por `es_prueba = 1` y no
toca informes reales.
