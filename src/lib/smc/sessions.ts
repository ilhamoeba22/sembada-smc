import { Candle, KillzoneSpan, MidnightOpenSpan } from "./types";

/**
 * Helper zona waktu New York (America/New_York) yang 100% DST-aware.
 * Menggunakan Intl.DateTimeFormat dengan cache per-jam untuk performa tinggi di browser & Node.
 */
const nyFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export interface NyTimeInfo {
  dateKey: string; // YYYY-MM-DD (tanggal kalender NY)
  tradingDateKey: string; // YYYY-MM-DD (hari trading FX: dimulai 18:00 NY hari sebelumnya)
  weekday: number; // 0=Mon .. 6=Sun
  hour: number;
  minute: number;
  timeMin: number; // 0..1439
  sessionLabel: "ASIA" | "LONDON" | "NY_AM" | "NY_PM" | "ROLLOVER";
  inKillzone: boolean;
  killzoneName: "LONDON" | "NY_AM" | "NY_PM" | null;
  isRollover: boolean;
  isWeekend: boolean;
  isSundayOpen: boolean;
  isBlackout: boolean;
}

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

const hourCache = new Map<number, { dateKey: string; weekday: number; hour: number; nextDateKey: string }>();

function addOneDay(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function getNyTimeInfo(unixSec: number): NyTimeInfo {
  const hourBucket = Math.floor(unixSec / 3600);
  const minute = Math.floor((unixSec % 3600) / 60);

  let base = hourCache.get(hourBucket);
  if (!base) {
    const parts = nyFormatter.formatToParts(new Date(hourBucket * 3600 * 1000));
    let year = "2026";
    let month = "01";
    let day = "01";
    let weekday = 0;
    let hour = 0;
    for (const p of parts) {
      if (p.type === "year") year = p.value;
      else if (p.type === "month") month = p.value;
      else if (p.type === "day") day = p.value;
      else if (p.type === "weekday") weekday = WEEKDAY_MAP[p.value] ?? 0;
      else if (p.type === "hour") hour = Number(p.value) % 24;
    }
    const dateKey = `${year}-${month}-${day}`;
    base = { dateKey, weekday, hour, nextDateKey: addOneDay(dateKey) };
    if (hourCache.size > 40000) hourCache.clear();
    hourCache.set(hourBucket, base);
  }

  const timeMin = base.hour * 60 + minute;
  const isWeekend =
    (base.weekday === 4 && timeMin >= 16 * 60 + 55) ||
    base.weekday === 5 ||
    (base.weekday === 6 && timeMin < 18 * 60);

  // Sunday evening open (18:00-23:59 NY = pembukaan awal Asia Minggu malam yang rawan gap/spread)
  const isSundayOpen = base.weekday === 6 && timeMin >= 18 * 60;

  const isRollover = timeMin >= 16 * 60 + 55 && timeMin < 18 * 60 + 5;

  let sessionLabel: NyTimeInfo["sessionLabel"] = "ROLLOVER";
  if (timeMin >= 18 * 60 + 5 || timeMin < 2 * 60) {
    sessionLabel = "ASIA";
  } else if (timeMin >= 2 * 60 && timeMin < 7 * 60) {
    sessionLabel = "LONDON";
  } else if (timeMin >= 7 * 60 && timeMin < 12 * 60) {
    sessionLabel = "NY_AM";
  } else if (timeMin >= 12 * 60 && timeMin < 16 * 60 + 55) {
    sessionLabel = "NY_PM";
  }

  let inKillzone = false;
  let killzoneName: NyTimeInfo["killzoneName"] = null;
  if (timeMin >= 2 * 60 && timeMin < 5 * 60) {
    inKillzone = true;
    killzoneName = "LONDON";
  } else if (timeMin >= 7 * 60 && timeMin < 11 * 60) {
    // NY AM Open (07:00-10:00 NY) + ICT Silver Bullet (10:00-11:00 NY)
    inKillzone = true;
    killzoneName = "NY_AM";
  } else if (timeMin >= 13 * 60 + 30 && timeMin < 16 * 60) {
    killzoneName = "NY_PM";
  }

  // Hari trading NY dimulai jam 18:00 NY -> candle jam 18:00-23:59 termasuk sesi tanggal trading besoknya
  const tradingDateKey = timeMin >= 18 * 60 ? base.nextDateKey : base.dateKey;

  return {
    dateKey: base.dateKey,
    tradingDateKey,
    weekday: base.weekday,
    hour: base.hour,
    minute,
    timeMin,
    sessionLabel,
    inKillzone,
    killzoneName,
    isRollover,
    isWeekend,
    isSundayOpen,
    isBlackout: isRollover || isWeekend,
  };
}

/**
 * Ekstraksi presisi rentang Killzone (Asia 20:00-00:00, London 02:00-05:00, NY AM 07:00-10:00 NY)
 * dan NY Midnight Open (00:00 NY) dikelompokkan tegas per tradingDateKey (tidak pernah mencampur antar hari).
 */
export function extractSessionsAndMidnightOpens(candles: Candle[]): {
  killzones: KillzoneSpan[];
  midnightOpens: MidnightOpenSpan[];
  dailyBounds: Map<string, { high: number; low: number; startTime: number; endTime: number }>;
  weeklyBounds: Map<string, { high: number; low: number; startTime: number; endTime: number }>;
} {
  const kzMap = new Map<string, KillzoneSpan>();
  const midnightMap = new Map<string, MidnightOpenSpan>();
  const dailyBounds = new Map<string, { high: number; low: number; startTime: number; endTime: number }>();
  const weeklyBounds = new Map<string, { high: number; low: number; startTime: number; endTime: number }>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const ny = getNyTimeInfo(c.time);

    // Daily bounds per NY trading day
    const dExisting = dailyBounds.get(ny.tradingDateKey);
    if (!dExisting) {
      dailyBounds.set(ny.tradingDateKey, {
        high: c.high,
        low: c.low,
        startTime: c.time,
        endTime: c.time,
      });
    } else {
      if (c.high > dExisting.high) dExisting.high = c.high;
      if (c.low < dExisting.low) dExisting.low = c.low;
      dExisting.endTime = c.time;
    }

    // Weekly bounds (ISO week key approximated by Monday dateKey)
    const [yy, mm, dd] = ny.tradingDateKey.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd));
    const dayOfWeek = (dt.getUTCDay() + 6) % 7; // Mon=0
    dt.setUTCDate(dt.getUTCDate() - dayOfWeek);
    const weekKey = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
    const wExisting = weeklyBounds.get(weekKey);
    if (!wExisting) {
      weeklyBounds.set(weekKey, { high: c.high, low: c.low, startTime: c.time, endTime: c.time });
    } else {
      if (c.high > wExisting.high) wExisting.high = c.high;
      if (c.low < wExisting.low) wExisting.low = c.low;
      wExisting.endTime = c.time;
    }

    // Midnight Open NY (00:00 NY — ambil candle pertama >= 00:00 pada kalender NY tersebut)
    if (ny.timeMin >= 0 && ny.timeMin < 17 * 60) {
      const mExisting = midnightMap.get(ny.dateKey);
      if (!mExisting) {
        midnightMap.set(ny.dateKey, {
          dateKey: ny.dateKey,
          startTime: c.time,
          endTime: c.time,
          price: c.open,
        });
      } else {
        mExisting.endTime = c.time;
      }
    }

    // Killzone spans per tradingDateKey
    let kzName: KillzoneSpan["name"] | null = null;
    if (ny.timeMin >= 20 * 60) {
      kzName = "ASIA"; // 20:00 - 23:59 NY (masuk tradingDateKey esoknya)
    } else if (ny.timeMin >= 2 * 60 && ny.timeMin < 5 * 60) {
      kzName = "LONDON";
    } else if (ny.timeMin >= 7 * 60 && ny.timeMin < 11 * 60) {
      kzName = "NY_AM";
    } else if (ny.timeMin >= 13 * 60 + 30 && ny.timeMin < 16 * 60) {
      kzName = "NY_PM";
    }

    if (kzName) {
      const key = `${ny.tradingDateKey}_${kzName}`;
      const existing = kzMap.get(key);
      if (!existing) {
        kzMap.set(key, {
          id: key,
          name: kzName,
          dateKey: ny.tradingDateKey,
          startTime: c.time,
          endTime: c.time,
          high: c.high,
          low: c.low,
        });
      } else {
        existing.endTime = c.time;
        if (c.high > existing.high) existing.high = c.high;
        if (c.low < existing.low) existing.low = c.low;
      }
    }
  }

  return {
    killzones: Array.from(kzMap.values()),
    midnightOpens: Array.from(midnightMap.values()),
    dailyBounds,
    weeklyBounds,
  };
}

export function formatNyClock(unixSec: number): string {
  const ny = getNyTimeInfo(unixSec);
  return `${String(ny.hour).padStart(2, "0")}:${String(ny.minute).padStart(2, "0")} NY`;
}
