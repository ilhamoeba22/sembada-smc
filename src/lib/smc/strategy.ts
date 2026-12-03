import {
  analyzeMarketStructure,
  atrWilder,
  avgBody,
  buildLiquidityPools,
  computeDealingRange,
  computeH1Bias,
  detectFvgs,
  detectOrderBlocks,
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

function findConfluencePoi(
  direction: Direction,
  legStartIdx: number,
  legEndIdx: number,
  oteLower: number,
  oteUpper: number,
  fvgs: FvgZone[],
  obs: OrderBlockZone[]
): { source: "FVG" | "IFVG" | "OB" | "BREAKER"; lower: number; upper: number } | null {
  // 1. Prioritas 1: Fresh/Partial FVG dalam leg yang beririsan OTE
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
      return { source: "FVG", lower: lo, upper: hi };
    }
  }

  // 2. Prioritas 2: Inversion FVG (IFVG) searah yang beririsan OTE
  const candIfvgs = fvgs.filter(
    (f) =>
      f.status === "INVERSION" &&
      f.inversionDirection === direction &&
      f.inversionStatus !== "INVALIDATED"
  );
  for (const f of candIfvgs.reverse()) {
    const lo = Math.max(f.lower, oteLower);
    const hi = Math.min(f.upper, oteUpper);
    if (hi > lo) {
      return { source: "IFVG", lower: lo, upper: hi };
    }
  }

  // 3. Prioritas 3: Order Block aktif dalam leg yang beririsan OTE
  const candObs = obs
    .filter(
      (ob) =>
        ob.direction === direction &&
        ob.status !== "BREAKER" &&
        ob.startIdx >= Math.max(0, legStartIdx - 3) &&
        ob.startIdx <= legEndIdx + 1
    )
    .reverse();

  for (const ob of candObs) {
    const lo = Math.max(ob.lower, oteLower);
    const hi = Math.min(ob.upper, oteUpper);
    if (hi > lo) {
      return { source: "OB", lower: lo, upper: hi };
    }
  }

  // 4. Prioritas 4: Breaker Block searah yang beririsan OTE
  const candBreakers = obs
    .filter(
      (ob) =>
        ob.status === "BREAKER" &&
        ob.breakerDirection === direction &&
        ob.breakerStatus !== "INVALIDATED"
    )
    .reverse();

  for (const bb of candBreakers) {
    const lo = Math.max(bb.lower, oteLower);
    const hi = Math.min(bb.upper, oteUpper);
    if (hi > lo) {
      return { source: "BREAKER", lower: lo, upper: hi };
    }
  }

  return null;
}

