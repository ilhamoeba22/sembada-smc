import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  analyzeMarketStructure,
  atrWilder,
  DEFAULT_SMC_CONFIG,
  detectFvgs,
  detectOrderBlocks,
  detectSwings,
  evaluateFullSmc,
  extractSessionsAndMidnightOpens,
  getNyTimeInfo,
  runStrategyBacktest,
} from "../index";
import { parseOhlcvCsv } from "../../data/marketData";
import { Candle } from "../types";

function makeBar(time: number, o: number, h: number, l: number, c: number): Candle {
  return { time, open: o, high: h, low: l, close: c, volume: 100 };
}

describe("Full Institutional SMC Engine", () => {
  it("mendeteksi fractal swings secara kausal tanpa look-ahead", () => {
    const bars: Candle[] = [
      makeBar(0, 100, 101, 99, 100),
      makeBar(300, 100, 103, 99, 102),
      makeBar(600, 102, 108, 101, 107), // swing high idx=2
      makeBar(900, 107, 105, 100, 101),
      makeBar(1200, 101, 103, 98, 99),
    ];
    const sw = detectSwings(bars, 2, "internal");
    expect(sw.some((s) => s.type === "high" && s.idx === 2 && s.confirmedAt === 4)).toBe(true);
    // Jika candle terakhir belum closed (panjang hanya 4 bar), idx=2 belum boleh terkonfirmasi
    const swEarly = detectSwings(bars.slice(0, 4), 2, "internal");
    expect(swEarly.length).toBe(0);
  });

  it("melacak FVG shrinking partial fill, CE 50%, exact termination, dan Inversion FVG (IFVG)", () => {
    const bars: Candle[] = [
      makeBar(0, 100, 102, 99, 101),
      makeBar(300, 101, 110, 101, 109),
      makeBar(600, 109, 112, 108, 111), // Bullish FVG: [102, 108], CE = 105
      makeBar(900, 111, 111, 105, 106), // Partial fill & menyentuh CE 105
      makeBar(1200, 106, 107, 100, 101), // Close 101 < 102 -> berubah menjadi Bearish IFVG!
    ];
    const atr = atrWilder(bars, 3);
    const fvgs = detectFvgs(bars, atr, "M5", DEFAULT_SMC_CONFIG);
    const bull = fvgs.find((f) => f.direction === "BUY" && f.startIdx === 1);
    expect(bull).toBeDefined();
    expect(bull?.ceTouched).toBe(true);
    expect(bull?.status).toBe("INVERSION");
    expect(bull?.inversionDirection).toBe("SELL");
    expect(bull?.endTime).toBe(1200);
  });

  it("mengelompokkan Killzone Asia/London & NY Midnight Open per tanggal sesi NY tanpa tumpang tindih", () => {
    // 2026-10-14 00:00 NY (EDT = UTC-4 -> 04:00 UTC), 02:30 NY (06:30 UTC), 08:00 NY (12:00 UTC)
    const tAsia = Math.floor(Date.parse("2026-10-14T01:00:00Z") / 1000); // 21:00 NY (Oct 13) -> tradingDate Oct 14
    const tMidnight = Math.floor(Date.parse("2026-10-14T04:00:00Z") / 1000); // 00:00 NY
    const tLondon = Math.floor(Date.parse("2026-10-14T06:30:00Z") / 1000); // 02:30 NY
    const tNyAm = Math.floor(Date.parse("2026-10-14T12:00:00Z") / 1000); // 08:00 NY

    expect(getNyTimeInfo(tLondon).killzoneName).toBe("LONDON");
    expect(getNyTimeInfo(tNyAm).killzoneName).toBe("NY_AM");
    expect(getNyTimeInfo(tAsia).tradingDateKey).toBe(getNyTimeInfo(tLondon).tradingDateKey);

    const bars = [
      makeBar(tAsia, 2650, 2655, 2648, 2652),
      makeBar(tMidnight, 2652, 2654, 2650, 2653),
      makeBar(tLondon, 2653, 2660, 2651, 2659),
      makeBar(tNyAm, 2659, 2665, 2655, 2664),
    ];
    const { killzones, midnightOpens } = extractSessionsAndMidnightOpens(bars);
    expect(killzones.some((k) => k.name === "ASIA")).toBe(true);
    expect(killzones.some((k) => k.name === "LONDON")).toBe(true);
    expect(killzones.some((k) => k.name === "NY_AM")).toBe(true);
    expect(midnightOpens[0].price).toBe(2652);
  });

  it("menjalankan evaluasi Full SMC & Strategy Tester pada dataset XAUUSD historis nyata dengan target valid", () => {
    const dataDir = path.resolve(process.cwd(), "public", "data");
    const load = (name: string): Candle[] => {
      const rows = JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf-8")) as number[][];
      return rows.map((r) => ({
        time: r[0],
        open: r[1],
        high: r[2],
        low: r[3],
        close: r[4],
        volume: r[5],
      }));
    };

    const m5 = load("xauusd_m5.json");
    const m15 = load("xauusd_m15.json");
    const h1 = load("xauusd_h1.json");

    const res = evaluateFullSmc({
      candles: m5.slice(-600),
      timeframe: "M5",
      h1Candles: h1.slice(-150),
      m15Candles: m15.slice(-200),
      cfg: DEFAULT_SMC_CONFIG,
    });

    expect(res.atr).toBeGreaterThan(0);
    expect(res.orderBlocks.length).toBeGreaterThan(0);
    expect(res.fvgs.length).toBeGreaterThan(0);
    expect(res.liquidityPools.length).toBeGreaterThan(0);
    expect(res.dealingRange).not.toBeNull();

    // Verifikasi Strategy Tester berjalan cepat & konsisten secara matematis
    const bt = runStrategyBacktest({
      candles: m5.slice(-1500),
      timeframe: "M5",
      h1Candles: h1,
      m15Candles: m15,
      cfg: DEFAULT_SMC_CONFIG,
      maxEvalBars: 1300,
    });

    expect(bt.barsEvaluated).toBeGreaterThan(0);
    for (const setup of bt.setups) {
      const t1 = setup.tickets[0];
      const slDist = Math.abs(t1.price - setup.sl);
      const tp1Dist = Math.abs(setup.tp1 - t1.price);
      expect(tp1Dist / slDist).toBeGreaterThanOrEqual(DEFAULT_SMC_CONFIG.tp.minRrTp1 - 0.05);
      if (setup.direction === "BUY") {
        expect(setup.tp1).toBeLessThan(setup.tp2);
        expect(setup.sl).toBeLessThan(t1.price);
      } else {
        expect(setup.tp1).toBeGreaterThan(setup.tp2);
        expect(setup.sl).toBeGreaterThan(t1.price);
      }
    }

    // Verifikasi weighted risk accounting: 1 setup yang kena SL totalnya tidak pernah melebihi -1.00R
    const lossBySetup = new Map<string, number>();
    for (const tr of bt.trades) {
      if (tr.closeReason === "SL") {
        lossBySetup.set(tr.setupId, (lossBySetup.get(tr.setupId) ?? 0) + tr.pnlR);
      }
    }
    for (const totalLoss of lossBySetup.values()) {
      expect(totalLoss).toBeGreaterThanOrEqual(-1.02);
    }

    // Verifikasi Zone-to-Zone Model C & ekspektansi positif pada dataset historis bawaan M5
    expect(bt.modelCCount).toBeGreaterThan(0);
    expect(bt.totalR).toBeGreaterThan(0);

    // Verifikasi Sunday Asia Open blackout detection (Minggu 19:00 NY = Senin 00:00 UTC di EST)
    const sunOpen = Math.floor(Date.parse("2026-11-30T00:00:00Z") / 1000);
    expect(getNyTimeInfo(sunOpen).isSundayOpen).toBe(true);
  });

  it("mendeteksi struktur OB & Breaker Block serta mem-parsing CSV MT5", () => {
    const csvLines = ["time,open,high,low,close,tick_volume"];
    let p = 2600;
    for (let i = 0; i < 60; i++) {
      const t = new Date((1730000000 + i * 300) * 1000).toISOString();
      const delta = Math.sin(i / 4) * 3;
      const o = p;
      const c = p + delta;
      csvLines.push(`${t},${o.toFixed(2)},${(Math.max(o, c) + 1.5).toFixed(2)},${(Math.min(o, c) - 1.5).toFixed(2)},${c.toFixed(2)},500`);
      p = c;
    }
    const parsed = parseOhlcvCsv(csvLines.join("\n"));
    expect(parsed.candles.length).toBe(60);
    expect(parsed.detectedTf).toBe("M5");

    const struct = analyzeMarketStructure(parsed.candles, DEFAULT_SMC_CONFIG);
    const obs = detectOrderBlocks(parsed.candles, struct.breaks, struct.inducements, "M5", DEFAULT_SMC_CONFIG);
    expect(Array.isArray(obs)).toBe(true);
  });
});
