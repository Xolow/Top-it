import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const frontend = fileURLToPath(new URL("..", import.meta.url));
const source = resolve(process.env.RFM_E2E_SNAPSHOT ?? join(frontend, "../output/frontend.json"));
let directory, file, server, browser, origin, activeSlices, active, nativePerson;

async function replaceSnapshot() {
  await copyFile(source, file + ".new");
  await rename(file + ".new", file);
}

before(async () => {
  activeSlices = Object.values(JSON.parse(await readFile(source, "utf8"))).sort((a, b) => b.day.localeCompare(a.day));
  active = activeSlices[0];
  nativePerson = active.people.find(person => active.details[person.id]?.totals && active.details[person.id]?.lines?.length);
  directory = await mkdtemp(join(tmpdir(), "top-it-browser-"));
  file = join(directory, "snapshot.json");
  await replaceSnapshot();
  server = spawn(process.execPath, [
    join(frontend, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", "0",
  ], {
    cwd: frontend,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", RFM_SNAPSHOT_PATH: file },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", chunk => { logs = (logs + chunk).slice(-4000); });
  }
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && server.exitCode === null) {
    const address = logs.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
    if (address && (await fetch(address).catch(() => null))?.ok) {
      origin = address;
      break;
    }
    await delay(100);
  }
  assert.ok(origin, "Приёмочный сервер не запустился:\n" + logs);
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH });
});

after(async () => {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});

const route = (section, day = active.day, client = nativePerson?.id) =>
  origin + "/?" + new URLSearchParams({ section, date: day, client });
const nav = (page, name) =>
  page.getByRole("navigation", { name: "Разделы аналитики" }).getByRole("link", { name: name === "Клиенты" ? /^(Клиенты|Покупатели)$/ : name, exact: true });
const seen = (locator) => locator.first().waitFor();
const exact = (page, text) => page.getByText(text, { exact: true });
const normalized = (value) => value.replace(/\s+/g, " ");
const quantityFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

