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

  close(): void {
    this.db.close();
  }
}
