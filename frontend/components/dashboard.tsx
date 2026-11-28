"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  ArrowRight, ArrowUpRight, ChevronDown, CircleAlert, CircleHelp,
  Search, Target, TrendingDown, UsersRound, X,
} from "lucide-react";
import { DataPulseLogo } from "./data-pulse-logo";
import { BasketChart, TrendChart, VisitChart, date, money } from "./charts";
import type { Category, DashboardSlice, Detail, MonthComparison, Person, SegmentSummary } from "../data/types";

const RISK = "VIP в зоне риска";
const ACTIVE = "Активные VIP";
const SHORT = "VIP: мало истории";
const tabs = [
  { key: "overview", label: "Обзор", icon: "overview", title: "Уходящие лидеры", description: "Изменения в покупках VIP-домохозяйств" },
  { key: "clients", label: "Клиенты", icon: "clients", title: "Домохозяйства", description: "Реестр VIP, сигналы риска и история покупок" },
  { key: "baskets", label: "Корзины", icon: "baskets", title: "Состав корзины", description: "Последний чек в сравнении с предыдущими покупками" },
  { key: "retention", label: "Удержание", icon: "retention", title: "План удержания", description: "Сопоставимые группы и эксперименты для проверки гипотез" },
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
  const listId = useId();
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
    <span className="month-menu-label">{label}</span>
    <button ref={trigger} type="button" className="month-menu-button" aria-haspopup="listbox"
      aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(isOpen => !isOpen)}>
      {current}<ChevronDown size={15} aria-hidden />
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
type Navigate = (path: string, target?: FocusTarget, delay?: number) => void;

