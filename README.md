# CifraChat (Anokok) — Chat Anónimo y Mensajes Secretos Cifrados (E2EE)

Aplicación web propia de **salas de chat anónimas en tiempo real** y **mensajes secretos autodestructivos**, construida con cifrado **Zero-Knowledge** en el navegador y diseñada para operar con **$0 de costo mensual** y alta disponibilidad (`https://anokok.onrender.com`).

---

## Qué incluye

### 1. Privacidad y Cifrado Zero-Knowledge (`src/lib/crypto.ts`)
- **Cero cuentas:** Sin registro, sin correo, sin número de teléfono y sin cookies de rastreo.
- **Derivación de claves en el navegador (Web Crypto API):** Usa `PBKDF2` (100,000 iteraciones, SHA-256, 512 bits) sobre `(contraseña + salt)`:
  - Los primeros 256 bits forman la clave **`AES-GCM-256`**, que **nunca sale del navegador**.
  - Los siguientes 256 bits forman el **`authVerifier`**, que se envía al servidor y se almacena hasheado con `SHA-256`.
- **Archivos e imágenes cifrados:** Las fotos se comprimen localmente en el navegador (`<canvas>`, máx. 1400 px, JPEG 80%) y se cifran completas (nombre, tipo MIME y bytes) antes de enviarse (límite hasta 10 MB). No se usa ningún almacenamiento externo (ni S3, ni Cloudinary, ni nubes de terceros).

### 2. Modos de uso (`src/pages/`)
- **Sala de Chat Anónima (`CreateRoomPage.tsx` → `RoomCreatedPage.tsx` → `RoomPage.tsx`):**
  - Mensajes ilimitados en tiempo real.
  - Título de sala cifrado opcional y enlace personalizado (`/r/mi-alias`).
  - Apodos anónimos personalizables o generados al azar.
  - Código QR y copia en 1 clic para compartir el enlace.
  - Expiración automática (`15m`, `1h`, `6h`, `24h`, `7d`), límite opcional de accesos y botón **Destruir** inmediato para el creador.
  - Historial local de salas recientes en `localStorage` del navegador (sin guardar contraseñas).
- **Mensaje Secreto Único:**
  - Modo *burn-after-reading* (por defecto 1 lectura): se descifra en el navegador del destinatario y se elimina del servidor inmediatamente después de leerse.

### 3. Conexión híbrida estable en PC y móvil (`server/index.ts`, `src/pages/RoomPage.tsx`)
- **WebSockets (`/ws`):** Mensajería instantánea, indicador de escritura y conteo de participantes conectados en vivo, con *heartbeat* cada 25s y reconexión automática al despertar el celular (`visibilitychange` / `online`).
- **Respaldo automático por HTTP:**
  - `POST /api/rooms/:id/messages` para enviar textos y archivos sin depender de que el WebSocket siga abierto (evita cortes con fotos de cámara o redes móviles).
  - `POST /api/rooms/:id/sync` cada 2.5s cuando el WebSocket está desconectado para sincronizar mensajes sin duplicar vistas.

### 4. Estadísticas anónimas y Moderación (`/stats`, `src/pages/StatsPage.tsx`)
- **Contadores diarios anónimos en SQLite (`daily_stats`):** Registra solo totales agregados por día (`page_views`, `rooms_created`, `secrets_created`, `rooms_unlocked`, `messages_sent`), sin guardar IPs ni datos personales de visitantes.
- **Reportes de abuso (`POST /api/rooms/:id/report`):** Botón **Reportar** dentro de la sala para que cualquier participante envíe el motivo (y opcionalmente los últimos mensajes de texto descifrados como evidencia).
- **Moderación y Bloqueo de IP (`/api/admin/*`):** El administrador puede revisar reportes, destruir una sala al instante y bloquear IPs (24h o permanente) desde `/stats`.
- **Seguridad del panel:** Configura la variable de entorno `ADMIN_KEY` para proteger `/stats` y las rutas `/api/admin/*`.

---

## Estructura del proyecto

```text
anonymous-chat/
├── server/
│   ├── db.ts              # SQLite nativo de Node 24 (node:sqlite, modo WAL)
│   └── index.ts           # Express + WebSocket (ws) + rate limit + limpieza TTL cada 60s
├── src/
│   ├── components/ui.tsx  # Componentes base accesibles con tokens WCAG AA/AAA
│   ├── lib/
│   │   ├── api.ts         # Cliente HTTP tipado
│   │   ├── crypto.ts      # PBKDF2 + AES-GCM-256 + compresión de imágenes en navegador
│   │   └── history.ts     # Historial local de salas creadas en el navegador
│   ├── pages/
│   │   ├── CreateRoomPage.tsx
│   │   ├── RoomCreatedPage.tsx
│   │   ├── RoomPage.tsx
│   │   └── StatsPage.tsx
│   └── App.tsx
├── replica/               # Documentación del proceso Replica (recon, arquitectura, tokens, features)
├── tests/e2e.test.mjs     # Pruebas automatizadas de E2EE, WebSocket, burn y secretos
├── Dockerfile             # Contenedor listo para producción
└── vite.config.ts
```

---

## Comandos locales

```bash
# Instalar dependencias
npm install

# Ejecutar servidor + frontend en desarrollo (http://localhost:3000)
npm run dev

# Verificar tipos, compilar producción y correr pruebas E2EE
npx tsc --noEmit
npm run build
npm test
```

---

## Despliegue gratuito 24/7 ($0/mes)

1. **Render (Web Service con Docker):**
   - Conectar el repositorio de GitHub (`anokok`) eligiendo **Docker** y plan **Free ($0)**.
   - *(Opcional)* En **Environment**, agregar `ADMIN_KEY` con tu clave secreta para proteger `/stats`.
2. **UptimeRobot (mantener siempre despierto):**
   - Crear un único monitor **HTTP(s)** cada **5 minutos** apuntando a:
     `https://tu-app.onrender.com/api/health`
   - Esto evita que Render entre en reposo tras 15 minutos sin tráfico.
3. **Nota sobre persistencia en Render Free:**
   - En el plan gratuito de Render el disco es efímero: si haces un nuevo deploy desde GitHub o el contenedor se reinicia, `data/cifrachat.sqlite` se reinicia vacío. Con UptimeRobot activo, mientras no redespliegues, las salas permanecen activas todo su tiempo configurado.
