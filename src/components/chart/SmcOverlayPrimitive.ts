import {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  Logical,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import {
  DEFAULT_LAYERS,
  LayerVisibility,
  NewsCalendarEvent,
  SetupPlan,
  SmcAnalysisResult,
} from "@/lib/smc/types";
import { CHART_PALETTES, ThemeMode } from "@/lib/smc/theme";

export interface SmcPrimitiveState {
  analysis: SmcAnalysisResult | null;
  layers: LayerVisibility;
  candleTimes: number[];
  selectedSetup: SetupPlan | null;
  theme: ThemeMode;
  newsEvents: NewsCalendarEvent[];
}

function binarySearchNearestIdx(times: number[], target: number): number {
  const n = times.length;
  if (n === 0) return -1;
  if (target <= times[0]) return 0;
  if (target >= times[n - 1]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] === target) return mid;
    if (times[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.abs(times[lo] - target) < Math.abs(times[hi] - target) ? lo : hi;
}

class SmcPaneRenderer implements ISeriesPrimitivePaneRenderer {
  constructor(
    private readonly layerMode: "bottom" | "top",
    private readonly getState: () => SmcPrimitiveState,
    private readonly getChart: () => IChartApi | null,
    private readonly getSeries: () => ISeriesApi<"Candlestick"> | null
  ) {}

  draw(target: {
    useMediaCoordinateSpace: (
      fn: (scope: {
        context: CanvasRenderingContext2D;
        mediaSize: { width: number; height: number };
      }) => void
    ) => void;
  }): void {
    const state = this.getState();
    const chart = this.getChart();
    const series = this.getSeries();
    if (!state.analysis || !chart || !series || state.candleTimes.length === 0) return;

    const { analysis, layers, candleTimes, selectedSetup, theme, newsEvents } = state;
    const pal = CHART_PALETTES[theme];
    const ts = chart.timeScale();
    const lastIdx = candleTimes.length - 1;
    const lastTime = candleTimes[lastIdx];

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const { width, height } = mediaSize;

      const xOf = (timeSec: number | null, extendRightBars = 10): number | null => {
        if (timeSec === null) {
          const c = ts.logicalToCoordinate((lastIdx + extendRightBars) as Logical);
          return c !== null ? Math.min(width - 2, c) : width - 4;
        }
        const direct = ts.timeToCoordinate(timeSec as Time);
        if (direct !== null) return direct;

        const idx = binarySearchNearestIdx(candleTimes, timeSec);
        if (idx < 0) return null;
        if (timeSec < candleTimes[0]) {
          const firstX = ts.logicalToCoordinate(0 as Logical);
          return firstX !== null ? Math.min(firstX, -40) : -40;
        }
        if (timeSec > lastTime) {
          const c = ts.logicalToCoordinate((lastIdx + extendRightBars) as Logical);
          return c !== null ? c : width;
        }
        return ts.logicalToCoordinate(idx as Logical);
      };

      const yOf = (price: number): number | null => {
        const y = series.priceToCoordinate(price);
        return y === null ? null : Number(y);
      };

      const drawPill = (
        text: string,
        x: number,
        y: number,
        bg: string,
        fg: string,
        border?: string,
        align: "left" | "center" | "right" = "left"
      ) => {
        ctx.save();
        ctx.font = "600 10px Inter, system-ui, sans-serif";
        const tw = ctx.measureText(text).width;
        const padX = 5;
        const boxW = tw + padX * 2;
        const boxH = 15;
        let bx = x;
        if (align === "center") bx = x - boxW / 2;
        else if (align === "right") bx = x - boxW;
        const by = y - boxH / 2;

        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 3);
        ctx.fill();
        if (border) {
          ctx.strokeStyle = border;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.fillStyle = fg;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        ctx.fillText(text, bx + padX, y + 0.5);
        ctx.restore();
      };

      ctx.save();

      // =====================================================================
      // BOTTOM LAYER: Killzones, Dealing Range, MTF HTF Zones, FVG/IFVG, OB/BB
      // =====================================================================
      if (this.layerMode === "bottom") {
        // 1. Killzone Vertical Bands
        if (layers.killzones) {
          const isCyber = theme === "cyberpunk";
          const kzStyles: Record<
            string,
            { fill: string; border: string; text: string; label: string }
          > = {
            ASIA: {
              fill: isCyber ? "rgba(139, 92, 246, 0.06)" : "rgba(99, 102, 241, 0.055)",
              border: isCyber ? "rgba(167, 139, 250, 0.35)" : "rgba(129, 140, 248, 0.22)",
              text: "#A5B4FC",
              label: "ASIA",
            },
            LONDON: {
              fill: isCyber ? "rgba(0, 178, 255, 0.075)" : "rgba(56, 189, 248, 0.065)",
              border: isCyber ? "rgba(0, 178, 255, 0.45)" : "rgba(56, 189, 248, 0.25)",
              text: isCyber ? "#00B2FF" : "#7DD3FC",
              label: "LDN KZ",
            },
            NY_AM: {
              fill: isCyber ? "rgba(255, 0, 203, 0.065)" : "rgba(245, 196, 81, 0.065)",
              border: isCyber ? "rgba(255, 0, 203, 0.45)" : "rgba(245, 196, 81, 0.28)",
              text: isCyber ? "#FF5CE1" : "#F5C451",
              label: "NY AM KZ",
            },
            NY_PM: {
              fill: "rgba(168, 85, 247, 0.045)",
              border: "rgba(192, 132, 252, 0.20)",
              text: "#D8B4FE",
              label: "NY PM",
            },
          };

          for (const kz of analysis.killzones.slice(-28)) {
            const x1 = xOf(kz.startTime);
            const x2 = xOf(kz.endTime);
            if (x1 === null || x2 === null) continue;
            if (x2 < -10 || x1 > width + 10) continue;
            const st = kzStyles[kz.name];
            if (!st) continue;
            const left = Math.max(0, x1);
            const right = Math.min(width, Math.max(x2, x1 + 4));
            const w = right - left;
            if (w <= 1) continue;

            ctx.fillStyle = st.fill;
            ctx.fillRect(left, 0, w, height);

            ctx.fillStyle = st.border;
            ctx.fillRect(left, 0, w, 2);
            if (w >= 42) {
              ctx.font = "600 9px Inter, system-ui, sans-serif";
              ctx.fillStyle = st.text;
              ctx.textAlign = "left";
              ctx.textBaseline = "top";
              ctx.fillText(st.label, left + 4, 5);
            }
          }
        }

        // 2. True Dealing Range (Premium / Discount / EQ 50%)
        if (layers.dealingRange && analysis.dealingRange) {
          const dr = analysis.dealingRange;
          const x1 = Math.max(0, xOf(dr.startTime) ?? 0);
          const x2 = xOf(null, 8) ?? width - 4;
          const yHigh = yOf(dr.rangeHigh);
          const yLow = yOf(dr.rangeLow);
          const yEq = yOf(dr.eq);

          if (yHigh !== null && yLow !== null && yEq !== null && x2 > x1) {
            const w = x2 - x1;
            ctx.fillStyle = `rgba(${pal.bearRgb}, 0.048)`;
            ctx.fillRect(x1, yHigh, w, yEq - yHigh);
            ctx.fillStyle = `rgba(${pal.bullRgb}, 0.048)`;
            ctx.fillRect(x1, yEq, w, yLow - yEq);

            ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(x1, yHigh);
            ctx.lineTo(x2, yHigh);
            ctx.moveTo(x1, yLow);
            ctx.lineTo(x2, yLow);
            ctx.stroke();

            ctx.strokeStyle = `rgba(${pal.accentRgb}, 0.68)`;
            ctx.lineWidth = 1;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(x1, yEq);
            ctx.lineTo(x2, yEq);
            ctx.stroke();
            ctx.setLineDash([]);

            drawPill(
              `${dr.timeframe} EQ 50% · ${dr.eq.toFixed(2)}`,
              x2 - 4,
              yEq,
              pal.pillBg,
              pal.accentHex,
              `rgba(${pal.accentRgb}, 0.45)`,
              "right"
            );

            ctx.font = "600 9px Inter, system-ui, sans-serif";
            ctx.textAlign = "right";
            ctx.fillStyle = `rgba(${pal.bearRgb}, 0.65)`;
            ctx.fillText(`PREMIUM · ${dr.weakLabel}`, x2 - 6, yHigh + 10);
            ctx.fillStyle = `rgba(${pal.bullRgb}, 0.65)`;
            ctx.fillText(`DISCOUNT · ${dr.strongLabel}`, x2 - 6, yLow - 6);
          }
        }

        // 3. MTF HTF Projected Zones
        if (layers.mtfHtfZones) {
          for (const ob of analysis.mtfOrderBlocks) {
            const x1 = Math.max(0, xOf(ob.startTime) ?? 0);
            const x2 = xOf(null, 10) ?? width;
            const y1 = yOf(ob.upper);
            const y2 = yOf(ob.lower);
            if (y1 === null || y2 === null || x2 <= x1) continue;
            const isBull = ob.direction === "BUY";
            const rgb = isBull ? pal.bullRgb : pal.bearRgb;
            ctx.fillStyle = `rgba(${rgb}, 0.065)`;
            ctx.fillRect(x1, y1, x2 - x1, Math.max(2, y2 - y1));
            ctx.strokeStyle = `rgba(${rgb}, 0.40)`;
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 3]);
            ctx.strokeRect(x1, y1, x2 - x1, Math.max(2, y2 - y1));
            ctx.setLineDash([]);
            drawPill(
              `[${ob.timeframe} OB]`,
              x2 - 4,
              (y1 + y2) / 2,
              pal.pillBg,
              isBull ? pal.bullSoftHex : pal.bearSoftHex,
              `rgba(${rgb}, 0.45)`,
              "right"
            );
          }

          for (const fvg of analysis.mtfFvgs) {
            const x1 = Math.max(0, xOf(fvg.startTime) ?? 0);
            const x2 = xOf(null, 10) ?? width;
            const y1 = yOf(fvg.remainingUpper);
            const y2 = yOf(fvg.remainingLower);
            if (y1 === null || y2 === null || x2 <= x1) continue;
            const isBull = fvg.direction === "BUY";
            const rgb = isBull ? pal.fvgBullRgb : pal.fvgBearRgb;
            ctx.fillStyle = `rgba(${rgb}, 0.055)`;
            ctx.fillRect(x1, y1, x2 - x1, Math.max(2, y2 - y1));
            ctx.strokeStyle = `rgba(${rgb}, 0.35)`;
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.strokeRect(x1, y1, x2 - x1, Math.max(2, y2 - y1));
            ctx.setLineDash([]);
            drawPill(
              `[${fvg.timeframe} FVG]`,
              x2 - 4,
              (y1 + y2) / 2,
              pal.pillBg,
              isBull ? pal.fvgBullText : pal.fvgBearText,
              `rgba(${rgb}, 0.38)`,
              "right"
            );
          }
        }

        // 4. FVG & Inversion FVG (IFVG)
        if (layers.fvg || layers.ifvg) {
          const activeFvgs = analysis.fvgs.filter(
            (f) => f.status === "UNMITIGATED" || f.status === "PARTIAL"
          );
          const invFvgs = analysis.fvgs.filter(
            (f) => f.status === "INVERSION" && f.inversionStatus !== "INVALIDATED"
          );
          const histFvgs = layers.showHistoricalMitigated
            ? analysis.fvgs.filter((f) => f.status === "FILLED").slice(-20)
            : [];

          if (layers.fvg) {
            for (const f of [...histFvgs, ...activeFvgs.slice(-18)]) {
              const isHist = f.status === "FILLED";
              const x1 = xOf(f.startTime);
              const x2 = xOf(isHist ? f.endTime : null, 7);
              if (x1 === null || x2 === null || x2 < 0 || x1 > width) continue;
              const topP = isHist ? f.upper : f.remainingUpper;
              const botP = isHist ? f.lower : f.remainingLower;
              const y1 = yOf(topP);
              const y2 = yOf(botP);
              if (y1 === null || y2 === null) continue;
              const boxH = Math.max(2, y2 - y1);
              const left = Math.max(0, x1);
              const right = Math.min(width, x2);
              if (right <= left) continue;

              const isBull = f.direction === "BUY";
              const rgb = isBull ? pal.fvgBullRgb : pal.fvgBearRgb;
              const alpha = isHist ? 0.04 : f.status === "PARTIAL" ? 0.1 : 0.15;
              ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
              ctx.fillRect(left, y1, right - left, boxH);

              ctx.strokeStyle = `rgba(${rgb}, ${isHist ? 0.15 : 0.48})`;
              ctx.lineWidth = 1;
              ctx.strokeRect(left, y1, right - left, boxH);

              if (!isHist) {
                const yCe = yOf(f.ce);
                if (yCe !== null && yCe >= y1 && yCe <= y2) {
                  ctx.strokeStyle = `rgba(${rgb}, 0.58)`;
                  ctx.setLineDash([2, 3]);
                  ctx.beginPath();
                  ctx.moveTo(left, yCe);
                  ctx.lineTo(right, yCe);
                  ctx.stroke();
                  ctx.setLineDash([]);
                }

                if (right - left >= 36 && boxH >= 10) {
                  ctx.font = "600 9px Inter, system-ui, sans-serif";
                  ctx.fillStyle = isBull ? pal.fvgBullText : pal.fvgBearText;
                  ctx.textAlign = "right";
                  ctx.textBaseline = "middle";
                  ctx.fillText(
                    f.status === "PARTIAL" ? "FVG (Part)" : "FVG",
                    right - 4,
                    (y1 + y2) / 2
                  );
                }
              }
            }
          }

          if (layers.ifvg) {
            for (const f of invFvgs.slice(-8)) {
              const x1 = xOf(f.inversionStartTime ?? f.startTime);
              const x2 = xOf(f.inversionEndTime ?? null, 7);
              if (x1 === null || x2 === null || x2 < 0 || x1 > width) continue;
              const y1 = yOf(f.upper);
              const y2 = yOf(f.lower);
              if (y1 === null || y2 === null) continue;
              const left = Math.max(0, x1);
              const right = Math.min(width, x2);
              const boxH = Math.max(2, y2 - y1);
              if (right <= left) continue;

              const isBullInv = f.inversionDirection === "BUY";
              const rgb = isBullInv ? pal.ifvgBullRgb : pal.ifvgBearRgb;
              ctx.fillStyle = `rgba(${rgb}, 0.12)`;
              ctx.fillRect(left, y1, right - left, boxH);
              ctx.strokeStyle = `rgba(${rgb}, 0.6)`;
              ctx.setLineDash([4, 2]);
              ctx.lineWidth = 1;
              ctx.strokeRect(left, y1, right - left, boxH);
              ctx.setLineDash([]);

              if (right - left >= 40) {
                ctx.font = "600 9px Inter, system-ui, sans-serif";
                ctx.fillStyle = isBullInv ? pal.ifvgBullText : pal.ifvgBearText;
                ctx.textAlign = "right";
                ctx.textBaseline = "middle";
                ctx.fillText(isBullInv ? "IFVG+" : "IFVG-", right - 4, (y1 + y2) / 2);
              }
            }
          }
        }

        // 5. Order Blocks (OB) & Breaker Blocks (BB)
        if (layers.orderBlocks || layers.breakerBlocks) {
          const activeObs = analysis.orderBlocks.filter((o) => o.status === "UNMITIGATED");
          const mitigatedObs = layers.showHistoricalMitigated
            ? analysis.orderBlocks.filter((o) => o.status === "MITIGATED").slice(-10)
            : analysis.orderBlocks
                .filter((o) => o.status === "MITIGATED" && o.endTime === null)
                .slice(-4);
          const breakers = analysis.orderBlocks.filter(
            (o) => o.status === "BREAKER" && o.breakerStatus !== "INVALIDATED"
          );

          if (layers.orderBlocks) {
            for (const ob of [...mitigatedObs, ...activeObs.slice(-14)]) {
              const isFresh = ob.status === "UNMITIGATED";
              const x1 = xOf(ob.startTime);
              const x2 = xOf(ob.endTime, 8);
              if (x1 === null || x2 === null || x2 < 0 || x1 > width) continue;
              const y1 = yOf(ob.upper);
              const y2 = yOf(ob.lower);
              const yMt = yOf(ob.meanThreshold);
              if (y1 === null || y2 === null) continue;
              const left = Math.max(0, x1);
              const right = Math.min(width, x2);
              const boxH = Math.max(3, y2 - y1);
              if (right <= left) continue;

              const isBull = ob.direction === "BUY";
              const rgb = isBull ? pal.bullRgb : pal.bearRgb;
              ctx.fillStyle = `rgba(${rgb}, ${isFresh ? 0.16 : 0.06})`;
              ctx.fillRect(left, y1, right - left, boxH);

              ctx.strokeStyle = `rgba(${rgb}, ${isFresh ? 0.72 : 0.25})`;
              ctx.lineWidth = isFresh ? 1.2 : 1;
              ctx.strokeRect(left, y1, right - left, boxH);

              if (yMt !== null && isFresh) {
                ctx.strokeStyle = `rgba(${rgb}, 0.58)`;
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(left, yMt);
                ctx.lineTo(right, yMt);
                ctx.stroke();
                ctx.setLineDash([]);
              }

              if (right - left >= 42) {
                const tag = `${isBull ? "OB+" : "OB-"}${ob.isAfterIdm ? " ★" : ""}${
                  !isFresh ? " (Mit)" : ""
                }`;
                ctx.font = "600 9.5px Inter, system-ui, sans-serif";
                ctx.fillStyle = isBull ? pal.bullSoftHex : pal.bearSoftHex;
                ctx.textAlign = "right";
                ctx.textBaseline = "middle";
                ctx.fillText(tag, right - 5, (y1 + y2) / 2);
              }
            }
          }

          if (layers.breakerBlocks) {
            for (const bb of breakers.slice(-6)) {
              const x1 = xOf(bb.breakerStartTime ?? bb.startTime);
              const x2 = xOf(bb.breakerEndTime ?? null, 8);
              if (x1 === null || x2 === null || x2 < 0 || x1 > width) continue;
              const y1 = yOf(bb.upper);
              const y2 = yOf(bb.lower);
              if (y1 === null || y2 === null) continue;
              const left = Math.max(0, x1);
              const right = Math.min(width, x2);
              const boxH = Math.max(3, y2 - y1);
              if (right <= left) continue;

              const isBull = bb.breakerDirection === "BUY";
              const rgb = isBull ? pal.breakerBullRgb : pal.breakerBearRgb;
              ctx.fillStyle = `rgba(${rgb}, 0.12)`;
              ctx.fillRect(left, y1, right - left, boxH);
              ctx.strokeStyle = `rgba(${rgb}, 0.68)`;
              ctx.setLineDash([5, 3]);
              ctx.lineWidth = 1.2;
              ctx.strokeRect(left, y1, right - left, boxH);
              ctx.setLineDash([]);

              if (right - left >= 46) {
                ctx.font = "600 9.5px Inter, system-ui, sans-serif";
                ctx.fillStyle = isBull ? pal.breakerBullText : pal.breakerBearText;
                ctx.textAlign = "right";
                ctx.textBaseline = "middle";
                ctx.fillText(isBull ? "BB+" : "BB-", right - 5, (y1 + y2) / 2);
              }
            }
          }
        }
      }

      // =====================================================================
      // TOP LAYER: News Markers, Midnight Open, Liquidity, BOS/CHoCH, IDM,
      //            Swing Tags, OTE Fib & Active/Selected Setup Plan Box
      // =====================================================================
      if (this.layerMode === "top") {
        // 0. USD Economic News Impact Vertical Lines & Badges
        if (layers.newsEvents && newsEvents.length > 0) {
          const minT = candleTimes[0];
          const maxT = lastTime + 86400;
          for (const ev of newsEvents) {
            if (ev.impact === "Low") continue;
            if (ev.time < minT || ev.time > maxT) continue;
            const nx = xOf(ev.time, 4);
            if (nx === null || nx < 0 || nx > width) continue;
            const isHigh = ev.impact === "High";
            const col = isHigh ? pal.newsHighHex : pal.newsMedHex;
            ctx.strokeStyle = col;
            ctx.globalAlpha = isHigh ? 0.55 : 0.3;
            ctx.lineWidth = isHigh ? 1.2 : 1;
            ctx.setLineDash([3, 4]);
            ctx.beginPath();
            ctx.moveTo(nx, 20);
            ctx.lineTo(nx, height - 24);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;

            const shortTitle =
              ev.title.length > 18 ? `${ev.title.slice(0, 17)}…` : ev.title;
            drawPill(
              `${isHigh ? "⚡" : "●"} ${shortTitle}`,
              nx,
              height - 34,
              pal.pillBg,
              col,
              col,
              "center"
            );
          }
        }

        // 1. NY Midnight Open (00:00 NY — Power of 3 AMD)
        if (layers.midnightOpen) {
          for (const mo of analysis.midnightOpens.slice(-5)) {
            const x1 = xOf(mo.startTime);
            const x2 = xOf(mo.endTime, 4);
            const y = yOf(mo.price);
            if (x1 === null || x2 === null || y === null) continue;
            if (x2 < 0 || x1 > width) continue;
            ctx.strokeStyle = `rgba(${pal.accentRgb}, 0.65)`;
            ctx.lineWidth = 1;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(Math.max(0, x1), y);
            ctx.lineTo(Math.min(width, x2), y);
            ctx.stroke();
            ctx.setLineDash([]);

            if (x2 - x1 > 40) {
              drawPill(
                `00:00 NY · ${mo.price.toFixed(2)}`,
                Math.min(width - 4, x2),
                y - 9,
                pal.pillBg,
                pal.accentHex,
                `rgba(${pal.accentRgb}, 0.4)`,
                "right"
              );
            }
          }
        }

        // 2. Liquidity Pools & Sweeps
        if (layers.liquidityPools || layers.sweeps) {
          const majorTypes = new Set([
            "PWH",
            "PWL",
            "PDH",
            "PDL",
            "ASIA_HIGH",
            "ASIA_LOW",
            "LONDON_HIGH",
            "LONDON_LOW",
            "EQH",
            "EQL",
          ]);
          const visiblePools = analysis.liquidityPools.filter((p) => {
            if (p.status === "ACTIVE") return majorTypes.has(p.type) || p.priority <= 5;
            if (p.status === "SWEPT") return layers.sweeps;
            return layers.showHistoricalMitigated && majorTypes.has(p.type);
          });

          for (const p of visiblePools.slice(-30)) {
            const x1 = xOf(p.startTime);
            const x2 = p.status === "ACTIVE" ? xOf(null, 8) : xOf(p.endTime ?? p.sweptTime ?? null);
            const y = yOf(p.level);
            if (x1 === null || x2 === null || y === null) continue;
            if (x2 < 0 || x1 > width) continue;

            const left = Math.max(0, x1);
            const right = Math.min(width, x2);
            const isBsl = p.side === "BSL";
            const color =
              p.type === "EQH" || p.type === "EQL"
                ? pal.accentHex
                : isBsl
                  ? pal.bearSoftHex
                  : pal.bullSoftHex;

            if (layers.liquidityPools) {
              ctx.strokeStyle = p.status === "ACTIVE" ? color : "rgba(148, 163, 184, 0.4)";
              ctx.lineWidth = p.priority <= 4 ? 1.2 : 1;
              ctx.setLineDash([2, 3]);
              ctx.beginPath();
              ctx.moveTo(left, y);
              ctx.lineTo(right, y);
              ctx.stroke();
              ctx.setLineDash([]);

              if (p.status === "ACTIVE" && right - left > 24) {
                drawPill(
                  `${p.label} ${p.level.toFixed(1)}`,
                  right - 2,
                  isBsl ? y - 9 : y + 9,
                  pal.pillBg,
                  color,
                  undefined,
                  "right"
                );
              }
            }

            if (
              layers.sweeps &&
              p.status === "SWEPT" &&
              p.sweptTime &&
              p.sweepExtreme !== undefined
            ) {
              const sx = xOf(p.sweptTime);
              const sy = yOf(p.sweepExtreme);
              if (sx !== null && sy !== null && sx >= 0 && sx <= width) {
                const swColor = isBsl ? pal.bearSoftHex : pal.bullSoftHex;
                ctx.fillStyle = swColor;
                ctx.beginPath();
                ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
                ctx.fill();
                drawPill(
                  `× SWEEP ${p.label}`,
                  sx,
                  isBsl ? sy - 12 : sy + 12,
                  pal.pillBg,
                  swColor,
                  swColor,
                  "center"
                );
              }
            }
          }
        }

        // 3. Structure Breaks (External BOS/CHoCH & Internal iBOS/iCHoCH)
        const visibleBreaks = analysis.structureBreaks.filter(
          (b) =>
            (b.tier === "external" && layers.externalStructure) ||
            (b.tier === "internal" && layers.internalStructure)
        );

        for (const brk of visibleBreaks.slice(-45)) {
          const x1 = xOf(brk.fromTime);
          const x2 = xOf(brk.breakTime);
          const y = yOf(brk.level);
          if (x1 === null || x2 === null || y === null) continue;
          if (x2 < 0 || x1 > width) continue;

          const isBull = brk.direction === "BUY";
          const isExt = brk.tier === "external";
          const color =
            brk.type === "CHoCH" ? pal.accentHex : isBull ? pal.bullHex : pal.bearHex;

          ctx.strokeStyle = color;
          ctx.lineWidth = isExt ? 1.5 : 1;
          ctx.setLineDash(isExt ? [] : [3, 3]);
          ctx.beginPath();
          ctx.moveTo(Math.max(0, x1), y);
          ctx.lineTo(Math.min(width, x2), y);
          ctx.stroke();
          ctx.setLineDash([]);

          const midX = (Math.max(0, x1) + Math.min(width, x2)) / 2;
          if (Math.min(width, x2) - Math.max(0, x1) >= 22) {
            const txt = isExt ? brk.type : `i${brk.type}`;
            drawPill(
              brk.hasDisplacement ? `${txt} ⚡` : txt,
              midX,
              isBull ? y - 9 : y + 9,
              pal.pillBg,
              color,
              isExt ? color : undefined,
              "center"
            );
          }
        }

        // 4. Inducement (IDM)
        if (layers.inducement) {
          for (const idm of analysis.inducements.slice(-12)) {
            const x1 = xOf(idm.time);
            const x2 = idm.swept && idm.sweptTime ? xOf(idm.sweptTime) : xOf(null, 5);
            const y = yOf(idm.price);
            if (x1 === null || x2 === null || y === null) continue;
            if (x2 < 0 || x1 > width) continue;

            const col = idm.swept ? pal.accentHex : "#94A3B8";
            ctx.strokeStyle = col;
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.moveTo(Math.max(0, x1), y);
            ctx.lineTo(Math.min(width, x2), y);
            ctx.stroke();
            ctx.setLineDash([]);

            const midX = (Math.max(0, x1) + Math.min(width, x2)) / 2;
            drawPill(
              idm.swept ? "IDM ✓" : "IDM",
              midX,
              idm.direction === "BUY" ? y + 10 : y - 10,
              pal.pillBg,
              col,
              col,
              "center"
            );
          }
        }

        // 5. External Swing Labels
        if (layers.externalStructure) {
          const extSwings = analysis.swings.filter((s) => s.tier === "external" && s.tag);
          for (const s of extSwings.slice(-24)) {
            const sx = xOf(s.time);
            const sy = yOf(s.price);
            if (sx === null || sy === null || sx < 10 || sx > width - 10) continue;
            const isAnchor = s.tag?.startsWith("Strong") || s.tag?.startsWith("Weak");
            const color = isAnchor
              ? pal.accentHex
              : s.tag === "HH" || s.tag === "HL"
                ? pal.bullSoftHex
                : pal.bearSoftHex;
            ctx.font = isAnchor
              ? "700 10px Inter, system-ui, sans-serif"
              : "600 9.5px Inter, system-ui, sans-serif";
            ctx.fillStyle = color;
            ctx.textAlign = "center";
            ctx.textBaseline = s.type === "high" ? "bottom" : "top";
            ctx.fillText(s.tag!, sx, s.type === "high" ? sy - 5 : sy + 5);
          }
        }

        // 6. Active Setup Plan OR Selected Backtest Setup
        const setup = selectedSetup ?? analysis.activeSetup;
        if (setup && (layers.setupPlanBox || layers.oteFib)) {
          const xStart = xOf(setup.legStartTime) ?? xOf(setup.signalTime);
          const xSig = xOf(setup.signalTime);
          const xBoxEnd = selectedSetup
            ? xOf(setup.signalTime + 12 * 300, 12) ?? (xSig !== null ? xSig + 140 : width - 10)
            : xOf(null, 14) ?? width - 8;

          if (layers.oteFib && xStart !== null && xSig !== null) {
            const fibLeft = Math.max(0, xStart);
            const fibRight = Math.min(width, Math.max(xSig + 40, xBoxEnd));
            const levels: { label: string; price: number; col: string; dash: number[] }[] = [
              { label: "0%", price: setup.oteLevels.p0, col: "rgba(148,163,184,0.45)", dash: [2, 3] },
              { label: "50% EQ", price: setup.oteLevels.p50, col: `rgba(${pal.accentRgb},0.75)`, dash: [4, 3] },
              { label: "61.8%", price: setup.oteLevels.p618, col: `rgba(${pal.fvgBullRgb},0.7)`, dash: [3, 3] },
              { label: "70.5% OTE", price: setup.oteLevels.p705, col: pal.accentHex, dash: [] },
              { label: "79%", price: setup.oteLevels.p79, col: `rgba(${pal.fvgBullRgb},0.7)`, dash: [3, 3] },
              { label: "100%", price: setup.oteLevels.p100, col: "rgba(148,163,184,0.45)", dash: [2, 3] },
            ];

            const yOteTop = yOf(Math.max(setup.oteLevels.p50, setup.oteLevels.p79));
            const yOteBot = yOf(Math.min(setup.oteLevels.p50, setup.oteLevels.p79));
            if (yOteTop !== null && yOteBot !== null && fibRight > fibLeft) {
              ctx.fillStyle = `rgba(${pal.accentRgb}, 0.065)`;
              ctx.fillRect(fibLeft, yOteTop, fibRight - fibLeft, yOteBot - yOteTop);
            }

            for (const lv of levels) {
              const y = yOf(lv.price);
              if (y === null) continue;
              ctx.strokeStyle = lv.col;
              ctx.lineWidth = lv.label.includes("70.5") ? 1.2 : 1;
              ctx.setLineDash(lv.dash);
              ctx.beginPath();
              ctx.moveTo(fibLeft, y);
              ctx.lineTo(fibRight, y);
              ctx.stroke();
              ctx.setLineDash([]);

              ctx.font = "600 9px JetBrains Mono, monospace";
              ctx.fillStyle = lv.col;
              ctx.textAlign = "left";
              ctx.textBaseline = "bottom";
              ctx.fillText(`${lv.label} (${lv.price.toFixed(2)})`, fibLeft + 3, y - 2);
            }

            const yZ1 = yOf(setup.zUpper);
            const yZ2 = yOf(setup.zLower);
            if (yZ1 !== null && yZ2 !== null && fibRight > fibLeft) {
              ctx.fillStyle = `rgba(${pal.fvgBullRgb}, 0.18)`;
              ctx.fillRect(fibLeft, yZ1, fibRight - fibLeft, Math.max(3, yZ2 - yZ1));
              ctx.strokeStyle = pal.fvgBullText;
              ctx.lineWidth = 1.4;
              ctx.strokeRect(fibLeft, yZ1, fibRight - fibLeft, Math.max(3, yZ2 - yZ1));
            }
          }

          if (layers.setupPlanBox && xSig !== null) {
            const bx1 = Math.max(0, xSig);
            const bx2 = Math.min(width - 4, Math.max(bx1 + 95, xBoxEnd));
            const bw = bx2 - bx1;
            const entryRef = setup.tickets[0]?.price ?? (setup.zLower + setup.zUpper) / 2;

            const yEntry = yOf(entryRef);
            const ySl = yOf(setup.sl);
            const yTp1 = yOf(setup.tp1);
            const yTp2 = yOf(setup.tp2);

            if (yEntry !== null && ySl !== null && yTp1 !== null && yTp2 !== null && bw > 10) {
              const slTop = Math.min(yEntry, ySl);
              const slH = Math.abs(ySl - yEntry);
              ctx.fillStyle = `rgba(${pal.bearRgb}, 0.18)`;
              ctx.fillRect(bx1, slTop, bw, slH);
              ctx.strokeStyle = `rgba(${pal.bearRgb}, 0.72)`;
              ctx.lineWidth = 1;
              ctx.strokeRect(bx1, slTop, bw, slH);

              const tp2Top = Math.min(yEntry, yTp2);
              const tp2H = Math.abs(yTp2 - yEntry);
              ctx.fillStyle = `rgba(${pal.bullRgb}, 0.15)`;
              ctx.fillRect(bx1, tp2Top, bw, tp2H);
              ctx.strokeStyle = `rgba(${pal.bullRgb}, 0.7)`;
              ctx.strokeRect(bx1, tp2Top, bw, tp2H);

              ctx.strokeStyle = pal.bullSoftHex;
              ctx.lineWidth = 1.3;
              ctx.setLineDash([4, 3]);
              ctx.beginPath();
              ctx.moveTo(bx1, yTp1);
              ctx.lineTo(bx2, yTp1);
              ctx.stroke();
              ctx.setLineDash([]);

              for (const tk of setup.tickets) {
                const yTk = yOf(tk.price);
                if (yTk === null) continue;
                ctx.strokeStyle = pal.accentHex;
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(bx1, yTk);
                ctx.lineTo(bx2, yTk);
                ctx.stroke();
                drawPill(
                  `${tk.name} ${tk.price.toFixed(2)}`,
                  bx1 + 3,
                  yTk,
                  pal.accentHex,
                  pal.pillDarkText,
                  undefined,
                  "left"
                );
              }

              drawPill(
                `TP2 ${setup.tp2.toFixed(2)} (+${setup.rrTp2}R)`,
                bx2 - 2,
                yTp2,
                pal.bullHex,
                pal.pillDarkText,
                undefined,
                "right"
              );
              drawPill(
                `TP1 ${setup.tp1.toFixed(2)} (+${setup.rrTp1}R)`,
                bx2 - 2,
                yTp1,
                pal.pillBg,
                pal.bullSoftHex,
                pal.bullHex,
                "right"
              );
              drawPill(
                `SL ${setup.sl.toFixed(2)} (-1R)`,
                bx2 - 2,
                ySl,
                pal.bearHex,
                "#FFFFFF",
                undefined,
                "right"
              );
            }
          }
        }
      }

      ctx.restore();
    });
  }
}