function ReportLink({ to, navigate, children, target = "", className, current, section, onPick, defer = false }: {
  to: string; navigate: Navigate; children: ReactNode; target?: FocusTarget; className?: string; current?: boolean; section?: string; onPick?: () => void; defer?: boolean;
}) {
  return <Link href={to} className={className} data-section={section} aria-current={current ? "page" : undefined} scroll={false} prefetch={target === "detail" ? false : undefined}
    onNavigate={event => { event.preventDefault(); onPick?.(); navigate(to, target, defer ? 200 : 0); }}>{children}</Link>;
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


function MonthComparisonPanel({ comparison: c, isClient, isPerson }: { comparison: MonthComparison; isClient: boolean; isPerson: boolean }) {
  const unit = isPerson ? "Покупатели" : isClient ? "Клиенты" : "Домохозяйства";
  const rows: [string, string, string][] = [
    [unit, fmt.format(c.baseline.households), fmt.format(c.current.households)],
    ["Чеки", fmt.format(c.baseline.purchases), fmt.format(c.current.purchases)],
    ["Сумма продаж", money(c.baseline.sales), money(c.current.sales)],
    ["Средний чек", money(c.baseline.average_check), money(c.current.average_check)],
    [isPerson ? "Покупатели с покупками в обоих месяцах" : isClient ? "Клиенты с покупками в обоих месяцах" : "Домохозяйства с покупками в обоих месяцах", fmt.format(c.matched_households), fmt.format(c.matched_households)],
    ["Чеки покупателей в обоих месяцах", fmt.format(c.matched_baseline.purchases), fmt.format(c.matched_current.purchases)],
    ["Сумма продаж по общей группе", money(c.matched_baseline.sales), money(c.matched_current.sales)],
  ];
  return <section className="report-panel">
    <Heading title="Сравнение месяцев">
      Все покупки за каждый месяц и отдельно покупки тех, кто покупал в обоих месяцах.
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

export function Dashboard({ data, dates, comparisons, initialSection, selectedId, unavailableClient, detail }: {
  data: DashboardSlice; dates: string[]; comparisons: Record<string, MonthComparison>; initialSection?: string; selectedId?: string; unavailableClient?: string;
  detail?: Detail;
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
  const pendingSection = useRef<string | null>(null);
  const navTimer = useRef(0);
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

  useEffect(() => {
    if (pending || !focusAfter.current) return;
    const target = focusAfter.current === "detail" ? detailHeading.current ?? heading.current : heading.current;
    focusAfter.current = "";
    target?.focus();
  }, [pending, route]);

  useEffect(() => {
    if (pendingSection.current && tab.key !== pendingSection.current) return;
    pendingSection.current = null;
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
    pendingSection.current = key;
    activeKeyRef.current = key;
    placePill();
    setActiveKey(key);
  }

  function href(section: string, { client = carriedClient, day = data.day }: { client?: string; day?: string } = {}) {
    const params = new URLSearchParams(route);
    params.set("section", section);
    params.set("date", day);
    if (client) params.set("client", client);
    else params.delete("client");
    return "/?" + params;
  }

  function navigate(path: string, target: FocusTarget = "", delay = 0) {
    if (path === "/?" + route) {
      if (target === "detail") detailHeading.current?.focus();
      if (target === "heading") heading.current?.focus();
      return;
    }
    focusAfter.current = target;
    if (navTimer.current) window.clearTimeout(navTimer.current);
    const go = () => {
      navTimer.current = 0;
      startTransition(() => router.push(path, { scroll: false }));
    };
    if (delay > 0) {
      void router.prefetch(path);
      navTimer.current = window.setTimeout(go, delay);
      return;
    }
    go();
  }

  const clientOptions = data.people.slice().sort(sortOptions[3].compare);
  const clientSelect = <label className="report-field report-client-select"><span>{unit}</span>
    <span className="report-select">
      <select aria-label={unit} value={unavailableClient ?? selected?.id ?? ""} disabled={!clientOptions.length}
        onChange={e => navigate(href(tab.key, { client: e.target.value }))}>
        {unavailableClient && <option value={unavailableClient} disabled>#{unavailableClient} · отсутствует</option>}
        {!selected && !unavailableClient && <option value="">Выберите ID</option>}
        {clientOptions.map(p => <option key={p.id} value={p.id}>#{p.id}</option>)}
      </select><ChevronDown size={15} aria-hidden />
    </span>
  </label>;
  const missingClient = unavailableClient && <State title={`${unit} #${unavailableClient} отсутствует среди VIP этого среза`} alert>
    {data.people.length ? "Выберите доступный ID или другую дату." : isPerson ? "На эту дату в реестре нет VIP-покупателей." : isClient ? "На эту дату в реестре нет VIP-клиентов." : "На эту дату в реестре нет VIP-домохозяйств."}
  </State>;

  return <div ref={shellRef} className="report-shell" data-sidebar={sidebarCompact ? "compact" : "open"}
    style={{ ["--sidebar-width" as string]: `${sidebarCompact ? SIDEBAR_COMPACT : sidebarWidth}px` }}>
    <a href="#report-main" className="report-skip">К содержанию</a>
    <aside className="report-sidebar">
      <ReportLink navigate={navigate} to={href("overview")} className="report-brand" target="heading" defer onPick={() => openSection("overview")}>
        <DataPulseLogo />
        <span className="sr-only">DATA PULSE</span>
      </ReportLink>
      <nav className="report-nav" aria-label="Разделы аналитики" ref={navRef}>
        <span className="report-nav-pill" aria-hidden />
        {tabs.map(({ key, icon, label }) => {
          const name = isPerson && key === "clients" ? "Покупатели" : label;
          return <ReportLink navigate={navigate} key={key} to={href(key)} target="heading" section={key} current={activeKey === key} defer onPick={() => openSection(key)}>
            <span className={`menu-icon menu-icon-${icon}`} aria-hidden />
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
            {data.comparison && <MonthComparisonPanel comparison={data.comparison} isClient={isClient} isPerson={isPerson} />}
            <div className="report-kpis">
              {[
                { value: fmt.format(vipCount), label: isPerson ? "VIP-покупатели" : isClient ? "VIP-клиенты" : "VIP-домохозяйства", note: "Все VIP-сегменты", icon: UsersRound },
                { value: fmt.format(riskCount), label: "В зоне риска", note: riskSummary ? `Траты в базовом окне · ${money(riskSummary.baseline_spend)}` : "Снизилась частота или выросла пауза", icon: TrendingDown },
                { value: percent(riskPct), label: "Доля VIP в зоне риска", note: `Активных VIP · ${fmt.format(activeCount)}`, icon: Target },
              ].map(({ value, label, note, icon: Icon }, index) => <div className={`report-kpi ${index === 1 ? "highlight-kpi" : ""}`} key={label}>
                <div><span>{label}</span><Icon size={18} aria-hidden /></div>
                <strong>{value}</strong><small>{note}</small>
              </div>)}
            </div>
            <div className="report-grid overview-grid">
              <section className="report-panel">
                <Heading title="Частота покупок">Чеков на {isPerson ? "покупателя" : isClient ? "клиента" : "домохозяйство"} за неделю</Heading>
                {hasTrend ? <><TrendChart trend={data.trend} /><Legend items={[["Активные VIP", "#747b90"], ["В зоне риска", "#5141d8"]]} /></>
                  : <State title="Динамики за этот период нет" />}
              </section>
              <section className="report-panel">
                <Heading title="Изменение корзины">{selected ? `${unit} #${selected.id} · расходы по категориям, ₽` : "Расходы по категориям, ₽"}</Heading>
                {missingClient || (categories.length ? <><BasketChart categories={categories.slice(0, 5)} />
                  <Legend items={[["Ранее, в среднем", "#969ab2"], ["Последний чек", "#5141d8"]]} /></>
                  : <State title="Категорий в срезе нет" />)}
                {selected && <ReportLink navigate={navigate} to={href("baskets", { client: selected.id })} className="report-link panel-link" target="heading">Состав корзины <ArrowRight size={15} aria-hidden /></ReportLink>}
                {unavailableClient && <ReportLink navigate={navigate} to={href("clients")} className="report-link panel-link" target="heading">Открыть реестр <ArrowRight size={15} aria-hidden /></ReportLink>}
              </section>
            </div>
            <section className="report-panel">
              <div className="report-panel-row"><Heading title={isPerson ? "Покупатели в зоне риска" : "Клиенты в зоне риска"}>{isPerson ? "Покупатели" : isClient ? "Клиенты" : "Домохозяйства"} с наибольшими тратами за период RFM. Стрелка показывает переход от базового к текущему окну.</Heading>
                <ReportLink navigate={navigate} to={href("clients")} className="report-link" target="heading">Открыть реестр <ArrowUpRight size={15} aria-hidden /></ReportLink>
              </div>
              {riskList.length ? <ClientTable navigate={navigate} clientHref={clientHref} selectedId={selectedId} rows={riskList.slice(0, 6)} isPerson={isPerson} overview /> : <State title="VIP в зоне риска в этом срезе отсутствуют" />}
            </section>
            {!!data.segments?.length && <SegmentComparison segments={data.segments} isClient={isClient} isPerson={isPerson} />}
          </>}

          {tab.key === "clients" && <div className="report-grid registry-grid">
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
                {unavailableClient ? clientSelect : selected && <Segment segment={selected.segment} />}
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

          {tab.key === "baskets" && <div className="report-grid basket-grid">
            <section className="report-panel">
              <div className="report-panel-row">
                <Heading title="Расходы по категориям">Последняя покупка и среднее по предыдущим чекам, ₽</Heading>
                {clientSelect}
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
    {!!lines.length && <details className="basket-lines">
      <summary>Товарные строки · {fmt.format(lines.length)}</summary>
      {lines.some(line => line.unit_price != null) && <p className="report-hint">Цена за единицу рассчитана как сумма строки, делённая на количество.</p>}
      <ScrollableTable label="Товарные строки чека">
        <table className="client-table basket-line-table" aria-label="Товарные строки чека">
          <thead><tr>{["id_строки", "номер_чека", "дата_время", "точка_питания", "блюдо", "категория", "количество", "цена_за_единицу", "сумма_строки"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{lines.map(line => <tr key={line.source_row}>
            <td>{line.source_row}</td><td>{line.basket_id ?? totals?.basket_id ?? "—"}</td>
            <td>{line.purchase_datetime || totals?.purchase_day || "—"}</td>
            <td>{line.store_id != null && line.store_id !== "" ? `Магазин №${line.store_id}` : "—"}</td>
            <td>{line.product_name?.trim() || line.category}{!line.product_name?.trim() && line.product_id && <small className="basket-product-id">Товар №{line.product_id}</small>}</td>
            <td>{line.category}</td><td>{quantity(line.quantity)}</td><td>{money(line.unit_price)}</td><td>{money(line.sales_value)}</td>
          </tr>)}</tbody>
        </table>
      </ScrollableTable>
    </details>}
  </section>;
}
