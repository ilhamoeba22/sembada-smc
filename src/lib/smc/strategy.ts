import {
  analyzeMarketStructure,
  atrWilder,
  avgBody,
  buildLiquidityPools,
  computeDealingRange,
  computeH1Bias,
  computeHtfStructuralBias,
  detectFvgs,
  detectOrderBlocks,
  findSweepOriginOb,
  isDisplacement,
  resampleCandles,
} from "./core";
import { extractSessionsAndMidnightOpens, getNyTimeInfo } from "./sessions";
import {
  Candle,
  Direction,
  FvgZone,
  LiquidityPool,
  OrderBlockZone,
  PipelineStep,
  SetupPlan,
  SmcAnalysisResult,
  SmcConfig,
  Timeframe,
} from "./types";

function computeOteLevels(sweepExtreme: number, legExtreme: number, direction: Direction) {
  if (direction === "BUY") {
    const diff = legExtreme - sweepExtreme;
    return {
      p0: legExtreme,
      p50: legExtreme - 0.5 * diff,
      p618: legExtreme - 0.618 * diff,
      p705: legExtreme - 0.705 * diff,
      p79: legExtreme - 0.79 * diff,
      p100: sweepExtreme,
    };
  }
  const diff = sweepExtreme - legExtreme;
  return {
    p0: legExtreme,
    p50: legExtreme + 0.5 * diff,
    p618: legExtreme + 0.618 * diff,
    p705: legExtreme + 0.705 * diff,
    p79: legExtreme + 0.79 * diff,
    p100: sweepExtreme,
  };
}

function gradeRank(grade: "A+" | "A" | "B"): number {
  return grade === "A+" ? 3 : grade === "A" ? 2 : 1;
}

function computeInstitutionalGrade(params: {
  htfAligned: boolean;
  inKillzone: boolean;
  amdAligned: boolean;
  idmSwept: boolean;
  majorPoolSwept: boolean;
  poiFresh: boolean;
}): { grade: "A+" | "A" | "B"; score: number } {
  let score = 0;
  if (params.htfAligned) score++;
  if (params.inKillzone) score++;
  if (params.amdAligned) score++;
  if (params.idmSwept || params.majorPoolSwept) score++;
  if (params.poiFresh) score++;

  const grade: "A+" | "A" | "B" = score >= 4 ? "A+" : score === 3 ? "A" : "B";
  return { grade, score };
}

function findConfluencePoi(
  direction: Direction,
  legStartIdx: number,
  legEndIdx: number,
  oteLower: number,
  oteUpper: number,
  fvgs: FvgZone[],
  obs: OrderBlockZone[]
): { id: string; source: "FVG" | "IFVG" | "OB" | "BREAKER"; lower: number; upper: number; fresh: boolean } | null {
  // 1. Prioritas 1: Order Block unmitigated/aktif dalam leg yang beririsan OTE (proven PF 1.50 di XAUUSD)
  const candObs = obs
    .filter(
      (ob) =>
        ob.direction === direction &&
        ob.status !== "BREAKER" &&
        ob.endTime === null &&
        ob.startIdx >= Math.max(0, legStartIdx - 3) &&
        ob.startIdx <= legEndIdx + 1
    )
    .reverse();

  for (const ob of candObs) {
    const lo = Math.max(ob.lower, oteLower);
    const hi = Math.min(ob.upper, oteUpper);
    if (hi > lo) {
      return { id: ob.id, source: "OB", lower: lo, upper: hi, fresh: ob.status === "UNMITIGATED" };
    }
  }

  // 2. Prioritas 2: Fresh/Partial FVG dalam leg yang beririsan OTE
  const candFvgs = fvgs
    .filter(
      (f) =>
        f.direction === direction &&
        (f.status === "UNMITIGATED" || f.status === "PARTIAL") &&
        f.startIdx >= Math.max(0, legStartIdx - 1) &&
        f.startIdx <= legEndIdx + 1
    )
    .sort((a, b) => b.height - a.height || b.startIdx - a.startIdx);

  for (const f of candFvgs) {
    const lo = Math.max(f.remainingLower, oteLower);
    const hi = Math.min(f.remainingUpper, oteUpper);
    if (hi > lo) {
      return { id: f.id, source: "FVG", lower: lo, upper: hi, fresh: f.status === "UNMITIGATED" };
    }
  }

  // 3. Prioritas 3: Inversion FVG (IFVG) searah yang beririsan OTE
  const candIfvgs = fvgs.filter(
    (f) =>
      f.status === "INVERSION" &&
      f.inversionDirection === direction &&
      f.inversionStatus === "UNMITIGATED"
  );
  for (const f of candIfvgs.reverse()) {
    const lo = Math.max(f.lower, oteLower);
    const hi = Math.min(f.upper, oteUpper);
    if (hi > lo) {
      return { id: `IFVG_${f.id}`, source: "IFVG", lower: lo, upper: hi, fresh: true };
    }
  }

  // 4. Prioritas 4: Breaker Block searah yang masih fresh & beririsan OTE
  const candBreakers = obs
    .filter(
      (ob) =>
        ob.status === "BREAKER" &&
        ob.breakerDirection === direction &&
        ob.breakerStatus === "UNMITIGATED"
    )
    .reverse();

  for (const bb of candBreakers) {
    const lo = Math.max(bb.lower, oteLower);
    const hi = Math.min(bb.upper, oteUpper);
    if (hi > lo) {
      return { id: `BB_${bb.id}`, source: "BREAKER", lower: lo, upper: hi, fresh: true };
    }
  }

  return null;
}

/**
 * Kalkulasi Target Profit Zone-to-Zone SMC (TP1 & TP2):
 * - Memasukkan Opposing SMC Zones (Unmitigated Opposing OB & Opposing FVG terdekat),
 *   Weak High/Low (Leg Extreme), serta Opposing Liquidity Pools (PDH/PDL, Asia/London, EQH/EQL, BSL/SSL).
 * - Untuk BUY: TP di tepi BAWAH zona opposing Bearish OB/FVG (keluar tepat sebelum institusi menolak harga!).
 * - Untuk SELL: TP di tepi ATAS zona opposing Bullish OB/FVG.
 * - Diukur dari tiket terluar (`anchorEntry` = T1) agar semua tiket mencapai >= minRrTp1.
 */
