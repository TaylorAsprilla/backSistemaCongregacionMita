# Migraciones de Base de Datos

Este directorio contiene los scripts SQL para migraciones de la base de datos.

## Cómo ejecutar las migraciones

### Opción 1: MySQL CLI (Recomendado)

# Use el usuario, el host y la base de cada entorno (variables DB_*_DEV, DB_*_QA y DB_*_PROD del
# .env). Con -p sin valor, mysql pide la contraseña: así no queda en el historial ni en el repositorio.
mysql -u <usuario_dev> -p <base_dev> < migrations/NNN-nombre.sql

# Para QA
mysql -u <usuario_qa> -p -h <host_qa> <base_qa> < migrations/NNN-nombre.sql

# Para producción (haga antes una copia de seguridad o un snapshot de RDS)
mysql -u <usuario_prod> -p -h <host_prod> <base_prod> < migrations/NNN-nombre.sql
```

### Opción 2: phpMyAdmin (XAMPP)

1. Abre phpMyAdmin en `http://localhost/phpmyadmin`
2. Selecciona la base de datos `sistemaCMI_dev`
3. Ve a la pestaña "SQL"
4. Copia y pega el contenido del archivo `001-add-categoria-profesion.sql`
5. Haz clic en "Ejecutar"

### Opción 3: MySQL Workbench

1. Abre MySQL Workbench
2. Conecta a tu base de datos
3. Abre el archivo `001-add-categoria-profesion.sql`
4. Ejecuta el script

### Opción 4: Desde Node.js / Terminal

```bash
# Asegúrate de estar en la raíz del proyecto
cd c:/xampp/htdocs/congregacion/puertoRico/backSistemaCongregacionMita

# Ejecuta el script SQL
mysql -u <usuario_dev> -p <base_dev> < migrations/NNN-nombre.sql
```

## Migraciones Disponibles

### 021-auditoria-usuario-estados.sql

Agrega `auditoriaUsuario.estado_anterior` y `estado_nuevo` (`VARCHAR(20) NULL`). Se llenan
cuando una acción cambia `usuario.estado` (activar, eliminar, transcender, duplicado), para
saber qué usuario hizo el cambio y de qué estado a cuál. Las filas anteriores quedan en
`NULL`. Es idempotente. Lo consulta `GET /api/usuarios/:id/auditoria` (solo ADMINISTRADOR).

**Orden de despliegue:** aplicar ANTES del backend: el modelo escribe las columnas y, sin
ellas, fallan las altas y los cambios de estado de usuarios.

**Verificación:** `SHOW COLUMNS FROM auditoriaUsuario LIKE 'estado_%';` (dos filas, `Null = YES`).

**Rollback:** `ALTER TABLE auditoriaUsuario DROP COLUMN estado_anterior, DROP COLUMN estado_nuevo;`

### 020-usuario-idioma-preferido.sql

Agrega `usuario.idioma_preferido` (`VARCHAR(5) NULL`), donde se guarda el idioma que el
usuario eligió para la aplicación (`es`, `en`, `fr`, `it`). `NULL` significa sin
preferencia: el frontend usa el idioma del navegador. No usa `ENUM` ni `CHECK` (la lista
de idiomas está en `src/config/idiomas.config.ts`), no modifica datos existentes y es
idempotente: si la columna ya existe, no hace nada. Ver `docs/IDIOMAS.md`.

**Orden de despliegue:** puede aplicarse antes o después del backend. El código tolera
su ausencia (la columna no está declarada en el modelo `Usuario`; se usa SQL directo):
sin ella el idioma guardado se informa como `null` y `PUT /api/preferencias/idioma`
responde `503 IDIOMA_NO_DISPONIBLE`, es decir, no se puede guardar la preferencia.

**Verificación:**

```sql
SHOW COLUMNS FROM usuario LIKE 'idioma_preferido';
```

**Rollback** (se pierden las preferencias guardadas):

```sql
ALTER TABLE usuario DROP COLUMN idioma_preferido;
```

### 019-cron-envio.sql

Crea la tabla `cron_envio`, donde los crons de correo (`notifyExpiration` y
`notifyPendingRequests`) reservan cada aviso antes de enviarlo. La clave única
`tarea + referencia + marca` evita repetir un aviso si la tarea vuelve a ejecutarse
(reinicio, varias instancias, reloj desfasado). No modifica tablas existentes y es
idempotente (`CREATE TABLE IF NOT EXISTS`).

**Orden de despliegue:** se recomienda aplicarla antes del backend, pero el código
tolera su ausencia: sin la tabla, los crons registran un aviso en el log y envían
como antes, sin control de duplicados.

