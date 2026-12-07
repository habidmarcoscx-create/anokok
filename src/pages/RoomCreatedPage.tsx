import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ArrowRight, CheckCircle2, QrCode, RotateCcw, ShieldAlert } from "lucide-react";
import { Badge, Button, CopyField } from "../components/ui";
import type { CreatedRoomResult } from "./CreateRoomPage";

export function RoomCreatedPage({
  created,
  onEnterRoom,
  onCreateAnother,
}: {
  created: CreatedRoomResult;
  onEnterRoom: () => void;
  onCreateAnother: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [showQr, setShowQr] = useState(false);

  const shareUrl = `${window.location.origin}/r/${created.id}`;

  useEffect(() => {
    QRCode.toDataURL(shareUrl, {
      width: 220,
      margin: 2,
      color: { dark: "#0b0f17", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [shareUrl]);

  const expiresDate = new Date(created.expiresAt).toLocaleString("es-ES", {
    dateStyle: "short",
    timeStyle: "short",
  });

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_8px_24px_rgba(0,0,0,.25)]">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[var(--success)]">
            <CheckCircle2 className="h-5 w-5" />
            <h1 className="text-lg font-bold text-[var(--text)]">
              {created.kind === "chat" ? "¡Sala anónima lista!" : "¡Mensaje secreto cifrado!"}
            </h1>
          </div>
          <Badge tone="accent">E2EE Activo</Badge>
        </div>

        <p className="mb-4 text-sm text-[var(--text-muted)]">
          Comparte el enlace con quienes quieras invitar. Para máxima seguridad, envía la
          contraseña por un canal separado.
        </p>

        <div className="flex flex-col gap-3">
          <CopyField label="Enlace para compartir" value={shareUrl} />
          <CopyField label="Contraseña de acceso" value={created.password} />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
          <Badge tone="neutral">Expira: {expiresDate}</Badge>
          {created.maxViews && (
            <Badge tone="warning">
              Máximo {created.maxViews} {created.maxViews === 1 ? "lectura" : "accesos"}
            </Badge>
          )}
        </div>

        {created.kind === "secret" && (
          <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-[var(--warning)]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Si entras ahora y el límite es 1 lectura, el mensaje se mostrará y se destruirá
              del servidor.
            </span>
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          {created.kind === "chat" && (
            <Button onClick={onEnterRoom} className="flex-1" size="lg">
              Entrar al chat ahora
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="lg"
            onClick={() => setShowQr((v) => !v)}
          >
            <QrCode className="h-4 w-4" />
            {showQr ? "Ocultar QR" : "Ver QR"}
          </Button>
          <Button type="button" variant="ghost" size="lg" onClick={onCreateAnother}>
            <RotateCcw className="h-4 w-4" />
            Crear otro
          </Button>
        </div>

        {showQr && qrDataUrl && (
          <div className="mt-5 flex flex-col items-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4">
            <img
              src={qrDataUrl}
              alt="Código QR de la sala"
              className="h-44 w-44 rounded-lg bg-white p-2"
            />
            <span className="text-xs text-[var(--text-muted)]">
              Escanea para abrir el enlace en otro dispositivo
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
