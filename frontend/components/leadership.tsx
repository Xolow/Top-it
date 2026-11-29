"use client";

import Link from "next/link";
import { useState } from "react";
import { BuyerMovements, revenueFactors } from "./insights";
import type { InsightsFilters, InsightsHref, LeadershipReport } from "../data/insights-types";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const rubles = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const signedRubles = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});
const percents = new Intl.NumberFormat("ru-RU", {
  style: "percent",
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});
const months = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const month = (day: string) => months.format(new Date(day + "T00:00:00Z"));
const money = (value: number | null) => value == null ? "—" : rubles.format(value);

function percentChange(before: number | null, after: number | null) {
  return before == null || before === 0 || after == null ? null : percents.format(after / before - 1);
}

const groupNames = {
  decreased: "Тратили меньше",
  increased: "Тратили больше",
  unchanged: "Траты не изменились",
};

function BuyerContribution({ groups }: { groups: LeadershipReport["groups"] }) {
  return (
    <section className="report-panel">
      <div className="panel-heading">
        <h2>Вклад групп покупателей</h2>
        <p>Все покупатели в выбранном магазине и категории.</p>
      </div>
      <div className="pixel-table">
        <div className="client-table-wrap" role="region" tabIndex={0} aria-label="Вклад групп покупателей">
        <table className="client-table insights-table leadership-groups" aria-label="Вклад групп покупателей">
          <thead>
            <tr><th>Группа</th><th>Покупатели</th><th>Было</th><th>Стало</th><th>Вклад в выручку</th></tr>
          </thead>
          <tbody>
            {groups.map(group => (
              <tr key={group.id}>
                <th scope="row">{groupNames[group.id]}</th>
                <td>{number.format(group.buyers)}</td>
                <td>{money(group.baseline)}</td>
                <td>{money(group.current)}</td>
                <td className="leadership-group-delta" data-direction={Math.sign(group.delta)}>
                  {signedRubles.format(group.delta)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      <p className="leadership-note">Группы определены по изменению трат за два выбранных месяца. Покупатели без покупок в одном из месяцев также учтены. Сумма вкладов равна изменению выручки.</p>
    </section>
  );
}

function StoreCategoryMap({ map, href }: {
  map: LeadershipReport["map"];
  href: InsightsHref;
}) {
  return (
    <section className="report-panel">
      <div className="panel-heading">
        <h2>Магазины и категории</h2>
        {map.cells.length > 0 && (
          <p>
            {map.stores.length} из {map.totalStores} магазинов и {map.categories.length} из {map.totalCategories} категорий.
            Порядок по сумме абсолютных изменений выручки в ячейках.
          </p>
        )}
      </div>
      {map.cells.length ? (
        <>
          <div className="pixel-table">
            <div className="client-table-wrap" role="region" tabIndex={0} aria-label="Матрица магазинов и категорий">
            <table className="client-table leadership-matrix" aria-label="Изменение выручки по магазину и категории">
              <thead>
                <tr>
                  <th scope="col">Магазин / категория</th>
                  {map.categories.map(category => <th key={category.id} scope="col">{category.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {map.stores.map(store => (
                  <tr key={store.id}>
                    <th scope="row">{store.label}</th>
                    {map.categories.map(category => {
                      const cell = map.cells.find(item => item.store === store.id && item.category === category.id);
                      return (
                        <td key={category.id}>
                          {cell ? (
                            <Link className="leadership-cell" data-direction={Math.sign(cell.delta)}
                              href={href({ section: "leadership", store: store.id, category: category.id }) + "#leadership-filters"} prefetch={false}>
                              <span className="sr-only">{store.label}, {category.label}. </span>
                              <strong>{signedRubles.format(cell.delta)}</strong>
                              <span>{money(cell.baseline)} → {money(cell.current)}</span>
                              <span>Чеки {number.format(cell.baselineReceipts)} → {number.format(cell.currentReceipts)}</span>
                            </Link>
                          ) : <span className="leadership-empty">Нет чеков</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          <p className="leadership-note">
            Нажмите на ячейку, чтобы применить оба фильтра к сводке.
          </p>
        </>
      ) : <p className="leadership-note">В выбранной области нет чеков для матрицы.</p>}
    </section>
  );
}

type MeetingMetric = {
  label: string;
  before: string;
  current: string;
  change: string | null;
  direction: number;
};

function MeetingSummary({ period, scope, metrics, attention }: {
  period: string;
  scope: string;
  metrics: MeetingMetric[];
  attention: string | null;
}) {
  const [copyStatus, setCopyStatus] = useState("");

  async function copySummary() {
    const text = [
      "Сводка для совещания · DATA PULSE",
      period,
      scope,
      "",
      "Ключевые показатели",
      ...metrics.map(({ label, before, current, change }) =>
        `• ${label} — ${before} → ${current}${change ? ` (${change})` : ""}`),
      ...(attention ? ["", "Что проверить", attention] : []),
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Сводка скопирована");
    } catch {
      setCopyStatus("Выделите текст сводки и скопируйте его вручную.");
    }
  }

  return (
    <div className="leadership-extras">
      <details>
        <summary id="leadership-meeting-title">Сводка для совещания</summary>
        <section className="leadership-extra-content" aria-labelledby="leadership-meeting-title">
          <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <p className="font-semibold">{period}</p>
            <p className="text-[var(--report-muted)]">{scope}</p>
          </header>
          <div className="meeting-summary">
            <h2 className="mb-3 text-base font-semibold">Ключевые показатели</h2>
            <dl className="grid gap-x-6 gap-y-3 @3xl:grid-cols-2">
              {metrics.map(metric => (
                <div key={metric.label} className="grid gap-1 border-t border-[var(--report-border)] pt-2">
                  <dt className="text-[var(--report-muted)]">{metric.label}</dt>
                  <dd className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
                    <span>{metric.before} → <strong>{metric.current}</strong></span>
                    {metric.change && (
                      <span className="leadership-group-delta" data-direction={metric.direction}>{metric.change}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          {attention && (
            <div className="grid max-w-[70ch] gap-1">
              <h2 className="text-base font-semibold">Что проверить</h2>
              <p>{attention}</p>
            </div>
          )}
          <div className="meeting-copy">
            <button type="button" onClick={copySummary}>Скопировать сводку</button>
            <span role="status">{copyStatus}</span>
          </div>
        </section>
      </details>
    </div>
  );
}

export function LeadershipPanel({ report, filters, href }: {
  report: LeadershipReport;
  filters: InsightsFilters;
  href: InsightsHref;
}) {
  const { baseline, current, salesDelta } = report.summary;
  const decline = report.largestDecline;
  const period = `${month(report.comparison.baseline_start)} → ${month(report.comparison.current_start)}`;
  const dailyDelta = current.salesPerDay - baseline.salesPerDay;
  const opposed = dailyDelta * salesDelta < 0;
  const hasReceipts = baseline.purchases > 0 || current.purchases > 0;
  const dailyChange = percentChange(baseline.salesPerDay, current.salesPerDay);
  const declineLabel = decline ? `Магазин №${decline.store} · ${decline.category}` : "";
  const factors = revenueFactors(report.summary);
  const maxFactor = Math.max(1, ...factors.map(factor => Math.abs(factor.displayValue)));
  const trend = (before: number | null, after: number | null) =>
    before == null || after == null ? 0 : Math.sign(after - before);
  const kpis = [
    { label: "Выручка", before: money(baseline.sales), current: money(current.sales),
      change: percentChange(baseline.sales, current.sales), direction: trend(baseline.sales, current.sales) },
    { label: "Чеки в день", before: number.format(baseline.purchasesPerDay), current: number.format(current.purchasesPerDay),
      change: percentChange(baseline.purchasesPerDay, current.purchasesPerDay), direction: trend(baseline.purchasesPerDay, current.purchasesPerDay) },
    { label: "Средний чек", before: money(baseline.averageCheck), current: money(current.averageCheck),
      change: percentChange(baseline.averageCheck, current.averageCheck), direction: trend(baseline.averageCheck, current.averageCheck) },
    { label: "Активные покупатели", before: number.format(report.baselineBuyers), current: number.format(report.currentBuyers),
      change: percentChange(report.baselineBuyers, report.currentBuyers), direction: trend(report.baselineBuyers, report.currentBuyers) },
  ];
  const scope = [
    filters.store ? `Магазин №${filters.store}` : "Все магазины",
    filters.category || "Все категории",
  ].join(" · ");
  const meetingMetrics = [
    ...kpis,
    { label: "Выручка в день", before: money(baseline.salesPerDay), current: money(current.salesPerDay),
      change: dailyChange, direction: Math.sign(dailyDelta) },
  ];
  const attention = decline
    ? `Наибольшее снижение выручки в паре «${declineLabel}» составило ${money(Math.abs(decline.delta))}. Чеки ${number.format(decline.baselineReceipts)} → ${number.format(decline.currentReceipts)}.`
    : null;

  return (
    <section className="leadership @container" aria-label="Показатели сводки">
      <div className="leadership-period flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span>{period} · {baseline.days} → {current.days} дней</span>
        <strong className="font-semibold text-[var(--report-ink)]">{scope}</strong>
      </div>
      {filters.category && <p className="leadership-note">Средний чек рассчитан по сумме строк выбранной категории в чеках с ней.</p>}
      <dl className="grid gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
        {kpis.map(kpi => (
          <div key={kpi.label} className="leadership-kpi">
            <dt>{kpi.label}</dt>
            <dd className="leadership-kpi-value">{kpi.current}</dd>
            <dd className="leadership-kpi-before">Было {kpi.before} {kpi.change && <b data-direction={kpi.direction}>{kpi.change}</b>}</dd>
          </div>
        ))}
      </dl>
      <section className="report-panel leadership-signals">
        <div className="panel-heading">
          <h2>Что повлияло на выручку</h2>
          <p>Вклад факторов в изменение за месяц.</p>
        </div>
        {hasReceipts ? (
          <>
            <dl className="grid gap-3 text-sm tabular-nums">
              {factors.map(factor => (
                <div key={factor.label} className="grid gap-1.5">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt>{factor.label}</dt>
                    <dd className="leadership-group-delta" data-direction={Math.sign(factor.displayValue)}>
                      {signedRubles.format(factor.displayValue)}
                    </dd>
                  </div>
                  <div className="insights-factor-track" aria-hidden="true">
                    <i className={factor.value < 0 ? "negative" : "positive"}
                      style={{ width: `${Math.abs(factor.displayValue) / maxFactor * 100}%` }} />
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap justify-between gap-x-3 border-t border-[var(--report-border)] pt-2 font-semibold">
                <dt>Изменение выручки за месяц</dt>
                <dd className="leadership-group-delta" data-direction={Math.sign(salesDelta)}>{signedRubles.format(salesDelta)}</dd>
              </div>
            </dl>
            <ul>
              <li>
                {opposed
                  ? `Выручка за месяц изменилась на ${signedRubles.format(salesDelta)}, а выручка в день — на ${dailyChange}. В месяцах разное число дней.`
                  : `Выручка в день ${money(baseline.salesPerDay)} → ${money(current.salesPerDay)}${dailyChange ? ` (${dailyChange})` : ""}.`}
              </li>
              {decline && (
                <li>
                  Наибольшее снижение среди сочетаний{": "}
                  <Link className="report-link" href={href({ section: "leadership", store: decline.store, category: decline.category }) + "#leadership-filters"} prefetch={false}>
                    {declineLabel}
                  </Link>
                  {" · "}{signedRubles.format(decline.delta)} · чеки {decline.baselineReceipts} → {decline.currentReceipts}.
                </li>
              )}
              <li>
                <Link className="report-link" href={href({ section: "priorities", strategy: "rfm", sort: "average_check" })} prefetch={false}>Открыть список для проверки удержания →</Link>
              </li>
            </ul>
          </>
        ) : <p>В выбранной группе нет покупок за эти месяцы. Измените фильтры, чтобы увидеть показатели.</p>}
      </section>
      <StoreCategoryMap map={report.map} href={href} />
      <BuyerContribution groups={report.groups} />
      {report.buyers.length > 0 && <div className="leadership-extras">
        <details>
          <summary>Покупатели в выбранной области</summary>
          <div className="leadership-buyer-detail">
            <BuyerMovements rows={report.buyers} href={href} />
          </div>
        </details>
      </div>}
      <MeetingSummary key={`${period} · ${scope}`} period={period} scope={scope}
        metrics={meetingMetrics} attention={attention} />
    </section>
  );
}
