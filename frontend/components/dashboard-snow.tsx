"use client";

import { Snowflake } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

const SNOW_PREFERENCE = "datapulse-overview-snow";

function makeParticles() {
  const columns = 20;
  // Spread the initial positions without changing them between server and browser.
  let seed = 3883764401;
  const variation = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  return Array.from({ length: columns * 2 }, (_, index) => {
    const depth = variation();
    const duration = Math.round(16 + (1 - depth) * 10 + variation() * 7);
    const drift = Math.round((variation() - .5) * 130);
    const sway = Math.round((variation() - .5) * 88);
    const position = index < columns
      ? (index + variation()) / columns
      : variation();
    return {
      left: `${(2 + position * 94).toFixed(1)}%`,
      opacity: (44 + Math.round(depth * 32)) / 100,
      "--snow-size": `${3 + Math.round(depth * 2)}px`,
      "--snow-drift": `${drift}px`,
      "--snow-sway": `${sway}px`,
      "--snow-duration": `${duration}s`,
      "--snow-delay": `${(-duration * variation()).toFixed(2)}s`,
    } as CSSProperties;
  });
}

const particles = makeParticles();

export function DashboardSnow() {
  const [enabled, setEnabled] = useState(false);
  const [motionAllowed, setMotionAllowed] = useState(false);
  const [pageVisible, setPageVisible] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setMotionAllowed(!motion.matches);
    const updateVisibility = () => setPageVisible(document.visibilityState === "visible");
    updateMotion();
    updateVisibility();
    let preference = true;
    try { preference = localStorage.getItem(SNOW_PREFERENCE) !== "off"; } catch { /* Use the default. */ }
    setEnabled(preference);
    motion.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  const active = motionAllowed && enabled;
  function toggle() {
    const next = !enabled;
    setEnabled(next);
    try { localStorage.setItem(SNOW_PREFERENCE, next ? "on" : "off"); } catch { /* Keep the current choice in memory. */ }
  }

  return <>
    <button type="button" className="widget-board-action overview-snow-toggle" aria-label="Снег"
      aria-pressed={active} disabled={!motionAllowed}
      title={motionAllowed ? active ? "Выключить снег" : "Включить снег" : "Снег отключён настройкой уменьшения движения"}
      onClick={toggle}>
      <Snowflake size={19} aria-hidden="true" />
    </button>
    {active && pageVisible && <div className="overview-snow" aria-hidden="true">
      {particles.map((style, index) => <span className="overview-snow-particle" key={index} style={style} />)}
    </div>}
  </>;
}
