"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  ArrowRight, ArrowUpRight, BriefcaseBusiness, ChartNoAxesCombined, ChevronDown, CircleAlert, CircleHelp,
  ListChecks, Search, Target, TrendingDown, UsersRound, X, type LucideIcon,
} from "lucide-react";
import { DataPulseLogo } from "./data-pulse-logo";
import { BasketChart, TrendChart, VisitChart, date, money } from "./charts";
import { ComparisonInsights, HistoricalValidation, PrioritiesPanel, revenueFactors } from "./insights";
import { LeadershipPanel } from "./leadership";
import { LeadershipFilters } from "./leadership-filters";
import { WidgetBoard, type OverviewWidget } from "./widget-board";
import type { BuyerEvidence } from "../data/analytics";
import type { InsightsFilters, InsightsHref, LeadershipReport, OverviewReport, PriorityRow, ValidationRow } from "../data/insights-types";
import type { BasketLine, Category, DashboardSlice, Detail, MonthComparison, Person, SegmentSummary } from "../data/types";

const RISK = "VIP в зоне риска";
const ACTIVE = "Активные VIP";
const SHORT = "VIP: мало истории";
const tabs: { key: string; label: string; icon?: LucideIcon; title: string; description: string }[] = [
  { key: "overview", label: "Обзор", title: "Уходящие лидеры", description: "Изменения в покупках VIP-домохозяйств" },
  { key: "clients", label: "Клиенты", title: "Домохозяйства", description: "Реестр VIP, сигналы риска и история покупок" },
  { key: "baskets", label: "Корзины", title: "Состав корзины", description: "Последний чек в сравнении с предыдущими покупками" },
  { key: "validation", label: "Проверка риска", icon: ChartNoAxesCombined, title: "Проверка риска", description: "Как отбор сработал на следующих покупках" },
  { key: "priorities", label: "Приоритеты", icon: ListChecks, title: "Приоритеты", description: "Покупатели для углублённого анализа" },
  { key: "retention", label: "Удержание", title: "План удержания", description: "Сопоставимые группы и эксперименты для проверки гипотез" },
  { key: "leadership", label: "Сводка", icon: BriefcaseBusiness, title: "Сводка руководителя", description: "Изменения продаж и точки для проверки" },
];
const sortOptions = [
  { key: "spend", label: "Траты по убыванию", compare: (a: Person, b: Person) => b.total - a.total },
  { key: "pause", label: "Пауза по убыванию", compare: (a: Person, b: Person) => b.pause - a.pause },
  { key: "frequency", label: "Снижение частоты", compare: (a: Person, b: Person) => (b.base - b.now) - (a.base - a.now) },
  { key: "id", label: "ID по возрастанию", compare: (a: Person, b: Person) => a.id.localeCompare(b.id, "ru", { numeric: true }) },
  { key: "avg", label: "Средний чек по убыванию", compare: (a: Person, b: Person) => (b.avg ?? 0) - (a.avg ?? 0) },
];
const fmtRate = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 8 });
const SIDEBAR_KEY = "datapulse-sidebar";
const SIDEBAR_MIN = 256;
const SIDEBAR_MAX = 440;
const SIDEBAR_DEFAULT = 288;
const SIDEBAR_COLLAPSE = SIDEBAR_MIN - 40;
const SIDEBAR_COMPACT = 88;
const SIDEBAR_HYSTERESIS = 12;
const clampSidebar = (width: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)));
const previewWidth = (width: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_COMPACT, Math.round(width)));
type SidebarDrag = {
  handle: HTMLDivElement;
  pointerId: number;
  startX: number;
  startWidth: number;
  startCompact: boolean;
  compact: boolean;
  nextWidth: number;
  frame: number;
};
const fmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const quantityFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const quantity = (value: number | null | undefined) => value == null ? "—" : quantityFormatter.format(value);
const showDate = (day: string) => day.split("-").reverse().join(".");
const month = (day: string) => new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).replace(" г.", "");
const previousDay = (day: string) => { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() - 1); return date.toISOString().slice(0, 10); };
const percent = (value: number | null | undefined) => value == null ? "—" : fmt.format(value) + "%";
const changeFormatter = new Intl.NumberFormat("ru-RU", { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const changePercent = (value: number | null) => value == null ? "—" : changeFormatter.format(value) + "%";
const signedMoney = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
const days = (value: number | null | undefined) => value == null ? "—" : fmt.format(value) + " дн.";
const isNegative = (p: Person) => p.now < p.base;
const buyerText = (value: string) => value
  .replaceAll("распределённое домохозяйство", "распределённого покупателя")
  .replaceAll("подходящие домохозяйства", "подходящих покупателей")
  .replaceAll("домохозяйств", "покупателей")
  .replaceAll("домохозяйства", "покупателей");

function MonthMenu({ label, value, options, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const labelId = `${menuId}-label`;
  const valueId = `${menuId}-value`;
  const listId = `${menuId}-list`;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const selectedIndex = options.findIndex(option => option.value === value);
  const current = options[selectedIndex]?.label ?? "";

  function focusOption(index: number) {
    const scrollArea = list.current;
    const buttons = scrollArea?.querySelectorAll<HTMLButtonElement>('button[role="option"]');
    const option = buttons?.[index];
    if (!scrollArea || !option) return;
    option.focus({ preventScroll: true });
    const bounds = scrollArea.getBoundingClientRect();
    const item = option.getBoundingClientRect();
    if (item.top < bounds.top + 4) scrollArea.scrollTop += item.top - bounds.top - 4;
    else if (item.bottom > bounds.bottom - 4) scrollArea.scrollTop += item.bottom - bounds.bottom + 4;
  }

  useLayoutEffect(() => {
    if (open) focusOption(Math.max(0, selectedIndex));
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  function dismiss() {
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      dismiss();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if (!open && event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]') ?? [])];
    const index = buttons.findIndex(option => option === document.activeElement);
    if (event.key === "Home") focusOption(0);
    else if (event.key === "End") focusOption(buttons.length - 1);
    else focusOption(Math.min(buttons.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1))));
  }

  return <div className="month-menu" ref={root} onKeyDown={onKeyDown}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <span id={labelId} className="month-menu-label">{label}</span>
    <button ref={trigger} type="button" className="month-menu-button" aria-haspopup="listbox"
      aria-labelledby={`${labelId} ${valueId}`}
      aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(isOpen => !isOpen)}>
      <span id={valueId}>{current}</span><ChevronDown size={15} aria-hidden />
    </button>
    {open && <div className="month-menu-frame">
      <ul ref={list} id={listId} className="month-menu-list" role="listbox" aria-label={label}>
        {options.map(option => <li key={option.value} role="presentation">
          <button type="button" role="option" tabIndex={-1} aria-selected={option.value === value}
            onClick={() => { dismiss(); if (option.value !== value) onChange(option.value); }}>{option.label}</button>
        </li>)}
      </ul>
    </div>}
  </div>;
}

function State({ title, children, alert = false }: { title: string; children?: ReactNode; alert?: boolean }) {
  return <div className={`report-state${alert ? " report-state-alert" : ""}`} role={alert ? "alert" : undefined}>
    {alert ? <CircleAlert size={18} aria-hidden /> : <Search size={18} aria-hidden />}
    <div><strong>{title}</strong>{children && <div className="state-body">{children}</div>}</div>
  </div>;
}

function Segment({ segment }: { segment: string }) {
  return <span className={`segment-label ${segment === RISK ? "segment-risk" : segment === ACTIVE ? "segment-active" : ""}`}>
    <span aria-hidden />{segment === RISK ? "В зоне риска" : segment === ACTIVE ? "Активные VIP" : segment === SHORT ? "Мало истории" : segment}
  </span>;
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="panel-heading"><h2>{title}</h2>{children && <p>{children}</p>}</div>;
}

function Legend({ items }: { items: [string, string][] }) {
  return <div className="report-legend">
    {items.map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}
  </div>;
}

function RecentVisits({ visits }: { visits: Detail["visits"] }) {
  if (!visits.length) return <State title="Чеков в срезе нет" />;
  return <ul className="visit-list">
    {visits.map(v => <li key={v.receipt}>
      <div><strong>{date(v.day)}</strong><span>Чек №{v.receipt}</span></div>
      <div><strong>{money(v.value)}</strong>{v.gap_days != null && <span>Через {days(v.gap_days)} после прошлого</span>}</div>
    </li>)}
  </ul>;
}

function BasketSignals({ category }: { category: Category }) {
  return <span className="basket-signals">
    {!!category.missing_last_two && <span>Нет в двух последних</span>}
    {!!category.stock_up && <span>Крупная закупка</span>}
  </span>;
}

type FocusTarget = "heading" | "detail" | "";
type Navigate = (path: string, target?: FocusTarget, section?: string) => void;

function ReportLink({ to, navigate, children, target = "", className, current, section }: {
  to: string; navigate: Navigate; children: ReactNode; target?: FocusTarget; className?: string; current?: boolean; section?: string;
}) {
  return <Link href={to} className={className} data-section={section} aria-current={current ? "page" : undefined} scroll={false} prefetch={target === "detail" ? false : undefined}
    onNavigate={event => { event.preventDefault(); navigate(to, target, section); }}>{children}</Link>;
}

function ClientTable({ rows, selectedId, navigate, clientHref, overview = false, isClient = false, isPerson = false }: {
  rows: Person[]; selectedId?: string; navigate: Navigate; clientHref: (id: string) => string; overview?: boolean; isClient?: boolean; isPerson?: boolean;
}) {
  const label = overview ? (isPerson ? "Таблица RFM покупателей в зоне риска" : "Таблица RFM клиентов в зоне риска") : isPerson ? "Таблица RFM покупателей" : isClient ? "Таблица RFM клиентов" : "Таблица RFM домохозяйств";
  return <ScrollableTable label={label}>
    <table className="client-table rfm-table" aria-label={label}>
      <thead><tr>
        <th scope="col">ID и сегмент</th><th scope="col">R · Пауза</th><th scope="col">F · Чеки</th>
        <th scope="col">M · Траты</th><th scope="col">Средний чек</th><th scope="col">Причины риска</th>
      </tr></thead>
      <tbody>{rows.map(p => <tr key={p.id} data-selected={p.id === selectedId || undefined}>
        <th scope="row"><ReportLink navigate={navigate} to={clientHref(p.id)} className="client-id" target="detail"
          current={!overview && p.id === selectedId}>#{p.id}</ReportLink><Segment segment={p.segment} /></th>
        <td>{days(p.pause)}</td>
        <td><span className="rfm-count">{fmt.format(p.frequency ?? p.base + p.now)}</span>
          <span className={`rfm-window${isNegative(p) ? " trend-down" : ""}`}><span className="sr-only">Базовое окно </span>
            {p.base} <span className="table-arrow" aria-hidden>→</span><span className="sr-only">, текущее окно </span> {p.now}
          </span></td>
        <td>{money(p.total)}</td><td>{money(p.avg)}</td><td className="rfm-reasons">{p.reason || "—"}</td>
      </tr>)}</tbody>
    </table>
  </ScrollableTable>;
}

function ScrollableTable({ label, children }: { label: string; children: ReactNode }) {
  return <div className="client-table-wrap" role="region" tabIndex={0} aria-label={label}>
    {children}
  </div>;
}

function SegmentComparison({ segments, isClient, isPerson }: { segments: SegmentSummary[]; isClient: boolean; isPerson: boolean }) {
  return <section className="report-panel segment-comparison">
    <Heading title="Сравнение сегментов">Покупки, траты и средний чек за период RFM. Суммы в рублях.</Heading>
    <ScrollableTable label="Сравнение сегментов RFM">
      <table className="client-table segment-table" aria-label="Показатели сегментов RFM">
        <thead><tr>
          <th scope="col">Сегмент</th><th scope="col">{isPerson ? "Покупатели" : isClient ? "Клиенты" : "Домохозяйства"}</th><th scope="col">Чеки</th>
          <th scope="col">Траты</th><th scope="col">Средний чек</th>
        </tr></thead>
        <tbody>{segments.map(s => <tr key={s.segment} data-risk={s.segment === RISK || undefined}>
          <th scope="row"><Segment segment={s.segment} /></th>
          <td>{fmt.format(s.households)}</td><td>{fmt.format(s.purchases)}</td>
          <td>{money(s.monetary)}</td><td>{money(s.average_check)}</td>
        </tr>)}</tbody>
      </table>
    </ScrollableTable>
  </section>;
}


function MonthComparisonPanel({ comparison: c, isClient, isPerson, report }: {
  comparison: OverviewReport["comparison"]; isClient: boolean; isPerson: boolean; report?: OverviewReport;
}) {
  const unit = isPerson ? "Покупатели" : isClient ? "Клиенты" : "Домохозяйства";
  const rows: [string, string, string][] = [
    [unit, fmt.format(c.baseline.households), fmt.format(c.current.households)],
    ["Чеки", fmt.format(c.baseline.purchases), fmt.format(c.current.purchases)],
    ["Сумма продаж", money(c.baseline.sales), money(c.current.sales)],
    ["Средний чек", money(c.baseline.average_check), money(c.current.average_check)],
  ];
  if (report) {
    const { baseline, current } = report.summary;
    rows.push(
      ["Выручка в день", money(baseline.salesPerDay), money(current.salesPerDay)],
      ["Чеков в день", fmt.format(baseline.purchasesPerDay), fmt.format(current.purchasesPerDay)]);
  }
  return <section className="report-panel">
    <Heading title="Сравнение месяцев">
      Покупки по всей сети за каждый месяц.
      {" "}{showDate(c.baseline_start)}–{showDate(previousDay(c.current_start))} и {showDate(c.current_start)}–{showDate(previousDay(c.cutoff))}.
    </Heading>
    <ScrollableTable label="Сравнение календарных месяцев">
      <table className="client-table segment-table" aria-label="Сравнение календарных месяцев">
        <thead><tr><th scope="col">Показатель</th><th scope="col">{month(c.baseline_start)}</th><th scope="col">{month(c.current_start)}</th></tr></thead>
        <tbody>{rows.map(([label, baseline, current]) => <tr key={label}><th scope="row">{label}</th><td>{baseline}</td><td>{current}</td></tr>)}</tbody>
      </table>
    </ScrollableTable>
  </section>;
}

function BuyerIdField({ label, id, onPick }: { label: string; id?: string; onPick: (id: string) => void }) {
  const inputId = useId();
  const [value, setValue] = useState(id ? `#${id}` : "");
  const buyerId = value.trim().replace(/^#\s*/, "");
  return (
    <form className="report-field report-buyer-id" onSubmit={event => {
      event.preventDefault();
      if (buyerId) onPick(buyerId);
    }}>
      <label htmlFor={inputId}>{label}</label>
      <div className="report-buyer-id-controls">
        <input id={inputId} type="text" value={value} onChange={event => setValue(event.target.value)}
          onFocus={event => event.currentTarget.select()} placeholder="ID покупателя" autoComplete="off" spellCheck={false} required />
        <button type="submit" disabled={!buyerId}>Открыть</button>
      </div>
    </form>
  );
}

function FrequencyPreview({ trend }: { trend: DashboardSlice["trend"] }) {
  const max = Math.max(1, ...trend.flatMap(point => [point.active ?? 0, point.risk ?? 0]));
  const path = (series: "active" | "risk") => trend.map((point, index) => {
    const value = point[series];
    if (value == null) return "";
    const command = index > 0 && trend[index - 1][series] != null ? "L" : "M";
    const x = 2 + 296 * index / Math.max(1, trend.length - 1);
    return `${command}${x},${48 - 45 * value / max}`;
  }).join(" ");
  return <figure className="overview-frequency-chart">
    <svg viewBox="0 0 300 50" preserveAspectRatio="none" role="img" aria-label="Динамика частоты покупок">
      <path d="M0 49 H300" stroke="var(--report-border)" fill="none" />
      <path d={path("active")} stroke="#747b90" />
      <path d={path("risk")} stroke="var(--report-accent)" />
    </svg>
    <figcaption><span>Активные VIP</span><span>В зоне риска</span></figcaption>
  </figure>;
}

export function Dashboard({ data, dates, comparisons, initialSection, selectedId, unavailableClient, detail,
  filters, overview, leadership, evidence, validationRows, priorities }: {
  data: DashboardSlice; dates: string[]; comparisons: Record<string, MonthComparison>; initialSection?: string; selectedId?: string; unavailableClient?: string;
  detail?: Detail;
  filters: InsightsFilters; overview?: OverviewReport; leadership?: LeadershipReport; evidence?: BuyerEvidence; validationRows: ValidationRow[];
  priorities?: { rows: PriorityRow[]; total: number };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState("");
  const [sort, setSort] = useState(sortOptions[0].key);
  const [actionKey, setActionKey] = useState("pause_followup");
  const focusAfter = useRef("");
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const separatorRef = useRef<HTMLDivElement>(null);
  const sidebarDrag = useRef<SidebarDrag | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT);
  const sidebarWidthRef = useRef(SIDEBAR_DEFAULT);
  const [sidebarCompact, setSidebarCompact] = useState(false);
  const tab = tabs.find(({ key }) => key === initialSection) ?? tabs[0];
  const [activeKey, setActiveKey] = useState(tab.key);
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  const isClient = data.analysis_unit === "client";
  const isPerson = data.source === "Complete Journey 2.0" && !!data.comparison;
  const unit = isPerson ? "Человек" : isClient ? "Клиент" : "Домохозяйство";
  const selected = data.people.find(({ id }) => id === selectedId);
  const carriedClient = unavailableClient ?? searchParams.get("client") ?? undefined;
  const clientHref = (id: string) => href("clients", { client: id });
  const riskList = data.people.filter(({ segment }) => segment === RISK).sort(sortOptions[0].compare);
  const segmentCounts = new Map<string, number>();
  for (const person of data.people) segmentCounts.set(person.segment, (segmentCounts.get(person.segment) ?? 0) + 1);
  const riskSummary = data.segments?.find(s => s.segment === RISK);
  const vipCount = data.segments?.length ? data.segments.reduce((count, row) => count + row.vip_households, 0) : data.people.length;
  const riskCount = riskSummary?.vip_households ?? riskList.length;
  const riskPct = riskSummary?.share_of_vip_pct ?? (vipCount ? 100 * riskCount / vipCount : null);
  const activeCount = data.segments?.find(s => s.segment === ACTIVE)?.vip_households ?? segmentCounts.get(ACTIVE) ?? 0;
  const categories = [...(detail?.categories ?? [])].sort((a, b) => Math.max(b.last, b.prior ?? 0) - Math.max(a.last, a.prior ?? 0));
  const action = data.actions.find(({ action_key }) => action_key === actionKey) ?? data.actions[0];
  const searchedId = query.trim().replace(/^#\s*/, "");
  const visible = data.people.filter(p => p.id.includes(searchedId) && (!segment || p.segment === segment))
    .sort(sortOptions.find(({ key }) => key === sort)?.compare ?? sortOptions[0].compare);
  const hasTrend = data.trend.some(point => point.active != null || point.risk != null);
  const route = searchParams.toString();
  const monthComparison = overview?.comparison ?? data.comparison;

  useEffect(() => {
    if (pending || !focusAfter.current) return;
    const target = focusAfter.current === "detail" ? detailHeading.current ?? heading.current : heading.current;
    focusAfter.current = "";
    target?.focus();
  }, [pending, route]);

  useEffect(() => {
    setActiveKey(tab.key);
  }, [tab.key]);

  function placePill() {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>(`[data-section="${activeKeyRef.current}"]`);
    const pill = nav?.querySelector<HTMLElement>(".report-nav-pill");
    if (!link || !pill || !link.offsetWidth) return;
    const next = { x: link.offsetLeft, y: link.offsetTop, w: link.offsetWidth, h: link.offsetHeight };
    pill.style.width = `${next.w}px`;
    pill.style.height = `${next.h}px`;
    pill.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
    pill.dataset.ready = "true";
  }

  function rememberSidebar(width: number, closed: boolean) {
    sidebarWidthRef.current = width;
    try { localStorage.setItem(SIDEBAR_KEY, JSON.stringify({ width, closed })); } catch { /* хранилище может быть недоступно */ }
  }

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? "") as { width?: number; closed?: boolean };
      if (typeof saved.width === "number" && Number.isFinite(saved.width)) {
        const width = clampSidebar(saved.width);
        sidebarWidthRef.current = width;
        setSidebarWidth(width);
      }
      if (saved.closed === true) setSidebarCompact(true);
    } catch { /* нет сохранённой ширины */ }
  }, []);

  useLayoutEffect(() => {
    placePill();
  }, [activeKey, sidebarCompact]);

  function paintSidebarWidth(width: number, compact: boolean) {
    const shell = shellRef.current;
    if (shell) {
      shell.dataset.sidebar = compact ? "compact" : "open";
      shell.style.setProperty("--sidebar-width", `${width}px`);
    }
    separatorRef.current?.setAttribute("aria-valuenow", String(width));
  }

  function commitSidebarWidth(next: number, compact = false) {
    const width = compact ? sidebarWidthRef.current : clampSidebar(next);
    paintSidebarWidth(compact ? SIDEBAR_COMPACT : width, compact);
    setSidebarCompact(compact);
    setSidebarWidth(width);
    rememberSidebar(width, compact);
  }

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || sidebarDrag.current) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    const startWidth = handle.parentElement?.getBoundingClientRect().width
      ?? (sidebarCompact ? SIDEBAR_COMPACT : sidebarWidthRef.current);
    shellRef.current?.setAttribute("data-resizing", "true");
    paintSidebarWidth(Math.round(startWidth), sidebarCompact);
    sidebarDrag.current = {
      handle, pointerId: event.pointerId, startX: event.clientX,
      startWidth, startCompact: sidebarCompact, compact: sidebarCompact, nextWidth: startWidth, frame: 0,
    };
  }

  function previewResize(drag: SidebarDrag, clientX: number) {
    drag.nextWidth = previewWidth(drag.startWidth + clientX - drag.startX);
    const threshold = SIDEBAR_COLLAPSE + (drag.compact ? SIDEBAR_HYSTERESIS : -SIDEBAR_HYSTERESIS);
    drag.compact = drag.nextWidth < threshold;
  }

  function moveResize(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = sidebarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    previewResize(drag, event.clientX);
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      paintSidebarWidth(drag.nextWidth, drag.compact);
    });
  }

  function endResize(pointerId?: number) {
    const drag = sidebarDrag.current;
    if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return;
    sidebarDrag.current = null;
    cancelAnimationFrame(drag.frame);
    shellRef.current?.removeAttribute("data-resizing");
    if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    return drag;
  }

  function finishResize(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = endResize(event.pointerId);
    if (!drag) return;
    previewResize(drag, event.clientX);
    commitSidebarWidth(drag.nextWidth, drag.compact);
  }

  function cancelResize(pointerId?: number) {
    const drag = endResize(pointerId);
    if (drag) paintSidebarWidth(drag.startCompact ? SIDEBAR_COMPACT : sidebarWidthRef.current, drag.startCompact);
  }

  function resizeFromKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (sidebarDrag.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelResize();
      }
      return;
    }
    const step = event.shiftKey ? 32 : 16;
    const current = sidebarWidthRef.current;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) commitSidebarWidth(current, !sidebarCompact);
      return;
    }
    if (event.key === "Home" || (event.key === "ArrowLeft" && (sidebarCompact || current <= SIDEBAR_MIN))) {
      event.preventDefault();
      commitSidebarWidth(current, true);
      return;
    }
    let next = current;
    if (event.key === "ArrowLeft") next = current - step;
    else if (event.key === "ArrowRight") next = sidebarCompact ? current : current + step;
    else if (event.key === "End") next = SIDEBAR_MAX;
    else return;
    event.preventDefault();
    commitSidebarWidth(next);
  }

  useLayoutEffect(() => {
    const nav = navRef.current;
    const observer = new ResizeObserver(placePill);
    if (nav) observer.observe(nav);
    const cancel = () => cancelResize();
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    return () => {
      observer.disconnect();
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      endResize();
    };
  }, []);

  function openSection(key: string) {
    activeKeyRef.current = key;
    placePill();
    setActiveKey(key);
  }

  function href(section: string, { client = carriedClient, day = data.day }: { client?: string; day?: string } = {}) {
    return insightsHref({ section, date: day, client: client ?? null });
  }

  const insightsHref: InsightsHref = (patch) => {
    const params = new URLSearchParams(route);
    params.delete("cohort");
    const destination = patch.section ?? tab.key;
    if (destination === "overview" || tab.key === "overview") {
      params.delete("store");
      params.delete("category");
    }
    if (destination === "overview") {
      params.delete("receipt");
      params.delete("drill");
    }
    params.set("date", data.day);
    params.set("section", tab.key);
    if (["date", "client", "store", "category"].some(key => key in patch && patch[key] !== params.get(key))) {
      params.delete("receipt");
    }
    for (const [key, value] of Object.entries(patch)) {
      if (value == null) params.delete(key);
      else params.set(key, value);
    }
    return "/?" + params;
  };

  function download(format: "csv" | "xlsx") {
    const params = new URLSearchParams(route);
    for (const key of ["section", "client", "receipt", "drill", "cohort"]) params.delete(key);
    params.set("date", data.day);
    params.set("format", format);
    if (data.run_id) params.set("run", data.run_id);
    return "/api/priorities?" + params;
  }

  function navigate(path: string, target: FocusTarget = "", section = tab.key) {
    if (activeKeyRef.current !== section) openSection(section);
    if (!pending && path === "/?" + route) {
      if (target === "detail") detailHeading.current?.focus();
      if (target === "heading") heading.current?.focus();
      return;
    }
    focusAfter.current = target;
    startTransition(() => router.push(path, { scroll: false }));
  }

  const activeBuyerId = unavailableClient ?? selectedId;
  const buyerInput = <BuyerIdField key={activeBuyerId} label={unit} id={activeBuyerId}
    onPick={id => navigate(href(tab.key, { client: id }))} />;
  const missingClient = unavailableClient && <State title={`${unit} #${unavailableClient} отсутствует среди VIP этого среза`} alert>
    {data.people.length ? "Введите другой ID или выберите другую дату." : isPerson ? "На эту дату в реестре нет VIP-покупателей." : isClient ? "На эту дату в реестре нет VIP-клиентов." : "На эту дату в реестре нет VIP-домохозяйств."}
  </State>;

  function overviewWidgets(): OverviewWidget[] {
    const widgets: OverviewWidget[] = [];
    if (overview) {
      const { baseline, current, salesPercent, salesPerDayPercent } = overview.summary;
      widgets.push({
        id: "revenue", title: "Что изменило выручку", defaultWidth: 6, minWidth: 4, defaultHeight: 168,
        content: baseline.purchases || current.purchases ? <div className="overview-summary">
          <dl className="overview-revenue">
            <div>
              <dt>За месяц</dt><dd>{money(current.sales)}</dd>
              <dd className="overview-change" data-direction={Math.sign(salesPercent ?? 0)}>
                {changePercent(salesPercent)} <span>к прошлому месяцу</span>
              </dd>
            </div>
            <div className="overview-revenue-daily">
              <dt>В среднем за день</dt><dd>{money(current.salesPerDay)}</dd>
              <dd className="overview-change" data-direction={Math.sign(salesPerDayPercent ?? 0)}>
                {changePercent(salesPerDayPercent)} <span>к прошлому месяцу</span>
              </dd>
            </div>
          </dl>
          <div className="overview-tall overview-factor-summary">
            <p>Вклад в изменение выручки</p>
            <dl className="overview-stats">{revenueFactors(overview.summary).map(factor => <div key={factor.label}>
              <dt>{factor.label}</dt><dd>{signedMoney(factor.displayValue)}</dd>
            </div>)}</dl>
          </div>
        </div> : <p className="overview-note">В сети за эти месяцы покупок нет.</p>,
        details: <ComparisonInsights report={overview} href={insightsHref} />,
      });
    }
    if (monthComparison) widgets.push({
      id: "months", title: "Сравнение месяцев", defaultVisible: !overview, minWidth: 3,
      content: <dl className="overview-stats">
        <div><dt>Чеки</dt><dd>{fmt.format(monthComparison.baseline.purchases)} → {fmt.format(monthComparison.current.purchases)}</dd></div>
        <div className="overview-roomy"><dt>Покупатели</dt><dd>{fmt.format(monthComparison.baseline.households)} → {fmt.format(monthComparison.current.households)}</dd></div>
        <div className="overview-tall"><dt>Средний чек</dt><dd>{money(monthComparison.baseline.average_check)} → {money(monthComparison.current.average_check)}</dd></div>
      </dl>,
      details: <MonthComparisonPanel comparison={monthComparison} isClient={isClient} isPerson={isPerson} report={overview} />,
    });
    widgets.push({
      id: "vip", title: "Показатели VIP", defaultWidth: 3, minWidth: 3, defaultHeight: 168,
      content: <dl className="overview-stats">
        <div><dt>Всего VIP</dt><dd>{fmt.format(vipCount)}</dd></div>
        <div><dt>В зоне риска</dt><dd>{fmt.format(riskCount)} · {percent(riskPct)}</dd></div>
        <div className="overview-roomy"><dt>Активные VIP</dt><dd>{fmt.format(activeCount)}</dd></div>
        {riskSummary && <div className="overview-tall"><dt>Траты группы риска за базовый месяц</dt><dd>{money(riskSummary.baseline_spend)}</dd></div>}
      </dl>,
      details: <div className="report-kpis">
        {[
          { value: fmt.format(vipCount), label: isPerson ? "VIP-покупатели" : isClient ? "VIP-клиенты" : "VIP-домохозяйства", note: "Все VIP-сегменты", icon: UsersRound },
          { value: fmt.format(riskCount), label: "В зоне риска", note: riskSummary ? `Траты в базовом окне · ${money(riskSummary.baseline_spend)}` : "Снизилась частота или выросла пауза", icon: TrendingDown },
          { value: percent(riskPct), label: "Доля VIP в зоне риска", note: `Активных VIP · ${fmt.format(activeCount)}`, icon: Target },
        ].map(({ value, label, note, icon: Icon }, index) => <div className={`report-kpi ${index === 1 ? "highlight-kpi" : ""}`} key={label}>
          <div><span>{label}</span><Icon size={18} aria-hidden /></div>
          <strong>{value}</strong><small>{note}</small>
        </div>)}
      </div>,
    });
    if (data.validation) {
      const result = data.validation;
      widgets.push({
        id: "validation", title: "Историческая проверка", defaultWidth: 3, minWidth: 3, defaultHeight: 168,
        content: <div className="overview-summary">
          <p>{filters.goal === "no_purchase" ? "Нет покупок за 28 дней" : "Частота снизилась вдвое"}</p>
          {result.available ? <dl className="overview-stats">
            <div><dt>Правила RFM</dt><dd>{result.rfm[filters.goal] ?? "—"} из {result.rfm.selected}</dd></div>
            <div><dt>Давность</dt><dd>{result.recency[filters.goal] ?? "—"} из {result.recency.selected}</dd></div>
            <div className="overview-tall"><dt>Период проверки</dt><dd>{date(result.from)} — {date(result.through)}</dd></div>
          </dl> : <p>Данных за 28 дней недостаточно</p>}
        </div>,
        details: <section className="report-panel">
          <Heading title="Историческая проверка">{showDate(result.from)}–{showDate(result.through)} · вся сеть</Heading>
          {result.available ? <p className="report-hint">
            {filters.goal === "no_purchase" ? "Нет покупок за 28 дней" : "Частота снизилась как минимум вдвое"}.
            {" "}RFM — {result.rfm[filters.goal]} из {result.rfm.selected}. Давность — {result.recency[filters.goal]} из {result.recency.selected}.
          </p> : <p className="report-hint">{result.reason}</p>}
          <ReportLink to={href("validation")} navigate={navigate} className="report-link panel-link">
            Проверка по месяцам <ArrowRight size={15} aria-hidden />
          </ReportLink>
        </section>,
      });
    }
    const latestWeek = data.trend.at(-1);
    widgets.push({
      id: "frequency", title: "Частота покупок", defaultWidth: 4, minWidth: 3, defaultHeight: 168,
      content: <div className="overview-frequency">
        <div className="overview-summary">
          <p>Чеков на {isPerson ? "покупателя" : isClient ? "клиента" : "домохозяйство"} за неделю</p>
          {hasTrend ? <dl className="overview-stats">
            <div><dt>Активные VIP</dt><dd>{latestWeek?.active == null ? "—" : fmt.format(latestWeek.active)}</dd></div>
            <div><dt>В зоне риска</dt><dd>{latestWeek?.risk == null ? "—" : fmt.format(latestWeek.risk)}</dd></div>
          </dl> : <p>Нет данных за период</p>}
        </div>
        {hasTrend && <FrequencyPreview trend={data.trend} />}
      </div>,
      details: <section className="report-panel">
        <Heading title="Частота покупок">Чеков на {isPerson ? "покупателя" : isClient ? "клиента" : "домохозяйство"} за неделю</Heading>
        {hasTrend ? <><TrendChart trend={data.trend} /><Legend items={[["Активные VIP", "#747b90"], ["В зоне риска", "#5141d8"]]} /></>
          : <State title="Динамики за этот период нет" />}
      </section>,
    }, {
      id: "basket", title: "Изменение корзины", defaultWidth: 4, minWidth: 3, defaultHeight: 168,
      content: <div className="overview-summary">
        <p>{selected ? `${unit} #${selected.id}` : "Категории выбранного покупателя"}</p>
        {categories.length ? <ul className="overview-list overview-basket-list">
          {categories.slice(0, 6).map(category => <li key={category.category}>
            <span>{category.category}</span><strong>{money(category.prior)} → {money(category.last)}</strong>
          </li>)}
        </ul> : <p>Нет данных по категориям</p>}
      </div>,
      details: <section className="report-panel">
        <Heading title="Изменение корзины">{selected ? `${unit} #${selected.id} · расходы по категориям, ₽` : "Расходы по категориям, ₽"}</Heading>
        {missingClient || (categories.length ? <><BasketChart categories={categories.slice(0, 5)} />
          <Legend items={[["Ранее, в среднем", "#969ab2"], ["Последний чек", "#5141d8"]]} /></>
          : <State title="Категорий в срезе нет" />)}
        {selected && <ReportLink navigate={navigate} to={href("baskets", { client: selected.id })} className="report-link panel-link" target="heading">
          Состав корзины <ArrowRight size={15} aria-hidden />
        </ReportLink>}
        {unavailableClient && <ReportLink navigate={navigate} to={href("clients")} className="report-link panel-link" target="heading">
          Открыть реестр <ArrowRight size={15} aria-hidden />
        </ReportLink>}
      </section>,
    }, {
      id: "buyers", title: "Покупатели в зоне риска", defaultWidth: 4, minWidth: 3, defaultHeight: 168,
      content: <div className="overview-summary">
        <p>Наибольшие траты за период RFM</p>
        {riskList.length ? <ul className="overview-list">{riskList.slice(0, 6).map(person => <li key={person.id}>
          <span>#{person.id}</span><strong>{money(person.total)}</strong>
        </li>)}</ul> : <p>Покупателей в зоне риска нет</p>}
      </div>,
      details: <section className="report-panel">
        <div className="report-panel-row">
          <Heading title={isPerson ? "Покупатели в зоне риска" : "Клиенты в зоне риска"}>
            {isPerson ? "Покупатели" : isClient ? "Клиенты" : "Домохозяйства"} с наибольшими тратами за период RFM. Стрелка показывает переход от базового к текущему окну.
          </Heading>
          <ReportLink navigate={navigate} to={href("clients")} className="report-link" target="heading">
            Открыть реестр <ArrowUpRight size={15} aria-hidden />
          </ReportLink>
        </div>
        {riskList.length ? <ClientTable navigate={navigate} clientHref={clientHref} selectedId={selectedId} rows={riskList.slice(0, 6)} isPerson={isPerson} overview />
          : <State title="VIP в зоне риска в этом срезе отсутствуют" />}
      </section>,
    });
    if (data.segments?.length) widgets.push({
      id: "segments", title: "Сравнение сегментов", defaultVisible: false, minWidth: 3,
      content: <dl className="overview-stats">{data.segments.slice(0, 4).map((segment, index) => <div key={segment.segment}
        className={index === 0 ? undefined : index === 1 ? "overview-roomy" : "overview-tall"}>
        <dt>{segment.segment}</dt><dd>{fmt.format(segment.households)}</dd>
      </div>)}</dl>,
      details: <SegmentComparison segments={data.segments} isClient={isClient} isPerson={isPerson} />,
    });
    if (data.hypotheses?.length) widgets.push({
      id: "hypotheses", title: "Гипотезы об изменении покупок", defaultVisible: false, minWidth: 3,
      content: <div className="overview-summary">
        <dl className="overview-stats">
          <div><dt>Гипотезы со сравнением</dt><dd>{data.hypotheses.filter(hypothesis => hypothesis.delta_pp != null).length}</dd></div>
          <div className="overview-roomy"><dt>С малой выборкой</dt><dd>{data.hypotheses.filter(hypothesis => hypothesis.small_sample).length}</dd></div>
        </dl>
        {data.hypotheses.some(hypothesis => hypothesis.delta_pp != null) && <p className="overview-tall">
          {data.hypotheses.find(hypothesis => hypothesis.delta_pp != null)?.hypothesis}
        </p>}
      </div>,
      details: <Hypotheses data={data} />,
    });
    return widgets;
  }

  return <div ref={shellRef} className={`report-shell${tab.key === "overview" ? " overview-page" : ""}`}
    data-sidebar={sidebarCompact ? "compact" : "open"}
    style={{ ["--sidebar-width" as string]: `${sidebarCompact ? SIDEBAR_COMPACT : sidebarWidth}px` }}>
    <a href="#report-main" className="report-skip">К содержанию</a>
    <aside className="report-sidebar">
      <ReportLink navigate={navigate} to={href("overview")} className="report-brand" target="heading" section="overview">
        <DataPulseLogo />
        <span className="sr-only">DATA PULSE</span>
      </ReportLink>
      <nav className="report-nav" aria-label="Разделы аналитики" ref={navRef}>
        <span className="report-nav-pill" aria-hidden />
        {tabs.map(({ key, icon: Icon, label }) => {
          const name = isPerson && key === "clients" ? "Покупатели" : label;
          return <ReportLink navigate={navigate} key={key} to={href(key)} target="heading" section={key} current={activeKey === key}>
            {Icon ? <Icon className="menu-icon menu-icon-vector" aria-hidden /> : <span className={`menu-icon menu-icon-${key}`} aria-hidden />}
            <span className="menu-label">{name}</span>
            <span className="menu-tooltip" aria-hidden>{name}</span>
          </ReportLink>;
        })}
      </nav>
      <div ref={separatorRef} className="sidebar-resize" role="separator" aria-orientation="vertical"
        aria-label="Ширина меню" aria-valuemin={SIDEBAR_COMPACT} aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={sidebarCompact ? SIDEBAR_COMPACT : sidebarWidth}
        tabIndex={0} onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={finishResize}
        onPointerCancel={event => cancelResize(event.pointerId)} onLostPointerCapture={event => cancelResize(event.pointerId)}
        onKeyDown={resizeFromKey} />
    </aside>

    <main className="report-main" id="report-main" tabIndex={-1}>
      <header className="report-header">
        <MonthMenu label={data.comparison ? "Сравнение месяцев" : "Дата среза"} value={data.day}
          options={dates.map(day => ({ value: day, label: comparisons[day] ? `${month(comparisons[day].baseline_start)} — ${month(comparisons[day].current_start)}` : showDate(day) }))}
          onChange={day => navigate(href(tab.key, { day }))} />
      </header>
      <div className="report-page">
        <div className="report-title">
          <h1 ref={heading} tabIndex={-1}>{isPerson && tab.key === "clients" ? "Покупатели" : isClient && tab.key === "clients" ? "Клиенты" : tab.title}</h1>
          <p>{isPerson && tab.key === "overview" ? "Изменения в покупках VIP-покупателей" : isClient && tab.key === "overview" ? "Изменения в покупках VIP-клиентов" : tab.description}</p>
        </div>
        <div className={`report-progress${pending ? " visible" : ""}`} role="status">{pending ? "Обновляем срез…" : ""}</div>
        <div className="report-content" aria-busy={pending}>
          {tab.key === "overview" && <>
            <WidgetBoard widgets={overviewWidgets()} />
          </>}

          {tab.key === "leadership" && (leadership ? <>
            <LeadershipFilters report={leadership} filters={filters} href={insightsHref} />
            <LeadershipPanel report={leadership} filters={filters} href={insightsHref} />
          </> : <State title="Сводка руководителя недоступна">Для сводки нужна публикация с календарными месяцами и архивом чеков.</State>)}

          {tab.key === "clients" && evidence && <EvidencePanel evidence={evidence} filters={filters} href={insightsHref} person={selected} />}

          {tab.key === "clients" && !evidence && <div className="report-grid registry-grid">
            <section className="report-panel">
              <Heading title="Реестр VIP">Чеки в базовом и текущем окнах показаны через стрелку.</Heading>
              <div className="registry-filters">
                <label className="registry-search"><span className="sr-only">Найти по ID</span><Search size={17} aria-hidden />
                  <input type="search" name="household-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Найти по ID" />
                </label>
                <label className="report-select"><span className="sr-only">Сортировка реестра</span>
                  <select aria-label="Сортировка реестра" value={sort} onChange={e => setSort(e.target.value)}>
                    {sortOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
                  </select><ChevronDown size={15} aria-hidden />
                </label>
              </div>
              <div className="registry-segments" role="group" aria-label="Сегмент">
                {[{ key: "", label: "Все VIP" }, { key: RISK, label: "В зоне риска" }, { key: ACTIVE, label: "Активные" },
                  { key: SHORT, label: "Мало истории" }, ...[...segmentCounts.keys()].filter(key => ![RISK, ACTIVE, SHORT].includes(key)).map(key => ({ key, label: key }))].map(({ key, label }) =>
                  <button key={key} type="button" aria-pressed={segment === key} onClick={() => setSegment(key)}>
                    {label}<span>{fmt.format(key ? segmentCounts.get(key) ?? 0 : data.people.length)}</span>
                  </button>)}
              </div>
              <div className="registry-results">
                <span role="status">Найдено {fmt.format(visible.length)} из {fmt.format(data.people.length)}</span>
                {(query || segment) && <button type="button" className="report-link" onClick={() => {
                  setQuery(""); setSegment("");
                }}><X size={14} aria-hidden /> Сбросить фильтры</button>}
              </div>
              {visible.length ? <ClientTable navigate={navigate} clientHref={clientHref} selectedId={selectedId} rows={visible} isClient={isClient} isPerson={isPerson} /> : data.people.length
                ? <State title={isPerson ? "Покупатели по этим условиям не найдены" : isClient ? "Клиенты по этим условиям не найдены" : "Домохозяйства по этим условиям не найдены"}>Измените ID или сегмент.</State>
                : <State title={isPerson ? "На эту дату в реестре нет VIP-покупателей" : isClient ? "На эту дату в реестре нет VIP-клиентов" : "На эту дату в реестре нет VIP-домохозяйств"} />}
            </section>
            <section className="report-panel">
              <div className="report-panel-row">
                <h2 ref={detailHeading} tabIndex={-1}>{selected ? `${unit} #${selected.id}` : unit}</h2>
                {unavailableClient ? buyerInput : selected && <Segment segment={selected.segment} />}
              </div>
              {missingClient || (selected ? <>
                {selected.reason && <p className="client-reason"><CircleAlert size={15} aria-hidden />{selected.reason}</p>}
                <dl className="rfm-metrics">
                  <div><dt>R · Пауза</dt><dd>{days(selected.pause)}</dd><dd className="rfm-context">Обычный интервал {days(selected.interval)}</dd></div>
                  <div><dt>F · Частота</dt><dd>{fmt.format(selected.frequency ?? selected.base + selected.now)}</dd><dd className="rfm-context">Чеки · {selected.base} → {selected.now}</dd></div>
                  <div><dt>M · Траты</dt><dd>{money(selected.total)}</dd><dd className="rfm-context">Средний чек {money(selected.avg)}</dd></div>
                </dl>
                <p className="report-hint">Чеки в базовом и текущем окнах{selected.baseline_spend != null && <> · Траты в базовом окне {money(selected.baseline_spend)}</>}</p>
                <div className="report-ruled"><h3>Последние покупки</h3>
                  {detail?.visits.length ? <><VisitChart visits={detail.visits} /><RecentVisits visits={detail.visits} /></> : <State title="История покупок отсутствует" />}
                </div>
                <ReportLink navigate={navigate} to={href("baskets", { client: selected.id })} className="report-link panel-link" target="heading">Состав корзины <ArrowRight size={15} aria-hidden /></ReportLink>
              </> : <State title={isPerson ? "Выберите человека в реестре" : isClient ? "Выберите клиента в реестре" : "Выберите домохозяйство в реестре"} />)}
            </section>
          </div>}

          {tab.key === "baskets" && evidence && <EvidencePanel evidence={evidence} filters={filters} href={insightsHref} navigate={navigate} buyerInput={buyerInput} />}

          {tab.key === "baskets" && !evidence && <div className="report-grid basket-grid">
            <section className="report-panel">
              <div className="report-panel-row">
                <Heading title="Расходы по категориям">Последняя покупка и среднее по предыдущим чекам, ₽</Heading>
                {buyerInput}
              </div>
              {missingClient || (categories.length ? <>
                <BasketChart categories={categories.slice(0, 7)} />
                <Legend items={[["Ранее, в среднем", "#969ab2"], ["Последний чек", "#5141d8"]]} />
                <div className="category-comparison-label">
                  <h3>Сравнение по категориям</h3>
                  <p className="report-hint">Стрелка показывает переход от среднего по предыдущим чекам к последнему чеку. Количество в исходных единицах товаров.</p>
                </div>
                <ul className="category-list">{categories.map((category, index) => <li key={index}>
                  <div><strong>{category.category}</strong><BasketSignals category={category} /></div>
                  <dl className="category-metrics">
                    <div><dt>Траты</dt><dd>{money(category.prior)} → {money(category.last)}</dd></div>
                    {category.last_quantity != null && <div><dt>Количество</dt>
                      <dd>{quantity(category.prior_average_quantity)} → {quantity(category.last_quantity)}</dd></div>}
                  </dl>
                </li>)}</ul>
              </> : <State title="Нет данных по категориям" />)}
            </section>
            <div className="report-stack">
              <section className="report-panel"><Heading title="Последние чеки">Суммы и интервалы между покупками</Heading>
                <RecentVisits visits={detail?.visits ?? []} />
              </section>
              {detail && <LastBasket detail={detail} />}
            </div>
          </div>}

          {tab.key === "validation" && <HistoricalValidation rows={validationRows} day={data.day} filters={filters} href={insightsHref} />}

          {tab.key === "priorities" && (priorities
            ? <PrioritiesPanel {...priorities} filters={filters} href={insightsHref} download={download} validation={data.validation} />
            : <State title="Приоритеты недоступны">Обновите публикацию командой make web-data.</State>)}

          {tab.key === "retention" && <>
            <Hypotheses data={data} />
            <div className="report-grid actions-grid">
              <section className="report-panel"><Heading title="Действия для проверки" />
                {data.actions.length ? <div className="report-actions">
                  {data.actions.map(a => <button key={a.action_key} type="button" aria-pressed={a.action_key === action?.action_key}
                    onClick={() => setActionKey(a.action_key)}>{a.intervention}<ArrowRight size={16} aria-hidden /></button>)}
                </div> : <State title="В этом срезе нет действий" />}
              </section>
              {action && <section className="report-panel"><Heading title="Дизайн эксперимента" />
                <dl className="action-details">{[
                  ["Аудитория", action.target_group],
                  ["Наблюдение", data.evidence[action.evidence_key] ?? "Результат сравнения доступен в публикации ClickHouse."],
                  ["Метрика успеха", action.success_metric],
                  ["Как измерять", action.measurement],
                ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{isPerson ? buyerText(value) : value}</dd></div>)}</dl>
              </section>}
            </div>
          </>}

        </div>
        <footer className="report-footer"><CircleHelp size={16} aria-hidden />
          <div>
            <p className="report-provenance">
              <span>Источник данных · {data.source}</span>
              {data.run_id && <span title={data.run_id}>Публикация · {data.run_id.slice(0, 12)}</span>}
            </p>
            {isPerson && <p>Покупатели считаются по анонимным ID. Один ID может объединять покупки семьи.</p>}
            <p>Единица анализа — {isPerson ? "анонимный ID покупателя" : isClient ? "клиент" : "домохозяйство"}. {data.source_currency === "RUB" ? "Суммы в исходных рублях." : "Суммы пересчитаны в рубли."}</p>
            {data.exchange_rate && <p>
              Курс на {showDate(data.exchange_rate.as_of)} · 1 доллар США = {fmtRate.format(Number(data.exchange_rate.rate))} ₽.
              {" "}<a href={data.exchange_rate.source}>Банк России</a>
            </p>}
          </div>
        </footer>
      </div>
    </main>
  </div>;
}

