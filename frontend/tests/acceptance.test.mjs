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
        ["Обзор", "Что изменило выручку"],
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
      await seen(exact(page, `Источник данных · ${active.source}`));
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
  const panel = page.locator("section.report-panel").filter({ has: page.getByRole("heading", { name: "Сравнение месяцев", exact: true }) });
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
    await seen(exact(page, `Источник данных · ${active.source}`));
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("checkbox", { name: "Сравнение месяцев" }).check();
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("button", { name: "Подробности: Сравнение месяцев" }).click();
    await assertMonthPanel(page, active);
    await page.getByRole("button", { name: "Закрыть подробности" }).click();
    if (active.source === "Complete Journey 2.0") {
      await seen(exact(page, "Покупатели считаются по анонимным ID. Один ID может объединять покупки семьи."));
      await page.getByRole("button", { name: "Подробности: Показатели VIP" }).click();
      await seen(exact(page, "VIP-покупатели"));
      await page.getByRole("button", { name: "Закрыть подробности" }).click();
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
      await seen(page.getByRole("button", { name: "Подробности: Сравнение месяцев" }));
    }
    const pairLabel = slice => `${monthLabel(slice.comparison.baseline_start)} — ${monthLabel(slice.comparison.current_start)}`;
    await page.locator(".month-menu-button").click();
    const months = page.getByRole("listbox", { name: "Сравнение месяцев" });
    assert.equal(await months.getByRole("option", { name: pairLabel(active), exact: true }).getAttribute("aria-selected"), "true");
    const next = activeSlices.find(slice => slice.day !== active.day && slice.comparison && slice.source === active.source);
    assert.ok(next, "Нет второго сравнения");
    await months.getByRole("option", { name: pairLabel(next), exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("date") === next.day);
    await page.getByRole("button", { name: "Подробности: Сравнение месяцев" }).click();
    await assertMonthPanel(page, next);
  });
}

