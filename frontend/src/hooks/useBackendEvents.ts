import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBuilds, fetchHealth, updateActiveBuild } from "../api";
import {
  API_BASE,
  PRIMARY_MODEL,
  type BuildSummary,
  type ConnectionStatus,
  type ItemEntry,
  type SSEAnalysisEvent,
  type SSEBuildChangedEvent,
  type SSEConnectedEvent,
  type SSEErrorEvent,
  type SSEItemEvent,
  type SSEModelChangedEvent,
} from "../types";

const MAX_ITEM_HISTORY = 10;

interface BackendEventsState {
  connectionStatus: ConnectionStatus;
  activeModel: string;
  setActiveModel: (model: string) => void;
  defaultLeague: string;
  mcpServers: string[];
  toolCount: number;
  items: ItemEntry[];
  selectedItemId: string | null;
  setSelectedItemId: (id: string | null) => void;
  removeItem: (id: string) => void;
  clearItems: () => void;
  availableBuilds: string[];
  activeBuild: string | null;
  targetGuide: string | null;
  buildSummary: BuildSummary | null;
  buildBusy: boolean;
  refreshBuilds: () => Promise<void>;
  selectActiveBuild: (buildName: string | null) => Promise<void>;
  saveTargetGuide: (guide: string | null) => Promise<void>;
}

