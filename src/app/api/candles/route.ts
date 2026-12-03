import { NextRequest, NextResponse } from "next/server";
import { Candle, Timeframe } from "@/lib/smc/types";
import { resampleCandles, TF_SECONDS } from "@/lib/smc/core";

export const dynamic = "force-dynamic";

const YAHOO_MAP: Record<Timeframe, { interval: string; range: string; resample?: Timeframe }> = {
  M1: { interval: "1m", range: "5d" },
  M5: { interval: "5m", range: "1mo" },
  M15: { interval: "15m", range: "1mo" },
  H1: { interval: "60m", range: "3mo" },
  H4: { interval: "60m", range: "6mo", resample: "H4" },
  D1: { interval: "1d", range: "2y" },
};

const BINANCE_MAP: Record<Timeframe, string> = {
  M1: "1m",
  M5: "5m",
  M15: "15m",
  H1: "1h",
  H4: "4h",
  D1: "1d",
};

const TWELVEDATA_MAP: Record<Timeframe, string> = {
  M1: "1min",
  M5: "5min",
  M15: "15min",
  H1: "1h",
  H4: "4h",
  D1: "1day",
};

async function fetchSwissquoteSpot(): Promise<{
  bid: number;
  ask: number;
  mid: number;
  spreadPts: number;
  time: number;
}> {
  const resp = await fetch(
    "https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD",
    { cache: "no-store" }
  );
  if (!resp.ok) throw new Error(`Swissquote HTTP ${resp.status}`);
  const json = (await resp.json()) as Array<{
    ts?: number;
    spreadProfilePrices?: Array<{ spreadProfile?: string; bid: number; ask: number }>;
  }>;
  const entry = json?.[0];
  const quotes = entry?.spreadProfilePrices ?? [];
  const q =
    quotes.find((x) => x.spreadProfile === "prime") ??
    quotes.find((x) => x.spreadProfile === "elite") ??
    quotes[0];
  if (!q) throw new Error("Quote Swissquote kosong");
  const bid = Number(q.bid.toFixed(2));
  const ask = Number(q.ask.toFixed(2));
  const mid = Number(((bid + ask) / 2).toFixed(2));
  return {
    bid,
    ask,
    mid,
    spreadPts: Math.round((ask - bid) * 100),
    time: entry?.ts ? Math.floor(entry.ts / 1000) : Math.floor(Date.now() / 1000),
  };
}

