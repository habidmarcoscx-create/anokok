import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Ban,
  BarChart3,
  CheckCircle,
  Eye,
  Flag,
  Lock,
  MessageSquare,
  RefreshCw,
  ShieldOff,
  Trash2,
  Users,
} from "lucide-react";
import { Badge, Button, PasswordInput } from "../components/ui";

interface DailyStatRow {
  day: string;
  page_views: number;
  rooms_created: number;
  secrets_created: number;
  rooms_unlocked: number;
  messages_sent: number;
}

interface StatsResponse {
  keyProtected: boolean;
  uptimeSeconds: number;
  activeRooms: number;
  onlineUsers: number;
  today: DailyStatRow;
  totals: Omit<DailyStatRow, "day">;
  daily: DailyStatRow[];
}

interface ReportItem {
  id: string;
  room_id: string;
  reason: string;
  evidence_json: string | null;
  reporter_ip: string | null;
  room_ips_json: string | null;
  status: "open" | "resolved";
  created_at: number;
}

interface BannedIpItem {
  ip: string;
  reason: string;
  expires_at: number | null;
  created_at: number;
}

export function StatsPage({ onGoHome }: { onGoHome: () => void }) {
  const [adminKey, setAdminKey] = useState(() => sessionStorage.getItem("cifrachat:admin_key") || "");
  const [needsKey, setNeedsKey] = useState(false);
  const [data, setData] = useState<StatsResponse | null>(null);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [bannedIps, setBannedIps] = useState<BannedIpItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function fetchStats(keyToTry: string) {
    setLoading(true);
    setError("");
    try {
      const headers: Record<string, string> = keyToTry ? { "x-admin-key": keyToTry } : {};
      const [res, modRes] = await Promise.all([
        fetch("/api/stats", { headers }),
        fetch("/api/admin/moderation", { headers }),
      ]);
      const json = await res.json();
      if (res.status === 401) {
        setNeedsKey(true);
        setData(null);
        if (keyToTry) setError(json.error || "Clave incorrecta.");
        return;
      }
      if (!res.ok) throw new Error(json.error || "Error al cargar estadísticas");
      if (keyToTry) sessionStorage.setItem("cifrachat:admin_key", keyToTry);
      setNeedsKey(false);
      setData(json);
      if (modRes.ok) {
        const modJson = await modRes.json();
        setReports(modJson.reports || []);
        setBannedIps(modJson.bannedIps || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de conexión");
    } finally {
      setLoading(false);
    }
  }

  async function adminAction(url: string, method: string, body?: unknown) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (adminKey) headers["x-admin-key"] = adminKey;
    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) {
      await fetchStats(adminKey);
    }
  }

  useEffect(() => {
    fetchStats(adminKey);
  }, []);

  function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    fetchStats(adminKey);
  }

  if (loading && !data && !needsKey) {
    return (
      <div className="mx-auto mt-12 w-full max-w-md rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
        <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
        <p className="mt-3 text-sm text-[var(--text-muted)]">Cargando estadísticas anónimas...</p>
      </div>
    );
  }

  if (needsKey) {
    return (
      <div className="mx-auto mt-8 w-full max-w-md rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="mb-4 flex items-center gap-2">
          <Lock className="h-5 w-5 text-[var(--accent)]" />
          <h1 className="text-lg font-bold">Panel de estadísticas</h1>
        </div>
        <p className="mb-4 text-sm text-[var(--text-muted)]">
          Ingresa tu <code className="font-mono text-xs">ADMIN_KEY</code> para ver los contadores
          anónimos del servicio.
        </p>
        <form onSubmit={handleUnlock} className="flex flex-col gap-3">
          <PasswordInput
            label="Clave de administrador"
            value={adminKey}
            onChange={(e) => setAdminKey(e.target.value)}
            autoFocus
          />
          {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" className="flex-1">
              Entrar
            </Button>
            <Button type="button" variant="secondary" onClick={onGoHome}>
              Volver
            </Button>
          </div>
        </form>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button type="button" variant="secondary" size="sm" onClick={onGoHome}>
            <ArrowLeft className="h-4 w-4" />
            Inicio
          </Button>
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold">
              <BarChart3 className="h-5 w-5 text-[var(--accent)]" />
              Estadísticas anónimas
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              Solo contadores agregados por día · Sin IPs, sin cookies, sin rastreo
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!data.keyProtected && (
            <Badge tone="warning">Sin ADMIN_KEY (configúrala en Render para proteger)</Badge>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => fetchStats(adminKey)}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Actualizar
          </Button>
        </div>
      </div>

      {/* Live Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Conectados ahora</span>
            <Users className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{data.onlineUsers}</p>
        </div>
        <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Salas activas</span>
            <Activity className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{data.activeRooms}</p>
        </div>
        <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Visitas hoy</span>
            <Eye className="h-4 w-4 text-[var(--success)]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{data.today.page_views}</p>
        </div>
        <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Mensajes hoy</span>
            <MessageSquare className="h-4 w-4 text-[var(--warning)]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{data.today.messages_sent}</p>
        </div>
      </div>

      {/* Totals */}
      <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="mb-3 text-sm font-bold">Totales acumulados</h2>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          <div>
            <span className="text-xs text-[var(--text-muted)]">Visitas totales</span>
            <p className="text-lg font-bold">{data.totals.page_views}</p>
          </div>
          <div>
            <span className="text-xs text-[var(--text-muted)]">Salas creadas</span>
            <p className="text-lg font-bold">{data.totals.rooms_created}</p>
          </div>
          <div>
            <span className="text-xs text-[var(--text-muted)]">Secretos creados</span>
            <p className="text-lg font-bold">{data.totals.secrets_created}</p>
          </div>
          <div>
            <span className="text-xs text-[var(--text-muted)]">Accesos desbloqueados</span>
            <p className="text-lg font-bold">{data.totals.rooms_unlocked}</p>
          </div>
          <div>
            <span className="text-xs text-[var(--text-muted)]">Mensajes cifrados</span>
            <p className="text-lg font-bold">{data.totals.messages_sent}</p>
          </div>
        </div>
      </div>

      {/* Daily table */}
      <div className="overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--surface)]">
        <div className="border-b border-[var(--border)] px-5 py-3">
          <h2 className="text-sm font-bold">Últimos días (UTC)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-elevated)] text-xs text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5">Fecha</th>
                <th className="px-4 py-2.5">Visitas</th>
                <th className="px-4 py-2.5">Salas</th>
                <th className="px-4 py-2.5">Secretos</th>
                <th className="px-4 py-2.5">Accesos</th>
                <th className="px-4 py-2.5">Mensajes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {data.daily.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                    Aún no hay actividad registrada.
                  </td>
                </tr>
              ) : (
                data.daily.map((row) => (
                  <tr key={row.day} className="hover:bg-[var(--surface-elevated)]/40">
                    <td className="px-4 py-2.5 font-mono text-xs">{row.day}</td>
                    <td className="px-4 py-2.5">{row.page_views}</td>
                    <td className="px-4 py-2.5">{row.rooms_created}</td>
                    <td className="px-4 py-2.5">{row.secrets_created}</td>
                    <td className="px-4 py-2.5">{row.rooms_unlocked}</td>
                    <td className="px-4 py-2.5">{row.messages_sent}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Moderation & Reports */}
      <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Flag className="h-4 w-4 text-[var(--warning)]" />
            Reportes de abuso ({reports.filter((r) => r.status === "open").length} pendientes)
          </h2>
        </div>

        {reports.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No hay reportes registrados.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {reports.map((rep) => {
              const roomIpsList: string[] = rep.room_ips_json ? JSON.parse(rep.room_ips_json) : [];
              const evidenceList: Array<{ sender: string; text: string; createdAt: number }> =
                rep.evidence_json ? JSON.parse(rep.evidence_json) : [];
              return (
                <div
                  key={rep.id}
                  className="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={rep.status === "open" ? "danger" : "neutral"}>
                        {rep.status === "open" ? "Pendiente" : "Resuelto"}
                      </Badge>
                      <span className="text-sm font-semibold">{rep.reason}</span>
                      <code className="font-mono text-xs text-[var(--text-muted)]">
                        /r/{rep.room_id}
                      </code>
                    </div>
                    <span className="text-xs text-[var(--text-muted)]">
                      {new Date(rep.created_at).toLocaleString("es-ES")}
                    </span>
                  </div>

                  {evidenceList.length > 0 && (
                    <div className="mt-3 max-h-40 overflow-y-auto rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs space-y-1">
                      {evidenceList.map((m, idx) => (
                        <div key={idx}>
                          <span className="font-semibold text-[var(--accent)]">{m.sender}: </span>
                          <span className="text-[var(--text)]">{m.text}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {roomIpsList.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-[var(--text-muted)]">IPs en la sala:</span>
                      {roomIpsList.map((ip) => (
                        <div
                          key={ip}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs"
                        >
                          <code className="font-mono">{ip}</code>
                          <button
                            type="button"
                            onClick={() =>
                              adminAction("/api/admin/ban", "POST", {
                                ip,
                                reason: rep.reason,
                                hours: 24,
                              })
                            }
                            className="text-[var(--warning)] hover:underline cursor-pointer"
                          >
                            Ban 24h
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              adminAction("/api/admin/ban", "POST", {
                                ip,
                                reason: rep.reason,
                              })
                            }
                            className="text-[var(--danger)] hover:underline cursor-pointer"
                          >
                            Ban perm.
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        adminAction(`/api/admin/rooms/${encodeURIComponent(rep.room_id)}`, "DELETE")
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Destruir sala
                    </Button>
                    {rep.status === "open" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          adminAction(
                            `/api/admin/reports/${encodeURIComponent(rep.id)}/resolve`,
                            "POST"
                          )
                        }
                      >
                        <CheckCircle className="h-3.5 w-3.5" />
                        Marcar resuelto
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Banned IPs */}
      <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
          <Ban className="h-4 w-4 text-[var(--danger)]" />
          IPs bloqueadas ({bannedIps.length})
        </h2>
        {bannedIps.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No hay IPs bloqueadas.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {bannedIps.map((b) => (
              <div
                key={b.ip}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <code className="font-mono text-sm">{b.ip}</code>
                  <span className="text-[var(--text-muted)]">· {b.reason}</span>
                  <Badge tone="neutral">
                    {b.expires_at
                      ? `Hasta ${new Date(b.expires_at).toLocaleString("es-ES")}`
                      : "Permanente"}
                  </Badge>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => adminAction("/api/admin/ban", "DELETE", { ip: b.ip })}
                >
                  <ShieldOff className="h-3.5 w-3.5" />
                  Desbloquear
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
