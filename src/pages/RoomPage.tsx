import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Dices,
  Download,
  Flag,
  Flame,
  Lock,
  Paperclip,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Badge, Button, Input, PasswordInput } from "../components/ui";
import {
  burnRoomApi,
  getRoomMetaApi,
  unlockRoomApi,
  type EncryptedMessageRow,
  type MessageType,
  type RoomMeta,
} from "../lib/api";
import {
  decodeFileDataUrl,
  decryptText,
  deriveRoomSecrets,
  encryptFilePayload,
  encryptText,
  randomNickname,
  type EncryptedFilePayload,
} from "../lib/crypto";

interface DecryptedMessage {
  id: string;
  msgType: MessageType;
  sender: string;
  text: string;
  file?: EncryptedFilePayload & { objectUrl: string };
  createdAt: number;
  isOwn: boolean;
}

function formatRemaining(expiresAt: number, now: number): string {
  const diff = Math.max(0, expiresAt - now);
  const mins = Math.floor(diff / 60_000);
  const secs = Math.floor((diff % 60_000) / 1000);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

export function RoomPage({
  roomId,
  prefillPassword,
  onGoHome,
}: {
  roomId: string;
  prefillPassword?: string;
  onGoHome: () => void;
}) {
  const [meta, setMeta] = useState<RoomMeta | null>(null);
  const [phase, setPhase] = useState<"loading" | "locked" | "chat" | "secret" | "expired">(
    "loading"
  );
  const [password, setPassword] = useState(prefillPassword || "");
  const [nickname, setNickname] = useState(() => randomNickname());
  const [unlockError, setUnlockError] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  // Active unlocked state
  const [roomTitle, setRoomTitle] = useState<string>("");
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [now, setNow] = useState(() => Date.now());
  const [burnedAfterRead, setBurnedAfterRead] = useState(false);
  const [burnedReason, setBurnedReason] = useState("");

  // Chat state
  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const [httpSynced, setHttpSynced] = useState(true);
  const [onlineCount, setOnlineCount] = useState(1);
  const [peerTyping, setPeerTyping] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState("Acoso o intimidación");
  const [includeEvidence, setIncludeEvidence] = useState(true);
  const [reportSending, setReportSending] = useState(false);
  const [reportSent, setReportSent] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [fileInputKey, setFileInputKey] = useState(0);

  const encKeyRef = useRef<CryptoKey | null>(null);
  const authVerifierRef = useRef<string>("");
  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef<string>(crypto.randomUUID());
  const ownMsgIdsRef = useRef<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const shouldReconnectRef = useRef<boolean>(false);
  const reconnectAttemptRef = useRef<number>(0);
  const lastMsgTsRef = useRef<number>(0);
  const nicknameRef = useRef<string>(nickname);
  nicknameRef.current = nickname;

  const creatorToken = useMemo(
    () => sessionStorage.getItem(`creator:${roomId}`) || "",
    [roomId]
  );

  // Countdown tick
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Fetch room metadata on mount
  useEffect(() => {
    let active = true;
    setPhase("loading");
    getRoomMetaApi(roomId)
      .then((data) => {
        if (!active) return;
        if (!data) {
          setPhase("expired");
        } else {
          setMeta(data);
          setExpiresAt(data.expiresAt);
          setPhase("locked");
        }
      })
      .catch(() => {
        if (active) setPhase("expired");
      });
    return () => {
      active = false;
    };
  }, [roomId]);

  // Auto-scroll chat
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, peerTyping]);

  // HTTP polling fallback whenever WS is disconnected in chat mode
  useEffect(() => {
    if (phase !== "chat" || wsConnected) return;
    const id = window.setInterval(() => {
      if (encKeyRef.current && authVerifierRef.current) {
        syncMissedMessages(encKeyRef.current, authVerifierRef.current, nicknameRef.current);
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [phase, wsConnected]);

  // Cleanup WebSocket & reconnect listeners on unmount
  useEffect(() => {
    const handleWake = () => {
      if (
        document.visibilityState === "visible" &&
        shouldReconnectRef.current &&
        encKeyRef.current &&
        authVerifierRef.current &&
        (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED)
      ) {
        reconnectAttemptRef.current = 0;
        connectWebSocket(encKeyRef.current, authVerifierRef.current, nicknameRef.current);
      }
    };
    const handleOnline = () => {
      if (
        shouldReconnectRef.current &&
        encKeyRef.current &&
        authVerifierRef.current &&
        (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED)
      ) {
        reconnectAttemptRef.current = 0;
        connectWebSocket(encKeyRef.current, authVerifierRef.current, nicknameRef.current);
      }
    };
    document.addEventListener("visibilitychange", handleWake);
    window.addEventListener("online", handleOnline);

    return () => {
      shouldReconnectRef.current = false;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      document.removeEventListener("visibilitychange", handleWake);
      window.removeEventListener("online", handleOnline);
      wsRef.current?.close();
    };
  }, []);

  async function decryptRow(
    key: CryptoKey,
    row: EncryptedMessageRow,
    currentNick: string
  ): Promise<DecryptedMessage> {
    let sender = "Anónimo";
    if (row.sender_cipher && row.sender_iv) {
      try {
        sender = await decryptText(key, row.sender_cipher, row.sender_iv);
      } catch {
        sender = "Anónimo";
      }
    }

    const rawText = await decryptText(key, row.ciphertext, row.iv);
    if (row.msg_type === "file") {
      const parsed = JSON.parse(rawText) as EncryptedFilePayload;
      const objectUrl = decodeFileDataUrl(parsed);
      return {
        id: row.id,
        msgType: "file",
        sender,
        text: parsed.name,
        file: { ...parsed, objectUrl },
        createdAt: row.created_at,
        isOwn: ownMsgIdsRef.current.has(row.id) || sender === currentNick,
      };
    }

    return {
      id: row.id,
      msgType: row.msg_type,
      sender,
      text: rawText,
      createdAt: row.created_at,
      isOwn: ownMsgIdsRef.current.has(row.id) || sender === currentNick,
    };
  }

  async function syncMissedMessages(key: CryptoKey, authVerifier: string, currentNick: string) {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authVerifier, since: lastMsgTsRef.current }),
      });
      if (res.status === 404) {
        shouldReconnectRef.current = false;
        setPhase("expired");
        return;
      }
      if (!res.ok) {
        setHttpSynced(false);
        return;
      }
      setHttpSynced(true);
      const data = await res.json();
      if (Array.isArray(data.messages) && data.messages.length > 0) {
        const decrypted = await Promise.all(
          data.messages.map((m: EncryptedMessageRow) => decryptRow(key, m, currentNick))
        );
        setMessages((prev) => {
          const existing = new Set(prev.map((p) => p.id));
          const added = decrypted.filter((d) => !existing.has(d.id));
          if (added.length === 0) return prev;
          lastMsgTsRef.current = Math.max(
            lastMsgTsRef.current,
            ...added.map((a) => a.createdAt)
          );
          return [...prev, ...added];
        });
      }
    } catch {
      // Ignore transient sync error
    }
  }

  function connectWebSocket(key: CryptoKey, authVerifier: string, currentNick: string) {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState !== WebSocket.CLOSED) {
      wsRef.current.onclose = null;
      wsRef.current.close();
    }

    shouldReconnectRef.current = true;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws?roomId=${encodeURIComponent(roomId)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "auth", authVerifier }));
    };

    ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "authed") {
          setWsConnected(true);
          reconnectAttemptRef.current = 0;
          syncMissedMessages(key, authVerifier, currentNick);
          if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "ping" }));
            }
          }, 25_000);
        } else if (data.type === "presence") {
          setOnlineCount(Number(data.onlineCount) || 1);
        } else if (data.type === "typing") {
          if (data.clientId !== clientIdRef.current) {
            setPeerTyping(Boolean(data.isTyping));
          }
        } else if (data.type === "message" && data.message) {
          const dec = await decryptRow(key, data.message, currentNick);
          lastMsgTsRef.current = Math.max(lastMsgTsRef.current, dec.createdAt);
          setMessages((prev) =>
            prev.some((m) => m.id === dec.id) ? prev : [...prev, dec]
          );
          setPeerTyping(false);
        } else if (data.type === "burned") {
          shouldReconnectRef.current = false;
          setBurnedReason(data.reason || "La sala fue destruida.");
          setPhase("expired");
          ws.close();
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = (ev) => {
      setWsConnected(false);
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      // 4000 = burned/expired, 4003 = banned/invalid auth -> do not reconnect
      if (!shouldReconnectRef.current || ev.code === 4000 || ev.code === 4003) {
        return;
      }
      const delay = Math.min(1000 * Math.pow(2, reconnectAttemptRef.current), 8000);
      reconnectAttemptRef.current += 1;
      reconnectTimerRef.current = window.setTimeout(() => {
        if (shouldReconnectRef.current && encKeyRef.current && authVerifierRef.current) {
          connectWebSocket(encKeyRef.current, authVerifierRef.current, nicknameRef.current);
        }
      }, delay);
    };
  }

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!meta) return;
    setUnlockError("");

    const nick = nickname.trim() || randomNickname();
    setNickname(nick);

    if (!password) {
      setUnlockError("Ingresa la contraseña de la sala.");
      return;
    }

    setUnlocking(true);
    try {
      const { encryptionKey, authVerifier } = await deriveRoomSecrets(password, meta.salt);
      const res = await unlockRoomApi(roomId, authVerifier);

      encKeyRef.current = encryptionKey;
      authVerifierRef.current = authVerifier;
      setExpiresAt(res.room.expiresAt);
      setBurnedAfterRead(res.burnedAfterRead);

      if (res.room.encryptedTitle && res.room.titleIv) {
        try {
          setRoomTitle(await decryptText(encryptionKey, res.room.encryptedTitle, res.room.titleIv));
        } catch {
          setRoomTitle("");
        }
      }

      const decrypted = await Promise.all(
        res.messages.map((m) => decryptRow(encryptionKey, m, nick))
      );
      if (decrypted.length > 0) {
        lastMsgTsRef.current = Math.max(...decrypted.map((d) => d.createdAt));
      }
      setMessages(decrypted);

      if (res.room.kind === "secret") {
        setPhase("secret");
      } else {
        setPhase("chat");
        connectWebSocket(encryptionKey, authVerifier, nick);
      }
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : "No se pudo abrir la sala.");
    } finally {
      setUnlocking(false);
    }
  }

  async function sendEncryptedMessage(
    key: CryptoKey,
    msgType: MessageType,
    ciphertext: string,
    iv: string,
    senderCipher: string,
    senderIv: string
  ) {
    const ws = wsRef.current;
    // Always send files via HTTP POST so large payloads never choke or drop the WebSocket
    if (msgType !== "file" && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "message",
          msgType,
          ciphertext,
          iv,
          senderCipher,
          senderIv,
        })
      );
      return;
    }

    // HTTP fallback when WebSocket is reconnecting or blocked on mobile
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        authVerifier: authVerifierRef.current,
        msgType,
        ciphertext,
        iv,
        senderCipher,
        senderIv,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "No se pudo enviar el mensaje.");
    }
    const data = await res.json();
    if (data.message) {
      const dec = await decryptRow(key, data.message, nicknameRef.current);
      lastMsgTsRef.current = Math.max(lastMsgTsRef.current, dec.createdAt);
      setMessages((prev) => (prev.some((m) => m.id === dec.id) ? prev : [...prev, dec]));
    }
  }

  async function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    const key = encKeyRef.current;
    const text = draft.trim();
    if (!key || !text) return;

    setDraft("");
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "typing", clientId: clientIdRef.current, isTyping: false }));
    }

    try {
      const encBody = await encryptText(key, text);
      const encSender = await encryptText(key, nickname);
      await sendEncryptedMessage(
        key,
        "text",
        encBody.ciphertext,
        encBody.iv,
        encSender.ciphertext,
        encSender.iv
      );
    } catch (err) {
      setDraft(text);
      alert(err instanceof Error ? err.message : "No se pudo enviar el mensaje.");
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      alert("El archivo supera el límite de 10 MB.");
      return;
    }

    const key = encKeyRef.current;
    if (!key) return;

    setUploadingFile(true);
    try {
      const encFile = await encryptFilePayload(key, file);
      const encSender = await encryptText(key, nickname);
      await sendEncryptedMessage(
        key,
        "file",
        encFile.ciphertext,
        encFile.iv,
        encSender.ciphertext,
        encSender.iv
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo enviar el archivo.");
    } finally {
      setUploadingFile(false);
      setFileInputKey((k) => k + 1);
    }
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "typing", clientId: clientIdRef.current, isTyping: true }));
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({ type: "typing", clientId: clientIdRef.current, isTyping: false })
        );
      }
    }, 1500);
  }

  async function handleBurnRoom() {
    if (!creatorToken) return;
    try {
      await burnRoomApi(roomId, creatorToken);
      setBurnedReason("Destruiste la sala permanentemente.");
      setPhase("expired");
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo destruir la sala.");
    }
  }

  async function handleCopyInvite() {
    await navigator.clipboard.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportReason.trim()) return;
    setReportSending(true);
    try {
      const evidence = includeEvidence
        ? messages.slice(-20).map((m) => ({
            sender: m.sender,
            text: m.msgType === "file" ? `[Archivo: ${m.text}]` : m.text,
            msgType: m.msgType,
            createdAt: m.createdAt,
          }))
        : undefined;

      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reportReason.trim(), evidence }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "No se pudo enviar el reporte");
      }
      setReportSent(true);
      setTimeout(() => {
        setShowReportModal(false);
        setReportSent(false);
      }, 1500);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Error al reportar");
    } finally {
      setReportSending(false);
    }
  }

  // --- S05: Loading / Expired ---
  if (phase === "loading") {
    return (
      <div className="mx-auto mt-12 w-full max-w-md rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
        <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
        <p className="mt-3 text-sm text-[var(--text-muted)]">Verificando sala cifrada...</p>
      </div>
    );
  }

  if (phase === "expired") {
    return (
      <div className="mx-auto mt-8 flex w-full max-w-md flex-col items-center gap-4 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10 text-[var(--danger)]">
          <Flame className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold">Sala no disponible</h1>
        <p className="text-sm text-[var(--text-muted)]">
          {burnedReason ||
            "Esta sala o mensaje secreto ha expirado, alcanzó su límite de lecturas o fue eliminado."}
        </p>
        <Button onClick={onGoHome} className="mt-2">
          Crear nueva sala segura
        </Button>
      </div>
    );
  }

  // --- S03: Unlock ---
  if (phase === "locked" && meta) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col gap-5">
        <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_8px_24px_rgba(0,0,0,.25)]">
          <div className="mb-4 flex items-center justify-between">
            <Badge tone="accent">
              <Lock className="h-3 w-3" />
              {meta.kind === "chat" ? "Sala Cifrada" : "Mensaje Secreto"}
            </Badge>
            <Badge tone="neutral">Expira en {formatRemaining(meta.expiresAt, now)}</Badge>
          </div>

          <h1 className="text-xl font-bold">
            {meta.kind === "chat" ? "Desbloquear sala de chat" : "Desbloquear mensaje secreto"}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Ingresa la contraseña para descifrar el contenido en tu navegador.
          </p>

          <form onSubmit={handleUnlock} className="mt-5 flex flex-col gap-4">
            <PasswordInput
              label="Contraseña de la sala"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />

            {meta.kind === "chat" && (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Tu apodo anónimo"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    maxLength={28}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 px-3"
                  title="Generar apodo aleatorio"
                  onClick={() => setNickname(randomNickname())}
                >
                  <Dices className="h-4 w-4" />
                </Button>
              </div>
            )}

            {unlockError && (
              <div
                role="alert"
                className="rounded-[10px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-[var(--danger)]"
              >
                {unlockError}
              </div>
            )}

            <Button type="submit" size="lg" loading={unlocking} className="w-full">
              {meta.kind === "chat" ? "Entrar a la sala" : "Ver mensaje secreto"}
            </Button>
          </form>
        </div>
      </div>
    );
  }

  // --- S04 (Secret): One-time Secret Message Reveal ---
  if (phase === "secret") {
    const secretText = messages[0]?.text || "";
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_8px_24px_rgba(0,0,0,.25)]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <Badge tone="accent">
              <ShieldCheck className="h-3.5 w-3.5" />
              Descifrado en tu navegador
            </Badge>
            {burnedAfterRead && (
              <Badge tone="danger">
                <Flame className="h-3.5 w-3.5" />
                Destruido del servidor tras leerse
              </Badge>
            )}
          </div>

          <h1 className="text-lg font-bold">Mensaje secreto</h1>
          <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4 font-sans text-sm leading-relaxed text-[var(--text)]">
            {secretText}
          </pre>

          <div className="mt-4 flex flex-wrap gap-2.5">
            <Button
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(secretText);
                setCopiedSecret(true);
                setTimeout(() => setCopiedSecret(false), 2000);
              }}
            >
              {copiedSecret ? <Check className="h-4 w-4 text-[var(--success)]" /> : <Copy className="h-4 w-4" />}
              {copiedSecret ? "Copiado" : "Copiar texto"}
            </Button>
            <Button onClick={onGoHome}>Crear otro mensaje o sala</Button>
          </div>
        </div>
      </div>
    );
  }

  // --- S04 (Chat): Real-Time Encrypted Chat ---
  return (
    <div className="mx-auto flex h-[calc(100vh-8.5rem)] min-h-[480px] w-full max-w-3xl flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_8px_24px_rgba(0,0,0,.25)]">
      {/* Chat Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
          <div>
            <h1 className="text-sm font-bold leading-tight">
              {roomTitle || `Sala #${roomId}`}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                {wsConnected || httpSynced ? (
                  <Wifi className="h-3 w-3 text-[var(--success)]" />
                ) : (
                  <WifiOff className="h-3 w-3 text-[var(--danger)]" />
                )}
                {wsConnected ? "En línea" : httpSynced ? "En línea (sync)" : "Sin conexión"}
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Users className="h-3 w-3" />
                {onlineCount}
              </span>
              <span>·</span>
              <span>Expira en {formatRemaining(expiresAt, now)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={handleCopyInvite}>
            {copiedLink ? <Check className="h-3.5 w-3.5 text-[var(--success)]" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedLink ? "Enlace copiado" : "Invitar"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setShowReportModal(true)}
            title="Reportar abuso o contenido indebido al administrador"
          >
            <Flag className="h-3.5 w-3.5 text-[var(--warning)]" />
            <span className="hidden sm:inline">Reportar</span>
          </Button>
          {creatorToken && (
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={handleBurnRoom}
              title="Destruir sala y mensajes para todos"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Destruir
            </Button>
          )}
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-sm text-[var(--text-muted)]">
            <Lock className="mb-2 h-6 w-6 text-[var(--accent)]/70" />
            <p className="font-medium text-[var(--text)]">Canal cifrado listo</p>
            <p className="mt-1 max-w-xs text-xs">
              Envía el primer mensaje. Nadie fuera de esta sala puede leer esta conversación.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.isOwn ? "items-end" : "items-start"}`}
            >
              <span className="mb-1 px-1 text-[11px] font-medium text-[var(--text-muted)]">
                {m.sender} ·{" "}
                {new Date(m.createdAt).toLocaleTimeString("es-ES", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              <div
                className={`max-w-[82%] rounded-[14px] px-3.5 py-2.5 text-sm leading-relaxed ${
                  m.isOwn
                    ? "bg-[var(--accent)] text-[var(--on-accent)] font-medium"
                    : "border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
                }`}
              >
                {m.msgType === "file" && m.file ? (
                  <div className="flex flex-col gap-2">
                    {m.file.mime.startsWith("image/") && (
                      <img
                        src={m.file.objectUrl}
                        alt={m.file.name}
                        className="max-h-56 rounded-lg object-contain"
                      />
                    )}
                    <a
                      href={m.file.objectUrl}
                      download={m.file.name}
                      className="inline-flex items-center gap-1.5 underline"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {m.file.name} ({Math.ceil(m.file.size / 1024)} KB)
                    </a>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap break-words">{m.text}</p>
                )}
              </div>
            </div>
          ))
        )}
        {peerTyping && (
          <div className="text-xs italic text-[var(--text-muted)]">
            Alguien está escribiendo...
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSendText}
        className="flex items-center gap-2 border-t border-[var(--border)] bg-[var(--surface-elevated)] p-3"
      >
        <label
          title="Adjuntar imagen o archivo cifrado"
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[var(--text-muted)] transition hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer ${
            uploadingFile ? "opacity-50 pointer-events-none" : ""
          }`}
        >
          <input
            key={fileInputKey}
            type="file"
            className="sr-only"
            disabled={uploadingFile}
            onChange={handleFileSelect}
          />
          {uploadingFile ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : (
            <Paperclip className="h-4 w-4" />
          )}
        </label>
        <input
          type="text"
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          placeholder={`Escribe como ${nickname}...`}
          className="h-10 flex-1 rounded-[10px] border border-[var(--border-input)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent)] focus:outline-none"
        />
        <Button type="submit" size="md" disabled={!draft.trim()}>
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Enviar</span>
        </Button>
      </form>

      {/* Report Modal */}
      {showReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_16px_40px_rgba(0,0,0,.45)]">
            <div className="mb-3 flex items-center gap-2">
              <Flag className="h-5 w-5 text-[var(--warning)]" />
              <h2 className="text-base font-bold">Reportar abuso al administrador</h2>
            </div>
            <p className="mb-4 text-xs text-[var(--text-muted)]">
              Si alguien te intimida o envía contenido inapropiado, envía este reporte para que el
              administrador cierre la sala o bloquee al infractor.
            </p>
            {reportSent ? (
              <div className="rounded-[10px] border border-emerald-500/30 bg-emerald-500/10 p-4 text-center text-sm text-[var(--success)]">
                Reporte enviado. El administrador lo revisará.
              </div>
            ) : (
              <form onSubmit={handleSubmitReport} className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="report-reason" className="text-xs font-medium">
                    Motivo
                  </label>
                  <select
                    id="report-reason"
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    className="h-10 rounded-[10px] border border-[var(--border-input)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="Acoso o intimidación">Acoso o intimidación</option>
                    <option value="Fotos o contenido inapropiado">
                      Fotos o contenido inapropiado
                    </option>
                    <option value="Spam o estafa">Spam o estafa</option>
                    <option value="Otro motivo grave">Otro motivo grave</option>
                  </select>
                </div>

                <label className="flex items-start gap-2 text-xs text-[var(--text-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeEvidence}
                    onChange={(e) => setIncludeEvidence(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>
                    Adjuntar los últimos mensajes descifrados como evidencia (solo visible para el
                    administrador en este reporte).
                  </span>
                </label>

                <div className="mt-2 flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowReportModal(false)}
                  >
                    Cancelar
                  </Button>
                  <Button type="submit" variant="danger" size="sm" loading={reportSending}>
                    Enviar reporte
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
