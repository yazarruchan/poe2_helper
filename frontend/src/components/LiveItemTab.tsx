import { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Keyboard,
  Loader2,
  MessageSquarePlus,
  Shield,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import {
  formatShortTime,
  getRarityTheme,
  shortModelLabel,
} from "../api";
import { type ConnectionStatus, type ItemEntry } from "../types";
import { MarkdownView } from "./MarkdownView";

interface LiveItemTabProps {
  connectionStatus: ConnectionStatus;
  mcpServers: string[];
  items: ItemEntry[];
  selectedItemId: string | null;
  onSelectItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onClearItems: () => void;
  onAskFollowUp: (prompt: string) => void;
}

export function LiveItemTab({
  connectionStatus,
  mcpServers,
  items,
  selectedItemId,
  onSelectItem,
  onRemoveItem,
  onClearItems,
  onAskFollowUp,
}: LiveItemTabProps) {
  const [modsExpanded, setModsExpanded] = useState(true);

  const activeEntry =
    items.find((entry) => entry.id === selectedItemId) ?? items[0] ?? null;

  if (!activeEntry) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-5 py-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[#c8a45c]/35 bg-[#c8a45c]/8 shadow-[0_0_24px_rgba(200,164,92,0.12)]">
          <Keyboard className="h-6 w-6 text-[#e8c56b]" />
        </div>

        <div className="space-y-1.5">
          <h2 className="font-poe text-base font-semibold text-[#f0d38c]">
            Waiting for Item Copy
          </h2>
          <p className="text-xs leading-relaxed text-[#b9ab94]">
            Hover over any item in Path of Exile 2 and press{" "}
            <kbd className="rounded border border-[#c8a45c]/45 bg-black/40 px-1.5 py-0.5 font-mono text-[10.5px] text-[#f2d88f]">
              Ctrl+C
            </kbd>{" "}
            to stream instant modifier breakdown &amp; live market valuation.
          </p>
        </div>

        {connectionStatus === "disconnected" ? (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>
              Backend offline at <code>127.0.0.1:8765</code>. Start{" "}
              <code>backend/server.py</code> — overlay reconnects automatically.
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap justify-center gap-1.5">
            {mcpServers.length > 0 ? (
              mcpServers.map((srv) => (
                <span
                  key={srv}
                  className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
                >
                  {srv}
                </span>
              ))
            ) : (
              <span className="rounded border border-[#c8a45c]/25 bg-black/30 px-2 py-0.5 text-[10px] text-[#a99a82]">
                SSE listening on /events
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  const { item } = activeEntry;
  const rarity = getRarityTheme(item.rarity);
  const showBaseType =
    item.base_type && item.base_type.toLowerCase() !== item.name.toLowerCase();
  const hasMods =
    item.implicit_mods.length > 0 || item.explicit_mods.length > 0;

  return (
    <div className="flex h-full flex-col gap-2.5 overflow-hidden p-3">
      {/* Dismissible item pills selector + Clear all */}
      {items.length > 0 && (
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="poe-scroll flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1">
            {items.map((entry) => {
              const rt = getRarityTheme(entry.item.rarity);
              const selected = entry.id === activeEntry.id;
              return (
                <div
                  key={entry.id}
                  className={`flex shrink-0 items-center rounded border text-[10.5px] transition ${
                    selected
                      ? `${rt.badge} font-semibold`
                      : "border-[#c8a45c]/20 bg-black/30 text-[#aba08d] hover:border-[#c8a45c]/45 hover:text-[#e6dfd3]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectItem(entry.id)}
                    className="flex items-center gap-1 py-0.5 pl-2 pr-1 cursor-pointer"
                    title={entry.item.name}
                  >
                    {entry.status === "analyzing" && (
                      <Loader2 className="h-2.5 w-2.5 animate-spin shrink-0" />
                    )}
                    <span className="max-w-[110px] truncate">{entry.item.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveItem(entry.id);
                    }}
                    title={`Close ${entry.item.name}`}
                    aria-label={`Remove ${entry.item.name}`}
                    className="flex h-full items-center rounded-r px-1 py-0.5 text-current/60 transition hover:bg-black/30 hover:text-rose-300 cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onClearItems}
            title="Clear all items"
            className="mb-1 flex shrink-0 items-center gap-1 rounded border border-[#c8a45c]/20 bg-black/30 px-1.5 py-0.5 text-[10px] text-[#a99a82] transition hover:border-rose-500/45 hover:bg-rose-500/15 hover:text-rose-200 cursor-pointer"
          >
            <Trash2 className="h-2.5 w-2.5" />
            <span>Clear</span>
          </button>
        </div>
      )}

      {/* Main scrollable body */}
      <div className="poe-scroll flex-1 space-y-2.5 overflow-y-auto pr-0.5">
        {/* Item Card */}
        <section
          className={`overflow-hidden rounded-lg border bg-[#0e0b09]/85 ${rarity.border}`}
        >
          <div
            className={`flex items-start justify-between gap-2 border-b border-[#c8a45c]/20 px-3 py-2 ${rarity.headerBg}`}
          >
            <div className="min-w-0">
              <div className={`font-poe text-sm font-semibold leading-tight ${rarity.title}`}>
                {item.name}
              </div>
              {showBaseType && (
                <div className="mt-0.5 text-[11px] text-[#d4cab8]">
                  {item.base_type}
                </div>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className={`rounded border px-1.5 py-0.5 ${rarity.badge}`}>
                  {item.rarity}
                </span>
                <span className="rounded border border-[#c8a45c]/20 bg-black/35 px-1.5 py-0.5 text-[#bfb39f]">
                  {item.item_class}
                </span>
                {item.item_level !== null && (
                  <span className="rounded border border-[#c8a45c]/20 bg-black/35 px-1.5 py-0.5 text-[#bfb39f]">
                    iLvl {item.item_level}
                  </span>
                )}
                {item.quality && (
                  <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-sky-200">
                    Q {item.quality}
                  </span>
                )}
                {item.sockets && (
                  <span className="rounded border border-[#c8a45c]/20 bg-black/35 px-1.5 py-0.5 text-[#bfb39f]">
                    Sockets {item.sockets}
                  </span>
                )}
                {item.corrupted && (
                  <span className="rounded border border-rose-500/50 bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-300">
                    Corrupted
                  </span>
                )}
              </div>
            </div>

            {hasMods && (
              <button
                type="button"
                onClick={() => setModsExpanded((v) => !v)}
                className="shrink-0 rounded p-1 text-[#b7aa92] hover:bg-white/5 hover:text-[#f0d38c] cursor-pointer"
                title={modsExpanded ? "Collapse modifiers" : "Expand modifiers"}
              >
                {modsExpanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            )}
          </div>

          {hasMods && modsExpanded && (
            <div className="space-y-1.5 px-3 py-2 text-[11.5px] selectable">
              {item.implicit_mods.length > 0 && (
                <div className="space-y-0.5">
                  {item.implicit_mods.map((mod, idx) => (
                    <div key={`imp-${idx}`} className="text-[#99a9ff]">
                      {mod}
                    </div>
                  ))}
                </div>
              )}
              {item.implicit_mods.length > 0 && item.explicit_mods.length > 0 && (
                <div className="border-t border-[#c8a45c]/18" />
              )}
              {item.explicit_mods.length > 0 && (
                <div className="space-y-0.5">
                  {item.explicit_mods.map((mod, idx) => (
                    <div key={`exp-${idx}`} className="text-[#c5ceff]">
                      {mod}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* AI Analysis Panel */}
        <section className="rounded-lg border border-[#c8a45c]/28 bg-[#120e0b]/85 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#c8a45c]/18 pb-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#e8c56b]" />
              <span className="font-poe text-xs font-semibold text-[#e8c56b] shrink-0">
                AI Analysis
              </span>
              {activeEntry.active_build && (
                <span
                  title={
                    activeEntry.matched_slots?.length
                      ? `Compared vs ${activeEntry.matched_slots.join(", ")}`
                      : `Evaluated for ${activeEntry.active_build}`
                  }
                  className="inline-flex min-w-0 items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/12 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-200"
                >
                  <Shield className="h-2.5 w-2.5 shrink-0" />
                  <span className="max-w-[100px] truncate">
                    {activeEntry.active_build.replace(/\.xml$/i, "")}
                  </span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[9.5px] text-[#a99a82]">
              {activeEntry.model && (
                <span className="rounded border border-[#c8a45c]/25 bg-black/35 px-1.5 py-0.5 text-[#d9caa9]">
                  {shortModelLabel(activeEntry.model)}
                </span>
              )}
              <span className="rounded border border-[#c8a45c]/18 bg-black/30 px-1.5 py-0.5 uppercase tracking-wide">
                {activeEntry.source}
              </span>
              <span className="flex items-center gap-0.5">
                <Clock className="h-2.5 w-2.5" />
                {formatShortTime(activeEntry.timestamp)}
              </span>
            </div>
          </div>

          {activeEntry.status === "analyzing" && (
            <div className="space-y-2.5 py-1">
              <div className="flex items-center gap-2 text-xs text-[#e8c56b]">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span>Evaluating modifiers &amp; checking live market prices...</span>
              </div>
              <div className="space-y-1.5">
                <div className="poe-shimmer h-3 w-11/12 rounded" />
                <div className="poe-shimmer h-3 w-4/5 rounded" />
                <div className="poe-shimmer h-3 w-2/3 rounded" />
              </div>
            </div>
          )}

          {activeEntry.status === "error" && (
            <div className="flex items-start gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="selectable">{activeEntry.error ?? "Analysis failed."}</div>
            </div>
          )}

          {activeEntry.status === "done" && activeEntry.analysis && (
            <>
              <MarkdownView content={activeEntry.analysis} />
              <div className="mt-3 flex justify-end border-t border-[#c8a45c]/15 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    onAskFollowUp(
                      `"${item.name}" (${item.rarity} ${item.base_type}) eşyası için crafting veya alternatif upgrade önerin var mı?`,
                    )
                  }
                  className="flex items-center gap-1 rounded border border-[#c8a45c]/30 bg-[#c8a45c]/10 px-2 py-1 text-[10.5px] font-medium text-[#e8c56b] transition hover:bg-[#c8a45c]/20 cursor-pointer"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  <span>Ask follow-up</span>
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
