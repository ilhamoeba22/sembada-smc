import { resampleCandles } from "./core";
import { evaluateFullSmc } from "./strategy";
import {
  BacktestSummary,
  BacktestTrade,
  Candle,
  SetupPlan,
  SmcConfig,
  Timeframe,
} from "./types";

interface OpenSimTicket {
  id: string;
  setupId: string;
  model: SetupPlan["model"];
  executionMode: SetupPlan["executionMode"];
  grade: SetupPlan["grade"];
  direction: SetupPlan["direction"];
  ticketName: "T1" | "T2";
  weight: number;
  signalIdx: number;
  signalTime: number;
  entryPrice: number;
  initialSl: number;
  sl: number;
  tp1: number;
  tp2: number;
  sessionLabel: string;
  confluenceSource: string;
  status: "PENDING" | "OPEN" | "CLOSED";
  openBarIdx: number;
  openTime: number;
  isTp1Hit: boolean;
}

function upperBoundTime(arr: Candle[], targetTime: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].time <= targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Strategy Tester Kausal (Zero Look-Ahead) dengan Weighted Risk Accounting presisi:
 * - 1 Setup risiko total = 1.00R (jika dibagi 2 tiket staggered T1 50% + T2 50%, tiap tiket berbobot 0.50R).
 * - T1 menutup penuh di TP1 (profit = rawR * weight); T2 geser SL ke BE+ dan mengejar TP2.
 */
