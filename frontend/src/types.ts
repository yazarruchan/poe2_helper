export const API_BASE = "http://127.0.0.1:8765";
export const PRIMARY_MODEL = "qwen3.8:latest";
export const FAST_MODEL = "qwen2.5:14b";

export interface ParsedPoE2Item {
  item_class: string;
  rarity: string;
  name: string;
  base_type: string;
  item_level: number | null;
  quality: string | null;
  sockets: string | null;
  implicit_mods: string[];
  explicit_mods: string[];
  corrupted: boolean;
  raw_text: string;
}

export interface HealthResponse {
  status: string;
  active_model: string;
  primary_model: string;
  fast_model: string;
  ollama_base_url: string;
  connected_mcp_servers: string[];
  tool_count: number;
  default_league: string;
}

export interface AskResponse {
  response: string;
  model: string;
  intent: string;
}

export interface ModelSwitchResponse {
  active_model: string;
  previous_model: string;
}

export interface SSEConnectedEvent {
  timestamp: string;
  active_model: string;
  connected_mcp_servers: string[];
  default_league: string;
}

export interface SSEItemEvent {
  id: string;
  timestamp: string;
  source: "hotkey" | "poll" | string;
  item: ParsedPoE2Item;
}

export interface SSEAnalysisEvent {
  id: string;
  timestamp: string;
  source: "hotkey" | "poll" | string;
  model: string;
  item: ParsedPoE2Item;
  analysis: string;
}

export interface SSEModelChangedEvent {
  timestamp: string;
  active_model: string;
  previous_model: string;
}

export interface SSEErrorEvent {
  id: string;
  timestamp: string;
  source?: string;
  item_name: string;
  error: string;
}

export interface ItemEntry {
  id: string;
  timestamp: string;
  source: string;
  item: ParsedPoE2Item;
  status: "analyzing" | "done" | "error";
  model?: string;
  analysis?: string;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error";
  content: string;
  timestamp: string;
  model?: string;
  intent?: string;
}

export type ConnectionStatus = "connecting" | "connected" | "disconnected";
export type ActiveTab = "item" | "chat";
