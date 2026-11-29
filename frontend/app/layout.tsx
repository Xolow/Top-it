import type { Metadata } from "next";
import "@fontsource-variable/google-sans";
import "@fontsource-variable/unbounded";
import "./globals.css";
import "./insights.css";
import "./widgets.css";
import "./overview.css";
import "./leadership.css";
import "./pulse.css";

export const metadata: Metadata = {
  title: "DATA PULSE — RFM-аналитика",
  description: "Покупки, корзины и удержание VIP-домохозяйств",
};

const sidebarBootScript = `(function(){try{var saved=JSON.parse(localStorage.getItem("datapulse-sidebar")||"null");var width=288;if(saved&&typeof saved.width==="number"&&isFinite(saved.width))width=Math.min(440,Math.max(256,Math.round(saved.width)));var compact=!!(saved&&saved.closed===true);var style=document.createElement("style");style.id=compact?"sidebar-boot-compact":"sidebar-boot-open";style.textContent=".report-shell[data-sidebar=\\"boot\\"]{--sidebar-width:"+(compact?88:width)+"px}";document.head.appendChild(style);}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ru" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: sidebarBootScript }} /></head>
    <body className="min-h-screen bg-white font-['Google_Sans_Variable',sans-serif] text-[var(--report-ink)] antialiased">{children}</body>
  </html>;
}
