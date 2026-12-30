import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { formatShortTime, shortModelLabel } from "../api";
import { type ChatMessage } from "../types";
import { MarkdownView } from "./MarkdownView";

interface ChatTabProps {
  activeModel: string;
  messages: ChatMessage[];
  loading: boolean;
  onSendMessage: (prompt: string) => Promise<void>;
  onClearMessages: () => void;
  draftPrompt: string;
  onDraftConsumed: () => void;
}

const SUGGESTIONS = [
  "Divine Orb fiyatı kaç Exalted?",
  "Build DPS ve EHP durumumu kontrol et",
  "Shark Fin quest item nerede teslim edilir?",
];

export function ChatTab({
  activeModel,
  messages,
  loading,
  onSendMessage,
  onClearMessages,
  draftPrompt,
  onDraftConsumed,
}: ChatTabProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (draftPrompt) {
      setInput(draftPrompt);
      onDraftConsumed();
      textareaRef.current?.focus();
    }
  }, [draftPrompt, onDraftConsumed]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const submitPrompt = async (text?: string) => {
    const prompt = (text ?? input).trim();
    if (!prompt || loading) return;
    if (text === undefined) setInput("");
    await onSendMessage(prompt);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden p-3">
      {/* Header strip when messages exist */}
      {messages.length > 0 && (
        <div className="mb-2 flex items-center justify-between border-b border-[#c8a45c]/15 pb-1.5 shrink-0">
          <span className="text-[10.5px] text-[#a99a82]">
            {messages.length} message{messages.length === 1 ? "" : "s"} ·{" "}
            <span className="text-[#d9caa9]">{shortModelLabel(activeModel)}</span>
          </span>
          <button
            type="button"
            onClick={onClearMessages}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[#a99a82] transition hover:bg-rose-500/15 hover:text-rose-200 cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        </div>
      )}

      {/* Messages area */}
      <div className="poe-scroll flex-1 space-y-2.5 overflow-y-auto pr-0.5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-2 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#c8a45c]/35 bg-[#c8a45c]/8">
              <Sparkles className="h-5 w-5 text-[#e8c56b]" />
            </div>
            <div className="space-y-1">
              <h2 className="font-poe text-sm font-semibold text-[#f0d38c]">
                Ask the Oracle
              </h2>
              <p className="text-[11.5px] text-[#b9ab94]">
                Query live market prices, PoB2 builds, quests, NPCs, or boss mechanics.
              </p>
            </div>
            <div className="flex w-full flex-col gap-1.5">
              {SUGGESTIONS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitPrompt(prompt)}
                  className="rounded-md border border-[#c8a45c]/25 bg-black/30 px-3 py-2 text-left text-[11.5px] text-[#d6cab6] transition hover:border-[#c8a45c]/55 hover:bg-[#c8a45c]/10 hover:text-[#f2d88f] cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-lg rounded-tr-sm border border-[#c8a45c]/38 bg-[#2a1f14]/90 px-3 py-2 text-xs text-[#f2e8d5] selectable">
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                    <div className="mt-1 text-right text-[9px] text-[#a99a82]">
                      {formatShortTime(msg.timestamp)}
                    </div>
                  </div>
                </div>
              );
            }

            if (msg.role === "error") {
              return (
                <div
                  key={msg.id}
                  className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-xs text-rose-200 selectable"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{msg.content}</span>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                className="rounded-lg rounded-tl-sm border border-[#c8a45c]/25 bg-[#120e0b]/90 px-3 py-2.5"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[9.5px] text-[#a99a82]">
                  <span className="font-poe font-semibold text-[#e8c56b]">
                    Assistant
                  </span>
                  <div className="flex items-center gap-1">
                    {msg.intent && (
                      <span className="rounded border border-[#c8a45c]/20 bg-black/35 px-1.5 py-0.5 uppercase">
                        {msg.intent}
                      </span>
                    )}
                    {msg.model && (
                      <span className="rounded border border-[#c8a45c]/25 bg-black/35 px-1.5 py-0.5 text-[#d9caa9]">
                        {shortModelLabel(msg.model)}
                      </span>
                    )}
                  </div>
                </div>
                <MarkdownView content={msg.content} />
              </div>
            );
          })
        )}

        {loading && (
          <div className="rounded-lg border border-[#c8a45c]/25 bg-[#120e0b]/85 px-3 py-2.5">
            <div className="flex items-center gap-2 text-xs text-[#e8c56b]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Consulting MCP tools &amp; {shortModelLabel(activeModel)}...</span>
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="poe-shimmer h-2.5 w-10/12 rounded" />
              <div className="poe-shimmer h-2.5 w-2/3 rounded" />
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Input composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitPrompt();
        }}
        className="mt-2.5 flex items-end gap-1.5 rounded-lg border border-[#c8a45c]/32 bg-black/45 p-1.5 focus-within:border-[#e8c56b]/70 shrink-0"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submitPrompt();
            }
          }}
          placeholder="Ask about prices, builds, quests... (Enter to send)"
          className="poe-scroll max-h-24 min-h-[32px] flex-1 resize-none bg-transparent px-2 py-1.5 text-xs text-[#efe7d8] placeholder:text-[#867963] focus:outline-none selectable"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#c8a45c]/45 bg-[#c8a45c]/18 text-[#f2d88f] transition hover:bg-[#c8a45c]/30 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          title="Send message"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
        </button>
      </form>
    </div>
  );
}
