import {
  API_BASE,
  type ActiveBuildResponse,
  type AnalyzeBuildMode,
  type AnalyzeBuildResponse,
  type AskResponse,
  type BuildsResponse,
  type HealthResponse,
  type ModelSwitchResponse,
} from "./types";

async function parseError(resp: Response): Promise<string> {
  try {
    const data = (await resp.json()) as { detail?: string };
    if (data?.detail) return data.detail;
  } catch {
    // ignore JSON parse failure
  }
  return `HTTP ${resp.status} ${resp.statusText}`;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const resp = await fetch(`${API_BASE}/health`);
  if (!resp.ok) throw new Error(await parseError(resp));
  return (await resp.json()) as HealthResponse;
}

export async function askAssistant(
  prompt: string,
  model?: string,
): Promise<AskResponse> {
  const body: { prompt: string; model?: string } = { prompt };
  if (model) body.model = model;

  const resp = await fetch(`${API_BASE}/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(await parseError(resp));
  return (await resp.json()) as AskResponse;
}

export async function switchModel(model: string): Promise<ModelSwitchResponse> {
  const resp = await fetch(`${API_BASE}/model`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  if (!resp.ok) throw new Error(await parseError(resp));
  return (await resp.json()) as ModelSwitchResponse;
}

export async function fetchBuilds(): Promise<BuildsResponse> {
  const resp = await fetch(`${API_BASE}/builds`);
  if (!resp.ok) throw new Error(await parseError(resp));
  return (await resp.json()) as BuildsResponse;
}

export async function updateActiveBuild(payload: {
  active_build?: string | null;
  target_guide?: string | null;
}): Promise<ActiveBuildResponse> {
  const resp = await fetch(`${API_BASE}/active-build`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw new Error(await parseError(resp));
  return (await resp.json()) as ActiveBuildResponse;
}

export async function analyzeBuild(
  mode: AnalyzeBuildMode,
  model?: string,
): Promise<AnalyzeBuildResponse> {
  const body: { mode: AnalyzeBuildMode; model?: string } = { mode };
  if (model) body.model = model;

  const resp = await fetch(`${API_BASE}/analyze-build`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(await parseError(resp));
  return (await resp.json()) as AnalyzeBuildResponse;
}

export function formatCompactNumber(val?: number): string {
  if (val === undefined || Number.isNaN(val)) return "—";
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  return Math.round(val).toLocaleString();
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getRarityTheme(rarity: string): {
  title: string;
  border: string;
  headerBg: string;
  badge: string;
} {
  const r = rarity.toLowerCase();
  if (r.includes("unique")) {
    return {
      title: "text-[#e38641]",
      border: "border-[#af6025]/70",
      headerBg: "bg-gradient-to-r from-[#3a1f0e]/85 via-[#261409]/70 to-transparent",
      badge: "border-[#af6025]/60 bg-[#af6025]/15 text-[#f0a569]",
    };
  }
  if (r.includes("rare")) {
    return {
      title: "text-[#f2d06b]",
      border: "border-[#c8a45c]/65",
      headerBg: "bg-gradient-to-r from-[#352a12]/85 via-[#231b0b]/70 to-transparent",
      badge: "border-[#c8a45c]/55 bg-[#c8a45c]/15 text-[#f2d88f]",
    };
  }
  if (r.includes("magic")) {
    return {
      title: "text-[#8e9aff]",
      border: "border-[#6370d6]/65",
      headerBg: "bg-gradient-to-r from-[#171b3d]/85 via-[#10132b]/70 to-transparent",
      badge: "border-[#6370d6]/55 bg-[#6370d6]/15 text-[#b1baff]",
    };
  }
  if (r.includes("gem")) {
    return {
      title: "text-[#3cd1c8]",
      border: "border-[#1ba29b]/65",
      headerBg: "bg-gradient-to-r from-[#0e2d2b]/85 via-[#091e1c]/70 to-transparent",
      badge: "border-[#1ba29b]/55 bg-[#1ba29b]/15 text-[#6ce2db]",
    };
  }
  if (r.includes("currency")) {
    return {
      title: "text-[#d2c39d]",
      border: "border-[#aa9e82]/60",
      headerBg: "bg-gradient-to-r from-[#2c271c]/85 via-[#1d1912]/70 to-transparent",
      badge: "border-[#aa9e82]/50 bg-[#aa9e82]/15 text-[#dfd2b0]",
    };
  }
  return {
    title: "text-[#dedad2]",
    border: "border-[#7a746a]/50",
    headerBg: "bg-gradient-to-r from-[#22201d]/85 via-[#171513]/70 to-transparent",
    badge: "border-[#7a746a]/45 bg-[#7a746a]/15 text-[#d4cfc6]",
  };
}

export function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export function shortModelLabel(model: string): string {
  if (model.includes("qwen3.8")) return "Pro · 3.8";
  if (model.includes("qwen2.5")) return "Fast · 2.5";
  return model;
}