async function offlineBrowser(width, check) {
  const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
  const errors = [];
  try {
    await page.route("**/*", (request) => {
      const url = request.request().url();
      if (new URL(url).origin === origin) return request.continue();
      errors.push("Внешний запрос " + url);
      return request.abort();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
    });
    await check(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

test("Месячные срезы: RFM, сегменты, корзины и переходы", async () => {
  assert.ok(active.comparison, "Нужна публикация сравнения месяцев");
  await checkMonthSnapshot();
});

test("Список месяцев прокручивается отдельно и управляется с клавиатуры", async () => {
  await offlineBrowser(375, async page => {
    await page.goto(route("overview"));
    const trigger = page.locator(".month-menu-button");
    const list = page.getByRole("listbox", { name: "Сравнение месяцев" });
    await trigger.press("ArrowDown");
    await seen(list);
    const selected = list.getByRole("option", { selected: true });
    assert.ok(await selected.evaluate(element => element === document.activeElement));
    await page.keyboard.press("End");
    const last = list.getByRole("option").last();
    assert.ok(await last.evaluate(element => element === document.activeElement));
    assert.ok(await list.evaluate(element => element.scrollTop > 0));
    assert.ok(await list.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
    }));
    await list.hover();
    await page.mouse.wheel(0, 600);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.keyboard.press("Escape");
    assert.equal(await list.count(), 0);
    assert.ok(await trigger.evaluate(element => element === document.activeElement));
    await trigger.click();
    await seen(list);
    await page.mouse.click(4, 4);
    assert.equal(await list.count(), 0);
  });
});

test("Боковое меню меняет ширину, отменяет жест и сохраняет навигацию при сворачивании", async () => {
  await offlineBrowser(1440, async page => {
    await page.goto(route("overview"));
    const separator = page.getByRole("separator", { name: "Ширина меню" });
    const sidebar = page.locator(".report-sidebar");
    const shell = page.locator(".report-shell");
    const width = () => sidebar.evaluate(element => Math.round(element.getBoundingClientRect().width));
    async function startDrag() {
      const handle = await separator.boundingBox();
      assert.ok(handle);
      const x = handle.x + handle.width / 2;
      await page.mouse.move(x, handle.y + 200);
      await page.mouse.down();
      return x;
    }
    async function expectWidth(expected) {
      await page.waitForFunction(value => Math.round(document.querySelector(".report-sidebar").getBoundingClientRect().width) === value, expected);
      assert.equal(await separator.getAttribute("aria-valuenow"), String(expected));
    }

    await seen(separator);
    assert.equal(await width(), 288);
    await startDrag();
    await page.mouse.move(800, 200, { steps: 6 });
    await expectWidth(440);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expectWidth(288);
    assert.equal(await shell.getAttribute("data-resizing"), null);

    const openX = await startDrag();
    await page.mouse.move(openX - 108, 200, { steps: 6 });
    await expectWidth(180);
    assert.equal(await shell.getAttribute("data-sidebar"), "compact");
    await page.mouse.move(5, 200, { steps: 8 });
    await expectWidth(88);
    await page.mouse.up();
    assert.equal(await shell.getAttribute("data-sidebar"), "compact");
    assert.ok(await separator.evaluate(element => element === document.activeElement));
    await page.reload();
    await expectWidth(88);
    assert.ok(await nav(page, "Корзины").evaluate(element => element.clientWidth >= 44 && element.clientHeight >= 44));
    assert.equal(await nav(page, "Корзины").locator(".menu-icon").evaluate(element => element.clientWidth), 22);
    await nav(page, "Корзины").hover();
    await nav(page, "Корзины").locator(".menu-tooltip").waitFor();
    await nav(page, "Корзины").click();
    await seen(page.getByRole("heading", { name: "Состав последнего чека" }));
    await expectWidth(88);

    const compactX = await startDrag();
    await page.mouse.move(compactX + 100, 200, { steps: 6 });
    await expectWidth(188);
    await page.mouse.move(compactX + 200, 200, { steps: 8 });
    await expectWidth(288);
    await page.mouse.up();
    await separator.press("ArrowRight");
    await expectWidth(304);
    await page.reload();
    await expectWidth(304);

    await page.setViewportSize({ width: 375, height: 900 });
    assert.equal(await separator.isVisible(), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  });
});

test("Мобильная вёрстка, крупный текст и переход с клавиатуры", async () => {
  for (const width of [390, 768]) {
    await offlineBrowser(width, async (page) => {
      const client = nativePerson?.id ?? active.people.find(person => active.details[person.id]?.totals)?.id;
      assert.ok(client, "Нет клиента с товарными строками");
      await page.goto(route("overview", active.day, client));
      await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
      await nav(page, "Клиенты").focus();
      await page.keyboard.press("Enter");
      await seen(page.getByRole("heading", { name: `${active.source === "Complete Journey 2.0" && active.comparison ? "Человек" : active.analysis_unit === "client" ? "Клиент" : "Домохозяйство"} #${client}` }));
      for (const [name, heading] of [
        ["Корзины", "Состав последнего чека"], ["Удержание", "Гипотезы об изменении покупок"],
        ["Обзор", "Уходящие лидеры"],
      ]) {
        await nav(page, name).click();
        await seen(page.getByRole("heading", { name: heading }));
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
        assert.ok(fits, `Горизонтальный выход страницы на ширине ${width}, раздел ${name}`);
      }
    });
  }
});

test("Отсутствующая и повреждённая публикация восстанавливается", async () => {
  await rm(file);
  try {
    await offlineBrowser(1440, async page => {
      await page.goto(origin);
      await seen(page.getByText(/Публикация пока не создана/));
      await writeFile(file, "{ invalid");
      await page.getByRole("button", { name: "Повторить" }).click();
      await seen(page.getByText(/Не удалось прочитать публикацию/));
      await replaceSnapshot();
      await page.getByRole("button", { name: "Повторить" }).click();
      await seen(page.getByRole("heading", { name: "Сравнение месяцев", exact: true }));
    });
  } finally { await replaceSnapshot(); }
});

const formatRub = value => value == null ? "—" : normalized(new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(value));
const formatCount = value => normalized(new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value));
const monthLabel = value => new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(value + "T00:00:00Z")).replace(" г.", "");
const dateLabel = value => value.split("-").reverse().join(".");
const precedingDate = value => { const date = new Date(value + "T00:00:00Z"); date.setUTCDate(date.getUTCDate() - 1); return date.toISOString().slice(0, 10); };