function buildTargets(
  direction: Direction,
  tRef: number,
  sl: number,
  legExtreme: number,
  opposingPools: LiquidityPool[],
  atr: number,
  cfg: SmcConfig
): { tp1: number; tp2: number; rrTp1: number; rrTp2: number } | null {
  const R = Math.abs(tRef - sl);
  if (R <= 1e-4) return null;
  const tpBuf = Math.max(cfg.tp.bufferAtr * atr, cfg.management.spreadPts);

  const candidates: { level: number; rr: number }[] = [];
  if ((direction === "BUY" && legExtreme > tRef) || (direction === "SELL" && legExtreme < tRef)) {
    candidates.push({
      level: legExtreme,
      rr: Math.abs(legExtreme - tRef) / R,
    });
  }

  for (const p of opposingPools) {
    if (p.status === "BROKEN") continue;
    if (direction === "BUY" && p.level > tRef) {
      candidates.push({ level: p.level, rr: (p.level - tRef) / R });
    } else if (direction === "SELL" && p.level < tRef) {
      candidates.push({ level: p.level, rr: (tRef - p.level) / R });
    }
  }

  candidates.sort((a, b) => Math.abs(a.level - tRef) - Math.abs(b.level - tRef));

  const tp1Cand = candidates.find((c) => c.rr >= cfg.tp.minRrTp1);
  if (!tp1Cand && candidates.length === 0) return null;

  let tp1: number;
  let rrTp1: number;

  if (!tp1Cand) {
    // Jika tidak ada pool >= minRrTp1, gunakan legExtreme hanya jika >= minRrTp1, selain itu tolak RR_TOO_LOW
    return null;
  } else if (tp1Cand.rr > cfg.tp.maxRrTp1) {
    rrTp1 = Math.max(cfg.tp.minRrTp1, 1.35);
    tp1 = direction === "BUY" ? tRef + rrTp1 * R : tRef - rrTp1 * R;
  } else {
    tp1 = direction === "BUY" ? tp1Cand.level - tpBuf : tp1Cand.level + tpBuf;
    rrTp1 = Math.abs(tp1 - tRef) / R;
  }

  let tp2: number | null = null;
  for (const c of candidates) {
    if (c.rr >= cfg.tp.minRrTp2) {
      const targetP = direction === "BUY" ? c.level - tpBuf : c.level + tpBuf;
      if (
        (direction === "BUY" && targetP >= tp1 + 0.5 * R) ||
        (direction === "SELL" && targetP <= tp1 - 0.5 * R)
      ) {
        tp2 = targetP;
        break;
      }
    }
  }
  if (tp2 === null) {
    const fb = Math.max(cfg.tp.minRrTp2, rrTp1 + 1.0, cfg.tp.fallbackRr);
    tp2 = direction === "BUY" ? tRef + fb * R : tRef - fb * R;
  }

  const rrTp2 = Math.abs(tp2 - tRef) / R;
  return {
    tp1: Number(tp1.toFixed(2)),
    tp2: Number(tp2.toFixed(2)),
    rrTp1: Number(rrTp1.toFixed(2)),
    rrTp2: Number(rrTp2.toFixed(2)),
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
 * Evaluasi Full Institutional SMC (Model A Reversal + Model B Trend Continuation) secara kausal.
 * Menghasilkan seluruh objek gambar visual chart + SetupPlan + 8-step Pipeline Checklist.
 */
export function evaluateFullSmc(opts: EvaluateOptions): SmcAnalysisResult {
  const { candles, timeframe, cfg, includeMtfZones = true } = opts;
  const n = candles.length;

  const emptyResult = (reasonCode: string): SmcAnalysisResult => ({
    timeframe,
    lastTime: n > 0 ? candles[n - 1].time : 0,
    lastPrice: n > 0 ? candles[n - 1].close : 0,
    atr: 0,
    biasH1: 0,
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

  // 2. Struktur Pasar, OB, FVG, Liquidity pada Timeframe Chart Aktif
  const structure = analyzeMarketStructure(candles, cfg);
  const fvgs = detectFvgs(candles, atrArr, timeframe, cfg);
  const orderBlocks = detectOrderBlocks(candles, structure.breaks, structure.inducements, timeframe, cfg);
  const liquidityPools = buildLiquidityPools(candles, structure.swings, atrArr, cfg);

  // 3. Multi-Timeframe H1 Bias & M15 Dealing Range + Proyeksi HTF Zones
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

  const biasH1Raw = computeH1Bias(h1Data, cfg);
  const biasChart = structure.externalTrend;
  const effectiveBias: -1 | 0 | 1 = biasH1Raw !== 0 ? biasH1Raw : biasChart;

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

  // Dealing Range utama (gunakan M15 bila sedang di M1/M5, atau struktur timeframe saat ini)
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

  // 4. Evaluasi Pipeline 8 Tahap + Model A (Reversal) & Model B (Continuation)
  const pipeline: PipelineStep[] = [];
  let decision: SmcAnalysisResult["decision"] = "WAIT";
  let reasonCode = "WAIT_SWEEP";
  let activeSetup: SetupPlan | null = null;

  // Step 1: Session & Blackout
  if (ny.isBlackout) {
    pipeline.push({
      id: "session",
      label: "1. NY Session & Killzone",
      status: "FAIL",
      detail: ny.isWeekend ? "Weekend Blackout" : "Rollover Blackout (16:55-18:05 NY)",
    });
    return {
      timeframe,
      lastTime: lastBar.time,
      lastPrice: lastBar.close,
      atr,
      biasH1: biasH1Raw,
      biasChart,
      sessionLabel: ny.sessionLabel,
      inKillzone: ny.inKillzone,
      killzoneName: ny.killzoneName,
      isBlackout: true,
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
      activeSetup: null,
      decision: "REJECT",
      reasonCode: "ROLLOVER_BLACKOUT",
      pipeline,
    };
  }

  if (cfg.models.killzoneOnly && !ny.inKillzone) {
    pipeline.push({
      id: "session",
      label: "1. NY Session & Killzone",
      status: "FAIL",
      detail: `${ny.sessionLabel} (Killzone Only aktif)`,
    });
    reasonCode = "OUT_OF_KILLZONE";
    decision = "REJECT";
  } else {
    pipeline.push({
      id: "session",
      label: "1. NY Session & Killzone",
      status: ny.inKillzone ? "PASS" : "INFO",
      detail: ny.inKillzone ? `${ny.killzoneName} Killzone Aktif` : `${ny.sessionLabel} (Off-Killzone)`,
    });
  }

  // Step 2: H1 Bias
  if (effectiveBias === 0) {
    pipeline.push({
      id: "bias",
      label: "2. H1 Structural Bias",
      status: "FAIL",
      detail: "BIAS_NEUTRAL — belum ada break struktur H1",
    });
    return {
      timeframe,
      lastTime: lastBar.time,
      lastPrice: lastBar.close,
      atr,
      biasH1: biasH1Raw,
      biasChart,
      sessionLabel: ny.sessionLabel,
      inKillzone: ny.inKillzone,
      killzoneName: ny.killzoneName,
      isBlackout: false,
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
      activeSetup: null,
      decision: "REJECT",
      reasonCode: "BIAS_NEUTRAL",
      pipeline,
    };
  }

  const direction: Direction = effectiveBias > 0 ? "BUY" : "SELL";
  pipeline.push({
    id: "bias",
    label: "2. H1 Structural Bias",
    status: "PASS",
    detail: direction === "BUY" ? "BULLISH (Cari Buy Discount)" : "BEARISH (Cari Sell Premium)",
  });

  // Step 3: AMD Midnight Open alignment
  const amdAligned =
    midnightOpen === null ||
    (direction === "BUY" ? lastBar.close <= midnightOpen : lastBar.close >= midnightOpen);
  pipeline.push({
    id: "amd",
    label: "3. Power of 3 (NY Midnight Open)",
    status: amdAligned ? "PASS" : cfg.models.requireAmdMidnightFilter ? "FAIL" : "INFO",
    detail:
      midnightOpen === null
        ? "Belum tersedia"
        : `${amdAligned ? "Selaras" : "Lawan sisi"} @ ${midnightOpen.toFixed(2)}`,
  });

  if (decision === "REJECT") {
    return {
      timeframe,
      lastTime: lastBar.time,
      lastPrice: lastBar.close,
      atr,
      biasH1: biasH1Raw,
      biasChart,
      sessionLabel: ny.sessionLabel,
      inKillzone: ny.inKillzone,
      killzoneName: ny.killzoneName,
      isBlackout: false,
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
      activeSetup: null,
      decision,
      reasonCode,
      pipeline,
    };
  }

  if (cfg.models.requireAmdMidnightFilter && !amdAligned) {
    return {
      timeframe,
      lastTime: lastBar.time,
      lastPrice: lastBar.close,
      atr,
      biasH1: biasH1Raw,
      biasChart,
      sessionLabel: ny.sessionLabel,
      inKillzone: ny.inKillzone,
      killzoneName: ny.killzoneName,
      isBlackout: false,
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
      activeSetup: null,
      decision: "REJECT",
      reasonCode: "AMD_MISALIGNED",
      pipeline,
    };
  }

  // Step 4: Dealing Range & EQ
  const drValid = dealingRange !== null && dealingRange.status === "VALID";
  pipeline.push({
    id: "range",
    label: "4. True Dealing Range & EQ 50%",
    status: drValid ? "PASS" : "FAIL",
    detail: dealingRange
      ? `EQ ${dealingRange.eq.toFixed(2)} [${dealingRange.rangeLow.toFixed(2)} – ${dealingRange.rangeHigh.toFixed(2)}]`
      : "Range belum terbentuk",
  });

  if (!drValid || !dealingRange) {
    return {
      timeframe,
      lastTime: lastBar.time,
      lastPrice: lastBar.close,
      atr,
      biasH1: biasH1Raw,
      biasChart,
      sessionLabel: ny.sessionLabel,
      inKillzone: ny.inKillzone,
      killzoneName: ny.killzoneName,
      isBlackout: false,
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
      activeSetup: null,
      decision: "REJECT",
      reasonCode: "RANGE_INVALID",
      pipeline,
    };
  }

  const opposingSide = direction === "BUY" ? "BSL" : "SSL";
  const targetSide = direction === "BUY" ? "SSL" : "BSL";
  const opposingPools = liquidityPools.filter((p) => p.side === opposingSide);

  // Cek apakah Inducement terbaru sudah tersapu
  const recentIdm = [...structure.inducements]
    .reverse()
    .find((idm) => idm.direction === direction && idm.idx >= n - 60);
  const idmSwept = Boolean(recentIdm && recentIdm.swept);

  // =========================================================================
  // MODEL A: LIQUIDITY SWEEP REVERSAL (Sweep -> MSS + Displacement -> POI ∩ OTE)
  // =========================================================================
  let modelAReason = "WAIT_SWEEP";
  let modelASweep: LiquidityPool | null = null;

  if (cfg.models.modelAReversal) {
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

    if (modelASweep && modelASweep.sweepExtremeIdx !== undefined && modelASweep.sweepExtreme !== undefined) {
      if (modelASweep.tooDeep) {
        modelAReason = "SWEEP_TOO_DEEP";
      } else {
        const eIdx = modelASweep.sweepExtremeIdx;
        const sweepExt = modelASweep.sweepExtreme;

        // Cari internal swing berlawanan terakhir sebelum eIdx -> MSS level
        const intSwings = structure.swings.filter((s) => s.tier === "internal");
        const candSwings = intSwings.filter(
          (s) =>
            s.type === (direction === "BUY" ? "high" : "low") &&
            s.confirmedAt <= eIdx &&
            s.idx >= Math.max(0, eIdx - 30)
        );
        const mssSwing = candSwings.length > 0 ? candSwings[candSwings.length - 1] : null;

        if (!mssSwing) {
          modelAReason = "WAIT_MSS";
        } else {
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
          } else if (mssIdx < n - cfg.mss.freshBars) {
            modelAReason = "MSS_STALE";
          } else {
            // Hitung leg extreme & OTE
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

            const poi = findConfluencePoi(direction, eIdx, mssIdx, oteLower, oteUpper, fvgs, orderBlocks);
            if (!poi) {
              modelAReason = "NO_CONFLUENCE";
            } else {
              const drEffEq =
                direction === "BUY"
                  ? (dealingRange.rangeHigh + Math.min(dealingRange.rangeLow, sweepExt)) / 2
                  : (Math.max(dealingRange.rangeHigh, sweepExt) + dealingRange.rangeLow) / 2;

              const wrongZone =
                (direction === "BUY" && poi.upper > drEffEq) ||
                (direction === "SELL" && poi.lower < drEffEq);

              if (wrongZone) {
                modelAReason = "WRONG_ZONE";
              } else {
                const slBuf = Math.max(cfg.sl.bufferAtr * atr, cfg.management.spreadPts * 3);
                const sl = Number(
                  (direction === "BUY" ? sweepExt - slBuf : sweepExt + slBuf).toFixed(2)
                );

                const t1Price = Number((direction === "BUY" ? poi.upper : poi.lower).toFixed(2));
                const t2Price = Number(((poi.lower + poi.upper) / 2).toFixed(2));
                const zHeight = poi.upper - poi.lower;

                const rawTickets: { name: "T1" | "T2"; price: number; weight: number }[] =
                  zHeight < 0.1 * atr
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
                  const okSl = slDist >= cfg.sl.minAtr * atr && slDist <= cfg.sl.maxAtr * atr;
                  return okMarket && okSl;
                });

                if (validTickets.length === 0) {
                  modelAReason = "PRICE_OR_SL_OUT_OF_RANGE";
                } else {
                  const tRef = (poi.lower + poi.upper) / 2;
                  const targets = buildTargets(
                    direction,
                    tRef,
                    sl,
                    legExt,
                    opposingPools,
                    atr,
                    cfg
                  );

                  if (!targets) {
                    modelAReason = "RR_TOO_LOW";
                  } else {
                    // Hitung Grade Kualitas Setup (A+ / A / B)
                    let score = 0;
                    if (ny.inKillzone) score++;
                    if (idmSwept) score++;
                    if (amdAligned) score++;
                    if (poi.source === "FVG" || poi.source === "IFVG") score++;
                    const grade: SetupPlan["grade"] = score >= 3 ? "A+" : score >= 2 ? "A" : "B";

                    const notes: string[] = [
                      `Sweep ${modelASweep.label} @ ${modelASweep.level.toFixed(2)}`,
                      `MSS konfirmasi @ ${mssSwing.price.toFixed(2)}`,
                      `Konfluensi ${poi.source} ∩ OTE [${poi.lower.toFixed(2)}–${poi.upper.toFixed(2)}]`,
                    ];
                    if (idmSwept) notes.push("Inducement (IDM) tersapu");
                    if (amdAligned && midnightOpen) notes.push("Selaras Power of 3 Midnight Open");

                    activeSetup = {
                      id: `${lastBar.time}_A_${direction}_${Math.round(sweepExt)}`,
                      model: "MODEL_A_REVERSAL",
                      grade,
                      direction,
                      signalIdx: n - 1,
                      signalTime: lastBar.time,
                      sweepPool: modelASweep.label,
                      sweepLevel: modelASweep.level,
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
                    decision = "APPROVE";
                    reasonCode = "APPROVE_MODEL_A";
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // MODEL B: BOS TREND CONTINUATION (BOS + Displacement searah H1 -> Pullback ke POI ∩ OTE)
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
      // Cari titik awal leg (origin terendah untuk BUY / tertinggi untuk SELL)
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
          const slBuf = Math.max(cfg.sl.bufferAtr * atr, cfg.management.spreadPts * 3);
          const slAnchor = direction === "BUY" ? Math.min(poi.lower, originExt) : Math.max(poi.upper, originExt);
          const sl = Number(
            (direction === "BUY" ? slAnchor - slBuf : slAnchor + slBuf).toFixed(2)
          );

          const t1Price = Number((direction === "BUY" ? poi.upper : poi.lower).toFixed(2));
          const t2Price = Number(((poi.lower + poi.upper) / 2).toFixed(2));
          const rawTickets: { name: "T1" | "T2"; price: number; weight: number }[] =
            poi.upper - poi.lower < 0.1 * atr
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
            const tRef = (poi.lower + poi.upper) / 2;
            const targets = buildTargets(direction, tRef, sl, legExt, opposingPools, atr, cfg);
            if (targets) {
              let score = 0;
              if (ny.inKillzone) score++;
              if (idmSwept) score++;
              if (amdAligned) score++;
              if (recentBos.tier === "external") score++;
              const grade: SetupPlan["grade"] = score >= 3 ? "A+" : score >= 2 ? "A" : "B";

              const notes: string[] = [
                `Continuation BOS (${recentBos.tier.toUpperCase()}) @ ${recentBos.level.toFixed(2)}`,
                `Konfluensi ${poi.source} ∩ OTE [${poi.lower.toFixed(2)}–${poi.upper.toFixed(2)}]`,
              ];
              if (idmSwept) notes.push("Inducement (IDM) tersapu sebelum POI");
              if (amdAligned && midnightOpen) notes.push("Selaras Power of 3 Midnight Open");

              activeSetup = {
                id: `${lastBar.time}_B_${direction}_${Math.round(recentBos.level)}`,
                model: "MODEL_B_CONTINUATION",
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
              decision = "APPROVE";
              reasonCode = "APPROVE_MODEL_B";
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
        label: "5. Liquidity Sweep / IDM",
        status: "PASS",
        detail:
          activeSetup.model === "MODEL_A_REVERSAL"
            ? `Swept ${activeSetup.sweepPool} @ ${activeSetup.sweepLevel?.toFixed(2)}`
            : activeSetup.idmSwept
              ? "Inducement (IDM) tersapu"
              : "Trend BOS Impulsif aktif",
      },
      {
        id: "mss",
        label: "6. MSS / BOS + Displacement",
        status: "PASS",
        detail: `${activeSetup.model === "MODEL_A_REVERSAL" ? "MSS" : "BOS"} @ ${activeSetup.mssLevel.toFixed(2)}`,
      },
      {
        id: "poi",
        label: "7. Confluence POI ∩ OTE",
        status: "PASS",
        detail: `${activeSetup.confluenceSource} [${activeSetup.zLower.toFixed(2)} – ${activeSetup.zUpper.toFixed(2)}]`,
      },
      {
        id: "plan",
        label: "8. Setup Plan & R:R",
        status: "PASS",
        detail: `Grade ${activeSetup.grade} · TP1 ${activeSetup.rrTp1}R · TP2 ${activeSetup.rrTp2}R`,
      }
    );
  } else {
    reasonCode = modelAReason;
    decision = modelAReason.startsWith("WAIT") ? "WAIT" : "REJECT";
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
          modelAReason === "NO_CONFLUENCE" || modelAReason === "WRONG_ZONE"
            ? "FAIL"
            : "WAIT",
        detail:
          modelAReason === "NO_CONFLUENCE"
            ? "Tidak ada FVG/IFVG/OB/Breaker di pita OTE"
            : modelAReason === "WRONG_ZONE"
              ? "POI berada di sisi salah EQ 50%"
              : "Menunggu zona konfluensi valid",
      },
      {
        id: "plan",
        label: "8. Setup Plan & R:R",
        status:
          modelAReason === "RR_TOO_LOW" || modelAReason === "PRICE_OR_SL_OUT_OF_RANGE"
            ? "FAIL"
            : "WAIT",
        detail: `Status: ${reasonCode}`,
      }
    );
  }

  return {
    timeframe,
    lastTime: lastBar.time,
    lastPrice: lastBar.close,
    atr,
    biasH1: biasH1Raw,
    biasChart,
    sessionLabel: ny.sessionLabel,
    inKillzone: ny.inKillzone,
    killzoneName: ny.killzoneName,
    isBlackout: false,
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
  };
}
