"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import {
  availabilityLabel,
  formatCount,
  formatKopecks,
  formatPp,
  formatShare,
  PULSE_SECTIONS,
  WEEKDAY_NAMES,
} from "../data/pulse/contract.ts";
import { PAYBACK_EXAMPLE, calculatePayback, kopecksNumber, rationalNumber, type PaybackInput } from "../data/pulse/payback.ts";
import type { InsightsHref } from "../data/insights-types";
import type { PulseExample, PulseView, PublicFlow, PublicSubstitution } from "../data/pulse/view.ts";
import type { OutageReport } from "../data/pulse/outage.ts";
import type { WeekdayReport } from "../data/pulse/weekdays.ts";

function Go({ to, open, children }: { to: string; open: (path: string) => void; children: ReactNode }) {
  return <Link href={to} className="report-link" prefetch={false} scroll={false} onNavigate={(event) => { event.preventDefault(); open(to); }}>{children}</Link>;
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
  const columns = ["id_строки", "номер_чека", "дата_время", "точка_питания", "блюдо", "категория", "количество", "цена_за_единицу", "сумма_строки"];
  return <div className="pixel-table">
    <p className="leadership-note">{example.role}. Доступно чеков: {formatCount(example.available)}. Показан первый по дате и номеру, чек №{example.basketId}.</p>
    <div className="client-table-wrap" role="region" tabIndex={0} aria-label={example.role}>
      <table className="client-table basket-line-table">
        <thead><tr>{columns.map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{example.lines.map((line) => <tr key={line.source_row}>
          <td>{line.source_row}</td><td>{line.basket_id}</td><td>{line.purchase_datetime || example.day}</td>
          <td>{line.store_id ? `Магазин №${line.store_id}` : "—"}</td>
          <td>{line.product_name.trim() || line.category}</td>
          <td>{line.category}</td><td>{formatCount(line.quantity)}</td><td>{line.unit_price == null ? "—" : formatKopecks(Math.round(line.unit_price * 100))}</td>
          <td>{formatKopecks(Math.round(line.sales_value * 100))}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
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
        <thead><tr><th scope="col">Человек</th><th scope="col">Дней с категорией в базе</th><th scope="col">Наблюдение</th></tr></thead>
        <tbody>{buyers.map((buyer) => <tr key={buyer.id}>
          <th scope="row"><Go to={href({ buyer: buyer.id })} open={open}>#{buyer.id}</Go></th>
          <td>{buyer.habitDays == null ? "—" : formatCount(buyer.habitDays)}</td>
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
      {PULSE_SECTIONS.map((item) => <Go key={item.key} to={href({ section: item.key, candidate: null, buyer: null, destination: null })} open={open}>{item.title}</Go>)}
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
      <p>Сейчас {signal.currentShare == null ? "—" : `${formatCount(signal.currentShare * 100)}%`}, типично {signal.historicalMedian == null ? "—" : `${formatCount(signal.historicalMedian * 100)}%`} · {formatPp(signal.deviationPp)}</p>
      <p>Без категории {formatShare(signal.numerator, signal.denominator)} · контрольных точек {formatCount(signal.controlStores)}</p>
      {!compact && <p>{signal.explanation}</p>}
      <Go to={href({ section: "outage", signalStore: signal.storeId, signalCategory: signal.category, store: signal.storeId, category: signal.category })} open={open}>Открыть сигнал</Go>
    </article>)}
  </div>;
}

function SubstitutionScreen({ report, href, open }: { report: PublicSubstitution; href: InsightsHref; open: (path: string) => void }) {
  const groups = [
    ["Продолжили брать категорию", report.groups.kept],
    ["Покупали без неё", report.groups.switched],
    ["Покупок не видно", report.groups.absent],
  ] as const;
  return <div className="pulse-stack">
    <Status value={report.availability} />
    <p className="leadership-note">Категория «{report.category}». База {formatCount(report.base)}. {groups.map(([label, value]) => `${label}: ${formatCount(value)}`).join(" · ")}. Сумма исходов {formatCount(report.groups.kept + report.groups.switched + report.groups.absent)}.</p>
    {report.habitDays > 1 && <p className="leadership-note">В базу входят покупатели с категорией минимум в {report.habitDays} разных днях. Правило общее для всех исходов.</p>}
    <Go to={href({ habit: report.habitDays > 1 ? null : "2", candidate: null, buyer: null })} open={open}>{report.habitDays > 1 ? "Считать любую покупку в базе" : "Оставить тех, кто брал категорию два дня"}</Go>
    <div className="pixel-table"><div className="client-table-wrap" role="region" tabIndex={0} aria-label="Кандидаты на замену">
      <table className="client-table">
        <thead><tr>
          <th scope="col">Категория появилась в корзине</th><th scope="col">Начали</th><th scope="col">Продолжили</th>
          <th scope="col">Доля начавших</th><th scope="col">Сравнение с теми, кто сохранил категорию</th>
        </tr></thead>
        <tbody>{report.candidates.map((row) => <tr key={row.category}>
          <th scope="row"><Go to={href({ candidate: row.category, buyer: null })} open={open}>{row.category}</Go></th>
          <td>{formatCount(row.starters)}</td><td>{formatCount(row.continuers)}</td>
          <td>{formatShare(row.starters, row.starterDenominator)}</td>
          <td>{row.comparison === "data" ? formatPp(row.deltaPp) : `Малая выборка · знаменатели ${formatCount(row.starterDenominator)} и ${formatCount(row.keptDenominator)}`}</td>
        </tr>)}</tbody>
      </table>
    </div></div>
    {report.hiddenCandidates > 0 && <p className="leadership-note">Ещё {formatCount(report.hiddenCandidates)} категорий ниже по числу начавших.</p>}
    {report.excludedUnknownStarters > 0 && <p className="leadership-note">Неизвестная категория исключена из списка. Начали брать её {formatCount(report.excludedUnknownStarters)} человек.</p>}
    <BuyerList buyers={report.buyers} total={report.buyerTotal} href={href} open={open} />
    {report.examples.map((example) => <Lines key={example.role} example={example} />)}
    <Method>{report.explanation} Доли по разным категориям читаются по отдельности. Совместная покупка исходной категории оставляет человека среди тех, кто её сохранил.</Method>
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

function WeekdayScreen({ report, href, open }: { report: WeekdayReport; href: InsightsHref; open: (path: string) => void }) {
  return <div className="pulse-stack">
    <Status value={report.availability} />
    <div className="pulse-trio" aria-label="Разложение изменения">
      <div><span>Фактическое изменение</span><strong>{signed(report.totalDifferenceKopecks)}</strong></div>
      <div><span>Вклад календаря</span><strong>{signed(report.calendarDifferenceKopecks)}</strong></div>
      <div><span>После поправки</span><strong>{signed(report.remainingDifferenceKopecks)}</strong></div>
    </div>
    <p className="leadership-note">Сопоставимая часть {formatKopecks(report.baseComparableKopecks)} → {formatKopecks(report.currentComparableKopecks)}. Ожидали {formatKopecks(report.currentExpectedKopecks)}. Полный итог {formatKopecks(report.fullBaselineKopecks)} → {formatKopecks(report.fullCurrentKopecks)}{report.fullScopeDiffers ? ". Его состав отличается от сопоставимой части." : "."}</p>
    <p className="leadership-note">Относительно ожидаемого уровня {report.relativeToExpected == null ? "—" : `${formatCount(report.relativeToExpected * 100)}%`}. Средний чек сопоставимых дат текущего месяца — их сумма, делённая на число чеков: {report.averageCheckKopecks == null ? "—" : formatKopecks(report.averageCheckKopecks)}. Дат в расчёте {formatCount(report.usedDates)}, исключено {formatCount(report.excludedDates)}.</p>
    <Go to={href({ ru: report.referenceCalendar ? null : "1" })} open={open}>{report.referenceCalendar ? "Скрыть справочные даты РФ" : "Показать справочные даты РФ"}</Go>
    <div className="pixel-table"><div className="client-table-wrap" role="region" tabIndex={0} aria-label="Дни недели">
      <table className="client-table">
        <thead><tr><th scope="col">День</th><th scope="col">Даты было</th><th scope="col">Даты стало</th><th scope="col">Среднее было</th><th scope="col">Среднее стало</th><th scope="col">Чеки стало</th></tr></thead>
        <tbody>{report.rows.map((row) => <tr key={row.weekday}>
          <th scope="row"><Go to={href({ weekday: String(row.weekday) })} open={open}>{row.label}</Go></th>
          <td>{formatCount(row.baselineDates)}</td><td>{formatCount(row.currentDates)}</td>
          <td>{formatKopecks(row.baselineMeanKopecks)}</td><td>{formatKopecks(row.currentMeanKopecks)}</td>
          <td>{formatCount(row.currentReceipts)}</td>
        </tr>)}</tbody>
      </table>
    </div></div>
    <div className="pixel-table"><div className="client-table-wrap" role="region" tabIndex={0} aria-label="Даты и покрытие">
      <table className="client-table">
        <thead><tr><th scope="col">Дата</th><th scope="col">День</th><th scope="col">Статус</th><th scope="col">Выручка</th><th scope="col">Метка</th></tr></thead>
        <tbody>{report.dates.slice(0, 90).map((row) => <tr key={row.day}>
          <th scope="row">{row.day}</th><td>{WEEKDAY_NAMES[row.weekday]}</td><td>{row.reason}</td>
          <td>{row.status === "used" ? formatKopecks(row.salesKopecks) : "—"}</td>
          <td>{row.mark ? `${row.mark.label}. ${row.mark.type === "holiday" ? "Праздник" : "Перенос выходного"}. ${row.mark.source}` : "Без справочной метки"}</td>
        </tr>)}</tbody>
      </table>
    </div></div>
    <Method>{report.explanation}</Method>
  </div>;
}

function Field({ label, value, setValue, suffix }: { label: string; value: string; setValue: (value: string) => void; suffix: string }) {
  return <label className="pulse-field">{label}<span className="pixel-field"><input inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} /></span><span>{suffix}</span></label>;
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
  const example = result?.threshold === 38n && result.profitAtThreshold === 16_000n;
  return <div className="pulse-stack">
    <p className="leadership-note">Сценарный расчёт. Измеренный прирост появляется только при сопоставимой контрольной группе и наблюдаемых исходах.</p>
    <form className="pulse-form" onSubmit={(event) => event.preventDefault()}>
      <Field label="Размер группы" value={group} setValue={setGroup} suffix="человек" />
      <Field label="Стоимость одного контакта" value={contact} setValue={setContact} suffix="₽" />
      <Field label="Средний чек до скидки" value={check} setValue={setCheck} suffix="₽" />
      <Field label="Маржа до скидки" value={margin} setValue={setMargin} suffix="%" />
      <fieldset>
        <legend>Скидка на одну покупку</legend>
        <label><input type="radio" name="discount-kind" checked={kind === "absolute"} onChange={() => { setKind("absolute"); setDiscount("200"); }} /> Сумма, ₽</label>
        <label><input type="radio" name="discount-kind" checked={kind === "percent"} onChange={() => { setKind("percent"); setDiscount("10"); }} /> Процент от чека</label>
        <span className="pixel-field"><input aria-label={kind === "percent" ? "Процент скидки" : "Сумма скидки"} inputMode="decimal" value={discount} onChange={(event) => setDiscount(event.target.value)} /></span>
      </fieldset>
      {result && kind === "percent" && result.status !== "invalid" && <p className="leadership-note">Сумма скидки {formatKopecks(kopecksNumber(result.discountKopecks))}.</p>}
      <p className="leadership-note">Допущения: фиксированные расходы {fixed} ₽, органический возврат {organic}%, скидка на него {qBase}%, на дополнительные покупки {qInc}%.</p>
      <details>
        <summary>Уточнить допущения</summary>
        <div className="pulse-form">
          <Field label="Фиксированные расходы" value={fixed} setValue={setFixed} suffix="₽" />
          <Field label="Ожидаемая доля органических покупок" value={organic} setValue={setOrganic} suffix="%" />
          <Field label="Доля применения скидки к органическим покупкам" value={qBase} setValue={setQBase} suffix="%" />
          <Field label="Доля применения скидки к дополнительным покупкам" value={qInc} setValue={setQInc} suffix="%" />
        </div>
      </details>
    </form>
    {!result && <p role="status">Проверьте числа: доли от 0 до 100, суммы не меньше нуля, размер группы — целое.</p>}
    {result?.status === "invalid" && <ul>{result.errors.map((error) => <li key={error}>{error}</li>)}</ul>}
    {result && result.status !== "invalid" && <div className="pulse-stack">
      <div className="pulse-trio">
        <div><span>Порог дополнительных покупок</span><strong>{result.threshold == null ? "Недостижим" : formatCount(Number(result.threshold))}</strong></div>
        <div><span>Прибыль на пороге</span><strong>{result.profitAtThreshold == null ? "—" : signed(kopecksNumber(result.profitAtThreshold))}</strong></div>
        <div><span>На одну покупку ниже</span><strong>{result.profitBelow == null ? "—" : signed(kopecksNumber(result.profitBelow))}</strong></div>
      </div>
      <p className="leadership-note">Контакты {formatKopecks(kopecksNumber(result.contactCost))}. Скидки на органические покупки {formatKopecks(kopecksNumber(result.organicDiscountCost))}. Вклад дополнительной покупки {formatKopecks(kopecksNumber(result.incrementalMargin))}.</p>
      <p className="leadership-note">Без предложения ожидали {formatCount(rationalNumber(result.organicOrdersNumerator, result.organicOrdersDenominator))} покупок. Вместе с порогом {result.totalOrdersNumerator == null ? "—" : formatCount(rationalNumber(result.totalOrdersNumerator, result.totalOrdersDenominator))}. Нужный прирост {result.liftPp == null ? "—" : `${formatCount(result.liftPp)} п. п.`}.</p>
      {result.exceedsGroup && <p className="leadership-note">Порог выше размера группы: при одной покупке на человека конверсия получилась бы выше 100%.</p>}
      {result.status === "unreachable" && <p className="leadership-note">При таких расходах и вкладе покупки порог недостижим.</p>}
      {result.status === "zero_cost" && <p className="leadership-note">Затраты нулевые, порог k = 0.</p>}
      {example && <p className="leadership-note">Проверочный пример: 38 дополнительных покупок, при 37 результат −160 ₽, при 38 +160 ₽. Прогнозируемые покупки — 88 из 500, включая 50 органических. Прирост +7,6 п. п.</p>}
      <Method>{result.notes.join(" ")} Методика {result.methodVersion}. Скидка вычитается один раз, маржа задана до скидки.</Method>
    </div>}
  </div>;
}

function PromoChart({ days, start, end }: { days: { day: string; salesKopecks: number }[]; start: string; end: string }) {
  if (days.length < 2) return null;
  const max = Math.max(...days.map((day) => day.salesKopecks), 1);
  const width = 640;
  const height = 160;
  const step = width / Math.max(1, days.length - 1);
  const points = days.map((day, index) => `${index * step},${height - (day.salesKopecks / max) * (height - 16)}`).join(" ");
  const from = Math.max(0, days.findIndex((day) => day.day >= start));
  const endIndex = days.findIndex((day) => day.day >= end);
  const to = endIndex < 0 ? days.length - 1 : endIndex;
  return <svg className="pulse-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Выручка по дням, период акции выделен">
    <rect x={from * step} y="0" width={Math.max(0, (to - from) * step)} height={height} fill="var(--report-accent-soft)" />
    <polyline points={points} fill="none" stroke="var(--report-accent-text)" strokeWidth="2" />
  </svg>;
}

function PromoScreen({ view, href, open }: { view: Extract<PulseView, { kind: "promo" }>; href: InsightsHref; open: (path: string) => void }) {
  const report = view.report;
  const [from, setFrom] = useState(report.event?.start ?? "2017-03-01");
  const [to, setTo] = useState(report.event ? report.windows.find((window) => window.key === "during")?.end ?? report.event.end : "2017-03-15");
  const during = report.windows.find((window) => window.key === "during");
  return <div className="pulse-stack">
    <Status value={report.availability} />
    <p className="leadership-note">{report.explanation}</p>
    {report.event && <p className="leadership-note">{report.event.name}. Источник: {report.event.source}. Область: {report.event.scopeLabel}. {report.controlReason}</p>}
    <form className="pulse-form" onSubmit={(event) => { event.preventDefault(); open(href({ section: "promo", scenario: "manual", from, to })); }}>
      <label className="pulse-field">Начало<span className="pixel-field"><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></span></label>
      <label className="pulse-field">Окончание, включительно<span className="pixel-field"><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></span></label>
      <button type="submit" className="pulse-button">Открыть сценарий с указанными датами</button>
    </form>
    {during && <PromoChart days={report.chart} start={during.start} end={during.end} />}
    {report.windows.length > 0 && <div className="pulse-trio">
      <div><span>Во время</span><strong>{report.duringDeltaKopecks == null ? "—" : signed(report.duringDeltaKopecks)}</strong></div>
      <div><span>После</span><strong>{report.afterDeltaKopecks == null ? "—" : signed(report.afterDeltaKopecks)}</strong></div>
      <div><span>Вместе</span><strong>{report.combinedDeltaKopecks == null ? "—" : signed(report.combinedDeltaKopecks)}</strong></div>
    </div>}
    {report.windows.length > 0 && <div className="pixel-table"><div className="client-table-wrap" role="region" tabIndex={0} aria-label="Окна акции">
      <table className="client-table">
        <thead><tr><th scope="col">Окно</th><th scope="col">Даты</th><th scope="col">Дней</th><th scope="col">Выручка</th><th scope="col">Чеки</th><th scope="col">Покупатели</th><th scope="col">Единицы</th></tr></thead>
        <tbody>{report.windows.map((window) => <tr key={window.key}>
          <th scope="row">{window.label}{window.clipped ? " · обрезано" : ""}</th>
          <td>{window.start} — {window.end}</td><td>{formatCount(window.observedDays)} / {formatCount(window.requestedDays)}</td>
          <td>{formatKopecks(window.salesKopecks)}</td><td>{formatCount(window.receipts)}</td><td>{formatCount(window.buyers)}</td><td>{formatCount(window.units)}</td>
        </tr>)}</tbody>
      </table>
    </div></div>}
    <p className="leadership-note">Разность изменений после акции {report.afterDid == null ? "—" : signed(report.afterDid)} на один сопоставимый день. Во время акции {report.duringDid == null ? "—" : signed(report.duringDid)}.</p>
    {report.warnings.map((warning) => <p key={warning} className="leadership-note">{warning}</p>)}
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
    {view.kind === "substitutions" && <SubstitutionScreen report={view.report} href={href} open={open} />}
    {view.kind === "flow" && <FlowScreen report={view.report} href={href} open={open} />}
    {view.kind === "weekdays" && view.report && <WeekdayScreen report={view.report} href={href} open={open} />}
    {view.kind === "outage" && <div className="pulse-stack"><Status value={view.report.availability} /><OutageList report={view.report} href={href} open={open} /><Method>{view.report.explanation}</Method></div>}
    {view.kind === "payback" && <PaybackScreen key={String(groupSize ?? view.groupSize ?? "example")} groupSize={groupSize ?? view.groupSize} />}
    {view.kind === "promo" && <PromoScreen view={view} href={href} open={open} />}
  </div>;
}
