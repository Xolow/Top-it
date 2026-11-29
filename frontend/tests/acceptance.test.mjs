import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
  const runIds = new Set(activeSlices.map(slice => slice.run_id).filter(run => /^[a-f\d]{64}$/.test(run)));
  for (const runId of runIds) {
    const archive = `analytics-${runId}.sqlite.gz`;
    await copyFile(join(dirname(source), archive), join(directory, archive)).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
  }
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
const receiptHeaders = ["ID", "Номер чека", "Дата и время", "Магазин", "Товар", "Категория", "Количество", "Цена за единицу", "Сумма строки"];

async function offlineBrowser(width, check, options = {}) {
  const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: options.reducedMotion ?? "reduce" });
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

test("Карточки VIP сохраняют отступы на широком и узком экране", async () => {
  await offlineBrowser(1440, async page => {
    await page.addInitScript(() => localStorage.setItem("datapulse-overview-snow", "true"));
    await page.goto(route("overview"));
    const open = page.getByRole("button", { name: "Подробности: Показатели VIP" });
    await seen(open);
    assert.equal(await page.getByRole("button", { name: "Снег", exact: true }).count(), 0);
    assert.equal(await page.locator(".overview-snow").count(), 0);
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Показатели VIP" });
    await seen(dialog.getByRole("table", { name: "Траты VIP по покупателям" }));
    const cards = dialog.locator(".vip-kpi");
    assert.equal(await cards.count(), 3);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await cards.evaluateAll(items => items.map(card => {
        const boxes = [...card.querySelectorAll("dt, dd")].map(item => item.getBoundingClientRect());
        return { x: card.offsetLeft, top: card.offsetTop, labelGap: boxes[1].top - boxes[0].bottom, noteGap: boxes[2].top - boxes[1].bottom };
      }));
      assert.equal(new Set(layout.map(item => item.x)).size, width === 1440 ? 3 : 1);
      assert.equal(new Set(layout.map(item => item.top)).size, width === 1440 ? 1 : 3);
      assert.ok(layout.every(item => item.labelGap >= 4 && item.noteGap >= 4));
      assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    }
  }, { reducedMotion: "no-preference" });
});

test("Месячные срезы: RFM, сегменты, корзины и переходы", async () => {
  assert.ok(active.comparison, "Нужна публикация сравнения месяцев");
  await checkMonthSnapshot();
});

