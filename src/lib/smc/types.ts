export type Timeframe = "M1" | "M5" | "M15" | "H1" | "H4" | "D1";

export type DataSourceType = "swissquote" | "binance" | "yahoo" | "historical" | "twelvedata" | "csv";

export type Direction = "BUY" | "SELL";

export interface Candle {
  /** Unix timestamp in seconds (UTC) */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SmcConfig {
  swings: {
    externalN: number;
    internalN: number;
    biasN: number;
  };
  displacement: {
    bodyMult: number;
    bodyRatio: number;
    avgBodyPeriod: number;
  };
  ob: {
    /** Gabungkan rangkaian candle berlawanan berturut-turut sebelum displacement (ICT multi-candle OB) */
    mergeConsecutive: boolean;
    /** Mode kotak OB: full wick-to-wick atau refined body-to-wick */
    refinedBodyMode: boolean;
    /** Aktifkan konversi OB yang ditembus displacement menjadi Breaker Block */
    enableBreakerBlock: boolean;
    maxActiveZones: number;
  };
  fvg: {
    minAtr: number;
    /** Aktifkan konversi FVG yang ditembus body close menjadi Inversion FVG (IFVG) */
    enableIfvg: boolean;
    /** Pangkas kotak FVG mengikuti bagian yang belum terisi */
    shrinkOnPartialFill: boolean;
    maxActiveZones: number;
  };
  liquidity: {
    eqToleranceAtr: number;
    sweepPierceAtr: number;
    sweepMaxDepthAtr: number;
    sweepLookbackBars: number;
  };
  mss: {
    maxBarsAfterSweep: number;
    freshBars: number;
  };
  ote: {
    min: number;
    max: number;
    sweetSpot: number;
  };
  dealingRange: {
    minAtr: number;
  };
  sl: {
    bufferAtr: number;
    minAtr: number;
    maxAtr: number;
  };
  tp: {
    minRrTp1: number;
    maxRrTp1: number;
    minRrTp2: number;
    fallbackRr: number;
    bufferAtr: number;
  };
  models: {
    modelCZoneReject: boolean;
    modelAReversal: boolean;
    modelBContinuation: boolean;
    requireHtfAlignment: boolean;
    requireAmdMidnightFilter: boolean;
    requireIdmForModelB: boolean;
    killzoneOnly: boolean;
    avoidSundayOpen: boolean;
    minGrade: "A+" | "A" | "B";
  };
  management: {
    pendingExpiryBars: number;
    timeStopBars: number;
    maxOpenSetups: number;
    spreadPts: number;
  };
}

export const DEFAULT_SMC_CONFIG: SmcConfig = {
  swings: {
    externalN: 5,
    internalN: 2,
    biasN: 3,
  },
  displacement: {
    bodyMult: 1.45,
    bodyRatio: 0.58,
    avgBodyPeriod: 20,
  },
  ob: {
    mergeConsecutive: true,
    refinedBodyMode: false,
    enableBreakerBlock: true,
    maxActiveZones: 14,
  },
  fvg: {
    minAtr: 0.12,
    enableIfvg: true,
    shrinkOnPartialFill: true,
    maxActiveZones: 18,
  },
  liquidity: {
    eqToleranceAtr: 0.12,
    sweepPierceAtr: 0.05,
    sweepMaxDepthAtr: 2.5,
    sweepLookbackBars: 24,
  },
  mss: {
    maxBarsAfterSweep: 15,
    freshBars: 8,
  },
  ote: {
    min: 0.5,
    max: 0.79,
    sweetSpot: 0.705,
  },
  dealingRange: {
    minAtr: 1.5,
  },
  sl: {
    bufferAtr: 0.25,
    minAtr: 0.5,
    maxAtr: 3.0,
  },
  tp: {
    minRrTp1: 1.15,
    maxRrTp1: 2.0,
    minRrTp2: 2.2,
    fallbackRr: 2.6,
    bufferAtr: 0.05,
  },
  models: {
    modelCZoneReject: true,
    modelAReversal: false,
    modelBContinuation: false,
    requireHtfAlignment: false,
    requireAmdMidnightFilter: false,
    requireIdmForModelB: true,
    killzoneOnly: true,
    avoidSundayOpen: true,
    minGrade: "B",
  },
  management: {
    pendingExpiryBars: 12,
    timeStopBars: 24,
    maxOpenSetups: 1,
    spreadPts: 0.15,
  },
};

export interface LayerVisibility {
  externalStructure: boolean;
  internalStructure: boolean;
  inducement: boolean;
  orderBlocks: boolean;
  breakerBlocks: boolean;
  fvg: boolean;
  ifvg: boolean;
  liquidityPools: boolean;
  sweeps: boolean;
  dealingRange: boolean;
  oteFib: boolean;
  killzones: boolean;
  midnightOpen: boolean;
  mtfHtfZones: boolean;
  setupPlanBox: boolean;
  newsEvents: boolean;
  showHistoricalMitigated: boolean;
}

export const DEFAULT_LAYERS: LayerVisibility = {
  externalStructure: true,
  internalStructure: true,
  inducement: true,
  orderBlocks: true,
  breakerBlocks: true,
  fvg: true,
  ifvg: true,
  liquidityPools: true,
  sweeps: true,
  dealingRange: true,
  oteFib: true,
  killzones: true,
  midnightOpen: true,
  mtfHtfZones: true,
  setupPlanBox: true,
  newsEvents: true,
  showHistoricalMitigated: false,
};

export interface NewsCalendarEvent {
  id: string;
  time: number; // Unix seconds UTC
  title: string;
  country: string;
  impact: "High" | "Medium" | "Low";
  forecast: string;
  previous: string;
  category: string;
  source: string;
}

export interface NewsHeadlineItem {
  id: string;
  time: number; // Unix seconds UTC
  title: string;
  source: string;
  tag: string;
  link: string;
}

export interface NewsFeedPayload {
  fetchedAt: number;
  inBlackout: boolean;
  blackoutEvent: NewsCalendarEvent | null;
  nextHighEvent: NewsCalendarEvent | null;
  events: NewsCalendarEvent[];
  headlines: NewsHeadlineItem[];
}

export interface SwingPoint {
  idx: number;
  time: number;
  price: number;
  type: "high" | "low";
  tier: "external" | "internal";
  confirmedAt: number;
  tag?: "HH" | "HL" | "LH" | "LL" | "Strong Low" | "Weak High" | "Strong High" | "Weak Low";
}

export interface StructureBreak {
  id: string;
  type: "BOS" | "CHoCH" | "MSS";
  tier: "external" | "internal";
  direction: Direction;
  fromIdx: number;
  fromTime: number;
  breakIdx: number;
  breakTime: number;
  level: number;
  hasDisplacement: boolean;
}

export interface InducementPoint {
  id: string;
  direction: Direction;
  idx: number;
  time: number;
  price: number;
  swept: boolean;
  sweptIdx?: number;
  sweptTime?: number;
}

export interface OrderBlockZone {
  id: string;
  direction: Direction;
  timeframe: Timeframe;
  startIdx: number;
  startTime: number;
  endIdx: number | null;
  endTime: number | null;
  upper: number;
  lower: number;
  bodyUpper: number;
  bodyLower: number;
  meanThreshold: number;
  candleCount: number;
  status: "UNMITIGATED" | "MITIGATED" | "BREAKER";
  mitigatedTime?: number;
  breakerDirection?: Direction;
  breakerStartTime?: number;
  breakerEndTime?: number | null;
  breakerStatus?: "UNMITIGATED" | "MITIGATED" | "INVALIDATED";
  isAfterIdm: boolean;
  source: "BOS" | "CHoCH" | "MSS" | "SWEEP";
}

export interface FvgZone {
  id: string;
  direction: Direction;
  timeframe: Timeframe;
  startIdx: number;
  startTime: number;
  endIdx: number | null;
  endTime: number | null;
  upper: number;
  lower: number;
  remainingUpper: number;
  remainingLower: number;
  ce: number;
  ceTouched: boolean;
  height: number;
  status: "UNMITIGATED" | "PARTIAL" | "FILLED" | "INVERSION";
  inversionDirection?: Direction;
  inversionStartTime?: number;
  inversionEndTime?: number | null;
  inversionStatus?: "UNMITIGATED" | "MITIGATED" | "INVALIDATED";
}

export type LiquidityPoolType =
  | "PWH"
  | "PWL"
  | "PDH"
  | "PDL"
  | "ASIA_HIGH"
  | "ASIA_LOW"
  | "LONDON_HIGH"
  | "LONDON_LOW"
  | "MIDNIGHT_OPEN"
  | "EQH"
  | "EQL"
  | "BSL"
  | "SSL";

export interface LiquidityPool {
  id: string;
  type: LiquidityPoolType;
  side: "BSL" | "SSL" | "OPEN";
  level: number;
  startTime: number;
  endTime: number | null;
  status: "ACTIVE" | "SWEPT" | "BROKEN";
  sweptIdx?: number;
  sweptTime?: number;
  confirmIdx?: number;
  sweepExtreme?: number;
  sweepExtremeIdx?: number;
  tooDeep?: boolean;
  priority: number;
  label: string;
}

export interface KillzoneSpan {
  id: string;
  name: "ASIA" | "LONDON" | "NY_AM" | "NY_PM";
  dateKey: string;
  startTime: number;
  endTime: number;
  high: number;
  low: number;
}

export interface MidnightOpenSpan {
  dateKey: string;
  startTime: number;
  endTime: number;
  price: number;
}

export interface DealingRangeInfo {
  status: "VALID" | "INVALID";
  timeframe: Timeframe;
  direction: Direction | "NEUTRAL";
  rangeHigh: number;
  rangeLow: number;
  eq: number;
  oteLower: number;
  oteUpper: number;
  oteSweetSpot: number;
  startTime: number;
  endTime: number;
  strongLabel: string;
  weakLabel: string;
}

export interface PipelineStep {
  id: string;
  label: string;
  status: "PASS" | "WAIT" | "FAIL" | "INFO";
  detail: string;
}

export interface SetupTicket {
  name: "T1" | "T2";
  price: number;
  weight: number;
}

export type SetupModelType =
  | "MODEL_C_ZONE_REJECT"
  | "MODEL_A_REVERSAL"
  | "MODEL_B_CONTINUATION";

export interface SetupPlan {
  id: string;
  model: SetupModelType;
  executionMode: "MARKET_NEXT_BAR" | "LIMIT_POI";
  zoneId?: string;
  grade: "A+" | "A" | "B";
  direction: Direction;
  signalIdx: number;
  signalTime: number;
  sweepPool?: string;
  sweepLevel?: number;
  sweepExtreme: number;
  legExtreme: number;
  legStartTime: number;
  legEndTime: number;
  mssLevel: number;
  idmSwept: boolean;
  amdAligned: boolean;
  midnightOpen: number | null;
  inKillzone: boolean;
  killzoneName: string | null;
  sessionLabel: string;
  confluenceSource: "FVG" | "OB" | "IFVG" | "BREAKER";
  zLower: number;
  zUpper: number;
  oteLevels: {
    p0: number;
    p50: number;
    p618: number;
    p705: number;
    p79: number;
    p100: number;
  };
  tickets: SetupTicket[];
  sl: number;
  tp1: number;
  tp2: number;
  rrTp1: number;
  rrTp2: number;
  atr: number;
  notes: string[];
}

export interface SmcAnalysisResult {
  timeframe: Timeframe;
  lastTime: number;
  lastPrice: number;
  atr: number;
  biasH4: -1 | 0 | 1;
  biasH1: -1 | 0 | 1;
  htfAligned: boolean;
  biasChart: -1 | 0 | 1;
  sessionLabel: string;
  inKillzone: boolean;
  killzoneName: string | null;
  isBlackout: boolean;
  midnightOpen: number | null;
  amdZone: "DISCOUNT_BELOW_OPEN" | "PREMIUM_ABOVE_OPEN" | "NEUTRAL";
  swings: SwingPoint[];
  structureBreaks: StructureBreak[];
  inducements: InducementPoint[];
  orderBlocks: OrderBlockZone[];
  fvgs: FvgZone[];
  mtfOrderBlocks: OrderBlockZone[];
  mtfFvgs: FvgZone[];
  liquidityPools: LiquidityPool[];
  killzones: KillzoneSpan[];
  midnightOpens: MidnightOpenSpan[];
  dealingRange: DealingRangeInfo | null;
  activeSetup: SetupPlan | null;
  decision: "APPROVE" | "WAIT" | "REJECT";
  reasonCode: string;
  pipeline: PipelineStep[];
}

export interface BacktestTrade {
  id: string;
  setupId: string;
  model: SetupModelType;
  grade: "A+" | "A" | "B";
  direction: Direction;
  ticketName: "T1" | "T2";
  weight: number;
  signalIdx: number;
  signalTime: number;
  openTime: number;
  closeTime: number;
  entryPrice: number;
  sl: number;
  tp1: number;
  tp2: number;
  closePrice: number;
  closeReason: "TP1" | "TP2" | "SL" | "BE" | "TIME_STOP";
  pnlR: number;
  sessionLabel: string;
  confluenceSource: string;
}

export interface BacktestSummary {
  barsEvaluated: number;
  totalSetups: number;
  modelACount: number;
  modelBCount: number;
  modelCCount: number;
  filledTickets: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  pureWinRatePct: number;
  totalR: number;
  avgR: number;
  profitFactor: number;
  maxDrawdownR: number;
  reasonBreakdown: { code: string; count: number; pct: number }[];
  equityCurve: { time: number; cumR: number }[];
  trades: BacktestTrade[];
  setups: SetupPlan[];
}
