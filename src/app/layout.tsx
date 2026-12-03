import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Sembada FX · XAUUSD Institutional SMC Chart & Strategy Tester",
  description:
    "Sembada FX Full Institutional Smart Money Concepts (SMC) Chart, Multi-Timeframe Overlay, Bar-by-Bar Replay & Strategy Tester for XAUUSD.",
  applicationName: "Sembada FX SMC Chart",
  authors: [{ name: "Sembada FX" }],
  creator: "Sembada FX",
  publisher: "Sembada FX",
  icons: {
    icon: "/sembada-fx-icon.png",
    apple: "/sembada-fx-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={`dark ${inter.variable} ${mono.variable}`}>
      <body className="font-sans bg-obsidian-950 text-slate-200 selection:bg-gold-500/30 selection:text-gold-400">
        {children}
      </body>
    </html>
  );
}
