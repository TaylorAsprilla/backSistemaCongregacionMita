# Dashboard Ejecutivo de Supervisión Congregacional

Panel para administradores que resume, por trimestre, la información registrada en los
informes de obreros de congregaciones y campos. **No asigna puntajes ni ordena unidades por
desempeño**: muestra la evidencia y sus variaciones; la interpretación corresponde al
administrador.

- Backend: `src/routes/dashboardSupervision.routes.ts` → `src/controllers/dashboardSupervision.controller.ts`
  → `src/services/dashboardSupervision.service.ts` (+ módulos puros en `src/services/dashboardSupervision/`).
- Frontend: ruta `#/sistema/dashboard-supervision` (menú **Reportes → Dashboard de Supervisión**),
  página `src/app/pages/administracion/reportes/dashboard-supervision/`.

## Seguridad

Todas las rutas usan `validarJWT` y `validarRolSupervision`
(`src/middlewares/validar-roles.ts`). Los permisos autorizados están en
`src/config/dashboardSupervision.config.ts` (`rolesAutorizados`, por defecto sólo
`ADMINISTRADOR`).

| Situación                         | Respuesta |
| --------------------------------- | --------- |
| Sin token / token inválido        | 401       |
| Usuario sin permiso autorizado    | 403       |
| Error consultando permisos        | 500       |

En el frontend la ruta está protegida con `RolesGuard` (`ROLES.ADMINISTRADOR`) y el ítem de
menú sólo se muestra a administradores.

## Reglas de negocio

### Periodos

- Unidad de análisis: trimestre (`anio`, `trimestre`). Por defecto, el periodo activo
  (trimestre de la fecha actual).
- Periodo efectivo de un informe: `informe.periodo` (migración 004) o, si es nulo, el
  inicio del trimestre de `createdAt`.
- Modos de comparación (`comparacion`):
  - `TRIMESTRE_ANTERIOR` (por defecto): Q3 2026 vs Q2 2026.
  - `MISMO_TRIMESTRE_ANIO_ANTERIOR`: Q3 2026 vs Q3 2025.
- Inicio de cobertura: **1 de julio de 2026** (`inicioCobertura` en la configuración).
  Aunque el registro comenzó en septiembre, se ingresaron las actividades de julio a
  septiembre: Q3 2026 es el primer trimestre completo, no un trimestre parcial.
- `contexto.coberturaTemporal` informa el inicio, si el periodo carece de cobertura,
  si está en curso o es futuro, si tiene cobertura parcial (`coberturaParcial`) y si admite
  comparación. No se calculan crecimientos contra periodos anteriores a la cobertura ni para
  periodos en curso.
  La interfaz oculta estadísticas de periodos sin cobertura, en lugar de mostrarlos
  como cero actividad o incumplimientos.

### Agrupación semestral y anual

Parámetro opcional `agrupacion` (en todos los endpoints de `/api/dashboard-supervision`,
`/api/supervision-pais` y `/api/supervision-obrero`, incluidos `/estado-congregaciones` e
`/informes`): `TRIMESTRE` (por defecto, se comporta exactamente como antes), `SEMESTRE` o `ANIO`.
Un valor distinto responde 400.

- `SEMESTRE`: el semestre del `anio` que contiene el `trimestre` indicado (S1 = T1+T2,
  S2 = T3+T4). `ANIO`: el año completo (`trimestre` no influye).
- `comparacion` admite además los valores genéricos `PERIODO_ANTERIOR` y
  `MISMO_PERIODO_ANIO_ANTERIOR`:

  | Agrupación  | Comparaciones admitidas (la primera es la de defecto) |
  | ----------- | ----------------------------------------------------- |
  | `TRIMESTRE` | `TRIMESTRE_ANTERIOR`, `MISMO_TRIMESTRE_ANIO_ANTERIOR`, `PERIODO_ANTERIOR` (= trimestre anterior), `MISMO_PERIODO_ANIO_ANTERIOR` (= mismo trimestre del año anterior) |
  | `SEMESTRE`  | `PERIODO_ANTERIOR` (S1 2027 → S2 2026; S2 2026 → S1 2026), `MISMO_PERIODO_ANIO_ANTERIOR` (S2 2026 → S2 2025) |
  | `ANIO`      | `PERIODO_ANTERIOR` (2027 → 2026) |

  Cualquier otra combinación (por ejemplo `ANIO` + `MISMO_PERIODO_ANIO_ANTERIOR` o
  `SEMESTRE` + `TRIMESTRE_ANTERIOR`) responde 400.
- `contexto.periodo` y `contexto.periodoComparacion` (tipo `PeriodoContextoDTO`) conservan los
  campos de siempre y añaden `agrupacion`, `fechaFin` (último día, inclusive) y `trimestres`
  (números de trimestre del periodo); en `SEMESTRE` también `semestre`. En `SEMESTRE`/`ANIO`,
  `etiqueta` es `"S2 2026"` / `"2026"`, `nombre` es `"segundo semestre de 2026"` / `"año 2026"` y
  `trimestre` es el primer trimestre del periodo. `descripcionComparacion`: `"semestre anterior
  (S1 2026)"`, `"mismo semestre del año anterior (S2 2025)"`, `"año anterior (2025)"`.
  `contexto.filtros.agrupacion` refleja la agrupación pedida.