test("Историческая проверка, приоритеты и воспроизводимые выгрузки", async () => {
  const april = activeSlices.find(slice => slice.day === "2017-04-30");
  assert.ok(april?.validation, "Нужен обновлённый снимок с исторической проверкой");
  const eligible = activeSlices.filter(slice => slice.validation?.available);
  assert.equal(eligible.length, 9);
  for (const strategy of ["rfm", "recency"]) {
    assert.equal(eligible.reduce((n, slice) => n + slice.validation[strategy].selected, 0), 692);
    assert.equal(eligible.reduce((n, slice) => n + slice.validation[strategy].no_purchase, 0), strategy === "rfm" ? 31 : 40);
    assert.equal(eligible.reduce((n, slice) => n + slice.validation[strategy].lower_frequency, 0), strategy === "rfm" ? 257 : 222);
  }
  assert.equal(activeSlices.find(slice => slice.day === "2017-11-30").validation.available, false);
  await offlineBrowser(1440, async page => {
    await page.goto(route("overview", april.day));
    await page.getByRole("group", { name: "Группа покупателей" }).getByRole("link", { name: "Покупали в обоих месяцах" }).click();
    await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
    const explanation = page.locator("section").filter({ has: page.getByRole("heading", { name: "Что изменило выручку" }) });
    await seen(explanation.getByText(/\+0,94%/));
    await page.getByRole("button", { name: "Закрыть подробности" }).click();
    await nav(page, "Проверка риска").click();
    const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Историческая проверка сигналов" }) });
    await seen(panel.getByText(/257 из 692/));
    await seen(panel.getByText(/222 из 692/));
    await seen(panel.getByText(/покупатель × срез/).first());
    await seen(panel.getByText("Не включён в итог"));
    await panel.getByRole("group", { name: "Цель проверки" }).getByRole("link", { name: "Нет покупок за 28 дней" }).click();
    await seen(panel.getByText(/31 из 692/));
    await seen(panel.getByText(/40 из 692/));
    await panel.getByRole("link", { name: /Открыть приоритеты/ }).click();
    await seen(page.getByRole("heading", { name: "Приоритетные покупатели" }));
    await page.getByRole("group", { name: "Способ отбора" }).getByRole("link", { name: "Давность покупки" }).click();
    await page.getByLabel("Сортировка").selectOption("id");
    const table = page.getByRole("table", { name: "Приоритетные покупатели" });
    const first = table.locator("tbody tr").first();
    const personId = (await first.locator("th").innerText()).trim().slice(1);
    await page.getByLabel("Поиск по ID").fill(personId);
    await page.getByRole("button", { name: "Найти" }).click();
    await page.waitForURL(url => url.searchParams.get("q") === personId);
    const visible = await table.locator("tbody tr").all();
    const visibleIds = [];
    for (const row of visible) visibleIds.push((await row.locator("th").innerText()).trim().slice(1));
    assert.ok(visibleIds.length > 0 && visibleIds.every(id => id.includes(personId)));
    const xlsxResponse = await page.request.get(new URL(await page.getByRole("link", { name: "Скачать XLSX" }).getAttribute("href"), origin).href);
    assert.equal(xlsxResponse.status(), 200);
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await xlsxResponse.body());
    const sheet = workbook.getWorksheet("Приоритеты");
    const sheetRows = [];
    sheet.eachRow((row, number) => { if (number >= 12) sheetRows.push(row.values.slice(1)); });
    assert.deepEqual(sheetRows.map(row => row[0]), visibleIds);
    assert.equal(typeof sheetRows[0][0], "string");
    assert.equal(typeof sheetRows[0][2], "number");
    assert.equal(sheetRows[0][2], Number(normalized(await visible[0].locator("td").nth(1).innerText()).replace(/\s/g, "")));
    const csvResponse = await page.request.get(new URL(await page.getByRole("link", { name: "Скачать CSV" }).getAttribute("href"), origin).href);
    assert.equal(csvResponse.status(), 200);
    const csv = await csvResponse.text();
    assert.ok(csv.startsWith("\uFEFF"));
    const csvData = csv.split("\r\n").slice(11).filter(Boolean);
    assert.deepEqual(csvData.map(row => row.match(/^"(\d+)"/)?.[1]), visibleIds);
    await first.locator("th a").click();
    await seen(page.getByRole("heading", { name: `Человек #${personId}` }));
    await nav(page, "Корзины").click();
    const receipts = page.getByRole("table", { name: "Товарные строки чека" });
    if (await page.locator(".basket-lines summary").count()) await page.locator(".basket-lines summary").click();
    await seen(receipts);
    assert.deepEqual(await receipts.getByRole("columnheader").allTextContents(), ["id_строки", "номер_чека", "дата_время", "точка_питания", "блюдо", "категория", "количество", "цена_за_единицу", "сумма_строки"]);
    await page.goBack();
    await page.goBack();
    await seen(page.getByRole("heading", { name: "Приоритетные покупатели" }));
    assert.equal(new URL(page.url()).searchParams.get("q"), personId);
    const storeId = "292";
    await page.goto(origin + "/?" + new URLSearchParams({ section: "priorities", date: april.day, store: storeId, category: "Говядина", strategy: "recency", sort: "id" }));
    await seen(page.getByRole("heading", { name: "Приоритетные покупатели" }));
    await seen(page.getByText(`магазин ${storeId}`, { exact: false }));
    const scopedUrl = new URL(await page.getByRole("link", { name: "Скачать XLSX" }).getAttribute("href"), origin);
    assert.equal(scopedUrl.searchParams.get("store"), storeId);
    const scopedResponse = await page.request.get(scopedUrl.href);
    assert.equal(scopedResponse.status(), 200);
    const scopedWorkbook = new ExcelJS.Workbook();
    await scopedWorkbook.xlsx.load(await scopedResponse.body());
    const scopedSheet = scopedWorkbook.getWorksheet("Приоритеты");
    assert.equal(String(scopedSheet.getRow(3).getCell(2).value), storeId);
    const scopedIds = [];
    scopedSheet.eachRow((row, number) => { if (number >= 12) scopedIds.push(row.getCell(1).value); });
    const scopedVisible = await page.getByRole("table", { name: "Приоритетные покупатели" }).locator("tbody tr th").allTextContents();
    assert.deepEqual(scopedIds, scopedVisible.map(value => value.trim().slice(1)));
    await page.goto(origin + "/?" + new URLSearchParams({ section: "overview", date: april.day, store: "3064" }));
    await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
    const oneSided = page.locator("section").filter({ has: page.getByRole("heading", { name: "Что изменило выручку" }) });
    await seen(oneSided.getByText(/недоступно/).first());
    await page.goto(origin + "/?" + new URLSearchParams({ section: "overview", date: april.day, store: "9999999" }));
    await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
    await seen(page.getByText("В выбранном магазине и категории за эти месяцы покупок нет."));
    assert.equal(await page.getByLabel("Магазин", { exact: true }).inputValue(), "9999999");
    await page.goto(route("overview", "2017-11-30"));
    await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
    const amounts = await page.locator('dialog .insights-factor strong').allTextContents();
    const cents = amounts.map(amount => Math.round(Number(amount.replace(/[\s₽]/g, "").replace(",", ".")) * 100));
    assert.equal(cents.length, 4);
    assert.equal(cents[0] + cents[1] + cents[2], cents[3], "Отображаемые вклады сходятся до копейки");
  });
});

