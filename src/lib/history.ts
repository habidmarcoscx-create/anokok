import type { RoomKind } from "./api";

const STORAGE_KEY = "cifrachat:recent_rooms";

export interface RecentRoomEntry {
  id: string;
  kind: RoomKind;
  expiresAt: number;
  createdAt: number;
}

export function getRecentRooms(): RecentRoomEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentRoomEntry[];
    const now = Date.now();
    const active = parsed.filter((r) => r && r.id && r.expiresAt > now);
    if (active.length !== parsed.length) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(active));
    }
    return active.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export function saveRecentRoom(entry: RecentRoomEntry): void {
  try {
    const existing = getRecentRooms().filter((r) => r.id !== entry.id);
    const next = [entry, ...existing].slice(0, 20);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function removeRecentRoom(id: string): void {
  try {
    const next = getRecentRooms().filter((r) => r.id !== id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
}