- Cobertura: un periodo agrupado está sin cobertura si termina antes del inicio de cobertura;
  tiene **cobertura parcial** (`coberturaParcial: true`) si empieza antes (p. ej. el año 2026) y en
  ese caso no es comparable. Es comparable solo si el periodo terminó (fecha de Bogotá), si él y
  la comparación empiezan en o después del inicio de cobertura y si ninguno de sus trimestres
  tiene informes sin ámbito (`contexto.integridad` suma los de todos los trimestres del periodo
  y de la comparación).
- Indicadores: `valorPeriodo` suma todos los informes de los trimestres del periodo (abiertos y
  cerrados). Las variaciones agregan los informes **cerrados** de los trimestres del periodo y
  solo comparan las Congregaciones Ciudad con informe cerrado **en cada uno** de los trimestres
  de ambos periodos (`cobertura.unidadesComparadas`): una congregación con un trimestre sin
  informe cerrado no se compara, porque la diferencia reflejaría la cantidad de informes y no la
  actividad. La variación por congregación (`/unidades`, `variacionPorServicio`, alertas de
  variación) sigue la misma regla; si no se cumple, la variación queda sin datos, como hoy.
- Histórico y tendencias: siempre trimestrales. En `SEMESTRE`/`ANIO` el histórico termina en el
  último trimestre del periodo que ya comenzó (en un periodo futuro, en su primer trimestre).

#### Entrega en semestre y año (regla exacta)

- **Trimestres de entrega**: los trimestres del periodo cubiertos (empiezan en o después del
  inicio de cobertura) que **ya comenzaron** en la fecha de Bogotá, terminados o en curso. Los
  futuros no se esperan. En `TRIMESTRE` es siempre el trimestre seleccionado, como antes
  (`cobertura.trimestresEntrega`).
- **Informes esperados** (`cobertura.informesEsperados`) = Congregaciones Ciudad con obrero ×
  trimestres de entrega. Cada par ciudad × trimestre es `entregado` (informe cerrado),
  `enElaboracion` (abierto) o `pendiente` (sin informe), como el estado de un trimestre; un
  trimestre en curso sin informe cuenta como pendiente, igual que hoy en el trimestre en curso.
- `entregados`, `enElaboracion` y `pendientes` cuentan esos informes (suman `informesEsperados`);
  `conObrero` y `sinObrero` siguen contando ciudades (una vez, no por trimestre).
- `porcentajeConInforme` = (entregados + en elaboración) ÷ informes esperados × 100 y
  `porcentajeEntregado` = entregados ÷ informes esperados × 100. Son `null` sin informes
  esperados, sin cobertura o con informes sin ámbito en algún trimestre del periodo.
- `entregaPorPais` aplica la misma regla y añade `informesEsperados` (`total` y `sinObrero`
  siguen siendo ciudades).
- `estadoEntrega` de una congregación (`/unidades`, `/estado-congregaciones`, detalle) resume sus
  trimestres de entrega: `PENDIENTE` si falta alguno, si no `EN_ELABORACION` si alguno está
  abierto, si no `ENTREGADO`. El filtro `estado` de `/unidades` usa ese valor. En el detalle de un
  país o campo, `entregaAgregada` cuenta ciudades con ese estado resumido.
- Alertas: `INFORME_PENDIENTE` y `SECCIONES_SIN_REGISTROS` se evalúan en cada trimestre de
  entrega (con la etiqueta del trimestre, p. ej. «Q4 2026», y un `id` con sufijo `-2026-Q4`);
  se omiten los trimestres con informes sin ámbito. `SIN_OBRERO` aparece una vez con la etiqueta
  del periodo. Las de variación usan el periodo agregado («… en S1 2027 respecto a S2 2026»).
  Las de tendencia y asunto recurrente siguen siendo trimestrales.
- `/estado-congregaciones`: los hechos del informe (`ENTREGA_A_TIEMPO`, `CERRADO_AUTOMATICAMENTE`,
  `SECCIONES_COMPLETAS`, `METAS_CUMPLIDAS`, `ASUNTOS_RESUELTOS`) se observan en cada trimestre de
  entrega con su etiqueta, de modo que una congregación puede tener, por ejemplo, dos
  `ENTREGA_A_TIEMPO` (Q3 y Q4); los conteos siguen contando congregaciones, una vez por clave.
  Las observaciones que proceden de alertas se añaden una sola vez.
- Las notificaciones programadas (`generarAlertasSupervision`) siguen siendo trimestrales.

### Listado de informes de todos los obreros

La sección **Informes de todos los obreros**, exclusiva del dashboard del administrador,
se abre desde una pestaña junto a **Resumen de supervisión**. Ambas comparten los filtros
del Dashboard. Al regresar del informe completo se abre la pestaña de informes.
El listado
consulta `GET /api/dashboard-supervision/informes` con `anio`, `trimestre`, `busqueda`,
`pagina` y `porPagina` (máximo 100). Devuelve `{ ok, informes: { informes, total,
pagina, porPagina, totalPaginas } }`.