async function assertMonthPanel(page, slice) {
  const c = slice.comparison;
  const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Сравнение месяцев", exact: true }) });
  const text = normalized(await panel.innerText());
  assert.ok(text.includes(`${dateLabel(c.baseline_start)}–${dateLabel(precedingDate(c.current_start))}`));
  assert.ok(text.includes(`${dateLabel(c.current_start)}–${dateLabel(precedingDate(c.cutoff))}`));
  const table = panel.getByRole("table", { name: "Сравнение календарных месяцев" });
  await seen(table.getByRole("columnheader", { name: monthLabel(c.baseline_start), exact: true }));
  await seen(table.getByRole("columnheader", { name: monthLabel(c.current_start), exact: true }));
  const unit = slice.source === "Complete Journey 2.0" && slice.comparison ? "Покупатели" : slice.analysis_unit === "client" ? "Клиенты" : "Домохозяйства";
  const rows = [
    [unit, c.baseline.households, c.current.households, formatCount],
    ["Чеки", c.baseline.purchases, c.current.purchases, formatCount],
    ["Сумма продаж", c.baseline.sales, c.current.sales, formatRub],
    ["Средний чек", c.baseline.average_check, c.current.average_check, formatRub],
    [`${unit} с покупками в обоих месяцах`, c.matched_households, c.matched_households, formatCount],
    ["Чеки покупателей в обоих месяцах", c.matched_baseline.purchases, c.matched_current.purchases, formatCount],
    ["Сумма продаж по общей группе", c.matched_baseline.sales, c.matched_current.sales, formatRub],
  ];
  for (const [label, first, second, format] of rows) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
    const cells = await row.locator("td").allTextContents();
    assert.deepEqual(cells.map(normalized), [format(first), format(second)], label);
  }
}
async function checkMonthSnapshot() {
  assert.ok(activeSlices.length >= 2, "Нужны два сравнения месяцев");
  const client = nativePerson?.id ?? active.people.find(person => active.details[person.id]?.totals)?.id;
  assert.ok(client, "Нет покупателя с деталями");
  await offlineBrowser(1440, async page => {
    await page.goto(route("overview", active.day, client));
    await seen(page.getByRole("heading", { name: "Уходящие лидеры", exact: true }));
    await assertMonthPanel(page, active);
    if (active.source === "Complete Journey 2.0") {
      await seen(exact(page, "Покупатели считаются по анонимным ID. Один ID может объединять покупки семьи."));
      await seen(exact(page, "VIP-покупатели"));
      await nav(page, "Клиенты").click();
      await seen(page.getByRole("heading", { name: `Человек #${client}` }));
      await seen(page.getByRole("table", { name: "Таблица RFM покупателей" }));
      await nav(page, "Корзины").click();
      await seen(page.getByLabel("Человек", { exact: true }));
      const detail = active.details[client];
      if (detail.lines?.length) {
        await page.locator(".basket-lines summary").click();
        const headers = await page.getByRole("table", { name: "Товарные строки чека" }).getByRole("columnheader").allTextContents();
        assert.deepEqual(headers, ["id_строки", "номер_чека", "дата_время", "точка_питания", "блюдо", "категория", "количество", "цена_за_единицу", "сумма_строки"]);
        const first = detail.lines[0];
        const cells = (await page.locator(".basket-lines tbody tr").first().locator("td").allTextContents()).map(normalized);
        assert.equal(cells[0], String(first.source_row));
        assert.equal(cells[1], first.basket_id ?? detail.totals?.basket_id ?? "—");
        assert.equal(cells[2], first.purchase_datetime || detail.totals?.purchase_day || "—");
        assert.equal(cells[3], first.store_id ? `Магазин №${first.store_id}` : "—");
        assert.ok(cells[4].startsWith(first.product_name?.trim() || first.category));
        assert.equal(cells[5], first.category);
        assert.equal(cells[6], normalized(quantityFormatter.format(first.quantity)));
        assert.equal(cells[7], formatRub(first.unit_price));
        assert.equal(cells[8], formatRub(first.sales_value));
      }
      await nav(page, "Удержание").click();
      assert.doesNotMatch(await page.locator("#report-main").innerText(), /домохозяйств/i);
      await nav(page, "Обзор").click();
      await seen(page.getByRole("heading", { name: "Сравнение месяцев", exact: true }));
    }
    const pairLabel = (slice) => `${monthLabel(slice.comparison.baseline_start)} — ${monthLabel(slice.comparison.current_start)}`;
    await page.getByRole("button", { name: pairLabel(active), exact: true }).click();
    const months = page.getByRole("listbox", { name: "Сравнение месяцев" });
    assert.equal(await months.getByRole("option", { name: pairLabel(active), exact: true }).getAttribute("aria-selected"), "true");
    const next = activeSlices.find(slice => slice.day !== active.day && slice.comparison && slice.source === active.source);
    assert.ok(next, "Нет второго сравнения");
    await months.getByRole("option", { name: pairLabel(next), exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("date") === next.day);
    await assertMonthPanel(page, next);
  });
}
