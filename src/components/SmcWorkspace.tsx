"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BacktestSummary,
  BacktestTrade,
  Candle,
  DEFAULT_LAYERS,
  DEFAULT_SMC_CONFIG,
  DataSourceType,
  LayerVisibility,
  NewsFeedPayload,
  SetupPlan,
  SmcConfig,
  Timeframe,
} from "@/lib/smc/types";
import { ThemeMode } from "@/lib/smc/theme";
import { evaluateFullSmc } from "@/lib/smc/strategy";
import { runStrategyBacktest } from "@/lib/smc/backtest";
import { resampleCandles, TF_SECONDS } from "@/lib/smc/core";
import { LiveQuoteInfo, loadMarketData, parseOhlcvCsv } from "@/lib/data/marketData";
import { LiveStreamBadge, SmcChart, SmcChartHandle } from "./chart/SmcChart";
import { TopToolbar } from "./panels/TopToolbar";
import { LayerPopover } from "./panels/LayerPopover";
import { InspectorTab, RightInspectorPanel } from "./panels/RightInspectorPanel";
import { BottomDrawer } from "./panels/BottomDrawer";

const BINANCE_WS_TF: Record<Timeframe, string> = {
  M1: "1m",
  M5: "5m",
  M15: "15m",
  H1: "1h",
  H4: "4h",
  D1: "1d",
};

function formatCountdown(remainingSec: number): string {
  const s = Math.max(0, Math.floor(remainingSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function sliceUpToTime(arr: Candle[] | undefined, maxTime: number): Candle[] | undefined {
  if (!arr || arr.length === 0) return undefined;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].time <= maxTime) lo = mid + 1;
    else hi = mid;
  }
  return arr.slice(0, lo);
}