const hypothesisTitles = [
  { key: "category_dropout", title: "Привычная категория исчезает из корзины" },
  { key: "lower_last_basket", title: "Последний чек меньше обычного" },
  { key: "stock_up_pause", title: "После крупной закупки наступает длинная пауза" },
];

function Hypotheses({ data }: { data: DashboardSlice }) {
  return <section className="report-panel hypothesis-panel">
    <Heading title="Гипотезы об изменении покупок">Доли {data.source === "Complete Journey 2.0" && data.comparison ? "покупателей" : data.analysis_unit === "client" ? "клиентов" : "домохозяйств"} с сигналом среди сопоставимых групп. Связь проверяется в эксперименте.</Heading>
    <div className="hypothesis-grid">
      {hypothesisTitles.map(h => {
        const result = data.hypotheses?.find(item => item.hypothesis_key === h.key);
        return <article key={h.key}><h3>{result?.hypothesis ?? h.title}</h3>
          {result ? <>
            <dl className="cohort-results">
              {[
                { name: "В зоне риска", positive: result.risk_positive, total: result.risk_total, pct: result.risk_pct, eligible: result.risk_eligible, coverage: result.risk_coverage_pct },
                { name: "Активные VIP", positive: result.active_positive, total: result.active_total, pct: result.active_pct, eligible: result.active_eligible, coverage: result.active_coverage_pct },
              ].map(row => <div key={row.name}>
                <dt>{row.name}</dt><dd>{row.positive} из {row.total} · {percent(row.pct)}</dd>
                <dd className="cohort-bar" aria-hidden><i style={{ width: `${row.pct ?? 0}%` }} /></dd>
                <dd className="cohort-coverage">В сравнении {row.total} из {row.eligible} подходящих · {percent(row.coverage)}</dd>
              </div>)}
            </dl>
            <p className="cohort-note">Разница {result.delta_pp == null ? "—" : `${fmt.format(result.delta_pp)} п. п.`}</p>
            {!!result.small_sample && <p className="cohort-note"><CircleAlert size={14} aria-hidden /> Малая сопоставимая выборка</p>}
            {(result.method || result.interpretation) && <dl className="hypothesis-explanation">
              {result.method && <div><dt>Метод сравнения</dt><dd>{result.method}</dd></div>}
              {result.interpretation && <div><dt>Интерпретация</dt><dd>{result.interpretation}</dd></div>}
            </dl>}
          </> : <p className="report-hint">{data.evidence[h.key] ?? "Данные по сопоставимым группам доступны в публикации ClickHouse."}</p>}
        </article>;
      })}
    </div>
  </section>;
}

