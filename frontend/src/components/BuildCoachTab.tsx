import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  GitCompare,
  Loader2,
  Shield,
  Sparkles,
  Stethoscope,
  X,
} from "lucide-react";
import {
  formatCompactNumber,
  formatShortTime,
  shortModelLabel,
} from "../api";
import {
  type AnalyzeBuildMode,
  type BuildSummary,
  type CoachResult,
} from "../types";
import { MarkdownView } from "./MarkdownView";

interface BuildCoachTabProps {
  availableBuilds: string[];
  activeBuild: string | null;
  targetGuide: string | null;
  buildSummary: BuildSummary | null;
  buildBusy: boolean;
  activeModel: string;
  coachResults: Partial<Record<AnalyzeBuildMode, CoachResult>>;
  coachLoadingMode: AnalyzeBuildMode | null;
  coachError: string | null;
  onSaveTargetGuide: (guide: string | null) => Promise<void>;
  onRunCoach: (mode: AnalyzeBuildMode) => Promise<void>;
}

const MODE_LABELS: Record<AnalyzeBuildMode, string> = {
  audit: "Mistakes & Opportunities",
  passives: "Next Passive Points",
  guide: "Guide Comparison",
};

export function BuildCoachTab({
  availableBuilds,
  activeBuild,
  targetGuide,
  buildSummary,
  buildBusy,
  activeModel,
  coachResults,
  coachLoadingMode,
  coachError,
  onSaveTargetGuide,
  onRunCoach,
}: BuildCoachTabProps) {
  const [guideOpen, setGuideOpen] = useState(Boolean(targetGuide));
  const [guideDraft, setGuideDraft] = useState(targetGuide ?? "");
  const [selectedMode, setSelectedMode] = useState<AnalyzeBuildMode>("audit");

  useEffect(() => {
    setGuideDraft(targetGuide ?? "");
  }, [targetGuide]);

  const handleRun = async (mode: AnalyzeBuildMode) => {
    setSelectedMode(mode);
    await onRunCoach(mode);
  };

  const handleSaveGuide = async () => {
    const cleaned = guideDraft.trim() || null;
    await onSaveTargetGuide(cleaned);
  };

  const currentResult =
    coachResults[selectedMode] ??
    coachResults.audit ??
    coachResults.passives ??
    coachResults.guide ??
    null;

  if (!activeBuild) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-5 py-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[#c8a45c]/35 bg-[#c8a45c]/8">
          <Shield className="h-6 w-6 text-[#e8c56b]" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-poe text-base font-semibold text-[#f0d38c]">
            Select Your Build
          </h2>
          <p className="text-xs leading-relaxed text-[#b9ab94]">
            Choose a Path of Building 2 <code>.xml</code> character from the
            header dropdown above to unlock organic build audits, next passive
            recommendations, and upgrade verdicts on copied items.
          </p>
        </div>
        <p className="text-[10.5px] text-[#9b8d75]">
          No guide required — works completely standalone.
        </p>
      </div>
    );
  }

  const stats = buildSummary?.stats ?? {};
  const resChipClass = (val: number | undefined, isChaos = false) => {
    if (val === undefined) return "border-[#c8a45c]/20 bg-black/35 text-[#bfb39f]";
    if (isChaos) {
      return val < 0
        ? "border-rose-500/45 bg-rose-500/12 text-rose-200"
        : val >= 50
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          : "border-amber-500/40 bg-amber-500/10 text-amber-200";
    }
    return val < 75
      ? "border-rose-500/50 bg-rose-500/14 text-rose-200"
      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200";
  };

  const identity = [
    buildSummary?.level ? `Lv.${buildSummary.level}` : "",
    buildSummary?.ascendancy || buildSummary?.class_name || "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="poe-scroll flex h-full flex-col gap-2.5 overflow-y-auto p-3">
      {/* Active Character Summary Card */}
      <section className="rounded-lg border border-[#c8a45c]/32 bg-[#120e0b]/90 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 shrink-0 text-[#e8c56b]" />
              <h2 className="font-poe text-sm font-semibold text-[#f2d88f] truncate">
                {activeBuild.replace(/\.xml$/i, "")}
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#bfb39f]">
              {identity && <span>{identity}</span>}
              {buildSummary?.main_skill && (
                <>
                  {identity && <span className="text-[#6f624e]">·</span>}
                  <span className="text-[#e8c56b]">{buildSummary.main_skill}</span>
                </>
              )}
              {buildSummary && buildSummary.passive_count > 0 && (
                <>
                  <span className="text-[#6f624e]">·</span>
                  <span>{buildSummary.passive_count} passives</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Stat chips */}
        {Object.keys(stats).length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
            {stats.combined_dps !== undefined && (
              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-200">
                DPS {formatCompactNumber(stats.combined_dps)}
              </span>
            )}
            {stats.total_ehp !== undefined && (
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-sky-200">
                EHP {formatCompactNumber(stats.total_ehp)}
              </span>
            )}
            {stats.life !== undefined && (
              <span className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-200">
                Life {formatCompactNumber(stats.life)}
              </span>
            )}
            {stats.energy_shield !== undefined && stats.energy_shield > 0 && (
              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-200">
                ES {formatCompactNumber(stats.energy_shield)}
              </span>
            )}
            {stats.fire_res !== undefined && (
              <span className={`rounded border px-1.5 py-0.5 ${resChipClass(stats.fire_res)}`}>
                Fire {Math.round(stats.fire_res)}%
              </span>
            )}
            {stats.cold_res !== undefined && (
              <span className={`rounded border px-1.5 py-0.5 ${resChipClass(stats.cold_res)}`}>
                Cold {Math.round(stats.cold_res)}%
              </span>
            )}
            {stats.lightning_res !== undefined && (
              <span className={`rounded border px-1.5 py-0.5 ${resChipClass(stats.lightning_res)}`}>
                Light {Math.round(stats.lightning_res)}%
              </span>
            )}
            {stats.chaos_res !== undefined && (
              <span className={`rounded border px-1.5 py-0.5 ${resChipClass(stats.chaos_res, true)}`}>
                Chaos {Math.round(stats.chaos_res)}%
              </span>
            )}
          </div>
        )}

        {/* Standalone Coach Action Buttons (zero guide required) */}
        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={coachLoadingMode !== null}
            onClick={() => void handleRun("audit")}
            className="flex items-center justify-center gap-1.5 rounded-md border border-[#c8a45c]/45 bg-[#c8a45c]/14 px-2 py-2 text-[11px] font-medium text-[#f2d88f] transition hover:bg-[#c8a45c]/24 disabled:opacity-50 cursor-pointer"
          >
            {coachLoadingMode === "audit" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            ) : (
              <Stethoscope className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">Find Mistakes</span>
          </button>

          <button
            type="button"
            disabled={coachLoadingMode !== null}
            onClick={() => void handleRun("passives")}
            className="flex items-center justify-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/12 px-2 py-2 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/22 disabled:opacity-50 cursor-pointer"
          >
            {coachLoadingMode === "passives" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            ) : (
              <Compass className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">Next Passives</span>
          </button>
        </div>
      </section>

      {/* Optional Guide Comparison Collapsible */}
      <section className="rounded-lg border border-[#c8a45c]/22 bg-black/30">
        <button
          type="button"
          onClick={() => setGuideOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-medium text-[#d4cab8] hover:text-[#f2d88f] cursor-pointer"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <GitCompare className="h-3.5 w-3.5 shrink-0 text-[#c8a45c]" />
            <span className="truncate">Optional: Compare with a Guide</span>
            {targetGuide && (
              <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] text-emerald-300 shrink-0">
                Set
              </span>
            )}
          </div>
          {guideOpen ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          )}
        </button>

        {guideOpen && (
          <div className="space-y-2 border-t border-[#c8a45c]/16 px-3 py-2.5">
            {availableBuilds.length > 0 && (
              <select
                value={
                  availableBuilds.includes(guideDraft) ? guideDraft : ""
                }
                onChange={(e) => setGuideDraft(e.target.value)}
                className="w-full rounded border border-[#c8a45c]/25 bg-[#120e0b] px-2 py-1 text-[11px] text-[#e6dfd3] focus:border-[#e8c56b]/65 focus:outline-none cursor-pointer"
              >
                <option value="">Pick a guide .xml file...</option>
                {availableBuilds
                  .filter((b) => b !== activeBuild)
                  .map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
              </select>
            )}

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={guideDraft}
                onChange={(e) => setGuideDraft(e.target.value)}
                placeholder="Or paste pobb.in link / PoB2 share code"
                className="min-w-0 flex-1 rounded border border-[#c8a45c]/25 bg-[#120e0b] px-2 py-1 text-[11px] text-[#e6dfd3] placeholder:text-[#7a6d59] focus:border-[#e8c56b]/65 focus:outline-none selectable"
              />
              {guideDraft && (
                <button
                  type="button"
                  onClick={() => {
                    setGuideDraft("");
                    void onSaveTargetGuide(null);
                  }}
                  title="Clear guide"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#c8a45c]/20 text-[#a99a82] hover:border-rose-400/50 hover:text-rose-200 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={buildBusy || guideDraft.trim() === (targetGuide ?? "")}
                onClick={() => void handleSaveGuide()}
                className="rounded border border-[#c8a45c]/30 bg-black/35 px-2.5 py-1 text-[10.5px] font-medium text-[#d9caa9] transition hover:border-[#c8a45c]/60 hover:text-[#f2d88f] disabled:opacity-40 cursor-pointer"
              >
                Save Guide
              </button>

              <button
                type="button"
                disabled={coachLoadingMode !== null || !targetGuide}
                onClick={() => void handleRun("guide")}
                className="flex flex-1 items-center justify-center gap-1.5 rounded border border-[#af6025]/55 bg-[#af6025]/20 px-2.5 py-1 text-[10.5px] font-medium text-[#f2b580] transition hover:bg-[#af6025]/32 disabled:opacity-40 cursor-pointer"
              >
                {coachLoadingMode === "guide" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <GitCompare className="h-3 w-3" />
                )}
                <span>Compare vs Guide</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Error banner */}
      {coachError && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-xs text-rose-200 selectable">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{coachError}</span>
        </div>
      )}

      {/* Loading state */}
      {coachLoadingMode && (
        <section className="rounded-lg border border-[#c8a45c]/28 bg-[#120e0b]/85 p-3">
          <div className="flex items-center gap-2 text-xs text-[#e8c56b]">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            <span>
              Running {MODE_LABELS[coachLoadingMode]} via PoB2 &amp;{" "}
              {shortModelLabel(activeModel)}...
            </span>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="poe-shimmer h-3 w-11/12 rounded" />
            <div className="poe-shimmer h-3 w-4/5 rounded" />
            <div className="poe-shimmer h-3 w-3/5 rounded" />
          </div>
        </section>
      )}

      {/* Cached Coach Output */}
      {!coachLoadingMode && currentResult && (
        <section className="rounded-lg border border-[#c8a45c]/28 bg-[#120e0b]/90 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 border-b border-[#c8a45c]/18 pb-1.5">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#e8c56b]" />
              <span className="font-poe text-xs font-semibold text-[#e8c56b]">
                {MODE_LABELS[currentResult.mode]}
              </span>
            </div>
            <div className="flex items-center gap-1 text-[9.5px] text-[#a99a82]">
              <span className="rounded border border-[#c8a45c]/25 bg-black/35 px-1.5 py-0.5 text-[#d9caa9]">
                {shortModelLabel(currentResult.model)}
              </span>
              <span className="flex items-center gap-0.5">
                <Clock className="h-2.5 w-2.5" />
                {formatShortTime(currentResult.timestamp)}
              </span>
            </div>
          </div>

          {/* Switch between cached modes if multiple exist */}
          {Object.keys(coachResults).length > 1 && (
            <div className="mb-2 flex flex-wrap gap-1">
              {(["audit", "passives", "guide"] as AnalyzeBuildMode[])
                .filter((m) => coachResults[m])
                .map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedMode(m)}
                    className={`rounded border px-1.5 py-0.5 text-[10px] transition cursor-pointer ${
                      currentResult.mode === m
                        ? "border-[#e8c56b]/60 bg-[#c8a45c]/18 text-[#f2d88f]"
                        : "border-[#c8a45c]/18 bg-black/30 text-[#9f917a] hover:text-[#e6dfd3]"
                    }`}
                  >
                    {MODE_LABELS[m]}
                  </button>
                ))}
            </div>
          )}

          <MarkdownView content={currentResult.response} />
        </section>
      )}
    </div>
  );
}
