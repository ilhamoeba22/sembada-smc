"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  DEFAULT_SMC_CONFIG,
  NewsFeedPayload,
  SetupPlan,
  SmcAnalysisResult,
  SmcConfig,
} from "@/lib/smc/types";
import { ThemeMode } from "@/lib/smc/theme";
import { formatNyClock } from "@/lib/smc/sessions";

export type InspectorTab = "pipeline" | "setup" | "news" | "params";

interface RightInspectorPanelProps {
  tab: InspectorTab;
  onTabChange: (t: InspectorTab) => void;
  analysis: SmcAnalysisResult | null;
  selectedSetup: SetupPlan | null;
  onClearSelectedSetup: () => void;
  cfg: SmcConfig;
  onChangeCfg: (next: SmcConfig) => void;
  news: NewsFeedPayload | null;
  newsLoading: boolean;
  onRefreshNews: () => void;
  onJumpToTime: (unixSec: number) => void;
  theme: ThemeMode;
  onChangeTheme: (t: ThemeMode) => void;
}

function formatWibDateTime(unixSec: number): string {
  const d = new Date((unixSec + 7 * 3600) * 1000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${dd}/${mm} ${hh}:${mi} WIB`;
}

function formatRelativeTime(unixSec: number): string {
  const diff = Math.floor(Date.now() / 1000) - unixSec;
  if (diff < 0) {
    const abs = Math.abs(diff);
    const hrs = Math.floor(abs / 3600);
    const mins = Math.floor((abs % 3600) / 60);
    return hrs > 0 ? `dlm ${hrs}j ${mins}m` : `dlm ${mins}m`;
  }
  if (diff < 60) return "baru saja";
  if (diff < 3600) return `${Math.floor(diff / 60)}m lalu`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}j lalu`;
  return `${Math.floor(diff / 86400)}h lalu`;
}

export function RightInspectorPanel({
  tab,
  onTabChange,
  analysis,
  selectedSetup,
  onClearSelectedSetup,
  cfg,
  onChangeCfg,
  news,
  newsLoading,
  onRefreshNews,
  onJumpToTime,
  theme,
  onChangeTheme,
}: RightInspectorPanelProps) {
  const [accountEquity, setAccountEquity] = useState(1000);
  const [riskPct, setRiskPct] = useState(1.0);

  const displayedSetup = selectedSetup ?? analysis?.activeSetup ?? null;

  const activeObCount =
    analysis?.orderBlocks.filter((o) => o.status === "UNMITIGATED").length ?? 0;
  const activeBreakerCount =
    analysis?.orderBlocks.filter(
      (o) => o.status === "BREAKER" && o.breakerStatus !== "INVALIDATED"
    ).length ?? 0;
  const activeFvgCount =
    analysis?.fvgs.filter((f) => f.status === "UNMITIGATED" || f.status === "PARTIAL").length ?? 0;
  const activeIfvgCount =
    analysis?.fvgs.filter((f) => f.status === "INVERSION" && f.inversionStatus !== "INVALIDATED")
      .length ?? 0;
  const activeLiqCount =
    analysis?.liquidityPools.filter((p) => p.status === "ACTIVE").length ?? 0;
  const mtfCount =
    (analysis?.mtfOrderBlocks.length ?? 0) + (analysis?.mtfFvgs.length ?? 0);

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-obsidian-700 bg-obsidian-900">
      {/* Tab Header */}
      <div className="grid grid-cols-4 border-b border-obsidian-700 bg-obsidian-950 p-1 gap-0.5">
        {(
          [
            { id: "pipeline", label: "Pipeline" },
            { id: "setup", label: displayedSetup ? "Setup ★" : "Setup" },
            { id: "news", label: news?.inBlackout ? "News !" : "News" },
            { id: "params", label: "Params" },
          ] as { id: InspectorTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => onTabChange(t.id)}
            className={`rounded py-1.5 text-[11px] font-semibold transition-colors ${
              tab === t.id
                ? "bg-obsidian-800 text-gold-400 shadow-sm"
                : t.id === "news" && news?.inBlackout
                  ? "text-rose-400 animate-pulse"
                  : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* ================= TAB 1: PIPELINE ================= */}
        {tab === "pipeline" && analysis && (
          <>
            {/* Status Keputusan Utama */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Status Evaluasi SMC
                </span>
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                    analysis.decision === "APPROVE"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                      : analysis.decision === "WAIT"
                        ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                        : "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                  }`}
                >
                  {analysis.decision}
                </span>
              </div>
              <div className="mt-1.5 font-mono text-xs font-semibold text-slate-200">
                {analysis.reasonCode}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="rounded bg-obsidian-900 px-2 py-1">
                  <div className="text-[9.5px] text-slate-500">Sesi NY</div>
                  <div className="font-semibold text-slate-200">
                    {analysis.killzoneName ? `${analysis.killzoneName} KZ` : analysis.sessionLabel}
                  </div>
                </div>
                <div className="rounded bg-obsidian-900 px-2 py-1">
                  <div className="text-[9.5px] text-slate-500">Waktu Candle</div>
                  <div className="font-mono font-semibold text-gold-400">
                    {formatNyClock(analysis.lastTime)}
                  </div>
                </div>
              </div>
            </div>

            {/* Pure SMC HTF Order Flow (H4 + H1) & Power of 3 AMD */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Pure SMC Order Flow & AMD
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                    analysis.htfAligned
                      ? "bg-emerald-500/15 text-emerald-400"
                      : cfg.models.requireHtfAlignment
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-sky-500/15 text-sky-300"
                  }`}
                >
                  {analysis.htfAligned
                    ? "H4+H1 ALIGNED"
                    : cfg.models.requireHtfAlignment
                      ? "HTF CONFLICT"
                      : "SCALP FLOW"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-[9px] text-slate-500">H4 Narrative</div>
                  <div
                    className={`mt-0.5 flex items-center gap-0.5 font-bold ${
                      analysis.biasH4 > 0
                        ? "text-emerald-400"
                        : analysis.biasH4 < 0
                          ? "text-rose-400"
                          : "text-slate-400"
                    }`}
                  >
                    {analysis.biasH4 > 0 ? "BULL ▲" : analysis.biasH4 < 0 ? "BEAR ▼" : "NEUT"}
                  </div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-[9px] text-slate-500">H1 Flow</div>
                  <div
                    className={`mt-0.5 flex items-center gap-0.5 font-bold ${
                      analysis.biasH1 > 0
                        ? "text-emerald-400"
                        : analysis.biasH1 < 0
                          ? "text-rose-400"
                          : "text-slate-400"
                    }`}
                  >
                    {analysis.biasH1 > 0 ? (
                      <TrendingUp className="h-3 w-3" />
                    ) : analysis.biasH1 < 0 ? (
                      <TrendingDown className="h-3 w-3" />
                    ) : null}
                    <span>
                      {analysis.biasH1 > 0 ? "BULL" : analysis.biasH1 < 0 ? "BEAR" : "NEUT"}
                    </span>
                  </div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-[9px] text-slate-500">
                    {analysis.timeframe} Struct
                  </div>
                  <div
                    className={`mt-0.5 font-bold ${
                      analysis.biasChart > 0
                        ? "text-emerald-400"
                        : analysis.biasChart < 0
                          ? "text-rose-400"
                          : "text-slate-400"
                    }`}
                  >
                    {analysis.biasChart > 0 ? "UP" : analysis.biasChart < 0 ? "DOWN" : "RANGE"}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between rounded bg-obsidian-900 px-2 py-1.5 text-[11px]">
                <span className="text-slate-400">00:00 NY Open</span>
                <span className="font-mono font-semibold text-gold-400">
                  {analysis.midnightOpen ? analysis.midnightOpen.toFixed(2) : "—"}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                    analysis.amdZone === "DISCOUNT_BELOW_OPEN"
                      ? "bg-emerald-500/15 text-emerald-400"
                      : analysis.amdZone === "PREMIUM_ABOVE_OPEN"
                        ? "bg-rose-500/15 text-rose-400"
                        : "bg-slate-700 text-slate-400"
                  }`}
                >
                  {analysis.amdZone === "DISCOUNT_BELOW_OPEN"
                    ? "DISCOUNT"
                    : analysis.amdZone === "PREMIUM_ABOVE_OPEN"
                      ? "PREMIUM"
                      : "N/A"}
                </span>
              </div>
            </div>

            {/* 8-Step SMC Pipeline Checklist */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5">
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                SMC Pipeline Checklist (8 Tahap)
              </div>
              <div className="space-y-1.5">
                {analysis.pipeline.map((step) => (
                  <div
                    key={step.id}
                    className="rounded border border-obsidian-700/70 bg-obsidian-900/90 px-2 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-200">
                        {step.label}
                      </span>
                      {step.status === "PASS" && (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      )}
                      {step.status === "WAIT" && (
                        <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      )}
                      {step.status === "FAIL" && (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      )}
                      {step.status === "INFO" && (
                        <Info className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      )}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-slate-400">{step.detail}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Ringkasan Jumlah Zona Aktif */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5">
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Zona Institusional Aktif di Chart
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[11px]">
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-emerald-400 font-bold">{activeObCount}</div>
                  <div className="text-[9.5px] text-slate-500">Fresh OB</div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-fuchsia-400 font-bold">{activeBreakerCount}</div>
                  <div className="text-[9.5px] text-slate-500">Breaker</div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-sky-400 font-bold">{activeFvgCount}</div>
                  <div className="text-[9.5px] text-slate-500">FVG</div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-teal-300 font-bold">{activeIfvgCount}</div>
                  <div className="text-[9.5px] text-slate-500">IFVG</div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-gold-400 font-bold">{activeLiqCount}</div>
                  <div className="text-[9.5px] text-slate-500">Liq Pools</div>
                </div>
                <div className="rounded bg-obsidian-900 p-1.5">
                  <div className="text-indigo-400 font-bold">{mtfCount}</div>
                  <div className="text-[9.5px] text-slate-500">MTF HTF</div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: SETUP PLAN ================= */}
        {tab === "setup" && (
          <>
            {selectedSetup && (
              <div className="flex items-center justify-between rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-300">
                <span>Menampilkan Setup Historis dari Tester</span>
                <button
                  onClick={onClearSelectedSetup}
                  className="font-bold underline hover:text-white"
                >
                  Reset
                </button>
              </div>
            )}

            {displayedSetup ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-3">
                  <div className="flex items-center justify-between">
                    <span
                      className={`rounded px-2 py-0.5 text-xs font-bold ${
                        displayedSetup.direction === "BUY"
                          ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                          : "bg-rose-500/20 text-rose-400 border border-rose-500/40"
                      }`}
                    >
                      {displayedSetup.direction} XAUUSD
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-gold-500/20 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-gold-400">
                        Grade {displayedSetup.grade}
                      </span>
                      <span className="rounded bg-obsidian-750 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                        {displayedSetup.model === "MODEL_C_ZONE_REJECT"
                          ? "Model C"
                          : displayedSetup.model === "MODEL_A_REVERSAL"
                            ? "Model A"
                            : "Model B"}
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 text-[11px] text-slate-400">
                    {displayedSetup.model === "MODEL_C_ZONE_REJECT"
                      ? "Zone-to-Zone Tap + Rejection"
                      : displayedSetup.model === "MODEL_A_REVERSAL"
                        ? "Liquidity Sweep Reversal"
                        : "BOS Trend Continuation"}{" "}
                    · POI: <span className="text-sky-300 font-semibold">{displayedSetup.confluenceSource}</span>
                  </div>

                  {/* Level Entry, SL, TP1, TP2 */}
                  <div className="mt-3 space-y-1.5 font-mono text-xs">
                    {displayedSetup.tickets.map((tk) => (
                      <div
                        key={tk.name}
                        className="flex items-center justify-between rounded bg-gold-500/10 px-2.5 py-1.5 border border-gold-500/30"
                      >
                        <span className="text-gold-400 font-semibold">
                          {displayedSetup.executionMode === "MARKET_NEXT_BAR" ? "Zone" : "Limit"}{" "}
                          {tk.name} ({Math.round(tk.weight * 100)}%)
                        </span>
                        <span className="font-bold text-white">{tk.price.toFixed(2)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between rounded bg-rose-500/10 px-2.5 py-1.5 border border-rose-500/30">
                      <span className="text-rose-400 flex items-center gap-1">
                        <ShieldAlert className="h-3.5 w-3.5" /> Structural SL
                      </span>
                      <span className="font-bold text-rose-300">{displayedSetup.sl.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center justify-between rounded bg-emerald-500/10 px-2.5 py-1.5 border border-emerald-500/30">
                      <span className="text-emerald-400 flex items-center gap-1">
                        <Target className="h-3.5 w-3.5" /> TP1 (T1 Close + BE+)
                      </span>
                      <span className="font-bold text-emerald-300">
                        {displayedSetup.tp1.toFixed(2)} (+{displayedSetup.rrTp1}R)
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded bg-emerald-500/15 px-2.5 py-1.5 border border-emerald-400/40">
                      <span className="text-emerald-300 flex items-center gap-1">
                        <Target className="h-3.5 w-3.5" /> TP2 (T2 Runner)
                      </span>
                      <span className="font-bold text-emerald-200">
                        {displayedSetup.tp2.toFixed(2)} (+{displayedSetup.rrTp2}R)
                      </span>
                    </div>
                  </div>

                  {/* Catatan Konfluensi */}
                  <div className="mt-3 border-t border-obsidian-700 pt-2.5 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Alasan & Konfluensi
                    </div>
                    {displayedSetup.notes.map((note, idx) => (
                      <div key={idx} className="text-[11px] text-slate-300">
                        • {note}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Kalkulator Risiko Manual (Pure Planning — Tanpa Koneksi Broker) */}
                <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-3">
                  <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                    Kalkulator Risiko Manual (Simulasi)
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="block">
                      <span className="text-[10px] text-slate-400">Modal ($)</span>
                      <input
                        type="number"
                        min={10}
                        step={50}
                        value={accountEquity}
                        onChange={(e) => setAccountEquity(Math.max(1, Number(e.target.value)))}
                        className="mt-0.5 w-full rounded border border-obsidian-700 bg-obsidian-950 px-2 py-1 font-mono text-xs text-white outline-none focus:border-gold-500"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10px] text-slate-400">Risiko (%)</span>
                      <input
                        type="number"
                        min={0.1}
                        max={10}
                        step={0.1}
                        value={riskPct}
                        onChange={(e) => setRiskPct(Math.max(0.1, Number(e.target.value)))}
                        className="mt-0.5 w-full rounded border border-obsidian-700 bg-obsidian-950 px-2 py-1 font-mono text-xs text-white outline-none focus:border-gold-500"
                      />
                    </label>
                  </div>
                  {(() => {
                    const entryRef =
                      displayedSetup.tickets[0]?.price ??
                      (displayedSetup.zLower + displayedSetup.zUpper) / 2;
                    const slDist = Math.max(0.01, Math.abs(entryRef - displayedSetup.sl));
                    const riskUsd = (accountEquity * riskPct) / 100;
                    // Standar XAUUSD: 1.00 lot = 100 oz -> $100 per $1 pergerakan
                    const totalLots = Math.floor((riskUsd / (slDist * 100)) * 100) / 100;
                    const potentialTp1Usd = riskUsd * 0.5 * displayedSetup.rrTp1;
                    const potentialTp2Usd = riskUsd * 0.5 * displayedSetup.rrTp2;
                    return (
                      <div className="mt-2.5 space-y-1 rounded bg-obsidian-900 p-2 font-mono text-[11px]">
                        <div className="flex justify-between">
                          <span className="text-slate-400">Jarak SL:</span>
                          <span className="text-slate-200">${slDist.toFixed(2)} / oz</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Maks Risiko:</span>
                          <span className="text-rose-400">-${riskUsd.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Est. Total Lot (Std):</span>
                          <span className="font-bold text-gold-400">{totalLots.toFixed(2)} lot</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Est. Profit TP1+TP2:</span>
                          <span className="font-bold text-emerald-400">
                            +${(potentialTp1Usd + potentialTp2Usd).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-obsidian-700 bg-obsidian-850/50 p-5 text-center">
                <div className="text-xs font-semibold text-slate-300">
                  Belum Ada Setup Aktif di Candle Terakhir
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                  Engine SMC hanya menerbitkan setup saat seluruh syarat konfluensi (H1 Bias → Sweep/BOS → Displacement → POI ∩ OTE → EQ Discount/Premium) terpenuhi.
                </p>
                <p className="mt-2 text-[11px] text-gold-400">
                  Tip: Buka <b>Strategy Tester</b> di bawah lalu klik salah satu setup historis untuk memeriksa visual kotak Entry/SL/TP & Fib OTE di chart!
                </p>
              </div>
            )}
          </>
        )}

        {/* ================= TAB 3: REAL-TIME NEWS & KALENDER USD ================= */}
        {tab === "news" && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                Berita Emas & Kalender USD
              </span>
              <button
                onClick={onRefreshNews}
                disabled={newsLoading}
                className="flex items-center gap-1 rounded border border-obsidian-700 bg-obsidian-850 px-2 py-0.5 text-[10.5px] text-slate-300 hover:border-gold-500 hover:text-gold-400 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${newsLoading ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>
            </div>

            {/* Status Blackout Berita */}
            <div
              className={`rounded-lg border p-2.5 ${
                news?.inBlackout
                  ? "border-rose-500/60 bg-rose-500/15"
                  : "border-obsidian-700 bg-obsidian-850"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Filter News Blackout (±15m)
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    news?.inBlackout
                      ? "bg-rose-500 text-white"
                      : "bg-emerald-500/20 text-emerald-400"
                  }`}
                >
                  {news?.inBlackout ? "BLACKOUT AKTIF" : "AMAN"}
                </span>
              </div>
              {news?.blackoutEvent ? (
                <div className="mt-1.5 text-[11px] font-semibold text-rose-200">
                  ⚠ {news.blackoutEvent.title} ({formatWibDateTime(news.blackoutEvent.time)})
                </div>
              ) : news?.nextHighEvent ? (
                <div className="mt-1.5 text-[11px] text-slate-300">
                  Event High-Impact berikutnya:{" "}
                  <span className="font-semibold text-gold-400">{news.nextHighEvent.title}</span>{" "}
                  <span className="font-mono text-[10.5px] text-slate-400">
                    ({formatRelativeTime(news.nextHighEvent.time)} ·{" "}
                    {formatWibDateTime(news.nextHighEvent.time)})
                  </span>
                </div>
              ) : (
                <div className="mt-1.5 text-[11px] text-slate-400">
                  Tidak ada jadwal High-Impact USD dalam waktu dekat.
                </div>
              )}
            </div>

            {/* Kalender Ekonomi USD */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-gold-400">
                  Kalender USD (ForexFactory)
                </span>
                <span className="text-[10px] text-slate-500">
                  {news?.events.length ?? 0} event
                </span>
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {!news || news.events.length === 0 ? (
                  <div className="py-3 text-center text-[11px] text-slate-500">
                    {newsLoading ? "Memuat kalender USD..." : "Belum ada jadwal event USD."}
                  </div>
                ) : (
                  news.events.map((ev) => {
                    const isPast = ev.time < Math.floor(Date.now() / 1000);
                    return (
                      <button
                        key={ev.id}
                        onClick={() => onJumpToTime(ev.time)}
                        className={`w-full rounded border px-2 py-1.5 text-left transition-colors ${
                          isPast
                            ? "border-obsidian-700/50 bg-obsidian-900/50 opacity-75 hover:opacity-100"
                            : "border-obsidian-700 bg-obsidian-900 hover:border-gold-500/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-[11px] font-semibold text-slate-200">
                            {ev.title}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                              ev.impact === "High"
                                ? "bg-rose-500/20 text-rose-400 border border-rose-500/40"
                                : ev.impact === "Medium"
                                  ? "bg-amber-500/15 text-amber-300"
                                  : "bg-slate-700/60 text-slate-400"
                            }`}
                          >
                            {ev.impact.toUpperCase()}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                          <span>{formatWibDateTime(ev.time)}</span>
                          <span>
                            Fcst: <b className="text-slate-200">{ev.forecast}</b> · Prev:{" "}
                            {ev.previous}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Breaking Headlines Emas & Federal Reserve */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  Headline Emas & Federal Reserve (Live RSS)
                </span>
                <span className="text-[10px] text-slate-500">
                  {news?.headlines.length ?? 0} berita
                </span>
              </div>
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {!news || news.headlines.length === 0 ? (
                  <div className="py-3 text-center text-[11px] text-slate-500">
                    {newsLoading ? "Memuat headline pasar..." : "Belum ada headline tersedia."}
                  </div>
                ) : (
                  news.headlines.map((item) => (
                    <a
                      key={item.id}
                      href={item.link || "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded border border-obsidian-700/70 bg-obsidian-900/90 px-2 py-1.5 transition-colors hover:border-sky-500/60"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <span className="text-[11px] font-medium leading-snug text-slate-200">
                          {item.title}
                        </span>
                        <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-obsidian-800 px-1 py-0.5 text-sky-300">
                            {item.tag}
                          </span>
                          <span>{item.source}</span>
                        </div>
                        <span>{formatRelativeTime(item.time)}</span>
                      </div>
                    </a>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 4: PARAMETER TUNING & TEMA ================= */}
        {tab === "params" && (
          <div className="space-y-3 text-xs">
            {/* Pilihan Palet Warna Tema */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-gold-400">
                Palet Warna Chart & UI
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => onChangeTheme("standard")}
                  className={`rounded-md border px-2 py-2 text-left transition-all ${
                    theme === "standard"
                      ? "border-gold-500 bg-gold-500/15 text-white"
                      : "border-obsidian-700 bg-obsidian-900 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <div className="text-[11px] font-bold">Standard Dark Pro</div>
                  <div className="mt-1 flex items-center gap-1">
                    <span className="h-2 w-4 rounded-sm bg-[#10B981]" />
                    <span className="h-2 w-4 rounded-sm bg-[#F43F5E]" />
                    <span className="h-2 w-4 rounded-sm bg-[#F5C451]" />
                  </div>
                </button>
                <button
                  onClick={() => onChangeTheme("cyberpunk")}
                  className={`rounded-md border px-2 py-2 text-left transition-all ${
                    theme === "cyberpunk"
                      ? "border-[#00B2FF] bg-gradient-to-br from-[#00B2FF]/20 to-[#FF00CB]/20 text-white shadow-[0_0_12px_rgba(0,178,255,0.25)]"
                      : "border-obsidian-700 bg-obsidian-900 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <div className="text-[11px] font-bold">Cyberpunk Neon</div>
                  <div className="mt-1 flex items-center gap-1">
                    <span className="h-2 w-4 rounded-sm bg-[#00B2FF]" />
                    <span className="h-2 w-4 rounded-sm bg-[#FF00CB]" />
                    <span className="h-2 w-4 rounded-sm bg-[#FACC15]" />
                  </div>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                Tuning Real-Time Engine SMC
              </span>
              <button
                onClick={() => onChangeCfg(DEFAULT_SMC_CONFIG)}
                className="flex items-center gap-1 rounded border border-obsidian-700 bg-obsidian-850 px-2 py-0.5 text-[10.5px] text-slate-300 hover:border-gold-500 hover:text-gold-400"
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </button>
            </div>

            {/* Model & Filter Toggles */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gold-400">
                Model & Filter Pure SMC
              </div>
              {(
                [
                  ["modelCZoneReject", "Model C: Zone-to-Zone Tap + Rejection"],
                  ["modelAReversal", "Model A: Liquidity Sweep Reversal"],
                  ["modelBContinuation", "Model B: Protected Swing BOS Continuation"],
                  ["requireHtfAlignment", "Wajib Selaras Order Flow H4 + H1"],
                  ["killzoneOnly", "Hanya Killzone (LDN 02-05 & NY AM/SB 07-11)"],
                  ["avoidSundayOpen", "Proteksi Sunday Asia Open"],
                  ["requireAmdMidnightFilter", "Wajib Selaras 00:00 NY Midnight Open"],
                  ["requireIdmForModelB", "Wajib Inducement (IDM) untuk Model B"],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="flex cursor-pointer items-center justify-between py-0.5">
                  <span className="text-[11px] text-slate-200">{lbl}</span>
                  <input
                    type="checkbox"
                    checked={cfg.models[k]}
                    onChange={() =>
                      onChangeCfg({
                        ...cfg,
                        models: { ...cfg.models, [k]: !cfg.models[k] },
                      })
                    }
                    className="h-3.5 w-3.5 accent-gold-500"
                  />
                </label>
              ))}

              {/* Minimum Institutional Setup Grade */}
              <div className="pt-1.5 border-t border-obsidian-700/70">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="text-slate-300">Minimum Grade Setup SMC</span>
                  <span className="font-mono text-gold-400 font-bold">
                    {cfg.models.minGrade === "B" ? "Semua (A+/A/B)" : `Min ${cfg.models.minGrade}`}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { v: "A+", label: "A+ Saja" },
                      { v: "A", label: "Min A (Rek)" },
                      { v: "B", label: "Semua (B)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.v}
                      onClick={() =>
                        onChangeCfg({
                          ...cfg,
                          models: { ...cfg.models, minGrade: opt.v },
                        })
                      }
                      className={`rounded border py-1 text-[10.5px] font-semibold transition-colors ${
                        cfg.models.minGrade === opt.v
                          ? "border-gold-500 bg-gold-500/20 text-gold-400"
                          : "border-obsidian-700 bg-obsidian-900 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Zona OB & FVG */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Order Block & FVG Presisi
              </div>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[11px] text-slate-200">Gabung Multi-Candle OB (ICT)</span>
                <input
                  type="checkbox"
                  checked={cfg.ob.mergeConsecutive}
                  onChange={() =>
                    onChangeCfg({
                      ...cfg,
                      ob: { ...cfg.ob, mergeConsecutive: !cfg.ob.mergeConsecutive },
                    })
                  }
                  className="h-3.5 w-3.5 accent-gold-500"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[11px] text-slate-200">Refined Body-to-Wick OB</span>
                <input
                  type="checkbox"
                  checked={cfg.ob.refinedBodyMode}
                  onChange={() =>
                    onChangeCfg({
                      ...cfg,
                      ob: { ...cfg.ob, refinedBodyMode: !cfg.ob.refinedBodyMode },
                    })
                  }
                  className="h-3.5 w-3.5 accent-gold-500"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[11px] text-slate-200">Breaker Block (BB) Otomatis</span>
                <input
                  type="checkbox"
                  checked={cfg.ob.enableBreakerBlock}
                  onChange={() =>
                    onChangeCfg({
                      ...cfg,
                      ob: { ...cfg.ob, enableBreakerBlock: !cfg.ob.enableBreakerBlock },
                    })
                  }
                  className="h-3.5 w-3.5 accent-gold-500"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[11px] text-slate-200">Inversion FVG (IFVG) Otomatis</span>
                <input
                  type="checkbox"
                  checked={cfg.fvg.enableIfvg}
                  onChange={() =>
                    onChangeCfg({
                      ...cfg,
                      fvg: { ...cfg.fvg, enableIfvg: !cfg.fvg.enableIfvg },
                    })
                  }
                  className="h-3.5 w-3.5 accent-gold-500"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[11px] text-slate-200">Shrinking FVG (Pangkas Partial)</span>
                <input
                  type="checkbox"
                  checked={cfg.fvg.shrinkOnPartialFill}
                  onChange={() =>
                    onChangeCfg({
                      ...cfg,
                      fvg: { ...cfg.fvg, shrinkOnPartialFill: !cfg.fvg.shrinkOnPartialFill },
                    })
                  }
                  className="h-3.5 w-3.5 accent-gold-500"
                />
              </label>
            </div>

            {/* Numeric Sliders */}
            <div className="rounded-lg border border-obsidian-700 bg-obsidian-850 p-2.5 space-y-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                Parameter Struktur, SL & Target
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Sweep Lookback (bar)</span>
                  <span className="font-mono text-gold-400">{cfg.liquidity.sweepLookbackBars}</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={48}
                  step={2}
                  value={cfg.liquidity.sweepLookbackBars}
                  onChange={(e) =>
                    onChangeCfg({
                      ...cfg,
                      liquidity: { ...cfg.liquidity, sweepLookbackBars: Number(e.target.value) },
                    })
                  }
                  className="w-full accent-gold-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">MSS Freshness (bar)</span>
                  <span className="font-mono text-gold-400">{cfg.mss.freshBars}</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={16}
                  step={1}
                  value={cfg.mss.freshBars}
                  onChange={(e) =>
                    onChangeCfg({
                      ...cfg,
                      mss: { ...cfg.mss, freshBars: Number(e.target.value) },
                    })
                  }
                  className="w-full accent-gold-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">SL Buffer (ATR)</span>
                  <span className="font-mono text-gold-400">{cfg.sl.bufferAtr.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.6}
                  step={0.05}
                  value={cfg.sl.bufferAtr}
                  onChange={(e) =>
                    onChangeCfg({
                      ...cfg,
                      sl: { ...cfg.sl, bufferAtr: Number(e.target.value) },
                    })
                  }
                  className="w-full accent-gold-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">TP1 Min R:R</span>
                  <span className="font-mono text-gold-400">{cfg.tp.minRrTp1.toFixed(1)}R</span>
                </div>
                <input
                  type="range"
                  min={1.0}
                  max={2.5}
                  step={0.1}
                  value={cfg.tp.minRrTp1}
                  onChange={(e) =>
                    onChangeCfg({
                      ...cfg,
                      tp: { ...cfg.tp, minRrTp1: Number(e.target.value) },
                    })
                  }
                  className="w-full accent-gold-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">External Swing Fractal (n)</span>
                  <span className="font-mono text-gold-400">{cfg.swings.externalN}</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={8}
                  step={1}
                  value={cfg.swings.externalN}
                  onChange={(e) =>
                    onChangeCfg({
                      ...cfg,
                      swings: { ...cfg.swings, externalN: Number(e.target.value) },
                    })
                  }
                  className="w-full accent-gold-500"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