function LastBasket({ detail }: { detail: Detail }) {
  const totals = detail.totals;
  const lines = detail.lines ?? [];
  if (!totals && !lines.length) return null;
  return <section className="report-panel">
    <Heading title="Состав последнего чека">{totals && `Чек №${totals.basket_id} · ${date(totals.purchase_day)}`}</Heading>
    {totals && <dl className="rfm-metrics basket-totals">
      <div><dt>Последний чек</dt><dd>{money(totals.last_sales)}</dd><dd className="rfm-context">Количество · {fmt.format(totals.last_quantity)}</dd></div>
      <div><dt>Среднее ранних чеков</dt><dd>{money(totals.prior_average_sales)}</dd>
        <dd className="rfm-context">{totals.prior_baskets ? `Чеков в сравнении · ${totals.prior_baskets}` : "Нет ранних чеков"}</dd></div>
      <div><dt>Разница</dt><dd>{money(totals.last_sales_delta)}</dd><dd className="rfm-context">Относительно среднего</dd></div>
    </dl>}
    <ReceiptLines lines={lines} receiptId={totals?.basket_id} day={totals?.purchase_day} />
  </section>;
}

function EvidencePanel({ evidence, filters, href, navigate, person, buyerInput }: {
  evidence: BuyerEvidence; filters: InsightsFilters; href: InsightsHref; navigate?: Navigate; person?: Person; buyerInput?: ReactNode;
}) {
  const { id, baseline, current, categories, receipts, selected, lines } = evidence;
  const scope = [filters.store ? `Магазин №${filters.store}` : "Все магазины", filters.category || "Все категории"].join(" · ");
  return <section className="report-panel">
    <div className="report-panel-row">
      <Heading title={`Человек #${id}`}>{scope}</Heading>
      {buyerInput}
      <Link className="report-link" href={href({ section: navigate ? "clients" : "priorities" })} prefetch={false}>
        {navigate ? "К карточке покупателя" : "К приоритетам"}
      </Link>
    </div>
    {receipts.length ? <>
      <dl className="rfm-metrics basket-totals">
        <div><dt>Чеки · было → стало</dt><dd>{fmt.format(baseline.purchases)} → {fmt.format(current.purchases)}</dd></div>
        <div><dt>Траты · было → стало</dt><dd>{money(baseline.sales)} → {money(current.sales)}</dd></div>
        <div><dt>Изменение трат</dt><dd>{money(current.sales - baseline.sales)}</dd></div>
      </dl>
      {!navigate && person && <p className="report-hint">
        RFM по всей сети · {days(person.pause)} с последней покупки{person.reason ? ` · ${person.reason}` : ""}
      </p>}
      {!navigate && !!categories.length && <div className="report-ruled">
        <h3>Траты по категориям</h3>
        <ScrollableTable label="Траты покупателя по категориям">
          <table className="client-table" aria-label="Траты покупателя по категориям">
            <thead><tr><th scope="col">Категория</th><th scope="col">Было</th><th scope="col">Стало</th><th scope="col">Изменение</th></tr></thead>
            <tbody>{categories.map(category => <tr key={category.id}>
              <th scope="row">
                <Link href={href({ section: "baskets", category: category.id, client: id, drill: "1" })} className="report-link" prefetch={false}>
                  {category.label}
                </Link>
              </th>
              <td>{money(category.baseline)}</td><td>{money(category.current)}</td><td>{money(category.delta)}</td>
            </tr>)}</tbody>
          </table>
        </ScrollableTable>
      </div>}
      {navigate && selected ? <>
        <div className="report-ruled">
          <h3>Чеки за выбранные месяцы</h3>
          <label className="report-field">
            <span>Чек покупателя</span>
            <span className="report-select">
              <select value={selected.id} onChange={event => navigate(href({ receipt: event.target.value }))}>
                {receipts.map(receipt => <option key={receipt.id} value={receipt.id}>
                  {showDate(receipt.day)} · №{receipt.id} · Магазин №{receipt.store} · {money(receipt.sales)}
                </option>)}
              </select>
              <ChevronDown size={15} aria-hidden />
            </span>
          </label>
          {filters.category && <p className="report-hint">В сумме и строках чека показана категория «{filters.category}».</p>}
        </div>
        <ReceiptLines lines={lines} receiptId={selected.id} day={selected.day} expanded />
      </> : <Link className="report-link panel-link" href={href({ section: "baskets", client: id, drill: "1" })} prefetch={false}>
        Открыть чеки <ArrowRight size={15} aria-hidden />
      </Link>}
    </> : <State title="Покупок в выбранной области нет">
      <Link className="report-link" href={href({ section: "leadership" })}>Изменить область в сводке →</Link>
    </State>}
  </section>;
}

