import { NextRequest, NextResponse } from "next/server";
import { Timeframe } from "@/lib/smc/types";

export const dynamic = "force-dynamic";

const BINANCE_MAP: Record<Timeframe, string> = {
  M1: "1m",
  M5: "5m",
  M15: "15m",
  H1: "1h",
  H4: "4h",
  D1: "1d",
};

/**
 * Endpoint Tick Real-Time (Zero Cache) untuk menggerakkan candle berjalan setiap detik di M1/M5/dst.
 * - source=swissquote : Institutional Forex Spot XAU/USD Bid/Ask langsung dari Swissquote Bank (tanpa API key).
 * - source=binance    : Fallback REST kline live untuk PAXG/USDT jika WebSocket browser terblokir firewall.
 * - source=yahoo      : Harga terbaru GC=F dari Yahoo Finance.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const source = (sp.get("source") || "swissquote").toLowerCase();
  const tf = (sp.get("tf") || "M1").toUpperCase() as Timeframe;

  try {
    if (source === "swissquote") {
      const resp = await fetch(
        "https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD",
        { cache: "no-store" }
      );
      if (!resp.ok) throw new Error(`Swissquote HTTP ${resp.status}`);
      const json = (await resp.json()) as Array<{
        ts?: number;
        spreadProfilePrices?: Array<{
          spreadProfile?: string;
          bid: number;
          ask: number;
          bidSpread?: number;
          askSpread?: number;
        }>;
      }>;
      const entry = json?.[0];
      const quotes = entry?.spreadProfilePrices ?? [];
      // Pilih profil spread paling ketat (prime / standard / premium)
      const q =
        quotes.find((x) => x.spreadProfile === "prime") ??
        quotes.find((x) => x.spreadProfile === "elite") ??
        quotes[0];
      if (!q || !Number.isFinite(q.bid) || !Number.isFinite(q.ask)) {
        throw new Error("Quote Swissquote XAU/USD kosong");
      }
      const bid = Number(q.bid.toFixed(2));
      const ask = Number(q.ask.toFixed(2));
      const mid = Number(((bid + ask) / 2).toFixed(2));
      const spreadPts = Math.round((ask - bid) * 100);
      const serverTs = entry?.ts ? Math.floor(entry.ts / 1000) : Math.floor(Date.now() / 1000);

      return NextResponse.json(
        {
          source: "swissquote",
          symbol: "XAU/USD",
          bid,
          ask,
          price: mid,
          spreadPts,
          time: serverTs,
        },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    if (source === "binance") {
      const interval = BINANCE_MAP[tf] ?? "1m";
      const resp = await fetch(
        `https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT&interval=${interval}&limit=2`,
        { cache: "no-store" }
      );
      if (!resp.ok) throw new Error(`Binance tick HTTP ${resp.status}`);
      const rows = (await resp.json()) as unknown[][];
      const last = rows[rows.length - 1];
      const bar = {
        time: Math.floor(Number(last[0]) / 1000),
        open: Number(Number(last[1]).toFixed(2)),
        high: Number(Number(last[2]).toFixed(2)),
        low: Number(Number(last[3]).toFixed(2)),
        close: Number(Number(last[4]).toFixed(2)),
        volume: Math.round(Number(last[5]) || 0),
      };
      return NextResponse.json(
        {
          source: "binance",
          symbol: "PAXGUSDT",
          price: bar.close,
          bar,
          time: Math.floor(Date.now() / 1000),
        },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    if (source === "yahoo") {
      const resp = await fetch(
        "https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=1m&range=1d&includePrePost=true",
        {
          headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
          cache: "no-store",
        }
      );
      if (!resp.ok) throw new Error(`Yahoo tick HTTP ${resp.status}`);
      const json = await resp.json();
      const price = Number(json?.chart?.result?.[0]?.meta?.regularMarketPrice);
      if (!Number.isFinite(price)) throw new Error("Harga Yahoo kosong");
      return NextResponse.json(
        {
          source: "yahoo",
          symbol: "GC=F",
          price: Number(price.toFixed(2)),
          time: Math.floor(Date.now() / 1000),
        },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    return NextResponse.json({ error: `Unsupported tick source: ${source}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Tick error" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
