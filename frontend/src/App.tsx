import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Lock, MessageSquare, ScrollText } from "lucide-react";
import { askAssistant, isTauriRuntime, switchModel } from "./api";
import { ChatTab } from "./components/ChatTab";
import { Header } from "./components/Header";
import { LiveItemTab } from "./components/LiveItemTab";
import { useBackendEvents } from "./hooks/useBackendEvents";
import {
  FAST_MODEL,
  PRIMARY_MODEL,
  type ActiveTab,
  type ChatMessage,
} from "./types";

const CHAT_STORAGE_KEY = "poe2_helper_chat_messages_v1";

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

  useEffect(() => {
    try {
      window.localStorage.setItem(
        CHAT_STORAGE_KEY,
        JSON.stringify(chatMessages),
      );
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [chatMessages]);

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

  const handleToggleModel = async () => {
    if (switchingModel) return;
    const target = activeModel === FAST_MODEL ? PRIMARY_MODEL : FAST_MODEL;
    setSwitchingModel(true);
    setStatusError(null);
    try {
      const resp = await switchModel(target);
      setActiveModel(resp.active_model);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : "Failed to switch model",
      );
      window.setTimeout(() => setStatusError(null), 3500);
    } finally {
      setSwitchingModel(false);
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
      setStatusError(
        err instanceof Error ? err.message : "Failed to toggle click-through",
      );
      window.setTimeout(() => setStatusError(null), 3500);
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
        {/* Draggable Title Bar & Controls */}
        <Header
          connectionStatus={connectionStatus}
          defaultLeague={defaultLeague}
          activeModel={activeModel}
          switchingModel={switchingModel}
          onToggleModel={() => void handleToggleModel()}
          clickThrough={clickThrough}
          onToggleClickThrough={() => void handleToggleClickThrough()}
          onHide={() => void handleHide()}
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
        <nav className="grid grid-cols-2 border-b border-[#c8a45c]/22 bg-black/30 px-2 pt-1.5 shrink-0">
          <button
            type="button"
            onClick={() => openTab("item")}
            className={`relative flex items-center justify-center gap-1.5 rounded-t-md border-b-2 px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              activeTab === "item"
                ? "border-[#e8c56b] bg-[#c8a45c]/10 text-[#f2d88f]"
                : "border-transparent text-[#9f917a] hover:text-[#dfd4be]"
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span>Live Item</span>
            {unreadItem && (
              <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => openTab("chat")}
            className={`flex items-center justify-center gap-1.5 rounded-t-md border-b-2 px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              activeTab === "chat"
                ? "border-[#e8c56b] bg-[#c8a45c]/10 text-[#f2d88f]"
                : "border-transparent text-[#9f917a] hover:text-[#dfd4be]"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Assistant Chat</span>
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
