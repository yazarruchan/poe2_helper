import {
  EyeOff,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  Shield,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  FAST_MODEL,
  PRIMARY_MODEL,
  type BuildSummary,
  type ConnectionStatus,
} from "../types";

interface HeaderProps {
  connectionStatus: ConnectionStatus;
  defaultLeague: string;
  activeModel: string;
  switchingModel: boolean;
  onToggleModel: () => void;
  clickThrough: boolean;
  onToggleClickThrough: () => void;
  onHide: () => void;
  availableBuilds: string[];
  activeBuild: string | null;
  buildSummary: BuildSummary | null;
  buildBusy: boolean;
  onSelectBuild: (buildName: string | null) => void;
  onRefreshBuilds: () => void;
}

export function Header({
  connectionStatus,
  defaultLeague,
  activeModel,
  switchingModel,
  onToggleModel,
  clickThrough,
  onToggleClickThrough,
  onHide,
  availableBuilds,
  activeBuild,
  buildSummary,
  buildBusy,
  onSelectBuild,
  onRefreshBuilds,
}: HeaderProps) {
  const isFast = activeModel === FAST_MODEL;
  const statusColor =
    connectionStatus === "connected"
      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
      : connectionStatus === "connecting"
        ? "bg-amber-400 animate-pulse"
        : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]";
  const statusLabel =
    connectionStatus === "connected"
      ? `Connected · ${defaultLeague}`
      : connectionStatus === "connecting"
        ? "Connecting to 127.0.0.1:8765..."
        : "Backend offline (retry active)";

  const charChip = buildSummary
    ? [
        buildSummary.level ? `Lv.${buildSummary.level}` : "",
        buildSummary.ascendancy || buildSummary.class_name || "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  return (
    <header className="border-b border-[#c8a45c]/28 bg-gradient-to-b from-[#231911]/92 to-[#140f0b]/88 shrink-0">
      {/* Row 1: Draggable title bar */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between gap-2 px-3 py-2 cursor-grab active:cursor-grabbing"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 min-w-0"
          title={statusLabel}
        >
          <div
            data-tauri-drag-region
            className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#c8a45c]/55 bg-[#120d09] shadow-[inset_0_0_8px_rgba(200,164,92,0.2)]"
          >
            <span
              data-tauri-drag-region
              className="h-2.5 w-2.5 rotate-45 border border-[#e8c56b] bg-[#af6025]/80"
            />
            <span
              className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-[#0c0a09] ${statusColor}`}
            />
          </div>
          <div data-tauri-drag-region className="flex flex-col leading-none min-w-0">
            <span
              data-tauri-drag-region
              className="font-poe text-[13px] font-semibold text-[#f0d38c] truncate"
            >
              PoE2 Helper
            </span>
            <span
              data-tauri-drag-region
              className="mt-0.5 text-[9.5px] uppercase tracking-[0.12em] text-[#a99a82] truncate"
            >
              {connectionStatus === "connected" ? defaultLeague : statusLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleModel}
            disabled={switchingModel}
            title={`Switch Ollama model (active: ${activeModel})\nClick to switch to ${isFast ? PRIMARY_MODEL : FAST_MODEL}`}
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition cursor-pointer disabled:opacity-60 ${
              isFast
                ? "border-sky-500/45 bg-sky-500/12 text-sky-200 hover:bg-sky-500/20"
                : "border-[#c8a45c]/45 bg-[#c8a45c]/12 text-[#f2d88f] hover:bg-[#c8a45c]/22"
            }`}
          >
            {switchingModel ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : isFast ? (
              <Zap className="h-3 w-3" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            <span>{isFast ? "2.5 Fast" : "3.8 Pro"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleClickThrough}
            title={
              clickThrough
                ? "Unlock interaction (Alt+X)"
                : "Enable Click-Through / Lock mode (Alt+X)"
            }
            className={`flex h-7 w-7 items-center justify-center rounded-md border transition cursor-pointer ${
              clickThrough
                ? "border-amber-500/70 bg-amber-500/20 text-amber-200"
                : "border-[#c8a45c]/25 bg-black/25 text-[#c9bca6] hover:border-[#c8a45c]/55 hover:text-[#f2d88f]"
            }`}
          >
            {clickThrough ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <LockOpen className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onHide}
            title="Hide overlay (Alt+D)"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[#c8a45c]/25 bg-black/25 text-[#c9bca6] transition cursor-pointer hover:border-rose-400/50 hover:bg-rose-500/15 hover:text-rose-200"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Compact Active Build Selector */}
      <div className="flex items-center gap-1.5 border-t border-[#c8a45c]/16 bg-black/25 px-3 py-1.5">
        <Shield
          className={`h-3.5 w-3.5 shrink-0 ${
            activeBuild ? "text-[#e8c56b]" : "text-[#7d705c]"
          }`}
        />
        <select
          value={activeBuild ?? ""}
          onChange={(e) => onSelectBuild(e.target.value || null)}
          disabled={buildBusy}
          aria-label="Active PoB2 build"
          className="min-w-0 flex-1 rounded border border-[#c8a45c]/25 bg-[#120e0b] px-2 py-0.5 text-[11px] text-[#e6dfd3] focus:border-[#e8c56b]/65 focus:outline-none disabled:opacity-60 cursor-pointer"
        >
          <option value="">No active build (market only)</option>
          {availableBuilds.map((name) => (
            <option key={name} value={name}>
              {name.replace(/\.xml$/i, "")}
            </option>
          ))}
          {activeBuild && !availableBuilds.includes(activeBuild) && (
            <option value={activeBuild}>
              {activeBuild.replace(/\.xml$/i, "")} (missing)
            </option>
          )}
        </select>

        {charChip && (
          <span className="hidden sm:inline-flex shrink-0 rounded border border-[#c8a45c]/28 bg-[#c8a45c]/10 px-1.5 py-0.5 text-[9.5px] font-medium text-[#f2d88f]">
            {charChip}
          </span>
        )}

        <button
          type="button"
          onClick={onRefreshBuilds}
          disabled={buildBusy}
          title="Refresh PoB2 builds list & active snapshot"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#c8a45c]/25 bg-black/30 text-[#c9bca6] transition hover:border-[#c8a45c]/55 hover:text-[#f2d88f] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${buildBusy ? "animate-spin" : ""}`} />
        </button>
      </div>
    </header>
  );
}
