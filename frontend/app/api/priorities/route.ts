import ExcelJS from "exceljs";
import { readSnapshots } from "../../../data/snapshots";
import { readInsightsFilters } from "../../../data/insights-filters";
import { scopedPriorityIds } from "../../../data/analytics";
import { priorityRows } from "../../../data/priorities";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const format = params.get("format");
  if (format !== "csv" && format !== "xlsx")
    return new Response("Неизвестный формат выгрузки", { status: 400 });
  const date = params.get("date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Response("Укажите дату среза", { status: 400 });
  try {
    const { slices, snapshotPath } = await readSnapshots();
    const slice = slices.find((item) => item.day === date);
    if (!slice?.validation) return new Response("Срез для отбора покупателей не найден", { status: 404 });
    const run = params.get("run");
    if (run && slice.run_id !== run) {
      return new Response("Публикация обновилась. Откройте список заново и повторите выгрузку.", {
        status: 409,
      });
    }
    const filters = readInsightsFilters(params);
    const ids = await scopedPriorityIds(slice, snapshotPath, filters);
    const { rows } = priorityRows(slice, filters, ids);
    const metadata = [
      ["Дата среза", date],
      ["Расчёт", slice.run_id ?? ""],
      ["Магазин", filters.store || "Все"],
      ["Категория", filters.category || "Все"],
      ["Группа", "Все"],
      [
        "Цель",
        filters.goal === "no_purchase" ? "Ни одной покупки за 28 дней" : "Частота не более половины базовой",
      ],
      ["Отбор", filters.strategy === "rfm" ? "RFM" : "Давность покупки"],
      ["Поиск по ID", filters.q],
      ["Сортировка", filters.sort],
    ];
    const headers = [
      "ID",
      "Причина",
      "Дней с покупки",
      "Чеки в базовом месяце",
      "Чеки в текущем месяце",
      "Траты в базовом месяце, ₽",
      "Траты в текущем месяце, ₽",
      "Выпавшие категории",
      "Средний чек в базовом месяце, ₽",
    ];
    const values = rows.map((row) => [
      row.id,
      row.reason,
      row.pause,
      row.baselineFrequency,
      row.currentFrequency,
      row.baselineSpend,
      row.currentSpend,
      row.droppedCategories.join(", "),
      row.baselineAverageCheck == null ? "" : Math.round(row.baselineAverageCheck * 100) / 100,
    ]);
    const filename = `priorities-${date}.${format}`;
    const disposition = `attachment; filename="${filename}"`;
    if (format === "csv") {
      const csvCell = (value: string | number) => {
        let text = String(value);
        if (/^[=+\-@\t\r]/.test(text) && typeof value === "string") text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const content = [
        ...metadata.map((row) => row.map((cell) => csvCell(cell)).join(";")),
        "",
        headers.map((cell) => csvCell(cell)).join(";"),
        ...values.map((row) => row.map((cell) => csvCell(cell)).join(";")),
      ].join("\r\n");
      return new Response(`\uFEFF${content}\r\n`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": disposition,
          "Cache-Control": "no-store",
        },
      });
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Приоритеты");
    metadata.forEach((row) => sheet.addRow(row));
    sheet.addRow([]);
    sheet.addRow(headers).font = { bold: true };
    values.forEach((row) => sheet.addRow(row));
    sheet.columns.forEach((column, i) => {
      column.width = i === 1 || i === 7 ? 35 : 22;
    });
    const buffer = await workbook.xlsx.writeBuffer();
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": disposition,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Не удалось сформировать выгрузку", { status: 503 });
  }
}
