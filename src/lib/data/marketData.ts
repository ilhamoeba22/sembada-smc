import { Candle, DataSourceType, Timeframe } from "@/lib/smc/types";
import { resampleCandles } from "@/lib/smc/core";

export interface LiveQuoteInfo {
  bid: number;
  ask: number;
  mid: number;
  spreadPts: number;
}

export interface LoadedMarketBundle {
  source: DataSourceType;
  providerLabel: string;
  timeframe: Timeframe;
  candles: Candle[];
  h1Candles?: Candle[];
  m15Candles?: Candle[];
  liveQuote?: LiveQuoteInfo;
  fetchedAt: number;
  note?: string;
}

type CompactRow = [number, number, number, number, number, number];

const histCache = new Map<string, Candle[]>();

async function loadBundledJson(file: string): Promise<Candle[]> {
  const cached = histCache.get(file);
  if (cached) return cached;

  const resp = await fetch(`/data/${file}`);
  if (!resp.ok) throw new Error(`Gagal memuat dataset historis /data/${file}`);
  const rows = (await resp.json()) as CompactRow[];
  const candles: Candle[] = rows.map((r) => ({
    time: r[0],
    open: r[1],
    high: r[2],
    low: r[3],
    close: r[4],
    volume: r[5],
  }));
  histCache.set(file, candles);
  return candles;
}

export async function loadMarketData(
  source: DataSourceType,
  tf: Timeframe
): Promise<LoadedMarketBundle> {
  if (source === "historical") {
    const [m5, m15, h1] = await Promise.all([
      loadBundledJson("xauusd_m5.json"),
      loadBundledJson("xauusd_m15.json"),
      loadBundledJson("xauusd_h1.json"),
    ]);

    let candles: Candle[];
    let note: string | undefined;

    if (tf === "M1") {
      candles = m5;
      note =
        "Dataset historis bawaan beresolusi M5 (untuk M1 asli, pilih sumber Live Yahoo/Binance atau upload CSV M1).";
    } else if (tf === "M5") {
      candles = m5;
    } else if (tf === "M15") {
      candles = m15;
    } else if (tf === "H1") {
      candles = h1;
    } else if (tf === "H4") {
      candles = resampleCandles(h1, "H4");
    } else {
      candles = resampleCandles(h1, "D1");
    }

    return {
      source: "historical",
      providerLabel: "XAUUSD Histori Riil (Bundled Dataset)",
      timeframe: tf === "M1" ? "M5" : tf,
      candles,
      h1Candles: h1,
      m15Candles: m15,
      fetchedAt: Date.now(),
      note,
    };
  }

  const resp = await fetch(
    `/api/candles?source=${encodeURIComponent(source)}&tf=${encodeURIComponent(tf)}&withMtf=1`
  );
  const json = await resp.json();
  if (!resp.ok || json.error) {
    throw new Error(json.error || `Gagal mengambil feed ${source}`);
  }

  return {
    source,
    providerLabel: json.providerLabel,
    timeframe: tf,
    candles: json.candles as Candle[],
    h1Candles: json.h1Candles as Candle[] | undefined,
    m15Candles: json.m15Candles as Candle[] | undefined,
    liveQuote: json.liveQuote as LiveQuoteInfo | undefined,
    fetchedAt: json.fetchedAt ?? Date.now(),
  };
}

export function parseOhlcvCsv(csvText: string): { candles: Candle[]; detectedTf: Timeframe } {
  const lines = csvText
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 10) {
    throw new Error("File CSV terlalu pendek (minimal 10 baris candle).");
  }

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/[<>"]/g, ""));

  const findIdx = (names: string[]) =>
    headers.findIndex((h) => names.some((n) => h === n || h.includes(n)));

  const dateIdx = findIdx(["date"]);
  const timeIdx = findIdx(["time", "datetime", "timestamp"]);
  const openIdx = findIdx(["open"]);
  const highIdx = findIdx(["high"]);
  const lowIdx = findIdx(["low"]);
  const closeIdx = findIdx(["close"]);
  const volIdx = findIdx(["tick_volume", "tickvol", "volume", "vol"]);

  if (openIdx < 0 || highIdx < 0 || lowIdx < 0 || closeIdx < 0) {
    throw new Error(
      "Header CSV tidak dikenali. Pastikan memiliki kolom time/date, open, high, low, close."
    );
  }

  const map = new Map<number, Candle>();

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep).map((c) => c.trim().replace(/"/g, ""));
    if (cols.length <= Math.max(openIdx, highIdx, lowIdx, closeIdx)) continue;

    let tsSec = NaN;
    if (dateIdx >= 0 && timeIdx >= 0 && dateIdx !== timeIdx) {
      const rawDate = cols[dateIdx].replace(/\./g, "-");
      const rawTime = cols[timeIdx];
      tsSec = Math.floor(Date.parse(`${rawDate}T${rawTime}Z`) / 1000);
    } else {
      const tCol = timeIdx >= 0 ? cols[timeIdx] : dateIdx >= 0 ? cols[dateIdx] : cols[0];
      if (/^\d{10,13}$/.test(tCol)) {
        const num = Number(tCol);
        tsSec = num > 1e12 ? Math.floor(num / 1000) : num;
      } else {
        const norm = tCol.replace(/^(\d{4})\.(\d{2})\.(\d{2})/, "$1-$2-$3").replace(" ", "T");
        const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(norm);
        tsSec = Math.floor(Date.parse(hasTz ? norm : `${norm}Z`) / 1000);
      }
    }

    const o = Number(cols[openIdx]);
    const h = Number(cols[highIdx]);
    const l = Number(cols[lowIdx]);
    const c = Number(cols[closeIdx]);
    const v = volIdx >= 0 ? Number(cols[volIdx]) || 0 : 0;

    if (
      !Number.isFinite(tsSec) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c)
    ) {
      continue;
    }

    map.set(tsSec, { time: tsSec, open: o, high: h, low: l, close: c, volume: Math.round(v) });
  }

  const candles = Array.from(map.values()).sort((a, b) => a.time - b.time);
  if (candles.length < 35) {
    throw new Error(`Hanya ${candles.length} baris candle valid terbaca (minimal 35 baris).`);
  }

  const diffs: number[] = [];
  for (let i = 1; i < Math.min(candles.length, 50); i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const med = diffs[Math.floor(diffs.length / 2)] ?? 300;
  let detectedTf: Timeframe = "M5";
  if (med <= 90) detectedTf = "M1";
  else if (med <= 450) detectedTf = "M5";
  else if (med <= 1200) detectedTf = "M15";
  else if (med <= 5400) detectedTf = "H1";
  else if (med <= 21600) detectedTf = "H4";
  else detectedTf = "D1";

  return { candles, detectedTf };
}