function ReceiptLines({ lines, receiptId, day, expanded }: {
  lines: BasketLine[]; receiptId?: string; day?: string; expanded?: boolean;
}) {
  if (!lines.length) return null;
  const columns = ["id_строки", "номер_чека", "дата_время", "точка_питания", "блюдо",
    "категория", "количество", "цена_за_единицу", "сумма_строки"];
  return <details className="basket-lines" open={expanded}>
    <summary>Товарные строки · {fmt.format(lines.length)}</summary>
    <p className="report-hint">Цена за единицу рассчитана как сумма строки, делённая на количество.</p>
    <ScrollableTable label="Товарные строки чека">
      <table className="client-table basket-line-table" aria-label="Товарные строки чека">
        <thead><tr>{columns.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{lines.map(line => <tr key={line.source_row}>
          <td>{line.source_row}</td><td>{line.basket_id ?? receiptId ?? "—"}</td>
          <td>{line.purchase_datetime || day || "—"}</td>
          <td>{line.store_id ? `Магазин №${line.store_id}` : "—"}</td>
          <td>{line.product_name?.trim() || line.category}
            {!line.product_name?.trim() && line.product_id && <small className="basket-product-id">Товар №{line.product_id}</small>}
          </td>
          <td>{line.category}</td><td>{quantity(line.quantity)}</td><td>{money(line.unit_price)}</td><td>{money(line.sales_value)}</td>
        </tr>)}</tbody>
      </table>
    </ScrollableTable>
  </details>;
}
