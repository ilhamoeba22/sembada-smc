"use client";

import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  CandlestickData,
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  Time,
  createChart,
} from "lightweight-charts";
import {
  Candle,
  LayerVisibility,
  NewsCalendarEvent,
  SetupPlan,
  SmcAnalysisResult,
  Timeframe,
} from "@/lib/smc/types";
import { CHART_PALETTES, ThemeMode } from "@/lib/smc/theme";
import { formatNyClock } from "@/lib/smc/sessions";
import { LiveQuoteInfo } from "@/lib/data/marketData";
import { SmcOverlayPrimitive } from "./SmcOverlayPrimitive";

export interface SmcChartHandle {
  jumpToTime: (unixSec: number) => void;
  fitRecent: (bars?: number) => void;
  updateLiveCandle: (candle: Candle) => void;
}

export type LiveStreamBadge = "WS_LIVE" | "POLL_1S" | "DELAYED" | "REPLAY" | "OFFLINE";

interface SmcChartProps {
  candles: Candle[];
  timeframe: Timeframe;
  analysis: SmcAnalysisResult | null;
  layers: LayerVisibility;
  selectedSetup: SetupPlan | null;
  cutMode: boolean;
  onCutAtTime?: (unixSec: number) => void;
  liveStreamState: LiveStreamBadge;
  liveBar: Candle | null;
  liveQuote: LiveQuoteInfo | null;
  tickFlash: "up" | "down" | null;
  countdown: string;
  theme: ThemeMode;
  newsEvents: NewsCalendarEvent[];
}

