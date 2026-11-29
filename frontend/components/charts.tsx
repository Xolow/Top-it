"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Category, Slice, Visit } from "../data/types";

const ink = "#5141d8";
const slate = "#747b90";
const axis = { fill: "#666b7d", fontSize: 12 };
const numberFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const currencyFormatter = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const rubleTick = (value: number) => `${numberFormatter.format(value)} ₽`;
const dateFormatter = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
export const money = (value: number | null | undefined) => value == null ? "—" : currencyFormatter.format(value);
export const date = (value: string | number) => dateFormatter.format(new Date(value));

export function TrendChart({ trend }: { trend: Slice["trend"] }) {
  return <div className="h-56 min-w-0 sm:h-60">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart data={trend} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="#e7e8f0" strokeDasharray="4 5" />
        <XAxis dataKey="day" tickFormatter={date} tick={axis} axisLine={false} tickLine={false} minTickGap={22} />
        <YAxis width={36} tickFormatter={(value) => numberFormatter.format(value)} tick={axis} axisLine={false} tickLine={false} domain={[0, "auto"]} />
        <Tooltip labelFormatter={(day) => `Неделя с ${date(String(day))}`} />
        <Area name="Активные VIP" dataKey="active" type="linear" stroke={slate} strokeWidth={2} fillOpacity={0} isAnimationActive={false} />
        <Area name="В зоне риска" dataKey="risk" type="linear" stroke={ink} strokeWidth={3} fill="#eeecff" isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>;
}

export function BasketChart({ categories }: { categories: Category[] }) {
  return <div className="h-56 min-w-0 sm:h-60">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart data={categories} layout="vertical" margin={{ right: 12 }}>
        <CartesianGrid horizontal={false} stroke="#e7e8f0" strokeDasharray="4 5" />
        <XAxis type="number" tickFormatter={rubleTick} tick={axis} tickLine={false} axisLine={false} />
        <YAxis dataKey="category" type="category" width={102} tick={axis} tickFormatter={(label) => label.length > 14 ? label.slice(0, 13) + "…" : label} axisLine={false} tickLine={false} />
        <Tooltip formatter={(v) => money(Number(v))} />
        <Bar dataKey="prior" name="Ранее, в среднем" fill="#969ab2" radius={[0, 5, 5, 0]} maxBarSize={10} isAnimationActive={false} />
        <Bar dataKey="last" name="Последняя покупка" fill={ink} radius={[0, 5, 5, 0]} maxBarSize={10} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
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
        <CartesianGrid vertical={false} stroke="#e7e8f0" />
        <XAxis dataKey="time" type="number" scale="time" domain={domain} tick={axis} tickFormatter={date} minTickGap={16} />
        <YAxis width={57} tickFormatter={rubleTick} tick={axis} axisLine={false} tickLine={false} />
        <Tooltip labelFormatter={(v) => date(Number(v))} formatter={(v) => money(Number(v))} />
        <Line name="Сумма чека" dataKey="value" stroke={ink} strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}
