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
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 16 * 1024 * 1024 });

  app.disable("x-powered-by");
  app.set("trust proxy", true);
  app.use(express.json({ limit: "16mb" }));

  function getClientIp(req: { ip?: string; headers?: http.IncomingHttpHeaders; socket?: { remoteAddress?: string } }): string {
    const fwd = req.headers?.["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.trim()) {
      return fwd.split(",")[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || "unknown";
  }

  function checkAdminAuth(req: express.Request, res: express.Response): boolean {
    const adminKey = process.env.ADMIN_KEY || "";
    if (!adminKey) return true;
    const provided = req.header("x-admin-key") || "";
    const a = Buffer.from(adminKey, "utf8");
    const b = Buffer.from(provided, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: "Clave de administrador incorrecta o faltante.", keyRequired: true });
      return false;
    }
    return true;
  }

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
  // Room -> Set of recent client IPs (for admin abuse moderation only)
  const roomIps = new Map<string, Set<string>>();

  function trackRoomIp(roomId: string, ip: string) {
    if (!roomIps.has(roomId)) roomIps.set(roomId, new Set());
    const set = roomIps.get(roomId)!;
    if (set.size < 50) set.add(ip);
  }

  // Enforce IP ban on room & WS endpoints
  app.use("/api/rooms", (req, res, next) => {
    const ip = getClientIp(req);
    if (db.isIpBanned(ip)) {
      res.status(403).json({ error: "Tu acceso ha sido bloqueado por moderación." });
      return;
    }
    next();
  });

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
    if (!checkAdminAuth(req, res)) return;
    const adminKey = process.env.ADMIN_KEY || "";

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
      trackRoomIp(created.id, getClientIp(req));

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
    trackRoomIp(roomId, getClientIp(req));
    res.json(result);
  });

  app.post("/api/rooms/:id/sync", (req, res) => {
    const roomId = req.params.id;
    const authVerifier = typeof req.body?.authVerifier === "string" ? req.body.authVerifier : "";
    const since = Number(req.body?.since) || 0;
    if (!authVerifier) {
      res.status(400).json({ error: "Falta el verificador." });
      return;
    }
    const messages = db.getMessagesSince(roomId, authVerifier, since);
    if (!messages) {
      res.status(404).json({ error: "Sala expirada o no autorizada." });
      return;
    }
    res.json({ messages });
  });

  app.post("/api/rooms/:id/messages", (req, res) => {
    const ip = getClientIp(req);
    const roomId = req.params.id;
    const authVerifier = typeof req.body?.authVerifier === "string" ? req.body.authVerifier : "";
    if (!authVerifier || !db.verifyRoomAuth(roomId, authVerifier)) {
      res.status(401).json({ error: "No autorizado o sala expirada." });
      return;
    }

    const { ciphertext, iv, senderCipher, senderIv, msgType } = req.body ?? {};
    if (
      typeof ciphertext !== "string" ||
      typeof iv !== "string" ||
      typeof senderCipher !== "string" ||
      typeof senderIv !== "string"
    ) {
      res.status(400).json({ error: "Mensaje cifrado inválido." });
      return;
    }

    const validType: MessageType =
      msgType === "file" || msgType === "system" ? msgType : "text";

    const saved = db.addMessage({
      id: crypto.randomUUID(),
      roomId,
      msgType: validType,
      ciphertext,
      iv,
      senderCipher,
      senderIv,
    });

    if (!saved) {
      res.status(404).json({ error: "La sala ha expirado." });
      return;
    }

    trackRoomIp(roomId, ip);
    db.recordStat("messages_sent");
    broadcastToRoom(roomId, { type: "message", message: saved });
    res.status(201).json({ message: saved });
  });

  app.post("/api/rooms/:id/report", (req, res) => {
    const ip = getClientIp(req);
    const roomId = req.params.id;
    if (isRateLimited(`report:${ip}`, 10, 3600_000)) {
      res.status(429).json({ error: "Has enviado demasiados reportes." });
      return;
    }

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
    if (!reason) {
      res.status(400).json({ error: "Indica el motivo del reporte." });
      return;
    }

    let evidenceJson: string | null = null;
    if (Array.isArray(req.body?.evidence)) {
      const sanitized = req.body.evidence.slice(-25).map((item: Record<string, unknown>) => ({
        sender: typeof item.sender === "string" ? item.sender.slice(0, 40) : "Anónimo",
        text: typeof item.text === "string" ? item.text.slice(0, 500) : "",
        msgType: typeof item.msgType === "string" ? item.msgType : "text",
        createdAt: Number(item.createdAt) || Date.now(),
      }));
      evidenceJson = JSON.stringify(sanitized);
    }

    const ipsInRoom = Array.from(roomIps.get(roomId) || []);
    db.createReport({
      id: crypto.randomUUID(),
      roomId,
      reason,
      evidenceJson,
      reporterIp: ip,
      roomIps: ipsInRoom,
    });

    res.status(201).json({ reported: true });
  });

  // --- Admin Moderation Endpoints ---

  app.get("/api/admin/moderation", (req, res) => {
    if (!checkAdminAuth(req, res)) return;
    res.json({
      reports: db.listReports(),
      bannedIps: db.listBannedIps(),
    });
  });

  app.post("/api/admin/ban", (req, res) => {
    if (!checkAdminAuth(req, res)) return;
    const ip = typeof req.body?.ip === "string" ? req.body.ip.trim() : "";
    const reason =
      typeof req.body?.reason === "string" && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200)
        : "Bloqueado por moderación";
    const hours = req.body?.hours ? Number(req.body.hours) : null;
    if (!ip) {
      res.status(400).json({ error: "Falta la IP a bloquear." });
      return;
    }
    db.banIp(ip, reason, hours);
    res.json({ banned: true, ip });
  });

  app.delete("/api/admin/ban", (req, res) => {
    if (!checkAdminAuth(req, res)) return;
    const ip = typeof req.body?.ip === "string" ? req.body.ip.trim() : "";
    if (!ip) {
      res.status(400).json({ error: "Falta la IP a desbloquear." });
      return;
    }
    db.unbanIp(ip);
    res.json({ unbanned: true, ip });
  });

  app.delete("/api/admin/rooms/:id", (req, res) => {
    if (!checkAdminAuth(req, res)) return;
    const roomId = req.params.id;
    db.deleteRoom(roomId);
    broadcastToRoom(roomId, {
      type: "burned",
      reason: "Esta sala fue cerrada por moderación.",
    });
    const clients = roomClients.get(roomId);
    if (clients) {
      for (const c of clients) c.close(4000, "Closed by moderation");
      roomClients.delete(roomId);
    }
    roomIps.delete(roomId);
    res.json({ deleted: true });
  });

  app.post("/api/admin/reports/:id/resolve", (req, res) => {
    if (!checkAdminAuth(req, res)) return;
    db.resolveReport(req.params.id);
    res.json({ resolved: true });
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
    const clientIp = getClientIp(req);
    if (db.isIpBanned(clientIp)) {
      ws.close(4003, "Banned");
      return;
    }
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
            trackRoomIp(roomId, clientIp);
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

      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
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
