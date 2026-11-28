"use client";

import Link from "next/link";
import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Activity, ArrowUpRight, CalendarDays, ChevronDown, CircleHelp, LayoutGrid, Search, ShoppingBasket, Target, UsersRound } from "lucide-react";
import { BasketChart, TrendChart, VisitChart, date, money } from "./charts";
import type { Person, Slice } from "../data/types";

const risk = "VIP в зоне риска";
const tabs = [
  { key: "overview", label: "Обзор", icon: LayoutGrid, title: "Уходящие лидеры" },
  { key: "clients", label: "Клиенты", icon: UsersRound, title: "Домохозяйства" },
  { key: "baskets", label: "Корзины", icon: ShoppingBasket, title: "Состав корзины" },
  { key: "retention", label: "Удержание", icon: Target, title: "План удержания" },
];
const display = "font-['Unbounded_Variable',sans-serif] tracking-[-0.045em]";
const panel = "min-w-0 rounded-[26px] bg-white p-5 sm:p-7";
const control = "min-h-11 rounded-full bg-[#eeeff6] px-4 text-sm font-medium outline-offset-4 outline-indigo-600 hover:bg-indigo-50 focus-visible:outline-2";
const showDate = (day: string) => day.split("-").reverse().join(".");
const fmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

function Heading({ children }: { children: React.ReactNode }) {
  return <h2 className={`${display} text-base font-semibold sm:text-lg`}>{children}</h2>;
}

function Legend({ items }: { items: [string, string][] }) {
  return <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#555a70]">
    {items.map(([name, cls]) => <span key={name} className="inline-flex items-center gap-2"><span className={`size-2.5 rounded-full ${cls}`} />{name}</span>)}
  </div>;
}

