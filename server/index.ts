import express from "express";
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { ChatDatabase, type MessageType, type RoomKind } from "./db.js";

const PORT = Number(process.env.PORT || 3000);
const MAX_TTL_MINUTES = 60 * 24 * 30; // 30 days max

export function createApp(dbPath?: string) {
  const db = new ChatDatabase(dbPath);
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });

  app.disable("x-powered-by");
  app.use(express.json({ limit: "3mb" }));

  // Privacy & security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Simple in-memory rate limiter (zero external Redis cost)
  const hits = new Map<string, number[]>();
  function isRateLimited(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((ts) => now - ts < windowMs);
    if (list.length >= maxRequests) {
      hits.set(key, list);
      return true;
    }
    list.push(now);
    hits.set(key, list);
    return false;
  }

  // Cleanup expired rooms & stale rate-limit buckets every 60s
  const cleanupTimer = setInterval(() => {
    db.purgeExpired();
    const now = Date.now();
    for (const [k, arr] of hits.entries()) {
      const fresh = arr.filter((ts) => now - ts < 3600_000);
      if (fresh.length === 0) hits.delete(k);
      else hits.set(k, fresh);
    }
  }, 60_000);
  cleanupTimer.unref();

  // Room -> Set of authenticated WebSockets
  const roomClients = new Map<string, Set<WebSocket>>();

  function broadcastToRoom(roomId: string, payload: unknown, exclude?: WebSocket) {
    const clients = roomClients.get(roomId);
    if (!clients) return;
    const raw = JSON.stringify(payload);
    for (const client of clients) {
      if (client !== exclude && client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }

  function broadcastPresence(roomId: string) {
    const count = roomClients.get(roomId)?.size ?? 0;
    broadcastToRoom(roomId, { type: "presence", onlineCount: count });
  }

  // --- API Routes ---

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      uptimeSeconds: Math.floor(process.uptime()),
      activeRooms: db.getActiveRoomCount(),
    });
  });

  app.post("/api/metrics/visit", (req, res) => {
    const ip = req.ip || "unknown";
    if (!isRateLimited(`visit:${ip}`, 30, 60_000)) {
      db.recordStat("page_views");
    }
    res.status(204).end();
  });

  app.get("/api/stats", (req, res) => {
    const adminKey = process.env.ADMIN_KEY || "";
    if (adminKey) {
      const provided = req.header("x-admin-key") || "";
      const a = Buffer.from(adminKey, "utf8");
      const b = Buffer.from(provided, "utf8");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: "Clave de administrador incorrecta o faltante.", keyRequired: true });
        return;
      }
    }

    let onlineUsers = 0;
    for (const set of roomClients.values()) {
      onlineUsers += set.size;
    }

    const summary = db.getStatsSummary(30);
    res.json({
      keyProtected: Boolean(adminKey),
      uptimeSeconds: Math.floor(process.uptime()),
      activeRooms: db.getActiveRoomCount(),
      onlineUsers,
      ...summary,
    });
  });

  app.post("/api/rooms", (req, res) => {
    const ip = req.ip || "unknown";
    if (isRateLimited(`create:${ip}`, 40, 3600_000)) {
      res.status(429).json({ error: "Demasiadas salas creadas. Intenta más tarde." });
      return;
    }

    const body = req.body ?? {};
    const kind: RoomKind = body.kind === "secret" ? "secret" : "chat";
    const salt = typeof body.salt === "string" ? body.salt : "";
    const authVerifier = typeof body.authVerifier === "string" ? body.authVerifier : "";
    const expiresInMinutes = Math.min(
      Math.max(Number(body.expiresInMinutes) || 60, 1),
      MAX_TTL_MINUTES
    );
    const maxViews =
      body.maxViews !== null && body.maxViews !== undefined && Number(body.maxViews) > 0
        ? Math.min(Math.floor(Number(body.maxViews)), 10000)
        : null;

    if (!salt || salt.length < 8 || !authVerifier || authVerifier.length < 16) {
      res.status(400).json({ error: "Parámetros criptográficos inválidos." });
      return;
    }

    let id = crypto.randomBytes(8).toString("base64url");
    if (typeof body.customSlug === "string" && body.customSlug.trim().length > 0) {
      const slug = body.customSlug.trim();
      if (!/^[a-zA-Z0-9_-]{4,32}$/.test(slug)) {
        res.status(400).json({
          error: "El alias personalizado debe tener 4-32 caracteres (letras, números, - o _).",
        });
        return;
      }
      if (db.getRoomMeta(slug)) {
        res.status(409).json({ error: "Ese alias ya está en uso." });
        return;
      }
      id = slug;
    }

    const creatorToken = crypto.randomBytes(24).toString("base64url");
    const expiresAt = Date.now() + expiresInMinutes * 60_000;

    let initialMessage = null;
    if (kind === "secret") {
      const m = body.initialMessage;
      if (!m || typeof m.ciphertext !== "string" || typeof m.iv !== "string") {
        res.status(400).json({ error: "Falta el mensaje secreto cifrado." });
        return;
      }
      initialMessage = {
        id: crypto.randomUUID(),
        ciphertext: m.ciphertext,
        iv: m.iv,
        senderCipher: typeof m.senderCipher === "string" ? m.senderCipher : "",
        senderIv: typeof m.senderIv === "string" ? m.senderIv : "",
      };
    }

    try {
      const created = db.createRoom({
        id,
        kind,
        salt,
        authVerifier,
        creatorToken,
        encryptedTitle: typeof body.encryptedTitle === "string" ? body.encryptedTitle : null,
        titleIv: typeof body.titleIv === "string" ? body.titleIv : null,
        maxViews,
        expiresAt,
        initialMessage,
      });

      db.recordStat(kind === "secret" ? "secrets_created" : "rooms_created");

      res.status(201).json({
        id: created.id,
        creatorToken,
        expiresAt: created.expiresAt,
      });
    } catch (err) {
      console.error("createRoom error:", err);
      res.status(500).json({ error: "No se pudo crear la sala." });
    }
  });

  app.get("/api/rooms/:id/meta", (req, res) => {
    const meta = db.getRoomMeta(req.params.id);
    if (!meta) {
      res.status(404).json({ error: "Sala no encontrada o expirada." });
      return;
    }
    res.json(meta);
  });

  app.post("/api/rooms/:id/unlock", (req, res) => {
    const ip = req.ip || "unknown";
    const roomId = req.params.id;
    if (isRateLimited(`unlock:${ip}:${roomId}`, 15, 60_000)) {
      res.status(429).json({ error: "Demasiados intentos. Espera un minuto." });
      return;
    }

    const authVerifier = typeof req.body?.authVerifier === "string" ? req.body.authVerifier : "";
    if (!authVerifier) {
      res.status(400).json({ error: "Falta el verificador de contraseña." });
      return;
    }

    const result = db.unlockRoom(roomId, authVerifier);
    if (result.status === "not_found") {
      res.status(404).json({ error: "Sala no encontrada o expirada." });
      return;
    }
    if (result.status === "invalid_password") {
      res.status(401).json({ error: "Contraseña incorrecta." });
      return;
    }

    db.recordStat("rooms_unlocked");
    res.json(result);
  });

  app.delete("/api/rooms/:id", (req, res) => {
    const roomId = req.params.id;
    const creatorToken = req.header("x-creator-token") || "";
    if (!creatorToken) {
      res.status(401).json({ error: "Falta el token de creador." });
      return;
    }

    const burned = db.burnRoomByCreator(roomId, creatorToken);
    if (!burned) {
      res.status(403).json({ error: "No autorizado o sala inexistente." });
      return;
    }

    broadcastToRoom(roomId, {
      type: "burned",
      reason: "La sala fue destruida por su creador.",
    });
    const clients = roomClients.get(roomId);
    if (clients) {
      for (const c of clients) c.close(4000, "Room burned");
      roomClients.delete(roomId);
    }

    res.json({ deleted: true });
  });

  // --- WebSocket handling ---

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const roomId = url.searchParams.get("roomId") || "";
    let authenticated = false;

    const authTimeout = setTimeout(() => {
      if (!authenticated) ws.close(4001, "Auth timeout");
    }, 10_000);

    ws.on("message", (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString("utf8"));
      } catch {
        return;
      }

      if (!authenticated) {
        if (msg.type === "auth" && typeof msg.authVerifier === "string" && roomId) {
          if (db.verifyRoomAuth(roomId, msg.authVerifier)) {
            authenticated = true;
            clearTimeout(authTimeout);
            if (!roomClients.has(roomId)) roomClients.set(roomId, new Set());
            roomClients.get(roomId)!.add(ws);
            ws.send(JSON.stringify({ type: "authed" }));
            broadcastPresence(roomId);
          } else {
            ws.close(4003, "Invalid auth");
          }
        }
        return;
      }

      if (msg.type === "typing") {
        broadcastToRoom(
          roomId,
          {
            type: "typing",
            clientId: typeof msg.clientId === "string" ? msg.clientId : "anon",
            isTyping: Boolean(msg.isTyping),
          },
          ws
        );
        return;
      }

      if (
        msg.type === "message" &&
        typeof msg.ciphertext === "string" &&
        typeof msg.iv === "string" &&
        typeof msg.senderCipher === "string" &&
        typeof msg.senderIv === "string"
      ) {
        const msgType: MessageType =
          msg.msgType === "file" || msg.msgType === "system" ? msg.msgType : "text";
        const saved = db.addMessage({
          id: crypto.randomUUID(),
          roomId,
          msgType,
          ciphertext: msg.ciphertext,
          iv: msg.iv,
          senderCipher: msg.senderCipher,
          senderIv: msg.senderIv,
        });

        if (!saved) {
          ws.send(JSON.stringify({ type: "burned", reason: "La sala ha expirado." }));
          ws.close(4000, "Expired");
          return;
        }

        db.recordStat("messages_sent");
        broadcastToRoom(roomId, {
          type: "message",
          message: saved,
        });
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimeout);
      if (authenticated && roomId) {
        const set = roomClients.get(roomId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) roomClients.delete(roomId);
          else broadcastPresence(roomId);
        }
      }
    });
  });

  return { app, server, db, wss };
}

// Start server when executed directly
const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const { app, server } = createApp();

  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(process.cwd(), "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("/{*splat}", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, () => {
    console.log(`CifraChat running on http://localhost:${PORT}`);
  });
}
