# 🔔 Cron Job: Notificación de Solicitudes Multimedia Pendientes

## 📋 Descripción

Este cron job notifica automáticamente a los usuarios con permiso de **APROBADOR MULTIMEDIA** sobre las solicitudes multimedia pendientes correspondientes a su área de responsabilidad (país, congregación o campo).

## ⚙️ Funcionamiento

### **Programación**

- **Frecuencia**: Semanal
- **Día**: Todos los lunes
- **Hora**: 9:00 AM UTC (`timezone: "UTC"` explícito; antes se usaba la zona del servidor, ver "Zona horaria" más abajo)
- **Expresión Cron**: `0 9 * * 1`
- **Entorno**: solo se programa con `NODE_ENV=production`; el servidor debe estar ejecutándose a esa hora. No recupera ejecuciones perdidas.

### **Lógica de Notificación**

#### **1. Identificación de Aprobadores**

El sistema busca usuarios con:

- Permiso `APROBADOR_MULTIMEDIA` (ID: 11)
- Email válido configurado
- Asignados como obreros encargados de:
  - **Países** (`Pais.idObreroEncargado` o `idAdministrador`)
  - **Congregaciones** (`Congregacion.idObreroEncargado` o `idObreroEncargadoDos`)
  - **Campos** (`Campo.idObreroEncargado` o `idObreroEncargadoDos`)

Se consideran todas las áreas activas a cargo del aprobador, no su ubicación personal en `usuarioCongregacion`. Las áreas se consultan juntas para enviar un único resumen por aprobador.

#### **2. Filtrado de Solicitudes**

Para cada aprobador, se obtienen solicitudes que cumplan:

- Estado: `PENDIENTE`
- Email verificado: `true`
- Ubicación del solicitante coincide con las congregaciones asignadas al aprobador

#### **3. Envío de Notificaciones**

Solo se envían emails cuando:

- Hay solicitudes pendientes en las congregaciones asignadas
- El aprobador tiene email configurado
- No hay errores en el proceso de envío
- El aprobador todavía no recibió el resumen de esa semana ISO (marca en `cron_envio`, ver "Varias instancias")

Se exige que el servidor SMTP acepte el mensaje antes de registrar el envío como exitoso. Esto no garantiza entrega en la bandeja de entrada: deben revisarse también los registros del proveedor, rebotes y spam. Los errores se registran por aprobador y no impiden continuar con los demás; la ejecución termina con error si hubo fallos.

## 📊 Ejemplos de Casos de Uso

### **Caso 1: Obrero País**

```
Usuario: 2182
Rol: Obrero País - Colombia
Permiso: APROBADOR_MULTIMEDIA
Resultado: Recibe email con todas las solicitudes pendientes de usuarios ubicados en Colombia
```

### **Caso 2: Obrera Congregación**

```
Usuario: 3
Rol: Obrera Congregación - Boston
Permiso: APROBADOR_MULTIMEDIA
Resultado: Recibe email con todas las solicitudes pendientes de usuarios de la congregación Boston
```

### **Caso 3: Obrero Campo**

```
Usuario: 1425
Rol: Obrero Campo - Centro
Permiso: APROBADOR_MULTIMEDIA
Resultado: Recibe email con todas las solicitudes pendientes de usuarios del campo Centro
```

## 📧 Contenido del Email

### **Información Incluida**

- Nombre del aprobador
- Tipo y nombre de las congregaciones asignadas
- Total de solicitudes pendientes
- Fecha del reporte
- Lista detallada con:
  - Número Mita del solicitante
  - Nombre completo
  - Email
  - Fecha de la solicitud

### **Template Utilizado**

`src/templates/solicitudesPendientesAprobador.html`

## 🧪 Pruebas

### **Pruebas automatizadas sin envío real**

```bash
node --test tests/notify-pending-requests.test.cjs
```

### **Endpoint Manual de Prueba (no implementado)**

La ruta del ejemplo siguiente no existe en el backend. Para ejecución manual desde código se exporta `notificarAprobadoresMultimedia`; sin simulaciones, esta función envía correos reales.

```http
POST /api/cron/test-notifications
Authorization: Bearer <JWT_TOKEN>
```