export function useBackendEvents(onNewItem?: () => void): BackendEventsState {
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting");
  const [activeModel, setActiveModel] = useState<string>(PRIMARY_MODEL);
  const [defaultLeague, setDefaultLeague] = useState<string>(
    "Conquerors of Wraeclast",
  );
  const [mcpServers, setMcpServers] = useState<string[]>([]);
  const [toolCount, setToolCount] = useState<number>(0);
  const [items, setItems] = useState<ItemEntry[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const [availableBuilds, setAvailableBuilds] = useState<string[]>([]);
  const [activeBuild, setActiveBuild] = useState<string | null>(null);
  const [targetGuide, setTargetGuide] = useState<string | null>(null);
  const [buildSummary, setBuildSummary] = useState<BuildSummary | null>(null);
  const [buildBusy, setBuildBusy] = useState<boolean>(false);

  const onNewItemRef = useRef(onNewItem);
  onNewItemRef.current = onNewItem;

  useEffect(() => {
    let disposed = false;
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const loadMeta = async () => {
      try {
        const [health, buildsResp] = await Promise.all([
          fetchHealth(),
          fetchBuilds().catch(() => null),
        ]);
        if (disposed) return;
        setActiveModel(health.active_model);
        setDefaultLeague(health.default_league);
        setMcpServers(health.connected_mcp_servers);
        setToolCount(health.tool_count);
        if (buildsResp) {
          setAvailableBuilds(buildsResp.builds);
          setActiveBuild(buildsResp.active_build);
          setTargetGuide(buildsResp.target_guide);
          setBuildSummary(buildsResp.summary);
        }
      } catch {
        // Backend may still be booting; SSE reconnect loop will retry.
      }
    };

    const connect = () => {
      if (disposed) return;
      setConnectionStatus("connecting");

      source = new EventSource(`${API_BASE}/events`);

      source.addEventListener("connected", (evt) => {
        if (disposed) return;
        attempt = 0;
        setConnectionStatus("connected");
        try {
          const data = JSON.parse((evt as MessageEvent).data) as SSEConnectedEvent;
          if (data.active_model) setActiveModel(data.active_model);
          if (data.default_league) setDefaultLeague(data.default_league);
          if (Array.isArray(data.connected_mcp_servers)) {
            setMcpServers(data.connected_mcp_servers);
          }
          if ("active_build" in data) setActiveBuild(data.active_build ?? null);
          if ("target_guide" in data) setTargetGuide(data.target_guide ?? null);
          if ("summary" in data) setBuildSummary(data.summary ?? null);
        } catch {
          // ignore malformed payload
        }
        void loadMeta();
      });

      source.addEventListener("item", (evt) => {
        if (disposed) return;
        try {
          const data = JSON.parse((evt as MessageEvent).data) as SSEItemEvent;
          const entry: ItemEntry = {
            id: data.id,
            timestamp: data.timestamp,
            source: data.source,
            active_build: data.active_build ?? null,
            matched_slots: data.matched_slots ?? [],
            item: data.item,
            status: "analyzing",
          };
          setItems((prev) => {
            const filtered = prev.filter((x) => x.id !== data.id);
            return [entry, ...filtered].slice(0, MAX_ITEM_HISTORY);
          });
          setSelectedItemId(data.id);
          onNewItemRef.current?.();
        } catch {
          // ignore malformed payload
        }
      });

      source.addEventListener("analysis", (evt) => {
        if (disposed) return;
        try {
          const data = JSON.parse((evt as MessageEvent).data) as SSEAnalysisEvent;
          setItems((prev) => {
            const exists = prev.some((x) => x.id === data.id);
            const updated: ItemEntry = {
              id: data.id,
              timestamp: data.timestamp,
              source: data.source,
              active_build: data.active_build ?? null,
              matched_slots: data.matched_slots ?? [],
              item: data.item,
              status: "done",
              model: data.model,
              analysis: data.analysis,
            };
            if (!exists) {
              return [updated, ...prev].slice(0, MAX_ITEM_HISTORY);
            }
            return prev.map((x) => (x.id === data.id ? updated : x));
          });
          setSelectedItemId((cur) => cur ?? data.id);
        } catch {
          // ignore malformed payload
        }
      });

      source.addEventListener("build_changed", (evt) => {
        if (disposed) return;
        try {
          const data = JSON.parse(
            (evt as MessageEvent).data,
          ) as SSEBuildChangedEvent;
          setActiveBuild(data.active_build ?? null);
          setTargetGuide(data.target_guide ?? null);
          setBuildSummary(data.summary ?? null);
        } catch {
          // ignore malformed payload
        }
      });

      source.addEventListener("model_changed", (evt) => {
        if (disposed) return;
        try {
          const data = JSON.parse(
            (evt as MessageEvent).data,
          ) as SSEModelChangedEvent;
          if (data.active_model) setActiveModel(data.active_model);
        } catch {
          // ignore malformed payload
        }
      });

      source.addEventListener("error", (evt) => {
        if (disposed) return;
        // Differentiate custom SSE `event: error` (has .data) from transport error
        const raw = (evt as MessageEvent).data;
        if (typeof raw === "string" && raw.length > 0) {
          try {
            const data = JSON.parse(raw) as SSEErrorEvent;
            setItems((prev) =>
              prev.map((x) =>
                x.id === data.id
                  ? { ...x, status: "error", error: data.error }
                  : x,
              ),
            );
          } catch {
            // ignore malformed payload
          }
          return;
        }

        // Native EventSource disconnect/error -> schedule reconnect
        setConnectionStatus("disconnected");
        source?.close();
        source = null;
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        const delay = Math.min(5000, 1000 * Math.pow(1.4, attempt++));
        reconnectTimer = window.setTimeout(connect, delay);
      });

      source.onopen = () => {
        if (!disposed) {
          attempt = 0;
          setConnectionStatus("connected");
        }
      };
    };

    void loadMeta();
    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      source?.close();
    };
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      setSelectedItemId((cur) => (cur === id ? (next[0]?.id ?? null) : cur));
      return next;
    });
  }, []);

  const clearItems = useCallback(() => {
    setItems([]);
    setSelectedItemId(null);
  }, []);

  const refreshBuilds = useCallback(async () => {
    setBuildBusy(true);
    try {
      const resp = await fetchBuilds();
      setAvailableBuilds(resp.builds);
      setActiveBuild(resp.active_build);
      setTargetGuide(resp.target_guide);
      setBuildSummary(resp.summary);
      if (resp.active_build) {
        const refreshed = await updateActiveBuild({ active_build: resp.active_build });
        setBuildSummary(refreshed.summary);
      }
    } finally {
      setBuildBusy(false);
    }
  }, []);

  const selectActiveBuild = useCallback(async (buildName: string | null) => {
    setBuildBusy(true);
    try {
      const resp = await updateActiveBuild({ active_build: buildName });
      setActiveBuild(resp.active_build);
      setTargetGuide(resp.target_guide);
      setBuildSummary(resp.summary);
    } finally {
      setBuildBusy(false);
    }
  }, []);

  const saveTargetGuide = useCallback(async (guide: string | null) => {
    setBuildBusy(true);
    try {
      const resp = await updateActiveBuild({ target_guide: guide });
      setTargetGuide(resp.target_guide);
    } finally {
      setBuildBusy(false);
    }
  }, []);

  return {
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
  };
}
