import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Lock, MessageSquare, ScrollText, Shield } from "lucide-react";
import {
  analyzeBuild,
  askAssistant,
  isTauriRuntime,
  switchModel,
} from "./api";
import { BuildCoachTab } from "./components/BuildCoachTab";
import { ChatTab } from "./components/ChatTab";
import { Header } from "./components/Header";
import { LiveItemTab } from "./components/LiveItemTab";
import { useBackendEvents } from "./hooks/useBackendEvents";
import {
  FAST_MODEL,
  PRIMARY_MODEL,
  type ActiveTab,
  type AnalyzeBuildMode,
  type ChatMessage,
  type CoachResult,
} from "./types";

const CHAT_STORAGE_KEY = "poe2_helper_chat_messages_v1";
const COACH_STORAGE_KEY = "poe2_helper_coach_results_v1";

function loadPersistedMessages(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

function loadPersistedCoachResults(): Partial<Record<AnalyzeBuildMode, CoachResult>> {
  try {
    const raw = window.localStorage.getItem(COACH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Partial<Record<AnalyzeBuildMode, CoachResult>>)
      : {};
  } catch {
    return {};
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("item");
  const [unreadItem, setUnreadItem] = useState(false);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [clickThrough, setClickThrough] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [statusError, setStatusError] = useState<string | null>(null);

  // Persisted Assistant Chat state (survives tab switches, Alt+D toggles, and reloads)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(
    loadPersistedMessages,
  );
  const [chatLoading, setChatLoading] = useState(false);

  // Persisted Build Coach results per mode
  const [coachResults, setCoachResults] = useState<
    Partial<Record<AnalyzeBuildMode, CoachResult>>
  >(loadPersistedCoachResults);
  const [coachLoadingMode, setCoachLoadingMode] =
    useState<AnalyzeBuildMode | null>(null);
  const [coachError, setCoachError] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        CHAT_STORAGE_KEY,
        JSON.stringify(chatMessages),
      );
    } catch {
      // Ignore storage errors
    }
  }, [chatMessages]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        COACH_STORAGE_KEY,
        JSON.stringify(coachResults),
      );
    } catch {
      // Ignore storage errors
    }
  }, [coachResults]);

  const handleNewItem = useCallback(() => {
    setActiveTab((tab) => {
      if (tab !== "item") setUnreadItem(true);
      return tab;
    });
  }, []);

  const {
    connectionStatus,
    activeModel,
    setActiveModel,
    defaultLeague,
    mcpServers,
    toolCount,
    items,
    selectedItemId,
    setSelectedItemId,
    removeItem,
    clearItems,
    availableBuilds,
    activeBuild,
    targetGuide,
    buildSummary,
    buildBusy,
    refreshBuilds,
    selectActiveBuild,
    saveTargetGuide,
  } = useBackendEvents(handleNewItem);

  // Sync click-through state from Rust global hotkey (Alt+X)
  useEffect(() => {
    if (!isTauriRuntime()) return;

    let unlisten: (() => void) | null = null;
    void invoke<boolean>("get_click_through")
      .then((val) => setClickThrough(val))
      .catch(() => {});

    void listen<boolean>("overlay:click-through", (event) => {
      setClickThrough(event.payload);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, []);

  const showTempError = (err: unknown, fallback: string) => {
    setStatusError(err instanceof Error ? err.message : fallback);
    window.setTimeout(() => setStatusError(null), 4000);
  };

  const handleSendMessage = useCallback(
    async (prompt: string) => {
      const trimmed = prompt.trim();
      if (!trimmed || chatLoading) return;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: trimmed,
        timestamp: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, userMsg]);
      setChatLoading(true);

      try {
        const resp = await askAssistant(trimmed, activeModel);
        const botMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: resp.response,
          timestamp: new Date().toISOString(),
          model: resp.model,
          intent: resp.intent,
        };
        setChatMessages((prev) => [...prev, botMsg]);
      } catch (err) {
        const errMsg: ChatMessage = {
          id: `e-${Date.now()}`,
          role: "error",
          content:
            err instanceof Error
              ? err.message
              : "Failed to reach PoE2 Helper backend.",
          timestamp: new Date().toISOString(),
        };
        setChatMessages((prev) => [...prev, errMsg]);
      } finally {
        setChatLoading(false);
      }
    },
    [activeModel, chatLoading],
  );

  const handleClearMessages = useCallback(() => {
    setChatMessages([]);
    try {
      window.localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleRunCoach = useCallback(
    async (mode: AnalyzeBuildMode) => {
      if (coachLoadingMode) return;
      setCoachLoadingMode(mode);
      setCoachError(null);
      try {
        const resp = await analyzeBuild(mode, activeModel);
        setCoachResults((prev) => ({
          ...prev,
          [mode]: {
            mode: resp.mode,
            active_build: resp.active_build,
            target_guide: resp.target_guide,
            model: resp.model,
            response: resp.response,
            timestamp: new Date().toISOString(),
          },
        }));
      } catch (err) {
        setCoachError(
          err instanceof Error ? err.message : "Failed to run Build Coach.",
        );
      } finally {
        setCoachLoadingMode(null);
      }
    },
    [activeModel, coachLoadingMode],
  );

  const handleToggleModel = async () => {
    if (switchingModel) return;
    const target = activeModel === FAST_MODEL ? PRIMARY_MODEL : FAST_MODEL;
    setSwitchingModel(true);
    setStatusError(null);
    try {
      const resp = await switchModel(target);
      setActiveModel(resp.active_model);
    } catch (err) {
      showTempError(err, "Failed to switch model");
    } finally {
      setSwitchingModel(false);
    }
  };

  const handleSelectBuild = (buildName: string | null) => {
    void selectActiveBuild(buildName).catch((err) =>
      showTempError(err, "Failed to update active build"),
    );
  };

  const handleRefreshBuilds = () => {
    void refreshBuilds().catch((err) =>
      showTempError(err, "Failed to refresh builds"),
    );
  };

  const handleSaveTargetGuide = async (guide: string | null) => {
    try {
      await saveTargetGuide(guide);
    } catch (err) {
      showTempError(err, "Failed to save target guide");
    }
  };

  const handleToggleClickThrough = async () => {
    const next = !clickThrough;
    if (!isTauriRuntime()) {
      setClickThrough(next);
      return;
    }
    try {
      const applied = await invoke<boolean>("set_click_through", {
        enabled: next,
      });
      setClickThrough(applied);
    } catch (err) {
      showTempError(err, "Failed to toggle click-through");
    }
  };

  const handleHide = async () => {
    if (!isTauriRuntime()) return;
    try {
      await invoke("hide_overlay");
    } catch {
      // ignore outside Tauri
    }
  };

  const handleAskFollowUp = (prompt: string) => {
    setDraftPrompt(prompt);
    setActiveTab("chat");
  };

  const openTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    if (tab === "item") setUnreadItem(false);
  };

  return (
    <div className="h-screen w-screen p-1.5">
      <div
        className={`poe-panel flex h-full w-full flex-col overflow-hidden rounded-xl backdrop-blur-md transition-colors ${
          clickThrough ? "poe-panel-locked" : ""
        }`}
      >
        {/* Draggable Title Bar, Controls & Active Build Selector */}
        <Header
          connectionStatus={connectionStatus}
          defaultLeague={defaultLeague}
          activeModel={activeModel}
          switchingModel={switchingModel}
          onToggleModel={() => void handleToggleModel()}
          clickThrough={clickThrough}
          onToggleClickThrough={() => void handleToggleClickThrough()}
          onHide={() => void handleHide()}
          availableBuilds={availableBuilds}
          activeBuild={activeBuild}
          buildSummary={buildSummary}
          buildBusy={buildBusy}
          onSelectBuild={handleSelectBuild}
          onRefreshBuilds={handleRefreshBuilds}
        />

        {/* Click-Through Lock Banner */}
        {clickThrough && (
          <div className="flex items-center justify-center gap-1.5 border-b border-amber-500/40 bg-amber-500/16 px-2.5 py-1 text-[10.5px] font-medium text-amber-200">
            <Lock className="h-3 w-3" />
            <span>
              Click-Through Active — press{" "}
              <kbd className="rounded border border-amber-400/50 bg-black/35 px-1 font-mono text-[10px]">
                Alt+X
              </kbd>{" "}
              to unlock
            </span>
          </div>
        )}

        {/* Inline Error Toast */}
        {statusError && (
          <div className="border-b border-rose-500/35 bg-rose-500/15 px-3 py-1 text-[10.5px] text-rose-200">
            {statusError}
          </div>
        )}

        {/* Tab Bar */}
        <nav className="grid grid-cols-3 border-b border-[#c8a45c]/22 bg-black/30 px-1.5 pt-1.5 shrink-0">
          <button
            type="button"
            onClick={() => openTab("item")}
            className={`relative flex items-center justify-center gap-1 rounded-t-md border-b-2 px-2 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
              activeTab === "item"
                ? "border-[#e8c56b] bg-[#c8a45c]/10 text-[#f2d88f]"
                : "border-transparent text-[#9f917a] hover:text-[#dfd4be]"
            }`}
          >
            <ScrollText className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Live Item</span>
            {unreadItem && (
              <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)] shrink-0" />
            )}
          </button>

          <button
            type="button"
            onClick={() => openTab("coach")}
            className={`flex items-center justify-center gap-1 rounded-t-md border-b-2 px-2 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
              activeTab === "coach"
                ? "border-[#e8c56b] bg-[#c8a45c]/10 text-[#f2d88f]"
                : "border-transparent text-[#9f917a] hover:text-[#dfd4be]"
            }`}
          >
            <Shield className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Build Coach</span>
          </button>

          <button
            type="button"
            onClick={() => openTab("chat")}
            className={`flex items-center justify-center gap-1 rounded-t-md border-b-2 px-2 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
              activeTab === "chat"
                ? "border-[#e8c56b] bg-[#c8a45c]/10 text-[#f2d88f]"
                : "border-transparent text-[#9f917a] hover:text-[#dfd4be]"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Chat</span>
          </button>
        </nav>

        {/* Active Tab Content */}
        <main className="min-h-0 flex-1 overflow-hidden">
          {activeTab === "item" ? (
            <LiveItemTab
              connectionStatus={connectionStatus}
              mcpServers={mcpServers}
              items={items}
              selectedItemId={selectedItemId}
              onSelectItem={setSelectedItemId}
              onRemoveItem={removeItem}
              onClearItems={clearItems}
              onAskFollowUp={handleAskFollowUp}
            />
          ) : activeTab === "coach" ? (
            <BuildCoachTab
              availableBuilds={availableBuilds}
              activeBuild={activeBuild}
              targetGuide={targetGuide}
              buildSummary={buildSummary}
              buildBusy={buildBusy}
              activeModel={activeModel}
              coachResults={coachResults}
              coachLoadingMode={coachLoadingMode}
              coachError={coachError}
              onSaveTargetGuide={handleSaveTargetGuide}
              onRunCoach={handleRunCoach}
            />
          ) : (
            <ChatTab
              activeModel={activeModel}
              messages={chatMessages}
              loading={chatLoading}
              onSendMessage={handleSendMessage}
              onClearMessages={handleClearMessages}
              draftPrompt={draftPrompt}
              onDraftConsumed={() => setDraftPrompt("")}
            />
          )}
        </main>

        {/* Compact Status Footer */}
        <footer className="flex items-center justify-between border-t border-[#c8a45c]/18 bg-black/45 px-3 py-1 text-[9.5px] text-[#9b8d75] shrink-0">
          <div className="flex items-center gap-2 truncate">
            <span>
              MCP:{" "}
              <span className="text-[#d9caa9]">
                {mcpServers.length > 0 ? mcpServers.length : 0}
              </span>
              {toolCount > 0 && (
                <span className="text-[#8d7f68]"> ({toolCount} tools)</span>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[9px] text-[#b4a489]">
            <span>Ctrl+C Copy</span>
            <span>·</span>
            <span>Alt+D Toggle</span>
            <span>·</span>
            <span>Alt+X Lock</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