export function SmcWorkspace() {
  const chartRef = useRef<SmcChartHandle | null>(null);

  const [timeframe, setTimeframe] = useState<Timeframe>("M5");
  const [source, setSource] = useState<DataSourceType>("swissquote");
  const [providerLabel, setProviderLabel] = useState("Menghubungkan XAU/USD Live...");
  const [csvFileName, setCsvFileName] = useState<string | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [h1Candles, setH1Candles] = useState<Candle[] | undefined>(undefined);
  const [m15Candles, setM15Candles] = useState<Candle[] | undefined>(undefined);

  // Live real-time tick state
  const [liveBar, setLiveBar] = useState<Candle | null>(null);
  const [liveQuote, setLiveQuote] = useState<LiveQuoteInfo | null>(null);
  const [liveStreamState, setLiveStreamState] = useState<LiveStreamBadge>("OFFLINE");
  const [tickFlash, setTickFlash] = useState<"up" | "down" | null>(null);
  const [countdown, setCountdown] = useState("");
  const liveBarRef = useRef<Candle | null>(null);
  const lastPriceRef = useRef<number | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [loading, setLoading] = useState(true);
  const [bannerNote, setBannerNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [cfg, setCfg] = useState<SmcConfig>(DEFAULT_SMC_CONFIG);
  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [layersOpen, setLayersOpen] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("pipeline");

  // Theme palette state (Standard Dark Pro <-> Cyberpunk Neon)
  const [theme, setTheme] = useState<ThemeMode>("standard");

  // Real-time News & USD Economic Calendar state
  const [news, setNews] = useState<NewsFeedPayload | null>(null);
  const [newsLoading, setNewsLoading] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("sembada_smc_theme");
      if (saved === "cyberpunk" || saved === "standard") {
        setTheme(saved);
      }
    } catch {
      // Abaikan jika storage nonaktif
    }
  }, []);

  const handleChangeTheme = useCallback((next: ThemeMode) => {
    setTheme(next);
    try {
      window.localStorage.setItem("sembada_smc_theme", next);
    } catch {
      // Abaikan
    }
  }, []);

  const fetchNews = useCallback(async () => {
    setNewsLoading(true);
    try {
      const resp = await fetch("/api/news");
      if (resp.ok) {
        const data = (await resp.json()) as NewsFeedPayload;
        setNews(data);
      }
    } catch {
      // Diam agar tidak mengganggu chart
    } finally {
      setNewsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchNews();
    const id = setInterval(fetchNews, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [fetchNews]);

  // Bar Replay state
  const [replayActive, setReplayActive] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replaySpeedMs, setReplaySpeedMs] = useState(350);
  const [cutMode, setCutMode] = useState(false);

  // Strategy Tester state
  const [testerOpen, setTesterOpen] = useState(false);
  const [backtest, setBacktest] = useState<BacktestSummary | null>(null);
  const [backtestRunning, setBacktestRunning] = useState(false);
  const [selectedSetup, setSelectedSetup] = useState<SetupPlan | null>(null);

  const triggerFlash = useCallback((nextPrice: number) => {
    const prev = lastPriceRef.current;
    lastPriceRef.current = nextPrice;
    if (prev !== null && nextPrice !== prev) {
      setTickFlash(nextPrice > prev ? "up" : "down");
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setTickFlash(null), 420);
    }
  }, []);

  const fetchData = useCallback(async (src: DataSourceType, tf: Timeframe) => {
    if (src === "csv") return;
    setLoading(true);
    setErrorMsg(null);
    setBannerNote(null);
    try {
      const bundle = await loadMarketData(src, tf);
      setCandles(bundle.candles);
      setH1Candles(bundle.h1Candles);
      setM15Candles(bundle.m15Candles);
      setProviderLabel(bundle.providerLabel);
      setLiveQuote(bundle.liveQuote ?? null);
      const last = bundle.candles.length > 0 ? bundle.candles[bundle.candles.length - 1] : null;
      liveBarRef.current = last ? { ...last } : null;
      setLiveBar(last ? { ...last } : null);
      lastPriceRef.current = last ? last.close : null;
      if (bundle.note) setBannerNote(bundle.note);
      setReplayActive(false);
      setReplayPlaying(false);
      setCutMode(false);
      setSelectedSetup(null);
      setBacktest(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Gagal memuat data XAUUSD");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(source, timeframe);
  }, [source, timeframe, fetchData]);

  // Countdown penutupan candle (update tiap 1 detik)
  useEffect(() => {
    if (replayActive || source === "historical" || source === "csv") {
      setCountdown("");
      return;
    }
    const tfSec = TF_SECONDS[timeframe];
    const updateClock = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const rem = tfSec - (nowSec % tfSec);
      setCountdown(formatCountdown(rem));
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, [timeframe, source, replayActive]);

  const hasCandles = candles.length > 0;

  // REAL-TIME LIVE STREAMING ENGINE:
  // 1) Binance PAXG/USDT -> Direct Browser WebSocket (sub-second tick-by-tick!) + fallback REST 1.5s
  // 2) Swissquote XAU/USD Forex Spot -> 1.2s Live Institutional BBO Tick via /api/tick (zero cache!)
  // 3) Yahoo GC=F -> 5s tick poll (labeled DELAYED)
  useEffect(() => {
    if (replayActive || !hasCandles) {
      setLiveStreamState(replayActive ? "REPLAY" : "OFFLINE");
      return;
    }
    if (source === "historical" || source === "csv") {
      setLiveStreamState("OFFLINE");
      return;
    }

    let disposed = false;
    const tfSec = TF_SECONDS[timeframe];

    // Helper apply live candle ke Lightweight Charts (60fps series.update!) + commit bar saat close
    const applyLiveBar = (incoming: Candle, isClosed: boolean) => {
      if (disposed) return;
      const cur = liveBarRef.current;
      if (cur && incoming.time < cur.time) return;

      const isNewBar = Boolean(cur && incoming.time > cur.time);
      liveBarRef.current = incoming;
      setLiveBar(incoming);
      triggerFlash(incoming.close);
      chartRef.current?.updateLiveCandle(incoming);

      if (isNewBar || isClosed) {
        setCandles((prev) => {
          if (prev.length === 0) return [incoming];
          const copy = prev.slice();
          const lastIdx = copy.length - 1;
          if (copy[lastIdx].time === incoming.time) {
            copy[lastIdx] = incoming;
          } else if (incoming.time > copy[lastIdx].time) {
            // Pastikan candle sebelumnya final, lalu tambahkan candle baru
            if (cur && copy[lastIdx].time === cur.time) copy[lastIdx] = cur;
            copy.push(incoming);
            if (copy.length > 2000) copy.shift();
          }
          return copy;
        });
      }
    };

    // === MODE A: BINANCE DIRECT BROWSER WEBSOCKET (SUB-SECOND 24/7) ===
    if (source === "binance") {
      const wsInterval = BINANCE_WS_TF[timeframe];
      const wsUrls = [
        `wss://data-stream.binance.vision/ws/paxgusdt@kline_${wsInterval}`,
        `wss://stream.binance.com:9443/ws/paxgusdt@kline_${wsInterval}`,
      ];
      let ws: WebSocket | null = null;
      let fallbackTimer: ReturnType<typeof setInterval> | null = null;
      let urlIdx = 0;

      const startRestFallback = () => {
        if (disposed || fallbackTimer) return;
        setLiveStreamState("POLL_1S");
        fallbackTimer = setInterval(async () => {
          try {
            const r = await fetch(`/api/tick?source=binance&tf=${timeframe}`, {
              cache: "no-store",
            });
            if (!r.ok) return;
            const j = await r.json();
            if (j.bar) applyLiveBar(j.bar as Candle, false);
          } catch {
            // Abaikan error jaringan sesaat
          }
        }, 1500);
      };

      const connectWs = () => {
        if (disposed || urlIdx >= wsUrls.length) {
          startRestFallback();
          return;
        }
        try {
          ws = new WebSocket(wsUrls[urlIdx]);
          ws.onopen = () => {
            if (!disposed) setLiveStreamState("WS_LIVE");
          };
          ws.onmessage = (ev) => {
            try {
              const payload = JSON.parse(String(ev.data));
              const k = payload?.k;
              if (!k) return;
              const bar: Candle = {
                time: Math.floor(Number(k.t) / 1000),
                open: Number(Number(k.o).toFixed(2)),
                high: Number(Number(k.h).toFixed(2)),
                low: Number(Number(k.l).toFixed(2)),
                close: Number(Number(k.c).toFixed(2)),
                volume: Math.round(Number(k.v) || 0),
              };
              applyLiveBar(bar, Boolean(k.x));
            } catch {
              // Abaikan frame rusak
            }
          };
          ws.onerror = () => {
            ws?.close();
          };
          ws.onclose = () => {
            if (!disposed) {
              urlIdx++;
              connectWs();
            }
          };
        } catch {
          urlIdx++;
          connectWs();
        }
      };

      connectWs();

      return () => {
        disposed = true;
        if (ws) {
          ws.onclose = null;
          ws.close();
        }
        if (fallbackTimer) clearInterval(fallbackTimer);
      };
    }

    // === MODE B: SWISSQUOTE XAU/USD FOREX SPOT (1.2s REAL-TIME BID/ASK TICK) ===
    if (source === "swissquote") {
      setLiveStreamState("POLL_1S");
      let inFlight = false;

      const pollTick = async () => {
        if (disposed || inFlight) return;
        inFlight = true;
        try {
          const r = await fetch(`/api/tick?source=swissquote`, { cache: "no-store" });
          if (!r.ok) return;
          const j = await r.json();
          const price = Number(j.price);
          const tickTime = Number(j.time) || Math.floor(Date.now() / 1000);
          if (!Number.isFinite(price)) return;

          setLiveQuote({
            bid: Number(j.bid),
            ask: Number(j.ask),
            mid: price,
            spreadPts: Number(j.spreadPts) || 0,
          });

          const bucket = Math.floor(tickTime / tfSec) * tfSec;
          const cur = liveBarRef.current;

          if (!cur) return;

          if (bucket > cur.time) {
            // Candle baru terbentuk pada timeframe ini!
            const nextBar: Candle = {
              time: bucket,
              open: cur.close,
              high: Math.max(cur.close, price),
              low: Math.min(cur.close, price),
              close: price,
              volume: 1,
            };
            applyLiveBar(nextBar, true);
          } else {
            // Update candle berjalan secara real-time (naik-turun high/low/close)
            const updated: Candle = {
              time: cur.time,
              open: cur.open,
              high: Math.max(cur.high, price),
              low: Math.min(cur.low, price),
              close: price,
              volume: cur.volume + 1,
            };
            applyLiveBar(updated, false);
          }
        } catch {
          // Abaikan gangguan jaringan sesaat
        } finally {
          inFlight = false;
        }
      };

      pollTick();
      const id = setInterval(pollTick, 1200);
      return () => {
        disposed = true;
        clearInterval(id);
      };
    }

    // === MODE C: YAHOO FINANCE / TWELVEDATA ===
    setLiveStreamState(source === "yahoo" ? "DELAYED" : "POLL_1S");
    const id = setInterval(async () => {
      if (disposed) return;
      try {
        if (source === "yahoo") {
          const r = await fetch(`/api/tick?source=yahoo`, { cache: "no-store" });
          if (!r.ok) return;
          const j = await r.json();
          const price = Number(j.price);
          const cur = liveBarRef.current;
          if (!Number.isFinite(price) || !cur) return;
          const updated: Candle = {
            ...cur,
            high: Math.max(cur.high, price),
            low: Math.min(cur.low, price),
            close: price,
          };
          applyLiveBar(updated, false);
        } else {
          const b = await loadMarketData(source, timeframe);
          setCandles(b.candles);
          setH1Candles(b.h1Candles);
          setM15Candles(b.m15Candles);
        }
      } catch {
        // Diam
      }
    }, source === "yahoo" ? 5000 : 15000);

    return () => {
      disposed = true;
      clearInterval(id);
    };
  }, [source, timeframe, replayActive, hasCandles, triggerFlash]);

  // Timer Bar Replay Play/Pause
  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    const id = setInterval(() => {
      setReplayIndex((prev) => {
        if (prev >= candles.length - 1) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, replaySpeedMs);
    return () => clearInterval(id);
  }, [replayActive, replayPlaying, replaySpeedMs, candles.length]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "Escape") {
        setCutMode(false);
        setLayersOpen(false);
        setSelectedSetup(null);
      } else if (replayActive && e.code === "Space") {
        e.preventDefault();
        setReplayPlaying((p) => !p);
      } else if (replayActive && e.key === "ArrowRight") {
        e.preventDefault();
        setReplayPlaying(false);
        setReplayIndex((i) => Math.min(candles.length - 1, i + 1));
      } else if (replayActive && e.key === "ArrowLeft") {
        e.preventDefault();
        setReplayPlaying(false);
        setReplayIndex((i) => Math.max(60, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [replayActive, candles.length]);

  // Slice kausal candle untuk tampilan & evaluasi SMC (zero look-ahead saat Replay!)
  const visibleCandles = useMemo(() => {
    if (!replayActive || candles.length === 0) return candles;
    const clamped = Math.max(60, Math.min(candles.length - 1, replayIndex));
    return candles.slice(0, clamped + 1);
  }, [candles, replayActive, replayIndex]);

  const analysis = useMemo(() => {
    if (visibleCandles.length < 35) return null;
    const maxTime = visibleCandles[visibleCandles.length - 1].time;
    // Batasi jendela analisis aktif maks 650 bar terbaru agar 60fps & responsif saat replay
    const evalSlice =
      visibleCandles.length > 650 ? visibleCandles.slice(-650) : visibleCandles;
    const h1Slice = sliceUpToTime(h1Candles, maxTime);
    const m15Slice = sliceUpToTime(m15Candles, maxTime);

    return evaluateFullSmc({
      candles: evalSlice,
      timeframe,
      h1Candles: h1Slice ? h1Slice.slice(-240) : undefined,
      m15Candles: m15Slice ? m15Slice.slice(-220) : undefined,
      cfg,
      includeMtfZones: layers.mtfHtfZones,
    });
  }, [visibleCandles, timeframe, h1Candles, m15Candles, cfg, layers.mtfHtfZones]);

  // Jalankan Strategy Tester (auto-backtest) secara non-blocking
  const triggerBacktest = useCallback(() => {
    if (candles.length < 80) return;
    setBacktestRunning(true);
    setTimeout(() => {
      try {
        const res = runStrategyBacktest({
          candles,
          timeframe,
          h1Candles,
          m15Candles,
          cfg,
          maxEvalBars: 1400,
        });
        setBacktest(res);
      } finally {
        setBacktestRunning(false);
      }
    }, 30);
  }, [candles, timeframe, h1Candles, m15Candles, cfg]);

  // Auto-run Strategy Tester ketika panel dibuka dan belum ada hasil
  useEffect(() => {
    if (testerOpen && !backtest && !backtestRunning && candles.length >= 80) {
      triggerBacktest();
    }
  }, [testerOpen, backtest, backtestRunning, candles.length, triggerBacktest]);

  const handleUploadCsv = async (file: File) => {
    setLoading(true);
    setErrorMsg(null);
    setBannerNote(null);
    try {
      const text = await file.text();
      const parsed = parseOhlcvCsv(text);
      setSource("csv");
      setCsvFileName(file.name);
      setTimeframe(parsed.detectedTf);
      setCandles(parsed.candles);
      setH1Candles(
        parsed.detectedTf === "H1" || parsed.detectedTf === "H4" || parsed.detectedTf === "D1"
          ? parsed.candles
          : resampleCandles(parsed.candles, "H1")
      );
      setM15Candles(
        parsed.detectedTf === "M15"
          ? parsed.candles
          : parsed.detectedTf === "M1" || parsed.detectedTf === "M5"
            ? resampleCandles(parsed.candles, "M15")
            : undefined
      );
      setProviderLabel(`CSV Lokal · ${file.name} (${parsed.candles.length} bar)`);
      setReplayActive(false);
      setReplayPlaying(false);
      setSelectedSetup(null);
      setBacktest(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Gagal membaca file CSV");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleReplay = () => {
    if (!replayActive) {
      if (candles.length < 80) return;
      setSelectedSetup(null);
      setReplayActive(true);
      setReplayPlaying(false);
      setReplayIndex(Math.max(80, candles.length - 120));
    } else {
      setReplayActive(false);
      setReplayPlaying(false);
      setCutMode(false);
    }
  };

  const handleCutAtTime = (unixSec: number) => {
    const idx = candles.findIndex((c) => c.time >= unixSec);
    if (idx >= 60) {
      setReplayActive(true);
      setReplayPlaying(false);
      setReplayIndex(idx);
      setCutMode(false);
    }
  };

  const handleSelectTrade = (trade: BacktestTrade, setup: SetupPlan | null) => {
    if (replayActive) {
      setReplayActive(false);
      setReplayPlaying(false);
    }
    setSelectedSetup(setup);
    setRightPanelOpen(true);
    setInspectorTab("setup");
    setTimeout(() => {
      chartRef.current?.jumpToTime(trade.signalTime);
    }, 30);
  };

  return (
    <div
      data-theme={theme}
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-obsidian-950 text-slate-200"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f) handleUploadCsv(f);
      }}
    >
      {/* Top Toolbar */}
      <TopToolbar
        timeframe={timeframe}
        onChangeTimeframe={(tf) => {
          setTimeframe(tf);
          setBacktest(null);
        }}
        source={source}
        onChangeSource={(src) => {
          setCsvFileName(null);
          setSource(src);
        }}
        loading={loading}
        onRefresh={() => fetchData(source, timeframe)}
        onUploadCsv={handleUploadCsv}
        layersOpen={layersOpen}
        onToggleLayers={() => setLayersOpen((o) => !o)}
        replayActive={replayActive}
        onToggleReplay={handleToggleReplay}
        testerOpen={testerOpen}
        onToggleTester={() => setTesterOpen((o) => !o)}
        rightPanelOpen={rightPanelOpen}
        onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
        onOpenParamsTab={() => {
          setRightPanelOpen(true);
          setInspectorTab("params");
        }}
        onOpenNewsTab={() => {
          setRightPanelOpen(true);
          setInspectorTab("news");
        }}
        theme={theme}
        onToggleTheme={() =>
          handleChangeTheme(theme === "standard" ? "cyberpunk" : "standard")
        }
        news={news}
        csvFileName={csvFileName}
      />

      {/* Layer Visibility Popover */}
      {layersOpen && (
        <LayerPopover
          layers={layers}
          onChange={setLayers}
          onClose={() => setLayersOpen(false)}
        />
      )}

      {/* Banner Error / Catatan */}
      {(errorMsg || bannerNote) && (
        <div
          className={`flex items-center justify-between px-3 py-1 text-xs ${
            errorMsg
              ? "border-b border-rose-500/40 bg-rose-500/15 text-rose-200"
              : "border-b border-gold-500/30 bg-gold-500/10 text-gold-300"
          }`}
        >
          <span>{errorMsg ?? bannerNote}</span>
          <button
            onClick={() => {
              setErrorMsg(null);
              setBannerNote(null);
            }}
            className="ml-4 font-bold opacity-75 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Content Area (Chart + Right Inspector) */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left/Center Chart Column */}
        <div className="relative flex flex-1 min-w-0 flex-col overflow-hidden">
          <div className="relative flex-1 min-h-0">
            <SmcChart
              ref={chartRef}
              candles={visibleCandles}
              timeframe={timeframe}
              analysis={analysis}
              layers={layers}
              selectedSetup={selectedSetup}
              cutMode={cutMode}
              onCutAtTime={handleCutAtTime}
              liveStreamState={liveStreamState}
              liveBar={replayActive ? null : liveBar}
              liveQuote={replayActive ? null : liveQuote}
              tickFlash={tickFlash}
              countdown={countdown}
              theme={theme}
              newsEvents={news?.events ?? []}
            />

            {/* Bottom-Left Provider & Legend Strip */}
            <div className="pointer-events-none absolute bottom-2 left-3 z-10 flex items-center gap-2 rounded bg-obsidian-950/80 px-2 py-0.5 text-[10px] text-slate-400 backdrop-blur-sm border border-obsidian-700/60">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>{providerLabel}</span>
              <span>·</span>
              <span>{visibleCandles.length} bar</span>
              {selectedSetup && (
                <>
                  <span>·</span>
                  <span className="text-gold-400 font-semibold">
                    Inspecting {selectedSetup.direction} (
                    {selectedSetup.model === "MODEL_C_ZONE_REJECT"
                      ? "Model C"
                      : selectedSetup.model === "MODEL_A_REVERSAL"
                        ? "Model A"
                        : "Model B"}
                    )
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Bottom Drawer (Bar Replay + Strategy Tester) */}
          <BottomDrawer
            replayActive={replayActive}
            replayPlaying={replayPlaying}
            replayIndex={replayIndex}
            totalBars={candles.length}
            replaySpeedMs={replaySpeedMs}
            cutMode={cutMode}
            currentBarTime={
              visibleCandles.length > 0 ? visibleCandles[visibleCandles.length - 1].time : null
            }
            onTogglePlay={() => setReplayPlaying((p) => !p)}
            onStepBack={() => {
              setReplayPlaying(false);
              setReplayIndex((i) => Math.max(60, i - 1));
            }}
            onStepForward={() => {
              setReplayPlaying(false);
              setReplayIndex((i) => Math.min(candles.length - 1, i + 1));
            }}
            onSeekReplay={(idx) => {
              setReplayPlaying(false);
              setReplayIndex(idx);
            }}
            onChangeSpeed={setReplaySpeedMs}
            onToggleCutMode={() => setCutMode((c) => !c)}
            onExitReplay={() => {
              setReplayActive(false);
              setReplayPlaying(false);
              setCutMode(false);
            }}
            testerOpen={testerOpen}
            onCloseTester={() => setTesterOpen(false)}
            backtest={backtest}
            backtestRunning={backtestRunning}
            onRunBacktest={triggerBacktest}
            onSelectTrade={handleSelectTrade}
            selectedSetupId={selectedSetup?.id ?? null}
          />
        </div>

        {/* Right Collapsible SMC Inspector */}
        {rightPanelOpen && (
          <RightInspectorPanel
            tab={inspectorTab}
            onTabChange={setInspectorTab}
            analysis={analysis}
            selectedSetup={selectedSetup}
            onClearSelectedSetup={() => setSelectedSetup(null)}
            cfg={cfg}
            onChangeCfg={(next) => {
              setCfg(next);
              setBacktest(null);
            }}
            news={news}
            newsLoading={newsLoading}
            onRefreshNews={fetchNews}
            onJumpToTime={(unixSec) => chartRef.current?.jumpToTime(unixSec)}
            theme={theme}
            onChangeTheme={handleChangeTheme}
          />
        )}
      </div>

      {/* Persistent Sembada FX Copyright & Status Footer */}
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-obsidian-700 bg-obsidian-950 px-3 text-[10.5px] text-slate-400">
        <div className="flex items-center gap-2">
          <img
            src="/sembada-fx-emblem.png"
            alt="Sembada FX"
            className="h-5 w-auto object-contain"
          />
          <span className="font-semibold text-slate-300">
            © {new Date().getFullYear()} Sembada FX
          </span>
          <span className="hidden sm:inline text-slate-500">
            · All Rights Reserved · Institutional SMC Analytics
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500">
          <span>XAUUSD · {timeframe}</span>
          <span>·</span>
          <span className="text-emerald-400/90">Pure Strategy Mode (No MT5)</span>
        </div>
      </footer>

      {/* Drag & Drop CSV Overlay */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-obsidian-950/85 backdrop-blur-sm">
          <div className="flex flex-col items-center rounded-xl border-2 border-dashed border-gold-400 bg-obsidian-900 px-10 py-8 text-center shadow-2xl">
            <img
              src="/sembada-fx-emblem.png"
              alt="Sembada FX"
              className="mb-3 h-16 object-contain"
            />
            <div className="text-base font-bold text-gold-400">
              Lepaskan File CSV XAUUSD di Sini
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Mendukung ekspor MT5 (koma/tab) & TradingView OHLCV CSV
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
