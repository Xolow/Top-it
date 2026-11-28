import type { Metadata } from "next";
import "@fontsource-variable/google-sans";
import "@fontsource-variable/unbounded";
import "./globals.css";
import "./insights.css";
import "./widgets.css";
import "./overview.css";
import "./leadership.css";

export const metadata: Metadata = {
  title: "DATA PULSE — RFM-аналитика",
  description: "Покупки, корзины и удержание VIP-домохозяйств",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ru"><body className="min-h-screen bg-white font-['Google_Sans_Variable',sans-serif] text-[#181923] antialiased">{children}</body></html>;
}