Incluye los informes no eliminados del trimestre seleccionado, abiertos y cerrados, de los
responsables asignados a congregaciones activas (país, ciudad o campo). Los parámetros
`pais_id`, `congregacion_id` y `campo_id` aplican la misma jerarquía del Dashboard:
país incluye sus ciudades y campos; ciudad incluye sus campos; campo incluye exclusivamente
sus responsables. Se consideran ambos responsables cuando la unidad permite dos.
El alcance del listado se selecciona por los responsables. Permite buscar por nombre del obrero o número de informe y abrir
el informe completo. Al regresar se conservan el periodo y los filtros geográficos.
La tabla muestra exclusivamente la jerarquía de la Congregación del informe, identificada
por `tipo_congregacion` y `congregacion_id`, sin combinar otras asignaciones del autor.
Un informe País muestra solo país; uno Ciudad muestra país y ciudad; uno Campo muestra
país, ciudad y campo. Los abiertos usan la jerarquía actual de esa unidad cuando está
disponible; los cerrados conservan los nombres guardados en el informe. Los informes
legados sin ámbito no infieren ubicaciones desde el autor. Las celdas no aplicables quedan vacías.
El endpoint usa los mismos controles JWT y de rol administrador que el resto del dashboard.

### Congregaciones (unidades) y estado de entrega

En la interfaz cada unidad se muestra como **congregación**, discriminada por tipo:

| `tipo`         | En pantalla          | Tabla      | Obrero(s) que la representan                      |
| -------------- | -------------------- | ---------- | ------------------------------------------------- |
| `PAIS`         | Congregación País    | `pais`     | `idObreroEncargado`                               |
| `CONGREGACION` | Congregación Ciudad  | `congregacion` | `idObreroEncargado` / `idObreroEncargadoDos`  |
| `CAMPO`        | Congregación Campo   | `campo`    | `idObreroEncargado` / `idObreroEncargadoDos`      |

Los cálculos asocian cada informe exclusivamente por `tipo_congregacion` +
`congregacion_id`, independientemente de su autor y de cambios de responsable.
Un mismo obrero encargado de Chile y Tuluá no comparte los datos de ambos informes.
Los informes legados sin ámbito no se atribuyen automáticamente a ninguna unidad.
La Congregación País entra en el alcance cuando no se filtra una Congregación
Ciudad o Campo. `cobertura.porTipo` entrega el conteo por tipo.

La cobertura de entrega y los indicadores del resumen corresponden exclusivamente a
**Congregaciones Ciudad**. El detalle de un país agrega sus ciudades; el de un campo
usa su ciudad. Los informes propios de País y Campo no se suman otra vez a esos
agregados. Los conteos de catálogo por tipo incluyen las unidades del alcance.

`contexto.integridad` cuenta los informes sin ámbito del periodo seleccionado, de la
comparación y del rango histórico. Son **conteos globales**, no atribuibles al filtro
geográfico. Si existen, la interfaz y las exportaciones avisan que los indicadores y
series excluyen esos registros y pueden ser parciales. No se infiere su ubicación
desde los responsables actuales, ni se modifican los datos históricos.
Un informe antiguo que se revisó y no puede atribuirse a ninguna congregación se marca con
`tipo_congregacion = 'NO_ATRIBUIBLE'` (y `congregacion_id` NULL): deja de contarse como sin
ámbito (`obtenerInformesSinAmbito`) y, como no es `PAIS`, `CONGREGACION` ni `CAMPO`, tampoco
entra en ninguna unidad ni en los agregados.
Con legados en alguno de los periodos comparados se inhiben los porcentajes de
crecimiento. Con legados en el periodo seleccionado, los porcentajes de entrega son
`null`, se ocultan las tarjetas de cumplimiento y se inhiben las alertas de pendientes.
Sin informe identificado no equivale necesariamente a incumplimiento. Las tendencias
de crecimiento o disminución se inhiben si el rango histórico contiene legados.

| Estado           | Significado                                      |
| ---------------- | ------------------------------------------------ |
| `ENTREGADO`      | Informe del periodo cerrado                      |
| `EN_ELABORACION` | Informe del periodo abierto                      |
| `PENDIENTE`      | Tiene obrero asignado pero no hay informe        |
| `SIN_OBRERO`     | No tiene obrero asignado                         |

Las Congregaciones Ciudad y Campo **sin obrero a cargo no cuentan en las estadísticas de
congregaciones** (`cuentaEnEstadisticas` en `alcance.ts`): quedan fuera de `cobertura.unidades`,
de `cobertura.porTipo`, de la distribución de ciudades por variación y de la tabla de
congregaciones. La tabla solo las muestra si se filtra expresamente por el estado `SIN_OBRERO`.
Se siguen informando aparte en `cobertura.sinObrero`, en el segmento "Sin obrero" de la entrega
por país y en la alerta `SIN_OBRERO`. Los porcentajes de entrega ya las excluían. Los datos de
informes que una de estas congregaciones haya entregado antes no se descartan de los agregados.
Los recordatorios de informe pendiente tampoco las cuentan.

### Variaciones

`porcentaje = (actual − anterior) / anterior × 100`, redondeado a dos decimales
(presentado con un decimal en la interfaz).

| Estado                           | Cuándo                                         |
| -------------------------------- | ---------------------------------------------- |
| `VARIACION`                      | Ambos valores existen y `anterior > 0`         |
| `SIN_BASE_COMPARATIVA`           | `anterior = 0` y `actual > 0`                  |
| `SIN_ACTIVIDAD`                  | `anterior = 0` y `actual = 0`                  |
| `SIN_INFORMACION_PREVIA`         | No hay dato anterior                           |
| `INFORMACION_ACTUAL_INCOMPLETA`  | Hay dato anterior pero no actual               |
| `SIN_INFORMACION`                | No hay ninguno                                 |