export function Dashboard({ data, dates, initialSection, initialClient, published }: {
  data: Slice; dates: string[]; initialSection?: string; initialClient?: string; published: boolean;
}) {
  const tab = tabs.find(({ key }) => key === initialSection) ?? tabs[0];
  const riskList = data.people.filter(({ segment }) => segment === risk).sort((a, b) => b.total - a.total);
  const defaultClient = data.people.find(({ id }) => id === initialClient)
    ?? riskList.find(({ id }) => id === "387") ?? riskList[0] ?? data.people[0];
  const [selectedId, setSelectedId] = useState(defaultClient?.id);
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState(risk);
  const [actionKey, setActionKey] = useState("pause_followup");
  const reduced = useReducedMotion();
  const selected = data.people.find(({ id }) => id === selectedId);
  const detail = selected ? data.details[selected.id] : undefined;
  const categories = [...(detail?.categories ?? [])].sort((a, b) => Math.max(b.last, b.prior ?? 0) - Math.max(a.last, a.prior ?? 0));
  const action = data.actions.find(({ action_key }) => action_key === actionKey) ?? data.actions[0];
  const visible = data.people.filter((p) => (!segment || p.segment === segment) && p.id.includes(query.trim().replace(/^#/, "")))
    .sort((a, b) => b.total - a.total);

  function href(section: string, client = selectedId, day = data.day) {
    return "/?" + new URLSearchParams({ section, date: day, ...(client ? { client } : {}) });
  }

  function clientTable(rows: Person[], full = false) {
    if (!rows.length) return <p className="py-8 text-[#666b7d]">Домохозяйства по этим фильтрам не найдены.</p>;
    return <div tabIndex={0} aria-label="Таблица домохозяйств" className={`overflow-auto rounded-xl focus-visible:outline-2 focus-visible:outline-indigo-600 ${full ? "max-h-[430px]" : ""}`}>
      <table className="w-full min-w-[440px] text-left text-sm tabular-nums">
        <thead className="sticky top-0 bg-white text-[#666b7d]">
          <tr>{["Клиент", "Было чеков", "Стало", "Пауза", "Средний чек"].map(label => <th key={label} scope="col" className="px-3 py-3 font-medium">{label}</th>)}</tr>
        </thead>
        <tbody>{rows.map((p) => <tr key={p.id} className={p.id === selectedId ? "bg-[#eeecff]" : "odd:bg-[#f7f8fc]"}>
          <td className="px-3 py-2">
            {full ? <button className="min-h-9 font-semibold text-indigo-700 hover:underline" onClick={() => setSelectedId(p.id)} aria-pressed={p.id === selectedId}>#{p.id}</button>
              : <Link className="inline-flex min-h-9 items-center font-semibold text-indigo-700 hover:underline" href={href("clients", p.id)}>#{p.id}</Link>}
          </td>
          <td className="px-3">{p.base}</td><td className="px-3">{p.now}</td><td className="px-3">{p.pause} дн.</td><td className="whitespace-nowrap px-3">{money(p.avg)}</td>
        </tr>)}</tbody>
      </table>
    </div>;
  }

  return <>
    <header className="sticky top-0 z-20 bg-[#f6f7fa]/90 backdrop-blur-xl">
      <div className="mx-auto grid max-w-[1440px] grid-cols-[1fr_auto] items-center gap-3 px-4 py-3 sm:px-7 lg:grid-cols-[1fr_auto_1fr]">
        <Link href={href("overview")} className={`${display} inline-flex w-fit items-center gap-2 text-xl font-bold text-[#211e3b]`}>
          <span className="grid size-9 place-items-center rounded-xl bg-[#463ad4] text-white"><Activity size={19} /></span> срез
        </Link>
        <nav aria-label="Разделы аналитики" className="order-3 col-span-2 grid grid-cols-4 gap-1 rounded-full bg-[#ebeaf4]/85 p-1 backdrop-blur-xl lg:order-none lg:col-span-1">
          {tabs.map(({ key, icon: Icon, label }) => <Link key={key} href={href(key)} aria-current={tab.key === key ? "page" : undefined}
            className={`flex min-h-10 items-center justify-center gap-2 rounded-full px-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-indigo-600 sm:px-4 sm:text-sm ${tab.key === key ? "bg-white text-indigo-700" : "text-[#505369] hover:bg-white/65"}`}>
            <Icon size={16} aria-hidden className="hidden sm:block" />{label}
          </Link>)}
        </nav>
        <div className="relative flex items-center justify-self-end"><CalendarDays size={16} aria-hidden className="pointer-events-none absolute left-3 text-indigo-700" />
          <select aria-label="Дата среза" value={data.day} className={`${control} appearance-none pl-9 pr-8`}
            onChange={(event) => { window.location.assign(href(tab.key, selectedId, event.target.value)); }}>
            {dates.map(day => <option key={day} value={day}>{showDate(day)}</option>)}
          </select><ChevronDown size={14} aria-hidden className="pointer-events-none absolute right-3" />
        </div>
      </div>
    </header>
    <motion.main key={tab.key} initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : 0.18 }}
      className="mx-auto max-w-[1440px] space-y-5 px-4 pt-6 pb-10 sm:px-7 sm:pt-9">
      <div className="flex flex-wrap items-end justify-between gap-3 pb-1">
        <div><p className="mb-2 text-sm font-semibold text-indigo-700">RFM-аналитика</p>
          <h1 className={`${display} text-[clamp(1.58rem,4vw,3rem)] font-bold leading-tight`}>{tab.title}</h1>
        </div>
        <p className="text-sm text-[#595d72]">{data.source} · {published ? "Публикация ClickHouse" : "Локальный срез"}</p>
      </div>

      {tab.key === "overview" && <>
        <div className="grid gap-3 sm:grid-cols-3">
          {[[fmt.format(data.people.length), "VIP-домохозяйств"], [fmt.format(riskList.length), "В зоне риска"], [data.people.length ? fmt.format(100 * riskList.length / data.people.length) + "%" : "—", "Доля VIP в зоне риска"]].map(([value, label], index) =>
            <div key={label} className={`rounded-[24px] px-6 py-5 ${index === 1 ? "bg-[#e9e5ff] text-[#3524a5]" : "bg-white"}`}>
              <p className="text-sm font-medium">{label}</p><p className={`mt-2 ${display} text-[clamp(1.7rem,4vw,2.65rem)] font-semibold leading-none tabular-nums`}>{value}</p>
            </div>)}
        </div>
        <div className="grid gap-5 xl:grid-cols-[1.55fr_1fr]">
          <section className={panel}><Heading>Частота покупок</Heading><p className="mt-1 mb-4 text-sm text-[#666b7d]">Чеков на домохозяйство за неделю</p>
            <TrendChart trend={data.trend} /><Legend items={[["Активные VIP", "bg-[#747b90]"], ["В зоне риска", "bg-[#463ad4]"]]} /></section>
          <section className={panel}><Heading>Изменение корзины</Heading><p className="mt-1 mb-3 text-sm text-[#666b7d]">{selected ? `Домохозяйство #${selected.id} · расходы по категориям, USD` : "Расходы по категориям, USD"}</p>
            {categories.length ? <BasketChart categories={categories.slice(0, 5)} /> : <p className="my-8 text-[#666b7d]">Категории отсутствуют в срезе.</p>}
            <Legend items={[["Предыдущие, в среднем", "bg-[#a6aab9]"], ["Последний чек", "bg-[#463ad4]"]]} /></section>
        </div>
        <section className={panel}><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><Heading>Клиенты в зоне риска</Heading>
          <Link href={href("clients")} className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 hover:underline">Открыть список <ArrowUpRight size={15} /></Link></div>
          {clientTable(riskList.slice(0, 6))}</section>
      </>}

      {tab.key === "clients" && <div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
        <section className={panel}><Heading>Клиенты</Heading>
          <div className="my-5 flex flex-wrap gap-2">
            <label className="flex min-h-11 min-w-48 flex-1 items-center gap-2 rounded-full bg-[#eeeff6] px-4 focus-within:outline-2 focus-within:outline-indigo-600">
              <Search size={16} aria-hidden /><span className="sr-only">Найти клиента по ID</span>
              <input value={query} onChange={e => setQuery(e.target.value)} className="w-full outline-none" placeholder="Найти клиента по ID" />
            </label>
            <select aria-label="Сегмент" className={control} value={segment} onChange={e => setSegment(e.target.value)}>
              {["", risk, "Активные VIP", "VIP: мало истории"].map(s => <option key={s} value={s}>{s || "Все VIP"}</option>)}
            </select>
          </div>
          {clientTable(visible, true)}
        </section>
        <section className={panel}>
          {selected ? <><Heading>Домохозяйство #{selected.id}</Heading>
            <p className="mt-2 text-sm font-medium text-indigo-700">{selected.reason || selected.segment}</p>
            <dl className="my-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[["Пауза", `${selected.pause} дн.`], ["Обычный интервал", selected.interval == null ? "—" : `${fmt.format(selected.interval)} дн.`], ["Чеки за два окна", selected.base + selected.now], ["Траты за два окна", money(selected.total)], ["Средний чек", money(selected.avg)]].map(([label, value]) =>
                <div key={label} className="rounded-2xl bg-[#f3f3fa] p-3"><dt className="text-xs text-[#595d72]">{label}</dt><dd className="mt-2 text-lg font-semibold tabular-nums">{value}</dd></div>)}
            </dl>
            <h3 className="mb-3 font-semibold">Последние покупки · USD</h3>
            {detail?.visits.length ? <VisitChart visits={detail.visits} /> : <p className="my-6 text-[#666b7d]">История покупок отсутствует.</p>}
            <Link href={href("baskets")} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 hover:underline">Посмотреть корзину <ArrowUpRight size={15} /></Link>
          </> : <p>В срезе нет VIP-домохозяйств.</p>}
        </section>
      </div>}

      {tab.key === "baskets" && <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-3"><Heading>Расходы по категориям</Heading>
            <select aria-label="Домохозяйство" value={selectedId ?? ""} onChange={e => setSelectedId(e.target.value)} className={control}>
              {data.people.map(p => <option key={p.id} value={p.id}>#{p.id}</option>)}
            </select></div>
          <p className="mt-2 mb-4 text-sm text-[#666b7d]">Последняя покупка и среднее по предыдущим пяти, USD</p>
          {categories.length ? <><BasketChart categories={categories.slice(0, 7)} />
            <Legend items={[["Предыдущие, в среднем", "bg-[#a6aab9]"], ["Последний чек", "bg-[#463ad4]"]]} />
            <ul className="mt-6 space-y-2">{categories.map(c => <li key={c.category} className="flex flex-wrap justify-between gap-2 rounded-xl bg-[#f6f7fa] px-3 py-2 text-sm"><span>{c.category}</span><span className="tabular-nums">{money(c.prior)} → {money(c.last)}</span></li>)}</ul></>
            : <p className="my-8 text-[#666b7d]">Нет данных по категориям.</p>}
        </section>
        <section className={panel}><Heading>Последние чеки</Heading>
          <ul className="mt-5 space-y-2">{detail?.visits.map(v => <li key={v.receipt} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f6f7fa] px-4 py-3">
            <div><p className="font-medium">{date(v.day)}</p><p className="text-xs text-[#666b7d]">Чек №{v.receipt}</p></div><span className="font-semibold tabular-nums">{money(v.value)}</span>
          </li>)}</ul>
          {!detail?.visits.length && <p className="mt-5 text-[#666b7d]">Чеков для выбранного домохозяйства нет.</p>}
        </section>
      </div>}

      {tab.key === "retention" && <div className="grid gap-5 xl:grid-cols-[1fr_1.3fr]">
        <section className={panel}><Heading>Действия для проверки</Heading>
          <div className="mt-5 grid gap-3">{data.actions.map(a => <button key={a.action_key} type="button" aria-pressed={a.action_key === action?.action_key}
            onClick={() => setActionKey(a.action_key)} className={`rounded-2xl px-4 py-4 text-left text-sm font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-indigo-600 ${action?.action_key === a.action_key ? "bg-[#e9e5ff] text-indigo-800" : "bg-[#f6f7fa] hover:bg-indigo-50"}`}>{a.intervention}</button>)}</div>
          {!data.actions.length && <p className="mt-5 text-[#666b7d]">Действия отсутствуют в публикации.</p>}
        </section>
        {action && <section className={panel}><Heading>Дизайн эксперимента</Heading>
          <dl className="mt-5 space-y-4">{[["Аудитория", action.target_group], ["Наблюдение", data.evidence[action.evidence_key] ?? "Для этого действия наблюдение доступно в полной публикации ClickHouse."], ["Метрика успеха", action.success_metric], ["Как измерять", action.measurement]].map(([label, value]) =>
            <div key={label} className="rounded-2xl bg-[#f6f7fa] p-4"><dt className="mb-1 text-sm font-semibold text-indigo-700">{label}</dt><dd className="leading-relaxed">{value}</dd></div>)}</dl>
        </section>}
      </div>}
      <footer className="flex items-center gap-2 px-1 pt-1 text-sm text-[#666b7d]"><CircleHelp size={16} aria-hidden /> Единица анализа — домохозяйство. Валюта — USD.</footer>
    </motion.main>
  </>;
}
