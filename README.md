# CifraChat — Chat Anónimo y Mensajes Secretos Cifrados (E2EE)

Aplicación web propia de chat anónimo en tiempo real y mensajes secretos autodestructivos, construida con cifrado **Zero-Knowledge** en el navegador y diseñada para funcionar con **$0 de costo mensual** y sin dependencias externas que caduquen o se pausen.

## Características
- **Cero registro:** Sin cuentas, sin correos, sin números de teléfono.
- **Cifrado en el navegador (Web Crypto API):** `PBKDF2` (100,000 iteraciones, 512 bits) separa la clave `AES-GCM-256` (nunca sale del navegador) del verificador de contraseña.
- **Salas de chat en tiempo real (`WS /ws`):** Mensajes ilimitados, indicador de escritura, conteo de conectados en vivo, apodos aleatorios y archivos/imágenes cifrados (hasta 1.5 MB).
- **Mensajes secretos únicos:** Modo *burn-after-reading* que destruye el mensaje del servidor apenas se lee.
- **Autodestrucción:** Expiración por tiempo (`15m`, `1h`, `6h`, `24h`, `7d`), límite de lecturas y botón de borrado inmediato para el creador.

## Ejecutar en local
```bash
npm install
npm run dev
```
Abre `http://localhost:3000`.

## Ejecutar pruebas y build
```bash
npm test
npm run build
```

## Despliegue sin costo ni bajas ($0/mes)
Al ser un único proceso Node 24 + SQLite (`node:sqlite`) + WebSockets, no depende de bases de datos SaaS externas que se pausen por inactividad:
1. **Con Docker / VPS gratuito** (ej. Oracle Cloud Always Free o servidor propio): `docker build -t cifrachat . && docker run -d -p 3000:3000 -v cifrachat_data:/app/data cifrachat`.
2. **En PaaS gratuito** (Render / Fly.io): despliega el `Dockerfile` y configura un ping gratuito cada 10 minutos (ej. UptimeRobot) a `GET /api/health` para evitar que entre en reposo.