Clasificación (umbrales configurables, por defecto 10 % y 3 %):

| Tendencia                   | Regla                  |
| --------------------------- | ---------------------- |
| `INCREMENTO_SIGNIFICATIVO`  | ≥ +10 %                |
| `INCREMENTO_MODERADO`       | ≥ +3 % y < +10 %       |
| `ESTABLE`                   | > −3 % y < +3 %        |
| `DISMINUCION_MODERADA`      | ≤ −3 % y > −10 %       |
| `DISMINUCION_SIGNIFICATIVA` | ≤ −10 %                |

En la interfaz cada variación se muestra con flecha **y** texto (nunca sólo color).

**Base de comparación del alcance**: las variaciones agregadas (resumen) usan únicamente las
unidades que tienen informe **cerrado en ambos periodos** (`cobertura.unidadesComparadas`), para no
confundir "más informes" con "más actividad". `valorPeriodo` sí incluye todos los informes
del periodo, incluidos los abiertos, cuyos datos son provisionales. Cada indicador compara
solo las unidades con información de esa métrica en ambos periodos; una sección ausente
no se sustituye por cero ni altera la base de comparación del otro periodo.
Los trimestres deben haber terminado en la fecha local de Bogotá y tener cobertura completa.

### Actividades y servicios

`tipoActividadEclesiastico.nombre` se normaliza (minúsculas, sin tildes) y se clasifica:

- contiene "servicio" → servicio; el día se toma del nombre (martes, jueves, domingo) o, si no
  lo indica, de `DAYOFWEEK(actividad.fecha)` → `SERVICIO_MARTES`, `SERVICIO_JUEVES`,
  `SERVICIO_DOMINGO`, `SERVICIO_OTROS_DIAS`;
- contiene "consejero" → `CONSEJERO`;
- contiene "vigilia" → `VIGILIA`;
- en otro caso → `OTRA`.

Las palabras clave están en la configuración.

La asistencia acumulada cuenta participaciones, **no personas únicas**. No existe
identificación de asistentes para calcular personas distintas.

### Datos ausentes y serie mensual

Una sección sin registros devuelve `null` y se muestra como “—”, no como cero actividad.
Un cero explícitamente registrado sigue siendo cero. No se añade un mecanismo nuevo
para confirmar secciones sin actividad.

`/tendencias` conserva las series trimestrales y añade `seriesMensuales`: asistencia
acumulada a servicios, cantidad de servicios y promedio por servicio. Usa el mes de
`actividad.fecha`, no la fecha de creación del informe, y únicamente los informes de
las ciudades del alcance. Los meses sin registros son `null`; no se crean meses
anteriores a julio de 2026 ni posteriores al mes actual. El mes actual es provisional.
No incluye una serie mensual de visitas porque sus registros no tienen la misma
fecha de evento verificable.

### Variación de asistencia por servicio

Para revisar muchas congregaciones a la vez, `/resumen` incluye `variacionPorServicio`: por cada
servicio (`general`, `martes`, `jueves`, `domingo`, `otros`), cuántas congregaciones del alcance
quedan en cada grupo según la variación de **su propio** promedio de asistencia por servicio
(periodo actual vs. comparación): `DISMINUCION_SIGNIFICATIVA`, `DISMINUCION_MODERADA`, `ESTABLE`,
`INCREMENTO_MODERADO`, `INCREMENTO_SIGNIFICATIVO` y `SIN_COMPARACION` (sin informe en alguno de
los periodos, sin base o sin servicios). Cada congregación cuenta una sola vez por servicio, de modo
que la suma de cada fila es el total de congregaciones del alcance.

En `/unidades`, `servicio` + `variacion` filtran la tabla por ese mismo grupo. `variacion` acepta
cualquiera de los grupos anteriores o `DISMINUYO` / `AUMENTO` (ambos niveles). Con `servicio`, el
orden `MAYOR_INCREMENTO` / `MAYOR_DISMINUCION` usa el promedio de ese servicio. Cada fila incluye
`promedioAsistenciaServicio`, `promedioServicioMartes`, `promedioServicioJueves`,
`promedioServicioDomingo` y `promedioServicioOtrosDias`.

### Entrega del informe por país

`/resumen` incluye `entregaPorPais`: por cada país del alcance (orden alfabético), el total de
**Congregaciones Ciudad** y cuántas tienen el informe del periodo `entregados` (cerrado),
`enElaboracion` (abierto), `pendientes` (con obrero, sin informe) o `sinObrero`.
`porcentajeConInforme` = (entregados + en elaboración) ÷ ciudades con responsable × 100.
Es el porcentaje de **informes iniciados**, no de entregados.
`cobertura.porcentajeEntregado` = entregados (cerrados) ÷ ciudades con responsable × 100.
Sin denominador o sin cobertura temporal los porcentajes son `null`. En `SEMESTRE`/`ANIO` el
denominador es `informesEsperados` (ver «Entrega en semestre y año»).

### Entrega manual frente a cierre automático

`/resumen` (los tres alcances) añade a `cobertura`, sobre los **entregados** del periodo (en
`SEMESTRE`/`ANIO`, sobre cada informe ciudad × trimestre entregado):

