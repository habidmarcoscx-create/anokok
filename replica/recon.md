# Recon map: LOCK.PUB Anonymous Chat (Web)

Scope: Salas de chat anónimas, temporales y cifradas en el navegador con enlace + contraseña (slice principal: creación de sala, acceso con contraseña/nickname, chat en tiempo real y expiración).
For: Aplicación propia mejorada (sin límites artificiales de mensajes, 100% nuestra).
Date: 2026-12-07

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | Tool page (ES) | https://lock.pub/es/tools/anonymous-chat | Página principal de la herramienta de chat anónimo |
| 2 | Pricing / Features (public search) | https://lock.pub | Límites Free vs Pro (50 msgs vs ilimitado, stickers, expiración, cifrado en navegador) |

> [!NOTE]
> El navegador automatizado no pudo conectarse a Chrome (`DevToolsActivePort` no encontrado), por lo que este mapa inicial se armó con fuentes públicas indexadas. Si habilitas depuración remota en Chrome, podemos capturar pantallas de referencia en `replica/screens/`.

## Core loop

Un usuario crea una sala de chat anónima protegida por contraseña (y expiración opcional) sin registrarse, comparte el enlace y la contraseña por separado, y los participantes ingresan con un nickname para conversar con cifrado en el navegador.

## Screens

| ID | screen | route / how to reach | purpose | key components | states seen |
| --- | --- | --- | --- | --- | --- |
| S01 | Crear sala (Landing / Create) | `/es/tools/anonymous-chat` | Configurar y crear una nueva sala anónima | Título/tema opcional, campo contraseña, expiración (tiempo/vistas), botón crear, info/FAQ | empty, filled, error, loading |
| S02 | Sala creada / Compartir | Tras crear en S01 | Mostrar enlace único de la sala, botón copiar, código QR / instrucciones | Link de invitación, botón copiar enlace, resumen de expiración, botón "Entrar al chat" | filled |
| S03 | Desbloquear sala (Password + Nickname) | `/room/:id` (enlace compartido) | Verificar contraseña y elegir apodo antes de entrar | Input contraseña, input nickname (o generador aleatorio), botón "Entrar" | empty, wrong password, expired/locked, loading |
| S04 | Sala de chat activa | Tras desbloquear en S03 | Enviar y recibir mensajes cifrados en tiempo real | Header (nombre sala, participantes/estado, botón salir/copiar link), lista de mensajes, input de mensaje + enviar, selector de stickers/adjuntos | empty (sin mensajes), active, disconnected, expired |
| S05 | Sala expirada / No encontrada | `/room/:id` cuando expiró o fue eliminada | Informar que la sala ya no existe o caducó | Mensaje de estado, botón "Crear nueva sala" | expired |

## Flows

```
F01 Crear y compartir sala
    S01 (configurar contraseña/expiración) -> S02 (copiar enlace) -> S03/S04 (entrar como creador)
    happy path clicks: 3
    edge: contraseña vacía o débil, límite de creación, error de red

F02 Unirse a una sala existente
    S03 (ingresar contraseña + nickname) -> S04 (ver historial cifrado y chatear)
    happy path clicks: 2
    edge: contraseña incorrecta, nickname vacío, sala expirada o alcanzada por límite de vistas/mensajes

F03 Enviar mensaje cifrado en tiempo real
    S04 (escribir texto -> cifrar en navegador con clave derivada de contraseña -> enviar) -> S04 (otros participantes descifran y renderizan)
    happy path clicks: 1 (o Enter)
    edge: mensaje vacío, desconexión temporal, límite de 50 mensajes en versión Free original (a eliminar en nuestro clon)
```

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| Button | primary, secondary, ghost, danger | default, hover, focus, disabled, loading | all |
| Input / PasswordInput | text, password (toggle show/hide) | default, focus, error, disabled | S01, S03, S04 |
| CopyField | link + copy button + QR toggle | default, copied | S02, S04 |
| MessageBubble | own, other, system | sending, sent, failed | S04 |
| ExpiryBadge / Countdown | timer, views-left | active, warning, expired | S02, S04 |
| NicknamePicker | manual input + random dice button | default, focus | S03 |
| Toast / Alert | success, error, info | visible, hidden | all |

## Inferred data model

```
Room      id (slug/uuid), password_verifier_or_salt, expires_at, max_views, view_count,
          max_messages (optional), created_at, creator_token (optional for delete/close)
          evidence: S01, S02, S03, public docs
          confidence: high

Message   id, room_id, sender_nickname (encrypted or plain), ciphertext, iv,
          message_type (text | sticker | file | system), created_at
          evidence: S04, public docs ("Messages are encrypted in the browser")
          confidence: high

Participant (ephemeral / presence)
          room_id, nickname, joined_at, last_seen
          evidence: S03, S04
          confidence: medium
```

Relationships: `Room 1-n Message`, `Room 1-n Participant (presence)`

## Feature matrix

See `features.csv`. Must: 8, should: 5, could: 4, skip: 1.

## Out of scope (cannot or should not be cloned)

- La marca, dominio, activos visuales o red de usuarios de LOCK.PUB, ni sus otras 10 herramientas (Link Hubs, encuestas, pizarras, etc., salvo que luego queramos sumarlas).

## Size

Screens 5, flows 3, entities 3. Hard parts: cifrado E2EE real en navegador (Web Crypto API: PBKDF2/Argon2 + AES-GCM sin enviar la contraseña en claro al servidor), sincronización en tiempo real (WebSockets / Supabase Realtime), expiración automática y limpieza de datos. Size: S (un fin de semana para un MVP sólido y superior al original).
