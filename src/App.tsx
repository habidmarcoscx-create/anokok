import { useEffect, useState } from "react";
import { Shield } from "lucide-react";
import { CreateRoomPage, type CreatedRoomResult } from "./pages/CreateRoomPage";
import { RoomCreatedPage } from "./pages/RoomCreatedPage";
import { RoomPage } from "./pages/RoomPage";
import { StatsPage } from "./pages/StatsPage";

function getRoomIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/r\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [created, setCreated] = useState<CreatedRoomResult | null>(null);
  const [prefillPassword, setPrefillPassword] = useState<string | undefined>(undefined);

  useEffect(() => {
    const onPop = () => {
      setPathname(window.location.pathname);
      setCreated(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (window.location.pathname !== "/stats") {
      fetch("/api/metrics/visit", { method: "POST" }).catch(() => {});
    }
  }, []);

  function navigate(path: string) {
    window.history.pushState({}, "", path);
    setPathname(path);
  }

  function goHome() {
    setCreated(null);
    setPrefillPassword(undefined);
    navigate("/");
  }

  const isStats = pathname === "/stats";
  const roomId = getRoomIdFromPath(pathname);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* Header */}
      <header className="border-b border-[var(--border)] bg-[var(--surface)]/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4">
          <button
            type="button"
            onClick={goHome}
            className="flex items-center gap-2 text-base font-bold tracking-tight text-[var(--text)] cursor-pointer"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-emerald-500/15 text-[var(--accent)]">
              <Shield className="h-4 w-4" />
            </span>
            CifraChat
          </button>

          <span className="text-xs text-[var(--text-muted)]">
            E2EE · Sin cuentas · Gratis
          </span>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 py-6 sm:py-8">
        {isStats ? (
          <StatsPage onGoHome={goHome} />
        ) : roomId ? (
          <RoomPage
            roomId={roomId}
            prefillPassword={prefillPassword}
            onGoHome={goHome}
          />
        ) : created ? (
          <RoomCreatedPage
            created={created}
            onEnterRoom={() => {
              setPrefillPassword(created.password);
              navigate(`/r/${encodeURIComponent(created.id)}`);
              setCreated(null);
            }}
            onCreateAnother={goHome}
          />
        ) : (
          <CreateRoomPage onCreated={(res) => setCreated(res)} />
        )}
      </main>
    </div>
  );
}
