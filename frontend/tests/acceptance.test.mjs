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
const december = "2017-12-31";
const november = "2017-11-05";
let directory, file, server, browser, origin, activeSlices, active, nativePerson;

async function replaceSnapshot() {
  await copyFile(source, file + ".new");
  await rename(file + ".new", file);
}

before(async () => {
  activeSlices = Object.values(JSON.parse(await readFile(source, "utf8"))).sort((a, b) => b.day.localeCompare(a.day));
  active = activeSlices[0];
  nativePerson = active.people.find(person => active.details[person.id]?.totals && active.details[person.id]?.lines?.length && (active.source_kind !== "educational" || active.details[person.id].lines.every(line => line.product_name?.trim())));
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

const route = (section, day = december, client = "387") =>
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

test("Два среза: RFM, сегменты, карточка, корзина, гипотезы и переходы", async () => {
  if (active.comparison) {
    await checkMonthSnapshot();
    return;
  }
  if (active.analysis_unit === "client") {
    await checkNativeSnapshot();
    return;
  }
  await offlineBrowser(1440, async (page) => {
    await page.goto(route("overview"));
    await seen(exact(page, "Публикация ClickHouse"));
    await seen(exact(page, "Источник данных · Complete Journey 2.0"));
    assert.match(await page.locator(".report-footer").innerText(), /31\.12\.2017.*57,6002\s*₽/);
    const bank = page.getByRole("link", { name: "Банк России", exact: true });
    assert.match(await bank.getAttribute("href"), /^https:\/\/cbr\.ru\/currency_base\/daily\//);
    const overview = page.getByRole("table", { name: "Показатели сегментов RFM" });
    const riskRow = overview.getByRole("row").filter({ hasText: "В зоне риска" });
    await seen(riskRow);
    assert.match(normalized(await riskRow.innerText()), /84.*3 168.*6 861 182,61 ₽.*2 165,77 ₽/);

    await nav(page, "Клиенты").click();
    const registry = page.getByRole("table", { name: "Таблица RFM домохозяйств" });
    await seen(registry);
    for (const heading of ["R · Пауза", "F · Чеки", "M · Траты", "Средний чек", "Причины риска"]) {
      await seen(registry.getByRole("columnheader", { name: heading, exact: true }));
    }
    const search = page.getByRole("searchbox", { name: "Найти по ID" });
    await search.fill("0000000");
    await seen(exact(page, "Домохозяйства по этим условиям не найдены"));
    await page.getByRole("button", { name: /Сбросить фильтры/ }).click();
    await page.getByRole("button", { name: /^Активные/ }).click();
    await seen(exact(page, "Найдено 359 из 443"));
    await page.getByRole("button", { name: /^Все VIP/ }).click();
    await page.getByLabel("Сортировка реестра").selectOption("avg");
    assert.equal(await page.getByLabel("Сортировка реестра").inputValue(), "avg");
    await page.getByLabel("Сортировка реестра").selectOption("pause");
    await search.fill("387");
    await registry.getByRole("link", { name: "#387", exact: true }).click();
    await page.reload();
    await seen(page.getByRole("heading", { name: "Домохозяйство #387" }));
    assert.match(normalized(await page.locator(".rfm-metrics").first().innerText()), /28 дн.*16\s*→\s*3/);

    await nav(page, "Корзины").click();
    await seen(page.getByRole("heading", { name: "Состав последнего чека" }));
    assert.match(normalized(await page.locator(".basket-totals").innerText()), /6 866,52 ₽.*3 053,39 ₽.*3 813,13 ₽/);
    await seen(page.locator(".category-metrics").getByText("Количество", { exact: true }));
    const categories = await page.locator(".category-list strong").allTextContents();
    assert.ok(categories.includes("Уголь и средства для розжига"));
    assert.ok(categories.every(category => /[а-яё]/i.test(category)));
    assert.doesNotMatch(await page.locator("#report-main").innerText(), /\bUSD\b|CHARCOAL AND LIGHTER FLUID/);
    await page.getByText("Товарные строки · 34", { exact: true }).click();
    assert.equal(await page.locator(".basket-lines tbody tr").count(), 34);

    await nav(page, "Удержание").click();
    await seen(page.getByRole("heading", { name: "Гипотезы об изменении покупок" }));
    await seen(page.getByText(/10 из 44/));
    assert.equal(await page.getByText("Метод сравнения", { exact: true }).count(), 3);
    assert.equal(await page.getByText("Интерпретация", { exact: true }).count(), 3);
    assert.equal(await page.locator(".report-actions button").count(), 3);
    await page.locator(".report-actions button").first().click();
    assert.equal(await page.locator(".report-actions button").first().getAttribute("aria-pressed"), "true");
    await page.getByLabel("Дата среза").selectOption(november);
    await page.waitForURL(url => url.searchParams.get("date") === november);
    await seen(page.getByText(/10 из 29/));

    await nav(page, "Клиенты").click();
    await seen(exact(page, "Домохозяйство #387 отсутствует среди VIP этого среза"));
    await page.getByLabel("Домохозяйство", { exact: true }).selectOption("332");
    await seen(page.getByRole("heading", { name: "Домохозяйство #332" }));
    await page.reload();
    await seen(page.getByRole("heading", { name: "Домохозяйство #332" }));
    await page.goBack();
    await seen(exact(page, "Домохозяйство #387 отсутствует среди VIP этого среза"));
    await page.goForward();
    await seen(page.getByRole("heading", { name: "Домохозяйство #332" }));
    await nav(page, "Обзор").click();
    await seen(overview);
    assert.match(normalized(await riskRow.innerText()), /72.*2 623.*5 275 888,01 ₽.*2 011,40 ₽/);
    assert.match(await page.locator(".report-kpis").innerText(), /444/);
    await page.goto(route("baskets", november, "1396"));
    assert.match(normalized(await page.locator(".basket-totals").innerText()), /2 666,31 ₽.*922,76 ₽.*1 743,55 ₽/);
    await nav(page, "Удержание").click();
    await seen(page.getByText(/10 из 29/));
  });
});

test("Мобильная вёрстка, крупный текст и переход с клавиатуры", async () => {
  for (const width of [390, 768]) {
    await offlineBrowser(width, async (page) => {
      const client = active.comparison ? (nativePerson?.id ?? active.people.find(person => active.details[person.id]?.totals)?.id) : active.analysis_unit === "client" ? nativePerson?.id : "387";
      assert.ok(client, "Нет клиента с товарными строками");
      await page.goto(route("overview", active.comparison || active.analysis_unit === "client" ? active.day : december, client));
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

test("Встроенный и старый снимки переводятся в рубли, ошибочный файл восстанавливается", async () => {
  await rm(file);
  try {
    await offlineBrowser(1440, async (page) => {
      const response = await page.goto(route("baskets"));
      await seen(exact(page, "Локальный срез"));
      const html = await response.text();
      assert.ok(html.includes("40955521200") && !html.includes("41366350666"), "Браузер получил лишние чеки");
      assert.doesNotMatch(html, /\bUSD\b|CHARCOAL AND LIGHTER FLUID/);
      const firstReceipt = page.locator(".visit-list li").first();
      assert.match(normalized(await firstReceipt.innerText()), /6 866,52 ₽/);
      const embeddedCategories = await page.locator(".category-list").innerText();
      assert.match(embeddedCategories, /Уголь и средства для розжига/);

      const legacy = JSON.parse(await readFile(join(frontend, "data", `${december}.json`), "utf8"));
      await writeFile(file, JSON.stringify({ [december]: legacy }));
      await page.reload();
      await seen(exact(page, "Публикация ClickHouse"));
      assert.match(normalized(await firstReceipt.innerText()), /6 866,52 ₽/);
      assert.equal(await page.locator(".category-list").innerText(), embeddedCategories);

      await writeFile(file, "{ invalid");
      await page.reload();
      await seen(exact(page, "Публикация недоступна"));
      await replaceSnapshot();
      await page.getByRole("button", { name: "Повторить", exact: true }).click();
      await seen(exact(page, "Публикация ClickHouse"));
      assert.equal(new URL(page.url()).searchParams.get("client"), "387");
      await seen(exact(page, `Источник данных · ${active.source}`));
      if (active.analysis_unit === "client" && !active.people.some(person => person.id === "387")) {
        await seen(exact(page, "Клиент #387 отсутствует среди VIP этого среза"));
      }
    });
  } finally {
    await replaceSnapshot();
  }
});

test("Исходные рубли и клиенты: отдельные даты и устаревшая ссылка", async () => {
  const legacy = JSON.parse(await readFile(join(frontend, "data", `${december}.json`), "utf8"));
  const person = { ...legacy.people.find(p => p.id === "387"), id: "native-1", total: 1234.56 };
  const detail = structuredClone(legacy.details["387"]);
  detail.visits[0].value = 1234.56;
  detail.lines = [{ product_id: "technical-hash", product_name: "Молоко", category: "Молочные продукты", basket_id: "123", purchase_datetime: "2025-02-01 12:34:56", store_id: "7", quantity: 2, unit_price: 61.73, sales_value: 123.45, source_row: 1 }];
  const native = { ...legacy, day: "2025-12-31", source: "Учебная розница", source_kind: "educational", category_field: "group_name", receipt_amount_source: "paid_items", currency: "RUB",
    source_currency: "RUB", analysis_unit: "client", exchange_rate: null,
    people: [person], details: { "native-1": detail }, segments: [], actions: [], evidence: {} };
  const earlier = { ...native, day: "2025-11-30" };
  await writeFile(file, JSON.stringify({ a: native, b: earlier, c: legacy }));
  try {
    await offlineBrowser(1440, async page => {
      await page.goto(origin);
      await seen(exact(page, "Источник данных · Учебная розница"));
      assert.match(await page.locator(".report-footer").innerText(), /клиент.*исходных рублях/);
      assert.equal(await page.getByRole("link", { name: "Банк России" }).count(), 0);
      assert.deepEqual(await page.getByLabel("Дата среза").locator("option").evaluateAll(opts => opts.map(o => o.value)), ["2025-12-31", "2025-11-30"]);
      await nav(page, "Клиенты").click();
      await seen(page.getByRole("heading", { name: "Клиент #native-1" }));
      await seen(page.getByRole("table", { name: "Таблица RFM клиентов" }));
      assert.match(normalized(await page.locator(".rfm-metrics").first().innerText()), /1 234,56 ₽/);
      await nav(page, "Корзины").click();
      await page.locator(".basket-lines summary").click();
      const line = page.locator(".basket-lines tbody tr").first();
      await seen(line.getByText("Молоко", { exact: true }));
      assert.deepEqual((await line.locator("td").allTextContents()).map(normalized), ["1", "123", "2025-02-01 12:34:56", "Магазин №7", "Молоко", "Молочные продукты", "2", "61,73 ₽", "123,45 ₽"]);
      const headers = await page.getByRole("table", { name: "Товарные строки чека" }).getByRole("columnheader").allTextContents();
      assert.deepEqual(headers, ["id_строки", "номер_чека", "дата_время", "точка_питания", "блюдо", "категория", "количество", "цена_за_единицу", "сумма_строки"]);
      await seen(page.getByText(/Цена за единицу рассчитана/));
      assert.doesNotMatch(await line.innerText(), /technical-hash|Товар №/);
      await seen(page.getByText(/Учебный набор розничных покупок/));
      assert.doesNotMatch(await page.locator(".report-footer").innerText(), /X5/);
      await page.getByLabel("Дата среза").selectOption("2025-11-30");
      await page.waitForURL(url => url.searchParams.get("date") === "2025-11-30");
      assert.equal(await page.getByLabel("Клиент", { exact: true }).inputValue(), "native-1");
      await writeFile(file, JSON.stringify({ a: native, b: earlier }));
      await page.goto(route("clients", december, "387"));
      await seen(exact(page, "Клиент #387 отсутствует среди VIP этого среза"));
      assert.equal(await page.getByLabel("Дата среза").inputValue(), "2025-12-31");
    });
    await offlineBrowser(390, async page => {
      await page.goto(route("baskets", "2025-12-31", "native-1"));
      await page.locator(".basket-lines summary").click();
      const area = page.getByRole("region", { name: "Товарные строки чека" });
      assert.ok(await area.evaluate(el => el.scrollWidth > el.clientWidth));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      await area.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      assert.ok(await area.evaluate(el => el.scrollLeft > 0));
    });
  } finally {
    await replaceSnapshot();
  }
});

async function checkNativeSnapshot() {
  assert.equal(active.currency, "RUB");
  assert.equal(active.source_currency, "RUB");
  assert.ok(!active.exchange_rate);
  assert.ok(nativePerson, "Нужен клиент с итогом чека и товарными строками");
  assert.ok(activeSlices.length >= 2, "Нужны как минимум два опубликованных среза");
  const detail = active.details[nativePerson.id];
  const segment = active.segments.find(row => row.segment === "VIP в зоне риска") ?? active.segments[0];
  assert.ok(segment, "Нет сравнения сегментов");
  const segmentLabel = segment.segment === "VIP в зоне риска" ? "В зоне риска" : segment.segment === "VIP: мало истории" ? "Мало истории" : segment.segment;
  const formatMoney = value => normalized(new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(value));
  await offlineBrowser(1440, async page => {
    await page.goto(route("overview", active.day, nativePerson.id));
    await seen(exact(page, `Источник данных · ${active.source}`));
    assert.match(await page.locator(".report-footer").innerText(), /клиент/);
    if (active.receipt_amount_source === "purchase_sum") assert.match(await page.locator(".report-footer").innerText(), /Рубли приняты по происхождению данных X5/);
    if (active.source_kind === "educational") {
      assert.match(await page.locator(".report-footer").innerText(), /Учебный набор розничных покупок/);
      assert.doesNotMatch(await page.locator(".report-footer").innerText(), /X5/);
    }
    assert.equal(await page.getByRole("link", { name: "Банк России" }).count(), 0);
    const dates = await page.getByLabel("Дата среза").locator("option").evaluateAll(options => options.map(option => option.value));
    assert.deepEqual(dates, activeSlices.filter(slice => slice.source === active.source && slice.analysis_unit === active.analysis_unit).map(slice => slice.day));
    const segmentRow = page.getByRole("table", { name: "Показатели сегментов RFM" }).getByRole("row").filter({ hasText: segmentLabel });
    assert.ok(normalized(await segmentRow.innerText()).includes(formatMoney(segment.monetary)), "Сумма сегмента должна совпадать с исходным снимком");

    await nav(page, "Клиенты").click();
    const registry = page.getByRole("table", { name: "Таблица RFM клиентов" });
    await seen(registry);
    const search = page.getByRole("searchbox", { name: "Найти по ID" });
    await search.fill("__нет_такого_ID__");
    await seen(exact(page, "Клиенты по этим условиям не найдены"));
    await page.getByRole("button", { name: /Сбросить фильтры/ }).click();
    await page.getByRole("button", { name: /^Активные/ }).click();
    assert.equal(await page.getByRole("button", { name: /^Активные/ }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: /^Все VIP/ }).click();
    await page.getByLabel("Сортировка реестра").selectOption("avg");
    await search.fill(nativePerson.id);
    await registry.getByRole("link", { name: `#${nativePerson.id}`, exact: true }).click();
    await seen(page.getByRole("heading", { name: `Клиент #${nativePerson.id}` }));
    assert.ok(normalized(await page.locator(".rfm-metrics").first().innerText()).includes(formatMoney(nativePerson.total)));
    await page.reload();
    await seen(page.getByRole("heading", { name: `Клиент #${nativePerson.id}` }));

    await nav(page, "Корзины").click();
    await seen(page.getByRole("heading", { name: "Состав последнего чека" }));
    assert.ok(normalized(await page.locator(".basket-totals").innerText()).includes(formatMoney(detail.totals.last_sales)));
    if (active.receipt_amount_source === "purchase_sum") await seen(page.getByText(/Итоги взяты из чеков X5, суммы по категориям — из товарных позиций/));
    await page.locator(".basket-lines summary").click();
    assert.equal(await page.locator(".basket-lines tbody tr").count(), detail.lines.length);
    for (const [index, line] of detail.lines.entries()) {
      const rendered = page.locator(".basket-lines tbody tr").nth(index);
      const text = normalized(await rendered.innerText());
      assert.ok(text.includes(formatMoney(line.sales_value)), `Сумма товарной строки ${index + 1}`);
      if (active.source_kind === "educational") {
        assert.equal(await rendered.locator("td").nth(4).innerText(), line.product_name.trim());
        assert.equal(normalized(await rendered.locator("span").innerText()), normalized(`${line.category} · Количество ${quantityFormatter.format(line.quantity)}`));
        assert.doesNotMatch(text, /Товар №/);
      }
    }
    assert.ok(detail.categories.length, "Нужны данные по категориям");
    const category = detail.categories[0];
    const categoryRow = page.locator(".category-list li").filter({ has: page.locator("strong", { hasText: category.category }) }).first();
    await seen(categoryRow);
    assert.ok(normalized(await categoryRow.innerText()).includes(formatMoney(category.last)), "Сумма категории должна совпадать с товарными данными");

    await nav(page, "Удержание").click();
    await seen(page.getByRole("heading", { name: "Гипотезы об изменении покупок" }));
    assert.ok(active.hypotheses?.length, "Нет гипотез");
    assert.ok(active.actions.length, "Нет действий");
    assert.equal(await page.locator(".report-actions button").count(), active.actions.length);
    await page.locator(".report-actions button").first().click();
    assert.equal(await page.locator(".report-actions button").first().getAttribute("aria-pressed"), "true");
    await seen(exact(page, active.actions[0].success_metric));
    const secondDay = dates[1];
    await page.getByLabel("Дата среза").selectOption(secondDay);
    await page.waitForURL(url => url.searchParams.get("date") === secondDay);
    await seen(exact(page, `Источник данных · ${active.source}`));
    assert.equal(await page.getByLabel("Дата среза").inputValue(), secondDay);
    const secondSlice = activeSlices.find(slice => slice.day === secondDay && slice.source === active.source);
    const secondSegment = secondSlice.segments.find(row => row.segment === segment.segment);
    assert.ok(secondSegment, "Нет сегмента во втором срезе");
    await nav(page, "Обзор").click();
    const secondRow = page.getByRole("table", { name: "Показатели сегментов RFM" }).getByRole("row").filter({ hasText: segmentLabel });
    assert.ok(normalized(await secondRow.innerText()).includes(formatMoney(secondSegment.monetary)), "Сумма второго среза должна совпадать с публикацией");
  });
}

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
    await seen(exact(page, `Источник данных · ${active.source}`));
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
        const first = detail.lines[0];
        const cells = (await page.locator(".basket-lines tbody tr").first().locator("td").allTextContents()).map(normalized);
        assert.equal(cells[0], String(first.source_row));
        assert.equal(cells[1], first.basket_id ?? detail.totals?.basket_id ?? "—");
        assert.equal(cells[2], first.purchase_datetime || detail.totals?.purchase_day || "—");
        assert.equal(cells[3], first.store_id ? `Магазин №${first.store_id}` : "—");
        assert.ok(cells[4].startsWith(first.product_name?.trim() || first.category));
        assert.equal(cells[5], first.category);
        assert.equal(cells[6], normalized(new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(first.quantity)));
        assert.equal(cells[7], formatRub(first.unit_price));
        assert.equal(cells[8], formatRub(first.sales_value));
      }
      await nav(page, "Удержание").click();
      assert.doesNotMatch(await page.locator("#report-main").innerText(), /домохозяйств/i);
      await nav(page, "Обзор").click();
      await seen(page.getByRole("heading", { name: "Сравнение месяцев", exact: true }));
    }
    const select = page.getByRole("combobox", { name: "Сравнение месяцев" });
    const labels = await select.locator("option").allTextContents();
    assert.ok(labels.includes(`${monthLabel(active.comparison.baseline_start)} — ${monthLabel(active.comparison.current_start)}`));
    const next = activeSlices.find(slice => slice.day !== active.day && slice.comparison && slice.source === active.source);
    assert.ok(next, "Нет второго сравнения");
    await select.selectOption(next.day);
    await page.waitForURL(url => url.searchParams.get("date") === next.day);
    await assertMonthPanel(page, next);
  });
}

test("Календарные месяцы: границы, общие показатели и совпадающие покупатели", async () => {
  const legacy = JSON.parse(await readFile(join(frontend, "data", `${december}.json`), "utf8"));
  const comparison = { baseline_start: "2025-01-01", current_start: "2025-02-01", cutoff: "2025-03-01",
    matched_households: 8, baseline: { households: 12, purchases: 22, sales: 2345.67, average_check: 106.62 },
    current: { households: 13, purchases: 25, sales: 3456.78, average_check: 138.27 },
    matched_baseline: { purchases: 15, sales: 1800.12 }, matched_current: { purchases: 17, sales: 2200.34 } };
  const first = { ...legacy, source: "Месячная выборка", currency: "RUB", source_currency: "RUB", day: "2025-02-28", comparison };
  const second = { ...first, day: "2025-03-31", comparison: { ...comparison, baseline_start: "2025-02-01", current_start: "2025-03-01", cutoff: "2025-04-01", matched_households: 9 } };
  await writeFile(file, JSON.stringify({ first, second }));
  try {
    await offlineBrowser(1440, async page => {
      await page.goto(route("overview", first.day, "387"));
      await seen(exact(page, "Источник данных · Месячная выборка"));
      await assertMonthPanel(page, first);
      const select = page.getByRole("combobox", { name: "Сравнение месяцев" });
      assert.deepEqual(await select.locator("option").allTextContents(), ["февраль 2025 — март 2025", "январь 2025 — февраль 2025"]);
      await select.selectOption(second.day);
      await page.waitForURL(url => url.searchParams.get("date") === second.day);
      await assertMonthPanel(page, second);
    });
    await offlineBrowser(390, async page => {
      await page.goto(route("overview", first.day, "387"));
      await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
      await assertMonthPanel(page, first);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "Месячное сравнение выходит за ширину экрана");
    });
  } finally { await replaceSnapshot(); }
});
