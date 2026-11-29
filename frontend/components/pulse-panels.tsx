"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  availabilityLabel,
  formatCount,
  formatKopecks,
  formatShare,
  PULSE_SECTIONS,
} from "../data/pulse/contract.ts";
import { PAYBACK_EXAMPLE, calculatePayback, kopecksNumber, rationalNumber, type PaybackInput } from "../data/pulse/payback.ts";
import type { InsightsHref } from "../data/insights-types";
import type { PulseExample, PulseView, PublicFlow } from "../data/pulse/view.ts";
import type { OutageReport } from "../data/pulse/outage.ts";
import { receiptColumns } from "./receipt-columns";
import { ReceiptDisclosure } from "./receipt-disclosure";

function Go({ to, open, children, control = false }: { to: string; open: (path: string) => void; children: ReactNode; control?: boolean }) {
  return <Link href={to} className={control ? "pulse-control" : "report-link"} prefetch={false} scroll={false}
    onClick={(event) => { if (event.detail > 0) event.currentTarget.blur(); }}
    onNavigate={(event) => { event.preventDefault(); open(to); }}>{children}</Link>;
}

function signed(kopecks: number) {
  const text = formatKopecks(Math.abs(kopecks));
  if (kopecks > 0) return `+${text}`;
  if (kopecks < 0) return `−${text}`;
  return text;
}

function Status({ value }: { value: string }) {
  return <p className="pulse-status">{availabilityLabel[value as keyof typeof availabilityLabel] ?? value}</p>;
}

function Method({ children }: { children: ReactNode }) {
  return <details className="pulse-method"><summary>Как посчитано</summary><p>{children}</p></details>;
}

