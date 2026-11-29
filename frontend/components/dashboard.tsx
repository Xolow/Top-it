"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, useTransition, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  ArrowRight, ArrowUpRight, CircleAlert,
  Search, Target, TrendingDown, UsersRound, X,
} from "lucide-react";
import { DataPulseLogo } from "./data-pulse-logo";
import { PixelMenu } from "./pixel-menu";
import { BasketChart, VisitChart, date, money } from "./charts";
import { ACTIVE, RISK, SHORT, SegmentLabel } from "./customer-segment";
import { ComparisonInsights, HistoricalValidation, PrioritiesPanel, revenueFactors } from "./insights";
import { LeadershipPanel } from "./leadership";
import { LeadershipFilters } from "./leadership-filters";
import { PulseHub, PulseScreen } from "./pulse-panels";
import { receiptColumns } from "./receipt-columns";
import { ReceiptDisclosure } from "./receipt-disclosure";
import { VipSpendTable } from "./vip-spend-table";
import { WidgetBoard, type OverviewWidget } from "./widget-board";
import type { BuyerEvidence, ScopedReceipt } from "../data/analytics";
import type { InsightsFilters, InsightsHref, LeadershipReport, OverviewReport, PriorityRow, ValidationRow } from "../data/insights-types";
import { pulseSection } from "../data/pulse/contract.ts";
import type { PulseView } from "../data/pulse/view.ts";
import type { BasketLine, Category, DashboardSlice, Detail, MonthComparison, Person, SegmentSummary } from "../data/types";

const tabs: { key: string; label: string; title: string; description: string }[] = [
  { key: "overview", label: "Обзор", title: "Уходящие лидеры", description: "Изменения в покупках VIP-домохозяйств" },
  { key: "clients", label: "Клиенты", title: "Домохозяйства", description: "Реестр VIP, сигналы риска и история покупок" },
  { key: "baskets", label: "Корзины", title: "Состав корзины", description: "Последний чек в сравнении с предыдущими покупками" },
  { key: "validation", label: "Проверка риска", title: "Проверка риска", description: "Как отбор сработал на следующих покупках" },
  { key: "priorities", label: "Приоритеты", title: "Приоритеты", description: "Покупатели для углублённого анализа" },
  { key: "retention", label: "Удержание", title: "План удержания", description: "Сопоставимые группы и эксперименты для проверки гипотез" },
  { key: "leadership", label: "Сводка", title: "Сводка руководителя", description: "Изменения продаж и точки для проверки" },
];
const sortOptions = [
  { key: "spend", label: "Траты по убыванию", compare: (a: Person, b: Person) => b.total - a.total },
  { key: "pause", label: "Пауза по убыванию", compare: (a: Person, b: Person) => b.pause - a.pause },
  { key: "frequency", label: "Снижение частоты", compare: (a: Person, b: Person) => (b.base - b.now) - (a.base - a.now) },
  { key: "id", label: "ID по возрастанию", compare: (a: Person, b: Person) => a.id.localeCompare(b.id, "ru", { numeric: true }) },
  { key: "avg", label: "Средний чек по убыванию", compare: (a: Person, b: Person) => (b.avg ?? 0) - (a.avg ?? 0) },
];
const SIDEBAR_KEY = "datapulse-sidebar";
const SIDEBAR_MIN = 256;
const SIDEBAR_MAX = 440;
const SIDEBAR_DEFAULT = 288;
const SIDEBAR_COLLAPSE = SIDEBAR_MIN - 40;
const SIDEBAR_COMPACT = 88;
const SIDEBAR_HYSTERESIS = 12;
const clampSidebar = (width: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)));
const previewWidth = (width: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_COMPACT, Math.round(width)));
const subscribeHydration = () => () => {};
const hydrationClient = () => true;
const hydrationServer = () => false;
function readSidebar(): { width: number; compact: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? "") as { width?: number; closed?: boolean };
    const width = typeof saved.width === "number" && Number.isFinite(saved.width) ? clampSidebar(saved.width) : SIDEBAR_DEFAULT;
    return { width, compact: saved.closed === true };
  } catch {
    return { width: SIDEBAR_DEFAULT, compact: false };
  }
}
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
function State({ title, children, alert = false }: { title: string; children?: ReactNode; alert?: boolean }) {
  return <div className={`report-state${alert ? " report-state-alert" : ""}`} role={alert ? "alert" : undefined}>
    {alert ? <CircleAlert size={18} aria-hidden /> : <Search size={18} aria-hidden />}
    <div><strong>{title}</strong>{children && <div className="state-body">{children}</div>}</div>
  </div>;
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="panel-heading"><h2>{title}</h2>{children && <p>{children}</p>}</div>;
}

function Legend({ items }: { items: [string, string][] }) {
  return <div className="report-legend">
    {items.map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}
  </div>;
}