test("Виджеты обзора: компактная сетка, границы и сохранение", async () => {
  const day = "2017-04-30";
  await offlineBrowser(1440, async page => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + "/?" + new URLSearchParams({ section: "overview", date: day, store: "292", category: "Говядина", cohort: "matched" }));
    const cards = page.locator("[data-widget-id]");
    await seen(cards.first());
    assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.widgetId)), ["revenue", "vip", "validation", "frequency", "basket", "buyers"]);
    const bottoms = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().bottom));
    assert.ok(Math.max(...bottoms) <= 900, `Начальные карточки выходят за экран: ${Math.max(...bottoms)}`);
    const beforeUrl = new URL(page.url()).search;
    const card = page.locator('[data-widget-id="frequency"]');
    const storage = () => page.evaluate(() => localStorage.getItem("srez-overview-widgets-v2"));
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("checkbox", { name: "Сравнение месяцев" }).check();
    await seen(page.locator('[data-widget-id="months"]'));
    await page.getByRole("checkbox", { name: "Сравнение месяцев" }).uncheck();
    const width = page.locator('select[aria-label="Ширина: Частота покупок"]');
    const height = page.getByLabel("Минимальная высота: Частота покупок");
    const dragEdge = async (edge, dx, dy, cancel = false) => {
      const handle = card.locator(`[data-resize-edge="${edge}"]`);
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox();
      assert.ok(box);
      const initialBox = await card.boundingBox();
      const initialStorage = await storage();
      const initialCards = await cards.evaluateAll(nodes => nodes.map(node => { const rect = node.getBoundingClientRect(); return [rect.x, rect.y, rect.width, rect.height]; }));
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 5 });
      await seen(page.locator("[data-resize-preview]"));
      const during = await card.boundingBox();
      assert.equal(during.width, initialBox.width, "Ширина карточки меняется во время перетаскивания");
      assert.equal(during.height, initialBox.height, "Высота карточки меняется во время перетаскивания");
      assert.equal(await storage(), initialStorage, "Настройки записаны до отпускания границы");
      assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => { const rect = node.getBoundingClientRect(); return [rect.x, rect.y, rect.width, rect.height]; })), initialCards, "Сетка изменилась во время перетаскивания");
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.locator("[data-resize-preview]").waitFor({ state: "hidden" });
      return initialBox;
    };
    const originalWidth = await width.inputValue();
    await dragEdge("right", 150, 0, true);
    assert.equal(await width.inputValue(), originalWidth);
    await dragEdge("right", 150, 0);
    assert.ok(Number(await width.inputValue()) > Number(originalWidth));
    const originalHeight = await height.inputValue();
    await dragEdge("bottom", 0, 80);
    assert.ok(Number(await height.inputValue()) > Number(originalHeight));
    const resizedWidth = await width.inputValue(), resizedHeight = await height.inputValue();
    await page.reload();
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    assert.equal(await width.inputValue(), resizedWidth);
    assert.equal(await height.inputValue(), resizedHeight);
    assert.equal(new URL(page.url()).search, beforeUrl);
    await page.getByRole("button", { name: "Скрыть: Частота покупок" }).click();
    assert.equal(await card.count(), 0);
    await page.reload();
    assert.equal(await card.count(), 0);
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("button", { name: "Сбросить настройки" }).click();
    await seen(card);
    assert.equal(new URL(page.url()).search, beforeUrl);
  });
  await offlineBrowser(390, async page => {
    await page.goto(route("overview", day));
    await seen(page.locator('[data-widget-id="validation"]'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "Виджеты выходят за ширину экрана");
  });
});
