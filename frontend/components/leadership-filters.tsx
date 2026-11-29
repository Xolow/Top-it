"use client";

import { ChevronDown, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { FilterOption, InsightsFilters, InsightsHref, LeadershipReport } from "../data/insights-types";

function SearchFilter({ label, allLabel, value, options, onSelect }: {
  label: string;
  allLabel: string;
  value: string;
  options: FilterOption[];
  onSelect: (value: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find(option => option.id === value);
  const selectedLabel = value ? selected?.label ?? value : allLabel;
  const needle = query.trim().replace(/^[#№]\s*/, "").toLocaleLowerCase("ru");
  const matches = [{ id: "", label: allLabel }, ...options].filter(option =>
    !needle || `${option.id} ${option.label}`.toLocaleLowerCase("ru").includes(needle)
  );
  const activeIndex = Math.min(active, matches.length - 1);

  useEffect(() => {
    const popup = list.current;
    const item = popup?.children[activeIndex];
    if (!open || !popup || !item) return;
    const viewport = popup.getBoundingClientRect();
    const option = item.getBoundingClientRect();
    if (option.top < viewport.top) popup.scrollTop += option.top - viewport.top;
    if (option.bottom > viewport.bottom) popup.scrollTop += option.bottom - viewport.bottom;
  }, [open, activeIndex, query]);

  function choose(next: string) {
    input.current?.focus();
    setOpen(false);
    setQuery("");
    setActive(0);
    if (next !== value) onSelect(next);
  }

  return (
    <div className="leadership-filter" onBlur={event => {
      const next = event.relatedTarget;
      if (next instanceof Node && event.currentTarget.contains(next)) return;
      const node = event.currentTarget;
      window.setTimeout(() => {
        if (!node.isConnected) return;
        const active = document.activeElement;
        if (active instanceof Node && node.contains(active)) return;
        if (node.matches(":hover")) return;
        setOpen(false);
      }, 0);
    }}>
      <label htmlFor={id}>{label}</label>
      <div className="leadership-filter-control">
        <Search size={16} className="leadership-filter-icon" aria-hidden />
        <input ref={input} id={id} role="combobox" autoComplete="off"
          aria-expanded={open} aria-controls={open && matches.length ? `${id}-list` : undefined} aria-autocomplete="list"
          aria-activedescendant={open && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
          value={open ? query : selectedLabel} placeholder={selectedLabel}
          onFocus={() => { setQuery(""); setActive(0); setOpen(true); }}
          onClick={() => { if (!open) { setQuery(""); setActive(0); setOpen(true); } }}
          onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true); }}
          onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) { setQuery(""); setOpen(true); setActive(0); }
              else if (matches.length) setActive(index => event.key === "ArrowDown" ? Math.min(index + 1, matches.length - 1) : Math.max(index - 1, 0));
            } else if (event.key === "Enter" && open && activeIndex >= 0) {
              event.preventDefault(); choose(matches[activeIndex].id);
            } else if (event.key === "Escape" && open) {
              event.preventDefault(); setOpen(false);
            }
          }} />
        {value && <button type="button" className="leadership-filter-clear" aria-label={label === "Магазин" ? "Сбросить магазин" : "Сбросить категорию"} onClick={() => choose("")}><X size={15} aria-hidden /></button>}
        <ChevronDown size={16} className="leadership-filter-chevron" aria-hidden />
      </div>
      {open && <div className="leadership-filter-popup">
        {matches.length ? <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label}>
          {matches.map((option, index) => <li id={`${id}-option-${index}`} key={option.id} role="option"
            aria-selected={option.id === value} data-active={index === active || undefined}
            onMouseMove={event => { if (event.buttons === 0) setActive(index); }} onMouseDown={event => event.preventDefault()}
            onClick={() => choose(option.id)}>{option.label}</li>)}
        </ul> : <p className="leadership-filter-empty" role="status">Ничего не найдено</p>}
      </div>}
    </div>
  );
}

export function LeadershipFilters({ report, filters, href }: {
  report: Pick<LeadershipReport, "stores" | "categories">;
  filters: InsightsFilters;
  href: InsightsHref;
}) {
  const router = useRouter();
  return <section id="leadership-filters" className="leadership-filters" aria-label="Фильтры сводки">
    <SearchFilter label="Магазин" allLabel="Все магазины" value={filters.store} options={report.stores}
      onSelect={store => router.push(href({ store: store || null }), { scroll: false })} />
    <SearchFilter label="Категория" allLabel="Все категории" value={filters.category} options={report.categories}
      onSelect={category => router.push(href({ category: category || null }), { scroll: false })} />
  </section>;
}
