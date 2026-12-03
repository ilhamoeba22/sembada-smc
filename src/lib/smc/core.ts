import {
  Candle,
  DealingRangeInfo,
  Direction,
  FvgZone,
  InducementPoint,
  LiquidityPool,
  OrderBlockZone,
  SmcConfig,
  StructureBreak,
  SwingPoint,
  Timeframe,
} from "./types";
import { extractSessionsAndMidnightOpens, getNyTimeInfo } from "./sessions";

export const TF_SECONDS: Record<Timeframe, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14400,
  D1: 86400,
};

/**
 * Resample candle LTF ke HTF (misal M5 -> M15/H1/H4/D1, atau H1 -> H4/D1) secara deterministik.
 */
export function resampleCandles(candles: Candle[], targetTf: Timeframe): Candle[] {
  if (candles.length === 0) return [];
  const bucketSec = TF_SECONDS[targetTf];
  const out: Candle[] = [];
  let cur: Candle | null = null;
  let curBucket = -1;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const b = Math.floor(c.time / bucketSec) * bucketSec;
    if (b !== curBucket) {
      if (cur) out.push(cur);
      curBucket = b;
      cur = {
        time: b,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      };
    } else if (cur) {
      if (c.high > cur.high) cur.high = c.high;
      if (c.low < cur.low) cur.low = c.low;
      cur.close = c.close;
      cur.volume += c.volume;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Wilder Smoothed ATR (periode default 14).
 */
export function atrWilder(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const atr = new Array<number>(n).fill(0);
  if (n === 0) return atr;

  const tr = new Array<number>(n).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }

  if (n < period) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += tr[i];
      atr[i] = sum / (i + 1);
    }
    return atr;
  }

  let initSum = 0;
  for (let i = 0; i < period; i++) {
    initSum += tr[i];
    atr[i] = initSum / (i + 1);
  }
  atr[period - 1] = initSum / period;
  for (let i = period; i < n; i++) {
    atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

/**
 * Rata-rata ukuran body dari `period` candle tertutup sebelum index `idx`.
 */
export function avgBody(candles: Candle[], idx: number, period = 20): number {
  if (idx <= 0) return 0;
  const start = Math.max(0, idx - period);
  let sum = 0;
  const count = idx - start;
  for (let i = start; i < idx; i++) {
    sum += Math.abs(candles[i].close - candles[i].open);
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Deteksi Displacement candle (+1 bullish, -1 bearish, 0 bukan displacement).
 */
export function isDisplacement(
  c: Candle,
  avgBodyVal: number,
  bodyMult = 1.45,
  bodyRatio = 0.58
): -1 | 0 | 1 {
  const body = Math.abs(c.close - c.open);
  const rng = c.high - c.low;
  if (rng <= 0 || avgBodyVal <= 0) return 0;
  if (body < bodyMult * avgBodyVal) return 0;
  if (body / rng < bodyRatio) return 0;
  return c.close > c.open ? 1 : -1;
}

/**
 * Strict causal fractal swings (tanpa look-ahead: baru valid saat candle k + n sudah closed).
 */
export function detectSwings(
  candles: Candle[],
  n: number,
  tier: "external" | "internal"
): SwingPoint[] {
  const len = candles.length;
  const points: SwingPoint[] = [];
  if (len < 2 * n + 1) return points;

  for (let k = n; k < len - n; k++) {
    const hK = candles[k].high;
    const lK = candles[k].low;

    let isHigh = true;
    for (let j = 1; j <= n; j++) {
      if (candles[k - j].high >= hK || candles[k + j].high >= hK) {
        isHigh = false;
        break;
      }
    }
    if (isHigh) {
      points.push({
        idx: k,
        time: candles[k].time,
        price: hK,
        type: "high",
        tier,
        confirmedAt: k + n,
      });
    }

    let isLow = true;
    for (let j = 1; j <= n; j++) {
      if (candles[k - j].low <= lK || candles[k + j].low <= lK) {
        isLow = false;
        break;
      }
    }
    if (isLow) {
      points.push({
        idx: k,
        time: candles[k].time,
        price: lK,
        type: "low",
        tier,
        confirmedAt: k + n,
      });
    }
  }
  return points;
}

export interface MarketStructureResult {
  swings: SwingPoint[];
  breaks: StructureBreak[];
  inducements: InducementPoint[];
  externalTrend: -1 | 0 | 1;
  internalTrend: -1 | 0 | 1;
  /** True structural Dealing Range leg (Strong Low -> Weak High atau Strong High -> Weak Low) */
  structuralRange: {
    direction: Direction | "NEUTRAL";
    rangeHigh: number;
    rangeLow: number;
    startTime: number;
    endTime: number;
    strongLabel: string;
    weakLabel: string;
  } | null;
}

/**
 * Engine Struktur Pasar Kausal (External + Internal BOS/CHoCH, HH/HL/LH/LL, Strong/Weak Anchors, & Inducement IDM).
 * Membedakan tegas Body Close Break (valid BOS/CHoCH) vs Wick-only (sweep).
 */
export function analyzeMarketStructure(
  candles: Candle[],
  cfg: SmcConfig
): MarketStructureResult {
  const n = candles.length;
  const extSwings = detectSwings(candles, cfg.swings.externalN, "external");
  const intSwings = detectSwings(candles, cfg.swings.internalN, "internal");

  const extByConfirm = new Map<number, SwingPoint[]>();
  for (const s of extSwings) {
    const arr = extByConfirm.get(s.confirmedAt);
    if (arr) arr.push(s);
    else extByConfirm.set(s.confirmedAt, [s]);
  }

  const intByConfirm = new Map<number, SwingPoint[]>();
  for (const s of intSwings) {
    const arr = intByConfirm.get(s.confirmedAt);
    if (arr) arr.push(s);
    else intByConfirm.set(s.confirmedAt, [s]);
  }

  const breaks: StructureBreak[] = [];
  const inducements: InducementPoint[] = [];

  let extTrend: -1 | 0 | 1 = 0;
  let intTrend: -1 | 0 | 1 = 0;

  let activeExtHigh: (SwingPoint & { broken: boolean }) | null = null;
  let activeExtLow: (SwingPoint & { broken: boolean }) | null = null;
  let prevExtHighPrice: number | null = null;
  let prevExtLowPrice: number | null = null;

  let activeIntHigh: (SwingPoint & { broken: boolean }) | null = null;
  let activeIntLow: (SwingPoint & { broken: boolean }) | null = null;

  // Anchors untuk True Institutional Dealing Range
  let strongLow: { idx: number; time: number; price: number } | null = null;
  let weakHigh: { idx: number; time: number; price: number } | null = null;
  let strongHigh: { idx: number; time: number; price: number } | null = null;
  let weakLow: { idx: number; time: number; price: number } | null = null;
  let lastExtBreakIdx = -1;

  // Track inducement aktif per external leg
  let currentIdm: InducementPoint | null = null;

  for (let i = 0; i < n; i++) {
    const c = candles[i];

    // 1. Registrasi External swings yang baru terkonfirmasi di bar i
    const newExt = extByConfirm.get(i);
    if (newExt) {
      for (const s of newExt) {
        if (s.type === "high") {
          if (prevExtHighPrice !== null) {
            s.tag = s.price > prevExtHighPrice ? "HH" : "LH";
          }
          prevExtHighPrice = s.price;
          activeExtHigh = { ...s, broken: false };
        } else {
          if (prevExtLowPrice !== null) {
            s.tag = s.price < prevExtLowPrice ? "LL" : "HL";
          }
          prevExtLowPrice = s.price;
          activeExtLow = { ...s, broken: false };
        }
      }
    }

    // 2. Registrasi Internal swings yang baru terkonfirmasi di bar i
    const newInt = intByConfirm.get(i);
    if (newInt) {
      for (const s of newInt) {
        if (s.type === "high") {
          activeIntHigh = { ...s, broken: false };
          // Dalam tren bearish eksternal, internal swing high pertama pasca BOS menjadi Inducement (IDM)
          if (extTrend === -1 && s.idx > lastExtBreakIdx && (!currentIdm || currentIdm.swept || currentIdm.direction !== "SELL")) {
            currentIdm = {
              id: `IDM_SELL_${s.time}`,
              direction: "SELL",
              idx: s.idx,
              time: s.time,
              price: s.price,
              swept: false,
            };
            inducements.push(currentIdm);
          }
        } else {
          activeIntLow = { ...s, broken: false };
          // Dalam tren bullish eksternal, internal swing low pertama pasca BOS menjadi Inducement (IDM)
          if (extTrend === 1 && s.idx > lastExtBreakIdx && (!currentIdm || currentIdm.swept || currentIdm.direction !== "BUY")) {
            currentIdm = {
              id: `IDM_BUY_${s.time}`,
              direction: "BUY",
              idx: s.idx,
              time: s.time,
              price: s.price,
              swept: false,
            };
            inducements.push(currentIdm);
          }
        }
      }
    }

    // 3. Update status sweep Inducement
    if (currentIdm && !currentIdm.swept && i > currentIdm.idx + cfg.swings.internalN) {
      if (currentIdm.direction === "BUY" && c.low < currentIdm.price) {
        currentIdm.swept = true;
        currentIdm.sweptIdx = i;
        currentIdm.sweptTime = c.time;
      } else if (currentIdm.direction === "SELL" && c.high > currentIdm.price) {
        currentIdm.swept = true;
        currentIdm.sweptIdx = i;
        currentIdm.sweptTime = c.time;
      }
    }

    // 4. Update ekstrem Weak High / Weak Low berjalan
    if (extTrend === 1 && strongLow) {
      if (!weakHigh || c.high > weakHigh.price) {
        weakHigh = { idx: i, time: c.time, price: c.high };
      }
    } else if (extTrend === -1 && strongHigh) {
      if (!weakLow || c.low < weakLow.price) {
        weakLow = { idx: i, time: c.time, price: c.low };
      }
    }

    const avgB = avgBody(candles, i, cfg.displacement.avgBodyPeriod);
    const disp = isDisplacement(c, avgB, cfg.displacement.bodyMult, cfg.displacement.bodyRatio);

    // 5. External Structure Break (HANYA Body Close Break yang valid BOS/CHoCH!)
    if (activeExtHigh && !activeExtHigh.broken && c.close > activeExtHigh.price) {
      const typ: "BOS" | "CHoCH" = extTrend === -1 ? "CHoCH" : "BOS";
      extTrend = 1;
      activeExtHigh.broken = true;
      lastExtBreakIdx = i;
      currentIdm = null;

      // Cari titik terendah absolut antara swing high yang ditembus dan bar break -> Strong Low
      let minLow = candles[activeExtHigh.idx].low;
      let minIdx = activeExtHigh.idx;
      for (let k = activeExtHigh.idx; k <= i; k++) {
        if (candles[k].low < minLow) {
          minLow = candles[k].low;
          minIdx = k;
        }
      }
      strongLow = { idx: minIdx, time: candles[minIdx].time, price: minLow };
      weakHigh = { idx: i, time: c.time, price: c.high };
      strongHigh = null;
      weakLow = null;

      breaks.push({
        id: `EXT_${typ}_BUY_${c.time}`,
        type: typ,
        tier: "external",
        direction: "BUY",
        fromIdx: activeExtHigh.idx,
        fromTime: activeExtHigh.time,
        breakIdx: i,
        breakTime: c.time,
        level: activeExtHigh.price,
        hasDisplacement: disp === 1,
      });
    } else if (activeExtLow && !activeExtLow.broken && c.close < activeExtLow.price) {
      const typ: "BOS" | "CHoCH" = extTrend === 1 ? "CHoCH" : "BOS";
      extTrend = -1;
      activeExtLow.broken = true;
      lastExtBreakIdx = i;
      currentIdm = null;

      // Cari titik tertinggi absolut antara swing low yang ditembus dan bar break -> Strong High
      let maxHigh = candles[activeExtLow.idx].high;
      let maxIdx = activeExtLow.idx;
      for (let k = activeExtLow.idx; k <= i; k++) {
        if (candles[k].high > maxHigh) {
          maxHigh = candles[k].high;
          maxIdx = k;
        }
      }
      strongHigh = { idx: maxIdx, time: candles[maxIdx].time, price: maxHigh };
      weakLow = { idx: i, time: c.time, price: c.low };
      strongLow = null;
      weakHigh = null;

      breaks.push({
        id: `EXT_${typ}_SELL_${c.time}`,
        type: typ,
        tier: "external",
        direction: "SELL",
        fromIdx: activeExtLow.idx,
        fromTime: activeExtLow.time,
        breakIdx: i,
        breakTime: c.time,
        level: activeExtLow.price,
        hasDisplacement: disp === -1,
      });
    }

    // 6. Internal Structure Break (iBOS / iCHoCH)
    if (activeIntHigh && !activeIntHigh.broken && c.close > activeIntHigh.price) {
      const typ: "BOS" | "CHoCH" = intTrend === -1 ? "CHoCH" : "BOS";
      intTrend = 1;
      activeIntHigh.broken = true;
      breaks.push({
        id: `INT_${typ}_BUY_${c.time}`,
        type: typ,
        tier: "internal",
        direction: "BUY",
        fromIdx: activeIntHigh.idx,
        fromTime: activeIntHigh.time,
        breakIdx: i,
        breakTime: c.time,
        level: activeIntHigh.price,
        hasDisplacement: disp === 1,
      });
    } else if (activeIntLow && !activeIntLow.broken && c.close < activeIntLow.price) {
      const typ: "BOS" | "CHoCH" = intTrend === 1 ? "CHoCH" : "BOS";
      intTrend = -1;
      activeIntLow.broken = true;
      breaks.push({
        id: `INT_${typ}_SELL_${c.time}`,
        type: typ,
        tier: "internal",
        direction: "SELL",
        fromIdx: activeIntLow.idx,
        fromTime: activeIntLow.time,
        breakIdx: i,
        breakTime: c.time,
        level: activeIntLow.price,
        hasDisplacement: disp === -1,
      });
    }
  }

  // Tandai swing anchor Strong/Weak pada extSwings
  if (extTrend === 1 && strongLow) {
    const match = extSwings.find((s) => s.type === "low" && s.idx === strongLow!.idx);
    if (match) match.tag = "Strong Low";
  } else if (extTrend === -1 && strongHigh) {
    const match = extSwings.find((s) => s.type === "high" && s.idx === strongHigh!.idx);
    if (match) match.tag = "Strong High";
  }

  let structuralRange: MarketStructureResult["structuralRange"] = null;
  if (extTrend === 1 && strongLow && weakHigh && weakHigh.price > strongLow.price) {
    structuralRange = {
      direction: "BUY",
      rangeHigh: weakHigh.price,
      rangeLow: strongLow.price,
      startTime: strongLow.time,
      endTime: candles[n - 1].time,
      strongLabel: "Strong Low",
      weakLabel: "Weak High",
    };
  } else if (extTrend === -1 && strongHigh && weakLow && strongHigh.price > weakLow.price) {
    structuralRange = {
      direction: "SELL",
      rangeHigh: strongHigh.price,
      rangeLow: weakLow.price,
      startTime: strongHigh.time,
      endTime: candles[n - 1].time,
      strongLabel: "Strong High",
      weakLabel: "Weak Low",
    };
  }

  return {
    swings: [...extSwings, ...intSwings],
    breaks,
    inducements,
    externalTrend: extTrend,
    internalTrend: intTrend,
    structuralRange,
  };
}

/**
 * Deteksi Fair Value Gap (FVG) + Pelacakan Pengisian Dinamis (Shrinking Partial Fill, CE 50%, Exact Termination)
 * + Konversi Otomatis menjadi Inversion FVG (IFVG) saat ditembus body close.
 */
export function detectFvgs(
  candles: Candle[],
  atrArr: number[],
  timeframe: Timeframe,
  cfg: SmcConfig
): FvgZone[] {
  const n = candles.length;
  const zones: FvgZone[] = [];
  if (n < 3) return zones;

  for (let i = 2; i < n; i++) {
    const a = atrArr[i] || (candles[i].high - candles[i].low) || 1;
    const minGap = cfg.fvg.minAtr * a;

    let zone: FvgZone | null = null;
    if (candles[i - 2].high < candles[i].low) {
      const lower = candles[i - 2].high;
      const upper = candles[i].low;
      const height = upper - lower;
      if (height >= minGap) {
        zone = {
          id: `FVG_${timeframe}_BUY_${candles[i - 1].time}`,
          direction: "BUY",
          timeframe,
          startIdx: i - 1,
          startTime: candles[i - 1].time,
          endIdx: null,
          endTime: null,
          upper,
          lower,
          remainingUpper: upper,
          remainingLower: lower,
          ce: (upper + lower) / 2,
          ceTouched: false,
          height,
          status: "UNMITIGATED",
        };
      }
    } else if (candles[i - 2].low > candles[i].high) {
      const lower = candles[i].high;
      const upper = candles[i - 2].low;
      const height = upper - lower;
      if (height >= minGap) {
        zone = {
          id: `FVG_${timeframe}_SELL_${candles[i - 1].time}`,
          direction: "SELL",
          timeframe,
          startIdx: i - 1,
          startTime: candles[i - 1].time,
          endIdx: null,
          endTime: null,
          upper,
          lower,
          remainingUpper: upper,
          remainingLower: lower,
          ce: (upper + lower) / 2,
          ceTouched: false,
          height,
          status: "UNMITIGATED",
        };
      }
    }

    if (!zone) continue;

    // Lacak siklus hidup FVG secara kausal dari bar i + 1 hingga n - 1
    for (let k = i + 1; k < n; k++) {
      const c = candles[k];
      if (zone.status === "UNMITIGATED" || zone.status === "PARTIAL") {
        if (zone.direction === "BUY") {
          if (c.low <= zone.ce) zone.ceTouched = true;
          if (c.close < zone.lower && cfg.fvg.enableIfvg) {
            // Ditembus body close -> berubah jadi Bearish IFVG
            zone.status = "INVERSION";
            zone.endIdx = k;
            zone.endTime = c.time;
            zone.inversionDirection = "SELL";
            zone.inversionStartTime = c.time;
            zone.inversionEndTime = null;
            zone.inversionStatus = "UNMITIGATED";
          } else if (c.low <= zone.lower) {
            zone.status = "FILLED";
            zone.endIdx = k;
            zone.endTime = c.time;
            zone.remainingUpper = zone.lower;
            break;
          } else if (c.low < zone.remainingUpper) {
            zone.status = "PARTIAL";
            if (cfg.fvg.shrinkOnPartialFill) {
              zone.remainingUpper = Math.max(zone.lower, c.low);
            }
          }
        } else {
          if (c.high >= zone.ce) zone.ceTouched = true;
          if (c.close > zone.upper && cfg.fvg.enableIfvg) {
            // Ditembus body close -> berubah jadi Bullish IFVG
            zone.status = "INVERSION";
            zone.endIdx = k;
            zone.endTime = c.time;
            zone.inversionDirection = "BUY";
            zone.inversionStartTime = c.time;
            zone.inversionEndTime = null;
            zone.inversionStatus = "UNMITIGATED";
          } else if (c.high >= zone.upper) {
            zone.status = "FILLED";
            zone.endIdx = k;
            zone.endTime = c.time;
            zone.remainingLower = zone.upper;
            break;
          } else if (c.high > zone.remainingLower) {
            zone.status = "PARTIAL";
            if (cfg.fvg.shrinkOnPartialFill) {
              zone.remainingLower = Math.min(zone.upper, c.high);
            }
          }
        }
      } else if (zone.status === "INVERSION" && zone.inversionStatus !== "INVALIDATED") {
        // Lacak mitigasi / invalidasi IFVG
        if (zone.inversionDirection === "SELL") {
          if (c.close > zone.upper) {
            zone.inversionStatus = "INVALIDATED";
            zone.inversionEndTime = c.time;
            break;
          } else if (c.high >= zone.lower) {
            zone.inversionStatus = "MITIGATED";
          }
        } else if (zone.inversionDirection === "BUY") {
          if (c.close < zone.lower) {
            zone.inversionStatus = "INVALIDATED";
            zone.inversionEndTime = c.time;
            break;
          } else if (c.low <= zone.upper) {
            zone.inversionStatus = "MITIGATED";
          }
        }
      }
    }

    zones.push(zone);
  }

  return zones;
}

/**
 * Deteksi Order Block (OB) Institusional:
 * - Berasal dari impuls yang memicu BOS/CHoCH (eksternal maupun internal ber-displacement).
 * - Mendukung penggabungan rangkaian candle berlawanan berturut-turut (ICT multi-candle OB).
 * - Menghitung Body Bounds + Mean Threshold (50% OB).
 * - Melacak status mitigasi & konversi otomatis ke Breaker Block (BB) saat ditembus displacement.
 */
export function detectOrderBlocks(
  candles: Candle[],
  breaks: StructureBreak[],
  inducements: InducementPoint[],
  timeframe: Timeframe,
  cfg: SmcConfig
): OrderBlockZone[] {
  const n = candles.length;
  const obs: OrderBlockZone[] = [];
  const usedStartIdx = new Set<string>();

  for (const brk of breaks) {
    // Prioritaskan semua External break, dan Internal break yang memiliki displacement / CHoCH
    if (brk.tier === "internal" && !brk.hasDisplacement && brk.type !== "CHoCH") {
      continue;
    }

    const searchFrom = Math.max(0, brk.fromIdx);
    const searchTo = brk.breakIdx;

    let obIdx = -1;
    if (brk.direction === "BUY") {
      // Cari candle bearish terakhir pada kaki impuls (mundur dari breakIdx ke origin terendah)
      let legLowIdx = searchFrom;
      let legLow = candles[searchFrom].low;
      for (let k = searchFrom; k <= searchTo; k++) {
        if (candles[k].low < legLow) {
          legLow = candles[k].low;
          legLowIdx = k;
        }
      }
      const winStart = Math.max(0, legLowIdx - 2);
      for (let j = Math.min(searchTo - 1, legLowIdx + 3); j >= winStart; j--) {
        if (candles[j].close < candles[j].open) {
          obIdx = j;
          break;
        }
      }
      if (obIdx === -1) obIdx = legLowIdx;
    } else {
      let legHighIdx = searchFrom;
      let legHigh = candles[searchFrom].high;
      for (let k = searchFrom; k <= searchTo; k++) {
        if (candles[k].high > legHigh) {
          legHigh = candles[k].high;
          legHighIdx = k;
        }
      }
      const winStart = Math.max(0, legHighIdx - 2);
      for (let j = Math.min(searchTo - 1, legHighIdx + 3); j >= winStart; j--) {
        if (candles[j].close > candles[j].open) {
          obIdx = j;
          break;
        }
      }
      if (obIdx === -1) obIdx = legHighIdx;
    }

    // Gabungkan rangkaian candle berlawanan berturut-turut (maks 3 candle) jika mergeConsecutive aktif
    let startIdx = obIdx;
    let endMergeIdx = obIdx;
    if (cfg.ob.mergeConsecutive) {
      let merged = 1;
      while (startIdx > 0 && merged < 3) {
        const prev = candles[startIdx - 1];
        const isOpposing = brk.direction === "BUY" ? prev.close < prev.open : prev.close > prev.open;
        if (!isOpposing) break;
        startIdx--;
        merged++;
      }
    }

    const dedupKey = `${brk.direction}_${startIdx}`;
    if (usedStartIdx.has(dedupKey)) continue;
    usedStartIdx.add(dedupKey);

    let fullHigh = -Infinity;
    let fullLow = Infinity;
    let bodyHigh = -Infinity;
    let bodyLow = Infinity;
    for (let k = startIdx; k <= endMergeIdx; k++) {
      const ck = candles[k];
      if (ck.high > fullHigh) fullHigh = ck.high;
      if (ck.low < fullLow) fullLow = ck.low;
      const bHi = Math.max(ck.open, ck.close);
      const bLo = Math.min(ck.open, ck.close);
      if (bHi > bodyHigh) bodyHigh = bHi;
      if (bLo < bodyLow) bodyLow = bLo;
    }

    const upper = cfg.ob.refinedBodyMode && brk.direction === "BUY" ? bodyHigh : fullHigh;
    const lower = cfg.ob.refinedBodyMode && brk.direction === "SELL" ? bodyLow : fullLow;
    const meanThreshold = (bodyHigh + bodyLow) / 2;

    // Cek apakah terdapat Inducement di depan OB ini
    const hasIdmInFront = inducements.some(
      (idm) =>
        idm.direction === brk.direction &&
        idm.idx > endMergeIdx &&
        (brk.direction === "BUY" ? idm.price > upper : idm.price < lower)
    );

    const ob: OrderBlockZone = {
      id: `OB_${timeframe}_${brk.direction}_${candles[startIdx].time}`,
      direction: brk.direction,
      timeframe,
      startIdx,
      startTime: candles[startIdx].time,
      endIdx: null,
      endTime: null,
      upper,
      lower,
      bodyUpper: bodyHigh,
      bodyLower: bodyLow,
      meanThreshold,
      candleCount: endMergeIdx - startIdx + 1,
      status: "UNMITIGATED",
      isAfterIdm: hasIdmInFront,
      source: brk.type,
    };

    // Lacak lifecycle OB secara kausal mulai setelah candle break
    for (let k = brk.breakIdx + 1; k < n; k++) {
      const c = candles[k];
      if (ob.status !== "BREAKER") {
        if (ob.direction === "BUY") {
          if (c.close < ob.lower) {
            ob.endIdx = k;
            ob.endTime = c.time;
            if (cfg.ob.enableBreakerBlock) {
              ob.status = "BREAKER";
              ob.breakerDirection = "SELL";
              ob.breakerStartTime = c.time;
              ob.breakerEndTime = null;
              ob.breakerStatus = "UNMITIGATED";
            } else {
              ob.status = "MITIGATED";
              break;
            }
          } else if (ob.status === "UNMITIGATED" && c.low <= ob.upper) {
            ob.status = "MITIGATED";
            ob.mitigatedTime = c.time;
          }
        } else {
          if (c.close > ob.upper) {
            ob.endIdx = k;
            ob.endTime = c.time;
            if (cfg.ob.enableBreakerBlock) {
              ob.status = "BREAKER";
              ob.breakerDirection = "BUY";
              ob.breakerStartTime = c.time;
              ob.breakerEndTime = null;
              ob.breakerStatus = "UNMITIGATED";
            } else {
              ob.status = "MITIGATED";
              break;
            }
          } else if (ob.status === "UNMITIGATED" && c.high >= ob.lower) {
            ob.status = "MITIGATED";
            ob.mitigatedTime = c.time;
          }
        }
      } else if (ob.breakerStatus !== "INVALIDATED") {
        // Lacak lifecycle Breaker Block
        if (ob.breakerDirection === "SELL") {
          if (c.close > ob.upper) {
            ob.breakerStatus = "INVALIDATED";
            ob.breakerEndTime = c.time;
            break;
          } else if (c.high >= ob.lower) {
            ob.breakerStatus = "MITIGATED";
          }
        } else if (ob.breakerDirection === "BUY") {
          if (c.close < ob.lower) {
            ob.breakerStatus = "INVALIDATED";
            ob.breakerEndTime = c.time;
            break;
          } else if (c.low <= ob.upper) {
            ob.breakerStatus = "MITIGATED";
          }
        }
      }
    }

    obs.push(ob);
  }

  return obs;
}

const POOL_PRIORITY: Record<LiquidityPool["type"], number> = {
  PWH: 1,
  PWL: 1,
  PDH: 2,
  PDL: 2,
  ASIA_HIGH: 3,
  ASIA_LOW: 3,
  LONDON_HIGH: 3,
  LONDON_LOW: 3,
  EQH: 4,
  EQL: 4,
  BSL: 5,
  SSL: 5,
  MIDNIGHT_OPEN: 9,
};

/**
 * Bangun seluruh Institutional Liquidity Pools (PWH/PWL, PDH/PDL, Today Asia/London per tanggal NY,
 * EQH/EQL, M15 External Swings, serta External BSL/SSL) dan lacak status ACTIVE / SWEPT / BROKEN secara kausal.
 * Catatan Pure SMC: Internal micro-swing (n=2) dipisahkan khusus untuk MSS & Inducement (IDM),
 * bukan untuk memicu reversal sweep utama agar tidak terjebak menjadi likuiditas (inducement).
 */
export function buildLiquidityPools(
  candles: Candle[],
  swings: SwingPoint[],
  atrArr: number[],
  cfg: SmcConfig,
  m15Candles?: Candle[]
): LiquidityPool[] {
  const n = candles.length;
  if (n < 10) return [];

  const pools: LiquidityPool[] = [];
  const { killzones, dailyBounds, weeklyBounds } = extractSessionsAndMidnightOpens(candles);
  const lastCandle = candles[n - 1];
  const lastNy = getNyTimeInfo(lastCandle.time);
  const lastAtr = atrArr[n - 1] || 1;

  // 1. PWH / PWL (minggu trading sebelumnya)
  const weekEntries = Array.from(weeklyBounds.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  if (weekEntries.length >= 2) {
    const [prevWeekKey, prevW] = weekEntries[weekEntries.length - 2];
    const currWStart = weekEntries[weekEntries.length - 1][1].startTime;
    pools.push({
      id: `PWH_${prevWeekKey}`,
      type: "PWH",
      side: "BSL",
      level: prevW.high,
      startTime: currWStart,
      endTime: null,
      status: "ACTIVE",
      priority: POOL_PRIORITY.PWH,
      label: "PWH",
    });
    pools.push({
      id: `PWL_${prevWeekKey}`,
      type: "PWL",
      side: "SSL",
      level: prevW.low,
      startTime: currWStart,
      endTime: null,
      status: "ACTIVE",
      priority: POOL_PRIORITY.PWL,
      label: "PWL",
    });
  }

  // 2. PDH / PDL (hari trading NY sebelumnya)
  const dayEntries = Array.from(dailyBounds.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  if (dayEntries.length >= 2) {
    const [prevDayKey, prevD] = dayEntries[dayEntries.length - 2];
    const currDStart = dayEntries[dayEntries.length - 1][1].startTime;
    pools.push({
      id: `PDH_${prevDayKey}`,
      type: "PDH",
      side: "BSL",
      level: prevD.high,
      startTime: currDStart,
      endTime: null,
      status: "ACTIVE",
      priority: POOL_PRIORITY.PDH,
      label: "PDH",
    });
    pools.push({
      id: `PDL_${prevDayKey}`,
      type: "PDL",
      side: "SSL",
      level: prevD.low,
      startTime: currDStart,
      endTime: null,
      status: "ACTIVE",
      priority: POOL_PRIORITY.PDL,
      label: "PDL",
    });
  }

  // 3. Asia & London High/Low (tegas dikelompokkan per tradingDateKey)
  const recentDates = new Set(dayEntries.slice(-2).map((d) => d[0]));
  for (const kz of killzones) {
    if (!recentDates.has(kz.dateKey)) continue;
    if (kz.name === "ASIA") {
      const finished = kz.dateKey !== lastNy.tradingDateKey || lastNy.timeMin < 20 * 60;
      if (!finished) continue;
      pools.push({
        id: `ASIA_H_${kz.dateKey}`,
        type: "ASIA_HIGH",
        side: "BSL",
        level: kz.high,
        startTime: kz.endTime,
        endTime: null,
        status: "ACTIVE",
        priority: POOL_PRIORITY.ASIA_HIGH,
        label: "Asia H",
      });
      pools.push({
        id: `ASIA_L_${kz.dateKey}`,
        type: "ASIA_LOW",
        side: "SSL",
        level: kz.low,
        startTime: kz.endTime,
        endTime: null,
        status: "ACTIVE",
        priority: POOL_PRIORITY.ASIA_LOW,
        label: "Asia L",
      });
    } else if (kz.name === "LONDON") {
      const finished = kz.dateKey !== lastNy.tradingDateKey || lastNy.timeMin >= 5 * 60;
      if (!finished) continue;
      pools.push({
        id: `LDN_H_${kz.dateKey}`,
        type: "LONDON_HIGH",
        side: "BSL",
        level: kz.high,
        startTime: kz.endTime,
        endTime: null,
        status: "ACTIVE",
        priority: POOL_PRIORITY.LONDON_HIGH,
        label: "London H",
      });
      pools.push({
        id: `LDN_L_${kz.dateKey}`,
        type: "LONDON_LOW",
        side: "SSL",
        level: kz.low,
        startTime: kz.endTime,
        endTime: null,
        status: "ACTIVE",
        priority: POOL_PRIORITY.LONDON_LOW,
        label: "London L",
      });
    }
  }

  // 4. EQH & EQL dari swing (diurutkan kronologis berdasarkan idx agar external swings tidak terpotong!)
  const tol = cfg.liquidity.eqToleranceAtr * lastAtr;
  const recentHighs = swings
    .filter((s) => s.type === "high" && s.idx >= Math.max(0, n - 180))
    .sort((a, b) => a.idx - b.idx);
  const recentLows = swings
    .filter((s) => s.type === "low" && s.idx >= Math.max(0, n - 180))
    .sort((a, b) => a.idx - b.idx);

  const eqHighUsed = new Set<number>();
  for (let i = 0; i < recentHighs.length; i++) {
    if (eqHighUsed.has(recentHighs[i].idx)) continue;
    for (let j = i + 1; j < recentHighs.length; j++) {
      const diffBars = recentHighs[j].idx - recentHighs[i].idx;
      if (diffBars >= 4 && diffBars <= 120 && Math.abs(recentHighs[i].price - recentHighs[j].price) <= tol) {
        eqHighUsed.add(recentHighs[i].idx);
        eqHighUsed.add(recentHighs[j].idx);
        pools.push({
          id: `EQH_${recentHighs[i].time}_${recentHighs[j].time}`,
          type: "EQH",
          side: "BSL",
          level: Math.max(recentHighs[i].price, recentHighs[j].price),
          startTime: recentHighs[j].time,
          endTime: null,
          status: "ACTIVE",
          priority: POOL_PRIORITY.EQH,
          label: "$$$ EQH",
        });
        break;
      }
    }
  }

  const eqLowUsed = new Set<number>();
  for (let i = 0; i < recentLows.length; i++) {
    if (eqLowUsed.has(recentLows[i].idx)) continue;
    for (let j = i + 1; j < recentLows.length; j++) {
      const diffBars = recentLows[j].idx - recentLows[i].idx;
      if (diffBars >= 4 && diffBars <= 120 && Math.abs(recentLows[i].price - recentLows[j].price) <= tol) {
        eqLowUsed.add(recentLows[i].idx);
        eqLowUsed.add(recentLows[j].idx);
        pools.push({
          id: `EQL_${recentLows[i].time}_${recentLows[j].time}`,
          type: "EQL",
          side: "SSL",
          level: Math.min(recentLows[i].price, recentLows[j].price),
          startTime: recentLows[j].time,
          endTime: null,
          status: "ACTIVE",
          priority: POOL_PRIORITY.EQL,
          label: "$$$ EQL",
        });
        break;
      }
    }
  }

  // 5. External & recent Internal BSL/SSL swings (urut kronologis — External prioritas 5, Internal prioritas 6)
  const extHighs = recentHighs.filter((s) => s.tier === "external");
  const extLows = recentLows.filter((s) => s.tier === "external");
  const intHighs = recentHighs.filter((s) => s.tier === "internal" && s.idx >= Math.max(0, n - 70));
  const intLows = recentLows.filter((s) => s.tier === "internal" && s.idx >= Math.max(0, n - 70));

  for (const s of extHighs.slice(-10)) {
    if (eqHighUsed.has(s.idx)) continue;
    pools.push({
      id: `BSL_ext_${s.time}`,
      type: "BSL",
      side: "BSL",
      level: s.price,
      startTime: s.time,
      endTime: null,
      status: "ACTIVE",
      priority: 5,
      label: "BSL (Ext)",
    });
  }

  for (const s of extLows.slice(-10)) {
    if (eqLowUsed.has(s.idx)) continue;
    pools.push({
      id: `SSL_ext_${s.time}`,
      type: "SSL",
      side: "SSL",
      level: s.price,
      startTime: s.time,
      endTime: null,
      status: "ACTIVE",
      priority: 5,
      label: "SSL (Ext)",
    });
  }

  for (const s of intHighs.slice(-10)) {
    if (eqHighUsed.has(s.idx)) continue;
    pools.push({
      id: `BSL_int_${s.time}`,
      type: "BSL",
      side: "BSL",
      level: s.price,
      startTime: s.time,
      endTime: null,
      status: "ACTIVE",
      priority: 6,
      label: "BSL (Int)",
    });
  }

  for (const s of intLows.slice(-10)) {
    if (eqLowUsed.has(s.idx)) continue;
    pools.push({
      id: `SSL_int_${s.time}`,
      type: "SSL",
      side: "SSL",
      level: s.price,
      startTime: s.time,
      endTime: null,
      status: "ACTIVE",
      priority: 6,
      label: "SSL (Int)",
    });
  }

  // 5b. M15 External Liquidity Pools (EXT_HIGH_M15 / EXT_LOW_M15) bila tersedia saat viewing M1/M5
  if (m15Candles && m15Candles.length >= 20 && m15Candles !== candles) {
    const sw15 = detectSwings(m15Candles, cfg.swings.externalN, "external");
    const m15H = sw15.filter((s) => s.type === "high").slice(-8);
    const m15L = sw15.filter((s) => s.type === "low").slice(-8);
    for (const s of m15H) {
      pools.push({
        id: `BSL_M15_${s.time}`,
        type: "BSL",
        side: "BSL",
        level: s.price,
        startTime: s.time,
        endTime: null,
        status: "ACTIVE",
        priority: 4,
        label: "M15 BSL",
      });
    }
    for (const s of m15L) {
      pools.push({
        id: `SSL_M15_${s.time}`,
        type: "SSL",
        side: "SSL",
        level: s.price,
        startTime: s.time,
        endTime: null,
        status: "ACTIVE",
        priority: 4,
        label: "M15 SSL",
      });
    }
  }

  // 6. Evaluasi status sweep / break secara kausal untuk setiap pool
  const timeToIdx = new Map<number, number>();
  for (let i = 0; i < n; i++) timeToIdx.set(candles[i].time, i);

  for (const pool of pools) {
    let startIdx = timeToIdx.get(pool.startTime);
    if (startIdx === undefined) {
      startIdx = candles.findIndex((c) => c.time >= pool.startTime);
      if (startIdx < 0) continue;
    }

    const scanStart = startIdx + 1;
    for (let s = scanStart; s < n; s++) {
      const a = atrArr[s] || lastAtr;
      const pierce = cfg.liquidity.sweepPierceAtr * a;

      if (pool.side === "SSL") {
        if (candles[s].low < pool.level - pierce) {
          let confirmed = false;
          let confirmIdx = -1;
          for (let cIdx = s; cIdx < Math.min(s + 3, n); cIdx++) {
            if (candles[cIdx].close >= pool.level) {
              confirmed = true;
              confirmIdx = cIdx;
              break;
            }
          }
          if (confirmed) {
            let localMin = candles[s].low;
            let eIdx = s;
            for (let k = s; k <= confirmIdx; k++) {
              if (candles[k].low < localMin) {
                localMin = candles[k].low;
                eIdx = k;
              }
            }
            const depth = pool.level - localMin;
            pool.status = "SWEPT";
            pool.sweptIdx = s;
            pool.sweptTime = candles[eIdx].time;
            pool.confirmIdx = confirmIdx;
            pool.sweepExtreme = localMin;
            pool.sweepExtremeIdx = eIdx;
            pool.tooDeep = depth > cfg.liquidity.sweepMaxDepthAtr * a;
            pool.endTime = candles[confirmIdx].time;
            break;
          } else if (s + 2 < n) {
            pool.status = "BROKEN";
            pool.endTime = candles[s].time;
            break;
          }
        }
      } else if (pool.side === "BSL") {
        if (candles[s].high > pool.level + pierce) {
          let confirmed = false;
          let confirmIdx = -1;
          for (let cIdx = s; cIdx < Math.min(s + 3, n); cIdx++) {
            if (candles[cIdx].close <= pool.level) {
              confirmed = true;
              confirmIdx = cIdx;
              break;
            }
          }
          if (confirmed) {
            let localMax = candles[s].high;
            let eIdx = s;
            for (let k = s; k <= confirmIdx; k++) {
              if (candles[k].high > localMax) {
                localMax = candles[k].high;
                eIdx = k;
              }
            }
            const depth = localMax - pool.level;
            pool.status = "SWEPT";
            pool.sweptIdx = s;
            pool.sweptTime = candles[eIdx].time;
            pool.confirmIdx = confirmIdx;
            pool.sweepExtreme = localMax;
            pool.sweepExtremeIdx = eIdx;
            pool.tooDeep = depth > cfg.liquidity.sweepMaxDepthAtr * a;
            pool.endTime = candles[confirmIdx].time;
            break;
          } else if (s + 2 < n) {
            pool.status = "BROKEN";
            pool.endTime = candles[s].time;
            break;
          }
        }
      }
    }
  }

  return pools;
}

/**
 * Deteksi ICT Sweep-Origin Order Block tepat pada candle ekstrem sapuan likuiditas (`eIdx`).
 * Untuk BUY: rangkaian candle bearish terakhir tepat di sekitar eIdx sebelum displacement naik.
 * Untuk SELL: rangkaian candle bullish terakhir tepat di sekitar eIdx sebelum displacement turun.
 */
export function findSweepOriginOb(
  candles: Candle[],
  eIdx: number,
  mssIdx: number,
  direction: Direction,
  timeframe: Timeframe,
  cfg: SmcConfig
): OrderBlockZone | null {
  const n = candles.length;
  if (eIdx < 0 || eIdx >= n) return null;

  const limitBack = Math.max(0, eIdx - 2);
  const limitFwd = Math.min(mssIdx, eIdx + 2);
  let obIdx = -1;

  for (let j = limitFwd; j >= limitBack; j--) {
    const isOpp =
      direction === "BUY"
        ? candles[j].close < candles[j].open
        : candles[j].close > candles[j].open;
    if (isOpp) {
      obIdx = j;
      break;
    }
  }
  if (obIdx === -1) obIdx = eIdx;

  let startIdx = obIdx;
  if (cfg.ob.mergeConsecutive) {
    let merged = 1;
    while (startIdx > 0 && merged < 3) {
      const prev = candles[startIdx - 1];
      const isOpp = direction === "BUY" ? prev.close < prev.open : prev.close > prev.open;
      if (!isOpp) break;
      startIdx--;
      merged++;
    }
  }

  let fullHigh = -Infinity;
  let fullLow = Infinity;
  let bodyHigh = -Infinity;
  let bodyLow = Infinity;
  for (let k = startIdx; k <= obIdx; k++) {
    const ck = candles[k];
    if (ck.high > fullHigh) fullHigh = ck.high;
    if (ck.low < fullLow) fullLow = ck.low;
    const bHi = Math.max(ck.open, ck.close);
    const bLo = Math.min(ck.open, ck.close);
    if (bHi > bodyHigh) bodyHigh = bHi;
    if (bLo < bodyLow) bodyLow = bLo;
  }

  const upper = cfg.ob.refinedBodyMode && direction === "BUY" ? bodyHigh : fullHigh;
  const lower = cfg.ob.refinedBodyMode && direction === "SELL" ? bodyLow : fullLow;

  return {
    id: `OB_SWEEP_${timeframe}_${direction}_${candles[startIdx].time}`,
    direction,
    timeframe,
    startIdx,
    startTime: candles[startIdx].time,
    endIdx: null,
    endTime: null,
    upper,
    lower,
    bodyUpper: bodyHigh,
    bodyLower: bodyLow,
    meanThreshold: (bodyHigh + bodyLow) / 2,
    candleCount: obIdx - startIdx + 1,
    status: "UNMITIGATED",
    isAfterIdm: false,
    source: "SWEEP",
  };
}

/**
 * Deteksi arah External Structure Break (Pure SMC Body Close BOS/CHoCH — tanpa indikator retail).
 */
function computeExternalStructureBias(candles: Candle[], swingN: number, lookbackBars = 120): -1 | 0 | 1 {
  const n = candles.length;
  if (n < 2 * swingN + 1) return 0;

  const sw = detectSwings(candles, swingN, "external");
  const startIdx = Math.max(0, n - lookbackBars);
  const highs = sw.filter((s) => s.type === "high");
  const lows = sw.filter((s) => s.type === "low");

  let lastBias: -1 | 0 | 1 = 0;
  let protectedLow = -Infinity;
  let protectedHigh = Infinity;

  for (let i = startIdx; i < n; i++) {
    const c = candles[i].close;
    // Ambil swing terakhir terkonfirmasi pada bar i
    let lastH: SwingPoint | null = null;
    for (let k = highs.length - 1; k >= 0; k--) {
      if (highs[k].confirmedAt <= i) {
        lastH = highs[k];
        break;
      }
    }
    let lastL: SwingPoint | null = null;
    for (let k = lows.length - 1; k >= 0; k--) {
      if (lows[k].confirmedAt <= i) {
        lastL = lows[k];
        break;
      }
    }

    if (lastH && c > lastH.price) {
      lastBias = 1;
      if (lastL) protectedLow = lastL.price;
    } else if (lastL && c < lastL.price) {
      lastBias = -1;
      if (lastH) protectedHigh = lastH.price;
    } else if (lastBias === 1 && c < protectedLow) {
      lastBias = -1;
    } else if (lastBias === -1 && c > protectedHigh) {
      lastBias = 1;
    }
  }

  return lastBias;
}

/**
 * Bias Tren H1 murni SMC (compat helper).
 */
export function computeH1Bias(h1Candles: Candle[], cfg: SmcConfig): -1 | 0 | 1 {
  return computeExternalStructureBias(h1Candles, cfg.swings.biasN, 120);
}

/**
 * Pure SMC Multi-Timeframe Institutional Order Flow (H4 External Narrative + H1 Structure).
 * Tanpa EMA / tanpa indikator retail:
 * - H4 External Structure (n=3 pada H4, atau fallback H1 major swing n=6 jika H4 pendek) menentukan
 *   arah Order Flow makro (Strong Low / Strong High).
 * - H1 Structure (n=biasN, default 4) menentukan Order Flow intraday.
 * - Jika H1 berlawanan arah dengan H4 (misal H1 koreksi turun sementara H4 Bullish kuat),
 *   status `aligned = false` -> mencegah counter-trend short saat emas sedang rally besar!
 */
export function computeHtfStructuralBias(
  h1Candles: Candle[],
  cfg: SmcConfig
): {
  biasH4: -1 | 0 | 1;
  biasH1: -1 | 0 | 1;
  aligned: boolean;
  effectiveBias: -1 | 0 | 1;
} {
  const biasH1 = computeExternalStructureBias(h1Candles, cfg.swings.biasN, 120);

  // Bangun H4 dari H1 secara deterministik (Pure OHLC)
  const h4Candles = resampleCandles(h1Candles, "H4");
  let biasH4: -1 | 0 | 1 = 0;
  if (h4Candles.length >= 15) {
    biasH4 = computeExternalStructureBias(h4Candles, 3, 60);
  }
  // Fallback pure SMC: jika candle H4 belum cukup untuk swing n=3, gunakan H1 major external swing (n=6)
  if (biasH4 === 0 && h1Candles.length >= 25) {
    biasH4 = computeExternalStructureBias(h1Candles, 6, 140);
  }

  // Cek keselarasan Order Flow HTF
  const hasConflict = biasH4 !== 0 && biasH1 !== 0 && biasH4 !== biasH1;
  const aligned = !hasConflict && (biasH1 !== 0 || biasH4 !== 0);

  let effectiveBias: -1 | 0 | 1 = 0;
  if (cfg.models.requireHtfAlignment) {
    if (hasConflict) {
      effectiveBias = 0; // Konflik H4 vs H1 -> internal pullback, jangan lawan tren HTF!
    } else {
      effectiveBias = biasH1 !== 0 ? biasH1 : biasH4;
    }
  } else {
    effectiveBias = biasH1 !== 0 ? biasH1 : biasH4;
  }

  return { biasH4, biasH1, aligned, effectiveBias };
}

/**
 * Hitung True Dealing Range & EQ (50%) + Pita OTE dari struktur M15/chart.
 */
export function computeDealingRange(
  candles: Candle[],
  structure: MarketStructureResult,
  atrVal: number,
  timeframe: Timeframe,
  cfg: SmcConfig,
  sweepExtreme?: number,
  overrideDirection?: Direction
): DealingRangeInfo | null {
  if (candles.length < 15) return null;

  let rangeHigh = 0;
  let rangeLow = 0;
  let direction: Direction | "NEUTRAL" = overrideDirection ?? (structure.externalTrend === 1 ? "BUY" : structure.externalTrend === -1 ? "SELL" : "NEUTRAL");
  let startTime = candles[Math.max(0, candles.length - 50)].time;
  const endTime = candles[candles.length - 1].time;
  let strongLabel = "Range Low";
  let weakLabel = "Range High";

  if (structure.structuralRange) {
    rangeHigh = structure.structuralRange.rangeHigh;
    rangeLow = structure.structuralRange.rangeLow;
    startTime = structure.structuralRange.startTime;
    strongLabel = structure.structuralRange.strongLabel;
    weakLabel = structure.structuralRange.weakLabel;
    if (!overrideDirection) direction = structure.structuralRange.direction;
  } else {
    // Fallback ke swing eksternal valid terdekat
    const extH = structure.swings.filter((s) => s.tier === "external" && s.type === "high");
    const extL = structure.swings.filter((s) => s.tier === "external" && s.type === "low");
    if (extH.length === 0 || extL.length === 0) return null;
    let found = false;
    for (let i = extH.length - 1; i >= 0 && !found; i--) {
      for (let j = extL.length - 1; j >= 0 && !found; j--) {
        if (extH[i].price > extL[j].price) {
          rangeHigh = extH[i].price;
          rangeLow = extL[j].price;
          startTime = Math.min(extH[i].time, extL[j].time);
          found = true;
        }
      }
    }
    if (!found) return null;
  }

  if (sweepExtreme !== undefined) {
    if (direction === "BUY") rangeLow = Math.min(rangeLow, sweepExtreme);
    else if (direction === "SELL") rangeHigh = Math.max(rangeHigh, sweepExtreme);
  }

  const diff = rangeHigh - rangeLow;
  const isValid = diff >= cfg.dealingRange.minAtr * Math.max(0.01, atrVal);
  const eq = (rangeHigh + rangeLow) / 2;

  const pMin = cfg.ote.min;
  const pMax = cfg.ote.max;
  const pSweet = cfg.ote.sweetSpot;

  let oteLower: number;
  let oteUpper: number;
  let oteSweetSpot: number;

  if (direction === "SELL") {
    oteLower = rangeLow + pMin * diff;
    oteUpper = rangeLow + pMax * diff;
    oteSweetSpot = rangeLow + pSweet * diff;
  } else {
    oteLower = rangeHigh - pMax * diff;
    oteUpper = rangeHigh - pMin * diff;
    oteSweetSpot = rangeHigh - pSweet * diff;
  }

  return {
    status: isValid ? "VALID" : "INVALID",
    timeframe,
    direction,
    rangeHigh,
    rangeLow,
    eq,
    oteLower,
    oteUpper,
    oteSweetSpot,
    startTime,
    endTime,
    strongLabel,
    weakLabel,
  };
}
