"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";

export function PixelMenu({ label, value, options, onChange, bare = false, disabled = false }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  bare?: boolean;
  disabled?: boolean;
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
    if (disabled) return;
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

  return <div className={`month-menu${bare ? " month-menu-field" : ""}`} ref={root} onKeyDown={onKeyDown}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <span id={labelId} className={bare ? "sr-only" : "month-menu-label"}>{label}</span>
    <button ref={trigger} type="button" className="month-menu-button" aria-haspopup="listbox" disabled={disabled}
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
