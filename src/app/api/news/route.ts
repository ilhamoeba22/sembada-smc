import { NextResponse } from "next/server";
import { NewsCalendarEvent, NewsFeedPayload, NewsHeadlineItem } from "@/lib/smc/types";

export const dynamic = "force-dynamic";

const UA = "SembadaFX-SMC/1.0 (market research)";

function classifyGoldCategory(title: string): string {
  const t = title.toLowerCase();
  if (/(fomc|fed|powell|rate|interest|monetary|fedspeak)/.test(t)) return "FED / RATE";
  if (/(cpi|pce|ppi|inflation)/.test(t)) return "INFLATION";
  if (/(nfp|non-farm|payroll|unemployment|jobless|jolts|adp|employment)/.test(t)) return "JOBS / NFP";
  if (/(gdp|pmi|ism|retail sales|consumer|durable|housing)/.test(t)) return "MACRO USD";
  if (/(gold|xau|bullion|treasury|yield|dollar|dxy|tariff|war|oil)/.test(t)) return "GOLD / MACRO";
  return "MARKET";
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

function parseRssItems(xml: string, sourceName: string): NewsHeadlineItem[] {
  const items: NewsHeadlineItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const block of itemMatches.slice(0, 25)) {
    const titleM = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkM = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const pubM = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
    if (!titleM) continue;
    const title = decodeXmlEntities(titleM[1]);
    const link = linkM ? decodeXmlEntities(linkM[1]) : "";
    const pubMs = pubM ? Date.parse(decodeXmlEntities(pubM[1])) : NaN;
    const time = Number.isFinite(pubMs) ? Math.floor(pubMs / 1000) : Math.floor(Date.now() / 1000);
    items.push({
      id: `${sourceName}_${time}_${title.slice(0, 24)}`,
      time,
      title,
      source: sourceName,
      tag: classifyGoldCategory(title),
      link,
    });
  }
  return items;
}

async function fetchForexFactoryCalendar(): Promise<NewsCalendarEvent[]> {
  const urls = [
    "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
    "https://nfs.faireconomy.media/ff_calendar_nextweek.json",
  ];
  const all: NewsCalendarEvent[] = [];
  const seen = new Set<string>();

  await Promise.all(
    urls.map(async (url) => {
      try {
        const resp = await fetch(url, {
          headers: { "User-Agent": UA },
          next: { revalidate: 600 },
        });
        if (!resp.ok) return;
        const rows = (await resp.json()) as Array<{
          title?: string;
          country?: string;
          date?: string;
          impact?: string;
          forecast?: string;
          previous?: string;
        }>;
        if (!Array.isArray(rows)) return;
        for (const r of rows) {
          if (r.country !== "USD") continue;
          const ms = r.date ? Date.parse(r.date) : NaN;
          if (!Number.isFinite(ms)) continue;
          const time = Math.floor(ms / 1000);
          const title = (r.title || "").trim();
          const key = `${time}|${title}`;
          if (seen.has(key)) continue;
          seen.add(key);

          const rawImp = (r.impact || "Low").toLowerCase();
          let impact: "High" | "Medium" | "Low" =
            rawImp === "high" ? "High" : rawImp === "medium" ? "Medium" : "Low";

          // Pastikan event penggerak emas utama selalu High
          if (/(fomc|federal funds|non-farm|core cpi|cpi m\/m|cpi y\/y|core pce|powell)/i.test(title)) {
            impact = "High";
          }

          all.push({
            id: `FF_${time}_${title.slice(0, 16)}`,
            time,
            title,
            country: "USD",
            impact,
            forecast: r.forecast || "—",
            previous: r.previous || "—",
            category: classifyGoldCategory(title),
            source: "ForexFactory",
          });
        }
      } catch {
        // Lewati jika satu minggu gagal
      }
    })
  );

  return all.sort((a, b) => a.time - b.time);
}

async function fetchRssFeed(url: string, sourceName: string): Promise<NewsHeadlineItem[]> {
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": UA },
      next: { revalidate: 300 },
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    return parseRssItems(xml, sourceName);
  } catch {
    return [];
  }
}

export async function GET() {
  const [events, goldHeadlines, fedHeadlines] = await Promise.all([
    fetchForexFactoryCalendar(),
    fetchRssFeed(
      "https://feeds.finance.yahoo.com/rss/2.0/headline?s=GC=F&region=US&lang=en-US",
      "Yahoo Gold"
    ),
    fetchRssFeed("https://www.federalreserve.gov/feeds/press_all.xml", "Federal Reserve"),
  ]);

  const nowSec = Math.floor(Date.now() / 1000);
  const blackoutWindow = 15 * 60; // ±15 menit sekitar rilis High-Impact USD

  const blackoutEvent =
    events.find(
      (e) => e.impact === "High" && Math.abs(e.time - nowSec) <= blackoutWindow
    ) ?? null;

  const nextHighEvent =
    events.find((e) => e.impact === "High" && e.time > nowSec - 60) ?? null;

  const headlines = [...goldHeadlines, ...fedHeadlines]
    .sort((a, b) => b.time - a.time)
    .slice(0, 35);

  const payload: NewsFeedPayload = {
    fetchedAt: Date.now(),
    inBlackout: Boolean(blackoutEvent),
    blackoutEvent,
    nextHighEvent,
    events,
    headlines,
  };

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": "public, s-maxage=180, stale-while-revalidate=300",
    },
  });
}