| Campo                     | Regla |
| ------------------------- | ----- |
| `entregadosManualmente`   | Cerrado con `usuario_cierre_id` no NULL y `fecha_cierre` no NULL |
| `cerradosAutomaticamente` | Cerrado con `usuario_cierre_id` NULL y `fecha_cierre` no NULL (cierre del sistema) |
| `cerradosSinDato`         | Cerrado sin `fecha_cierre` (anterior a la migración 006): no se sabe cómo se cerró |

Los tres suman `entregados`. Si una ciudad tuviera varios informes cerrados en el mismo
trimestre, basta uno manual para contarla como manual. `cobertura` añade también
`informesEsperados` y `trimestresEntrega`.

### Historial de entrega (`/tendencias`)

`/tendencias` (los tres alcances) añade `entregaPorPeriodo`: un elemento por trimestre del
histórico (`periodos`), sobre las Congregaciones Ciudad **con obrero** del alcance:

```json
{ "periodo": "2026-Q3", "etiqueta": "Q3 2026", "anio": 2026, "trimestre": 3,
  "esperadas": 12, "entregados": 9, "enElaboracion": 1, "pendientes": 2,
  "entregadosManualmente": 7, "cerradosAutomaticamente": 2, "cerradosSinDato": 0 }
```

Los conteos son `null` si el trimestre está fuera de la cobertura, aún no ha comenzado o tiene
informes sin ámbito. El trimestre en curso se cuenta (sus pendientes son provisionales).

### Alertas

Las alertas del dashboard (`/alertas` y `resumen.alertas`) solo incluyen **Congregaciones Ciudad**
(tipo `CONGREGACION`).

| Tipo                    | Nivel        | Regla                                                                 |
| ----------------------- | ------------ | --------------------------------------------------------------------- |
| `INFORME_PENDIENTE`     | Atención     | Unidad con obrero y sin informe en el periodo                         |
| `SIN_OBRERO`            | Atención     | Congregación Ciudad activa sin obrero asignado                        |
| `SECCIONES_SIN_REGISTROS` | Atención   | Informe cerrado de un trimestre terminado sin registros en alguna sección esperada |
| `DISMINUCION`           | Atención     | Indicador alertable con disminución significativa                      |
| `INCREMENTO`            | Informativa  | Indicador alertable con incremento significativo                       |
| `TENDENCIA_DISMINUCION` | Atención     | 3 variaciones consecutivas a la baja en el histórico                   |
| `TENDENCIA_CRECIMIENTO` | Informativa  | 3 variaciones consecutivas al alza en el histórico                     |
| `ASUNTO_RECURRENTE`     | Atención     | Mismo asunto pendiente (texto normalizado) en 3 trimestres seguidos    |

Un trimestre sin información interrumpe la racha de una tendencia. Las alertas de
variación y tendencia solo usan informes cerrados de trimestres terminados y cubiertos.
No se generan alertas de pendientes para periodos anteriores a la cobertura.

`SIN_OBRERO` y `SECCIONES_SIN_REGISTROS` no comparan periodos, así que existen desde el primer
trimestre cubierto. Las secciones esperadas son Actividades eclesiásticas, Aspecto espiritual,
Visitas, Logros y Metas (`SECCIONES_ESPERADAS` en `alertas.ts`); asuntos pendientes, situaciones
de visita y actividad económica pueden quedar vacías sin generar alerta. El mensaje aclara que
una sección vacía puede deberse a que no hubo novedades. Como el estado de entrega, ninguna de
las dos se calcula si el periodo tiene informes sin ámbito.

### Actividad económica

Los montos sólo se muestran cuando el alcance está limitado a un país, congregación o campo,
porque las monedas difieren entre países. Los diezmos no se incluyen.

## Endpoints

Base: `/api/dashboard-supervision`. Header obligatorio: `x-token`.

Parámetros comunes (query): `anio` (o `año`), `trimestre` (1‑4), `pais_id`,
`congregacion_id`, `campo_id`, `comparacion`, `agrupacion` (`TRIMESTRE` | `SEMESTRE` | `ANIO`,
opcional). Los IDs deben ser enteros y coherentes con la jerarquía; de lo contrario se responde 400.

`/filtros` mantiene `comparaciones` (los dos modos trimestrales) y añade `agrupaciones`
(`[{ valor, etiqueta, comparaciones: [{ valor, etiqueta }] }]`, la primera comparación de cada
una es la de defecto) y `semestres` (`[{ valor: 1, etiqueta: "S1", trimestres: [1, 2] }, …]`).

| Método | Ruta                      | Parámetros adicionales                                                       |
| ------ | ------------------------- | ---------------------------------------------------------------------------- |
| GET    | `/filtros`                | —                                                                            |
| GET    | `/resumen`                | —                                                                            |
| GET    | `/tendencias`             | —                                                                            |
| GET    | `/alertas`                | `tipo`, `nivel`                                                              |
| GET    | `/unidades`               | `busqueda`, `tipo`, `estado`, `orden`, `servicio`, `variacion`, `pagina`, `porPagina` (máx. 100) |
| GET    | `/unidades/:tipo/:id`     | `tipo` = `PAIS` \| `CONGREGACION` \| `CAMPO`                                   |
| GET    | `/estado-congregaciones`  | `busqueda`, `solo`, `tipo`, `pagina`, `porPagina` (máx. 100)                 |

