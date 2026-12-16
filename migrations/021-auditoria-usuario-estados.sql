-- 021: Auditoría de cambios de estado de usuario.
-- Agrega a `auditoriaUsuario` las columnas `estado_anterior` y `estado_nuevo` (VARCHAR(20) NULL).
-- Las filas existentes quedan en NULL (no se puede reconstruir el estado previo de datos históricos).
-- Solo se llenan cuando la acción cambia `usuario.estado`; en las demás acciones quedan en NULL.
--
-- Orden de despliegue: aplicar ANTES del backend (el modelo escribe las columnas).
-- Es idempotente: solo agrega cada columna si todavía no existe.
--
-- Verificación previa:   SHOW COLUMNS FROM auditoriaUsuario LIKE 'estado_%';  (sin filas)

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auditoriaUsuario' AND COLUMN_NAME = 'estado_anterior') > 0,
  'SELECT ''021: estado_anterior ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE auditoriaUsuario ADD COLUMN estado_anterior VARCHAR(20) NULL DEFAULT NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auditoriaUsuario' AND COLUMN_NAME = 'estado_nuevo') > 0,
  'SELECT ''021: estado_nuevo ya existe; sin cambios'' AS mensaje',
  'ALTER TABLE auditoriaUsuario ADD COLUMN estado_nuevo VARCHAR(20) NULL DEFAULT NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Verificación posterior:  SHOW COLUMNS FROM auditoriaUsuario LIKE 'estado_%';  (dos filas, Null = YES)
-- Rollback: ALTER TABLE auditoriaUsuario DROP COLUMN estado_anterior, DROP COLUMN estado_nuevo;
