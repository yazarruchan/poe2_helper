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
  active_build?: string | null;
  target_guide?: string | null;
}

export interface BuildSkillGroup {
  index: number;
  label: string;
  slot: string;
  gems: string[];
}

export interface BuildSummary {
  build_name: string;
  class_name: string;
  ascendancy: string;
  level: number | null;
  main_skill: string;
  passive_count: number;
  stats: Record<string, number>;
  skill_groups: BuildSkillGroup[];
  equipped_slots: string[];
  updated_at?: string;
}

export interface BuildsResponse {
  builds: string[];
  pob_directory: string;
  active_build: string | null;
  target_guide: string | null;
  summary: BuildSummary | null;
  updated_at: string | null;
}

export interface ActiveBuildResponse {
  active_build: string | null;
  target_guide: string | null;
  summary: BuildSummary | null;
  updated_at: string | null;
}

export type AnalyzeBuildMode = "audit" | "passives" | "guide";

export interface AnalyzeBuildResponse {
  mode: AnalyzeBuildMode;
  active_build: string;
  target_guide: string | null;
  model: string;
  response: string;
}

export interface CoachResult {
  mode: AnalyzeBuildMode;
  active_build: string;
  target_guide: string | null;
  model: string;
  response: string;
  timestamp: string;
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
  active_build?: string | null;
  target_guide?: string | null;
  summary?: BuildSummary | null;
}

export interface SSEBuildChangedEvent {
  active_build: string | null;
  target_guide: string | null;
  summary: BuildSummary | null;
  updated_at: string | null;
}

export interface SSEItemEvent {
  id: string;
  timestamp: string;
  source: "hotkey" | "poll" | string;
  active_build?: string | null;
  matched_slots?: string[];
  item: ParsedPoE2Item;
}

export interface SSEAnalysisEvent {
  id: string;
  timestamp: string;
  source: "hotkey" | "poll" | string;
  model: string;
  active_build?: string | null;
  matched_slots?: string[];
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
  active_build?: string | null;
  matched_slots?: string[];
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
export type ActiveTab = "item" | "chat" | "coach";
