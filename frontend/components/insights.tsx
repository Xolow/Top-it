"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, type ReactNode } from "react";
import { PixelMenu } from "./pixel-menu";
import type {
  InsightsFilters,
  InsightsHref,
  Movement,
  OverviewReport,
  PriorityRow,
  RevenueSummary,
  Validation,
  ValidationRow,
} from "../data/insights-types";
const fmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const n = (v: number | null) => (v == null ? "—" : fmt.format(v));
const decimal = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * 100);
const money = (v: number | null) => (v == null ? "—" : `${decimal.format(v)} ₽`);
const dateLabel = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join(".") : v);
const signed = (v: number) => `${v > 0 ? "+" : ""}${money(v)}`;
const change = (a: number | null, b: number | null) =>
  a == null || b == null
    ? "—"
    : `${b - a > 0 ? "+" : ""}${n(b - a)} · ${pct(a === 0 ? null : (100 * (b - a)) / a)}`;
const pct = (v: number | null) => (v == null ? "недоступно" : `${v > 0 ? "+" : ""}${decimal.format(v)}%`);
const goals = [
  { id: "no_purchase", label: "Нет покупок за 28 дней" },
  { id: "lower_frequency", label: "Частота снизилась как минимум вдвое" },
];
const strategies = [
  { id: "rfm", label: "Правила RFM" },
  { id: "recency", label: "Давность покупки" },
];

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <label className="insights-field">
      <span>{label}</span>
      <PixelMenu bare label={label} value={value}
        options={options.map(option => ({ value: option.id, label: option.label }))}
        onChange={onChange} />
    </label>
  );
}

function Tabs({
  label,
  value,
  options,
  href,
  param,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  href: InsightsHref;
  param: string;
}) {
  return (
    <div className="insights-tabs" role="group" aria-label={label}>
      {options.map((o) => (
        <Link key={o.id} href={href({ [param]: o.id })} aria-current={value === o.id ? "true" : undefined}>
          {o.label}
        </Link>
      ))}
    </div>
  );
}

function Table({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className="pixel-table">
      <div className="client-table-wrap" role="region" tabIndex={0} aria-label={label}>
        <table className={`client-table insights-table${className ? ` ${className}` : ""}`} aria-label={label}>
          {children}
        </table>
      </div>
    </div>
  );
}

export function BuyerMovements({
  title = "Покупатели с наибольшими изменениями",
  rows,
  href,
}: {
  title?: string;
  rows: Movement[];
  href: InsightsHref;
}) {
  return (
    <div>
      <h3>{title}</h3>
      {rows.length ? (
        <Table label={title}>
          <thead>
            <tr>
              <th>Название</th>
              <th>Было</th>
              <th>Стало</th>
              <th>Изменение</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 8).map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Link
                    prefetch={false}
                    className="report-link"
                    href={href({ section: "clients", client: row.id, drill: "1" })}
                  >
                    {row.label}
                  </Link>
                </th>
                <td>{money(row.baseline)}</td>
                <td>{money(row.current)}</td>
                <td className={row.delta > 0 ? "delta-up" : row.delta < 0 ? "delta-down" : undefined}>{signed(row.delta)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <p className="report-hint">Нет изменений в выбранной области.</p>
      )}
    </div>
  );
}

export function revenueFactors(g: RevenueSummary) {
  const factors = [
    { label: "Длина месяца", value: g.contributions.days },
    { label: "Чеки в день", value: g.contributions.frequency },
    { label: "Средний чек", value: g.contributions.averageCheck },
  ];
  const rounded = factors.map(factor => cents(factor.value));
  const largest = factors.reduce((best, factor, index) =>
    Math.abs(factor.value) > Math.abs(factors[best].value) ? index : best, 0);
  // Apply the cent rounding residual to the largest displayed contribution.
  rounded[largest] += cents(g.salesDelta) - rounded.reduce((sum, value) => sum + value, 0);
  return factors.map((factor, index) => ({ ...factor, displayValue: rounded[index] / 100 }));
}