test("VIP: зоны и траты каждого покупателя", async () => {
  const february = activeSlices.find(slice => slice.day === "2017-02-28");
  assert.ok(february, "Нужен февральский срез");
  const groups = [
    ["В зоне риска", "VIP в зоне риска", "risk"],
    ["Мало истории", "VIP: мало истории", "short"],
    ["Активные VIP", "Активные VIP", "active"],
  ];
  for (const width of [1440, 390]) await offlineBrowser(width, async page => {
    await page.goto(route("overview", february.day));
    await page.getByRole("button", { name: "Подробности: Показатели VIP" }).click();
    const filters = page.getByRole("group", { name: "Зоны VIP" });
    const table = page.getByRole("table", { name: "Траты VIP по покупателям" });
    const search = page.getByLabel("Поиск VIP по ID");
    await seen(table);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.equal(await filters.getByRole("button", { name: /^В зоне риска/ }).getAttribute("aria-pressed"), "true");
    const firstBuyer = await table.getByRole("link").first().innerText();
    const pages = page.getByRole("group", { name: "Страницы таблицы" });
    await pages.getByRole("button", { name: "Далее", exact: true }).click();
    assert.notEqual(await table.getByRole("link").first().innerText(), firstBuyer);
    for (const [label, segment, zone] of groups) {
      const people = february.people.filter(person => person.segment === segment);
      assert.ok(people.length, `В феврале нужны покупатели: ${label}`);
      const button = filters.getByRole("button", { name: new RegExp("^" + label) });
      await button.click();
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      const person = people[0];
      await search.fill("#" + person.id);
      const row = table.getByRole("row").filter({ has: page.getByRole("link", { name: "#" + person.id, exact: true }) });
      await seen(row);
      const amounts = (await row.getByRole("cell").allTextContents()).slice(1).map(normalized);
      assert.deepEqual(amounts, [person.baseline_spend, person.current_spend, person.total].map(formatRub));
      assert.equal(await row.locator(`.segment-label[data-zone="${zone}"]`).count(), 1);
      await search.fill("");
    }
    await filters.getByRole("button", { name: /^Все VIP/ }).click();
    const short = february.people.find(person => person.segment === "VIP: мало истории");
    await search.fill("#" + short.id);
    await table.getByRole("link", { name: "#" + short.id, exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("section") === "clients" && url.searchParams.get("client") === short.id && url.searchParams.get("date") === february.day);
    await seen(page.getByRole("heading", { name: `Человек #${short.id}` }));
    const registry = page.getByRole("table", { name: "Таблица RFM покупателей" });
    const buyerRow = registry.getByRole("row").filter({ has: page.getByRole("link", { name: "#" + short.id, exact: true }) });
    assert.equal(await buyerRow.locator('.segment-label[data-zone="short"]').count(), 1);
    assert.equal(await page.locator('.report-panel-row .segment-label[data-zone="short"]').count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  });
});

test("Быстрое переключение разделов оставляет последнюю выбранную вкладку", async () => {
  await offlineBrowser(1440, async page => {
    const release = Promise.withResolvers();
    const isLeadershipNavigation = request => new URL(request.url()).searchParams.get("section") === "leadership"
      && request.headers().rsc === "1" && !request.headers()["next-router-prefetch"];
    await page.route(url => url.searchParams.get("section") === "leadership", async intercepted => {
      if (isLeadershipNavigation(intercepted.request())) await release.promise;
      await intercepted.fallback();
    });
    await page.goto(route("overview"));
    try {
      const requestStarted = page.waitForRequest(isLeadershipNavigation, { timeout: 5000 });
      await nav(page, "Сводка").click();
      await requestStarted;
      await seen(page.locator(".slice-skeleton"));
      assert.equal(await exact(page, "Обновляем срез…").count(), 0);
      assert.equal(await nav(page, "Сводка").getAttribute("aria-current"), "page");
      await nav(page, "Удержание").click();
      const heading = page.getByRole("heading", { level: 1, name: "План удержания" });
      await seen(heading);
      await page.waitForFunction(() => document.activeElement?.tagName === "H1");
      assert.equal(await nav(page, "Удержание").getAttribute("aria-current"), "page");
    } finally {
      release.resolve();
    }
    await page.goBack();
    await seen(page.getByRole("heading", { level: 1, name: "Уходящие лидеры" }));
  });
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
      const registry = page.locator(".registry-grid .client-table-wrap");
      const registryBounds = await registry.evaluate(region => {
        const main = region.closest("main");
        region.scrollTop = region.scrollHeight;
        return {
          rows: region.querySelectorAll("tbody tr").length,
          unreachable: region.scrollHeight - region.scrollTop - region.clientHeight,
          extraPage: document.documentElement.scrollHeight - Math.max(innerHeight, main.getBoundingClientRect().bottom + scrollY),
        };
      });
      assert.equal(registryBounds.rows, active.people.length);
      assert.ok(registryBounds.unreachable <= 1, "В реестре можно дойти до последней строки");
      assert.ok(registryBounds.extraPage <= 1, `Пустая прокрутка под реестром: ${registryBounds.extraPage} px`);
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

test("Выводы по гипотезам меняются вместе с данными среза", async () => {
  const sample = active.hypotheses?.find(row => row.hypothesis_key === "lower_last_basket");
  assert.ok(sample?.risk_total && sample.active_total);
  await offlineBrowser(375, async page => {
    await page.goto(route("retention"));
    const panel = page.locator(".hypothesis-panel");
    await seen(panel.getByRole("heading", { name: "Гипотезы об изменении покупок" }));
    const card = panel.getByRole("article").filter({ has: page.getByRole("heading", { name: "Чек меньше обычного", exact: true }) });
    for (const group of ["risk", "active"]) {
      await seen(card.getByText(formatCount(sample[group + "_pct"]) + "%", { exact: true }));
      await seen(card.getByText(`${formatCount(sample[group + "_positive"])} из ${formatCount(sample[group + "_total"])} с признаком`, { exact: false }));
    }
    await seen(card.getByRole("heading", { name: "Что говорят данные" }));
    await seen(card.getByRole("heading", { name: "Вывод" }));
    await seen(card.getByText(/Наблюдение согласуется с гипотезой/));
    const pause = panel.getByRole("article").filter({ has: page.getByRole("heading", { name: "Длинная пауза после закупки" }) });
    await seen(pause.getByText(/Результат предварительный из-за малой выборки/));
    await seen(pause.getByText(/Длинная пауза уже учитывается при определении группы риска/));
    assert.doesNotMatch(await panel.innerText(), /Интерпретация|Разница|п\. п\./);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.goto(route("retention", "2017-10-31"));
    await seen(card.getByText("Доли в обеих группах одинаковы."));
    const category = panel.getByRole("article").filter({ has: page.getByRole("heading", { name: "Пропала привычная категория" }) });
    await seen(category.getByText("Признак чаще встречался у активных VIP."));
    await seen(category.getByText(/Гипотеза не получила поддержки/));
    await seen(page.getByText(/Для этого среза доступны 28 дней последующего наблюдения/));
  });
});

test("План удержания связывает наблюдения, сценарии и приоритет по среднему чеку", async () => {
  await offlineBrowser(390, async page => {
    await page.goto(route("retention", "2017-11-30"));
    await seen(page.getByRole("heading", { name: "Что позволяет короткий период наблюдений" }));
    await seen(page.getByText(/Нет наблюдений за все 28 дней после среза/));
    await seen(page.getByText("Кандидат для контрольного теста").first());
    await seen(page.getByText("Сначала проверить на большей выборке"));
    const experiment = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Предложить дополняющие товары к привычной корзине" }) });
    await seen(experiment.getByText(/42 из 60 с признаком\. У активных VIP 35 из 60/));
    await seen(experiment.getByText("Чистая выручка на распределённое домохозяйство за 28 дней"));

    await page.getByRole("link", { name: /Открыть приоритеты по среднему чеку/ }).click();
    await page.waitForURL(url => url.searchParams.get("sort") === "average_check");
    const table = page.getByRole("table", { name: "Приоритетные покупатели" });
    const expected = active.people
      .filter(person => person.segment === "VIP в зоне риска" && person.base && person.baseline_spend != null)
      .sort((a, b) => b.baseline_spend / b.base - a.baseline_spend / a.base || b.baseline_spend - a.baseline_spend);
    const first = table.locator("tbody tr").first();
    await seen(first.getByRole("rowheader", { name: "#" + expected[0].id }));
    await seen(first.getByText(/Средний чек в базе/));
    const download = await page.getByRole("link", { name: "Скачать CSV" }).getAttribute("href");
    const response = await page.request.get(new URL(download, origin).href);
    assert.equal(response.status(), 200);
    const csv = (await response.text()).split("\r\n");
    assert.match(csv[10], /Средний чек в базовом месяце/);
    assert.ok(csv[11].startsWith(`"${expected[0].id}";`));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  });
});

test("Окупаемость: адаптивная форма и пересчёт сценария", async () => {
  await offlineBrowser(1280, async page => {
    await page.goto(route("payback"));
    const form = page.getByRole("form", { name: "Параметры кампании" });
    const results = page.getByRole("region", { name: "Результат сценария" });
    const group = form.getByRole("textbox", { name: "Размер группы" });
    await seen(group);
    await seen(results.getByText("38", { exact: true }));
    assert.ok(await group.evaluate(input => parseFloat(getComputedStyle(input).paddingLeft) >= 12));
    assert.ok((await results.boundingBox()).x > (await form.boundingBox()).x);
    await form.getByRole("radio", { name: "Сумма, ₽" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.ok(await form.getByRole("radio", { name: "Процент от чека" }).isChecked());
    await form.getByRole("textbox", { name: "Процент скидки" }).fill("5");
    await seen(results.getByText("27", { exact: true }));
    await form.getByText("Уточнить допущения", { exact: true }).click();
    await form.getByRole("textbox", { name: "Фиксированные расходы" }).fill("2000");
    await seen(results.getByText("31", { exact: true }));
    await page.setViewportSize({ width: 375, height: 900 });
    assert.ok((await results.boundingBox()).y > (await form.boundingBox()).y);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
});

test("Старые ссылки на аналитику открывают сводку с исходными фильтрами", async () => {
  for (const section of ["substitutions", "weekdays", "promo"]) {
    const params = new URLSearchParams({ section, date: active.day, store: "367" });
    const response = await fetch(`${origin}/?${params}`, { redirect: "manual" });
    assert.equal(response.status, 307);
    const redirect = new URL(response.headers.get("location"), origin);
    assert.equal(redirect.searchParams.get("section"), "leadership");
    assert.equal(redirect.searchParams.get("date"), active.day);
    assert.equal(redirect.searchParams.get("store"), "367");
    assert.equal((await fetch(`${origin}/api/pulse?${params}`)).status, 400);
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
      await seen(page.getByRole("heading", { name: "Уходящие лидеры" }));
    });
  } finally { await replaceSnapshot(); }
});

const formatRub = value => value == null ? "—" : normalized(new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(value));
const formatCount = value => normalized(new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value));
const monthLabel = value => new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(value + "T00:00:00Z")).replace(" г.", "");
const dateLabel = value => value.split("-").reverse().join(".");
const precedingDate = value => { const date = new Date(value + "T00:00:00Z"); date.setUTCDate(date.getUTCDate() - 1); return date.toISOString().slice(0, 10); };

test("Последние чеки открывают состав выбранной покупки и карточку её покупателя", async () => {
  assert.ok(nativePerson);
  const detail = active.details[nativePerson.id];
  const visit = detail.visits.find(item => item.receipt !== detail.totals.basket_id);
  assert.ok(visit, "Для проверки нужны разные чеки одного покупателя");
  await offlineBrowser(1440, async page => {
    const open = async (id, receipt) => {
      await page.goto(route("baskets", active.day, id));
      await page.getByRole("link", { name: `Чек №${receipt}`, exact: true }).click();
      await seen(page.getByRole("heading", { name: `Чек №${receipt}`, exact: true }));
      await seen(page.getByText(`Человек #${id}`, { exact: true }));
      const lines = page.getByRole("table", { name: "Товарные строки чека" });
      await seen(lines);
      assert.deepEqual(await lines.getByRole("columnheader").allTextContents(), receiptHeaders);
      const ids = await lines.locator("tbody td:nth-child(2)").allTextContents();
      assert.ok(ids.length > 0);
      assert.ok(ids.every(value => value === receipt), "Товары должны принадлежать выбранному чеку");
      const toggle = page.locator(".basket-lines-toggle");
      await seen(toggle.getByText("Скрыть товарные строки", { exact: true }));
      assert.equal(normalized(await toggle.locator(".basket-lines-count").textContent()), `Строк: ${formatCount(ids.length)}`);
      await toggle.press("Enter");
      await lines.waitFor({ state: "hidden" });
      await seen(toggle.getByText("Показать товарные строки", { exact: true }));
      await toggle.press("Space");
      await seen(lines);
      assert.equal(new URL(page.url()).searchParams.get("date"), active.day);
    };

    await open(nativePerson.id, visit.receipt);
    await page.setViewportSize({ width: 375, height: 840 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("link", { name: "К списку чеков", exact: true }).click();
    await seen(page.getByRole("heading", { name: "Последние чеки", exact: true }));
    await page.getByRole("link", { name: `Чек №${visit.receipt}`, exact: true }).click();
    await page.getByRole("link", { name: "К карточке покупателя", exact: true }).click();
    await seen(page.getByRole("heading", { name: `Человек #${nativePerson.id}`, exact: true }));

    const older = active.people.flatMap(person => (active.details[person.id]?.visits ?? [])
      .filter(item => item.day < active.comparison.baseline_start).map(item => ({ person, item })))[0];
    if (older) await open(older.person.id, older.item.receipt);

    const other = active.people.find(person => person.id !== nativePerson.id && active.details[person.id]?.visits?.length);
    assert.ok(other);
    await page.goto(route("baskets", active.day, other.id) + "&drill=1&receipt=" + encodeURIComponent(visit.receipt));
    await seen(page.getByText(`Чек №${visit.receipt} недоступен`, { exact: true }));
    assert.equal(await page.getByRole("table", { name: "Товарные строки чека" }).count(), 0);
  });
});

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
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("switch", { name: "Сравнение месяцев", checked: false }).click();
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("button", { name: "Подробности: Сравнение месяцев" }).click();
    await assertMonthPanel(page, active);
    await page.getByRole("button", { name: "Закрыть подробности" }).click();
    if (active.source === "Complete Journey 2.0") {
      const vipWidget = page.locator("[data-widget-id='vip']");
      await seen(vipWidget.getByRole("button", { name: "Подробности: Показатели VIP" }));
      await seen(vipWidget.getByText("Всего VIP"));
      await seen(vipWidget.getByText("В зоне риска"));
      await nav(page, "Клиенты").click();
      await seen(page.getByRole("heading", { name: `Человек #${client}` }));
      await seen(page.getByRole("table", { name: "Таблица RFM покупателей" }));
      await nav(page, "Корзины").click();
      await seen(page.getByLabel("Человек", { exact: true }));
      const detail = active.details[client];
      if (detail.categories.length > 1) {
        const categories = [...detail.categories].sort((a, b) => Math.max(b.last, b.prior ?? 0) - Math.max(a.last, a.prior ?? 0));
        const summary = page.locator(".basket-chart-details-content");
        const chart = page.locator(".recharts-wrapper");
        const surface = chart.locator(".recharts-surface");
        await seen(summary.getByText(categories[0].category, { exact: true }));
        await surface.focus();
        await surface.press("ArrowLeft");
        await seen(summary.getByText(categories[1].category, { exact: true }));
        assert.equal(await chart.locator(".recharts-tooltip-wrapper").count(), 0);
        const graph = await chart.boundingBox(), values = await summary.boundingBox();
        assert.ok(values.y >= graph.y + graph.height - 1, "Суммы категории должны быть ниже графика");
      }
      if (detail.lines?.length) {
        await seen(page.locator(".basket-lines summary").getByText("Показать товарные строки", { exact: true }));
        await page.locator(".basket-lines summary").click();
        const headers = await page.getByRole("table", { name: "Товарные строки чека" }).getByRole("columnheader").allTextContents();
        assert.deepEqual(headers, receiptHeaders);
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
    assert.equal(await page.getByRole("group", { name: "Группа покупателей" }).count(), 0);
    await seen(page.getByRole("heading", { name: "Что изменило выручку", exact: true }));
    await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
    const explanation = page.locator("section").filter({ has: page.getByRole("heading", { name: "Что изменило выручку" }) });
    await seen(explanation.getByText(/\+1,50%/));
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
    const historical = page.getByRole("heading", { name: "Исторический результат выбранного сигнала" }).locator("..");
    const result = april.validation.recency;
    await seen(historical.getByText(new RegExp(`${result.no_purchase} из ${result.selected}`)));
    await page.getByLabel("Сортировка").click();
    await page.getByRole("listbox", { name: "Сортировка" }).getByRole("option", { name: "ID", exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("sort") === "id");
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
    await seen(page.getByText("Покупателей в показанном списке", { exact: true }));
    await seen(first.getByText(/Изменение:/));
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
    assert.deepEqual(await receipts.getByRole("columnheader").allTextContents(), receiptHeaders);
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
    // Old scoped overview URLs must produce the same network-wide explanation.
    const overviewExplanation = async url => {
      await page.goto(url);
      assert.equal(await page.getByRole("combobox", { name: "Магазин", exact: true }).count(), 0);
      assert.equal(await page.getByRole("combobox", { name: "Категория", exact: true }).count(), 0);
      await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
      const dialog = page.getByRole("dialog");
      assert.equal(await dialog.getByText(/Магазины с наибольшими изменениями|Категории с наибольшими изменениями/).count(), 0);
      return normalized(await dialog.innerText());
    };
    const networkExplanation = await overviewExplanation(route("overview", april.day));
    assert.equal(await overviewExplanation(origin + "/?" + new URLSearchParams({ section: "overview", date: april.day, store: "9999999", category: "Несуществующая" })), networkExplanation);
    await page.goto(route("overview", "2017-11-30"));
    await page.getByRole("button", { name: "Подробности: Что изменило выручку" }).click();
    const amounts = await page.locator('dialog .insights-factor strong').allTextContents();
    const cents = amounts.map(amount => Math.round(Number(amount.replace(/[\s₽]/g, "").replace(",", ".")) * 100));
    assert.equal(cents.length, 4);
    assert.equal(cents[0] + cents[1] + cents[2], cents[3], "Отображаемые вклады сходятся до копейки");
  });
});

test("Виджет гипотез показывает сравнение и открывает полный план удержания", async () => {
  await offlineBrowser(1440, async page => {
    const title = "Гипотезы об изменении покупок";
    await page.goto(route("overview", "2017-11-30"));
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("switch", { name: title, exact: true }).click();
    await page.getByRole("button", { name: "Готово", exact: true }).click();
    const widget = page.getByRole("region", { name: title, exact: true });
    const preview = widget.getByRole("table", { name: "Доля покупателей с признаком" });
    await seen(preview);
    const basket = preview.getByRole("row", { name: /Чек снизился/ });
    assert.deepEqual(await basket.getByRole("cell").allTextContents(), ["70%", "58,3%"]);
    const opener = widget.getByRole("button", { name: "Подробности: " + title });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "План удержания" });
    await seen(dialog.getByRole("heading", { name: title, exact: true }));
    await seen(dialog.getByRole("heading", { name: "Кого удерживать в первую очередь" }));
    await seen(dialog.getByRole("heading", { name: "Что позволяет короткий период наблюдений" }));
    const details = await dialog.locator(".widget-detail-body > section").allTextContents();
    assert.equal(details.length, 3);
    await page.setViewportSize({ width: 375, height: 840 });
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await page.keyboard.press("Escape");
    assert.equal(await dialog.isVisible(), false);
    assert.ok(await opener.evaluate(button => document.activeElement === button));
    await seen(preview);
    await nav(page, "Удержание").click();
    await seen(page.getByRole("heading", { name: "Кого удерживать в первую очередь" }));
    assert.deepEqual(await page.locator(".report-content > section").allTextContents(), details);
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
    assert.equal(await page.getByRole("region", { name: "Фильтры обзора" }).count(), 0);
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await seen(page.getByText("Включено 6 из 9", { exact: true }));
    const catalog = page.locator(".widget-catalog");
    assert.equal(await catalog.locator("input, select").count(), 0, "Каталог не должен содержать контролы ширины или высоты");
    assert.equal(await catalog.getByText(/^(Ширина|Высота)$/).count(), 0, "В каталоге не показываются настройки размера");
    assert.equal(await catalog.getByRole("switch").count(), 9, "Переключатели виджетов остаются в каталоге");
    const monthSwitch = page.getByRole("switch", { name: "Сравнение месяцев" });
    const switchTrack = await monthSwitch.locator(".widget-switch-track").boundingBox();
    assert.ok(switchTrack);
    await page.mouse.move(switchTrack.x + 11, switchTrack.y + switchTrack.height / 2);
    await page.mouse.down();
    await page.mouse.move(switchTrack.x + 29, switchTrack.y + switchTrack.height / 2, { steps: 5 });
    await page.mouse.up();
    assert.equal(await monthSwitch.getAttribute("aria-checked"), "false");
    await monthSwitch.click();
    await seen(page.locator('[data-widget-id="months"]'));
    await seen(page.getByText("Включено 7 из 9", { exact: true }));
    await monthSwitch.press("Space");
    assert.equal(await monthSwitch.getAttribute("aria-checked"), "false");
    await page.locator(".widget-board-toolbar").click({ position: { x: 400, y: 10 } });
    assert.equal(await page.locator(".widget-catalog").count(), 0);
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    await page.getByRole("button", { name: "Готово" }).click();
    const width = () => card.locator('[data-resize-edge="right"]').getAttribute("aria-valuenow");
    const height = () => card.locator('[data-resize-edge="bottom"]').getAttribute("aria-valuenow");
    const cardRects = () => cards.evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return { id: node.dataset.widgetId, x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom };
    }));
    const rowPeer = async () => {
      const rects = await cardRects();
      const active = rects.find(item => item.id === "frequency");
      return rects.filter(item => item.id !== "frequency" && Math.abs(item.y - active.y) <= 2)
        .sort((a, b) => Math.abs(a.x - active.x) - Math.abs(b.x - active.x))[0];
    };
    const dragEdge = async (edge, dx, dy, cancel = false) => {
      const handle = card.locator(`[data-resize-edge="${edge}"]`);
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox();
      assert.ok(box);
      const initialBox = await card.boundingBox();
      const initialStorage = await storage();
      const initialCards = await cardRects();
      const peer = edge === "bottom" || edge === "corner" ? await rowPeer() : undefined;
      if (edge === "bottom") assert.ok(peer, "Частота покупок должна иметь соседнюю карточку в своей строке");
      const peerBox = peer && await page.locator(`[data-widget-id="${peer.id}"]`).boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const targetDy = edge === "bottom"
        ? peer.bottom - initialBox.y - initialBox.height - 5
        : dy;
      await page.mouse.move(x + dx, y + targetDy, { steps: 5 });
      await page.waitForFunction(edge => document.querySelector(".widget-board")?.getAttribute("data-resizing") === edge, edge);
      const during = await card.boundingBox();
      if (edge === "right") assert.ok(during.width > initialBox.width + 20, "Ширина карточки должна меняться во время перетаскивания");
      if (edge === "bottom" || edge === "corner") {
        if (edge === "bottom") {
          await page.waitForFunction(peerId => {
            const active = document.querySelector('[data-widget-id="frequency"]')?.getBoundingClientRect();
            const peer = document.querySelector(`[data-widget-id="${peerId}"]`)?.getBoundingClientRect();
            return active && peer && Math.abs(active.bottom - peer.bottom) <= 1;
          }, peer.id);
          const snapped = await card.boundingBox();
          await page.mouse.move(x + dx, y + targetDy + 40, { steps: 3 });
          await page.waitForFunction(({ peerId, bottom }) => {
            const active = document.querySelector('[data-widget-id="frequency"]')?.getBoundingClientRect();
            const peer = document.querySelector(`[data-widget-id="${peerId}"]`)?.getBoundingClientRect();
            return active && peer && active.bottom > peer.bottom + 20 && Math.abs(active.bottom - bottom) > 20;
          }, { peerId: peer.id, bottom: snapped.y + snapped.height });
          await page.mouse.move(x + dx, y + targetDy + 10, { steps: 3 });
          await page.waitForFunction(peerId => {
            const active = document.querySelector('[data-widget-id="frequency"]')?.getBoundingClientRect();
            const peer = document.querySelector(`[data-widget-id="${peerId}"]`)?.getBoundingClientRect();
            return active && peer && Math.abs(active.bottom - peer.bottom) <= 1;
          }, peer.id);
        }
        assert.ok((await card.boundingBox()).height > initialBox.height + 20, "Высота карточки меняется во время перетаскивания");
        assert.deepEqual(await page.locator(`[data-widget-id="${peer.id}"]`).boundingBox(), peerBox,
          "Соседняя карточка не должна менять геометрию");
        assert.equal(await card.locator('svg[aria-label="Динамика частоты покупок"]').isVisible(), true,
          "Содержимое карточки должно адаптироваться во время изменения высоты");
      }
      assert.equal(await storage(), initialStorage, "Настройки записаны до отпускания границы");
      const preview = await card.boundingBox();
      if (cancel) {
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector(".widget-board")?.hasAttribute("data-resizing"));
        const restored = await cardRects();
        assert.deepEqual(restored, initialCards, "Escape восстанавливает положение и размеры карточек");
        assert.equal(await storage(), initialStorage, "Отмена не записывает настройки");
      }
      await page.mouse.up();
      await page.waitForFunction(() => !document.querySelector(".widget-board")?.hasAttribute("data-resizing"));
      if (!cancel && edge === "bottom") {
        await page.waitForFunction(peerId => {
          const active = document.querySelector('[data-widget-id="frequency"]')?.getBoundingClientRect();
          const peer = document.querySelector(`[data-widget-id="${peerId}"]`)?.getBoundingClientRect();
          return active && peer && Math.abs(active.bottom - peer.bottom) <= 1;
        }, peer.id);
        assert.deepEqual(await card.boundingBox(), preview, "После отпускания сохраняется размер, показанный во время жеста");
        const committedStorage = await storage();
        assert.notEqual(committedStorage, initialStorage, "Новые настройки сохраняются после отпускания границы");
        const beforeSettings = JSON.parse(initialStorage), afterSettings = JSON.parse(committedStorage);
        for (const id of Object.keys(beforeSettings)) {
          if (id !== "frequency") assert.deepEqual(afterSettings[id], beforeSettings[id], `Настройки ${id} остаются прежними`);
        }
      }
      return initialBox;
    };
    const originalWidth = await width();
    await dragEdge("right", 150, 0, true);
    assert.equal(await width(), originalWidth);
    await dragEdge("right", 150, 0);
    assert.ok(Number(await width()) > Number(originalWidth));
    const peerForSnap = await rowPeer();
    const peerCard = page.locator(`[data-widget-id="${peerForSnap.id}"]`);
    const peerBottom = peerCard.locator('[data-resize-edge="bottom"]');
    for (let i = 0; i < 5; i++) await peerBottom.press("ArrowDown");
    assert.ok(Number(await peerBottom.getAttribute("aria-valuenow")) >= 268,
      "Соседнюю карточку можно увеличить клавиатурой для проверки прилипания");
    const originalHeight = await height();
    await dragEdge("bottom", 0, 80);
    assert.ok(Number(await height()) > Number(originalHeight));
    // Expanded cards expose additional information, while shrinking retains the core figures.
    const frequencyCore = normalized(await card.locator(".widget-card-content").innerText());
    const bottom = card.getByRole("separator", { name: "Изменить высоту: Частота покупок" });
    for (let i = 0; i < 10; i++) await bottom.press("ArrowDown");
    await seen(card.getByLabel("Динамика частоты покупок"));
    assert.ok(normalized(await card.locator(".widget-card-content").innerText()).includes(frequencyCore.split(" ")[0]));
    for (let i = 0; i < 15; i++) await bottom.press("ArrowUp");
    assert.equal(await card.getByLabel("Динамика частоты покупок").isVisible(), false);
    const basket = page.locator('[data-widget-id="basket"]');
    const basketBottom = basket.locator('[data-resize-edge="bottom"]');
    const basketHeight = async () => Number(await basketBottom.getAttribute("aria-valuenow"));
    for (let i = Math.ceil(((await basketHeight()) - 128) / 20); i > 0; i--) await basketBottom.press("ArrowUp");
    const shortRows = await basket.locator(".widget-card-content li:visible").count();
    for (let i = Math.ceil((440 - await basketHeight()) / 20); i > 0; i--) await basketBottom.press("ArrowDown");
    await page.waitForFunction(() => Number(document.querySelector('[data-widget-id="basket"] [data-resize-edge="bottom"]')?.getAttribute("aria-valuenow")) === 440);
    const tallRows = await basket.locator(".widget-card-content li:visible").count();
    assert.ok(tallRows > shortRows, `Корзина: высоких строк ${tallRows}, низких ${shortRows}`);
    const resizedWidth = await width(), resizedHeight = await height();
    await page.reload();
    await page.getByRole("button", { name: "Добавить виджет" }).click();
    assert.equal(await width(), resizedWidth);
    assert.equal(await height(), resizedHeight);
    assert.equal(new URL(page.url()).search, beforeUrl);
    await page.getByRole("switch", { name: "Частота покупок", checked: true }).click();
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
    const card = page.locator('[data-widget-id="frequency"]');
    const handle = card.getByRole("separator", { name: "Изменить высоту: Частота покупок" });
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    assert.ok(box);
    const before = await card.boundingBox();
    const touch = await page.context().newCDPSession(page);
    try {
      await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 90 }] });
      await page.waitForFunction(() => document.querySelector(".widget-board")?.getAttribute("data-resizing") === "bottom");
      await page.waitForFunction(({ initialHeight }) => {
        const card = document.querySelector('[data-widget-id="frequency"]');
        return card && card.getBoundingClientRect().height > initialHeight + 20 && card.querySelector('svg[aria-label="Динамика частоты покупок"]')?.getClientRects().length;
      }, { initialHeight: before.height });
      assert.ok((await card.boundingBox()).height > before.height);
      assert.equal(await card.getByLabel("Динамика частоты покупок").isVisible(), true);
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await seen(card.getByLabel("Динамика частоты покупок"));
      assert.ok((await card.boundingBox()).height > before.height);
    } finally { await touch.detach(); }
    await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const clipped = await page.locator("[data-widget-id] .widget-card-content").evaluateAll(contents => contents
      .filter(content => content.scrollHeight > content.clientHeight + 1)
      .map(content => content.closest("[data-widget-id]").dataset.widgetId));
    assert.deepEqual(clipped, [], "Текст должен помещаться при масштабе 150%");
  });
});

