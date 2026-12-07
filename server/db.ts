import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type RoomKind = "chat" | "secret";
export type MessageType = "text" | "file" | "system";

export interface RoomRow {
  id: string;
  kind: RoomKind;
  salt: string;
  auth_verifier_hash: string;
  creator_token_hash: string;
  encrypted_title: string | null;
  title_iv: string | null;
  max_views: number | null;
  view_count: number;
  expires_at: number;
  created_at: number;
}

export interface MessageRow {
  id: string;
  room_id: string;
  msg_type: MessageType;
  ciphertext: string;
  iv: string;
  sender_cipher: string;
  sender_iv: string;
  created_at: number;
}

export type StatMetric =
  | "page_views"
  | "rooms_created"
  | "secrets_created"
  | "rooms_unlocked"
  | "messages_sent";

export interface DailyStatRow {
  day: string;
  page_views: number;
  rooms_created: number;
  secrets_created: number;
  rooms_unlocked: number;
  messages_sent: number;
}

export interface ReportRow {
  id: string;
  room_id: string;
  reason: string;
  evidence_json: string | null;
  reporter_ip: string | null;
  room_ips_json: string | null;
  status: "open" | "resolved";
  created_at: number;
}

export interface BannedIpRow {
  ip: string;
  reason: string;
  expires_at: number | null;
  created_at: number;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class ChatDatabase {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    const targetPath =
      dbPath ||
      process.env.DB_PATH ||
      path.join(process.cwd(), "data", "cifrachat.sqlite");

    if (targetPath !== ":memory:") {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }

    this.db = new DatabaseSync(targetPath);
    this.init();
  }