export function ComparisonInsights({ report, href }: { report: OverviewReport; href: InsightsHref }) {
  const g = report.summary;
  const factors = revenueFactors(g);
  const max = Math.max(1, ...factors.map((f) => Math.abs(f.value)));
  const empty = !g.baseline.purchases && !g.current.purchases;
  return (
    <section className="report-panel insights-panel">
      <div className="panel-heading">
        <h2>Что изменило выручку</h2>
        <p>Сравнение соседних календарных месяцев по всей сети.</p>
      </div>
      {empty ? (
        <div className="report-state">
          <strong>В сети за эти месяцы покупок нет.</strong>
        </div>
      ) : (
        <>
          <div className="insights-kpis">
            {[
              ["Выручка за месяц", money(g.current.sales), `${signed(g.salesDelta)} · ${pct(g.salesPercent)}`],
              ["Выручка в день", money(g.current.salesPerDay), pct(g.salesPerDayPercent)],
              [
                "Чеков в день",
                n(g.current.purchasesPerDay),
                `${n(g.baseline.purchasesPerDay)} → ${n(g.current.purchasesPerDay)} · ${change(g.baseline.purchasesPerDay, g.current.purchasesPerDay)}`,
              ],
              [
                "Средний чек",
                money(g.current.averageCheck),
                `${money(g.baseline.averageCheck)} → ${money(g.current.averageCheck)} · ${change(g.baseline.averageCheck, g.current.averageCheck)}`,
              ],
            ].map(([label, value, note]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
                <small>{note}</small>
              </div>
            ))}
          </div>
          <p className="report-hint">
            Средний чек — выручка, делённая на число уникальных чеков.{" "}
            Проценты при нулевой базе недоступны.
          </p>
          <div className="insights-waterfall">
            <h3>Вклад факторов в изменение выручки</h3>
            <p className="report-hint">
              Подстановка по порядку: дни → чеки в день → средний чек. Сумма вкладов равна изменению за месяц.
            </p>
            {factors.map((f) => (
              <div className="insights-factor" key={f.label}>
                <span>{f.label}</span>
                <div className="insights-factor-track">
                  <i
                    className={f.value < 0 ? "negative" : "positive"}
                    style={{ width: `${(Math.abs(f.value) / max) * 100}%` }}
                  />
                </div>
                <strong className={f.displayValue < 0 ? "delta-down" : f.displayValue > 0 ? "delta-up" : undefined}>{signed(f.displayValue)}</strong>
              </div>
            ))}
            <div className="insights-factor total">
              <span>Итого</span>
              <span />
              <strong>{signed(g.salesDelta)}</strong>
            </div>
          </div>
        </>
      )}
      <BuyerMovements rows={report.buyers} href={href} />
    </section>
  );
}

