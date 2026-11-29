"use client";

import Link from "next/link";
import { Search } from "lucide-react";
import { useState } from "react";
import type { Person } from "../data/types";
import { money } from "./charts";
import { ACTIVE, RISK, SHORT, SegmentLabel } from "./customer-segment";

const pageSize = 20;
const zones = [RISK, SHORT, ACTIVE, ""];
const number = new Intl.NumberFormat("ru-RU");
const idOrder = new Intl.Collator("ru-RU", { numeric: true });

export function VipSpendTable({ people, baselineLabel, currentLabel, clientHref }: {
  people: Person[];
  baselineLabel: string;
  currentLabel: string;
  clientHref: (id: string) => string;
}) {
  const [segment, setSegment] = useState<string>(RISK);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const search = query.trim().replace(/^#\s*/, "").toLocaleLowerCase("ru");
  const matches = people
    .filter(person => (!segment || person.segment === segment) && person.id.toLocaleLowerCase("ru").includes(search))
    .sort((a, b) => b.total - a.total || idOrder.compare(a.id, b.id) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const rows = matches.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  return (
    <section className="report-panel vip-spend-panel">
      <div className="panel-heading">
        <h2>Траты VIP по покупателям</h2>
        <p>Покупатели отсортированы по общим тратам за период RFM.</p>
      </div>
      <div className="vip-spend-filters">
        <div className="registry-segments" role="group" aria-label="Зоны VIP">
          {zones.map(zone => (
            <button key={zone} type="button" aria-pressed={segment === zone} onClick={() => {
              setSegment(zone);
              setPage(0);
            }}>
              {zone ? <SegmentLabel segment={zone} /> : "Все VIP"}
            </button>
          ))}
        </div>
        <label className="registry-search">
          <span className="sr-only">Поиск VIP по ID</span>
          <Search size={17} aria-hidden />
          <input type="search" value={query} placeholder="Поиск по ID" onChange={event => {
            setQuery(event.target.value);
            setPage(0);
          }} />
        </label>
      </div>
      <div className="registry-results" role="status">
        Найдено {number.format(matches.length)} из {number.format(people.length)}
      </div>
      {rows.length ? (
        <>
          <div className="pixel-table">
            <div className="client-table-wrap" role="region" tabIndex={0} aria-label="Траты VIP по покупателям">
              <table className="client-table" aria-label="Траты VIP по покупателям">
                <thead>
                  <tr>
                    <th scope="col">ID покупателя</th>
                    <th scope="col">Сегмент</th>
                    <th scope="col">{baselineLabel}</th>
                    <th scope="col">{currentLabel}</th>
                    <th scope="col">Всего за период RFM</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(person => (
                    <tr key={person.id}>
                      <th scope="row">
                        <Link href={clientHref(person.id)} className="client-id" prefetch={false}>#{person.id}</Link>
                      </th>
                      <td><SegmentLabel segment={person.segment} /></td>
                      <td>{money(person.baseline_spend)}</td>
                      <td>{money(person.current_spend)}</td>
                      <td>{money(person.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {pages > 1 && (
            <div className="vip-spend-footer" role="group" aria-label="Страницы таблицы">
              <button type="button" className="widget-board-action" disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}>Назад</button>
              <span>Страница {number.format(currentPage + 1)} из {number.format(pages)}</span>
              <button type="button" className="widget-board-action" disabled={currentPage === pages - 1}
                onClick={() => setPage(currentPage + 1)}>Далее</button>
            </div>
          )}
        </>
      ) : (
        <div className="report-state">
          <div>
            <strong>{people.length ? "Покупатели не найдены" : "VIP-покупателей нет"}</strong>
            {people.length > 0 && <div className="state-body">Измените ID или выберите другую зону.</div>}
          </div>
        </div>
      )}
    </section>
  );
}