function RecentVisits({ visits, receiptLink }: {
  visits: Detail["visits"]; receiptLink?: (id: string) => ReactNode;
}) {
  if (!visits.length) return <State title="Чеков в срезе нет" />;
  return <ul className="visit-list">
    {visits.map(v => <li key={v.receipt}>
      <div><strong>{date(v.day)}</strong>{receiptLink?.(v.receipt) ?? <span>Чек №{v.receipt}</span>}</div>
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
    onClick={event => event.stopPropagation()}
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
      <tbody>{rows.map(p => <tr key={p.id} data-selected={p.id === selectedId || undefined}
        onClick={() => navigate(clientHref(p.id), "detail")}>
        <th scope="row"><ReportLink navigate={navigate} to={clientHref(p.id)} className="client-id" target="detail"
          current={!overview && p.id === selectedId}>#{p.id}</ReportLink><SegmentLabel segment={p.segment} /></th>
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
  return <div className="pixel-table">
    <div className="client-table-wrap" role="region" tabIndex={0} aria-label={label}>{children}</div>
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
          <th scope="row"><SegmentLabel segment={s.segment} /></th>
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
      <span className="pixel-field">
        <input id={inputId} type="text" value={value} onChange={event => setValue(event.target.value)}
          onFocus={event => event.currentTarget.select()} placeholder="718" autoComplete="off" spellCheck={false} enterKeyHint="search" />
      </span>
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

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sliceKind(section: string) {
  if (section === "overview") return "overview";
  if (section === "clients" || section === "baskets") return "split";
  if (section === "leadership") return "leadership";
  if (section === "retention") return "retention";
  return "sheet";
}

function SliceSkeleton({ section }: { section: string }) {
  const kind = sliceKind(section);
  if (kind === "overview") {
    return <div className="slice-skeleton slice-skeleton-overview" aria-hidden="true">
      <div className="sk" /><div className="sk" /><div className="sk" /><div className="sk" /><div className="sk" />
    </div>;
  }
  if (kind === "split") {
    return <div className="slice-skeleton slice-skeleton-split" aria-hidden="true">
      <div className="sk sk-main" />
      <div className="slice-skeleton-stack"><div className="sk sk-side" /><div className="sk sk-side" /></div>
    </div>;
  }
  if (kind === "leadership") {
    return <div className="slice-skeleton slice-skeleton-leadership" aria-hidden="true">
      <div className="sk sk-filters" />
      <div className="slice-skeleton-kpis"><div className="sk" /><div className="sk" /><div className="sk" /><div className="sk" /></div>
      <div className="sk sk-panel" /><div className="sk sk-panel" />
    </div>;
  }
  if (kind === "retention") {
    return <div className="slice-skeleton" aria-hidden="true">
      <div className="slice-skeleton-cards"><div className="sk" /><div className="sk" /><div className="sk" /></div>
      <div className="slice-skeleton-split"><div className="sk sk-side" /><div className="sk sk-side" /></div>
    </div>;
  }
  return <div className="slice-skeleton" aria-hidden="true">
    <div className="sk sk-sheet" />
  </div>;
}

type ExactReceipt = {
  id: string;
  buyerId?: string;
  data?: ScopedReceipt & { lines: BasketLine[] };
};

export function Dashboard({ data, dates, comparisons, initialSection, selectedId, unavailableClient, detail,
  filters, overview, leadership, evidence, exactReceipt, validationRows, priorities, pulse }: {
  data: DashboardSlice; dates: string[]; comparisons: Record<string, MonthComparison>; initialSection?: string; selectedId?: string; unavailableClient?: string;
  detail?: Detail;
  filters: InsightsFilters; overview?: OverviewReport; leadership?: LeadershipReport; evidence?: BuyerEvidence; validationRows: ValidationRow[];
  exactReceipt?: ExactReceipt;
  priorities?: { rows: PriorityRow[]; total: number };
  pulse?: PulseView | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const pendingRef = useRef(false);
  pendingRef.current = pending;
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState("");
  const [sort, setSort] = useState(sortOptions[0].key);
  const focusAfter = useRef("");
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const separatorRef = useRef<HTMLDivElement>(null);
  const sidebarDrag = useRef<SidebarDrag | null>(null);
  const [sidebarState, setSidebarState] = useState({ width: SIDEBAR_DEFAULT, compact: false, ready: false });
  const sidebarWidthRef = useRef(SIDEBAR_DEFAULT);
  const hydrated = useSyncExternalStore(subscribeHydration, hydrationClient, hydrationServer);
  if (hydrated && !sidebarState.ready) {
    const saved = readSidebar();
    sidebarWidthRef.current = saved.width;
    setSidebarState({ width: saved.width, compact: saved.compact, ready: true });
  }
  const sidebarWidth = sidebarState.width;
  const sidebarCompact = sidebarState.compact;
  const pulseTab = pulseSection(initialSection);
  const mainTab = tabs.find(({ key }) => key === initialSection);
  const tab = pulseTab ?? mainTab ?? tabs[0];
  const navKey = pulseTab ? "leadership" : tab.key;
  const [activeKey, setActiveKey] = useState(navKey);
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
  const shortCount = data.segments?.find(s => s.segment === SHORT)?.vip_households ?? segmentCounts.get(SHORT) ?? 0;
  const vipCount = data.segments?.length ? data.segments.reduce((count, row) => count + row.vip_households, 0) : data.people.length;
  const riskCount = riskSummary?.vip_households ?? riskList.length;
  const riskPct = riskSummary?.share_of_vip_pct ?? (vipCount ? 100 * riskCount / vipCount : null);
  const activeCount = data.segments?.find(s => s.segment === ACTIVE)?.vip_households ?? segmentCounts.get(ACTIVE) ?? 0;
  const categories = [...(detail?.categories ?? [])].sort((a, b) => Math.max(b.last, b.prior ?? 0) - Math.max(a.last, a.prior ?? 0));
  const searchedId = query.trim().replace(/^#\s*/, "");
  const visible = data.people.filter(p => p.id.includes(searchedId) && (!segment || p.segment === segment))
    .sort(sortOptions.find(({ key }) => key === sort)?.compare ?? sortOptions[0].compare);
  const hasTrend = data.trend.some(point => point.active != null || point.risk != null);
  const route = searchParams.toString();
  const monthComparison = overview?.comparison ?? data.comparison;
  const contentRef = useRef<HTMLDivElement>(null);
  const phase = useRef<"idle" | "leaving" | "loading" | "pending">("idle");
  const generation = useRef(0);
  const leaveTimer = useRef(0);
  const titleChanges = useRef(false);
  const [navTick, setNavTick] = useState(0);
  const [sliceMotion, setSliceMotion] = useState<"idle" | "leave" | "enter">("idle");
  const [titleMotion, setTitleMotion] = useState<"idle" | "enter">("idle");
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [skeletonSection, setSkeletonSection] = useState(initialSection ?? "overview");
  const [holdHeight, setHoldHeight] = useState(0);
  const motionAttr = sliceMotion === "leave" ? "leave" : sliceMotion === "enter" ? "enter" : "idle";

  useEffect(() => {
    if (pending || !focusAfter.current) return;
    const target = focusAfter.current === "detail" ? detailHeading.current ?? heading.current : heading.current;
    focusAfter.current = "";
    target?.focus();
  }, [pending, route]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  useEffect(() => {
    if (phase.current !== "loading" && phase.current !== "pending") return;
    if (pending) {
      phase.current = "pending";
      return;
    }
    if (phase.current !== "pending") {
      const timer = window.setTimeout(() => {
        if (phase.current !== "loading" || pendingRef.current) return;
        phase.current = "idle";
        setShowSkeleton(false);
        setHoldHeight(0);
        setSliceMotion("enter");
        setTitleMotion(titleChanges.current ? "enter" : "idle");
      }, 50);
      return () => window.clearTimeout(timer);
    }
    phase.current = "idle";
    setShowSkeleton(false);
    setHoldHeight(0);
    setSliceMotion("enter");
    setTitleMotion(titleChanges.current ? "enter" : "idle");
  }, [pending, route, navTick]);

  useEffect(() => {
    if (sliceMotion !== "enter") return;
    const timer = window.setTimeout(() => {
      setSliceMotion(current => current === "enter" ? "idle" : current);
      setTitleMotion(current => current === "enter" ? "idle" : current);
    }, prefersReducedMotion() ? 120 : 320);
    return () => window.clearTimeout(timer);
  }, [sliceMotion]);

  useEffect(() => {
    setActiveKey(navKey);
  }, [navKey]);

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
    if (!sidebarState.ready) return;
    const frame = requestAnimationFrame(() => {
      const shell = shellRef.current;
      if (!shell || shell.dataset.sidebar === "boot") return;
      shell.setAttribute("data-sidebar-ready", "true");
      document.getElementById("sidebar-boot-compact")?.remove();
      document.getElementById("sidebar-boot-open")?.remove();
    });
    return () => cancelAnimationFrame(frame);
  }, [sidebarState.ready]);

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
    setSidebarState(current => ({ ...current, width, compact, ready: true }));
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
    if (destination !== tab.key) params.delete("receipt");
    if (destination === "overview") {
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
    const navSection = pulseSection(section) ? "leadership" : section;
    if (activeKeyRef.current !== navSection) openSection(navSection);
    if (!pending && path === "/?" + route) {
      if (target === "detail") detailHeading.current?.focus();
      if (target === "heading") heading.current?.focus();
      return;
    }
    focusAfter.current = target;
    const destination = new URLSearchParams(path.split("?")[1] ?? "").get("section") || section;
    titleChanges.current = destination !== (initialSection || tab.key);
    const height = contentRef.current?.offsetHeight ?? 0;
    if (height) setHoldHeight(height);
    setSkeletonSection(destination);
    const gen = ++generation.current;
    window.clearTimeout(leaveTimer.current);
    setTitleMotion("idle");
    const depart = () => {
      if (generation.current !== gen) return;
      phase.current = "loading";
      setShowSkeleton(true);
      setSliceMotion("idle");
      setNavTick(tick => tick + 1);
      startTransition(() => router.push(path, { scroll: false }));
    };
    if (prefersReducedMotion()) {
      depart();
      return;
    }
    phase.current = "leaving";
    setShowSkeleton(false);
    setSliceMotion("leave");
    leaveTimer.current = window.setTimeout(depart, 200);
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
          <div className="overview-r1 overview-factor-summary">
            <p>Вклад в изменение выручки</p>
            <dl className="overview-stats">{revenueFactors(overview.summary).map((factor, index) => <div key={factor.label} className={index ? `overview-r${index + 1}` : undefined}>
              <dt>{factor.label}</dt><dd>{signedMoney(factor.displayValue)}</dd>
            </div>)}</dl>
          </div>
          <dl className="overview-stats overview-r4">
            <div><dt>Чеков за месяц</dt><dd>{fmt.format(baseline.purchases)} → {fmt.format(current.purchases)}</dd></div>
            <div className="overview-r5"><dt>Дней в месяце</dt><dd>{fmt.format(baseline.days)} → {fmt.format(current.days)}</dd></div>
          </dl>
        </div> : <p className="overview-note">В сети за эти месяцы покупок нет.</p>,
        details: <ComparisonInsights report={overview} href={insightsHref} />,
      });
    }
    if (monthComparison) widgets.push({
      id: "months", title: "Сравнение месяцев", defaultVisible: !overview, minWidth: 3,
      content: <dl className="overview-stats">
        <div><dt>Чеки</dt><dd>{fmt.format(monthComparison.baseline.purchases)} → {fmt.format(monthComparison.current.purchases)}</dd></div>
        <div className="overview-s1"><dt>Покупатели</dt><dd>{fmt.format(monthComparison.baseline.households)} → {fmt.format(monthComparison.current.households)}</dd></div>
        <div className="overview-s2"><dt>Средний чек</dt><dd>{money(monthComparison.baseline.average_check)} → {money(monthComparison.current.average_check)}</dd></div>
        <div className="overview-s3"><dt>Сумма продаж</dt><dd>{money(monthComparison.baseline.sales)} → {money(monthComparison.current.sales)}</dd></div>
        {overview && <>
          <div className="overview-s4"><dt>Выручка в день</dt><dd>{money(overview.summary.baseline.salesPerDay)} → {money(overview.summary.current.salesPerDay)}</dd></div>
          <div className="overview-s5"><dt>Чеков в день</dt><dd>{fmt.format(overview.summary.baseline.purchasesPerDay)} → {fmt.format(overview.summary.current.purchasesPerDay)}</dd></div>
        </>}
      </dl>,
      details: <MonthComparisonPanel comparison={monthComparison} isClient={isClient} isPerson={isPerson} report={overview} />,
    });
    widgets.push({
      id: "vip", title: "Показатели VIP", defaultWidth: 3, minWidth: 3, defaultHeight: 168,
      content: <dl className="overview-stats">
        <div><dt>Всего VIP</dt><dd>{fmt.format(vipCount)}</dd></div>
        <div><dt>В зоне риска</dt><dd>{fmt.format(riskCount)} · {percent(riskPct)}</dd></div>
        <div className="overview-s1"><dt>Активные VIP</dt><dd>{fmt.format(activeCount)}</dd></div>
        <div className="overview-s2"><dt>Мало истории</dt><dd>{fmt.format(shortCount)}</dd></div>
        {riskSummary && <>
          <div className="overview-s3"><dt>Траты риска</dt><dd>{money(riskSummary.monetary)}</dd></div>
          <div className="overview-s4"><dt>Средний чек риска</dt><dd>{money(riskSummary.average_check)}</dd></div>
          <div className="overview-s5"><dt>Чеки риска</dt><dd>{fmt.format(riskSummary.purchases)}</dd></div>
          <div className="overview-s6"><dt>Базовый месяц</dt><dd>{money(riskSummary.baseline_spend)}</dd></div>
        </>}
      </dl>,
      details: <div className="vip-details @container">
        <dl className="grid min-w-0 gap-3 @xl:grid-cols-3">
          {[
            { value: fmt.format(vipCount), label: isPerson ? "VIP-покупатели" : isClient ? "VIP-клиенты" : "VIP-домохозяйства", note: "Все VIP-сегменты", icon: UsersRound },
            { value: fmt.format(riskCount), label: "В зоне риска", note: riskSummary ? `Траты в базовом окне · ${money(riskSummary.baseline_spend)}` : "Снизилась частота или выросла пауза", icon: TrendingDown },
            { value: percent(riskPct), label: "Доля VIP в зоне риска", note: `Активных VIP · ${fmt.format(activeCount)}`, icon: Target },
          ].map(({ value, label, note, icon: Icon }, index) => <div className="pixel-field vip-kpi p-4" data-highlight={index === 1 ? "" : undefined} key={label}>
            <dt className="flex items-start justify-between gap-2 text-sm font-medium">
              <span>{label}</span>
              <Icon className="shrink-0 text-[var(--report-accent-text)]" size={18} aria-hidden />
            </dt>
            <dd className="mt-2 font-[family-name:var(--report-display)] text-2xl leading-tight font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]">{value}</dd>
            <dd className="mt-2 text-xs leading-normal text-[var(--report-muted)]">{note}</dd>
          </div>)}
        </dl>
        <VipSpendTable people={data.people} clientHref={clientHref}
          baselineLabel={monthComparison ? month(monthComparison.baseline_start) : "Базовый период"}
          currentLabel={monthComparison ? month(monthComparison.current_start) : "Текущий период"} />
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
            <div className="overview-s1"><dt>Давность</dt><dd>{result.recency[filters.goal] ?? "—"} из {result.recency.selected}</dd></div>
            <div className="overview-s2"><dt>Период</dt><dd>{date(result.from)} — {date(result.through)}</dd></div>
          </dl> : <>
            <p>Данных за 28 дней недостаточно</p>
            <p className="overview-line overview-s2">{date(result.from)} — {date(result.through)}</p>
          </>}
          <ReportLink navigate={navigate} to={href("validation")} className="report-link overview-line overview-late">
            Проверка по месяцам <ArrowRight size={15} aria-hidden />
          </ReportLink>
        </div>,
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
          {latestWeek?.day && <p className="overview-line overview-s4">Последняя неделя · {date(latestWeek.day)}</p>}
        </div>
        {hasTrend && <FrequencyPreview trend={data.trend} />}
      </div>,
    }, {
      id: "basket", title: "Изменение корзины", defaultWidth: 4, minWidth: 3, defaultHeight: 168,
      content: <div className="overview-summary">
        <p>{selected ? `${unit} #${selected.id}` : "Категории выбранного покупателя"}</p>
        {categories.length ? <ul className="overview-list overview-basket-list">
          {categories.slice(0, 6).map((category, index) => <li key={category.category} className={index ? `overview-s${index}` : undefined}>
            <span>{category.category}</span><strong>{money(category.prior)} → {money(category.last)}</strong>
          </li>)}
        </ul> : <p>Нет данных по категориям</p>}
      </div>,
      details: <section className="report-panel">
        <Heading title="Изменение корзины">{selected ? `${unit} #${selected.id} · расходы по категориям, ₽` : "Расходы по категориям, ₽"}</Heading>
        {missingClient || (categories.length ? <><BasketChart categories={categories.slice(0, 5)} />
          <Legend items={[["Ранее, в среднем", "var(--chart-baseline)"], ["Последний чек", "var(--report-accent)"]]} /></>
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
        {riskList.length ? <>
          <ul className="overview-list">{riskList.slice(0, 6).map((person, index) => <li key={person.id} className={index ? `overview-s${index}` : undefined}>
            <span>#{person.id}</span><strong>{money(person.total)}</strong>
          </li>)}</ul>
          <p className="overview-line overview-s4">#{riskList[0].id} · пауза {days(riskList[0].pause)} · чеки {fmt.format(riskList[0].base)} → {fmt.format(riskList[0].now)}</p>
        </> : <p>Покупателей в зоне риска нет</p>}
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
        className={index ? `overview-s${index}` : undefined}>
        <dt>{segment.segment}</dt><dd>{fmt.format(segment.households)}</dd>
      </div>)}
      {data.segments.slice(0, 3).map((segment, index) => <div key={`${segment.segment}-spend`} className={`overview-s${index + 3}`}>
        <dt>{segment.segment === RISK ? "Траты риска" : segment.segment === ACTIVE ? "Траты активных" : segment.segment === SHORT ? "Траты, мало истории" : `Траты · ${segment.segment}`}</dt>
        <dd>{money(segment.monetary)}</dd>
      </div>)}
      </dl>,
      details: <SegmentComparison segments={data.segments} isClient={isClient} isPerson={isPerson} />,
    });
    if (data.hypotheses?.length) widgets.push({
      id: "hypotheses", title: hypothesesTitle, defaultVisible: false, minWidth: 3,
      content: <HypothesesPreview results={data.hypotheses} />,
      details: <RetentionContent data={data} href={insightsHref} navigate={navigate} />,
      detailTitle: "План удержания",
      detailSize: "wide",
    });
    return widgets;
  }

  const sidebarBooting = !hydrated || !sidebarState.ready;
  return <div ref={shellRef} className={`report-shell${tab.key === "overview" ? " overview-page" : ""}`}
    data-sidebar={sidebarBooting ? "boot" : sidebarCompact ? "compact" : "open"}
    style={sidebarBooting ? undefined : { ["--sidebar-width" as string]: `${sidebarCompact ? SIDEBAR_COMPACT : sidebarWidth}px` }}>
    <a href="#report-main" className="report-skip">К содержанию</a>
    <aside className="report-sidebar">
      <ReportLink navigate={navigate} to={href("overview")} className="report-brand" target="heading" section="overview">
        <DataPulseLogo />
        <span className="sr-only">DATA PULSE</span>
      </ReportLink>
      <nav className="report-nav" aria-label="Разделы аналитики" ref={navRef}>
        <span className="report-nav-pill" aria-hidden />
        {tabs.map(({ key, label }) => {
          const name = isPerson && key === "clients" ? "Покупатели" : label;
          return <ReportLink navigate={navigate} key={key} to={href(key)} target="heading" section={key} current={activeKey === key}>
            <span className={`menu-icon menu-icon-${key}`} aria-hidden />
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
        <PixelMenu label={data.comparison ? "Сравнение месяцев" : "Дата среза"} value={data.day}
          options={dates.map(day => ({ value: day, label: comparisons[day] ? `${month(comparisons[day].baseline_start)} — ${month(comparisons[day].current_start)}` : showDate(day) }))}
          onChange={day => navigate(href(tab.key, { day }))} />
      </header>
      <div className="report-page" data-title-motion={titleMotion}>
        <div className="report-title">
          <h1 ref={heading} tabIndex={-1}>{isPerson && tab.key === "clients" ? "Покупатели" : isClient && tab.key === "clients" ? "Клиенты" : tab.title}</h1>
          <p>{isPerson && tab.key === "overview" ? "Изменения в покупках VIP-покупателей" : isClient && tab.key === "overview" ? "Изменения в покупках VIP-клиентов" : tab.description}</p>
          <p className="sr-only" role="status">{showSkeleton ? "Загружаем раздел" : ""}</p>
        </div>
        <div ref={contentRef} className="report-content" data-motion={motionAttr} aria-busy={pending || showSkeleton}
          style={showSkeleton && holdHeight ? { minHeight: holdHeight } : undefined}>
          {showSkeleton ? <SliceSkeleton section={skeletonSection} /> : <>
          {tab.key === "overview" && <>
            <WidgetBoard widgets={overviewWidgets()} />
          </>}

          {tab.key === "leadership" && <>
            {leadership ? <>
              <LeadershipFilters report={leadership} filters={filters} href={insightsHref} />
              <LeadershipPanel report={leadership} filters={filters} href={insightsHref} />
            </> : <State title="Сводка руководителя недоступна">Для сводки нужна публикация с календарными месяцами и архивом чеков.</State>}
            <PulseHub href={insightsHref} open={(path) => navigate(path, "heading", "leadership")} preview={pulse?.kind === "preview" ? pulse : null} date={data.day} />
          </>}

          {pulseTab && (leadership ? <LeadershipFilters report={leadership} filters={filters} href={insightsHref} /> : null)}
          {pulseTab && <PulseScreen view={pulse} href={insightsHref} open={(path) => navigate(path, "heading", "leadership")} groupSize={pulse?.kind === "payback" ? pulse.groupSize : null} />}

          {tab.key === "clients" && evidence && <EvidencePanel evidence={evidence} filters={filters} href={insightsHref} person={selected} />}

          {tab.key === "clients" && !evidence && <div className="report-grid registry-grid">
            <section className="report-panel">
              <Heading title="Реестр VIP">Чеки в базовом и текущем окнах показаны через стрелку.</Heading>
              <div className="registry-filters">
                <label className="registry-search"><span className="sr-only">Найти по ID</span><Search size={17} aria-hidden />
                  <input type="search" name="household-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Найти по ID" />
                </label>
                <PixelMenu bare label="Сортировка реестра" value={sort}
                  options={sortOptions.map(option => ({ value: option.key, label: option.label }))}
                  onChange={setSort} />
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
                {unavailableClient ? buyerInput : selected && <SegmentLabel segment={selected.segment} />}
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

          {tab.key === "baskets" && exactReceipt && <ExactReceiptPanel receipt={exactReceipt} unit={unit}
            category={filters.category} navigate={navigate} headingRef={detailHeading}
            backHref={section => insightsHref({
              section, client: exactReceipt.buyerId, receipt: null, drill: exactReceipt.buyerId && !selected ? "1" : null,
            })} />}

          {tab.key === "baskets" && !exactReceipt && evidence && <EvidencePanel evidence={evidence} filters={filters} href={insightsHref} navigate={navigate} buyerInput={buyerInput} />}

          {tab.key === "baskets" && !exactReceipt && !evidence && <div className="report-grid basket-grid">
            <section className="report-panel">
              <div className="report-panel-row">
                <Heading title="Расходы по категориям">Последняя покупка и среднее по предыдущим чекам, ₽</Heading>
                {buyerInput}
              </div>
              {missingClient || (categories.length ? <>
                <BasketChart categories={categories.slice(0, 7)} />
                <Legend items={[["Ранее, в среднем", "var(--chart-baseline)"], ["Последний чек", "var(--report-accent)"]]} />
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
                <RecentVisits visits={detail?.visits ?? []} receiptLink={selected && (receipt => <ReportLink
                  navigate={navigate} to={insightsHref({ section: "baskets", client: selected.id, drill: "1", receipt })}
                  target="detail" className="report-link">Чек №{receipt}</ReportLink>)} />
              </section>
              {detail && <LastBasket detail={detail} />}
            </div>
          </div>}

          {tab.key === "validation" && <HistoricalValidation rows={validationRows} day={data.day} filters={filters} href={insightsHref} />}

          {tab.key === "priorities" && (priorities
            ? <>
              <PrioritiesPanel {...priorities} filters={filters} href={insightsHref} download={download} validation={data.validation} />
              <ReportLink navigate={navigate} to={insightsHref({ section: "payback", n: String(priorities.total) })} section="leadership" target="heading" className="report-link">Рассчитать окупаемость для этой группы</ReportLink>
            </>
            : <State title="Приоритеты недоступны">Обновите публикацию командой make web-data.</State>)}

          {tab.key === "retention" && <RetentionContent data={data} href={insightsHref} navigate={navigate} />}

          </>}
        </div>
      </div>
    </main>
  </div>;
}

const hypothesesTitle = "Гипотезы об изменении покупок";
const hypothesisTitles = [
  {
    key: "category_dropout",
    title: "Пропала привычная категория",
    shortTitle: "Пропала категория",
    signal: "Категории нет в двух последних покупках.",
    limitation: "Два последних чека охватывают короткую часть истории покупок.",
    nextCheck: "Проверить, возвращается ли категория в корзину в следующих покупках.",
  },
  {
    key: "lower_last_basket",
    title: "Чек меньше обычного",
    shortTitle: "Чек снизился",
    signal: "Сумма последнего чека ниже средней по предыдущим покупкам.",
    limitation: "По сумме одного чека нельзя определить, связано ли снижение со скидкой, составом корзины или объёмом покупки.",
    nextCheck: "Проверить, повторяется ли снижение в следующих чеках.",
  },
  {
    key: "stock_up_pause",
    title: "Длинная пауза после закупки",
    shortTitle: "Пауза после закупки",
    signal: "После крупной закупки в категории была длинная пауза.",
    limitation: "Длинная пауза уже учитывается при определении группы риска.",
    nextCheck: "Сравнить паузы после крупных и обычных покупок на новых данных.",
  },
];

type HypothesisResult = NonNullable<DashboardSlice["hypotheses"]>[number];

function HypothesesPreview({ results }: { results: HypothesisResult[] }) {
  const rows = hypothesisTitles.map(hypothesis => ({
    ...hypothesis,
    result: results.find(result => result.hypothesis_key === hypothesis.key),
  }));
  const comparableCount = rows.filter(row => hypothesisDirection(row.result) != null).length;
  const smallCount = rows.filter(row => row.result?.small_sample && hypothesisDirection(row.result) != null).length;

  return <>
    <dl className="overview-stats hypothesis-preview-summary">
      <div><dt>Гипотезы со сравнением</dt><dd>{comparableCount}</dd></div>
      {smallCount > 0 && <div><dt>С малой выборкой</dt><dd>{smallCount}</dd></div>}
    </dl>
    <table className="hypothesis-preview-table" aria-label="Доля покупателей с признаком">
      <thead><tr><th scope="col">Признак</th><th scope="col">В зоне риска</th><th scope="col">Активные VIP</th></tr></thead>
      <tbody>{rows.map(({ key, shortTitle, result }) => <tr key={key}>
        <th scope="row">{shortTitle}</th>
        <td>{percent(result?.risk_pct)}</td>
        <td>{percent(result?.active_pct)}</td>
      </tr>)}</tbody>
      {smallCount > 0 && <tfoot><tr><td colSpan={3}>Гипотезы с малой выборкой: {smallCount}</td></tr></tfoot>}
    </table>
  </>;
}

function hypothesisDirection(result: HypothesisResult | undefined) {
  if (!result || result.risk_total <= 0 || result.active_total <= 0) return null;
  return Math.sign(result.risk_positive * result.active_total - result.active_positive * result.risk_total);
}

function HypothesisConclusion({ result, hypothesis }: {
  result: HypothesisResult;
  hypothesis: (typeof hypothesisTitles)[number];
}) {
  const { risk_positive, risk_total, active_positive, small_sample } = result;
  const direction = hypothesisDirection(result);
  const comparable = direction !== null;
  const observed = !comparable ? "Для сравнения нужны участники в обеих группах." :
    direction > 0 ? "Признак чаще встречался в группе риска." :
    direction < 0 ? "Признак чаще встречался у активных VIP." :
    "Доли в обеих группах одинаковы.";
  const withoutSignal = risk_total - risk_positive;
  const counterpoint = comparable && direction > 0 && active_positive > 0
    ? `У активных VIP признак тоже встречался${withoutSignal > 0
      ? `, а у ${fmt.format(withoutSignal)} из ${fmt.format(risk_total)} участников группы риска его не было`
      : ""}.`
    : "";
  const conclusion = !comparable ? "Данных для вывода пока недостаточно." :
    small_sample ? "Результат предварительный из-за малой выборки." :
    direction > 0 ? "Наблюдение согласуется с гипотезой." :
    "Гипотеза не получила поддержки в этом срезе.";

  return <div className="grid gap-3 border-t border-[var(--report-border)] pt-3 text-sm">
    <div className="grid gap-1">
      <h4 className="font-semibold">Что говорят данные</h4>
      <p>{observed}</p>
      {comparable && <p className="text-[var(--report-muted)]">
        {counterpoint && `${counterpoint} `}{hypothesis.limitation}
      </p>}
    </div>
    <div className="grid gap-1">
      <h4 className="font-semibold">Вывод</h4>
      <p>{conclusion} {comparable && hypothesis.nextCheck}</p>
    </div>
  </div>;
}

function Hypotheses({ data }: { data: DashboardSlice }) {
  return <section className="report-panel hypothesis-panel @container">
    <Heading title={hypothesesTitle}>
      Доли с каждым признаком среди VIP в зоне риска и активных VIP. Группы подобраны по исходной частоте покупок и тратам.
    </Heading>
    <div className="hypothesis-grid grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3">
      {hypothesisTitles.map(h => {
        const result = data.hypotheses?.find(item => item.hypothesis_key === h.key);
        return <article key={h.key} className="grid min-w-0 content-start gap-4 p-4">
          <div className="grid gap-1">
            <h3 className="text-base">{h.title}</h3>
            <p className="text-sm text-[var(--report-muted)]">{h.signal}</p>
          </div>
          {result ? <>
            <dl className="cohort-results grid gap-3 border-t border-[var(--report-border)] pt-3 text-sm tabular-nums">
              {[
                { name: "В зоне риска", positive: result.risk_positive, total: result.risk_total, pct: result.risk_pct, eligible: result.risk_eligible },
                { name: "Активные VIP", positive: result.active_positive, total: result.active_total, pct: result.active_pct, eligible: result.active_eligible },
              ].map(row => <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1" key={row.name}>
                <dt className="font-medium">{row.name}</dt>
                <dd className="text-base font-bold">{percent(row.pct)}</dd>
                {row.pct != null && <dd className="cohort-bar col-span-2" aria-hidden><i style={{ width: `${row.pct}%` }} /></dd>}
                <dd className="col-span-2 text-xs text-[var(--report-muted)]">
                  {row.total ? `${fmt.format(row.positive)} из ${fmt.format(row.total)} с признаком` : "Нет участников для сравнения"}
                  {row.eligible > row.total && ` · всего подходило ${fmt.format(row.eligible)}`}
                </dd>
              </div>)}
            </dl>
            {!!result.small_sample && <p className="cohort-note flex items-start gap-2 text-xs">
              <CircleAlert size={14} className="shrink-0" aria-hidden /> Малая сопоставимая выборка
            </p>}
            <HypothesisConclusion result={result} hypothesis={h} />
          </> : <div className="grid gap-2 border-t border-[var(--report-border)] pt-3 text-sm">
            <h4 className="font-semibold">Вывод</h4>
            <p>Данных по сопоставимым группам пока нет.</p>
          </div>}
        </article>;
      })}
    </div>
  </section>;
}

function RetentionContent({ data, href, navigate }: { data: DashboardSlice; href: InsightsHref; navigate: Navigate }) {
  return <>
    <Hypotheses data={data} />
    <RetentionPlan data={data} href={href} />
    <p><ReportLink navigate={navigate} to={href({ section: "payback" })} section="leadership" target="heading" className="report-link">
      Рассчитать окупаемость контактов
    </ReportLink></p>
  </>;
}

function RetentionPlan({ data, href }: { data: DashboardSlice; href: InsightsHref }) {
  const validation = data.validation;
  return <>
    <section className="report-panel @container">
      <div className="report-panel-row">
        <Heading title="Кого удерживать в первую очередь">
          Среди VIP в зоне риска выше приоритет у покупателей с большим средним чеком базового периода. При равном чеке выше покупатели с большими тратами за тот же период.
        </Heading>
        <Link className="report-link" href={href({ section: "priorities", strategy: "rfm", sort: "average_check", q: null })}>
          Открыть приоритеты по среднему чеку →
        </Link>
      </div>
      <p className="report-hint max-w-[75ch]">
        Средний чек — траты за период, делённые на число чеков. Он показывает ценность одной покупки.
        LTV оценивает вклад клиента за весь срок отношений. Для такой оценки нужны более длинная история, частота покупок и маржа.
      </p>
      <p className="report-hint max-w-[75ch]">
        Один крупный чек может оказаться разовой покупкой. У частых покупателей с небольшим чеком суммарные траты за месяц могут быть выше.
      </p>
      <div className="border-t border-[var(--report-border)] pt-4">
        <h3 className="mb-3">Что проверить в удержании</h3>
        {data.actions?.length ? <div className="grid gap-3 @3xl:grid-cols-3">
          {data.actions.map(action => {
            const evidence = data.hypotheses?.find(result => result.hypothesis_key === action.evidence_key);
            const direction = hypothesisDirection(evidence);
            const status = direction == null ? "Сначала собрать данные для сравнения" :
              evidence?.small_sample ? "Сначала проверить на большей выборке" :
              direction > 0 ? "Кандидат для контрольного теста" : "Сначала перепроверить гипотезу";
            return <article key={action.action_key} className="pixel-field px-4 py-4 [--frame-edge:var(--report-border)] [--frame-fill:var(--report-tint)]">
              <h4 className="text-sm font-semibold">{action.intervention}</h4>
              <p className="mt-2 text-xs font-semibold text-[var(--report-accent-text)]">{status}</p>
              <dl className="mt-3 grid gap-3 text-sm">
                <div><dt className="font-semibold">Кому</dt><dd>{action.target_group}</dd></div>
                {evidence && direction != null && <div>
                  <dt className="font-semibold">Наблюдение</dt>
                  <dd>В зоне риска {fmt.format(evidence.risk_positive)} из {fmt.format(evidence.risk_total)} с признаком. У активных VIP {fmt.format(evidence.active_positive)} из {fmt.format(evidence.active_total)}.</dd>
                </div>}
                <div><dt className="font-semibold">Метрика теста</dt><dd>{action.success_metric}</dd></div>
                {action.measurement && <div><dt className="font-semibold">Как измерить</dt><dd>{action.measurement}</dd></div>}
              </dl>
            </article>;
          })}
        </div> : <p className="report-hint">Для этого среза нет опубликованных сценариев удержания.</p>}
      </div>
    </section>
    <section className="report-panel @container">
      <Heading title="Что позволяет короткий период наблюдений">
        Срез на {showDate(data.day)}
      </Heading>
      <div className="grid gap-4 text-sm @xl:grid-cols-2">
        <div className="grid content-start gap-2">
          <h3>Что видно в данных</h3>
          <p>В рамках доступных чеков можно посчитать траты, средний чек, частоту покупок и доли наблюдаемых признаков в сопоставимых группах.</p>
        </div>
        <div className="grid content-start gap-2">
          <h3>Что требует оговорок</h3>
          <p>Один срез даёт предварительную оценку. Для вывода об устойчивом оттоке, сезонности или LTV нужна более длинная история. Эффект предложения оценивают в тесте с контрольной группой.</p>
        </div>
      </div>
      <p className="report-hint max-w-[75ch]">
        {validation?.available
          ? `Для этого среза доступны 28 дней последующего наблюдения (${showDate(validation.from)} — ${showDate(validation.through)}).`
          : validation?.reason || "Для этого среза нет полного 28-дневного наблюдения после даты отбора."}
        {" "}<Link className="report-link" href={href({ section: "validation" })}>Открыть историческую проверку →</Link>
      </p>
    </section>
  </>;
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

function ExactReceiptPanel({ receipt, unit, category, navigate, headingRef, backHref }: {
  receipt: ExactReceipt;
  unit: string;
  category: string;
  navigate: Navigate;
  headingRef: React.Ref<HTMLHeadingElement>;
  backHref: (section: "baskets" | "clients") => string;
}) {
  const { id, buyerId, data } = receipt;
  const buyer = buyerId ? `${unit} #${buyerId}` : undefined;
  const title = id ? `Чек №${id}` : "Чек";
  return <section className="report-panel">
    <div className="report-panel-row">
      <div className="panel-heading">
        <h2 ref={headingRef} tabIndex={-1}>{data ? title : `${title} недоступен`}</h2>
        {buyer && <p>{buyer}</p>}
      </div>
      <div className="report-panel-row">
        <ReportLink to={backHref("baskets")} navigate={navigate} target="heading" className="report-link">К списку чеков</ReportLink>
        {buyer && <ReportLink to={backHref("clients")} navigate={navigate} target="detail"
          className="report-link">К карточке покупателя</ReportLink>}
      </div>
    </div>
    {data ? <>
      <dl className="rfm-metrics basket-totals">
        <div><dt>Дата покупки</dt><dd>{showDate(data.day)}</dd></div>
        {data.store && <div><dt>Магазин</dt><dd>№{data.store}</dd></div>}
        <div><dt>{category ? "Сумма по категории" : "Сумма чека"}</dt><dd>{money(data.sales)}</dd></div>
      </dl>
      {category && <p className="report-hint">В сумме и строках чека показана категория «{category}».</p>}
      {data.lines.length
        ? <ReceiptLines lines={data.lines} receiptId={data.id} day={data.day} expanded />
        : <State title="Товарные строки недоступны">В публикации доступны сведения о чеке.</State>}
    </> : <State title="В выбранном срезе нет сведений об этом чеке покупателя" alert />}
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
      {person && <SegmentLabel segment={person.segment} />}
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
            <PixelMenu bare label="Чек покупателя" value={selected.id}
              options={receipts.map(receipt => ({
                value: receipt.id,
                label: `${showDate(receipt.day)} · №${receipt.id} · Магазин №${receipt.store} · ${money(receipt.sales)}`,
              }))}
              onChange={receipt => navigate(href({ receipt }))} />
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
  return <ReceiptDisclosure key={receiptId || day} count={lines.length} expanded={expanded}>
    <p className="report-hint">Цена за единицу рассчитана как сумма строки, делённая на количество.</p>
    <ScrollableTable label="Товарные строки чека">
      <table className="client-table basket-line-table" aria-label="Товарные строки чека">
        <thead><tr>{receiptColumns.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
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
  </ReceiptDisclosure>;
}
