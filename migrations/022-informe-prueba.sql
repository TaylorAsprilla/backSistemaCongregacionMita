-- 022: Informes de práctica (capacitación de obreros).
-- Agrega a `informe`:
--   es_prueba     TINYINT(1) NOT NULL DEFAULT 0  -> 1 = informe de práctica (no es un dato real).
--   clave_prueba  INT        NOT NULL DEFAULT 0  -> 0 en informes reales; id del obrero en los de práctica.
-- y reemplaza el índice único `uq_informe_periodo_congregacion` por uno que incluye `clave_prueba`:
--   (periodo, tipo_congregacion, congregacion_id, clave_prueba)
-- Así cada unidad conserva un único informe real por periodo, y cada obrero puede tener uno de práctica
-- propio sin chocar con el real ni con los de sus compañeros de la misma unidad.
--
-- Orden de despliegue: aplicar ANTES del backend (el modelo lee y escribe las columnas).
-- Las filas existentes quedan con es_prueba = 0 y clave_prueba = 0 (informes reales); no se modifican datos.
-- Es idempotente: cada paso solo actúa si todavía no se aplicó.
-- Haga antes una copia de seguridad o un snapshot de RDS.
--
-- Verificación previa:
--   SHOW COLUMNS FROM informe LIKE 'es_prueba';        (sin filas)
--   SHOW INDEX FROM informe WHERE Key_name = 'uq_informe_periodo_congregacion';  (3 columnas)

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'informe' AND COLUMN_NAME = 'es_prueba') > 0,
  'SELECT ''022: es_prueba ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE informe ADD COLUMN es_prueba TINYINT(1) NOT NULL DEFAULT 0'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'informe' AND COLUMN_NAME = 'clave_prueba') > 0,
  'SELECT ''022: clave_prueba ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE informe ADD COLUMN clave_prueba INT NOT NULL DEFAULT 0'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Índice único: solo se reemplaza si el actual todavía no incluye clave_prueba.
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'informe'
      AND INDEX_NAME = 'uq_informe_periodo_congregacion' AND COLUMN_NAME = 'clave_prueba') > 0,
  'SELECT ''022: el índice único ya incluye clave_prueba; sin cambios'' AS mensaje',
  'ALTER TABLE informe
     DROP INDEX uq_informe_periodo_congregacion,
     ADD UNIQUE KEY uq_informe_periodo_congregacion
       (periodo, tipo_congregacion, congregacion_id, clave_prueba)'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Índice de apoyo para filtrar informes reales / de práctica.
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'informe'
      AND INDEX_NAME = 'idx_informe_es_prueba') > 0,
  'SELECT ''022: idx_informe_es_prueba ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE informe ADD INDEX idx_informe_es_prueba (es_prueba)'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Verificación posterior:
--   SHOW COLUMNS FROM informe WHERE Field IN ('es_prueba', 'clave_prueba');  (2 filas, Null = NO, Default = 0)
--   SHOW INDEX FROM informe WHERE Key_name = 'uq_informe_periodo_congregacion';  (4 columnas)
--   SELECT COUNT(*) FROM informe WHERE es_prueba <> 0 OR clave_prueba <> 0;  (0 al aplicarla)
--
-- Rollback (solo si NO hay informes de práctica; antes de volver al índice de 3 columnas hay que borrarlos,
-- porque pueden repetir periodo + unidad):
--   DELETE FROM informe WHERE es_prueba = 1;   -- (antes, borrar sus secciones y auditoría)
--   ALTER TABLE informe
--     DROP INDEX uq_informe_periodo_congregacion,
--     ADD UNIQUE KEY uq_informe_periodo_congregacion (periodo, tipo_congregacion, congregacion_id),
--     DROP INDEX idx_informe_es_prueba,
--     DROP COLUMN es_prueba, DROP COLUMN clave_prueba;
