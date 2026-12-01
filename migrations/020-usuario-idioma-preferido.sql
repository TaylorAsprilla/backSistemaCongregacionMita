-- 020: Idioma preferido del usuario (aplicación multiidioma: es, en, fr, it).
-- Agrega la columna `usuario.idioma_preferido` (VARCHAR(5) NULL). No modifica datos existentes.
--
-- NULL = el usuario no ha elegido idioma: el frontend usa el idioma del navegador y, si no lo
-- soporta, español. El backend solo guarda y devuelve el valor; no traduce nada.
--
-- No se usa ENUM ni CHECK a propósito: la lista de idiomas soportados vive en el código
-- (src/config/idiomas.config.ts) y se pueden agregar idiomas sin otro ALTER.
--
-- Orden de despliegue: puede aplicarse ANTES o DESPUÉS del backend. El código lee y escribe la
-- columna con SQL directo y tolera su ausencia: sin ella, el idioma guardado se informa como
-- null y PUT /api/preferencias/idioma responde 503 (IDIOMA_NO_DISPONIBLE). El resto del sistema
-- no se ve afectado.
--
-- Agregar una columna que admite NULL al final de la tabla es una operación rápida en
-- MySQL 8 / MariaDB 10.3+ (en versiones anteriores reconstruye la tabla: aplicar en un momento
-- de poco uso).
--
-- 1) Verificación previa:
--      SHOW COLUMNS FROM usuario LIKE 'idioma_preferido';
--    Estado esperado antes de aplicar: sin filas.
--
-- 2) Protección: el ALTER solo se ejecuta si la columna todavía no existe. Es idempotente:
--    si ya está aplicada, no hace nada y muestra un mensaje.

SET @existe := (
  SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'usuario'
     AND COLUMN_NAME = 'idioma_preferido'
);

SET @sql := IF(
  @existe > 0,
  'SELECT ''020: la columna usuario.idioma_preferido ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE usuario ADD COLUMN idioma_preferido VARCHAR(5) NULL DEFAULT NULL'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) Verificación posterior:
--      SHOW COLUMNS FROM usuario LIKE 'idioma_preferido';
--    Debe mostrar Type = varchar(5), Null = YES, Default = NULL.
--      SELECT idioma_preferido, COUNT(*) FROM usuario GROUP BY idioma_preferido;
--    Recién aplicada, todos los usuarios deben estar en NULL.
--
-- Rollback (se pierden las preferencias guardadas; el backend sigue funcionando sin la columna):
--      ALTER TABLE usuario DROP COLUMN idioma_preferido;