  private init() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'secret')),
        salt TEXT NOT NULL,
        auth_verifier_hash TEXT NOT NULL,
        creator_token_hash TEXT NOT NULL,
        encrypted_title TEXT,
        title_iv TEXT,
        max_views INTEGER,
        view_count INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rooms_expires_at ON rooms (expires_at);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        msg_type TEXT NOT NULL DEFAULT 'text' CHECK (msg_type IN ('text', 'file', 'system')),
        ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL,
        sender_cipher TEXT NOT NULL,
        sender_iv TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_room_created ON messages (room_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS daily_stats (
        day TEXT PRIMARY KEY,
        page_views INTEGER NOT NULL DEFAULT 0,
        rooms_created INTEGER NOT NULL DEFAULT 0,
        secrets_created INTEGER NOT NULL DEFAULT 0,
        rooms_unlocked INTEGER NOT NULL DEFAULT 0,
        messages_sent INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence_json TEXT,
        reporter_ip TEXT,
        room_ips_json TEXT,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS banned_ips (
        ip TEXT PRIMARY KEY,
        reason TEXT NOT NULL,
        expires_at INTEGER,
        created_at INTEGER NOT NULL
      );
    `);
  }

  createRoom(input: {
    id: string;
    kind: RoomKind;
    salt: string;
    authVerifier: string;
    creatorToken: string;
    encryptedTitle?: string | null;
    titleIv?: string | null;
    maxViews?: number | null;
    expiresAt: number;
    initialMessage?: {
      id: string;
      ciphertext: string;
      iv: string;
      senderCipher: string;
      senderIv: string;
    } | null;
  }): { id: string; expiresAt: number } {
    const now = Date.now();
    const authHash = sha256Hex(input.authVerifier);
    const creatorHash = sha256Hex(input.creatorToken);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insertRoom = this.db.prepare(`
        INSERT INTO rooms (
          id, kind, salt, auth_verifier_hash, creator_token_hash,
          encrypted_title, title_iv, max_views, view_count, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `);
      insertRoom.run(
        input.id,
        input.kind,
        input.salt,
        authHash,
        creatorHash,
        input.encryptedTitle ?? null,
        input.titleIv ?? null,
        input.maxViews ?? null,
        input.expiresAt,
        now
      );

      if (input.initialMessage) {
        const insertMsg = this.db.prepare(`
          INSERT INTO messages (
            id, room_id, msg_type, ciphertext, iv, sender_cipher, sender_iv, created_at
          ) VALUES (?, ?, 'text', ?, ?, ?, ?, ?)
        `);
        insertMsg.run(
          input.initialMessage.id,
          input.id,
          input.initialMessage.ciphertext,
          input.initialMessage.iv,
          input.initialMessage.senderCipher,
          input.initialMessage.senderIv,
          now
        );
      }

      this.db.exec("COMMIT");
      return { id: input.id, expiresAt: input.expiresAt };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getRoomMeta(id: string): {
    id: string;
    kind: RoomKind;
    salt: string;
    expiresAt: number;
    maxViews: number | null;
    viewCount: number;
    messageCount: number;
  } | null {
    const now = Date.now();
    const room = this.db
      .prepare("SELECT id, kind, salt, expires_at, max_views, view_count FROM rooms WHERE id = ?")
      .get(id) as
      | Pick<RoomRow, "id" | "kind" | "salt" | "expires_at" | "max_views" | "view_count">
      | undefined;

    if (!room) return null;

    if (room.expires_at <= now || (room.max_views !== null && room.view_count >= room.max_views)) {
      this.deleteRoom(id);
      return null;
    }

    const countRow = this.db
      .prepare("SELECT COUNT(*) as cnt FROM messages WHERE room_id = ?")
      .get(id) as { cnt: number };

    return {
      id: room.id,
      kind: room.kind,
      salt: room.salt,
      expiresAt: room.expires_at,
      maxViews: room.max_views,
      viewCount: room.view_count,
      messageCount: countRow.cnt,
    };
  }

  unlockRoom(
    id: string,
    authVerifier: string
  ):
    | { status: "not_found" }
    | { status: "invalid_password" }
    | {
        status: "ok";
        burnedAfterRead: boolean;
        room: {
          id: string;
          kind: RoomKind;
          encryptedTitle: string | null;
          titleIv: string | null;
          expiresAt: number;
          maxViews: number | null;
          viewCount: number;
        };
        messages: MessageRow[];
      } {
    const now = Date.now();
    const providedHash = sha256Hex(authVerifier);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const room = this.db
        .prepare("SELECT * FROM rooms WHERE id = ?")
        .get(id) as RoomRow | undefined;

      if (!room) {
        this.db.exec("COMMIT");
        return { status: "not_found" };
      }

      if (room.expires_at <= now || (room.max_views !== null && room.view_count >= room.max_views)) {
        this.db.prepare("DELETE FROM rooms WHERE id = ?").run(id);
        this.db.exec("COMMIT");
        return { status: "not_found" };
      }

      if (!safeEqualHex(room.auth_verifier_hash, providedHash)) {
        this.db.exec("COMMIT");
        return { status: "invalid_password" };
      }

      const nextViewCount = room.view_count + 1;
      const messages = this.db
        .prepare("SELECT * FROM messages WHERE room_id = ? ORDER BY created_at ASC")
        .all(id) as unknown as MessageRow[];

      const shouldBurnNow =
        room.kind === "secret" &&
        room.max_views !== null &&
        nextViewCount >= room.max_views;

      if (shouldBurnNow) {
        this.db.prepare("DELETE FROM rooms WHERE id = ?").run(id);
      } else {
        this.db
          .prepare("UPDATE rooms SET view_count = ? WHERE id = ?")
          .run(nextViewCount, id);
      }

      this.db.exec("COMMIT");
      return {
        status: "ok",
        burnedAfterRead: shouldBurnNow,
        room: {
          id: room.id,
          kind: room.kind,
          encryptedTitle: room.encrypted_title,
          titleIv: room.title_iv,
          expiresAt: room.expires_at,
          maxViews: room.max_views,
          viewCount: nextViewCount,
        },
        messages,
      };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  verifyRoomAuth(id: string, authVerifier: string): boolean {
    const now = Date.now();
    const room = this.db
      .prepare("SELECT auth_verifier_hash, expires_at FROM rooms WHERE id = ?")
      .get(id) as Pick<RoomRow, "auth_verifier_hash" | "expires_at"> | undefined;
    if (!room || room.expires_at <= now) return false;
    return safeEqualHex(room.auth_verifier_hash, sha256Hex(authVerifier));
  }

  getMessagesSince(id: string, authVerifier: string, sinceMs = 0): MessageRow[] | null {
    if (!this.verifyRoomAuth(id, authVerifier)) return null;
    return this.db
      .prepare("SELECT * FROM messages WHERE room_id = ? AND created_at > ? ORDER BY created_at ASC")
      .all(id, sinceMs) as unknown as MessageRow[];
  }

  addMessage(input: {
    id: string;
    roomId: string;
    msgType: MessageType;
    ciphertext: string;
    iv: string;
    senderCipher: string;
    senderIv: string;
  }): MessageRow | null {
    const now = Date.now();
    const room = this.db
      .prepare("SELECT expires_at FROM rooms WHERE id = ?")
      .get(input.roomId) as { expires_at: number } | undefined;

    if (!room || room.expires_at <= now) {
      return null;
    }

    this.db
      .prepare(`
        INSERT INTO messages (
          id, room_id, msg_type, ciphertext, iv, sender_cipher, sender_iv, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.id,
        input.roomId,
        input.msgType,
        input.ciphertext,
        input.iv,
        input.senderCipher,
        input.senderIv,
        now
      );

    return {
      id: input.id,
      room_id: input.roomId,
      msg_type: input.msgType,
      ciphertext: input.ciphertext,
      iv: input.iv,
      sender_cipher: input.senderCipher,
      sender_iv: input.senderIv,
      created_at: now,
    };
  }

  burnRoomByCreator(id: string, creatorToken: string): boolean {
    const room = this.db
      .prepare("SELECT creator_token_hash FROM rooms WHERE id = ?")
      .get(id) as { creator_token_hash: string } | undefined;

    if (!room) return false;
    if (!safeEqualHex(room.creator_token_hash, sha256Hex(creatorToken))) {
      return false;
    }

    this.deleteRoom(id);
    return true;
  }

  deleteRoom(id: string): void {
    this.db.prepare("DELETE FROM rooms WHERE id = ?").run(id);
  }

  purgeExpired(): number {
    const now = Date.now();
    const result = this.db
      .prepare("DELETE FROM rooms WHERE expires_at <= ?")
      .run(now);
    return Number(result.changes ?? 0);
  }

  getActiveRoomCount(): number {
    const now = Date.now();
    const row = this.db
      .prepare("SELECT COUNT(*) as cnt FROM rooms WHERE expires_at > ?")
      .get(now) as { cnt: number };
    return row.cnt;
  }

  recordStat(metric: StatMetric): void {
    const day = new Date().toISOString().slice(0, 10);
    const allowed: Record<StatMetric, string> = {
      page_views: "page_views",
      rooms_created: "rooms_created",
      secrets_created: "secrets_created",
      rooms_unlocked: "rooms_unlocked",
      messages_sent: "messages_sent",
    };
    const col = allowed[metric];
    this.db
      .prepare(
        `INSERT INTO daily_stats (day, ${col}) VALUES (?, 1)
         ON CONFLICT(day) DO UPDATE SET ${col} = ${col} + 1`
      )
      .run(day);
  }

  getStatsSummary(days = 30): {
    today: DailyStatRow;
    totals: Omit<DailyStatRow, "day">;
    daily: DailyStatRow[];
  } {
    const todayKey = new Date().toISOString().slice(0, 10);
    const daily = this.db
      .prepare(
        `SELECT day, page_views, rooms_created, secrets_created, rooms_unlocked, messages_sent
         FROM daily_stats ORDER BY day DESC LIMIT ?`
      )
      .all(days) as unknown as DailyStatRow[];

    const todayRow = daily.find((d) => d.day === todayKey) ?? {
      day: todayKey,
      page_views: 0,
      rooms_created: 0,
      secrets_created: 0,
      rooms_unlocked: 0,
      messages_sent: 0,
    };

    const totals = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(page_views), 0) as page_views,
           COALESCE(SUM(rooms_created), 0) as rooms_created,
           COALESCE(SUM(secrets_created), 0) as secrets_created,
           COALESCE(SUM(rooms_unlocked), 0) as rooms_unlocked,
           COALESCE(SUM(messages_sent), 0) as messages_sent
         FROM daily_stats`
      )
      .get() as Omit<DailyStatRow, "day">;

    return { today: todayRow, totals, daily };
  }

  isIpBanned(ip: string): boolean {
    if (!ip) return false;
    const row = this.db
      .prepare("SELECT ip, expires_at FROM banned_ips WHERE ip = ?")
      .get(ip) as Pick<BannedIpRow, "ip" | "expires_at"> | undefined;
    if (!row) return false;
    if (row.expires_at !== null && row.expires_at <= Date.now()) {
      this.db.prepare("DELETE FROM banned_ips WHERE ip = ?").run(ip);
      return false;
    }
    return true;
  }

  banIp(ip: string, reason: string, hours?: number | null): void {
    const now = Date.now();
    const expiresAt = hours && hours > 0 ? now + hours * 3600_000 : null;
    this.db
      .prepare(
        `INSERT INTO banned_ips (ip, reason, expires_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(ip) DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at, created_at = excluded.created_at`
      )
      .run(ip, reason, expiresAt, now);
  }

  unbanIp(ip: string): void {
    this.db.prepare("DELETE FROM banned_ips WHERE ip = ?").run(ip);
  }

  listBannedIps(): BannedIpRow[] {
    const now = Date.now();
    this.db
      .prepare("DELETE FROM banned_ips WHERE expires_at IS NOT NULL AND expires_at <= ?")
      .run(now);
    return this.db
      .prepare("SELECT * FROM banned_ips ORDER BY created_at DESC")
      .all() as unknown as BannedIpRow[];
  }

  createReport(input: {
    id: string;
    roomId: string;
    reason: string;
    evidenceJson: string | null;
    reporterIp: string;
    roomIps: string[];
  }): void {
    this.db
      .prepare(
        `INSERT INTO reports (id, room_id, reason, evidence_json, reporter_ip, room_ips_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
      )
      .run(
        input.id,
        input.roomId,
        input.reason,
        input.evidenceJson,
        input.reporterIp,
        JSON.stringify(input.roomIps),
        Date.now()
      );
  }

  listReports(): ReportRow[] {
    return this.db
      .prepare("SELECT * FROM reports ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, created_at DESC LIMIT 100")
      .all() as unknown as ReportRow[];
  }

  resolveReport(id: string): void {
    this.db.prepare("UPDATE reports SET status = 'resolved' WHERE id = ?").run(id);
  }

  close(): void {
    this.db.close();
  }
}