export function runStrategyBacktest(opts: {
  candles: Candle[];
  timeframe: Timeframe;
  h1Candles?: Candle[];
  m15Candles?: Candle[];
  cfg: SmcConfig;
  maxEvalBars?: number;
}): BacktestSummary {
  const { candles, timeframe, cfg, maxEvalBars = 1400 } = opts;
  const n = candles.length;

  const h1All =
    opts.h1Candles && opts.h1Candles.length >= 20
      ? opts.h1Candles
      : timeframe === "H1" || timeframe === "H4" || timeframe === "D1"
        ? candles
        : resampleCandles(candles, "H1");

  const m15All =
    opts.m15Candles && opts.m15Candles.length >= 30
      ? opts.m15Candles
      : timeframe === "M15" || timeframe === "H1" || timeframe === "H4" || timeframe === "D1"
        ? candles
        : resampleCandles(candles, "M15");

  const windowSize = 180;
  const startIdx = Math.max(60, n - maxEvalBars);
  const spread = cfg.management.spreadPts;

  const tickets: OpenSimTicket[] = [];
  const closedTrades: BacktestTrade[] = [];
  const approvedSetups: SetupPlan[] = [];
  const reasonCounts = new Map<string, number>();

  const recentSetupFingerprints = new Map<string, number>();
  const usedZoneIds = new Set<string>();
  let lastSignalBar = -100;
  let barsEvaluated = 0;
  let modelACount = 0;
  let modelBCount = 0;
  let modelCCount = 0;

  for (let i = startIdx; i < n; i++) {
    barsEvaluated++;
    const bar = candles[i];

    // 1. Kelola semua tiket pending & open pada candle i terlebih dahulu
    for (const t of tickets) {
      if (t.status === "PENDING") {
        if (t.executionMode === "MARKET_NEXT_BAR") {
          t.entryPrice = Number(
            (t.direction === "BUY" ? bar.open + spread : bar.open - spread).toFixed(2)
          );
          const rawR =
            t.direction === "BUY" ? t.entryPrice - t.initialSl : t.initialSl - t.entryPrice;
          const badGap =
            rawR <= spread * 0.5 ||
            (t.direction === "BUY" && t.entryPrice >= t.tp1) ||
            (t.direction === "SELL" && t.entryPrice <= t.tp1);
          if (badGap) {
            t.status = "CLOSED";
            continue;
          }
          t.status = "OPEN";
          t.openBarIdx = i;
          t.openTime = bar.time;
          // Lanjut ke blok OPEN agar SL/TP pada bar open dievaluasi secara kausal & konservatif
        } else {
          if (i - t.signalIdx >= cfg.management.pendingExpiryBars) {
            t.status = "CLOSED";
            continue;
          }
          const filled =
            (t.direction === "BUY" && bar.low <= t.entryPrice) ||
            (t.direction === "SELL" && bar.high >= t.entryPrice);
          if (!filled) continue;

          t.status = "OPEN";
          t.openBarIdx = i;
          t.openTime = bar.time;

          // Konservatif: pada bar fill limit, cek SL langsung namun tidak mengklaim TP di bar yang sama
          const hitSlSameBar =
            (t.direction === "BUY" && bar.low <= t.sl) ||
            (t.direction === "SELL" && bar.high >= t.sl);
          if (hitSlSameBar) {
            t.status = "CLOSED";
            closedTrades.push({
              id: t.id,
              setupId: t.setupId,
              model: t.model,
              grade: t.grade,
              direction: t.direction,
              ticketName: t.ticketName,
              weight: t.weight,
              signalIdx: t.signalIdx,
              signalTime: t.signalTime,
              openTime: t.openTime,
              closeTime: bar.time,
              entryPrice: t.entryPrice,
              sl: t.initialSl,
              tp1: t.tp1,
              tp2: t.tp2,
              closePrice: t.sl,
              closeReason: "SL",
              pnlR: Number((-1 * t.weight).toFixed(2)),
              sessionLabel: t.sessionLabel,
              confluenceSource: t.confluenceSource,
            });
          }
          continue;
        }
      }

      if (t.status === "OPEN") {
        const R = Math.max(1e-4, Math.abs(t.entryPrice - t.initialSl));

        // Cek Stop Loss (termasuk BE+)
        const hitSl =
          (t.direction === "BUY" && bar.low <= t.sl) ||
          (t.direction === "SELL" && bar.high >= t.sl);
        if (hitSl) {
          t.status = "CLOSED";
          const isBe = t.isTp1Hit;
          const weightedR = isBe ? 0 : -1 * t.weight;
          closedTrades.push({
            id: t.id,
            setupId: t.setupId,
            model: t.model,
            grade: t.grade,
            direction: t.direction,
            ticketName: t.ticketName,
            weight: t.weight,
            signalIdx: t.signalIdx,
            signalTime: t.signalTime,
            openTime: t.openTime,
            closeTime: bar.time,
            entryPrice: t.entryPrice,
            sl: t.initialSl,
            tp1: t.tp1,
            tp2: t.tp2,
            closePrice: t.sl,
            closeReason: isBe ? "BE" : "SL",
            pnlR: Number(weightedR.toFixed(2)),
            sessionLabel: t.sessionLabel,
            confluenceSource: t.confluenceSource,
          });
          continue;
        }

        // Cek TP1 (T1 full close profit di Zone #1, T2 geser SL ke BE+)
        if (!t.isTp1Hit || t.ticketName === "T1") {
          const hitTp1 =
            (t.direction === "BUY" && bar.high >= t.tp1) ||
            (t.direction === "SELL" && bar.low <= t.tp1);
          if (hitTp1) {
            t.isTp1Hit = true;
            if (t.ticketName === "T1") {
              t.status = "CLOSED";
              const pnlR = (Math.abs(t.tp1 - t.entryPrice) / R) * t.weight;
              closedTrades.push({
                id: t.id,
                setupId: t.setupId,
                model: t.model,
                grade: t.grade,
                direction: t.direction,
                ticketName: t.ticketName,
                weight: t.weight,
                signalIdx: t.signalIdx,
                signalTime: t.signalTime,
                openTime: t.openTime,
                closeTime: bar.time,
                entryPrice: t.entryPrice,
                sl: t.initialSl,
                tp1: t.tp1,
                tp2: t.tp2,
                closePrice: t.tp1,
                closeReason: "TP1",
                pnlR: Number(pnlR.toFixed(2)),
                sessionLabel: t.sessionLabel,
                confluenceSource: t.confluenceSource,
              });
              continue;
            } else {
              t.sl = t.direction === "BUY" ? t.entryPrice + spread : t.entryPrice - spread;
            }
          }
        }

        // Cek TP2 (T2 runner)
        const hitTp2 =
          (t.direction === "BUY" && bar.high >= t.tp2) ||
          (t.direction === "SELL" && bar.low <= t.tp2);
        if (hitTp2) {
          t.status = "CLOSED";
          const pnlR = (Math.abs(t.tp2 - t.entryPrice) / R) * t.weight;
          closedTrades.push({
            id: t.id,
            setupId: t.setupId,
            model: t.model,
            grade: t.grade,
            direction: t.direction,
            ticketName: t.ticketName,
            weight: t.weight,
            signalIdx: t.signalIdx,
            signalTime: t.signalTime,
            openTime: t.openTime,
            closeTime: bar.time,
            entryPrice: t.entryPrice,
            sl: t.initialSl,
            tp1: t.tp1,
            tp2: t.tp2,
            closePrice: t.tp2,
            closeReason: "TP2",
            pnlR: Number(pnlR.toFixed(2)),
            sessionLabel: t.sessionLabel,
            confluenceSource: t.confluenceSource,
          });
          continue;
        }

        // Time stop jika belum menyentuh TP1
        if (i - t.openBarIdx >= cfg.management.timeStopBars && !t.isTp1Hit) {
          t.status = "CLOSED";
          const rawR =
            ((t.direction === "BUY" ? bar.close - t.entryPrice : t.entryPrice - bar.close) / R) *
            t.weight;
          closedTrades.push({
            id: t.id,
            setupId: t.setupId,
            model: t.model,
            grade: t.grade,
            direction: t.direction,
            ticketName: t.ticketName,
            weight: t.weight,
            signalIdx: t.signalIdx,
            signalTime: t.signalTime,
            openTime: t.openTime,
            closeTime: bar.time,
            entryPrice: t.entryPrice,
            sl: t.initialSl,
            tp1: t.tp1,
            tp2: t.tp2,
            closePrice: bar.close,
            closeReason: "TIME_STOP",
            pnlR: Number(rawR.toFixed(2)),
            sessionLabel: t.sessionLabel,
            confluenceSource: t.confluenceSource,
          });
        }
      }
    }

    // 2. Cek batas maxOpenSetups
    const openSetupIds = new Set(
      tickets.filter((t) => t.status === "PENDING" || t.status === "OPEN").map((t) => t.setupId)
    );
    if (openSetupIds.size >= cfg.management.maxOpenSetups) {
      reasonCounts.set("POSITION_OPEN", (reasonCounts.get("POSITION_OPEN") ?? 0) + 1);
      continue;
    }

    // 3. Evaluasi SMC kausal pada slice bar [i - windowSize + 1 .. i]
    const sliceStart = Math.max(0, i + 1 - windowSize);
    const sliceCandles = candles.slice(sliceStart, i + 1);

    const h1End = upperBoundTime(h1All, bar.time);
    const m15End = upperBoundTime(m15All, bar.time);
    // Ambil hingga 240 bar H1 (~60 bar H4) agar H4 External Narrative akurat
    const sliceH1 = h1All.slice(Math.max(0, h1End - 240), h1End);
    const sliceM15 = m15All.slice(Math.max(0, m15End - 150), m15End);

    const res = evaluateFullSmc({
      candles: sliceCandles,
      timeframe,
      h1Candles: sliceH1,
      m15Candles: sliceM15,
      cfg,
      includeMtfZones: false,
    });

    reasonCounts.set(res.reasonCode, (reasonCounts.get(res.reasonCode) ?? 0) + 1);

    if (res.decision === "APPROVE" && res.activeSetup) {
      const setup = res.activeSetup;
      if (i - lastSignalBar < 4) continue;
      if (setup.zoneId && usedZoneIds.has(setup.zoneId)) continue;
      const fp = `${setup.model}_${setup.direction}_${setup.mssLevel.toFixed(1)}`;
      const lastFpBar = recentSetupFingerprints.get(fp);
      if (lastFpBar !== undefined && i - lastFpBar <= cfg.mss.freshBars + 2) {
        continue;
      }
      recentSetupFingerprints.set(fp, i);
      if (setup.zoneId) usedZoneIds.add(setup.zoneId);
      lastSignalBar = i;

      const globalSetup: SetupPlan = { ...setup, signalIdx: i };
      approvedSetups.push(globalSetup);
      if (setup.model === "MODEL_A_REVERSAL") modelACount++;
      else if (setup.model === "MODEL_B_CONTINUATION") modelBCount++;
      else modelCCount++;

      // Normalisasi total bobot tiket aktif per setup agar total risiko 1 setup = 1.00R
      const totalWeight = setup.tickets.reduce((s, x) => s + x.weight, 0) || 1;
      for (const tk of setup.tickets) {
        tickets.push({
          id: `${setup.id}_${tk.name}`,
          setupId: setup.id,
          model: setup.model,
          executionMode: setup.executionMode,
          grade: setup.grade,
          direction: setup.direction,
          ticketName: tk.name,
          weight: tk.weight / totalWeight,
          signalIdx: i,
          signalTime: bar.time,
          entryPrice: tk.price,
          initialSl: setup.sl,
          sl: setup.sl,
          tp1: setup.tp1,
          tp2: setup.tp2,
          sessionLabel: setup.sessionLabel,
          confluenceSource: setup.confluenceSource,
          status: "PENDING",
          openBarIdx: -1,
          openTime: 0,
          isTp1Hit: false,
        });
      }
    }
  }

  // 4. Agregasi Statistik, Equity Curve, & Max Drawdown
  closedTrades.sort((a, b) => a.closeTime - b.closeTime);
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let cumR = 0;
  let peakR = 0;
  let maxDd = 0;

  const equityCurve: { time: number; cumR: number }[] = [];
  for (const tr of closedTrades) {
    if (tr.pnlR > 0.001) {
      wins++;
      grossProfit += tr.pnlR;
    } else if (tr.pnlR < -0.001) {
      losses++;
      grossLoss += Math.abs(tr.pnlR);
    } else {
      breakevens++;
    }
    cumR += tr.pnlR;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDd) maxDd = dd;
    equityCurve.push({ time: tr.closeTime, cumR: Number(cumR.toFixed(2)) });
  }

  const filledTickets = closedTrades.length;
  const winRatePct = filledTickets > 0 ? (wins / filledTickets) * 100 : 0;
  const decisive = wins + losses;
  const pureWinRatePct = decisive > 0 ? (wins / decisive) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  const avgR = filledTickets > 0 ? cumR / filledTickets : 0;

  const reasonBreakdown = Array.from(reasonCounts.entries())
    .map(([code, count]) => ({
      code,
      count,
      pct: barsEvaluated > 0 ? Number(((count / barsEvaluated) * 100).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    barsEvaluated,
    totalSetups: approvedSetups.length,
    modelACount,
    modelBCount,
    modelCCount,
    filledTickets,
    wins,
    losses,
    breakevens,
    winRatePct: Number(winRatePct.toFixed(1)),
    pureWinRatePct: Number(pureWinRatePct.toFixed(1)),
    totalR: Number(cumR.toFixed(2)),
    avgR: Number(avgR.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    maxDrawdownR: Number(maxDd.toFixed(2)),
    reasonBreakdown,
    equityCurve,
    trades: closedTrades.reverse(),
    setups: approvedSetups.reverse(),
  };
}
