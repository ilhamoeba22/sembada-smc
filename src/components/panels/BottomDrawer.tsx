"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  FastForward,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { BacktestSummary, BacktestTrade, SetupPlan } from "@/lib/smc/types";
import { formatNyClock } from "@/lib/smc/sessions";

interface BottomDrawerProps {
  // Replay controls
  replayActive: boolean;
  replayPlaying: boolean;
  replayIndex: number;
  totalBars: number;
  replaySpeedMs: number;
  cutMode: boolean;
  currentBarTime: number | null;
  onTogglePlay: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onSeekReplay: (idx: number) => void;
  onChangeSpeed: (ms: number) => void;
  onToggleCutMode: () => void;
  onExitReplay: () => void;

  // Strategy Tester
  testerOpen: boolean;
  onCloseTester: () => void;
  backtest: BacktestSummary | null;
  backtestRunning: boolean;
  onRunBacktest: () => void;
  onSelectTrade: (trade: BacktestTrade, setup: SetupPlan | null) => void;
  selectedSetupId: string | null;
}

function MiniEquityCurve({ points }: { points: { time: number; cumR: number }[] }) {
  if (points.length < 2) {
    return (
      <div className="flex h-20 items-center justify-center text-[11px] text-slate-500">
        Belum cukup data trade untuk kurva ekuitas
      </div>
    );
  }
  const w = 420;
  const h = 76;
  const pad = 6;
  const vals = [0, ...points.map((p) => p.cumR)];
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(0.5, maxV - minV);

  const coords = vals.map((v, idx) => {
    const x = pad + (idx / (vals.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - minV) / span) * (h - pad * 2);
    return { x, y };
  });

  const zeroY = h - pad - ((0 - minV) / span) * (h - pad * 2);
  const pathD = coords.map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const lastVal = vals[vals.length - 1];
  const stroke = lastVal >= 0 ? "#10B981" : "#F43F5E";
  const areaD = `${pathD} L${coords[coords.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${coords[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-20 w-full">
      <line
        x1={pad}
        y1={zeroY}
        x2={w - pad}
        y2={zeroY}
        stroke="rgba(148,163,184,0.28)"
        strokeDasharray="3 3"
      />
      <path d={areaD} fill={lastVal >= 0 ? "rgba(16,185,129,0.14)" : "rgba(244,63,94,0.14)"} />
      <path d={pathD} fill="none" stroke={stroke} strokeWidth={1.8} />
    </svg>
  );
}

function formatUtcShort(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function BottomDrawer({
  replayActive,
  replayPlaying,
  replayIndex,
  totalBars,
  replaySpeedMs,
  cutMode,
  currentBarTime,
  onTogglePlay,
  onStepBack,
  onStepForward,
  onSeekReplay,
  onChangeSpeed,
  onToggleCutMode,
  onExitReplay,
  testerOpen,
  onCloseTester,
  backtest,
  backtestRunning,
  onRunBacktest,
  onSelectTrade,
  selectedSetupId,
}: BottomDrawerProps) {
  const [testerTab, setTesterTab] = useState<"trades" | "reasons">("trades");

  if (!replayActive && !testerOpen) return null;

  return (
    <div className="shrink-0 border-t border-obsidian-700 bg-obsidian-900">
      {/* BAR-BY-BAR REPLAY CONTROLS */}
      {replayActive && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-obsidian-700 bg-obsidian-950 px-3 py-1.5">
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-sky-500/20 px-2 py-0.5 text-[10.5px] font-bold text-sky-300 border border-sky-500/40">
              BAR REPLAY
            </span>

            <button
              onClick={onToggleCutMode}
              title="Klik candle di chart untuk pindah titik mulai replay"
              className={`flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium ${
                cutMode
                  ? "border-gold-400 bg-gold-500/20 text-gold-400"
                  : "border-obsidian-700 bg-obsidian-850 text-slate-300 hover:text-white"
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Potong</span>
            </button>

            <button
              onClick={onStepBack}
              title="Mundur 1 candle (ArrowLeft)"
              className="flex h-7 w-7 items-center justify-center rounded border border-obsidian-700 bg-obsidian-850 text-slate-300 hover:text-white"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={onTogglePlay}
              title="Play / Pause (Space)"
              className="flex h-7 items-center gap-1 rounded border border-sky-500/60 bg-sky-500/20 px-2.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/30"
            >
              {replayPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{replayPlaying ? "Pause" : "Play"}</span>
            </button>

            <button
              onClick={onStepForward}
              title="Maju 1 candle (ArrowRight)"
              className="flex h-7 w-7 items-center justify-center rounded border border-obsidian-700 bg-obsidian-850 text-slate-300 hover:text-white"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center gap-1 rounded border border-obsidian-700 bg-obsidian-850 px-1.5 py-0.5 text-[11px] text-slate-300">
              <FastForward className="h-3 w-3 text-slate-400" />
              {[
                { label: "1x", ms: 700 },
                { label: "2x", ms: 350 },
                { label: "5x", ms: 150 },
                { label: "10x", ms: 60 },
              ].map((sp) => (
                <button
                  key={sp.label}
                  onClick={() => onChangeSpeed(sp.ms)}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] ${
                    replaySpeedMs === sp.ms
                      ? "bg-gold-500 text-obsidian-950 font-bold"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>

          {/* Progress Slider */}
          <div className="flex flex-1 items-center gap-2.5 min-w-[200px] max-w-md">
            <input
              type="range"
              min={Math.min(80, Math.max(40, totalBars - 1))}
              max={Math.max(40, totalBars - 1)}
              value={replayIndex}
              onChange={(e) => onSeekReplay(Number(e.target.value))}
              className="flex-1 accent-sky-400"
            />
            <span className="font-mono text-[11px] text-slate-300 shrink-0">
              {replayIndex + 1}/{totalBars}
              {currentBarTime ? ` · ${formatNyClock(currentBarTime)}` : ""}
            </span>
          </div>

          <button
            onClick={onExitReplay}
            className="flex h-7 items-center gap-1 rounded border border-obsidian-700 bg-obsidian-850 px-2 text-xs text-slate-300 hover:border-rose-500/60 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
            <span>Tutup Replay</span>
          </button>
        </div>
      )}

      {/* STRATEGY TESTER PANEL */}
      {testerOpen && (
        <div className="flex h-64 flex-col bg-obsidian-900">
          {/* Header Tester */}
          <div className="flex items-center justify-between border-b border-obsidian-700 px-3 py-1.5">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-slate-100">
                SMC Strategy Tester (Auto-Backtest Kausal)
              </span>
              <div className="flex items-center gap-1 rounded bg-obsidian-950 p-0.5 text-[11px]">
                <button
                  onClick={() => setTesterTab("trades")}
                  className={`rounded px-2 py-0.5 font-semibold ${
                    testerTab === "trades"
                      ? "bg-obsidian-800 text-gold-400"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Daftar Trade ({backtest?.filledTickets ?? 0})
                </button>
                <button
                  onClick={() => setTesterTab("reasons")}
                  className={`rounded px-2 py-0.5 font-semibold ${
                    testerTab === "reasons"
                      ? "bg-obsidian-800 text-gold-400"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Reason Codes
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={onRunBacktest}
                disabled={backtestRunning}
                className="flex items-center gap-1.5 rounded border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${backtestRunning ? "animate-spin" : ""}`} />
                <span>{backtestRunning ? "Menghitung..." : "Jalankan Ulang Tester"}</span>
              </button>
              <button
                onClick={onCloseTester}
                className="rounded p-1 text-slate-400 hover:bg-obsidian-800 hover:text-white"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body Tester */}
          {backtest ? (
            <div className="flex flex-1 overflow-hidden">
              {/* Kiri: KPI + Mini Equity Curve */}
              <div className="flex w-80 shrink-0 flex-col justify-between border-r border-obsidian-700 bg-obsidian-950/60 p-2.5">
                <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                  <div className="rounded bg-obsidian-900 px-2 py-1">
                    <div className="text-[9.5px] text-slate-500">Total R</div>
                    <div
                      className={`font-bold ${
                        backtest.totalR >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {backtest.totalR >= 0 ? "+" : ""}
                      {backtest.totalR.toFixed(2)}R
                    </div>
                  </div>
                  <div className="rounded bg-obsidian-900 px-2 py-1">
                    <div className="text-[9.5px] text-slate-500">Profit Factor</div>
                    <div className="font-bold text-gold-400">{backtest.profitFactor.toFixed(2)}</div>
                  </div>
                  <div className="rounded bg-obsidian-900 px-2 py-1">
                    <div className="text-[9.5px] text-slate-500">Win Rate</div>
                    <div className="font-bold text-slate-100">
                      {backtest.winRatePct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded bg-obsidian-900 px-2 py-1">
                    <div className="text-[9.5px] text-slate-500">Pure WR (ex-BE)</div>
                    <div className="font-semibold text-emerald-300">
                      {backtest.pureWinRatePct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded bg-obsidian-900 px-2 py-1">
                    <div className="text-[9.5px] text-slate-500">Max DD</div>
                    <div className="font-semibold text-rose-400">
                      -{backtest.maxDrawdownR.toFixed(2)}R
                    </div>
                  </div>
                  <div className="rounded bg-obsidian-900 px-2 py-1">
                    <div className="text-[9.5px] text-slate-500">Setup (C/A/B)</div>
                    <div className="font-semibold text-sky-300">
                      {backtest.totalSetups} ({backtest.modelCCount}/{backtest.modelACount}/{backtest.modelBCount})
                    </div>
                  </div>
                </div>

                <div className="mt-1 rounded border border-obsidian-700/70 bg-obsidian-900/90 px-1.5 pt-1">
                  <div className="flex items-center justify-between px-1 text-[9.5px] text-slate-500">
                    <span>Kurva Ekuitas (Kumulatif R)</span>
                    <span>
                      W:{backtest.wins} · BE:{backtest.breakevens} · L:{backtest.losses}
                    </span>
                  </div>
                  <MiniEquityCurve points={backtest.equityCurve} />
                </div>
              </div>

              {/* Kanan: Tabel Trade / Reason Codes */}
              <div className="flex-1 overflow-auto">
                {testerTab === "trades" ? (
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="sticky top-0 bg-obsidian-950 text-[10px] uppercase text-slate-400">
                      <tr>
                        <th className="px-2.5 py-1.5">Waktu UTC</th>
                        <th className="px-2 py-1.5">Model</th>
                        <th className="px-2 py-1.5">Grd</th>
                        <th className="px-2 py-1.5">Arah</th>
                        <th className="px-2 py-1.5">Tiket</th>
                        <th className="px-2 py-1.5">POI</th>
                        <th className="px-2 py-1.5">Entry</th>
                        <th className="px-2 py-1.5">SL</th>
                        <th className="px-2 py-1.5">Close</th>
                        <th className="px-2 py-1.5">Hasil</th>
                        <th className="px-2.5 py-1.5 text-right">PnL (R)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-obsidian-800">
                      {backtest.trades.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="px-3 py-6 text-center text-slate-500">
                            Belum ada tiket terisi pada rentang dataset & parameter ini.
                          </td>
                        </tr>
                      ) : (
                        backtest.trades.map((tr) => {
                          const setupObj =
                            backtest.setups.find((s) => s.id === tr.setupId) ?? null;
                          const isSelected = selectedSetupId === tr.setupId;
                          return (
                            <tr
                              key={tr.id}
                              onClick={() => onSelectTrade(tr, setupObj)}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? "bg-gold-500/15"
                                  : "hover:bg-obsidian-800/80"
                              }`}
                            >
                              <td className="px-2.5 py-1 text-slate-300">
                                {formatUtcShort(tr.signalTime)}
                              </td>
                              <td className="px-2 py-1 text-slate-400">
                                {tr.model === "MODEL_C_ZONE_REJECT"
                                  ? "Mod-C"
                                  : tr.model === "MODEL_A_REVERSAL"
                                    ? "Mod-A"
                                    : "Mod-B"}
                              </td>
                              <td className="px-2 py-1 text-gold-400 font-bold">{tr.grade}</td>
                              <td
                                className={`px-2 py-1 font-bold ${
                                  tr.direction === "BUY" ? "text-emerald-400" : "text-rose-400"
                                }`}
                              >
                                {tr.direction}
                              </td>
                              <td className="px-2 py-1 text-slate-300">{tr.ticketName}</td>
                              <td className="px-2 py-1 text-sky-300">{tr.confluenceSource}</td>
                              <td className="px-2 py-1 text-slate-200">
                                {tr.entryPrice.toFixed(2)}
                              </td>
                              <td className="px-2 py-1 text-rose-400/90">{tr.sl.toFixed(2)}</td>
                              <td className="px-2 py-1 text-slate-300">
                                {tr.closePrice.toFixed(2)}
                              </td>
                              <td className="px-2 py-1">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    tr.closeReason === "TP1" || tr.closeReason === "TP2"
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : tr.closeReason === "BE"
                                        ? "bg-amber-500/20 text-amber-300"
                                        : tr.closeReason === "SL"
                                          ? "bg-rose-500/20 text-rose-300"
                                          : "bg-slate-700 text-slate-300"
                                  }`}
                                >
                                  {tr.closeReason}
                                </span>
                              </td>
                              <td
                                className={`px-2.5 py-1 text-right font-bold ${
                                  tr.pnlR > 0
                                    ? "text-emerald-400"
                                    : tr.pnlR < 0
                                      ? "text-rose-400"
                                      : "text-slate-400"
                                }`}
                              >
                                {tr.pnlR > 0 ? "+" : ""}
                                {tr.pnlR.toFixed(2)}R
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                ) : (
                  <div className="p-3 space-y-1.5">
                    <div className="text-[11px] text-slate-400 mb-2">
                      Distribusi Reason Code dari {backtest.barsEvaluated} bar dievaluasi:
                    </div>
                    {backtest.reasonBreakdown.map((r) => (
                      <div key={r.code} className="flex items-center gap-3 font-mono text-[11px]">
                        <span className="w-44 truncate text-slate-200">{r.code}</span>
                        <div className="h-2 flex-1 overflow-hidden rounded bg-obsidian-800">
                          <div
                            className={`h-full ${
                              r.code.startsWith("APPROVE")
                                ? "bg-emerald-400"
                                : r.code.startsWith("WAIT")
                                  ? "bg-sky-400"
                                  : "bg-slate-500"
                            }`}
                            style={{ width: `${Math.min(100, r.pct)}%` }}
                          />
                        </div>
                        <span className="w-24 text-right text-slate-400">
                          {r.count} ({r.pct.toFixed(1)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
              {backtestRunning
                ? "Menjalankan simulasi kausal SMC..."
                : "Klik 'Jalankan Ulang Tester' untuk menjalankan simulasi pada dataset ini."}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
