"use client";

import React, { useRef } from "react";
import {
  Activity,
  BarChart3,
  Layers,
  Newspaper,
  Palette,
  PanelRight,
  PlayCircle,
  RefreshCw,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { DataSourceType, NewsFeedPayload, Timeframe } from "@/lib/smc/types";
import { ThemeMode } from "@/lib/smc/theme";

const TIMEFRAMES: Timeframe[] = ["M1", "M5", "M15", "H1", "H4", "D1"];

const SOURCE_OPTIONS: { value: DataSourceType; label: string; badge: string }[] = [
  { value: "swissquote", label: "XAU/USD Forex Spot (Swissquote Live)", badge: "LIVE 1s" },
  { value: "binance", label: "Gold Spot 24/7 (Binance PAXG WS)", badge: "LIVE WS" },
  { value: "historical", label: "XAUUSD Histori Riil 4500 Bar", badge: "REPLAY" },
  { value: "yahoo", label: "Yahoo Gold Futures (GC=F ~15m)", badge: "DELAY" },
  { value: "twelvedata", label: "TwelveData Spot (Opsional Key)", badge: "KEY" },
];

interface TopToolbarProps {
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  source: DataSourceType;
  onChangeSource: (src: DataSourceType) => void;
  loading: boolean;
  onRefresh: () => void;
  onUploadCsv: (file: File) => void;
  layersOpen: boolean;
  onToggleLayers: () => void;
  replayActive: boolean;
  onToggleReplay: () => void;
  testerOpen: boolean;
  onToggleTester: () => void;
  rightPanelOpen: boolean;
  onToggleRightPanel: () => void;
  onOpenParamsTab: () => void;
  onOpenNewsTab: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  news: NewsFeedPayload | null;
  csvFileName?: string | null;
}

export function TopToolbar({
  timeframe,
  onChangeTimeframe,
  source,
  onChangeSource,
  loading,
  onRefresh,
  onUploadCsv,
  layersOpen,
  onToggleLayers,
  replayActive,
  onToggleReplay,
  testerOpen,
  onToggleTester,
  rightPanelOpen,
  onToggleRightPanel,
  onOpenParamsTab,
  onOpenNewsTab,
  theme,
  onToggleTheme,
  news,
  csvFileName,
}: TopToolbarProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-obsidian-700 bg-obsidian-900 px-3">
      {/* Kiri: Brand + Timeframe + Sumber Data */}
      <div className="flex items-center gap-2.5 overflow-x-auto">
        <div className="flex items-center gap-2 pr-2.5 border-r border-obsidian-700 shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-emerald-500/30 bg-obsidian-950 p-0.5 shadow-sm">
            <img
              src="/sembada-fx-icon.png"
              alt="Sembada FX Mountain Trading Emblem"
              className="h-7 w-7 object-contain"
            />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-extrabold tracking-wider text-slate-100">
                SEMBADA <span className="text-gold-400">FX</span>
              </span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider text-emerald-400 border border-emerald-500/30">
                XAUUSD SMC
              </span>
            </div>
            <div className="text-[10px] text-slate-400">Institutional Pure Strategy Chart</div>
          </div>
        </div>

        {/* Timeframe Selector */}
        <div className="flex items-center rounded-md border border-obsidian-700 bg-obsidian-950 p-0.5 shrink-0">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => onChangeTimeframe(tf)}
              className={`rounded px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                timeframe === tf
                  ? "bg-gold-500 text-obsidian-950 shadow-sm"
                  : "text-slate-400 hover:bg-obsidian-800 hover:text-slate-100"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        {/* Data Source Selector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <select
            value={source === "csv" ? "historical" : source}
            onChange={(e) => onChangeSource(e.target.value as DataSourceType)}
            className="h-7 rounded-md border border-obsidian-700 bg-obsidian-850 px-2 text-xs font-medium text-slate-200 outline-none focus:border-gold-500"
          >
            {SOURCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                [{opt.badge}] {opt.label}
              </option>
            ))}
          </select>

          {source === "csv" && csvFileName && (
            <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
              CSV: {csvFileName}
            </span>
          )}

          <button
            onClick={onRefresh}
            disabled={loading || source === "csv"}
            title="Muat ulang data pasar"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-obsidian-700 bg-obsidian-850 text-slate-300 hover:border-gold-500/60 hover:text-gold-400 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-gold-400" : ""}`} />
          </button>

          <input
            ref={fileRef}
            type="file"
            accept=".csv,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadCsv(f);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileRef.current?.click()}
            title="Upload file CSV OHLCV (MT5 / TradingView)"
            className="flex h-7 items-center gap-1.5 rounded-md border border-obsidian-700 bg-obsidian-850 px-2.5 text-xs font-medium text-slate-300 hover:border-sky-500/60 hover:text-sky-300"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">CSV</span>
          </button>
        </div>
      </div>

      {/* Kanan: Layers, Replay, Strategy Tester, Params, Inspector */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onToggleLayers}
          className={`flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
            layersOpen
              ? "border-gold-500 bg-gold-500/15 text-gold-400"
              : "border-obsidian-700 bg-obsidian-850 text-slate-300 hover:border-slate-500 hover:text-white"
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>SMC Layers</span>
        </button>

        <button
          onClick={onToggleReplay}
          className={`flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
            replayActive
              ? "border-sky-400 bg-sky-500/20 text-sky-300"
              : "border-obsidian-700 bg-obsidian-850 text-slate-300 hover:border-sky-500/60 hover:text-sky-300"
          }`}
        >
          <PlayCircle className="h-3.5 w-3.5" />
          <span>Replay</span>
        </button>

        <button
          onClick={onToggleTester}
          className={`flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
            testerOpen
              ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
              : "border-obsidian-700 bg-obsidian-850 text-slate-300 hover:border-emerald-500/60 hover:text-emerald-300"
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Strategy Tester</span>
        </button>

        <button
          onClick={onOpenNewsTab}
          title="Berita Emas & Kalender Ekonomi USD Real-Time"
          className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-semibold transition-colors ${
            news?.inBlackout
              ? "animate-pulse border-rose-500 bg-rose-500/20 text-rose-300"
              : "border-obsidian-700 bg-obsidian-850 text-slate-300 hover:border-amber-400/60 hover:text-amber-300"
          }`}
        >
          <Newspaper className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">
            {news?.inBlackout ? "NEWS BLACKOUT" : "News"}
          </span>
        </button>

        <button
          onClick={onToggleTheme}
          title="Ganti Palet Warna: Standard Dark Pro ↔ Cyberpunk Neon"
          className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-semibold transition-all ${
            theme === "cyberpunk"
              ? "border-[#00B2FF] bg-gradient-to-r from-[#00B2FF]/25 to-[#FF00CB]/25 text-[#5CD6FF] shadow-[0_0_12px_rgba(0,178,255,0.3)]"
              : "border-obsidian-700 bg-obsidian-850 text-slate-300 hover:border-gold-500/60 hover:text-gold-400"
          }`}
        >
          <Palette className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">
            {theme === "cyberpunk" ? "Cyberpunk" : "Standard"}
          </span>
        </button>

        <button
          onClick={onOpenParamsTab}
          title="Tuning Parameter SMC"
          className="flex h-7 items-center gap-1.5 rounded-md border border-obsidian-700 bg-obsidian-850 px-2 text-xs font-medium text-slate-300 hover:border-gold-500/60 hover:text-gold-400"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden 2xl:inline">Params</span>
        </button>

        <button
          onClick={onToggleRightPanel}
          title="Tampilkan / Sembunyikan Panel Inspektor"
          className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
            rightPanelOpen
              ? "border-obsidian-600 bg-obsidian-750 text-gold-400"
              : "border-obsidian-700 bg-obsidian-850 text-slate-400 hover:text-slate-200"
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" />
        </button>

        <div className="hidden md:flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
          <Activity className="h-3 w-3" />
          <span>NO-MT5</span>
        </div>
      </div>
    </header>
  );
}
