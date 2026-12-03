"use client";

import React from "react";
import { X } from "lucide-react";
import { DEFAULT_LAYERS, LayerVisibility } from "@/lib/smc/types";

interface LayerPopoverProps {
  layers: LayerVisibility;
  onChange: (next: LayerVisibility) => void;
  onClose: () => void;
}

const GROUPS: {
  title: string;
  items: { key: keyof LayerVisibility; label: string; color: string }[];
}[] = [
  {
    title: "Market Structure & Inducement",
    items: [
      { key: "externalStructure", label: "External BOS / CHoCH & Swing Tags", color: "bg-emerald-400" },
      { key: "internalStructure", label: "Internal iBOS / iCHoCH", color: "bg-emerald-300/70" },
      { key: "inducement", label: "Inducement (IDM ✓)", color: "bg-gold-400" },
    ],
  },
  {
    title: "Institutional POI Zones",
    items: [
      { key: "orderBlocks", label: "Order Blocks (OB + 50% Mean Threshold)", color: "bg-emerald-500" },
      { key: "breakerBlocks", label: "Breaker Blocks (BB+ / BB-)", color: "bg-fuchsia-400" },
      { key: "fvg", label: "Fair Value Gap (FVG + CE 50%)", color: "bg-sky-400" },
      { key: "ifvg", label: "Inversion FVG (IFVG)", color: "bg-teal-300" },
      { key: "mtfHtfZones", label: "MTF HTF Projected Zones [H1 / M15]", color: "bg-indigo-400" },
    ],
  },
  {
    title: "Liquidity, Range & Killzones",
    items: [
      { key: "liquidityPools", label: "Liquidity Pools (PWH/PDH/Asia/London/EQH)", color: "bg-rose-400" },
      { key: "sweeps", label: "Liquidity Sweep Markers (× SWEEP)", color: "bg-rose-500" },
      { key: "dealingRange", label: "True Dealing Range (Premium / EQ / Discount)", color: "bg-gold-500" },
      { key: "killzones", label: "NY Killzone Bands (Asia / LDN / NY AM)", color: "bg-sky-500" },
      { key: "midnightOpen", label: "NY Midnight Open 00:00 (Power of 3 AMD)", color: "bg-amber-400" },
    ],
  },
  {
    title: "Entry Setup, Berita & Kebersihan Chart",
    items: [
      { key: "oteFib", label: "OTE Fibonacci Leg & Confluence Zone Z", color: "bg-cyan-400" },
      { key: "setupPlanBox", label: "Setup Plan Box (T1/T2, SL, TP1, TP2)", color: "bg-emerald-400" },
      { key: "newsEvents", label: "Marker Berita USD High/Med di Chart", color: "bg-rose-500" },
      { key: "showHistoricalMitigated", label: "Tampilkan Zona Mitigated / Histori", color: "bg-slate-400" },
    ],
  },
];

export function LayerPopover({ layers, onChange, onClose }: LayerPopoverProps) {
  const toggle = (k: keyof LayerVisibility) => onChange({ ...layers, [k]: !layers[k] });

  const applyPreset = (preset: "full" | "sniper" | "clean") => {
    if (preset === "full") {
      onChange({ ...DEFAULT_LAYERS });
    } else if (preset === "sniper") {
      onChange({
        externalStructure: true,
        internalStructure: false,
        inducement: true,
        orderBlocks: true,
        breakerBlocks: true,
        fvg: true,
        ifvg: true,
        liquidityPools: true,
        sweeps: true,
        dealingRange: true,
        oteFib: true,
        killzones: true,
        midnightOpen: true,
        mtfHtfZones: false,
        setupPlanBox: true,
        newsEvents: true,
        showHistoricalMitigated: false,
      });
    } else {
      onChange({
        externalStructure: true,
        internalStructure: false,
        inducement: false,
        orderBlocks: true,
        breakerBlocks: false,
        fvg: true,
        ifvg: false,
        liquidityPools: true,
        sweeps: true,
        dealingRange: false,
        oteFib: true,
        killzones: false,
        midnightOpen: false,
        mtfHtfZones: false,
        setupPlanBox: true,
        newsEvents: false,
        showHistoricalMitigated: false,
      });
    }
  };

  return (
    <div className="absolute right-3 top-16 z-30 w-80 rounded-lg border border-obsidian-700 bg-obsidian-900/95 p-3 shadow-2xl backdrop-blur">
      <div className="mb-2.5 flex items-center justify-between border-b border-obsidian-700 pb-2">
        <span className="text-xs font-bold tracking-wide text-slate-100">
          Visibilitas Lapisan SMC
        </span>
        <button onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Preset cepat */}
      <div className="mb-3 grid grid-cols-3 gap-1.5">
        <button
          onClick={() => applyPreset("full")}
          className="rounded border border-gold-500/40 bg-gold-500/10 py-1 text-[10.5px] font-semibold text-gold-400 hover:bg-gold-500/20"
        >
          Full Institutional
        </button>
        <button
          onClick={() => applyPreset("sniper")}
          className="rounded border border-obsidian-700 bg-obsidian-850 py-1 text-[10.5px] font-semibold text-slate-300 hover:border-sky-500/50 hover:text-sky-300"
        >
          Sniper Mode
        </button>
        <button
          onClick={() => applyPreset("clean")}
          className="rounded border border-obsidian-700 bg-obsidian-850 py-1 text-[10.5px] font-semibold text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
        >
          Clean Minimal
        </button>
      </div>

      <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              {g.title}
            </div>
            <div className="space-y-1">
              {g.items.map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center justify-between rounded px-1.5 py-1 hover:bg-obsidian-800"
                >
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${item.color}`} />
                    <span className="text-[11.5px] text-slate-200">{item.label}</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={layers[item.key]}
                    onChange={() => toggle(item.key)}
                    className="h-3.5 w-3.5 accent-gold-500"
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
