"use client";

import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Category, Slice, Visit } from "../data/types";

const ink = "var(--report-accent)";
const slate = "var(--chart-comparison)";
const axis = { fill: "var(--report-muted)", fontSize: 12 };
const numberFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const currencyFormatter = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const rubleTick = (value: number) => `${numberFormatter.format(value)} ₽`;
const dateFormatter = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
export const money = (value: number | null | undefined) => value == null ? "—" : currencyFormatter.format(value);
export const date = (value: string | number) => dateFormatter.format(new Date(value));
const grid = { stroke: "var(--report-border)", vertical: false as const };
const tipShell = { border: "none", background: "transparent", boxShadow: "none", padding: 0 };

function wrapLabel(label: string, max = 22) {
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length <= 2) return lines;
  const rest = lines.slice(1).join(" ");
  return [lines[0], rest.length > max ? `${rest.slice(0, max - 1).trimEnd()}…` : rest];
}

function CategoryTick({ x = 0, y = 0, payload }: { x?: number | string; y?: number | string; payload?: { value?: string } }) {
  const lines = wrapLabel(String(payload?.value ?? ""));
  return <text x={x} y={y} textAnchor="end" fill="var(--report-muted)" fontSize={12}>
    {lines.map((line, index) => <tspan key={index} x={Number(x) - 8} dy={index === 0 ? (lines.length === 1 ? 4 : -4) : 14}>{line}</tspan>)}
  </text>;
}

function ChartTip({ active, payload, label, formatLabel }: {
  active?: boolean;
  payload?: { name?: string; value?: number | string; color?: string }[];
  label?: string | number;
  formatLabel?: (label: string | number | undefined) => string;
}) {
  if (!active || !payload?.length) return null;
  const title = formatLabel ? formatLabel(label) : label == null ? "" : String(label);
  return <div className="chart-tooltip">
    {title ? <p className="chart-tooltip-label">{title}</p> : null}
    {payload.map(item => <p key={`${item.name}-${item.value}`}>
      <i style={{ background: item.color }} /><span>{item.name}</span><strong>{money(Number(item.value))}</strong>
    </p>)}
  </div>;
}

export function TrendChart({ trend }: { trend: Slice["trend"] }) {
  return <div className="h-56 min-w-0 sm:h-60">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart data={trend} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid {...grid} />
        <XAxis dataKey="day" tickFormatter={date} tick={axis} axisLine={false} tickLine={false} minTickGap={22} />
        <YAxis width={36} tickFormatter={(value) => numberFormatter.format(value)} tick={axis} axisLine={false} tickLine={false} domain={[0, "auto"]} />
        <Tooltip content={<ChartTip formatLabel={day => `Неделя с ${date(String(day ?? ""))}`} />} wrapperStyle={tipShell} cursor={{ stroke: "var(--report-border)" }} />
        <Area name="Активные VIP" dataKey="active" type="linear" stroke={slate} strokeWidth={2} fillOpacity={0} isAnimationActive={false} />
        <Area name="В зоне риска" dataKey="risk" type="linear" stroke={ink} strokeWidth={3} fill="var(--report-accent-soft)" isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>;
}

export function BasketChart({ categories }: { categories: Category[] }) {
  const [detailsElement, setDetailsElement] = useState<HTMLDivElement | null>(null);
  return <div className="min-w-0">
    <div style={{ height: Math.max(240, categories.length * 48) }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={categories} layout="vertical" margin={{ top: 4, right: 8, bottom: 0, left: 4 }} barGap={3} barCategoryGap={14}>
          <CartesianGrid horizontal={false} stroke="var(--report-border)" />
          <XAxis type="number" tickFormatter={rubleTick} tick={axis} tickLine={false} axisLine={false} tickCount={4} />
          <YAxis dataKey="category" type="category" width={168} interval={0} tick={CategoryTick} axisLine={false} tickLine={false} />
          {detailsElement && <Tooltip portal={detailsElement} defaultIndex={0} filterNull={false} cursor={{ fill: "var(--report-tint)" }} content={({ active, payload }) => {
            const category = payload?.[0]?.payload as Category | undefined;
            if (!active || !category) return null;
            return <div className="basket-chart-details-content">
              <strong>{category.category}</strong>
              <span><i style={{ background: "var(--chart-baseline)" }} />Ранее, в среднем: <b>{money(category.prior)}</b></span>
              <span><i style={{ background: ink }} />Последний чек: <b>{money(category.last)}</b></span>
            </div>;
          }} />}
          <Bar dataKey="prior" name="Ранее, в среднем" fill="var(--chart-baseline)" maxBarSize={8} isAnimationActive={false} />
          <Bar dataKey="last" name="Последний чек" fill={ink} maxBarSize={8} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
    <div className="basket-chart-details" ref={setDetailsElement} role="group" aria-label="Суммы выбранной категории" aria-live="polite" />
  </div>;
}

export function VisitChart({ visits }: { visits: Visit[] }) {
  const points = visits.map(v => ({ ...v, time: Date.parse(v.day) })).sort((a, b) => a.time - b.time);
  const first = points[0]?.time ?? 0;
  const last = points.at(-1)?.time ?? first;
  const domain = first === last ? [first - 86400000, last + 86400000] : [first, last];
  return <div className="h-44 min-w-0">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <LineChart data={points} margin={{ top: 10, left: 0, right: 12 }}>
        <CartesianGrid {...grid} />
        <XAxis dataKey="time" type="number" scale="time" domain={domain} tick={axis} tickFormatter={date} minTickGap={16} axisLine={false} tickLine={false} />
        <YAxis width={64} tickFormatter={rubleTick} tick={axis} axisLine={false} tickLine={false} />
        <Tooltip content={<ChartTip formatLabel={value => date(Number(value))} />} wrapperStyle={tipShell} cursor={{ stroke: "var(--report-border)" }} />
        <Line name="Сумма чека" dataKey="value" stroke={ink} strokeWidth={2} dot={{ r: 3.5, strokeWidth: 0, fill: ink }} activeDot={{ r: 5, strokeWidth: 0, fill: ink }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}