**Verificación:**

```sql
SHOW CREATE TABLE cron_envio;
```

**Rollback:**

```sql
DROP TABLE cron_envio;
```

### 023-visita-diaconizas.sql

**Descripción:**

- Agrega a `visita` los contadores `visitasHogaresDiaconizas`, `referidasOotsDiaconizas`, `visitaHospitalDiaconizas` y `visitaRemotaDiaconizas` (`INT NOT NULL DEFAULT 0`).
- Las columnas existentes pasan a significar «realizadas por el Obrero encargado»; los registros históricos quedan con 0 en diaconizas.
- Es idempotente. Aplicar **antes** del backend; el Dashboard de Supervisión suma ambos contadores.

**Verificación:**

```sql
SHOW COLUMNS FROM visita LIKE '%Diaconizas';
```

### 022-informe-prueba.sql

Informes de práctica para capacitar a los obreros (ver `docs/INFORMES-PRUEBA.md`). Agrega a
`informe` las columnas `es_prueba` (`TINYINT(1) NOT NULL DEFAULT 0`) y `clave_prueba`
(`INT NOT NULL DEFAULT 0`), reemplaza el índice único `uq_informe_periodo_congregacion` por
`(periodo, tipo_congregacion, congregacion_id, clave_prueba)` y crea `idx_informe_es_prueba`.

**Orden de despliegue:** aplicar **antes** del backend (el modelo lee y escribe las columnas) y
antes del frontend.

- No modifica datos: todos los informes existentes quedan con `es_prueba = 0` y `clave_prueba = 0`,
  así que cada unidad conserva su único informe real por periodo.
- Es idempotente: cada paso solo actúa si aún no se aplicó. Haga antes una copia de seguridad
  o un snapshot de RDS (reemplazar el índice único reconstruye parte de la tabla).

**Verificación:**

```sql
SHOW COLUMNS FROM informe WHERE Field IN ('es_prueba', 'clave_prueba');  -- 2 filas, Null = NO, Default = 0
SHOW INDEX FROM informe WHERE Key_name = 'uq_informe_periodo_congregacion';  -- 4 columnas
SELECT COUNT(*) FROM informe WHERE es_prueba <> 0 OR clave_prueba <> 0;  -- 0 al aplicarla
```

**Rollback:** el script trae las instrucciones al final. Antes de volver al índice de 3 columnas hay
que borrar los informes de práctica (y sus secciones), porque pueden repetir periodo y unidad.

### 018-actividad-economica-importe-decimal.sql

Amplía `actividadEconomica.cantidadRecaudada` a `DECIMAL(14,2)`. El modelo la
declaraba como `DECIMAL` sin precisión, que en MySQL equivale a `DECIMAL(10,0)` y
redondea los centavos al guardar.

**Orden de despliegue:** aplicar **antes** de desplegar el backend que declara
`DECIMAL(14,2)` en el modelo.

- Ampliar la escala **no recupera** los decimales ya redondeados: los importes
  guardados hasta ahora quedan como enteros (`150` pasa a `150.00`).
- El script está protegido: solo modifica la columna si es `DECIMAL`, aún no admite
  centavos y no tiene `DEFAULT`; conserva `NULL` / `NOT NULL` tal como esté. En otro
  caso no cambia nada y muestra un mensaje `018 NO APLICADA`: hay que revisar la
  columna y aplicar el `ALTER` a mano (el archivo trae el ejemplo).
- Cambiar la precisión reconstruye la tabla; aplicarla con copia de seguridad previa.

**Verificación (antes y después; anotar el resultado previo para el rollback):**

```sql
SHOW COLUMNS FROM actividadEconomica LIKE 'cantidadRecaudada';
SELECT COUNT(*), SUM(cantidadRecaudada) FROM actividadEconomica;
```

Después debe mostrar `decimal(14,2)` con el mismo `Null` y `Default`, y el mismo total.

**Rollback** (redondea de forma definitiva los centavos guardados desde la migración;
usar el `Null` y `Default` anotados antes de aplicarla):

```sql
ALTER TABLE actividadEconomica MODIFY COLUMN cantidadRecaudada DECIMAL(10,0) NULL;
```

### 014-acceso-qr-cuidadora.sql

Agrega la respuesta opcional `esCuidadora` a la auditoría de accesos QR. Ejecutar
antes de desplegar el backend y frontend actualizados. Los registros históricos
permanecen en `NULL` porque no contienen esta respuesta.

### 013-solicitud-enfermedad.sql