function buildTargets(
  direction: Direction,
  anchorEntry: number,
  sl: number,
  legExtreme: number,
  opposingPools: LiquidityPool[],
  opposingObs: OrderBlockZone[],
  opposingFvgs: FvgZone[],
  atr: number,
  cfg: SmcConfig
): { tp1: number; tp2: number; rrTp1: number; rrTp2: number; tp1Label: string; tp2Label: string } | null {
  const R = Math.abs(anchorEntry - sl);
  if (R <= 1e-4) return null;
  const tpBuf = Math.max(cfg.tp.bufferAtr * atr, cfg.management.spreadPts);

  const candidates: { level: number; rr: number; label: string }[] = [];

  // 1. Weak High / Weak Low (Displacement Leg Extreme = DOL #1)
  if (
    (direction === "BUY" && legExtreme > anchorEntry) ||
    (direction === "SELL" && legExtreme < anchorEntry)
  ) {
    const targetP = direction === "BUY" ? legExtreme - tpBuf : legExtreme + tpBuf;
    const dist = direction === "BUY" ? targetP - anchorEntry : anchorEntry - targetP;
    if (dist > 0) {
      candidates.push({ level: targetP, rr: dist / R, label: "Weak Extreme (DOL #1)" });
    }
  }

  // 2. Opposing Unmitigated Order Blocks (Zone-to-Zone SMC!)
  for (const ob of opposingObs) {
    if (ob.status !== "UNMITIGATED") continue;
    // BUY menargetkan sisi bawah Bearish OB; SELL menargetkan sisi atas Bullish OB
    const rawEdge = direction === "BUY" ? ob.lower : ob.upper;
    const targetP = direction === "BUY" ? rawEdge - tpBuf : rawEdge + tpBuf;
    if (direction === "BUY" && targetP > anchorEntry) {
      candidates.push({
        level: targetP,
        rr: (targetP - anchorEntry) / R,
        label: `Opposing ${ob.timeframe} OB-`,
      });
    } else if (direction === "SELL" && targetP < anchorEntry) {
      candidates.push({
        level: targetP,
        rr: (anchorEntry - targetP) / R,
        label: `Opposing ${ob.timeframe} OB+`,
      });
    }
  }

  // 3. Opposing Unmitigated / Partial FVG (Zone-to-Zone SMC!)
  for (const f of opposingFvgs) {
    if (f.status !== "UNMITIGATED" && f.status !== "PARTIAL") continue;
    const rawEdge = direction === "BUY" ? f.remainingLower : f.remainingUpper;
    const targetP = direction === "BUY" ? rawEdge - tpBuf : rawEdge + tpBuf;
    if (direction === "BUY" && targetP > anchorEntry) {
      candidates.push({
        level: targetP,
        rr: (targetP - anchorEntry) / R,
        label: `Opposing ${f.timeframe} FVG-`,
      });
    } else if (direction === "SELL" && targetP < anchorEntry) {
      candidates.push({
        level: targetP,
        rr: (anchorEntry - targetP) / R,
        label: `Opposing ${f.timeframe} FVG+`,
      });
    }
  }

  // 4. Opposing Liquidity Pools (PDH/PDL, Asia/London, EQH/EQL, BSL/SSL)
  for (const p of opposingPools) {
    if (p.status === "BROKEN") continue;
    const targetP = direction === "BUY" ? p.level - tpBuf : p.level + tpBuf;
    if (direction === "BUY" && targetP > anchorEntry) {
      candidates.push({ level: targetP, rr: (targetP - anchorEntry) / R, label: p.label });
    } else if (direction === "SELL" && targetP < anchorEntry) {
      candidates.push({ level: targetP, rr: (anchorEntry - targetP) / R, label: p.label });
    }
  }

  candidates.sort((a, b) => a.rr - b.rr);

  const tp1Cand = candidates.find((c) => c.rr >= cfg.tp.minRrTp1);
  if (!tp1Cand) return null;

  let tp1: number;
  let rrTp1: number;
  let tp1Label: string;

  if (tp1Cand.rr > cfg.tp.maxRrTp1) {
    rrTp1 = Math.max(cfg.tp.minRrTp1, 1.3);
    tp1 = direction === "BUY" ? anchorEntry + rrTp1 * R : anchorEntry - rrTp1 * R;
    tp1Label = `Scalp Cap (${rrTp1.toFixed(1)}R)`;
  } else {
    tp1 = tp1Cand.level;
    rrTp1 = tp1Cand.rr;
    tp1Label = tp1Cand.label;
  }

  let tp2: number | null = null;
  let tp2Label = `Fallback (${cfg.tp.fallbackRr}R)`;
  for (const c of candidates) {
    if (c.rr >= Math.max(cfg.tp.minRrTp2, rrTp1 + 0.6)) {
      tp2 = c.level;
      tp2Label = c.label;
      break;
    }
  }
  if (tp2 === null) {
    const fb = Math.max(cfg.tp.minRrTp2, rrTp1 + 1.0, cfg.tp.fallbackRr);
    tp2 = direction === "BUY" ? anchorEntry + fb * R : anchorEntry - fb * R;
    tp2Label = `Ext Target (${fb.toFixed(1)}R)`;
  }

  const rrTp2 = Math.abs(tp2 - anchorEntry) / R;
  return {
    tp1: Number(tp1.toFixed(2)),
    tp2: Number(tp2.toFixed(2)),
    rrTp1: Number(rrTp1.toFixed(2)),
    rrTp2: Number(rrTp2.toFixed(2)),
    tp1Label,
    tp2Label,
  };
}

export interface EvaluateOptions {
  candles: Candle[];
  timeframe: Timeframe;
  h1Candles?: Candle[];
  m15Candles?: Candle[];
  cfg: SmcConfig;
  /** Nonaktifkan proyeksi MTF HTF saat berjalan di loop backtest cepat */
  includeMtfZones?: boolean;
}

/**
 * Evaluasi Full Institutional SMC (100% Pure SMC — tanpa indikator retail):
 * - H4 External Narrative + H1 Order Flow Alignment
 * - NY Institutional Killzones (London 02-05 NY & NY AM + Silver Bullet 07-11 NY)
 * - Model A (Liquidity Sweep Reversal) & Model B (Protected Swing BOS Continuation)
 * - 5-Poin Institutional Confluence Grading (A+ / A / B) & T1-Anchored Target R:R
 */
