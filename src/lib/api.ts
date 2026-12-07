export type RoomKind = "chat" | "secret";
export type MessageType = "text" | "file" | "system";

export interface RoomMeta {
  id: string;
  kind: RoomKind;
  salt: string;
  expiresAt: number;
  maxViews: number | null;
  viewCount: number;
  messageCount: number;
}

export interface EncryptedMessageRow {
  id: string;
  room_id: string;
  msg_type: MessageType;
  ciphertext: string;
  iv: string;
  sender_cipher: string;
  sender_iv: string;
  created_at: number;
}

export interface CreateRoomPayload {
  kind: RoomKind;
  salt: string;
  authVerifier: string;
  expiresInMinutes: number;
  maxViews?: number | null;
  customSlug?: string;
  encryptedTitle?: string | null;
  titleIv?: string | null;
  initialMessage?: {
    ciphertext: string;
    iv: string;
    senderCipher: string;
    senderIv: string;
  };
}

export async function createRoomApi(
  payload: CreateRoomPayload
): Promise<{ id: string; creatorToken: string; expiresAt: number }> {
  const res = await fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Error al crear la sala");
  return data;
}

export async function getRoomMetaApi(id: string): Promise<RoomMeta | null> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(id)}/meta`);
  if (res.status === 404) return null;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Error al consultar la sala");
  return data;
}

export async function unlockRoomApi(
  id: string,
  authVerifier: string
): Promise<{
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
  messages: EncryptedMessageRow[];
}> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(id)}/unlock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ authVerifier }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "No se pudo desbloquear la sala");
  return data;
}

export async function burnRoomApi(id: string, creatorToken: string): Promise<void> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-creator-token": creatorToken },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "No se pudo destruir la sala");
}