**Respuesta exitosa:**

```json
{
  "ok": true,
  "msg": "Notificación de solicitudes pendientes ejecutada exitosamente",
  "ejecutadoPor": 123,
  "fechaEjecucion": "2024-10-09T14:30:00.000Z"
}
```

### **Pruebas en Desarrollo**

Para pruebas frecuentes, descomenta en `notifyPendingRequests.ts`:

```typescript
// Para pruebas, descomenta la siguiente línea (ejecuta cada minuto):
cron.schedule("* * * * *", async () => {
  console.log("🧪 [PRUEBA] Ejecutando notificación...");
  await notificarAprobadoresMultimedia();
});
```

## 📝 Logs del Sistema

### **Logs Principales**

```bash
🔍 Iniciando notificación semanal a aprobadores multimedia...
📊 Encontrados 5 aprobadores multimedia
✅ Email enviado al Obrero País: Juan Pérez (3 solicitudes)
✅ Email enviado al Obrero Congregación: María López (1 solicitudes)
✅ Proceso de notificación semanal completado exitosamente
```

### **Logs de Error**

```bash
❌ Error en notificación semanal a aprobadores: [detalle del error]
```

## 🔧 Configuración

### **Variables de Entorno Requeridas**

- `NODE_ENV`: Entorno de ejecución
- Configuraciones de email en `config.ts`

### **Base de Datos**

El cron requiere las siguientes tablas:

- `usuario`
- `usuarioPermiso`
- `usuarioCongregacion`
- `solicitudMultimedia`
- `pais`
- `congregacion`
- `campo`
- `cron_envio` (migración 019; opcional: sin ella se envía sin control de duplicados)

## ⚠️ Consideraciones

### **Rendimiento**

- Consultas optimizadas con `include` para evitar N+1
- Solo procesa usuarios con permisos específicos
- Agrupa operaciones para minimizar consultas DB

### **Manejo de Errores**

- Errores individuales no detienen el proceso completo
- Logs detallados para debugging
- Transacciones donde sea necesario

### **Seguridad**

- Solo usuarios autenticados pueden usar endpoint de prueba
- Validación de permisos antes de envío
- No exposición de datos sensibles en logs

## 🚀 Despliegue

### **Desarrollo Local**

1. El cron se activa automáticamente al iniciar el servidor
2. Usar endpoint de prueba para validar funcionamiento
3. Revisar logs en consola

### **Producción**

1. Verificar configuración de email
2. Confirmar que la expresión cron sea apropiada
3. Monitorear logs para errores
4. Validar que los emails se envíen correctamente

## 📋 Monitoreo

### **Métricas a Observar**

- Número de aprobadores procesados
- Cantidad de emails enviados
- Tiempo de ejecución del proceso
- Errores en envío de emails

### **Alertas Recomendadas**

- Fallos en ejecución del cron
- Errores de conexión a base de datos
- Problemas en envío de emails
- Tiempo de ejecución excesivo

---

# Varias instancias: bloqueo y marca de envío

Los crons se programan en cada proceso del backend. Con más de una instancia, dos mecanismos evitan trabajo y correos repetidos:

## Bloqueo (`bloqueo.ts`)

`conBloqueo(nombre, fn)` ejecuta `fn` solo si obtiene el bloqueo de MySQL `GET_LOCK(nombre, 0)`; si otra instancia lo tiene, la tarea se omite. El bloqueo se adquiere y se libera en una misma conexión dedicada del pool (GET_LOCK pertenece a la conexión), sin transacción abierta, y se libera siempre en `finally`. Si no se puede confirmar la liberación, la conexión se destruye en lugar de volver al pool.

| Cron | Bloqueo |
| --- | --- |
| `notifyExpiration.ts` | `cron-notify-expiration-cmar-live` |
| `notifyPendingRequests.ts` | `cron-notify-pending-requests-cmar-live` |
| `cleanExpiredSessions.ts` | `cron-clean-expired-sessions-cmar-live` |

## Marca de envío (`marcaEnvio.ts`, tabla `cron_envio`)