export function evaluateFullSmc(opts: EvaluateOptions): SmcAnalysisResult {
  const { candles, timeframe, cfg, includeMtfZones = true } = opts;
  const n = candles.length;

  const emptyResult = (reasonCode: string): SmcAnalysisResult => ({
    timeframe,
    lastTime: n > 0 ? candles[n - 1].time : 0,
    lastPrice: n > 0 ? candles[n - 1].close : 0,
    atr: 0,
    biasH4: 0,
    biasH1: 0,
    htfAligned: false,
    biasChart: 0,
    sessionLabel: "ROLLOVER",
    inKillzone: false,
    killzoneName: null,
    isBlackout: false,
    midnightOpen: null,
    amdZone: "NEUTRAL",
    swings: [],
    structureBreaks: [],
    inducements: [],
    orderBlocks: [],
    fvgs: [],
    mtfOrderBlocks: [],
    mtfFvgs: [],
    liquidityPools: [],
    killzones: [],
    midnightOpens: [],
    dealingRange: null,
    activeSetup: null,
    decision: "WAIT",
    reasonCode,
    pipeline: [],
  });

  if (n < 35) return emptyResult("INSUFFICIENT_DATA");

  const lastBar = candles[n - 1];
  const ny = getNyTimeInfo(lastBar.time);
  const atrArr = atrWilder(candles, 14);
  const atr = atrArr[n - 1] || 1;

  // 1. Sesi NY, Killzones, & Midnight Open (Power of 3 AMD)
  const { killzones, midnightOpens } = extractSessionsAndMidnightOpens(candles);
  const currentMidnight = midnightOpens.length > 0 ? midnightOpens[midnightOpens.length - 1] : null;
  const midnightOpen = currentMidnight ? currentMidnight.price : null;
  const amdZone: SmcAnalysisResult["amdZone"] =
    midnightOpen === null
      ? "NEUTRAL"
      : lastBar.close < midnightOpen
        ? "DISCOUNT_BELOW_OPEN"
        : "PREMIUM_ABOVE_OPEN";

  // 2. Struktur Pasar, OB, FVG pada Timeframe Chart Aktif
  const structure = analyzeMarketStructure(candles, cfg);
  const fvgs = detectFvgs(candles, atrArr, timeframe, cfg);
  const orderBlocks = detectOrderBlocks(candles, structure.breaks, structure.inducements, timeframe, cfg);

  // 3. Pure SMC Multi-Timeframe Order Flow (H4 External Narrative + H1 Structure)
  const h1Data =
    opts.h1Candles && opts.h1Candles.length >= 15
      ? opts.h1Candles
      : timeframe === "H1" || timeframe === "H4" || timeframe === "D1"
        ? candles
        : resampleCandles(candles, "H1");

  const m15Data =
    opts.m15Candles && opts.m15Candles.length >= 25
      ? opts.m15Candles
      : timeframe === "M15" || timeframe === "H1" || timeframe === "H4" || timeframe === "D1"
        ? candles
        : resampleCandles(candles, "M15");

  // Bangun Institutional Liquidity Pools termasuk M15 External BSL/SSL!
  const liquidityPools = buildLiquidityPools(candles, structure.swings, atrArr, cfg, m15Data);

  const htf = computeHtfStructuralBias(h1Data, cfg);
  const biasH4 = htf.biasH4;
  const biasH1 = htf.biasH1;
  const biasM15 = m15Data.length >= 20 ? computeH1Bias(m15Data, cfg) : 0;
  const biasChart = structure.externalTrend;

  // Order Flow Scalping Adaptif per Timeframe (100% Pure SMC):
  // M1 -> M15 Flow, M5 -> H1 Flow, M15 -> M15 Flow, H1/H4/D1 -> Chart/HTF Flow
  let activeScalpFlow: -1 | 0 | 1 = htf.effectiveBias;
  let activeFlowLabel = "H1 Flow";
  if (!cfg.models.requireHtfAlignment) {
    if (timeframe === "M1") {
      activeScalpFlow = biasM15 !== 0 ? biasM15 : biasH1;
      activeFlowLabel = "M15 Flow";
    } else if (timeframe === "M5") {
      activeScalpFlow = biasH1 !== 0 ? biasH1 : biasM15;
      activeFlowLabel = "H1 Flow";
    } else if (timeframe === "M15") {
      activeScalpFlow = biasM15 !== 0 ? biasM15 : biasH1;
      activeFlowLabel = "M15 Struct";
    } else {
      activeScalpFlow = biasChart !== 0 ? biasChart : biasH1;
      activeFlowLabel = `${timeframe} Struct`;
    }
  }

  const htfConflict = biasH4 !== 0 && biasH1 !== 0 && biasH4 !== biasH1;
  const htfAligned = htf.aligned && (activeScalpFlow === 0 || activeScalpFlow === biasH1);
  const effectiveBias: -1 | 0 | 1 = cfg.models.requireHtfAlignment
    ? htf.effectiveBias !== 0
      ? htf.effectiveBias
      : 0
    : activeScalpFlow !== 0
      ? activeScalpFlow
      : biasChart;

  // Proyeksi zona HTF (H1 & M15 OB/FVG unmitigated) saat melihat LTF chart
  const mtfOrderBlocks: OrderBlockZone[] = [];
  const mtfFvgs: FvgZone[] = [];

  if (includeMtfZones) {
    if ((timeframe === "M1" || timeframe === "M5") && m15Data.length >= 25) {
      const m15Atr = atrWilder(m15Data, 14);
      const m15Struct = analyzeMarketStructure(m15Data, cfg);
      const m15Obs = detectOrderBlocks(m15Data, m15Struct.breaks, m15Struct.inducements, "M15", cfg).filter(
        (z) => z.status === "UNMITIGATED"
      );
      const m15FvgList = detectFvgs(m15Data, m15Atr, "M15", cfg).filter(
        (z) => z.status === "UNMITIGATED" || z.status === "PARTIAL"
      );
      mtfOrderBlocks.push(...m15Obs.slice(-4));
      mtfFvgs.push(...m15FvgList.slice(-4));
    }

    if ((timeframe === "M1" || timeframe === "M5" || timeframe === "M15") && h1Data.length >= 20) {
      const h1Atr = atrWilder(h1Data, 14);
      const h1Struct = analyzeMarketStructure(h1Data, cfg);
      const h1Obs = detectOrderBlocks(h1Data, h1Struct.breaks, h1Struct.inducements, "H1", cfg).filter(
        (z) => z.status === "UNMITIGATED"
      );
      const h1FvgList = detectFvgs(h1Data, h1Atr, "H1", cfg).filter(
        (z) => z.status === "UNMITIGATED" || z.status === "PARTIAL"
      );
      mtfOrderBlocks.push(...h1Obs.slice(-4));
      mtfFvgs.push(...h1FvgList.slice(-4));
    }
  }

  // Dealing Range utama (M15 saat viewing M1/M5, atau struktur timeframe saat ini)
  const m15StructForDr =
    m15Data !== candles && m15Data.length >= 25 ? analyzeMarketStructure(m15Data, cfg) : structure;
  const m15AtrArr = m15Data !== candles ? atrWilder(m15Data, 14) : atrArr;
  const m15AtrVal = m15AtrArr[m15AtrArr.length - 1] || atr;
  const drTf: Timeframe = m15Data !== candles ? "M15" : timeframe;
  const dealingRange = computeDealingRange(
    m15Data,
    m15StructForDr,
    m15AtrVal,
    drTf,
    cfg,
    undefined,
    effectiveBias === 1 ? "BUY" : effectiveBias === -1 ? "SELL" : undefined
  );

  // Helper return builder agar selalu mengembalikan seluruh lapisan visual chart
  const buildResult = (
    decision: SmcAnalysisResult["decision"],
    reasonCode: string,
    pipeline: PipelineStep[],
    activeSetup: SetupPlan | null = null,
    isBlackout = false
  ): SmcAnalysisResult => ({
    timeframe,
    lastTime: lastBar.time,
    lastPrice: lastBar.close,
    atr,
    biasH4,
    biasH1,
    htfAligned,
    biasChart,
    sessionLabel: ny.sessionLabel,
    inKillzone: ny.inKillzone,
    killzoneName: ny.killzoneName,
    isBlackout,
    midnightOpen,
    amdZone,
    swings: structure.swings,
    structureBreaks: structure.breaks,
    inducements: structure.inducements,
    orderBlocks,
    fvgs,
    mtfOrderBlocks,
    mtfFvgs,
    liquidityPools,
    killzones,
    midnightOpens,
    dealingRange,
    activeSetup,
    decision,
    reasonCode,
    pipeline,
  });

  // 4. Evaluasi Pipeline 8 Tahap (100% Pure SMC)
  const pipeline: PipelineStep[] = [];

  // Step 1: Session, Sunday Open & Killzone
  if (ny.isBlackout) {
    pipeline.push({
      id: "session",
      label: "1. NY Killzone & Session Guard",
      status: "FAIL",
      detail: ny.isWeekend ? "Weekend Blackout" : "Rollover Blackout (16:55–18:05 NY)",
    });
    return buildResult("REJECT", "ROLLOVER_BLACKOUT", pipeline, null, true);
  }

  if (cfg.models.avoidSundayOpen && ny.isSundayOpen) {
    pipeline.push({
      id: "session",
      label: "1. NY Killzone & Session Guard",
      status: "FAIL",
      detail: "Sunday Asia Open Blackout (rawan gap & spread)",
    });
    return buildResult("REJECT", "SUNDAY_OPEN_BLACKOUT", pipeline);
  }

  const outOfKz = cfg.models.killzoneOnly && !ny.inKillzone;
  pipeline.push({
    id: "session",
    label: "1. NY Killzone & Session Guard",
    status: outOfKz ? "FAIL" : ny.inKillzone ? "PASS" : "INFO",
    detail: ny.inKillzone
      ? `${ny.killzoneName === "NY_AM" ? "NY AM + Silver Bullet (07–11 NY)" : "London Killzone (02–05 NY)"}`
      : `${ny.sessionLabel} ${outOfKz ? "(Di luar Killzone)" : "(Off-Killzone)"}`,
  });

  // Step 2: Pure SMC HTF Order Flow (H4 + H1)
  if (effectiveBias === 0) {
    const code = htfConflict && cfg.models.requireHtfAlignment ? "HTF_CONFLICT" : "BIAS_NEUTRAL";
    pipeline.push({
      id: "bias",
      label: "2. Pure SMC HTF Order Flow (H4 + H1)",
      status: "FAIL",
      detail:
        code === "HTF_CONFLICT"
          ? `Konflik H4 (${biasH4 > 0 ? "BULL" : "BEAR"}) vs H1 (${biasH1 > 0 ? "BULL" : "BEAR"}) — tunda counter-trend`
          : "BIAS_NEUTRAL — menunggu BOS eksternal HTF",
    });
    return buildResult("REJECT", code, pipeline);
  }

  const direction: Direction = effectiveBias > 0 ? "BUY" : "SELL";
  pipeline.push({
    id: "bias",
    label: `2. Pure SMC Order Flow (${activeFlowLabel})`,
    status: effectiveBias === biasH1 || !cfg.models.requireHtfAlignment ? "PASS" : "INFO",
    detail: `${direction === "BUY" ? "BULLISH" : "BEARISH"} (${activeFlowLabel}) · H4:${biasH4 > 0 ? "▲" : biasH4 < 0 ? "▼" : "—"} H1:${biasH1 > 0 ? "▲" : biasH1 < 0 ? "▼" : "—"} M15:${biasM15 > 0 ? "▲" : biasM15 < 0 ? "▼" : "—"}`,
  });

  // Step 3: Power of 3 AMD (00:00 NY Midnight Open)
  const amdAligned =
    midnightOpen === null ||
    (direction === "BUY" ? lastBar.close <= midnightOpen : lastBar.close >= midnightOpen);
  pipeline.push({
    id: "amd",
    label: "3. Power of 3 (00:00 NY Midnight Open)",
    status: amdAligned ? "PASS" : cfg.models.requireAmdMidnightFilter ? "FAIL" : "INFO",
    detail:
      midnightOpen === null
        ? "Belum tersedia"
        : `${amdAligned ? "Selaras AMD" : "Lawan sisi Open"} @ ${midnightOpen.toFixed(2)}`,
  });

  if (outOfKz) return buildResult("REJECT", "OUT_OF_KILLZONE", pipeline);
  if (cfg.models.requireAmdMidnightFilter && !amdAligned) {
    return buildResult("REJECT", "AMD_MISALIGNED", pipeline);
  }

  // Step 4: True Dealing Range & EQ 50%
  const drValid = dealingRange !== null && dealingRange.status === "VALID";
  pipeline.push({
    id: "range",
    label: "4. True Dealing Range & EQ 50%",
    status: drValid ? "PASS" : "FAIL",
    detail: dealingRange
      ? `EQ ${dealingRange.eq.toFixed(2)} [${dealingRange.rangeLow.toFixed(2)} – ${dealingRange.rangeHigh.toFixed(2)}]`
      : "Range struktural belum terbentuk",
  });

  if (!drValid || !dealingRange) {
    return buildResult("REJECT", "RANGE_INVALID", pipeline);
  }

  const opposingSide = direction === "BUY" ? "BSL" : "SSL";
  const targetSide = direction === "BUY" ? "SSL" : "BSL";
  const opposingDir: Direction = direction === "BUY" ? "SELL" : "BUY";
  const opposingPools = liquidityPools.filter((p) => p.side === opposingSide);
  const opposingObs = [...orderBlocks, ...mtfOrderBlocks].filter((o) => o.direction === opposingDir);
  const opposingFvgs = [...fvgs, ...mtfFvgs].filter((f) => f.direction === opposingDir);

  const recentIdm = [...structure.inducements]
    .reverse()
    .find((idm) => idm.direction === direction && idm.idx >= n - 60);
  const idmSwept = Boolean(recentIdm && recentIdm.swept);

  let activeSetup: SetupPlan | null = null;
  let modelAReason = cfg.models.modelCZoneReject ? "WAIT_ZONE_TAP" : "WAIT_SWEEP";
  let modelASweep: LiquidityPool | null = null;

  // =========================================================================
  // MODEL C: ZONE-TO-ZONE TAP + REJECTION CONFIRMATION (Pure SMC Scalping)
  // Tap Fresh OB / FVG / Breaker di Discount/Premium + Rejection -> Target Opposing Zone
  // =========================================================================
  if (cfg.models.modelCZoneReject && n >= 6) {
    const prevBar = candles[n - 2];
    const barRng = Math.max(1e-4, lastBar.high - lastBar.low);
    const isBullReject =
      lastBar.close > lastBar.open &&
      (lastBar.close - lastBar.low) / barRng >= 0.55 &&
      lastBar.close > (prevBar.open + prevBar.close) / 2;
    const isBearReject =
      lastBar.close < lastBar.open &&
      (lastBar.high - lastBar.close) / barRng >= 0.55 &&
      lastBar.close < (prevBar.open + prevBar.close) / 2;

    if ((direction === "BUY" && isBullReject) || (direction === "SELL" && isBearReject)) {
      const candObs = orderBlocks.filter((o) => {
        if (o.direction !== direction || o.status === "BREAKER" || o.endTime !== null) return false;
        if (o.startIdx >= n - 3) return false;
        if (direction === "BUY") {
          const tapped = lastBar.low <= o.upper || prevBar.low <= o.upper;
          const held =
            lastBar.close >= o.lower &&
            Math.min(lastBar.low, prevBar.low) >= o.lower - 0.5 * atr;
          const freshTap = !o.mitigatedTime || o.mitigatedTime >= prevBar.time;
          return tapped && held && freshTap;
        }
        const tapped = lastBar.high >= o.lower || prevBar.high >= o.lower;
        const held =
          lastBar.close <= o.upper &&
          Math.max(lastBar.high, prevBar.high) <= o.upper + 0.5 * atr;
        const freshTap = !o.mitigatedTime || o.mitigatedTime >= prevBar.time;
        return tapped && held && freshTap;
      });

      const candFvgs = fvgs.filter((f) => {
        if (f.direction !== direction || (f.status !== "UNMITIGATED" && f.status !== "PARTIAL")) {
          return false;
        }
        if (f.startIdx >= n - 2) return false;
        return direction === "BUY"
          ? lastBar.low <= f.upper && lastBar.close >= f.lower
          : lastBar.high >= f.lower && lastBar.close <= f.upper;
      });

      const candBreakers = orderBlocks.filter((o) => {
        if (
          o.status !== "BREAKER" ||
          o.breakerDirection !== direction ||
          o.breakerStatus === "INVALIDATED"
        ) {
          return false;
        }
        return direction === "BUY"
          ? lastBar.low <= o.upper && lastBar.close >= o.lower
          : lastBar.high >= o.lower && lastBar.close <= o.upper;
      });

      const bestOb = candObs[candObs.length - 1];
      const bestFvg = candFvgs[candFvgs.length - 1];
      const bestBb = candBreakers[candBreakers.length - 1];

      const hitZone: {
        id: string;
        source: SetupPlan["confluenceSource"];
        lower: number;
        upper: number;
        startTime: number;
        fresh: boolean;
      } | null = bestOb
        ? {
            id: bestOb.id,
            source: "OB",
            lower: bestOb.lower,
            upper: bestOb.upper,
            startTime: bestOb.startTime,
            fresh: bestOb.status === "UNMITIGATED",
          }
        : bestFvg
          ? {
              id: bestFvg.id,
              source: "FVG",
              lower: bestFvg.lower,
              upper: bestFvg.upper,
              startTime: bestFvg.startTime,
              fresh: bestFvg.status === "UNMITIGATED",
            }
          : bestBb
            ? {
                id: `BB_${bestBb.id}`,
                source: "BREAKER",
                lower: bestBb.lower,
                upper: bestBb.upper,
                startTime: bestBb.breakerStartTime ?? bestBb.startTime,
                fresh: bestBb.breakerStatus === "UNMITIGATED",
              }
            : null;

      if (hitZone) {
        const midZ = (hitZone.lower + hitZone.upper) / 2;
        const wrongZone =
          (direction === "BUY" && midZ > dealingRange.eq) ||
          (direction === "SELL" && midZ < dealingRange.eq);

        if (wrongZone) {
          modelAReason = "WRONG_ZONE";
        } else {
          const slBuf = Math.max(cfg.sl.bufferAtr * atr, cfg.management.spreadPts * 3);
          const sl = Number(
            (direction === "BUY"
              ? Math.min(hitZone.lower, lastBar.low, prevBar.low) - slBuf
              : Math.max(hitZone.upper, lastBar.high, prevBar.high) + slBuf
            ).toFixed(2)
          );
          const entryPrice = Number(
            (direction === "BUY"
              ? lastBar.close + cfg.management.spreadPts
              : lastBar.close - cfg.management.spreadPts
            ).toFixed(2)
          );
          const slDist = Math.abs(entryPrice - sl);

          if (slDist < cfg.sl.minAtr * atr || slDist > cfg.sl.maxAtr * atr) {
            modelAReason = "PRICE_OR_SL_OUT_OF_RANGE";
          } else {
            const legExtreme =
              direction === "BUY" ? dealingRange.rangeHigh : dealingRange.rangeLow;
            const targets = buildTargets(
              direction,
              entryPrice,
              sl,
              legExtreme,
              opposingPools,
              opposingObs,
              opposingFvgs,
              atr,
              cfg
            );

            if (!targets) {
              modelAReason = "RR_TOO_LOW";
            } else {
              const { grade, score } = computeInstitutionalGrade({
                htfAligned: biasH1 === effectiveBias || activeScalpFlow === effectiveBias,
                inKillzone: ny.inKillzone,
                amdAligned,
                idmSwept,
                majorPoolSwept: biasH1 === biasH4 && biasH1 !== 0,
                poiFresh: hitZone.fresh,
              });

              if (gradeRank(grade) < gradeRank(cfg.models.minGrade)) {
                modelAReason = "GRADE_TOO_LOW";
              } else {
                const ote = computeOteLevels(sl, legExtreme, direction);
                const notes: string[] = [
                  `Tap & Rejection Zona ${hitZone.source} [${hitZone.lower.toFixed(2)}–${hitZone.upper.toFixed(2)}]`,
                  `Konfirmasi Price Action Close @ ${lastBar.close.toFixed(2)} (Tanpa Indikator)`,
                  `TP1 Zona SMC (50% + BE+): ${targets.tp1Label} (+${targets.rrTp1}R)`,
                  `TP2 Runner (50%): ${targets.tp2Label} (+${targets.rrTp2}R)`,
                  `Skor Konfluensi SMC: ${score}/5 (Grade ${grade})`,
                ];
                if (idmSwept) notes.push("Inducement (IDM) tersapu sebelum POI");
                if (amdAligned && midnightOpen) notes.push("Selaras Power of 3 Midnight Open");

                activeSetup = {
                  id: `${lastBar.time}_C_${direction}_${hitZone.source}`,
                  model: "MODEL_C_ZONE_REJECT",
                  executionMode: "MARKET_NEXT_BAR",
                  zoneId: hitZone.id,
                  grade,
                  direction,
                  signalIdx: n - 1,
                  signalTime: lastBar.time,
                  sweepExtreme: sl,
                  legExtreme,
                  legStartTime: hitZone.startTime,
                  legEndTime: lastBar.time,
                  mssLevel: entryPrice,
                  idmSwept,
                  amdAligned,
                  midnightOpen,
                  inKillzone: ny.inKillzone,
                  killzoneName: ny.killzoneName,
                  sessionLabel: ny.sessionLabel,
                  confluenceSource: hitZone.source,
                  zLower: hitZone.lower,
                  zUpper: hitZone.upper,
                  oteLevels: ote,
                  tickets: [
                    { name: "T1", price: entryPrice, weight: 0.5 },
                    { name: "T2", price: entryPrice, weight: 0.5 },
                  ],
                  sl,
                  tp1: targets.tp1,
                  tp2: targets.tp2,
                  rrTp1: targets.rrTp1,
                  rrTp2: targets.rrTp2,
                  atr,
                  notes,
                };
              }
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // MODEL A: LIQUIDITY SWEEP REVERSAL (Sweep -> MSS + Displacement -> POI ∩ OTE)
  // =========================================================================
  if (!activeSetup && cfg.models.modelAReversal) {
    const recentSweeps = liquidityPools
      .filter(
        (p) =>
          p.side === targetSide &&
          p.status === "SWEPT" &&
          p.confirmIdx !== undefined &&
          p.confirmIdx >= n - cfg.liquidity.sweepLookbackBars
      )
      .sort((a, b) => a.priority - b.priority || (b.confirmIdx ?? 0) - (a.confirmIdx ?? 0));

    modelASweep = recentSweeps[0] ?? null;
    const intSwings = structure.swings.filter((s) => s.tier === "internal");

    for (const swp of recentSweeps) {
      if (swp.sweepExtremeIdx === undefined || swp.sweepExtreme === undefined) continue;
      if (swp.tooDeep) {
        modelAReason = "SWEEP_TOO_DEEP";
        continue;
      }
      const eIdx = swp.sweepExtremeIdx;
      const sweepExt = swp.sweepExtreme;

      const candSwings = intSwings.filter(
        (s) =>
          s.type === (direction === "BUY" ? "high" : "low") &&
          s.confirmedAt <= eIdx &&
          s.idx >= Math.max(0, eIdx - 30)
      );
      const mssSwing = candSwings.length > 0 ? candSwings[candSwings.length - 1] : null;
      if (!mssSwing) {
        modelAReason = "WAIT_MSS";
        continue;
      }

      let mssIdx = -1;
      let invalidated = false;
      for (let m = eIdx + 1; m < Math.min(n, eIdx + cfg.mss.maxBarsAfterSweep + 1); m++) {
        if (
          (direction === "BUY" && candles[m].low < sweepExt) ||
          (direction === "SELL" && candles[m].high > sweepExt)
        ) {
          invalidated = true;
          break;
        }
        const broke =
          direction === "BUY"
            ? candles[m].close > mssSwing.price
            : candles[m].close < mssSwing.price;
        if (broke) {
          const avgB = avgBody(candles, m, cfg.displacement.avgBodyPeriod);
          const disp = isDisplacement(
            candles[m],
            avgB,
            cfg.displacement.bodyMult,
            cfg.displacement.bodyRatio
          );
          const hasDisp = (direction === "BUY" && disp === 1) || (direction === "SELL" && disp === -1);
          const hasFvg = fvgs.some(
            (f) => f.direction === direction && f.startIdx >= eIdx && f.startIdx <= m
          );
          if (hasDisp || hasFvg) {
            mssIdx = m;
            break;
          }
        }
      }

      if (invalidated || mssIdx === -1) {
        modelAReason = "WAIT_MSS";
        continue;
      }
      if (mssIdx < n - cfg.mss.freshBars) {
        modelAReason = "MSS_STALE";
        continue;
      }

      let legExt = direction === "BUY" ? candles[eIdx].high : candles[eIdx].low;
      let legEndIdx = eIdx;
      for (let k = eIdx; k <= mssIdx; k++) {
        if (direction === "BUY" && candles[k].high > legExt) {
          legExt = candles[k].high;
          legEndIdx = k;
        } else if (direction === "SELL" && candles[k].low < legExt) {
          legExt = candles[k].low;
          legEndIdx = k;
        }
      }

      const ote = computeOteLevels(sweepExt, legExt, direction);
      const oteLower = direction === "BUY" ? ote.p79 : ote.p50;
      const oteUpper = direction === "BUY" ? ote.p50 : ote.p79;

      const sweepOb = findSweepOriginOb(candles, eIdx, mssIdx, direction, timeframe, cfg);
      const mergedObs = sweepOb ? [...orderBlocks, sweepOb] : orderBlocks;

      const poi = findConfluencePoi(direction, eIdx, mssIdx, oteLower, oteUpper, fvgs, mergedObs);
      if (!poi) {
        modelAReason = "NO_CONFLUENCE";
        continue;
      }

      const drEffEq =
        direction === "BUY"
          ? (dealingRange.rangeHigh + Math.min(dealingRange.rangeLow, sweepExt)) / 2
          : (Math.max(dealingRange.rangeHigh, sweepExt) + dealingRange.rangeLow) / 2;

      const wrongZone =
        (direction === "BUY" && poi.upper > drEffEq) ||
        (direction === "SELL" && poi.lower < drEffEq);

      if (wrongZone) {
        modelAReason = "WRONG_ZONE";
        continue;
      }

      const slBuf = Math.max(cfg.sl.bufferAtr * atr, cfg.management.spreadPts * 3);
      const sl = Number(
        (direction === "BUY" ? sweepExt - slBuf : sweepExt + slBuf).toFixed(2)
      );

      const t1Price = Number((direction === "BUY" ? poi.upper : poi.lower).toFixed(2));
      const t2Price = Number(((poi.lower + poi.upper) / 2).toFixed(2));
      const zHeight = poi.upper - poi.lower;

      const rawTickets: { name: "T1" | "T2"; price: number; weight: number }[] =
        zHeight < 0.12 * atr
          ? [{ name: "T2", price: t2Price, weight: 1.0 }]
          : [
              { name: "T1", price: t1Price, weight: 0.5 },
              { name: "T2", price: t2Price, weight: 0.5 },
            ];

      const ask = lastBar.close + cfg.management.spreadPts;
      const bid = lastBar.close;
      const validTickets = rawTickets.filter((t) => {
        const okMarket =
          direction === "BUY"
            ? ask > t.price + cfg.management.spreadPts
            : bid < t.price - cfg.management.spreadPts;
        const slDist = Math.abs(t.price - sl);
        return okMarket && slDist >= cfg.sl.minAtr * atr && slDist <= cfg.sl.maxAtr * atr;
      });

      if (validTickets.length === 0) {
        modelAReason = "PRICE_OR_SL_OUT_OF_RANGE";
        continue;
      }

      const anchorEntry = validTickets[0].price;
      const targets = buildTargets(
        direction,
        anchorEntry,
        sl,
        legExt,
        opposingPools,
        opposingObs,
        opposingFvgs,
        atr,
        cfg
      );

      if (!targets) {
        modelAReason = "RR_TOO_LOW";
        continue;
      }

      const { grade, score } = computeInstitutionalGrade({
        htfAligned: biasH1 === effectiveBias || activeScalpFlow === effectiveBias,
        inKillzone: ny.inKillzone,
        amdAligned,
        idmSwept,
        majorPoolSwept: swp.priority <= 5,
        poiFresh: poi.fresh,
      });

      if (gradeRank(grade) < gradeRank(cfg.models.minGrade)) {
        modelAReason = "GRADE_TOO_LOW";
        continue;
      }

      const notes: string[] = [
        `Sweep ${swp.label} @ ${swp.level.toFixed(2)}`,
        `MSS konfirmasi @ ${mssSwing.price.toFixed(2)}`,
        `Entry Zona SMC: ${poi.source} ∩ OTE [${poi.lower.toFixed(2)}–${poi.upper.toFixed(2)}]`,
        `TP1 Zona SMC: ${targets.tp1Label} (+${targets.rrTp1}R) · TP2: ${targets.tp2Label} (+${targets.rrTp2}R)`,
        `Skor Konfluensi SMC: ${score}/5 (Grade ${grade})`,
      ];
      if (idmSwept) notes.push("Inducement (IDM) tersapu");
      if (amdAligned && midnightOpen) notes.push("Selaras Power of 3 Midnight Open");

      modelASweep = swp;
      activeSetup = {
        id: `${lastBar.time}_A_${direction}_${Math.round(sweepExt)}`,
        model: "MODEL_A_REVERSAL",
        executionMode: "LIMIT_POI",
        zoneId: poi.id,
        grade,
        direction,
        signalIdx: n - 1,
        signalTime: lastBar.time,
        sweepPool: swp.label,
        sweepLevel: swp.level,
        sweepExtreme: sweepExt,
        legExtreme: legExt,
        legStartTime: candles[eIdx].time,
        legEndTime: candles[legEndIdx].time,
        mssLevel: mssSwing.price,
        idmSwept,
        amdAligned,
        midnightOpen,
        inKillzone: ny.inKillzone,
        killzoneName: ny.killzoneName,
        sessionLabel: ny.sessionLabel,
        confluenceSource: poi.source,
        zLower: poi.lower,
        zUpper: poi.upper,
        oteLevels: ote,
        tickets: validTickets,
        sl,
        tp1: targets.tp1,
        tp2: targets.tp2,
        rrTp1: targets.rrTp1,
        rrTp2: targets.rrTp2,
        atr,
        notes,
      };
      break;
    }
  }

  // =========================================================================
  // MODEL B: PROTECTED SWING BOS CONTINUATION (Pure SMC Trend Continuation)
  // =========================================================================
  if (!activeSetup && cfg.models.modelBContinuation) {
    const recentBos = [...structure.breaks]
      .reverse()
      .find(
        (b) =>
          b.direction === direction &&
          b.type === "BOS" &&
          b.hasDisplacement &&
          b.breakIdx >= n - cfg.mss.freshBars
      );

    if (recentBos && (!cfg.models.requireIdmForModelB || idmSwept)) {
      let originIdx = recentBos.fromIdx;
      let originExt = direction === "BUY" ? candles[originIdx].low : candles[originIdx].high;
      for (let k = Math.max(0, recentBos.fromIdx); k <= recentBos.breakIdx; k++) {
        if (direction === "BUY" && candles[k].low < originExt) {
          originExt = candles[k].low;
          originIdx = k;
        } else if (direction === "SELL" && candles[k].high > originExt) {
          originExt = candles[k].high;
          originIdx = k;
        }
      }

      let legExt = direction === "BUY" ? candles[recentBos.breakIdx].high : candles[recentBos.breakIdx].low;
      let legEndIdx = recentBos.breakIdx;
      for (let k = recentBos.breakIdx; k < n; k++) {
        if (direction === "BUY" && candles[k].high > legExt) {
          legExt = candles[k].high;
          legEndIdx = k;
        } else if (direction === "SELL" && candles[k].low < legExt) {
          legExt = candles[k].low;
          legEndIdx = k;
        }
      }

      const ote = computeOteLevels(originExt, legExt, direction);
      const oteLower = direction === "BUY" ? ote.p79 : ote.p50;
      const oteUpper = direction === "BUY" ? ote.p50 : ote.p79;

      const poi = findConfluencePoi(direction, originIdx, recentBos.breakIdx, oteLower, oteUpper, fvgs, orderBlocks);
      if (poi) {
        const wrongZone =
          (direction === "BUY" && poi.upper > dealingRange.eq) ||
          (direction === "SELL" && poi.lower < dealingRange.eq);

        if (!wrongZone) {
          // Pure SMC Protected SL: selalu di belakang Strong Swing Origin leg (bukan tepi tipis FVG!)
          const slBuf = Math.max(cfg.sl.bufferAtr * atr, cfg.management.spreadPts * 3);
          const sl = Number(
            (direction === "BUY" ? originExt - slBuf : originExt + slBuf).toFixed(2)
          );

          const t1Price = Number((direction === "BUY" ? poi.upper : poi.lower).toFixed(2));
          const t2Price = Number(((poi.lower + poi.upper) / 2).toFixed(2));
          const rawTickets: { name: "T1" | "T2"; price: number; weight: number }[] =
            poi.upper - poi.lower < 0.12 * atr
              ? [{ name: "T2", price: t2Price, weight: 1.0 }]
              : [
                  { name: "T1", price: t1Price, weight: 0.5 },
                  { name: "T2", price: t2Price, weight: 0.5 },
                ];

          const ask = lastBar.close + cfg.management.spreadPts;
          const bid = lastBar.close;
          const validTickets = rawTickets.filter((t) => {
            const okMarket =
              direction === "BUY"
                ? ask > t.price + cfg.management.spreadPts
                : bid < t.price - cfg.management.spreadPts;
            const slDist = Math.abs(t.price - sl);
            return okMarket && slDist >= cfg.sl.minAtr * atr && slDist <= cfg.sl.maxAtr * atr;
          });

          if (validTickets.length > 0) {
            const anchorEntry = validTickets[0].price;
            const targets = buildTargets(
              direction,
              anchorEntry,
              sl,
              legExt,
              opposingPools,
              opposingObs,
              opposingFvgs,
              atr,
              cfg
            );
            if (targets) {
              const { grade, score } = computeInstitutionalGrade({
                htfAligned: biasH1 === effectiveBias || activeScalpFlow === effectiveBias,
                inKillzone: ny.inKillzone,
                amdAligned,
                idmSwept,
                majorPoolSwept: recentBos.tier === "external",
                poiFresh: poi.fresh,
              });

              if (gradeRank(grade) >= gradeRank(cfg.models.minGrade)) {
                const notes: string[] = [
                  `Continuation BOS (${recentBos.tier.toUpperCase()}) @ ${recentBos.level.toFixed(2)}`,
                  `Entry Zona SMC: ${poi.source} ∩ OTE [${poi.lower.toFixed(2)}–${poi.upper.toFixed(2)}]`,
                  `TP1 Zona SMC: ${targets.tp1Label} (+${targets.rrTp1}R) · TP2: ${targets.tp2Label} (+${targets.rrTp2}R)`,
                  `Skor Konfluensi SMC: ${score}/5 (Grade ${grade})`,
                ];
                if (idmSwept) notes.push("Inducement (IDM) tersapu sebelum POI");
                if (amdAligned && midnightOpen) notes.push("Selaras Power of 3 Midnight Open");

                activeSetup = {
                  id: `${lastBar.time}_B_${direction}_${Math.round(recentBos.level)}`,
                  model: "MODEL_B_CONTINUATION",
                  executionMode: "LIMIT_POI",
                  zoneId: poi.id,
                  grade,
                  direction,
                  signalIdx: n - 1,
                  signalTime: lastBar.time,
                  sweepExtreme: originExt,
                  legExtreme: legExt,
                  legStartTime: candles[originIdx].time,
                  legEndTime: candles[legEndIdx].time,
                  mssLevel: recentBos.level,
                  idmSwept,
                  amdAligned,
                  midnightOpen,
                  inKillzone: ny.inKillzone,
                  killzoneName: ny.killzoneName,
                  sessionLabel: ny.sessionLabel,
                  confluenceSource: poi.source,
                  zLower: poi.lower,
                  zUpper: poi.upper,
                  oteLevels: ote,
                  tickets: validTickets,
                  sl,
                  tp1: targets.tp1,
                  tp2: targets.tp2,
                  rrTp1: targets.rrTp1,
                  rrTp2: targets.rrTp2,
                  atr,
                  notes,
                };
              } else {
                modelAReason = "GRADE_TOO_LOW";
              }
            }
          }
        }
      }
    }
  }

  // Lengkapi Step 5-8 Pipeline Checklist
  if (activeSetup) {
    pipeline.push(
      {
        id: "liquidity",
        label: "5. Liquidity Sweep / Zone Tap",
        status: "PASS",
        detail:
          activeSetup.model === "MODEL_C_ZONE_REJECT"
            ? `Tap & Rejection Zona ${activeSetup.confluenceSource} [${activeSetup.zLower.toFixed(2)}–${activeSetup.zUpper.toFixed(2)}]`
            : activeSetup.model === "MODEL_A_REVERSAL"
              ? `Swept ${activeSetup.sweepPool} @ ${activeSetup.sweepLevel?.toFixed(2)}`
              : activeSetup.idmSwept
                ? "Inducement (IDM) tersapu"
                : "Trend BOS Impulsif aktif",
      },
      {
        id: "mss",
        label: "6. Konfirmasi Price Action / MSS",
        status: "PASS",
        detail:
          activeSetup.model === "MODEL_C_ZONE_REJECT"
            ? `Rejection Close Valid @ ${activeSetup.mssLevel.toFixed(2)}`
            : `${activeSetup.model === "MODEL_A_REVERSAL" ? "MSS" : "BOS"} @ ${activeSetup.mssLevel.toFixed(2)}`,
      },
      {
        id: "poi",
        label: "7. Zone-to-Zone Entry POI",
        status: "PASS",
        detail: `${activeSetup.confluenceSource} [${activeSetup.zLower.toFixed(2)} – ${activeSetup.zUpper.toFixed(2)}]`,
      },
      {
        id: "plan",
        label: "8. Setup Plan & Institutional Grade",
        status: "PASS",
        detail: `Grade ${activeSetup.grade} · TP1 +${activeSetup.rrTp1}R · TP2 +${activeSetup.rrTp2}R`,
      }
    );
    return buildResult(
      "APPROVE",
      activeSetup.model === "MODEL_C_ZONE_REJECT"
        ? "APPROVE_MODEL_C"
        : activeSetup.model === "MODEL_A_REVERSAL"
          ? "APPROVE_MODEL_A"
          : "APPROVE_MODEL_B",
      pipeline,
      activeSetup
    );
  }

  const decision = modelAReason.startsWith("WAIT") ? "WAIT" : "REJECT";
  pipeline.push(
    {
      id: "liquidity",
      label: "5. Liquidity Sweep / IDM",
      status: modelASweep ? "PASS" : "WAIT",
      detail: modelASweep
        ? `Swept ${modelASweep.label} @ ${modelASweep.level.toFixed(2)}`
        : `Menunggu sweep ${targetSide} / BOS searah`,
    },
    {
      id: "mss",
      label: "6. MSS / BOS + Displacement",
      status:
        modelAReason === "WAIT_SWEEP" || modelAReason === "WAIT_MSS"
          ? "WAIT"
          : modelAReason === "MSS_STALE"
            ? "FAIL"
            : "PASS",
      detail:
        modelAReason === "MSS_STALE"
          ? "MSS sudah kadaluarsa (> fresh_bars)"
          : modelAReason === "WAIT_MSS" || modelAReason === "WAIT_SWEEP"
            ? "Menunggu konfirmasi displacement break"
            : "MSS terkonfirmasi",
    },
    {
      id: "poi",
      label: "7. Confluence POI ∩ OTE",
      status:
        modelAReason === "NO_CONFLUENCE" || modelAReason === "WRONG_ZONE" ? "FAIL" : "WAIT",
      detail:
        modelAReason === "NO_CONFLUENCE"
          ? "Tidak ada FVG/OB/IFVG/Breaker di pita OTE"
          : modelAReason === "WRONG_ZONE"
            ? "POI berada di sisi salah EQ 50%"
            : "Menunggu zona konfluensi valid",
    },
    {
      id: "plan",
      label: "8. Setup Plan & Institutional Grade",
      status:
        modelAReason === "GRADE_TOO_LOW" ||
        modelAReason === "RR_TOO_LOW" ||
        modelAReason === "PRICE_OR_SL_OUT_OF_RANGE"
          ? "FAIL"
          : "WAIT",
      detail:
        modelAReason === "GRADE_TOO_LOW"
          ? `Skor konfluensi di bawah minimum Grade ${cfg.models.minGrade}`
          : `Status: ${modelAReason}`,
    }
  );

  return buildResult(decision, modelAReason, pipeline);
}