class SmcPaneView implements ISeriesPrimitivePaneView {
  private readonly rendererImpl: SmcPaneRenderer;

  constructor(
    private readonly layerMode: "bottom" | "top",
    getState: () => SmcPrimitiveState,
    getChart: () => IChartApi | null,
    getSeries: () => ISeriesApi<"Candlestick"> | null
  ) {
    this.rendererImpl = new SmcPaneRenderer(layerMode, getState, getChart, getSeries);
  }

  zOrder(): "bottom" | "top" {
    return this.layerMode;
  }

  renderer(): ISeriesPrimitivePaneRenderer {
    return this.rendererImpl;
  }
}

export class SmcOverlayPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<"Candlestick"> | null = null;
  private requestUpdateFn: (() => void) | null = null;
  private state: SmcPrimitiveState = {
    analysis: null,
    layers: DEFAULT_LAYERS,
    candleTimes: [],
    selectedSetup: null,
    theme: "standard",
    newsEvents: [],
  };

  private readonly views: readonly ISeriesPrimitivePaneView[];

  constructor() {
    this.views = [
      new SmcPaneView(
        "bottom",
        () => this.state,
        () => this.chart,
        () => this.series
      ),
      new SmcPaneView(
        "top",
        () => this.state,
        () => this.chart,
        () => this.series
      ),
    ];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart;
    this.series = param.series as ISeriesApi<"Candlestick">;
    this.requestUpdateFn = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdateFn = null;
  }

  updateData(next: SmcPrimitiveState): void {
    this.state = next;
    this.requestUpdateFn?.();
  }

  updateAllViews(): void {
    // Otomatis dipanggil tiap frame pan/zoom
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    return this.views;
  }
}
