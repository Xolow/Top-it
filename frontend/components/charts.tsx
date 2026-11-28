"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Category, Slice, Visit } from "../data/types";

const ink = "#463ad4";
const slate = "#747b90";
const axis = { fill: "#666b7d", fontSize: 12 };
export const money = (value: number | null) => value == null ? "—" :
  new Intl.NumberFormat("ru-RU", { style: "currency", currency: "USD", currencyDisplay: "code" }).format(value);
export const date = (value: string) => new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(value));

export function TrendChart({ trend }: { trend: Slice["trend"] }) {
  return <div className="h-64 min-w-0 sm:h-72">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart data={trend} margin={{ top: 10, right: 12, bottom: 0, left: -19 }}>
        <CartesianGrid vertical={false} stroke="#e7e8f0" strokeDasharray="4 5" />
        <XAxis dataKey="day" tickFormatter={date} tick={axis} axisLine={false} tickLine={false} minTickGap={22} />
        <YAxis tick={axis} axisLine={false} tickLine={false} domain={[0, "auto"]} />
        <Tooltip labelFormatter={(day) => `Неделя с ${date(String(day))}`} />
        <Area name="Активные VIP" dataKey="active" type="linear" stroke={slate} strokeWidth={2} fillOpacity={0} isAnimationActive={false} />
        <Area name="В зоне риска" dataKey="risk" type="linear" stroke={ink} strokeWidth={3} fill="#eeecff" isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>;
}

export function BasketChart({ categories }: { categories: Category[] }) {
  return <div className="h-72 min-w-0">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart data={categories} layout="vertical" margin={{ right: 12 }}>
        <CartesianGrid horizontal={false} stroke="#e7e8f0" strokeDasharray="4 5" />
        <XAxis type="number" tick={axis} tickLine={false} axisLine={false} />
        <YAxis dataKey="category" type="category" width={100} tick={axis} tickFormatter={(label) => label.length > 14 ? label.slice(0, 13) + "…" : label} axisLine={false} tickLine={false} />
        <Tooltip formatter={(v) => money(Number(v))} />
        <Bar dataKey="prior" name="Ранее, в среднем" fill="#a6aab9" radius={[0, 5, 5, 0]} maxBarSize={10} isAnimationActive={false} />
        <Bar dataKey="last" name="Последняя покупка" fill={ink} radius={[0, 5, 5, 0]} maxBarSize={10} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

export function VisitChart({ visits }: { visits: Visit[] }) {
  const points = [...visits].reverse().map((v) => ({ ...v, time: Date.parse(v.day) }));
  return <div className="h-44 min-w-0">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <LineChart data={points} margin={{ top: 10, left: -15, right: 15 }}>
        <CartesianGrid vertical={false} stroke="#e7e8f0" />
        <XAxis dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]} tick={axis} tickFormatter={(v) => date(new Date(v).toISOString())} />
        <YAxis tick={axis} />
        <Tooltip labelFormatter={(v) => date(new Date(Number(v)).toISOString())} formatter={(v) => money(Number(v))} />
        <Line name="Сумма чека" dataKey="value" stroke={ink} strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}
