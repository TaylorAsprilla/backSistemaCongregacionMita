-- 023: Visitas realizadas por las diaconizas (separadas de las del Obrero encargado).
-- Agrega a `visita` cuatro contadores, uno por cada contador existente:
--   visitasHogaresDiaconizas, referidasOotsDiaconizas, visitaHospitalDiaconizas, visitaRemotaDiaconizas
--   INT NOT NULL DEFAULT 0
-- Las columnas que ya existían (visitasHogares, referidasOots, visitaHospital, visitaRemota) pasan a
-- significar «realizadas por el Obrero encargado»; los registros históricos las conservan sin cambios y
-- quedan con 0 en los contadores de diaconizas.
--
-- Orden de despliegue: aplicar ANTES del backend (el modelo lee y escribe las columnas).
-- Es idempotente: cada columna solo se agrega si todavía no existe.
-- Haga antes una copia de seguridad o un snapshot de RDS.
--
-- Verificación previa:
--   SHOW COLUMNS FROM visita LIKE '%Diaconizas';   (sin filas)
-- Rollback:
--   ALTER TABLE visita DROP COLUMN visitasHogaresDiaconizas, DROP COLUMN referidasOotsDiaconizas,
--     DROP COLUMN visitaHospitalDiaconizas, DROP COLUMN visitaRemotaDiaconizas;

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'visita' AND COLUMN_NAME = 'visitasHogaresDiaconizas') > 0,
  'SELECT ''023: visitasHogaresDiaconizas ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE visita ADD COLUMN visitasHogaresDiaconizas INT NOT NULL DEFAULT 0'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'visita' AND COLUMN_NAME = 'referidasOotsDiaconizas') > 0,
  'SELECT ''023: referidasOotsDiaconizas ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE visita ADD COLUMN referidasOotsDiaconizas INT NOT NULL DEFAULT 0'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'visita' AND COLUMN_NAME = 'visitaHospitalDiaconizas') > 0,
  'SELECT ''023: visitaHospitalDiaconizas ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE visita ADD COLUMN visitaHospitalDiaconizas INT NOT NULL DEFAULT 0'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'visita' AND COLUMN_NAME = 'visitaRemotaDiaconizas') > 0,
  'SELECT ''023: visitaRemotaDiaconizas ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE visita ADD COLUMN visitaRemotaDiaconizas INT NOT NULL DEFAULT 0'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