export function HistoricalValidation({
  rows,
  day,
  filters,
  href,
}: {
  rows: ValidationRow[];
  day: string;
  filters: InsightsFilters;
  href: InsightsHref;
}) {
  const eligible = rows.filter((r) => r.available);
  const totals = (["rfm", "recency"] as const).map((strategy) => ({
    strategy,
    selected: eligible.reduce((s, r) => s + r[strategy].selected, 0),
    cases: eligible.reduce((s, r) => s + (r[strategy][filters.goal] ?? 0), 0),
  }));
  const share = (cases: number | null, selected: number) =>
    cases == null || !selected ? "—" : `${decimal.format((100 * cases) / selected)}%`;
  return (
    <section className="report-panel insights-panel">
      <div className="report-panel-row">
        <div className="panel-heading">
          <h2>Историческая проверка сигналов</h2>
          <p>Наблюдения за следующие 28 календарных дней после каждого среза.</p>
        </div>
        <Link className="report-link" href={href({ section: "priorities", date: day })}>
          Открыть приоритеты →
        </Link>
      </div>
      <Tabs label="Цель проверки" value={filters.goal} options={goals} href={href} param="goal" />
      <p className="report-hint">
        Цель: {goals.find((g) => g.id === filters.goal)?.label.toLowerCase()}. Стратегии сравниваются на одной
        допустимой совокупности при одинаковом числе отобранных в каждом месяце. Это исторические наблюдения, а
        не прогноз.
      </p>
      <div className="insights-kpis">
        {totals.map((t) => (
          <div key={t.strategy}>
            <span>{t.strategy === "rfm" ? "Правила RFM" : "Давность покупки"}</span>
            <strong>{share(t.cases, t.selected)}</strong>
            <small>
              {n(t.cases)} из {n(t.selected)} · покупатель × срез
            </small>
          </div>
        ))}
        <div>
          <span>Полное наблюдение</span>
          <strong>
            {eligible.length} из {rows.length}
          </strong>
          <small>срезов с 28 днями после даты</small>
        </div>
      </div>
      <Table label="Историческая проверка по месяцам" className="validation-table">
        <thead>
          <tr>
            <th>Срез</th>
            <th>Период наблюдения</th>
            <th>RFM: случаи / отбор</th>
            <th>Доля RFM</th>
            <th>Давность: случаи / отбор</th>
            <th>Доля давности</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.day}>
              <th scope="row">{dateLabel(row.day)}</th>
              <td>
                {row.available
                  ? `${dateLabel(row.from)} — ${dateLabel(row.through)}`
                  : row.reason || "Недостаточно данных за следующие 28 дней"}
              </td>
              {row.available ? (
                <>
                  <td>
                    {n(row.rfm[filters.goal])} / {n(row.rfm.selected)}
                  </td>
                  <td>{share(row.rfm[filters.goal], row.rfm.selected)}</td>
                  <td>
                    {n(row.recency[filters.goal])} / {n(row.recency.selected)}
                  </td>
                  <td>{share(row.recency[filters.goal], row.recency.selected)}</td>
                </>
              ) : (
                <td colSpan={4}>Не включён в итог</td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {!rows.length && <p className="report-hint">Исторических срезов нет.</p>}
    </section>
  );
}

export function PrioritiesPanel({
  rows,
  total,
  filters,
  href,
  download,
  validation,
}: {
  rows: PriorityRow[];
  total: number;
  filters: InsightsFilters;
  href: InsightsHref;
  download: (format: "csv" | "xlsx") => string;
  validation?: Validation;
}) {
  const router = useRouter();
  const [query, setQuery] = useState(filters.q);
  useEffect(() => setQuery(filters.q), [filters.q]);
  const decreased = rows.filter((row) => row.currentSpend < row.baselineSpend).length;
  const spendDelta = rows.reduce((sum, row) => sum + cents(row.currentSpend) - cents(row.baselineSpend), 0) / 100;
  const historical = validation?.available ? validation[filters.strategy] : undefined;
  const cases = historical?.[filters.goal];
  return (
    <section className="report-panel insights-panel">
      <div className="report-panel-row">
        <div className="panel-heading">
          <h2>Приоритетные покупатели</h2>
          <p>Аналитический список VIP по выбранной стратегии.</p>
        </div>
        <div className="insights-download">
          <a className="report-link" href={download("csv")}>
            Скачать CSV
          </a>
          <a className="report-link" href={download("xlsx")}>
            Скачать XLSX
          </a>
        </div>
      </div>
      <p className="report-hint">
        Признаки RFM рассчитаны по всей сети; магазин и категория уточняют область просмотра.
      </p>
      <p className="report-hint">
        Область просмотра: {filters.store ? `магазин ${filters.store}` : "все магазины"} ·{" "}
        {filters.category || "все категории"}.{" "}
        <Link className="report-link" href={href({ section: "leadership" })}>
          Изменить фильтры в сводке →
        </Link>
      </p>
      <Tabs label="Цель" value={filters.goal} options={goals} href={href} param="goal" />
      <Tabs label="Способ отбора" value={filters.strategy} options={strategies} href={href} param="strategy" />
      <div className="insights-filters">
        <form
          className="insights-search"
          onSubmit={(e) => {
            e.preventDefault();
            router.push(href({ q: query.trim() || null }));
          }}
        >
          <label htmlFor="priority-query">Поиск по ID</label>
          <div>
            <span className="pixel-field">
              <input
                id="priority-query"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ID покупателя"
              />
            </span>
            <button type="submit">Найти</button>
          </div>
        </form>
        <Select
          label="Сортировка"
          value={filters.sort}
          options={[
            { id: "average_check", label: "Средний чек базового месяца" },
            { id: "pause", label: "Давность покупки" },
            { id: "frequency", label: "Изменение частоты" },
            { id: "spend", label: "Траты" },
            { id: "categories", label: "Выпавшие категории" },
            { id: "id", label: "ID" },
          ]}
          onChange={(v) => router.push(href({ sort: v }))}
        />
      </div>
      <p className="report-hint" role="status">
        Показано {n(rows.length)} из {n(total)}
      </p>
      <div className="insights-kpis" aria-label="Итоги показанного списка">
        <div><span>Покупателей в показанном списке</span><strong>{n(rows.length)}</strong></div>
        <div><span>Снизили траты</span><strong>{n(decreased)}</strong></div>
        <div><span>Суммарное изменение трат</span><strong>{signed(spendDelta)}</strong></div>
      </div>
      <p className="report-hint">
        Итоги рассчитаны по всем показанным строкам с учётом текущих фильтров и поиска. Траты покупателей — по всей сети.
      </p>
      <div>
        <h3>Исторический результат выбранного сигнала</h3>
        <p className="report-hint">
          Вся сеть · цель: {goals.find((g) => g.id === filters.goal)?.label} · стратегия: {strategies.find((s) => s.id === filters.strategy)?.label}.
          {validation?.available && historical && cases != null
            ? ` За полные 28 дней (${dateLabel(validation.from)} — ${dateLabel(validation.through)}): ${n(cases)} из ${n(historical.selected)} (${historical.selected ? `${decimal.format(100 * cases / historical.selected)}%` : "доля недоступна"}).`
            : ` Результат недоступен: ${validation?.reason || "нет полного 28-дневного наблюдения или данных по цели"}.`}
          {" "}Историческое наблюдение, не прогноз.
        </p>
      </div>
      {rows.length ? (
        <Table label="Приоритетные покупатели" className="priorities-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Причина отбора</th>
              <th>Пауза, дней</th>
              <th>Частота: было → стало</th>
              <th>Траты: было → стало</th>
              <th>Выпавшие категории</th>
              <th>Детализация</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Link
                    prefetch={false}
                    className="report-link"
                    href={href({ section: "clients", client: row.id, drill: "1" })}
                  >
                    #{row.id}
                  </Link>
                </th>
                <td>
                  {filters.strategy === "recency"
                    ? `${n(row.pause)} дн. с последней покупки`
                    : row.reason || "—"}
                </td>
                <td>{n(row.pause)}</td>
                <td>
                  {n(row.baselineFrequency)} → {n(row.currentFrequency)}
                </td>
                <td>
                  {money(row.baselineSpend)} → {money(row.currentSpend)}<br />
                  Изменение: {signed((cents(row.currentSpend) - cents(row.baselineSpend)) / 100)}<br />
                  Средний чек в базе: <strong>{money(row.baselineAverageCheck)}</strong>
                  {row.baselineAverageCheck != null && row.baselineFrequency === 1 && <small className="block text-[var(--report-muted)]">По одному чеку</small>}
                </td>
                <td className="priority-categories" title={row.droppedCategories.join(", ") || undefined}>
                  <span>{row.droppedCategories.join(", ") || "—"}</span>
                </td>
                <td>
                  <Link
                    prefetch={false}
                    className="report-link"
                    href={href({ section: "baskets", client: row.id, drill: "1" })}
                  >
                    Чеки →
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div className="report-state">
          <strong>По выбранным условиям покупатели не найдены.</strong>
        </div>
      )}
    </section>
  );
}