Agregar `personaInmunosuprimida` e `impedimentoSalirCasa` como respuestas
booleanas opcionales en registros históricos (NULL significa no informado).
Ejecutar esta migración antes de desplegar el backend y después desplegar el
frontend que envía las cuatro respuestas. No se modifican respuestas históricas.
Las nuevas solicitudes por enfermedad requieren cuatro respuestas Sí/No y
al menos una respuesta Sí; de lo contrario, la API responde 400.

### 001-add-categoria-profesion.sql

**Fecha:** 2026-03-07  
**Descripción:**

- Crea la tabla `categoriaProfesion`
- Elimina la columna `ocupacion` de la tabla `usuario`
- Agrega la columna `categoriaProfesion_id` a la tabla `usuario`
- Inserta 25 categorías profesionales predefinidas
- Crea índices y foreign keys necesarios

**Categorías insertadas:**

1. Sin Categoría Profesión (por defecto)
2. Estudiantes y menores
3. Hogar y labores del hogar
4. Pensionados / retirados / incapacitados
5. Sin información / no aplica
6. Servicios varios / ocupación genérica
7. Salud y sector social
8. Construcción, mantenimiento y oficios técnicos
9. Administración, oficina y recursos humanos
10. Comercio, ventas y atención al cliente
11. Educación e investigación
12. Tecnología e ingeniería
13. Transporte y logística
14. Contabilidad, finanzas y banca
15. Independiente / emprendimiento general
16. Belleza, confección y cuidado personal
17. Seguridad, vigilancia y fuerza pública
18. Servicio doméstico y apoyo personal
19. Gastronomía y alimentos
20. Agropecuario y medio ambiente
21. Desempleados
22. Arte, cultura y comunicación
23. Legal y justicia
24. Religioso y ministerial
25. Otros específicos por revisar

## Verificación

Después de ejecutar la migración, puedes verificar que se aplicó correctamente:

```sql
-- Verificar que la tabla existe
SHOW TABLES LIKE 'categoriaProfesion';

-- Verificar las categorías insertadas
SELECT id, nombre FROM categoriaProfesion ORDER BY id;

-- Verificar la estructura de la tabla usuario
DESCRIBE usuario;

-- Verificar que la columna existe
SHOW COLUMNS FROM usuario LIKE 'categoriaProfesion_id';

-- Verificar que la foreign key existe
SELECT
  TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME,
  REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_NAME = 'usuario'
  AND COLUMN_NAME = 'categoriaProfesion_id';
```

## Rollback (Revertir cambios)

Si necesitas revertir esta migración:

```sql
-- Eliminar la foreign key
ALTER TABLE usuario DROP FOREIGN KEY fk_usuario_categoriaProfesion;

-- Eliminar la columna
ALTER TABLE usuario DROP COLUMN categoriaProfesion_id;

-- Agregar de nuevo la columna ocupacion
ALTER TABLE usuario ADD COLUMN ocupacion VARCHAR(255) NULL AFTER anoConocimiento;

-- Eliminar la tabla
DROP TABLE IF EXISTS categoriaProfesion;
```

## Notas Importantes

- **BACKUP:** Siempre haz un backup de la base de datos antes de ejecutar migraciones en producción
- La categoría con `id = 1` ("Sin Categoría Profesión") se estableció como valor por defecto
- Los usuarios existentes se asignarán automáticamente a la categoría por defecto (id = 1)
- La columna `ocupacion` será eliminada permanentemente
- La foreign key está configurada con `ON DELETE RESTRICT` para evitar eliminar categorías que estén en uso

### 003-add-duplicado-auditoria-usuario.sql

**Fecha:** 2026-06-16  
**Descripción:**

- Agrega el valor `DUPLICADO` al enum de la columna `accion` en la tabla `auditoriaUsuario`

**Verificación:**

```sql
SHOW COLUMNS FROM auditoriaUsuario LIKE 'accion';
```

### 005-indices-dashboard-supervision.sql

**Descripción:**

- Agrega el índice `idx_informe_periodo_usuario (periodo, usuario_id)` a la tabla `informe`, usado por el Dashboard Ejecutivo de Supervisión Congregacional (`/api/dashboard-supervision`).
- Es idempotente: si el índice ya existe no hace cambios.
- Requiere haber ejecutado antes la migración `004-add-periodo-a-informe.sql`.

**Verificación:**

```sql
SHOW INDEX FROM informe WHERE Key_name = 'idx_informe_periodo_usuario';
```

**Rollback:**

```sql
ALTER TABLE informe DROP INDEX idx_informe_periodo_usuario;
```