`orden`: `NOMBRE`, `PAIS`, `CONGREGACION`, `MAYOR_INCREMENTO`, `MAYOR_DISMINUCION`,
`MAS_ALERTAS` (los dos de variación ordenan por la asistencia general; no es un ranking de
desempeño).

`/estado-congregaciones` existe también en `/api/supervision-pais` (el país asignado se impone
y otro `pais_id` responde 403) y en `/api/supervision-obrero` (debe indicarse una
`congregacion_id` o `campo_id` asignada; si no, 403), con el mismo ámbito que `/unidades`.

### Obrero País con varios países (`/api/supervision-pais`)

Los países salen siempre de la sesión (`obtenerContextoObreroPais`: países activos de los que es
encargado, con el permiso Obrero País). Sin ningún país, 403.

- Con **un** país todo funciona como antes: se impone su país y otro `pais_id` responde 403.
- Con **varios**: `/filtros` devuelve `paisesAsignados: [{ id, nombre }]` (orden alfabético) y
  limita `paises`, `congregaciones` y `campos` a sus países. El resto de endpoints aceptan
  `pais_id`, que debe ser uno de los suyos (si no, 403); sin `pais_id` se usa el primero en
  orden alfabético. El detalle (`/unidades/:tipo/:id`) admite unidades de cualquiera de sus
  países y responde 404 para las demás.
- `paisesAsignados` también se devuelve con un solo país (una entrada).
- La lectura de informes del Obrero País (`informe-autorizado.ts`, `getInformes`,
  informes por país) ya usaba todos sus países (`obtenerObrerosAsignadosAlPais(contexto.paises)`
  y `paisPerteneceAlAlcance`); no se amplía a otros países.

### Estado de las congregaciones (`GET /estado-congregaciones`)

Vista de aspectos favorables y puntos de atención de cada **Congregación Ciudad** del alcance.
No hay puntajes, calificaciones ni rankings: cada observación compara a la congregación solo
consigo misma (su informe anterior, sus propias variaciones) o con un hecho (la fecha límite
del periodo, las secciones esperadas), nunca con otras congregaciones. Usa el mismo dataset en
caché que el resto de endpoints. Las Congregaciones Ciudad sin obrero no aparecen ni cuentan.

Parámetros, además de los comunes:

| Parámetro             | Valores                                   | Defecto |
| --------------------- | ----------------------------------------- | ------- |
| `busqueda`            | texto: nombre, país u obrero (sin tildes) | —       |
| `solo`                | `ATENCION`, `FAVORABLE`, `TODAS`          | `TODAS` |
| `tipo`                | una `clave` de observación                | —       |
| `pagina`, `porPagina` | igual que `/unidades` (máx. 100)          | 1, 10   |

Un `solo` o `tipo` no válido responde 400. `solo=ATENCION` deja las congregaciones con algún
punto de atención; `FAVORABLE`, las que tienen algún aspecto favorable; `tipo`, las que tienen
esa observación (en cualquiera de las dos listas).

```json
{
  "ok": true,
  "contexto": { "...": "igual que en las demás respuestas" },
  "total": 42, "pagina": 1, "porPagina": 10, "totalPaginas": 5,
  "unidades": [
    {
      "unidad": { "tipo": "CONGREGACION", "id": 43, "nombre": "Bogotá", "pais_id": 2, "pais": "Colombia", "congregacion_id": 43, "congregacion": "Bogotá" },
      "obreros": ["Nombre Apellido"], "obrerosIds": [2182],
      "estadoEntrega": "ENTREGADO",
      "favorables": [{ "clave": "ENTREGA_A_TIEMPO", "mensaje": "El informe de Q3 2026 se entregó el 5 de octubre de 2026, antes del vencimiento del plazo (14 de octubre de 2026)." }],
      "atencion": [{ "clave": "SECCIONES_SIN_REGISTROS", "mensaje": "El informe de Q3 2026 de la congregación ciudad Bogotá se cerró sin registros en la sección Visitas. Si no hubo novedades en ella, no requiere acción." }]
    }
  ],
  "resumenPorPais": [
    { "pais_id": 2, "pais": "Colombia", "congregaciones": 12, "conAtencion": 5, "conFavorables": 9,
      "atencionPorTipo": { "INFORME_PENDIENTE": 2, "SECCIONES_SIN_REGISTROS": 3, "...": 0 },
      "favorablesPorTipo": { "ENTREGA_A_TIEMPO": 7, "...": 0 } }
  ],
  "totales": { "congregaciones": 42, "conAtencion": 15, "conFavorables": 30, "atencionPorTipo": { "...": 0 }, "favorablesPorTipo": { "...": 0 } }
}
```

- `unidades` es la página filtrada (`busqueda`, `solo`, `tipo`), ordenada por país y nombre
  (orden alfabético, no de desempeño). `total` cuenta las filas filtradas.
- `resumenPorPais` (países en orden alfabético) y `totales` se calculan sobre **todas** las
  congregaciones del alcance geográfico, antes de `busqueda`, `solo`, `tipo` y paginación.
- `atencionPorTipo` y `favorablesPorTipo` traen siempre todas las claves y cuentan
  **congregaciones**: una congregación con dos disminuciones suma 1 en `DISMINUCION`.
  `conAtencion` / `conFavorables` cuentan congregaciones con al menos una observación.
