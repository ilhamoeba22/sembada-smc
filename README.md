# Sembada FX — XAUUSD Full Institutional SMC Chart & Strategy Tester

Aplikasi web **standalone** dari **Sembada FX** khusus **XAUUSD (Gold)** berbasis **Next.js + TypeScript + TradingView Lightweight Charts** — **100% pure strategy & chart tanpa koneksi MT5 dan tanpa bot trading**, siap langsung di-deploy ke **Vercel**.

## Fitur Utama
- **Full Institutional SMC Engine (Pure TypeScript, Zero Look-Ahead):**
  - **Market Structure:** External & Internal `BOS` / `CHoCH` / `MSS` berbasis *Body Close*, label `HH/HL/LH/LL`, serta `Strong Low / Weak High` & `Strong High / Weak Low`.
  - **Inducement (`IDM`):** Deteksi internal pullback inducement & status sweep (`IDM ✓`).
  - **Order Blocks & Breaker Blocks:** Multi-candle opposing series (ICT), opsi *Refined Body-to-Wick*, garis **Mean Threshold 50%**, status mitigasi akurat, dan konversi otomatis menjadi **Breaker Block (`BB+`/`BB-`)**.
  - **Fair Value Gap & Inversion FVG:** Shrinking partial fill, garis **CE 50%**, pemotongan tepat di candle penutupnya, serta konversi otomatis **Inversion FVG (`IFVG+`/`IFVG-`)**.
  - **Liquidity Pools & Sweeps:** `PWH/PWL`, `PDH/PDL`, `Asia High/Low`, `London High/Low` (dikelompokkan tegas per tanggal sesi NY), `$$$ EQH/EQL`, `BSL/SSL`, dan marker `× SWEEP`.
  - **True Dealing Range & NY Power of 3 (AMD):** Premium / Discount / EQ 50%, Killzone Bands (Asia, London, NY AM — DST-aware), serta garis **00:00 NY Midnight Open**.
  - **Multi-Timeframe Projection:** Proyeksi zona unmitigated `[H1 OB]`, `[M15 OB]`, `[H1 FVG]`, `[M15 FVG]` langsung di chart LTF.
  - **Dual Strategy Model:** **Model A (Liquidity Sweep Reversal)** & **Model B (BOS Trend Continuation)** lengkap dengan grading (`A+`, `A`, `B`), Fib OTE (`50%`, `61.8%`, `70.5%`, `79%`), Confluence Zone Z, dan kotak posisi Entry T1/T2, Structural SL, TP1, TP2.
- **Hybrid Market Data (Tanpa MT5):**
  1. **Bundled Historical XAUUSD** (`M5/M15/H1` + resampled `H4/D1`) — langsung siap untuk Replay & Strategy Tester.
  2. **Live Yahoo Finance (`GC=F`)** via `/api/candles` (gratis, tanpa API key).
  3. **Live Binance 24/7 (`PAXG/USDT`)** via `/api/candles` (gratis, tanpa API key).
  4. **TwelveData (`XAU/USD` Spot)** — otomatis aktif bila `TWELVEDATA_API_KEY` diisi di Vercel Env.
  5. **Upload / Drag-and-Drop CSV** (format ekspor MT5 / TradingView).
- **Bar-by-Bar Replay & Strategy Tester:** Play/Pause, Step Forward/Back, Speed 1x–10x, Cut-to-Bar, Equity Curve, Reason Codes, dan Daftar Trade yang bisa diklik langsung melompat ke candle-nya di chart.

## Menjalankan Secara Lokal
```bash
npm install
npm run dev
```
Buka `http://localhost:3000`.

## Deploy ke Vercel
1. Push folder `smc-chart-web` ke repository GitHub Anda, lalu import di **Vercel** (Framework Preset: `Next.js` terdeteksi otomatis), atau jalankan `npx vercel --prod` dari dalam folder `smc-chart-web`.
2. *(Opsional)* Tambahkan Environment Variable `TWELVEDATA_API_KEY` di Vercel Project Settings jika ingin mengaktifkan feed Spot `XAU/USD` dari TwelveData. Tanpa env variable pun aplikasi langsung berjalan penuh menggunakan Historical Dataset, Yahoo Finance (`GC=F`), Binance (`PAXG/USDT`), dan CSV Upload.

---

© 2026 **Sembada FX**. All Rights Reserved.