El bloqueo no basta si una instancia termina antes de que otra empiece (reloj desfasado) o si el proceso se reinicia. Por eso cada aviso se reserva antes de enviarse con `INSERT IGNORE` en `cron_envio` (clave única `tarea + referencia + marca`) y solo se envía si la marca se insertó:

| Tarea | Referencia | Marca |
| --- | --- | --- |
| `caducidad-aviso` | `solicitud:<id>` | `dias:<umbral>:<fecha de caducidad>` |
| `solicitudes-pendientes-semanal` | `aprobador:<id>` | semana ISO, p. ej. `2026-W49` |

- Si el envío falla, la marca se retira para que otra ejecución pueda reintentarlo.
- Si la tabla no existe (migración `019-cron-envio.sql` pendiente), se registra un aviso en el log y se envía como antes, sin control de duplicados.
- La tabla no guarda correos ni contenido de mensajes. El cron de limpieza borra las marcas con más de 400 días.

## Caducidad de accesos (`notifyExpiration.ts`)

- Diario a las 15:00 UTC, solo con `NODE_ENV=production`.
- Avisos previos a 15, 8, 5, 2 y 1 días, uno por solicitud y umbral.
- Al caducar: primero se confirman en una transacción corta el vaciado de `login`, el borrado de permisos y el estado `CADUCADA`; después se envían los correos. Un fallo de correo no revierte ni repite el cambio de estado.
- Solo se cargan del usuario el id, los nombres y el correo (nunca `password` ni `resetToken`).
- Pruebas sin envío real: `node --test tests/notify-expiration.test.cjs`

## Zona horaria

Todos los `cron.schedule` declaran `timezone: "UTC"`. `notifyExpiration` (15:00) y `notifyPendingRequests` (lunes 9:00) no la declaraban y usaban la zona del servidor; se fijó UTC, que no cambia la hora efectiva si el servidor ya corre en UTC (lo habitual en Elastic Beanstalk). **Pendiente de confirmar con el responsable del despliegue**: si el servidor tuviera otra zona configurada (variable `TZ`), hay que ajustar la hora del patrón para conservar la hora real de envío.

---

# Limpieza diaria de sesiones (`cleanExpiredSessions.ts`)

- **Frecuencia**: diaria a las 06:15 UTC, solo con `NODE_ENV=production`, con bloqueo entre instancias.
- **Registro**: el cron se activa al importarlo en `src/server.model.ts` (`import "./crons/cleanExpiredSessions";`), igual que los demás.

Borra por lotes (lectura de claves primarias con `LIMIT` y borrado por clave, para no bloquear filas que no se eliminan):

| Tabla | Qué se borra | Retención por defecto |
| --- | --- | --- |
| `userSession` | Sesiones invalidadas, o vencidas (`expiresAt`) aunque nunca se invalidaran (p. ej. QR) | 30 días (`SESION_RETENCION_DIAS`, mínimo 2: el listado de sesiones usa las últimas 48 horas) |
| `desafioAccesoQr` | Desafíos con `fechaExpiracion` vencida (índice `idx_desafio_qr_expiracion`) | 7 días (`DESAFIO_QR_RETENCION_DIAS`) |
| `cron_envio` | Marcas de envío antiguas | 400 días |

No borra `ubicacionConexion`, `qrAccesos` ni tablas de auditoría: su retención es una decisión del dueño del sistema.

Variables de entorno opcionales (`src/config/sesiones.config.ts`):

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `SESION_ACTIVIDAD_INTERVALO_MIN` | 5 | Minutos mínimos entre escrituras de `lastActivityAt` por sesión |
| `SESION_RETENCION_DIAS` | 30 | Días que se conservan las sesiones vencidas o invalidadas |
| `DESAFIO_QR_RETENCION_DIAS` | 7 | Días que se conservan los desafíos QR vencidos |
| `SESION_LIMPIEZA_LOTE` | 1000 | Filas por lote |
| `SESION_LIMPIEZA_MAX_LOTES` | 200 | Tope de lotes por ejecución (lo pendiente se borra al día siguiente) |

Pruebas: `npm test` (incluye `tests/sesion-mantenimiento.test.ts` y `tests/cron-bloqueo-marca.test.ts`).