- Si el periodo no tiene cobertura (`coberturaTemporal.sinCobertura`) no se afirma ninguna
  observación: las listas quedan vacías.

Puntos de atención (`atencion`), en este orden:

| `clave`                   | Cuándo | Ejemplo de `mensaje` |
| ------------------------- | ------ | -------------------- |
| `INFORME_PENDIENTE`       | Alerta del mismo tipo (con obrero y sin informe del periodo) | No se ha registrado el informe de Q3 2026 para la congregación ciudad Bogotá. |
| `CERRADO_AUTOMATICAMENTE` | Informe del periodo cerrado sin usuario (`usuario_cierre_id` NULL) y con `fecha_cierre` igual o posterior a la fecha límite: lo cerró el sistema al vencer el plazo | El informe de Q3 2026 se cerró automáticamente al vencer el plazo (14 de octubre de 2026); no se registró una entrega manual. |
| `SECCIONES_SIN_REGISTROS` | Alerta del mismo tipo | El informe de Q3 2026 de la congregación ciudad Bogotá se cerró sin registros en la sección Visitas. Si no hubo novedades en ella, no requiere acción. |
| `TENDENCIA_DISMINUCION`   | Alerta del mismo tipo | Asistencia general a servicios muestra disminución durante 3 cambios trimestrales consecutivos (4 trimestres con datos) hasta Q2 2027. |
| `DISMINUCION`             | Alerta del mismo tipo (una entrada por indicador) | Asistencia general a servicios disminuyó 25 % en Q4 2026 respecto a Q3 2026 (100 → 75). |
| `ASUNTO_RECURRENTE`       | Alerta del mismo tipo (una entrada por asunto) | El asunto pendiente "Reparar el techo" se ha reportado durante 3 trimestres consecutivos. |

Aspectos favorables (`favorables`), en este orden:

| `clave`                 | Cuándo | Ejemplo de `mensaje` |
| ----------------------- | ------ | -------------------- |
| `ENTREGA_A_TIEMPO`      | Informe del periodo cerrado por un usuario (`usuario_cierre_id` no NULL) con `fecha_cierre` anterior a la fecha límite (`obtenerFechaCierreInforme`) | El informe de Q3 2026 se entregó el 5 de octubre de 2026, antes del vencimiento del plazo (14 de octubre de 2026). |
| `SECCIONES_COMPLETAS`   | Informe cerrado de un trimestre terminado y cubierto, sin la alerta `SECCIONES_SIN_REGISTROS` y sin informes sin ámbito en el periodo (las mismas condiciones en que se evalúa esa alerta) | El informe de Q3 2026 se cerró con registros en todas las secciones esperadas (Actividades eclesiásticas, Aspecto espiritual, Visitas, Logros y Metas). |
| `METAS_CUMPLIDAS`       | Metas activas del informe del periodo en estado "Cumplida" con `fechaCumplimiento` desde el inicio del trimestre (00:00 de Bogotá) y antes de la fecha límite del informe | Se registraron 3 metas cumplidas en el informe de Q3 2026. |
| `ASUNTOS_RESUELTOS`     | Asuntos pendientes del informe del trimestre inmediatamente anterior que ya no figuran (texto normalizado, como `ASUNTO_RECURRENTE`) en el del periodo; ambos informes deben existir y estar cerrados | 2 asuntos pendientes del informe del trimestre anterior ya no figuran en el informe de Q3 2026. |
| `TENDENCIA_CRECIMIENTO` | Alerta informativa del mismo tipo | Asistencia general a servicios muestra crecimiento durante 3 cambios trimestrales consecutivos (4 trimestres con datos) hasta Q2 2027. |
| `INCREMENTO`            | Alerta informativa del mismo tipo (una entrada por indicador) | Asistencia general a servicios aumentó 12,5 % en Q4 2026 respecto a Q3 2026 (80 → 90). |

Notas:

- Las observaciones que proceden de alertas heredan sus reglas de cobertura e integridad
  (comparabilidad, trimestres terminados, informes sin ámbito, legados en el histórico).
- `ENTREGA_A_TIEMPO` y `CERRADO_AUTOMATICAMENTE` no se afirman si falta `fecha_cierre`
  (informes cerrados antes de la migración 006) ni ante combinaciones que el sistema no
  produce (cierre manual tardío, cierre sin usuario antes del plazo).
- `METAS_CUMPLIDAS` admite cumplimientos hasta la fecha límite del informe, no solo hasta el
  fin del trimestre calendario: las metas se marcan cumplidas mientras el informe del periodo
  sigue abierto, también en los días de entrega posteriores al trimestre. Puede aparecer con
  el informe aún abierto.
- `ASUNTOS_RESUELTOS` siempre usa el trimestre inmediatamente anterior, cualquiera que sea
  `comparacion`. Indica que el asunto ya no figura, no que se haya verificado su solución. Los
  informes anteriores al inicio de cobertura no están en el dataset, así que no hay
  `ASUNTOS_RESUELTOS` para el primer trimestre cubierto.
- `fecha_cierre` y `fechaCumplimiento` se leen en UTC (zona de Sequelize) y se muestran en la
  fecha local de Bogotá.
- Datos añadidos al dataset: `fecha_cierre` y `usuario_cierre_id` en `obtenerInformes` y la
  consulta por lotes `obtenerMetasCumplidas` (sin N+1). No cambian las demás respuestas.