async function fetchYahoo(tf: Timeframe): Promise<Candle[]> {
  const spec = YAHOO_MAP[tf];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=${spec.interval}&range=${spec.range}&includePrePost=true`;
  const resp = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!resp.ok) throw new Error(`Yahoo Finance HTTP ${resp.status}`);
  const json = await resp.json();
  const result = json?.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp)) {
    throw new Error("Format respons Yahoo Finance tidak valid");
  }

  const ts: number[] = result.timestamp;
  const quote = result.indicators?.quote?.[0];
  if (!quote) throw new Error("Data OHLC Yahoo kosong");

  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    const v = quote.volume?.[i] ?? 0;
    if (
      typeof o !== "number" ||
      typeof h !== "number" ||
      typeof l !== "number" ||
      typeof c !== "number" ||
      Number.isNaN(o) ||
      Number.isNaN(c)
    ) {
      continue;
    }
    candles.push({
      time: Math.floor(ts[i]),
      open: Number(o.toFixed(2)),
      high: Number(h.toFixed(2)),
      low: Number(l.toFixed(2)),
      close: Number(c.toFixed(2)),
      volume: Math.round(Number(v) || 0),
    });
  }

  const dedup = new Map<number, Candle>();
  for (const c of candles) dedup.set(c.time, c);
  const sorted = Array.from(dedup.values()).sort((a, b) => a.time - b.time);

  return spec.resample ? resampleCandles(sorted, spec.resample) : sorted;
}

async function fetchBinance(tf: Timeframe): Promise<Candle[]> {
  const interval = BINANCE_MAP[tf];
  const endpoints = [
    `https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT&interval=${interval}&limit=1000`,
    `https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=${interval}&limit=1000`,
  ];

  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) {
        lastErr = new Error(`Binance HTTP ${resp.status}`);
        continue;
      }
      const rows = (await resp.json()) as unknown[][];
      if (!Array.isArray(rows) || rows.length === 0) {
        lastErr = new Error("Binance mengembalikan data kosong");
        continue;
      }
      return rows.map((r) => ({
        time: Math.floor(Number(r[0]) / 1000),
        open: Number(Number(r[1]).toFixed(2)),
        high: Number(Number(r[2]).toFixed(2)),
        low: Number(Number(r[3]).toFixed(2)),
        close: Number(Number(r[4]).toFixed(2)),
        volume: Math.round(Number(r[5]) || 0),
      }));
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastErr ?? new Error("Gagal mengambil data Binance PAXGUSDT");
}

function shiftCandlesByBasis(candles: Candle[], delta: number): Candle[] {
  if (Math.abs(delta) < 0.01) return candles;
  return candles.map((c) => ({
    ...c,
    open: Number((c.open + delta).toFixed(2)),
    high: Number((c.high + delta).toFixed(2)),
    low: Number((c.low + delta).toFixed(2)),
    close: Number((c.close + delta).toFixed(2)),
  }));
}

async function fetchTwelveData(tf: Timeframe, apiKey: string): Promise<Candle[]> {
  const interval = TWELVEDATA_MAP[tf];
  const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${interval}&outputsize=1000&timezone=UTC&apikey=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) throw new Error(`TwelveData HTTP ${resp.status}`);
  const json = await resp.json();
  if (json.status === "error") throw new Error(json.message || "Error dari TwelveData API");
  const values = json.values as { datetime: string; open: string; high: string; low: string; close: string; volume?: string }[];
  if (!Array.isArray(values) || values.length === 0) throw new Error("Data TwelveData kosong");

  return values
    .map((v) => {
      const iso = v.datetime.includes("T") ? v.datetime : v.datetime.replace(" ", "T");
      const utcIso = iso.endsWith("Z") ? iso : `${iso}Z`;
      const ts = Math.floor(Date.parse(utcIso) / 1000);
      return {
        time: ts,
        open: Number(Number(v.open).toFixed(2)),
        high: Number(Number(v.high).toFixed(2)),
        low: Number(Number(v.low).toFixed(2)),
        close: Number(Number(v.close).toFixed(2)),
        volume: Math.round(Number(v.volume ?? 0)),
      };
    })
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
    .sort((a, b) => a.time - b.time);
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const source = (sp.get("source") || "swissquote").toLowerCase();
  const tf = (sp.get("tf") || "M5").toUpperCase() as Timeframe;
  const withMtf = sp.get("withMtf") === "1";

  if (!["M1", "M5", "M15", "H1", "H4", "D1"].includes(tf)) {
    return NextResponse.json({ error: `Timeframe tidak valid: ${tf}` }, { status: 400 });
  }

  try {
    let candles: Candle[] = [];
    let h1Candles: Candle[] | undefined;
    let m15Candles: Candle[] | undefined;
    let providerLabel = "";
    let liveQuote: { bid: number; ask: number; mid: number; spreadPts: number } | undefined;

    if (source === "swissquote") {
      // Histori real-time dari Binance PAXGUSDT (100% live sampai menit sekarang tanpa delay!)
      // diselaraskan presisi ke harga Spot XAU/USD Swissquote Bank, lalu di-tick live tiap 1.2 detik!
      providerLabel = "XAU/USD Forex Spot · Swissquote Live BBO (1s)";
      const [sq, mainRaw, h1Raw, m15Raw] = await Promise.all([
        fetchSwissquoteSpot(),
        fetchBinance(tf),
        withMtf && (tf === "M1" || tf === "M5" || tf === "M15")
          ? fetchBinance("H1").catch(() => undefined)
          : Promise.resolve(undefined),
        withMtf && (tf === "M1" || tf === "M5")
          ? fetchBinance("M15").catch(() => undefined)
          : Promise.resolve(undefined),
      ]);

      liveQuote = { bid: sq.bid, ask: sq.ask, mid: sq.mid, spreadPts: sq.spreadPts };
      const lastRawClose = mainRaw.length > 0 ? mainRaw[mainRaw.length - 1].close : sq.mid;
      const basisDelta = sq.mid - lastRawClose;

      candles = shiftCandlesByBasis(mainRaw, basisDelta);
      // Pastikan bar paling akhir mencakup bucket waktu sekarang & harga spot Swissquote
      if (candles.length > 0) {
        const tfSec = TF_SECONDS[tf];
        const curBucket = Math.floor(sq.time / tfSec) * tfSec;
        const last = candles[candles.length - 1];
        if (curBucket > last.time) {
          candles.push({
            time: curBucket,
            open: last.close,
            high: Math.max(last.close, sq.mid),
            low: Math.min(last.close, sq.mid),
            close: sq.mid,
            volume: 1,
          });
        } else {
          last.close = sq.mid;
          if (sq.mid > last.high) last.high = sq.mid;
          if (sq.mid < last.low) last.low = sq.mid;
        }
      }

      h1Candles = h1Raw ? shiftCandlesByBasis(h1Raw, basisDelta) : undefined;
      m15Candles = m15Raw ? shiftCandlesByBasis(m15Raw, basisDelta) : undefined;
    } else if (source === "binance") {
      providerLabel = "Binance 24/7 Gold Spot (PAXG/USDT · WebSocket Live)";
      if (withMtf && (tf === "M1" || tf === "M5" || tf === "M15")) {
        const [mainData, h1Data, m15Data] = await Promise.all([
          fetchBinance(tf),
          fetchBinance("H1").catch(() => undefined),
          tf === "M15" ? Promise.resolve(undefined) : fetchBinance("M15").catch(() => undefined),
        ]);
        candles = mainData;
        h1Candles = h1Data;
        m15Candles = m15Data;
      } else {
        candles = await fetchBinance(tf);
      }
    } else if (source === "yahoo") {
      providerLabel = "Yahoo Finance · Gold Futures (GC=F · Delayed)";
      if (withMtf && (tf === "M1" || tf === "M5" || tf === "M15")) {
        const [mainData, h1Data, m15Data] = await Promise.all([
          fetchYahoo(tf),
          fetchYahoo("H1").catch(() => undefined),
          tf === "M15" ? Promise.resolve(undefined) : fetchYahoo("M15").catch(() => undefined),
        ]);
        candles = mainData;
        h1Candles = h1Data;
        m15Candles = m15Data;
      } else {
        candles = await fetchYahoo(tf);
      }
    } else if (source === "twelvedata") {
      const apiKey = sp.get("apiKey") || process.env.TWELVEDATA_API_KEY || "";
      if (!apiKey) {
        return NextResponse.json(
          {
            error:
              "TWELVEDATA_API_KEY belum diatur. Untuk live real-time gratis tanpa API key, gunakan XAU/USD Swissquote Live atau Binance PAXG WebSocket.",
          },
          { status: 400 }
        );
      }
      providerLabel = "TwelveData · XAU/USD Spot";
      candles = await fetchTwelveData(tf, apiKey);
      if (withMtf && (tf === "M1" || tf === "M5" || tf === "M15")) {
        h1Candles = resampleCandles(candles, "H1");
        m15Candles = tf === "M15" ? candles : resampleCandles(candles, "M15");
      }
    } else {
      return NextResponse.json({ error: `Sumber data tidak dikenal: ${source}` }, { status: 400 });
    }

    return NextResponse.json(
      {
        source,
        providerLabel,
        symbol: "XAUUSD",
        timeframe: tf,
        count: candles.length,
        candles,
        h1Candles,
        m15Candles,
        liveQuote,
        fetchedAt: Date.now(),
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal memuat data pasar";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
