export type ThemeMode = "standard" | "cyberpunk";

export interface ChartPalette {
  mode: ThemeMode;
  label: string;
  gridColor: string;
  crosshairColor: string;
  textColor: string;
  candleUp: string;
  candleDown: string;
  wickUp: string;
  wickDown: string;
  bullHex: string;
  bearHex: string;
  bullSoftHex: string;
  bearSoftHex: string;
  bullRgb: string;
  bearRgb: string;
  fvgBullRgb: string;
  fvgBearRgb: string;
  fvgBullText: string;
  fvgBearText: string;
  ifvgBullRgb: string;
  ifvgBearRgb: string;
  ifvgBullText: string;
  ifvgBearText: string;
  breakerBullRgb: string;
  breakerBearRgb: string;
  breakerBullText: string;
  breakerBearText: string;
  accentHex: string;
  accentRgb: string;
  pillBg: string;
  pillDarkText: string;
  newsHighHex: string;
  newsMedHex: string;
}

export const CHART_PALETTES: Record<ThemeMode, ChartPalette> = {
  standard: {
    mode: "standard",
    label: "Standard Dark Pro",
    gridColor: "rgba(38, 45, 64, 0.35)",
    crosshairColor: "rgba(245, 196, 81, 0.45)",
    textColor: "#94A3B8",
    candleUp: "#10B981",
    candleDown: "#F43F5E",
    wickUp: "#34D399",
    wickDown: "#FB7185",
    bullHex: "#10B981",
    bearHex: "#F43F5E",
    bullSoftHex: "#34D399",
    bearSoftHex: "#FB7185",
    bullRgb: "16, 185, 129",
    bearRgb: "244, 63, 94",
    fvgBullRgb: "56, 189, 248",
    fvgBearRgb: "251, 146, 60",
    fvgBullText: "#7DD3FC",
    fvgBearText: "#FDBA74",
    ifvgBullRgb: "45, 212, 191",
    ifvgBearRgb: "192, 132, 252",
    ifvgBullText: "#5EEAD4",
    ifvgBearText: "#D8B4FE",
    breakerBullRgb: "245, 196, 81",
    breakerBearRgb: "232, 121, 249",
    breakerBullText: "#F5C451",
    breakerBearText: "#E879F9",
    accentHex: "#F5C451",
    accentRgb: "245, 196, 81",
    pillBg: "rgba(13, 17, 23, 0.90)",
    pillDarkText: "#041B11",
    newsHighHex: "#F43F5E",
    newsMedHex: "#F59E0B",
  },
  cyberpunk: {
    mode: "cyberpunk",
    label: "Cyberpunk Neon",
    gridColor: "rgba(0, 178, 255, 0.09)",
    crosshairColor: "rgba(0, 178, 255, 0.65)",
    textColor: "#94A3B8",
    candleUp: "#00B2FF",
    candleDown: "#FF00CB",
    wickUp: "#45CEFF",
    wickDown: "#FF5CE1",
    bullHex: "#00B2FF",
    bearHex: "#FF00CB",
    bullSoftHex: "#5CD6FF",
    bearSoftHex: "#FF6EE3",
    bullRgb: "0, 178, 255",
    bearRgb: "255, 0, 203",
    fvgBullRgb: "34, 211, 238",
    fvgBearRgb: "244, 114, 182",
    fvgBullText: "#67E8F9",
    fvgBearText: "#F9A8D4",
    ifvgBullRgb: "0, 245, 212",
    ifvgBearRgb: "192, 132, 252",
    ifvgBullText: "#5EEAD4",
    ifvgBearText: "#E9D5FF",
    breakerBullRgb: "250, 204, 21",
    breakerBearRgb: "255, 0, 203",
    breakerBullText: "#FACC15",
    breakerBearText: "#FF6EE3",
    accentHex: "#FACC15",
    accentRgb: "250, 204, 21",
    pillBg: "rgba(9, 12, 24, 0.92)",
    pillDarkText: "#060810",
    newsHighHex: "#FF00CB",
    newsMedHex: "#00B2FF",
  },
};