### Ejemplo: `GET /resumen?anio=2026&trimestre=3`

```json
{
  "ok": true,
  "resumen": {
    "contexto": {
      "filtros": { "anio": 2026, "trimestre": 3, "pais_id": null, "congregacion_id": null, "campo_id": null, "comparacion": "TRIMESTRE_ANTERIOR" },
      "periodo": { "anio": 2026, "trimestre": 3, "etiqueta": "Q3 2026", "nombre": "tercer trimestre de 2026", "fechaInicio": "2026-07-01" },
      "periodoComparacion": { "anio": 2026, "trimestre": 2, "etiqueta": "Q2 2026", "nombre": "segundo trimestre de 2026", "fechaInicio": "2026-04-01" },
      "descripcionComparacion": "trimestre anterior (Q2 2026)",
      "generadoEn": "2026-10-04T22:00:00.000Z",
      "integridad": { "informesSinAmbitoPeriodo": 0, "informesSinAmbitoComparacion": 0, "informesSinAmbitoHistorico": 0 },
      "coberturaTemporal": { "inicioCobertura": "2026-07-01", "sinCobertura": false, "enCurso": false, "comparable": false, "mensaje": "Historial insuficiente: el periodo de comparación no tiene cobertura completa." }
    },
    "cobertura": { "unidades": 349, "porTipo": { "PAIS": 12, "CONGREGACION": 120, "CAMPO": 217 }, "conObrero": 100, "entregados": 0, "enElaboracion": 1, "pendientes": 99, "sinObrero": 20, "porcentajeConInforme": 1, "porcentajeEntregado": 0, "informesPeriodo": 1, "unidadesComparadas": 0 },
    "indicadores": [
      {
        "clave": "asistenciaGeneral", "etiqueta": "Asistencia general", "grupo": "ASISTENCIA", "formato": "ENTERO",
        "valorPeriodo": 7475,
        "variacion": { "anterior": null, "actual": null, "diferencia": null, "porcentaje": null, "estado": "SIN_INFORMACION", "tendencia": null, "direccion": null, "mensaje": "Historial insuficiente: el periodo de comparación no tiene cobertura completa." }
      }
    ],
    "asistenciaPorServicio": [],
    "variacionPorServicio": [],
    "actividadesEspiritualesPorCategoria": [],
    "actividadEconomica": { "disponible": false, "montoRecaudado": null, "mensaje": "Seleccione un país para ver montos: cada país registra en su moneda local y no se suman entre sí." },
    "alertas": { "total": 99, "porTipo": { "INFORME_PENDIENTE": 99 } }
  }
}
```

(Valores ilustrativos.)

### Ejemplo de error

```json
{ "ok": false, "msg": "El campo seleccionado no pertenece a la congregación indicada." }
```

## Rendimiento

- Los cálculos de un mismo conjunto de filtros se guardan en memoria durante
  `cacheSegundos` (60 s) y se comparten entre endpoints.
- Migración `migrations/005-indices-dashboard-supervision.sql`: índice
  `idx_informe_periodo_usuario (periodo, usuario_id)`. Es idempotente; ejecutar **después** de
  la 004. Ver `migrations/README.md`.

## Exportación

Desde la página se exporta a **Excel** (hojas Resumen, Asistencia por servicio, Congregaciones,
Alertas y Servicios mensuales) y **PDF** (resumen, indicadores, servicios, serie mensual y
alertas) con los mismos filtros aplicados. Ambos formatos incluyen el inicio de cobertura,
las restricciones de comparación y los porcentajes separados de iniciados y entregados.

## Limitaciones conocidas

1. **Legados sin ámbito**: no se infiere la congregación desde el autor; requieren una
   conciliación explícita si deben incorporarse a las estadísticas.
2. **Catálogo actual**: las unidades y su jerarquía proceden del catálogo activo actual.
   El autor histórico no limita los informes consultados, pero una unidad inactiva o
   un cambio de jerarquía no se reconstruye como un catálogo histórico.
3. **Monedas**: no se suman montos entre países.
4. La caché es por proceso; en despliegues con varias instancias cada una mantiene la suya.

## Pruebas

```bash
npm test
```

Compila `tests/**/*.ts` con `tsconfig.test.json` y ejecuta `node --test`. Cubre cálculo de
variaciones y redondeo, clasificación, tendencias consecutivas, periodos y comparaciones,
clasificación de actividades, validación de jerarquía y el middleware de roles (401/403/500).
`tests/dashboardSupervision/estado-congregaciones.test.ts` cubre cada observación del estado de
las congregaciones (caso positivo y negativo), la exclusión de las congregaciones sin obrero, los
conteos antes de filtrar, los filtros `solo`, `tipo`, `busqueda`, la paginación y el ámbito de
los tres alcances.
`tests/dashboardSupervision/periodos.test.ts` cubre los periodos SEMESTRE/ANIO (fechas, etiquetas,
comparaciones válidas e inválidas, cobertura parcial) y que TRIMESTRE no cambia;
`tests/dashboardSupervision/agrupacion.test.ts`, la agregación de indicadores y variaciones, la
entrega por periodo, `entregadosManualmente` / `cerradosAutomaticamente` / `cerradosSinDato` y
`entregaPorPeriodo`; `tests/supervisionPais/varios-paises.test.ts`, el Obrero País con varios
países.
