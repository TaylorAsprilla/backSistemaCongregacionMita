-- 018: Importes con centavos en las actividades económicas de los informes.
--
-- El modelo declaraba `cantidadRecaudada` como DECIMAL sin precisión, que en MySQL equivale a
-- DECIMAL(10,0): los centavos se redondean al guardar. Esta migración amplía la columna a
-- DECIMAL(14,2) conservando si admite NULL.
--
-- Aplicar ANTES de desplegar el backend que declara DECIMAL(14,2) en el modelo.
--
-- IMPORTANTE: ampliar la escala NO recupera los decimales que ya se redondearon; los importes
-- guardados hasta ahora quedan como enteros (p. ej. 150 pasa a 150.00). Solo los registros
-- creados o editados después conservarán los centavos.
--
-- Cambiar la precisión reconstruye la tabla (bloquea escrituras mientras dura). Es una tabla
-- pequeña, pero conviene aplicarla en un momento de poco uso y con copia de seguridad previa.
--
-- 1) Verificación previa (anotar Type, Null y Default para el rollback):
--      SHOW COLUMNS FROM actividadEconomica LIKE 'cantidadRecaudada';
--    Estado esperado: Type = decimal(10,0), Null = YES, Default = NULL.
--
-- 2) Protección: el ALTER solo se ejecuta si la columna es DECIMAL, todavía no tiene al menos
--    DECIMAL(14,2), no admite hoy más de 12 dígitos enteros (para no reducir su capacidad) y no
--    tiene un DEFAULT definido. Se conserva NULL / NOT NULL tal como esté.
--    En cualquier otro caso no se modifica nada y se muestra un mensaje: revisar la salida del
--    paso 1 y escribir el ALTER a mano con el NULL / NOT NULL y el DEFAULT reales, por ejemplo:
--      ALTER TABLE actividadEconomica
--        MODIFY COLUMN cantidadRecaudada DECIMAL(14,2) NOT NULL DEFAULT 0.00;
--    Es idempotente: si ya está aplicada, no hace nada.

SET @tipo := NULL, @precision := NULL, @escala := NULL, @admite_null := NULL, @defecto := NULL;

SELECT DATA_TYPE, NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE, COLUMN_DEFAULT
  INTO @tipo, @precision, @escala, @admite_null, @defecto
  FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE()
   AND TABLE_NAME = 'actividadEconomica'
   AND COLUMN_NAME = 'cantidadRecaudada';

-- MariaDB informa el texto 'NULL' cuando no hay DEFAULT; MySQL informa NULL.
SET @sin_defecto := (@defecto IS NULL OR UPPER(@defecto) = 'NULL');

SET @sql := CASE
  WHEN @tipo IS NULL THEN
    'SELECT ''018 NO APLICADA: no existe actividadEconomica.cantidadRecaudada'' AS mensaje'
  WHEN LOWER(@tipo) <> 'decimal' THEN
    'SELECT ''018 NO APLICADA: la columna no es DECIMAL; revisar y aplicar a mano'' AS mensaje'
  WHEN @precision >= 14 AND @escala >= 2 THEN
    'SELECT ''018: la columna ya admite centavos; sin cambios'' AS mensaje'
  WHEN (@precision - @escala) > 12 THEN
    'SELECT ''018 NO APLICADA: la columna admite mas de 12 digitos enteros; aplicar a mano con mas precision'' AS mensaje'
  WHEN NOT @sin_defecto THEN
    'SELECT ''018 NO APLICADA: la columna tiene DEFAULT; aplicar a mano conservandolo'' AS mensaje'
  ELSE CONCAT(
    'ALTER TABLE actividadEconomica MODIFY COLUMN cantidadRecaudada DECIMAL(14,2) ',
    IF(@admite_null = 'YES', 'NULL', 'NOT NULL')
  )
END;

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) Verificación posterior:
--      SHOW COLUMNS FROM actividadEconomica LIKE 'cantidadRecaudada';
--    Debe mostrar Type = decimal(14,2), con los mismos Null y Default que en el paso 1.
--    Comprobar también que los importes no cambiaron (mismo total antes y después):
--      SELECT COUNT(*), SUM(cantidadRecaudada) FROM actividadEconomica;
--
-- Rollback (usar el Null y Default anotados en el paso 1; el ejemplo corresponde al estado esperado).
-- ATENCIÓN: volver a escala 0 redondea de forma definitiva los centavos guardados desde la
-- migración, y falla o trunca si algún importe supera los 10 dígitos enteros:
--      ALTER TABLE actividadEconomica MODIFY COLUMN cantidadRecaudada DECIMAL(10,0) NULL;
