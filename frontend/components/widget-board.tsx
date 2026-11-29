"use client";

import { ArrowUpRight, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

export type OverviewWidget = {
  id: string;
  title: string;
  content: ReactNode;
  details?: ReactNode;
  detailTitle?: string;
  detailSize?: "wide";
  defaultVisible?: boolean;
  defaultWidth?: number;
  defaultHeight?: number;
  minWidth?: number;
};

type WidgetState = { visible: boolean; width: number; height: number; widthCustom: boolean; heightCustom: boolean };
type WidgetEntry = { widget: OverviewWidget; state: WidgetState };
type Flow = "grid" | "pair" | "stack";
type BoardState = Record<string, WidgetState>;
type Edge = "left" | "right" | "bottom" | "corner";
type Resize = {
  edge: Edge;
  pointerId: number;
  handle: HTMLDivElement;
  cards: HTMLElement[];
  entries: WidgetEntry[];
  index: number;
  flow: Flow;
  startX: number;
  startY: number;
  x: number;
  y: number;
  renderedHeight: number;
  frameHeight: number;
  track: number;
  maxColumns: number;
  snapHeights: number[];
  previewWidth: number;
  previewHeight?: number;
};

const SHELF_KEY = "srez-overview-widgets-v2";
const LEGACY_KEY = "srez-overview-widgets-v1";
const LEGACY_OPTIONAL = new Set(["hypotheses", "validation"]);
const COLUMNS = 12;
const MIN_HEIGHT = 128;
const MAX_HEIGHT = 440;
const SNAP_DISTANCE = 8;
const FULL_ROW = new Set(["revenue", "buyers"]);
const narrow = "(max-width: 700px)";
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const minColumns = (widget: OverviewWidget) => clamp(Math.round(widget.minWidth ?? 3), 3, COLUMNS);
const limitHeight = (value: number) => clamp(Math.round(value), MIN_HEIGHT, MAX_HEIGHT);
const initial = (widget: OverviewWidget): WidgetState => ({
  visible: widget.defaultVisible !== false,
  width: clamp(widget.defaultWidth ?? 4, minColumns(widget), COLUMNS),
  height: limitHeight(widget.defaultHeight ?? 172),
  widthCustom: false,
  heightCustom: false,
});
const defaults = (widgets: OverviewWidget[]) => Object.fromEntries(widgets.map(widget => [widget.id, initial(widget)]));

function packRows(spans: number[], columns: number) {
  const rows: number[][] = [];
  let row: number[] = [];
  let used = 0;
  spans.forEach((span, index) => {
    const width = clamp(span, 1, columns);
    if (row.length && used + width > columns) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push(index);
    used += width;
  });
  if (row.length) rows.push(row);
  return rows;
}

function filledSpans(widths: number[], custom: boolean[]) {
  const spans = widths.slice();
  for (const indexes of packRows(widths, COLUMNS)) {
    let leftover = COLUMNS - indexes.reduce((total, index) => total + widths[index], 0);
    const flexible = indexes.filter(index => !custom[index]);
    const targets = flexible.length ? flexible : indexes;
    while (leftover > 0) {
      let pick = targets[0];
      for (const index of targets) if (spans[index] <= spans[pick]) pick = index;
      spans[pick] += 1;
      leftover -= 1;
    }
  }
  return spans;
}

function widgetSpans(entries: WidgetEntry[], flow: Flow) {
  if (flow === "stack") return entries.map(() => 1);
  if (flow === "pair") return entries.map(({ widget }) => FULL_ROW.has(widget.id) ? 2 : 1);
  return filledSpans(entries.map(({ state }) => state.width), entries.map(({ state }) => state.widthCustom));
}

function neighboringHeights(cards: HTMLElement[], index: number, frameHeight: number) {
  const top = cards[index].offsetTop;
  const heights: number[] = [];
  for (const [position, card] of cards.entries()) {
    if (position === index || card.offsetTop !== top) continue;
    // The saved height excludes the card frame. Compare its visible bottom edge.
    const height = Math.round(card.getBoundingClientRect().height - frameHeight);
    if (height >= MIN_HEIGHT && height <= MAX_HEIGHT) heights.push(height);
  }
  return heights;
}

function snapHeight(height: number, targets: number[]) {
  let result = height;
  let distance = SNAP_DISTANCE + 1;
  for (const target of targets) {
    const gap = Math.abs(height - target);
    if (gap >= distance) continue;
    result = target;
    distance = gap;
  }
  return result;
}

function readStorage(key: string): BoardState | undefined {
  try {
    const records: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (records && typeof records === "object" && !Array.isArray(records)) return records as BoardState;
  } catch { /* An unavailable store still allows changing the current layout. */ }
}

function restore(widgets: OverviewWidget[]): BoardState {
  const saved = readStorage(SHELF_KEY);
  const previous = saved ? undefined : readStorage(LEGACY_KEY);
  return Object.fromEntries(widgets.map(widget => {
    const fallback = initial(widget);
    const value = saved?.[widget.id];
    if (!value || typeof value !== "object") {
      const legacy = previous?.[widget.id]?.visible;
      if (typeof legacy === "boolean" && legacy !== !LEGACY_OPTIONAL.has(widget.id)) fallback.visible = legacy;
      return [widget.id, fallback];
    }
    const width = Number.isFinite(value.width) ? clamp(Math.round(value.width), minColumns(widget), COLUMNS) : fallback.width;
    const height = Number.isFinite(value.height) ? limitHeight(value.height) : fallback.height;
    return [widget.id, {
      visible: typeof value.visible === "boolean" ? value.visible : fallback.visible,
      width,
      height,
      widthCustom: typeof value.widthCustom === "boolean" ? value.widthCustom : width !== fallback.width,
      heightCustom: typeof value.heightCustom === "boolean" ? value.heightCustom : height !== fallback.height,
    }];
  }));
}

function previewResize(resize: Resize) {
  const { cards, edge, entries, index } = resize;
  const { widget, state } = entries[index];
  const deltaX = (resize.x - resize.startX) * (edge === "left" ? -1 : 1);
  const width = resize.flow === "grid" && edge !== "bottom"
    ? clamp(state.width + Math.round(deltaX / resize.track), minColumns(widget), resize.maxColumns)
    : state.width;
  if (width !== resize.previewWidth) {
    const widths = entries.map((entry, i) => i === index ? width : entry.state.width);
    const custom = entries.map((entry, i) => entry.state.widthCustom || (i === index && width !== state.width));
    const spans = filledSpans(widths, custom);
    cards.forEach((card, i) => card.style.setProperty("--widget-live-width", String(spans[i])));
    resize.previewWidth = width;
    // Only crossing a grid column can change the set of neighbors during a corner drag.
    if (edge === "corner") resize.snapHeights = neighboringHeights(cards, index, resize.frameHeight);
  }
  const deltaY = resize.y - resize.startY;
  const height = (edge === "bottom" || edge === "corner") && Math.abs(deltaY) >= 2
    ? snapHeight(limitHeight(resize.renderedHeight + deltaY), resize.snapHeights)
    : undefined;
  if (height !== resize.previewHeight) {
    const style = cards[index].style;
    if (height === undefined) style.removeProperty("--widget-live-height");
    else style.setProperty("--widget-live-height", `${height}px`);
    resize.previewHeight = height;
  }
  return { width, height };
}

function WidgetFace({ widget, openDetails }: { widget: OverviewWidget; openDetails: () => void }) {
  return <div className="widget-card-main">
    <div className="widget-card-heading">
      <h2>{widget.title}</h2>
      {widget.details && <button type="button" className="widget-detail-control"
        aria-label={`Подробности: ${widget.title}`} title="Открыть подробности" onClick={openDetails}>
        <ArrowUpRight size={17} aria-hidden />
      </button>}
    </div>
    <div className="widget-card-content">{widget.content}</div>
  </div>;
}

function edgeName(edge: Edge, title: string) {
  if (edge === "left") return `Изменить ширину слева: ${title}`;
  if (edge === "right") return `Изменить ширину: ${title}`;
  if (edge === "bottom") return `Изменить высоту: ${title}`;
  return `Изменить ширину и высоту: ${title}`;
}

function WidgetSwitch({ label, enabled, onChange }: {
  label: string;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  return <button type="button" className="widget-choice" role="switch" aria-checked={enabled}
    onClick={event => {
      const start = press.current;
      press.current = null;
      if (event.detail === 0 || !start || (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6)) {
        onChange(!enabled);
      }
    }}
    onPointerDown={event => {
      if (event.isPrimary && event.button === 0) press.current = { x: event.clientX, y: event.clientY, moved: false };
    }}
    onPointerMove={event => {
      const start = press.current;
      if (event.isPrimary && start && Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 6) start.moved = true;
    }}>
    <span className="widget-choice-title">{label}</span>
    <span className="widget-switch-track" aria-hidden><span className="widget-switch-thumb" /></span>
  </button>;
}

export function WidgetBoard({ widgets }: { widgets: OverviewWidget[] }) {
  const [settings, setSettings] = useState<BoardState>(() => defaults(widgets));
  const [ready, setReady] = useState(false);
  const [chooser, setChooser] = useState(false);
  const [detailId, setDetailId] = useState<string>();
  const chooserPanel = useRef<HTMLDivElement>(null);
  const chooserTrigger = useRef<HTMLButtonElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<Resize | null>(null);
  const frame = useRef<number | null>(null);
  const frames = useRef<Map<string, { left: number; top: number }>>(new Map());
  const placed = useRef<string | null>(null);
  const seenMotion = useRef(false);
  const [flow, setFlow] = useState<Flow>("grid");
  const [fit, setFit] = useState<Record<string, number>>({});
  const flowSeen = useRef(flow);
  const selected = widgets.find(widget => widget.id === detailId);
  const entries = widgets.map(widget => ({ widget, state: settings[widget.id] ?? initial(widget) }))
    .filter(({ state }) => state.visible);
  const spans = widgetSpans(entries, flow);

  useLayoutEffect(() => {
    const shell = board.current?.closest<HTMLElement>(".widget-board-shell");
    const read = (): Flow => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const width = shell?.clientWidth ?? window.innerWidth;
      if (window.matchMedia("(max-width: 340px)").matches || width <= 21 * rem) return "stack";
      if (window.matchMedia("(max-width: 700px)").matches) return "pair";
      return "grid";
    };
    const apply = () => setFlow(current => {
      const next = read();
      return current === next ? current : next;
    });
    apply();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    if (shell && observer) observer.observe(shell);
    window.addEventListener("resize", apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);

  useLayoutEffect(() => {
    const grid = board.current;
    if (!grid) return;
    const cards = [...grid.querySelectorAll<HTMLElement>("[data-widget-id]")];
    const origin = grid.getBoundingClientRect();
    const next = new Map<string, { left: number; top: number }>();
    cards.forEach(card => {
      const id = card.dataset.widgetId;
      if (id) next.set(id, { left: origin.left + card.offsetLeft, top: origin.top + card.offsetTop });
    });
    const signature = `${flow}:${cards.map(card => card.dataset.widgetId).join("|")}`;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (seenMotion.current && !reduced && placed.current !== null && placed.current !== signature) {
      cards.forEach(card => {
        const id = card.dataset.widgetId;
        if (!id) return;
        const before = frames.current.get(id);
        const after = next.get(id);
        if (!after) return;
        if (!before) {
          card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
          return;
        }
        const dx = before.left - after.left;
        const dy = before.top - after.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
        card.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
          { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
      });
    }
    frames.current = next;
    placed.current = signature;
    if (!seenMotion.current) requestAnimationFrame(() => { seenMotion.current = true; });
  });

  useLayoutEffect(() => {
    if (flowSeen.current !== flow) {
      flowSeen.current = flow;
      if (Object.keys(fit).length) setFit({});
      return;
    }
    const grid = board.current;
    if (!grid || drag.current) return;
    const cards = [...grid.querySelectorAll<HTMLElement>("[data-widget-id]")];
    const next = { ...fit };
    let changed = false;
    const raise = (card: HTMLElement, desired: number) => {
      const id = card.dataset.widgetId;
      if (!id) return;
      const capped = Math.min(MAX_HEIGHT, desired);
      if (capped > (next[id] ?? 0) + 0.5) {
        next[id] = capped;
        changed = true;
      }
    };
    cards.forEach(card => {
      if (card.hasAttribute("data-height-custom") || (fit[card.dataset.widgetId ?? ""] ?? 0) >= card.offsetHeight) return;
      const content = card.querySelector<HTMLElement>(".widget-card-content");
      const extra = content ? content.scrollHeight - content.clientHeight : 0;
      if (extra > 1 && extra <= 4) raise(card, card.offsetHeight + Math.ceil(extra));
    });
    if (changed) setFit(next);
  });

  useEffect(() => {
    setSettings(restore(widgets));
    setReady(true);
  }, []); // Widget preferences belong to this browser.

  useEffect(() => {
    if (!ready) return;
    try { window.localStorage.setItem(SHELF_KEY, JSON.stringify(settings)); } catch { /* Keep in-memory settings. */ }
  }, [ready, settings]);

  useEffect(() => {
    if (!chooser) return;
    const dismissOutside = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || chooserPanel.current?.contains(target) || chooserTrigger.current?.contains(target)) return;
      if (!target.closest(".widget-edge")) setChooser(false);
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [chooser]);

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (selected && !panel.open) {
      panel.showModal();
      panel.scrollTop = 0;
    }
    if (!selected && panel.open) panel.close();
  }, [selected]);

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  function update(widget: OverviewWidget, patch: Partial<WidgetState>) {
    setSettings(current => ({ ...current, [widget.id]: { ...(current[widget.id] ?? initial(widget)), ...patch } }));
  }

  function dismissChooser() {
    setChooser(false);
    chooserTrigger.current?.focus({ preventScroll: true });
  }

  function startResize(event: PointerEvent<HTMLDivElement>, index: number, edge: Edge) {
    const grid = board.current;
    if (event.button !== 0 || drag.current || !grid) return;
    const cards = [...grid.querySelectorAll<HTMLElement>("[data-widget-id]")];
    const cardElement = cards[index];
    const face = cardElement?.querySelector(".widget-card-main");
    if (!face) return;
    const card = cardElement.getBoundingClientRect();
    const bounds = grid.getBoundingClientRect();
    if (!bounds.width) return;
    const gap = Number.parseFloat(getComputedStyle(grid).columnGap) || 0;
    const track = (bounds.width + gap) / COLUMNS;
    const available = edge === "left" ? card.right - bounds.left : bounds.right - card.left;
    const width = entries[index].state.width;
    const maxColumns = clamp(Math.round((available + gap) / track), width, COLUMNS);
    const renderedHeight = face.getBoundingClientRect().height;
    const frameHeight = card.height - renderedHeight;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      edge, pointerId: event.pointerId, handle: event.currentTarget, cards, entries, index, flow,
      startX: event.pageX, startY: event.pageY, x: event.pageX, y: event.pageY,
      renderedHeight, frameHeight, track, maxColumns, previewWidth: width,
      snapHeights: edge === "bottom" || edge === "corner" ? neighboringHeights(cards, index, frameHeight) : [],
    };
    cardElement.dataset.resizeSource = "";
    grid.dataset.resizing = edge;
  }

  function moveResize(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.pageX;
    current.y = event.pageY;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const resize = drag.current;
      // Update layout once per frame without rendering the widget contents again.
      if (resize) previewResize(resize);
    });
  }

  function finishResize(event?: PointerEvent<HTMLDivElement>) {
    const resize = drag.current;
    if (!resize || (event && resize.pointerId !== event.pointerId)) return;
    drag.current = null;
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    if (event) {
      resize.x = event.pageX;
      resize.y = event.pageY;
      const { width, height } = previewResize(resize);
      const { widget, state } = resize.entries[resize.index];
      const patch: Partial<WidgetState> = {};
      if (width !== state.width) Object.assign(patch, { width, widthCustom: true });
      if (height !== undefined && (height !== state.height || !state.heightCustom)) {
        Object.assign(patch, { height, heightCustom: true });
      }
      if (Object.keys(patch).length) update(widget, patch);
    }
    for (const card of resize.cards) card.style.removeProperty("--widget-live-width");
    const active = resize.cards[resize.index];
    active.style.removeProperty("--widget-live-height");
    delete active.dataset.resizeSource;
    if (board.current) delete board.current.dataset.resizing;
    if (resize.handle.hasPointerCapture(resize.pointerId)) resize.handle.releasePointerCapture(resize.pointerId);
  }

  function cancelResize(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId === drag.current?.pointerId) finishResize();
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>, index: number, edge: Edge) {
    if (drag.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        finishResize();
      }
      return;
    }
    const { widget, state } = entries[index];
    if ((edge === "bottom" || edge === "corner") && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const face = event.currentTarget.closest(".widget-card")?.querySelector(".widget-card-main");
      const rendered = Math.round(face?.getBoundingClientRect().height ?? state.height);
      const height = limitHeight(rendered + (event.key === "ArrowDown" ? 20 : -20));
      update(widget, { height, heightCustom: true });
    }
    if (edge !== "bottom" && (event.key === "ArrowRight" || event.key === "ArrowLeft") && !window.matchMedia(narrow).matches) {
      event.preventDefault();
      const step = (event.key === "ArrowRight" ? 1 : -1) * (edge === "left" ? -1 : 1);
      update(widget, { width: clamp(state.width + step, minColumns(widget), COLUMNS), widthCustom: true });
    }
  }

  return <div className="widget-board-shell">
    <div className="widget-board-toolbar">
      <button ref={chooserTrigger} type="button" className="widget-board-action" aria-expanded={chooser} aria-controls={chooser ? "widget-catalog" : undefined}
        onClick={() => setChooser(open => !open)}>
        <Plus size={15} aria-hidden /> Добавить виджет
      </button>
      {chooser && <div ref={chooserPanel} className="widget-catalog" id="widget-catalog" onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          dismissChooser();
        }
      }}>
        <div className="widget-catalog-heading">
          <h2>Виджеты на обзоре</h2>
          <span className="widget-catalog-count">Включено {entries.length} из {widgets.length}</span>
        </div>
        <fieldset className="widget-catalog-options"><legend className="sr-only">Виджеты на обзоре</legend>
          {widgets.map(widget => <WidgetSwitch key={widget.id} label={widget.title}
            enabled={(settings[widget.id] ?? initial(widget)).visible}
            onChange={value => update(widget, { visible: value })} />)}
        </fieldset>
        <div className="widget-catalog-actions">
          <button type="button" className="widget-board-action" onClick={() => setSettings(defaults(widgets))}>Сбросить настройки</button>
          <button type="button" className="widget-board-action widget-catalog-done" onClick={dismissChooser}>Готово</button>
        </div>
      </div>}
    </div>
    {!entries.length && <p className="report-hint">Добавьте виджет, чтобы собрать свой обзор.</p>}
    <div className="widget-board" ref={board}>
      {entries.map(({ widget, state }, index) => {
        const height = state.heightCustom ? state.height : Math.max(state.height, fit[widget.id] ?? 0);
        const style = { "--widget-width": spans[index], "--widget-height": `${height}px` } as CSSProperties;
        return <section className="widget-card" key={widget.id} style={style} aria-label={widget.title} data-widget-id={widget.id}
          data-width-custom={state.widthCustom ? "" : undefined} data-height-custom={state.heightCustom ? "" : undefined}>
          <WidgetFace widget={widget} openDetails={() => setDetailId(widget.id)} />
          {(["left", "right", "bottom", "corner"] as const).map(edge => <div key={edge}
            className={`widget-edge widget-edge-${edge}`} data-resize-edge={edge} role={edge === "corner" ? undefined : "separator"}
            aria-orientation={edge === "bottom" ? "horizontal" : edge === "corner" ? undefined : "vertical"}
            aria-label={edgeName(edge, widget.title)} tabIndex={edge === "corner" ? -1 : 0}
            aria-valuenow={edge === "bottom" ? state.height : edge === "corner" ? undefined : state.width}
            aria-valuemin={edge === "bottom" ? MIN_HEIGHT : edge === "corner" ? undefined : minColumns(widget)}
            aria-valuemax={edge === "bottom" ? MAX_HEIGHT : edge === "corner" ? undefined : COLUMNS}
            onKeyDown={event => resizeWithKeyboard(event, index, edge)}
            onPointerDown={event => startResize(event, index, edge)} onPointerMove={moveResize}
            onPointerUp={finishResize} onPointerCancel={cancelResize} onLostPointerCapture={cancelResize}>
            {edge === "corner" && <svg className="widget-grip" viewBox="0 0 12 12" aria-hidden>
              <path d="M4 11H11V4" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M7.5 11H11V7.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>}
          </div>)}
        </section>;
      })}
    </div>
    <dialog ref={dialog} className="widget-detail" data-detail-size={selected?.detailSize}
      aria-labelledby="widget-detail-title" onClose={() => setDetailId(undefined)}
      onClick={event => {
        if (event.currentTarget !== event.target) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right) event.currentTarget.close();
      }}>
      {selected && <>
        <header className="widget-detail-header">
          <strong id="widget-detail-title">{selected.detailTitle ?? selected.title}</strong>
          <button type="button" className="widget-detail-control" aria-label="Закрыть подробности" onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="widget-detail-body">{selected.details}</div>
      </>}
    </dialog>
  </div>;
}
