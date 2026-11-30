-- 019: Marcas de envío de las tareas programadas (crons).
-- Crea la tabla `cron_envio` (no modifica ninguna tabla existente ni sus registros).
--
-- Cada aviso que envía un cron se reserva aquí antes de enviarse (INSERT IGNORE). La clave única
-- tarea + referencia + marca impide repetir el mismo aviso si la tarea vuelve a ejecutarse
-- (reinicio, varias instancias, reloj desfasado). Ejemplos:
--   tarea = 'caducidad-aviso',                referencia = 'solicitud:15', marca = 'dias:8:2026-12-08'
--   tarea = 'solicitudes-pendientes-semanal', referencia = 'aprobador:7',  marca = '2026-W49'
--
-- No guarda correos, nombres ni contenido de los mensajes.
--
-- Orden de despliegue: se recomienda aplicarla ANTES del backend, pero el código tolera su
-- ausencia: si la tabla no existe, los crons registran un aviso y envían como antes (sin control
-- de duplicados). Es idempotente (CREATE TABLE IF NOT EXISTS).
--
-- El cron diario de limpieza (src/crons/cleanExpiredSessions.ts) borra las marcas con más de 400 días.
CREATE TABLE IF NOT EXISTS cron_envio (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tarea VARCHAR(60) NOT NULL,
  referencia VARCHAR(60) NOT NULL,
  marca VARCHAR(60) NOT NULL,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cron_envio_tarea_referencia_marca (tarea, referencia, marca),
  KEY idx_cron_envio_fecha (fecha_creacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Verificación:  SHOW CREATE TABLE cron_envio;
--                SHOW INDEX FROM cron_envio WHERE Key_name = 'uq_cron_envio_tarea_referencia_marca';
-- Rollback:      DROP TABLE cron_envio;
--                (el backend sigue funcionando sin la tabla; solo se pierde el control de duplicados)