function Lines({ example }: { example: PulseExample }) {
  if (!example.lines.length) return null;
  return <ReceiptDisclosure key={example.basketId} count={example.lines.length} expanded>
    <p className="leadership-note">{example.role}. Доступно чеков: {formatCount(example.available)}. Показан первый по дате и номеру, чек №{example.basketId}.</p>
    <div className="pixel-table"><div className="client-table-wrap" role="region" tabIndex={0} aria-label={example.role}>
      <table className="client-table basket-line-table">
        <thead><tr>{receiptColumns.map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{example.lines.map((line) => <tr key={line.source_row}>
          <td>{line.source_row}</td><td>{line.basket_id}</td><td>{line.purchase_datetime || example.day}</td>
          <td>{line.store_id ? `Магазин №${line.store_id}` : "—"}</td>
          <td>{line.product_name.trim() || line.category}</td>
          <td>{line.category}</td><td>{formatCount(line.quantity)}</td><td>{line.unit_price == null ? "—" : formatKopecks(Math.round(line.unit_price * 100))}</td>
          <td>{formatKopecks(Math.round(line.sales_value * 100))}</td>
        </tr>)}</tbody>
      </table>
    </div></div>
  </ReceiptDisclosure>;
}

function BuyerList({ buyers, total, href, open }: {
  buyers: { id: string; habitDays: number | null; note: string }[];
  total: number;
  href: InsightsHref;
  open: (path: string) => void;
}) {
  if (!total) return <p className="leadership-note">Выберите строку, чтобы открыть покупателей.</p>;
  return <div className="pixel-table">
    <p className="leadership-note">Показаны {formatCount(buyers.length)} из {formatCount(total)}. Один ID может объединять покупки семьи.</p>
    <div className="client-table-wrap" role="region" tabIndex={0} aria-label="Покупатели группы">
      <table className="client-table">
        <thead><tr><th scope="col">Человек</th><th scope="col">Наблюдение</th></tr></thead>
        <tbody>{buyers.map((buyer) => <tr key={buyer.id}>
          <th scope="row"><Go to={href({ buyer: buyer.id })} open={open}>#{buyer.id}</Go></th>
          <td>{buyer.note}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

export function PulseHub({ href, open, preview, date }: {
  href: InsightsHref;
  open: (path: string) => void;
  preview?: Extract<PulseView, { kind: "preview" }> | null;
  date: string;
}) {
  const [outage, setOutage] = useState<OutageReport | null>(preview?.outage ?? null);
  const [waiting, setWaiting] = useState(!preview?.outage);
  const [note, setNote] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(window.location.search);
    params.set("section", "outage");
    params.set("date", date);
    setWaiting(true);
    fetch(`/api/pulse?${params}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((body: PulseView | null) => {
        if (body?.kind === "outage") setOutage(body.report);
        else if (body?.kind === "unavailable") setNote(body.explanation);
      })
      .catch(() => undefined)
      .finally(() => setWaiting(false));
    return () => controller.abort();
  }, [date, preview?.weekday?.bounds.currentStart]);
  const weekday = preview?.weekday;
  return <section className="report-panel pulse-hub" aria-label="Аналитические переходы">
    <div className="panel-heading">
      <h2>Куда смотреть дальше</h2>
      <p>Период и фильтры сводки сохраняются в ссылке. Подробности открываются отдельно.</p>
    </div>
    {weekday && <div className="pulse-trio" aria-label="Поправка на календарь">
      <div><span>Факт</span><strong>{signed(weekday.totalDifferenceKopecks)}</strong></div>
      <div><span>Календарь</span><strong>{signed(weekday.calendarDifferenceKopecks)}</strong></div>
      <div><span>После поправки</span><strong>{signed(weekday.remainingDifferenceKopecks)}</strong></div>
    </div>}
    <div className="pulse-links">
      {PULSE_SECTIONS.map((item) => <Go key={item.key} control to={href({ section: item.key, candidate: null, buyer: null, destination: null })} open={open}>{item.title}</Go>)}
    </div>
    <div aria-live="polite">
      {waiting && <p className="leadership-note">Считаем сигналы по полным неделям.</p>}
      {note && <p className="leadership-note">{note}</p>}
      {outage && <OutageList report={{ ...outage, signals: outage.signals.slice(0, 3) }} href={href} open={open} compact />}
    </div>
  </section>;
}

function OutageList({ report, href, open, compact = false }: {
  report: OutageReport; href: InsightsHref; open: (path: string) => void; compact?: boolean;
}) {
  if (!report.signals.length) return <p className="leadership-note">{report.explanation}</p>;
  return <div className="pulse-signals">
    {report.networkContext && <p className="leadership-note">Похожее снижение видно в нескольких точках: это сетевой контекст, а не только локальный сбой.</p>}
    {report.signals.map((signal) => <article key={`${signal.storeId}-${signal.category}`} className="pulse-signal">
      <h3>Магазин №{signal.storeId} · {signal.category}</h3>
      <p>{signal.localSignal ? "Локальный сигнал" : availabilityLabel[signal.availability]} · неделя {signal.windowStart}</p>
      <p>Сейчас {signal.currentShare == null ? "—" : `${formatCount(signal.currentShare * 100)}%`}, типично {signal.historicalMedian == null ? "—" : `${formatCount(signal.historicalMedian * 100)}%`}</p>
      <p>Без категории {formatShare(signal.numerator, signal.denominator)} · контрольных точек {formatCount(signal.controlStores)}</p>
      {!compact && <p>{signal.explanation}</p>}
      <Go to={href({ section: "outage", signalStore: signal.storeId, signalCategory: signal.category, store: signal.storeId, category: signal.category })} open={open}>Открыть сигнал</Go>
    </article>)}
  </div>;
}

function FlowScreen({ report, href, open }: { report: PublicFlow; href: InsightsHref; open: (path: string) => void }) {
  const cards = [
    ["Вернулись в точку", report.returned, report.base, "Знаменатель — вся база"],
    ["Только другие магазины", report.flowed, report.base, "Знаменатель — вся база"],
    ["В сети среди не вернувшихся", report.flowed, report.flowed + report.absent, "Знаменатель — те, кто не вернулся в точку"],
  ] as const;
  return <div className="pulse-stack">
    <Status value={report.availability} />
    <p className="leadership-note">Магазин №{report.storeId}. База {formatCount(report.base)}. В сети остались {report.stayedInNetworkShare == null ? "—" : `${formatCount(report.stayedInNetworkShare * 100)}%`} от базы.</p>
    <div className="pulse-trio">{cards.map(([label, numerator, denominator, note]) => <div key={label}>
      <span>{label}</span><strong>{formatShare(numerator, denominator)}</strong><small>{note}</small>
    </div>)}</div>
    <p className="leadership-note">Выручка группы в исходной точке за первый месяц {formatKopecks(report.revenueBaselineKopecks)}. В других точках за второй месяц {formatKopecks(report.revenueElsewhereKopecks)}. Это оборот группы в двух областях, не потеря сети.</p>
    <div className="pixel-table"><div className="client-table-wrap" role="region" tabIndex={0} aria-label="Точки назначения">
      <table className="client-table">
        <thead><tr><th scope="col">Куда</th><th scope="col">Люди</th><th scope="col">Доля перетока</th><th scope="col">Уже были в первом месяце</th><th scope="col">Основная точка</th></tr></thead>
        <tbody>{report.destinations.map((row) => <tr key={row.storeId}>
          <th scope="row"><Go to={href({ destination: row.storeId, buyer: null })} open={open}>Магазин №{row.storeId}</Go></th>
          <td>{formatCount(row.buyers)}</td><td>{formatShare(row.buyers, report.flowed)}</td>
          <td>{formatCount(row.seenInBaseline)}</td><td>{formatCount(row.primaryBuyers)}</td>
        </tr>)}</tbody>
      </table>
    </div></div>
    <p className="leadership-note">Режим «Основная точка в текущем месяце» сходится с группой перетока: {formatCount(report.primaryTotals)} из {formatCount(report.flowed)}. Один человек может войти в несколько точек.</p>
    <BuyerList buyers={report.buyers} total={report.buyerTotal} href={href} open={open} />
    {report.examples.map((example) => <Lines key={example.role} example={example} />)}
    <Method>{report.explanation}</Method>
  </div>;
}

function PaybackField({ label, value, setValue, suffix, whole = false }: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  suffix: string;
  whole?: boolean;
}) {
  const id = useId();
  return <div className="grid min-w-0 content-start gap-2">
    <label className="text-sm font-semibold" htmlFor={id}>{label}</label>
    <div className="pixel-field payback-field grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center">
      <input id={id} aria-describedby={`${id}-unit`} inputMode={whole ? "numeric" : "decimal"} value={value}
        className="min-h-11 min-w-0 bg-transparent px-3 py-2 tabular-nums"
        onChange={event => setValue(event.target.value)} />
      <span id={`${id}-unit`} className="pe-3 text-xs text-[var(--report-muted)]">{suffix}</span>
    </div>
  </div>;
}

function PaybackScreen({ groupSize }: { groupSize: number | null }) {
  const [group, setGroup] = useState(String(groupSize ?? PAYBACK_EXAMPLE.groupSize));
  const [contact, setContact] = useState("20");
  const [fixed, setFixed] = useState("0");
  const [check, setCheck] = useState("2000");
  const [margin, setMargin] = useState("26");
  const [kind, setKind] = useState<"absolute" | "percent">("absolute");
  const [discount, setDiscount] = useState("200");
  const [organic, setOrganic] = useState("10");
  const [qBase, setQBase] = useState("20");
  const [qInc, setQInc] = useState("100");
  const money = (value: string) => {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null;
  };
  const rate = (value: string) => {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? Math.round(parsed * 100) : null;
  };
  const groupNumber = /^\d+$/.test(group) ? Number(group) : null;
  const rates = [rate(margin), rate(organic), rate(qBase), rate(qInc)];
  const amounts = [money(contact), money(fixed), money(check)];
  const discountRate = kind === "percent" ? rate(discount) : 0;
  const discountMoney = kind === "absolute" ? money(discount) : 0;
  const ready = groupNumber != null && amounts.every((item) => item != null) && rates.every((item) => item != null) && discountRate != null && discountMoney != null;
  const input: PaybackInput | null = ready ? {
    groupSize: groupNumber,
    contactKopecks: amounts[0] ?? 0,
    fixedKopecks: amounts[1] ?? 0,
    checkKopecks: amounts[2] ?? 0,
    marginBps: rates[0] ?? 0,
    discount: kind === "absolute" ? { kind, kopecks: discountMoney ?? 0 } : { kind, bps: discountRate ?? 0 },
    organicRateBps: rates[1] ?? 0,
    organicDiscountRateBps: rates[2] ?? 0,
    incrementalDiscountRateBps: rates[3] ?? 0,
  } : null;
  const result = input ? calculatePayback(input) : null;
  return <div className="@container">
    <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <form className="report-panel @container" aria-labelledby="payback-inputs" onSubmit={event => event.preventDefault()}>
        <div className="panel-heading">
          <h2 id="payback-inputs">Параметры кампании</h2>
          <p>Результат обновляется при изменении параметров.</p>
        </div>
        <div className="grid items-end gap-4 @xs:grid-cols-2">
          <PaybackField label="Размер группы" value={group} setValue={setGroup} suffix="человек" whole />
          <PaybackField label="Стоимость одного контакта" value={contact} setValue={setContact} suffix="₽" />
          <PaybackField label="Средний чек до скидки" value={check} setValue={setCheck} suffix="₽" />
          <PaybackField label="Маржа до скидки" value={margin} setValue={setMargin} suffix="%" />
        </div>
        <fieldset className="grid min-w-0 gap-3 border-t border-[var(--report-border)] pt-3">
          <legend className="pe-3 text-sm font-semibold">Скидка на одну покупку</legend>
          <div className="grid gap-2 @xs:grid-cols-2">
            <label className="pixel-field payback-option flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm">
              <input type="radio" className="shrink-0 accent-[var(--report-accent-text)]" name="discount-kind"
                checked={kind === "absolute"} onChange={() => { setKind("absolute"); setDiscount("200"); }} />
              Сумма, ₽
            </label>
            <label className="pixel-field payback-option flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm">
              <input type="radio" className="shrink-0 accent-[var(--report-accent-text)]" name="discount-kind"
                checked={kind === "percent"} onChange={() => { setKind("percent"); setDiscount("10"); }} />
              Процент от чека
            </label>
          </div>
          <PaybackField label={kind === "percent" ? "Процент скидки" : "Сумма скидки"}
            value={discount} setValue={setDiscount} suffix={kind === "percent" ? "%" : "₽"} />
          {result && kind === "percent" && result.status !== "invalid" &&
            <p className="leadership-note">На одну покупку {formatKopecks(kopecksNumber(result.discountKopecks))}.</p>}
        </fieldset>
        <details className="pulse-method border-t border-[var(--report-border)] pt-1">
          <summary className="content-center">Уточнить допущения</summary>
          <div className="grid items-end gap-4 pt-2 @xs:grid-cols-2">
            <PaybackField label="Фиксированные расходы" value={fixed} setValue={setFixed} suffix="₽" />
            <PaybackField label="Доля покупок без предложения" value={organic} setValue={setOrganic} suffix="%" />
            <PaybackField label="Покупки без предложения со скидкой" value={qBase} setValue={setQBase} suffix="%" />
            <PaybackField label="Дополнительные покупки со скидкой" value={qInc} setValue={setQInc} suffix="%" />
          </div>
        </details>
      </form>
      <section className="report-panel @container" aria-labelledby="payback-results">
        <div className="panel-heading">
          <h2 id="payback-results">Результат сценария</h2>
        </div>
        {!result && <p className="leadership-note" role="status">Проверьте поля. Размер группы должен быть целым числом, доли — от 0 до 100, суммы — не меньше нуля.</p>}
        {result?.status === "invalid" && <ul className="grid gap-2 text-sm" role="status">{result.errors.map(error => <li key={error}>{error}</li>)}</ul>}
        {result && result.status !== "invalid" && <>
          <dl className="grid gap-4 text-sm tabular-nums">
            <div className="pixel-field payback-hero grid gap-2 p-4">
              <dt>Порог дополнительных покупок</dt>
              <dd className="text-[var(--report-accent-text)]">
                <output className="font-[family-name:var(--report-display)] text-[clamp(1.125rem,7cqi,2.5rem)] leading-tight font-semibold [overflow-wrap:anywhere]">
                  {result.threshold == null ? "Недостижим" : formatCount(Number(result.threshold))}
                </output>
              </dd>
            </div>
            <div className="grid gap-3 @xs:grid-cols-2">
              <div>
                <dt className="text-[var(--report-muted)]">Прибыль на пороге</dt>
                <dd className="mt-1 text-lg font-semibold">{result.profitAtThreshold == null ? "—" : signed(kopecksNumber(result.profitAtThreshold))}</dd>
              </div>
              <div>
                <dt className="text-[var(--report-muted)]">На одну покупку ниже</dt>
                <dd className="mt-1 text-lg font-semibold">{result.profitBelow == null ? "—" : signed(kopecksNumber(result.profitBelow))}</dd>
              </div>
            </div>
          </dl>
          <div className="grid gap-3 border-t border-[var(--report-border)] pt-3">
            <h3 className="text-sm">Расходы и вклад покупки</h3>
            <dl className="grid gap-2 text-sm tabular-nums">
              {[
                ["Контакты", formatKopecks(kopecksNumber(result.contactCost))],
                ["Фиксированные расходы", formatKopecks(kopecksNumber(result.fixedCost))],
                ["Скидки на покупки без предложения", formatKopecks(kopecksNumber(result.organicDiscountCost))],
                ["Вклад дополнительной покупки", formatKopecks(kopecksNumber(result.incrementalMargin))],
              ].map(([label, value]) => <div className="grid grid-cols-[minmax(0,1fr)_fit-content(50%)] items-baseline gap-3" key={label}>
                <dt className="text-[var(--report-muted)]">{label}</dt>
                <dd className="text-right font-semibold [overflow-wrap:anywhere]">{value}</dd>
              </div>)}
            </dl>
          </div>
          <div className="grid gap-2 border-t border-[var(--report-border)] pt-3">
            <p className="leadership-note">Ожидаемые покупки без предложения — {formatCount(rationalNumber(result.organicOrdersNumerator, result.organicOrdersDenominator))}. Всего на пороге — {result.totalOrdersNumerator == null ? "—" : formatCount(rationalNumber(result.totalOrdersNumerator, result.totalOrdersDenominator))}. Нужный прирост — {result.liftPp == null ? "—" : `${formatCount(result.liftPp)} п. п.`}</p>
            {result.exceedsGroup && <p className="leadership-note">Порог выше размера группы. В расчёте учитывается одна покупка на человека.</p>}
            {result.status === "unreachable" && <p className="leadership-note">При этих расходах и вкладе покупки порог недостижим.</p>}
            {result.status === "zero_cost" && <p className="leadership-note">При нулевых расходах дополнительные покупки для окупаемости не нужны.</p>}
            <Method>{result.notes.join(" ")} Методика {result.methodVersion}.</Method>
          </div>
        </>}
      </section>
    </div>
  </div>;
}

export function PulseScreen({ view, href, open, groupSize }: {
  view?: PulseView | null;
  href: InsightsHref;
  open: (path: string) => void;
  groupSize?: number | null;
}) {
  if (!view || view.kind === "unavailable" || view.kind === "preview") {
    return <div className="pulse-stack">
      <p className="leadership-note">{view && view.kind === "unavailable" ? view.explanation : "Публикация для этого разбора недоступна."}</p>
      <Go to={href({ section: "leadership" })} open={open}>Вернуться к сводке</Go>
    </div>;
  }
  return <div className="pulse-stack">
    <Go to={href({ section: "leadership", candidate: null, buyer: null, destination: null, weekday: null })} open={open}>Вернуться к сводке</Go>
    {view.kind === "flow" && <FlowScreen report={view.report} href={href} open={open} />}
    {view.kind === "outage" && <div className="pulse-stack"><Status value={view.report.availability} /><OutageList report={view.report} href={href} open={open} /><Method>{view.report.explanation}</Method></div>}
    {view.kind === "payback" && <PaybackScreen key={String(groupSize ?? view.groupSize ?? "example")} groupSize={groupSize ?? view.groupSize} />}
  </div>;
}