export const SmcChart = React.forwardRef<SmcChartHandle, SmcChartProps>(
  function SmcChart(
    {
      candles,
      timeframe,
      analysis,
      layers,
      selectedSetup,
      cutMode,
      onCutAtTime,
      liveStreamState,
      liveBar,
      liveQuote,
      tickFlash,
      countdown,
      theme,
      newsEvents,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
    const primitiveRef = useRef<SmcOverlayPrimitive | null>(null);
    const cutModeRef = useRef(cutMode);
    const onCutRef = useRef(onCutAtTime);
    const candlesRef = useRef(candles);
    const prevLengthRef = useRef(0);

    cutModeRef.current = cutMode;
    onCutRef.current = onCutAtTime;
    candlesRef.current = candles;

    const [hoverBar, setHoverBar] = useState<Candle | null>(null);

    useImperativeHandle(ref, () => ({
      jumpToTime(unixSec: number) {
        const chart = chartRef.current;
        const arr = candlesRef.current;
        if (!chart || arr.length === 0) return;
        let idx = arr.findIndex((c) => c.time >= unixSec);
        if (idx < 0) idx = arr.length - 1;
        const from = Math.max(0, idx - 55);
        const to = Math.min(arr.length + 12, idx + 45);
        chart.timeScale().setVisibleLogicalRange({ from, to });
      },
      fitRecent(bars = 140) {
        const chart = chartRef.current;
        const arr = candlesRef.current;
        if (!chart || arr.length === 0) return;
        const from = Math.max(0, arr.length - bars);
        const to = arr.length + 14;
        chart.timeScale().setVisibleLogicalRange({ from, to });
      },
      updateLiveCandle(candle: Candle) {
        const series = seriesRef.current;
        if (!series) return;
        try {
          series.update({
            time: candle.time as Time,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
          });
        } catch {
          // Abaikan jika timestamp lebih kecil dari bar terakhir saat switch TF
        }
      },
    }));

    // 1. Inisialisasi chart TradingView Lightweight Charts
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const chart = createChart(el, {
        width: el.clientWidth,
        height: el.clientHeight,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: "#94A3B8",
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: 11,
        },
        grid: {
          vertLines: { color: "rgba(38, 45, 64, 0.35)" },
          horzLines: { color: "rgba(38, 45, 64, 0.35)" },
        },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: {
            color: "rgba(245, 196, 81, 0.45)",
            width: 1,
            style: 2,
            labelBackgroundColor: "#1E2433",
          },
          horzLine: {
            color: "rgba(245, 196, 81, 0.45)",
            width: 1,
            style: 2,
            labelBackgroundColor: "#1E2433",
          },
        },
        rightPriceScale: {
          borderColor: "#1E2433",
          scaleMargins: { top: 0.08, bottom: 0.08 },
        },
        timeScale: {
          borderColor: "#1E2433",
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 16,
          barSpacing: 7.5,
        },
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: true,
        },
        handleScale: {
          axisPressedMouseMove: true,
          mouseWheel: true,
          pinch: true,
        },
      });

      const series = chart.addCandlestickSeries({
        upColor: "#10B981",
        downColor: "#F43F5E",
        borderUpColor: "#10B981",
        borderDownColor: "#F43F5E",
        wickUpColor: "#34D399",
        wickDownColor: "#FB7185",
        priceFormat: { type: "price", precision: 2, minMove: 0.01 },
      });

      const primitive = new SmcOverlayPrimitive();
      series.attachPrimitive(primitive);

      chartRef.current = chart;
      seriesRef.current = series;
      primitiveRef.current = primitive;

      chart.subscribeCrosshairMove((param) => {
        if (!param.time) {
          setHoverBar(null);
          return;
        }
        const t = Number(param.time);
        const found = candlesRef.current.find((c) => c.time === t);
        setHoverBar(found ?? null);
      });

      chart.subscribeClick((param) => {
        if (!cutModeRef.current || !param.time) return;
        const t = Number(param.time);
        if (Number.isFinite(t)) {
          onCutRef.current?.(t);
        }
      });

      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          if (width > 0 && height > 0) {
            chart.applyOptions({ width, height });
          }
        }
      });
      ro.observe(el);

      return () => {
        ro.disconnect();
        series.detachPrimitive(primitive);
        chart.remove();
        chartRef.current = null;
        seriesRef.current = null;
        primitiveRef.current = null;
      };
    }, []);

    // 2. Perbarui data candle
    useEffect(() => {
      const series = seriesRef.current;
      const chart = chartRef.current;
      if (!series || !chart || candles.length === 0) return;

      const data: CandlestickData<Time>[] = candles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      series.setData(data);

      // Fit viewport saat awal load atau perubahan besar dataset (bukan saat step +1 replay)
      const diff = Math.abs(candles.length - prevLengthRef.current);
      if (prevLengthRef.current === 0 || diff > 25) {
        const from = Math.max(0, candles.length - 140);
        chart.timeScale().setVisibleLogicalRange({ from, to: candles.length + 14 });
      }
      prevLengthRef.current = candles.length;
    }, [candles]);

    // 3. Sinkronisasi warna candle & grid saat switch tema (Standard ↔ Cyberpunk Neon)
    useEffect(() => {
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!chart || !series) return;
      const pal = CHART_PALETTES[theme];
      chart.applyOptions({
        grid: {
          vertLines: { color: pal.gridColor },
          horzLines: { color: pal.gridColor },
        },
        crosshair: {
          vertLine: { color: pal.crosshairColor },
          horzLine: { color: pal.crosshairColor },
        },
      });
      series.applyOptions({
        upColor: pal.candleUp,
        downColor: pal.candleDown,
        borderUpColor: pal.candleUp,
        borderDownColor: pal.candleDown,
        wickUpColor: pal.wickUp,
        wickDownColor: pal.wickDown,
      });
    }, [theme]);

    // 4. Perbarui lapisan SMC Custom Canvas Primitive
    useEffect(() => {
      primitiveRef.current?.updateData({
        analysis,
        layers,
        candleTimes: candles.map((c) => c.time),
        selectedSetup,
        theme,
        newsEvents,
      });
    }, [analysis, layers, candles, selectedSetup, theme, newsEvents]);

    const displayBar =
      hoverBar ?? liveBar ?? (candles.length > 0 ? candles[candles.length - 1] : null);
    const barChange = displayBar ? displayBar.close - displayBar.open : 0;
    const barChangePct =
      displayBar && displayBar.open > 0 ? (barChange / displayBar.open) * 100 : 0;

    return (
      <div
        className={`relative h-full w-full overflow-hidden ${
          theme === "cyberpunk" ? "bg-transparent" : "bg-[#0B0E14]"
        }`}
      >
        {/* Top-Left OHLCV & Live Tick HUD */}
        <div className="pointer-events-none absolute left-3 top-2.5 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-obsidian-700/80 bg-[#0D1117]/88 px-2.5 py-1.5 backdrop-blur-sm">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold tracking-wide text-gold-400">XAUUSD</span>
            <span className="rounded bg-obsidian-750 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
              {timeframe}
            </span>
            {(liveStreamState === "WS_LIVE" || liveStreamState === "POLL_1S") && (
              <span className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-emerald-400">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                {liveStreamState === "WS_LIVE" ? "LIVE WS" : "LIVE 1s"}
              </span>
            )}
            {liveStreamState === "DELAYED" && (
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-amber-300">
                DELAYED
              </span>
            )}
          </div>
          {displayBar && (
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="text-slate-400">
                O <span className="text-slate-200">{displayBar.open.toFixed(2)}</span>
              </span>
              <span className="text-slate-400">
                H <span className="text-emerald-400">{displayBar.high.toFixed(2)}</span>
              </span>
              <span className="text-slate-400">
                L <span className="text-rose-400">{displayBar.low.toFixed(2)}</span>
              </span>
              <span className="text-slate-400">
                C{" "}
                <span
                  className={`rounded px-1 transition-colors duration-200 font-bold ${
                    tickFlash === "up"
                      ? "bg-emerald-500/30 text-emerald-200"
                      : tickFlash === "down"
                        ? "bg-rose-500/30 text-rose-200"
                        : barChange >= 0
                          ? "text-emerald-400"
                          : "text-rose-400"
                  }`}
                >
                  {displayBar.close.toFixed(2)}
                </span>
              </span>
              <span className={barChange >= 0 ? "text-emerald-400" : "text-rose-400"}>
                ({barChange >= 0 ? "+" : ""}
                {barChange.toFixed(2)} / {barChangePct >= 0 ? "+" : ""}
                {barChangePct.toFixed(2)}%)
              </span>
              {liveQuote && (liveStreamState === "POLL_1S" || liveStreamState === "WS_LIVE") && (
                <span className="border-l border-obsidian-700 pl-2 text-[10.5px] text-slate-300">
                  Bid <span className="text-emerald-400">{liveQuote.bid.toFixed(2)}</span> · Ask{" "}
                  <span className="text-rose-400">{liveQuote.ask.toFixed(2)}</span>{" "}
                  <span className="text-slate-500">({liveQuote.spreadPts}pt)</span>
                </span>
              )}
              {countdown && (liveStreamState === "WS_LIVE" || liveStreamState === "POLL_1S") && (
                <span className="rounded bg-obsidian-800 px-1.5 py-0.5 text-[10px] font-semibold text-gold-400">
                  ⏱ {countdown}
                </span>
              )}
              <span className="text-slate-500">· {formatNyClock(displayBar.time)}</span>
            </div>
          )}
          {analysis && (
            <div className="flex items-center gap-1.5 border-l border-obsidian-700 pl-2 text-[10.5px]">
              <span className="text-slate-400">H1 Bias:</span>
              <span
                className={`rounded px-1.5 py-0.5 font-semibold ${
                  analysis.biasH1 > 0
                    ? "bg-emerald-500/15 text-emerald-400"
                    : analysis.biasH1 < 0
                      ? "bg-rose-500/15 text-rose-400"
                      : "bg-slate-700/60 text-slate-300"
                }`}
              >
                {analysis.biasH1 > 0
                  ? "BULLISH ▲"
                  : analysis.biasH1 < 0
                    ? "BEARISH ▼"
                    : "NEUTRAL"}
              </span>
              <span className="text-slate-500">ATR {analysis.atr.toFixed(2)}</span>
            </div>
          )}
        </div>

        {/* Subtle Sembada FX Institutional Watermark */}
        <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center select-none">
          <img
            src="/sembada-fx-emblem.png"
            alt=""
            aria-hidden="true"
            className="w-96 max-w-[46%] object-contain opacity-[0.065]"
          />
        </div>

        {/* Banner Mode Potong Candle (Replay Cut Mode) */}
        {cutMode && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border border-gold-400/60 bg-gold-500/20 px-4 py-1 text-xs font-semibold text-gold-400 shadow-lg backdrop-blur">
            ✂ Klik candle mana saja di chart untuk memulai Bar Replay dari titik tersebut
          </div>
        )}

        <div
          ref={containerRef}
          className={`relative z-[1] h-full w-full ${cutMode ? "cursor-crosshair" : ""}`}
        />
      </div>
    );
  }
);
