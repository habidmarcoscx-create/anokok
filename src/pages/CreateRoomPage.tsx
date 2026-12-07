import React, { useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Flame,
  KeyRound,
  MessageSquareLock,
  ShieldCheck,
  Timer,
  Trash2,
  Zap,
} from "lucide-react";
import { Badge, Button, Input, PasswordInput } from "../components/ui";
import { createRoomApi, type RoomKind } from "../lib/api";
import {
  deriveRoomSecrets,
  encryptText,
  generateRandomPassword,
  generateSalt,
} from "../lib/crypto";
import { getRecentRooms, removeRecentRoom, saveRecentRoom } from "../lib/history";

export interface CreatedRoomResult {
  id: string;
  kind: RoomKind;
  password: string;
  creatorToken: string;
  expiresAt: number;
  maxViews: number | null;
}

export function CreateRoomPage({
  onCreated,
}: {
  onCreated: (res: CreatedRoomResult) => void;
}) {
  const [kind, setKind] = useState<RoomKind>("chat");
  const [title, setTitle] = useState("");
  const [secretMessage, setSecretMessage] = useState("");
  const [password, setPassword] = useState("");
  const [expiresInMinutes, setExpiresInMinutes] = useState<number>(60);
  const [maxViews, setMaxViews] = useState<string>("");
  const [customSlug, setCustomSlug] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [recentRooms, setRecentRooms] = useState(() => getRecentRooms());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password.trim().length < 4) {
      setError("Ingresa una contraseña de al menos 4 caracteres.");
      return;
    }

    if (kind === "secret" && secretMessage.trim().length === 0) {
      setError("Escribe el mensaje secreto que deseas cifrar.");
      return;
    }

    setLoading(true);
    try {
      const salt = generateSalt();
      const { encryptionKey, authVerifier } = await deriveRoomSecrets(password, salt);

      let encryptedTitle: string | null = null;
      let titleIv: string | null = null;
      if (title.trim()) {
        const encTitle = await encryptText(encryptionKey, title.trim());
        encryptedTitle = encTitle.ciphertext;
        titleIv = encTitle.iv;
      }

      let initialMessage = undefined;
      if (kind === "secret") {
        const encBody = await encryptText(encryptionKey, secretMessage);
        const encSender = await encryptText(encryptionKey, "Anónimo");
        initialMessage = {
          ciphertext: encBody.ciphertext,
          iv: encBody.iv,
          senderCipher: encSender.ciphertext,
          senderIv: encSender.iv,
        };
      }

      const parsedViews =
        kind === "secret"
          ? maxViews.trim()
            ? Number(maxViews)
            : 1
          : maxViews.trim()
          ? Number(maxViews)
          : null;

      const created = await createRoomApi({
        kind,
        salt,
        authVerifier,
        expiresInMinutes,
        maxViews: parsedViews,
        customSlug: customSlug.trim() || undefined,
        encryptedTitle,
        titleIv,
        initialMessage,
      });

      sessionStorage.setItem(`creator:${created.id}`, created.creatorToken);
      saveRecentRoom({
        id: created.id,
        kind,
        expiresAt: created.expiresAt,
        createdAt: Date.now(),
      });
      setRecentRooms(getRecentRooms());

      onCreated({
        id: created.id,
        kind,
        password,
        creatorToken: created.creatorToken,
        expiresAt: created.expiresAt,
        maxViews: parsedViews,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ocurrió un error al crear.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <section className="text-center">
        <div className="mx-auto mb-3 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-[var(--accent)]">
          <ShieldCheck className="h-3.5 w-3.5" />
          Cifrado E2EE en tu navegador · Cero registro
        </div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Chat anónimo y mensajes secretos
        </h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Crea una sala en tiempo real o un mensaje que se autodestruye al leerse. Todo se cifra
          antes de salir de tu dispositivo.
        </p>
      </section>

      <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_8px_24px_rgba(0,0,0,.25)] sm:p-6">
        {/* Mode Switcher */}
        <div className="mb-5 grid grid-cols-2 gap-2 rounded-[10px] bg-[var(--bg)] p-1">
          <button
            type="button"
            onClick={() => {
              setKind("chat");
              setError("");
            }}
            className={`flex items-center justify-center gap-2 rounded-[8px] py-2.5 text-sm font-semibold transition cursor-pointer ${
              kind === "chat"
                ? "bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            <MessageSquareLock className="h-4 w-4 text-[var(--accent)]" />
            Sala de Chat
          </button>
          <button
            type="button"
            onClick={() => {
              setKind("secret");
              setError("");
            }}
            className={`flex items-center justify-center gap-2 rounded-[8px] py-2.5 text-sm font-semibold transition cursor-pointer ${
              kind === "secret"
                ? "bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            <Flame className="h-4 w-4 text-[var(--warning)]" />
            Mensaje Secreto
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {kind === "chat" ? (
            <Input
              label="Nombre de la sala (opcional, cifrado)"
              placeholder="Ej. Reunión privada, Feedback anónimo..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
            />
          ) : (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="secret-msg"
                className="text-sm font-medium text-[var(--text)]"
              >
                Tu mensaje secreto
              </label>
              <textarea
                id="secret-msg"
                rows={4}
                placeholder="Escribe aquí contraseñas, notas privadas o mensajes que se autodestruirán al abrirse..."
                value={secretMessage}
                onChange={(e) => setSecretMessage(e.target.value)}
                className="w-full rounded-[10px] border border-[var(--border-input)] bg-[var(--bg)] p-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

          <PasswordInput
            label="Contraseña de acceso"
            placeholder="Mínimo 4 caracteres"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onGenerate={() => setPassword(generateRandomPassword(14))}
            hint="Comparte esta contraseña por otro medio distinto al enlace."
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="ttl-select"
                className="text-sm font-medium text-[var(--text)]"
              >
                Expiración automática
              </label>
              <select
                id="ttl-select"
                value={expiresInMinutes}
                onChange={(e) => setExpiresInMinutes(Number(e.target.value))}
                className="h-11 rounded-[10px] border border-[var(--border-input)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value={15}>15 minutos</option>
                <option value={60}>1 hora</option>
                <option value={360}>6 horas</option>
                <option value={1440}>24 horas</option>
                <option value={10080}>7 días</option>
              </select>
            </div>

            <Input
              label={
                kind === "secret"
                  ? "Límite de lecturas (1 = autodestruir)"
                  : "Límite de accesos (opcional)"
              }
              type="number"
              min={1}
              max={10000}
              placeholder={kind === "secret" ? "1 (autodestrucción)" : "Ilimitado"}
              value={maxViews}
              onChange={(e) => setMaxViews(e.target.value)}
            />
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((s) => !s)}
              className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            >
              {showAdvanced ? "− Ocultar opciones avanzadas" : "+ Enlace personalizado"}
            </button>
            {showAdvanced && (
              <div className="mt-3">
                <Input
                  label="Alias del enlace (opcional)"
                  placeholder="mi-sala-privada"
                  value={customSlug}
                  onChange={(e) => setCustomSlug(e.target.value)}
                  hint="4 a 32 caracteres: letras, números, guiones o guion bajo."
                />
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[10px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-[var(--danger)]"
            >
              {error}
            </div>
          )}

          <Button type="submit" size="lg" loading={loading} className="mt-1 w-full">
            {kind === "chat" ? "Crear sala anónima cifrada" : "Crear mensaje secreto"}
          </Button>
        </form>
      </div>

      {/* Trust / Features Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/60 p-4">
          <KeyRound className="mb-2 h-4 w-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">Zero-Knowledge</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            La clave AES-256 se deriva en tu navegador y nunca viaja al servidor.
          </p>
        </div>
        <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/60 p-4">
          <Zap className="mb-2 h-4 w-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">Sin límites</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Mensajes ilimitados en tiempo real por WebSocket y archivos cifrados.
          </p>
        </div>
        <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/60 p-4">
          <Timer className="mb-2 h-4 w-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">Autodestrucción</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Expiración automática por tiempo, lecturas o botón de borrado inmediato.
          </p>
        </div>
      </div>

      {/* Recent Rooms in this browser */}
      {recentRooms.length > 0 && (
        <section className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold">Tus salas recientes en este navegador</h2>
            <span className="text-xs text-[var(--text-muted)]">
              Solo guardadas localmente
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {recentRooms.map((r) => {
              const url = `${window.location.origin}/r/${encodeURIComponent(r.id)}`;
              return (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <Badge tone={r.kind === "chat" ? "accent" : "warning"}>
                      {r.kind === "chat" ? "Chat" : "Secreto"}
                    </Badge>
                    <code className="font-mono text-xs text-[var(--text)]">/r/{r.id}</code>
                    <span className="text-xs text-[var(--text-muted)]">
                      · Expira{" "}
                      {new Date(r.expiresAt).toLocaleTimeString("es-ES", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await navigator.clipboard.writeText(url);
                        setCopiedId(r.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                    >
                      {copiedId === r.id ? (
                        <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === r.id ? "Copiado" : "Link"}
                    </Button>
                    <a
                      href={`/r/${encodeURIComponent(r.id)}`}
                      className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--on-accent)] hover:brightness-110"
                    >
                      Abrir
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      title="Quitar de tu historial local"
                      onClick={() => {
                        removeRecentRoom(r.id);
                        setRecentRooms(getRecentRooms());
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