test("Сводка руководителя: вклад в выручку, карта и сводка для совещания", async () => {
  const april = activeSlices.find(slice => slice.day === "2017-04-30");
  assert.ok(april?.comparison);
  const { baseline, current } = april.comparison;
  await offlineBrowser(1440, async page => {
    await page.goto(origin + "/?date=" + april.day + "&cohort=matched");
    await seen(page.getByRole("heading", { level: 1, name: "Уходящие лидеры" }));
    await nav(page, "Сводка").click();
    await seen(page.getByRole("heading", { level: 1, name: "Сводка руководителя" }));
    assert.equal(new URL(page.url()).searchParams.get("date"), april.day);
    assert.equal(new URL(page.url()).searchParams.has("cohort"), false);
    assert.equal(await page.getByRole("group", { name: "Группа покупателей" }).count(), 0);
    assert.equal(await page.getByText("Калькулятор цели", { exact: true }).count(), 0);
    await seen(page.getByText(/выручка в день — на \+1,5/));
    await seen(page.getByRole("link", { name: "Магазин №31862 · Молочные смеси для младенцев", exact: true }));

    const contributions = page.getByRole("table", { name: "Вклад групп покупателей" });
    const rows = contributions.locator("tbody tr");
    const expected = [
      ["Тратили меньше", 1154, -5832583.58],
      ["Тратили больше", 1054, 5444162.39],
      ["Траты не изменились", 0, 0],
    ];
    assert.equal(await rows.count(), expected.length);
    let totalDelta = 0;
    const formatDelta = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 0, signDisplay: "exceptZero" });
    for (const [name, buyers, delta] of expected) {
      const cells = contributions.getByRole("row", { name: new RegExp("^" + name) }).getByRole("cell");
      assert.equal(normalized(await cells.first().innerText()), formatCount(buyers));
      assert.equal(normalized(await cells.last().innerText()), normalized(formatDelta.format(delta)));
      totalDelta += Math.round(delta * 100);
    }
    assert.equal(totalDelta, Math.round((current.sales - baseline.sales) * 100));

    const matrix = page.getByRole("table", { name: "Изменение выручки по магазину и категории" });
    assert.ok(await matrix.getByRole("rowheader").count() <= 6);
    assert.ok(await matrix.getByRole("columnheader").count() <= 7);
    const matrixLink = matrix.getByRole("link").first();
    const cellUrl = new URL(await matrixLink.getAttribute("href"), origin);
    await seen(matrixLink.getByText(/Чеки \d/));
    await matrixLink.click();
    await page.waitForURL(url => url.searchParams.get("section") === "leadership" && url.searchParams.get("category") === cellUrl.searchParams.get("category"));
    assert.equal(new URL(page.url()).searchParams.get("store"), cellUrl.searchParams.get("store"));
    assert.ok((await page.getByRole("combobox", { name: "Магазин", exact: true }).inputValue()).includes(cellUrl.searchParams.get("store")));
    assert.ok((await page.getByRole("combobox", { name: "Категория", exact: true }).inputValue()).includes(cellUrl.searchParams.get("category")));
    assert.equal(new URL(page.url()).searchParams.get("date"), april.day);
    await page.getByText("Покупатели в выбранной области", { exact: true }).click();
    const buyers = page.getByRole("table", { name: "Покупатели с наибольшими изменениями" });
    await buyers.getByRole("link").first().click();
    await page.waitForURL(url => url.searchParams.get("section") === "clients" && url.searchParams.get("store") === cellUrl.searchParams.get("store"));
    await page.getByRole("link", { name: /Открыть чеки/ }).click();
    await seen(page.getByRole("table", { name: "Товарные строки чека" }));
    assert.equal(new URL(page.url()).searchParams.get("category"), cellUrl.searchParams.get("category"));
    await page.goBack();
    await page.goBack();
    await page.goBack();

    await page.getByText("Сводка для совещания", { exact: true }).click();
    const meeting = page.getByRole("region", { name: "Сводка для совещания" });
    await seen(meeting.getByRole("heading", { name: "Ключевые показатели" }));
    await seen(meeting.getByRole("heading", { name: "Что проверить" }));
    await seen(meeting.getByText(/март 2017.*апрель 2017/));
    await seen(meeting.getByText("Все магазины · Все категории"));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await meeting.getByRole("button", { name: "Скопировать сводку" }).click();
    await seen(meeting.getByText("Сводка скопирована", { exact: true }));
    const clipboard = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
    assert.match(clipboard, /^Сводка для совещания · DATA PULSE\n.*март 2017.*апрель 2017.*\nВсе магазины · Все категории\n\nКлючевые показатели\n/);
    assert.match(clipboard, /\n• Выручка в день — [^\n]+\n\nЧто проверить\n.*Магазин №31862/);

    await page.setViewportSize({ width: 390, height: 840 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.goto(route("leadership", april.day) + "&category=Несуществующая");
    await seen(page.getByText("В выбранной области нет чеков для матрицы."));
    await page.goto(route("leadership", april.day) + "&store=31862&category=" + encodeURIComponent("Молочные смеси для младенцев"));
    const decrease = page.getByRole("row", { name: /^Тратили меньше/ });
    assert.equal(normalized(await decrease.getByRole("cell").last().innerText()), "-31 401,9 ₽");
    await nav(page, "Обзор").click();
    await page.waitForURL(url => url.searchParams.get("section") === "overview");
    assert.equal(new URL(page.url()).searchParams.has("store"), false);
    assert.equal(new URL(page.url()).searchParams.has("category"), false);
    assert.equal(new URL(page.url()).searchParams.get("date"), april.day);

    await page.goto(route("leadership", active.day));
    const visibleDeltas = await contributions.locator("tbody td:last-child").allTextContents();
    const cents = visibleDeltas.map(value => Math.round(Number(value.replace(/[\s₽]/g, "").replace(",", ".")) * 100));
    assert.equal(cents.length, 3);
    assert.equal(cents.reduce((sum, delta) => sum + delta, 0),
      Math.round(active.comparison.current.sales * 100) - Math.round(active.comparison.baseline.sales * 100));
  });
});

test("Фильтры сводки: поиск, клавиатура и сброс на мобильном экране", async () => {
  await offlineBrowser(390, async page => {
    await page.goto(route("leadership", "2017-04-30"));
    const store = page.getByRole("combobox", { name: "Магазин", exact: true });
    const category = page.getByRole("combobox", { name: "Категория", exact: true });
    await store.fill("31862");
    const storeOption = page.getByRole("option", { name: /31862/ }).first();
    await seen(storeOption);
    await store.press("ArrowDown");
    await store.press("Enter");
    await page.waitForURL(url => url.searchParams.get("store") === "31862");
    assert.match(await store.inputValue(), /31862/);
    await category.fill("Молочные смеси для младенцев");
    await seen(page.getByRole("option", { name: /Молочные смеси для младенцев/ }).first());
    await category.press("ArrowDown");
    await category.press("Enter");
    await page.waitForURL(url => url.searchParams.get("category") === "Молочные смеси для младенцев");
    assert.match(await category.inputValue(), /Молочные смеси для младенцев/);
    assert.equal(new URL(page.url()).searchParams.get("date"), "2017-04-30");
    await page.getByText("Сводка для совещания", { exact: true }).click();
    const meeting = page.getByRole("region", { name: "Сводка для совещания" });
    await seen(meeting.getByText("Магазин №31862 · Молочные смеси для младенцев"));
    await seen(meeting.getByText("Выручка в день", { exact: true }));
    await page.getByRole("button", { name: "Сбросить категорию" }).click();
    await page.waitForURL(url => !url.searchParams.has("category") && url.searchParams.get("store") === "31862");
    await page.getByRole("button", { name: "Сбросить магазин" }).click();
    await page.waitForURL(url => !url.searchParams.has("store"));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  });
});

test("Корзины открываются по введённому ID человека", async () => {
  const next = active.people.find(person => person.id !== nativePerson.id && active.details[person.id]?.lines?.length);
  assert.ok(next, "Нужен второй покупатель с детализацией");
  await offlineBrowser(390, async page => {
    await page.goto(route("baskets", active.day, nativePerson.id));
    const field = page.getByRole("textbox", { name: "Человек", exact: true });
    await seen(field);
    await field.fill(" #" + next.id + " ");
    await field.press("Enter");
    await page.waitForURL(url => url.searchParams.get("client") === next.id);
    assert.equal(await field.inputValue(), "#" + next.id);
    const absent = "999999999999999999";
    await field.fill(absent);
    await field.press("Enter");
    await seen(page.getByText("Человек #" + absent + " отсутствует среди VIP этого среза", { exact: true }));
    await field.fill(nativePerson.id);
    await field.press("Enter");
    await page.waitForURL(url => url.searchParams.get("client") === nativePerson.id && url.searchParams.get("date") === active.day);
    await seen(page.getByRole("heading", { name: "Состав последнего чека" }));
  });
});
