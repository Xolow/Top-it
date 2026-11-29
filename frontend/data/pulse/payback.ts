import { divRoundHalfUp } from "./contract.ts";

export const PAYBACK_METHOD = "retention-payback/1";
const BPS = 10_000n;

export type PaybackInput = {
  groupSize: number;
  contactKopecks: number;
  fixedKopecks: number;
  checkKopecks: number;
  marginBps: number;
  discount: { kind: "absolute"; kopecks: number } | { kind: "percent"; bps: number };
  organicRateBps: number;
  organicDiscountRateBps: number;
  incrementalDiscountRateBps: number;
};

export type PaybackStatus = "ok" | "unreachable" | "invalid" | "zero_cost";

export type PaybackResult = {
  methodVersion: string;
  scenario: true;
  status: PaybackStatus;
  errors: string[];
  discountKopecks: bigint;
  contactCost: bigint;
  fixedCost: bigint;
  marginKopecks: bigint;
  organicDiscountCost: bigint;
  incrementalMargin: bigint;
  threshold: bigint | null;
  profitAtThreshold: bigint | null;
  profitBelow: bigint | null;
  organicOrdersNumerator: bigint;
  organicOrdersDenominator: bigint;
  totalOrdersNumerator: bigint | null;
  totalOrdersDenominator: bigint;
  liftPp: number | null;
  exceedsGroup: boolean;
  notes: string[];
};

export const PAYBACK_EXAMPLE: PaybackInput = {
  groupSize: 500,
  contactKopecks: 2_000,
  fixedKopecks: 0,
  checkKopecks: 200_000,
  marginBps: 2_600,
  discount: { kind: "absolute", kopecks: 20_000 },
  organicRateBps: 1_000,
  organicDiscountRateBps: 2_000,
  incrementalDiscountRateBps: 10_000,
};

function invalid(errors: string[]): PaybackResult {
  return {
    methodVersion: PAYBACK_METHOD,
    scenario: true,
    status: "invalid",
    errors,
    discountKopecks: 0n,
    contactCost: 0n,
    fixedCost: 0n,
    marginKopecks: 0n,
    organicDiscountCost: 0n,
    incrementalMargin: 0n,
    threshold: null,
    profitAtThreshold: null,
    profitBelow: null,
    organicOrdersNumerator: 0n,
    organicOrdersDenominator: BPS,
    totalOrdersNumerator: null,
    totalOrdersDenominator: BPS,
    liftPp: null,
    exceedsGroup: false,
    notes: [],
  };
}

function integerIn(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function profitAt(orders: bigint, incrementalMargin: bigint, costs: bigint) {
  return orders * incrementalMargin - costs;
}

export function calculatePayback(input: PaybackInput): PaybackResult {
  const errors: string[] = [];
  if (!integerIn(input.groupSize, 0, 10_000_000)) errors.push("Размер группы — целое число от 0.");
  for (const [label, value] of [
    ["Стоимость контакта", input.contactKopecks],
    ["Фиксированные расходы", input.fixedKopecks],
    ["Средний чек", input.checkKopecks],
  ] as const) {
    if (!integerIn(value, 0, 100_000_000_000)) errors.push(`${label} — неотрицательная сумма.`);
  }
  for (const [label, value] of [
    ["Маржа", input.marginBps],
    ["Органический возврат", input.organicRateBps],
    ["Скидка на органические покупки", input.organicDiscountRateBps],
    ["Скидка на дополнительные покупки", input.incrementalDiscountRateBps],
  ] as const) {
    if (!integerIn(value, 0, 10_000)) errors.push(`${label} — доля от 0 до 100%.`);
  }
  if (input.discount.kind === "absolute" && !integerIn(input.discount.kopecks, 0, 100_000_000_000)) {
    errors.push("Скидка — неотрицательная сумма.");
  }
  if (input.discount.kind === "percent" && !integerIn(input.discount.bps, 0, 10_000)) {
    errors.push("Процент скидки — доля от 0 до 100%.");
  }
  if (errors.length) return invalid(errors);

  const group = BigInt(input.groupSize);
  const check = BigInt(input.checkKopecks);
  const discount = input.discount.kind === "absolute"
    ? BigInt(input.discount.kopecks)
    : divRoundHalfUp(check * BigInt(input.discount.bps), BPS);
  const margin = divRoundHalfUp(check * BigInt(input.marginBps), BPS);
  const contactCost = group * BigInt(input.contactKopecks);
  const fixedCost = BigInt(input.fixedKopecks);
  const organicDiscountCost = divRoundHalfUp(
    group * BigInt(input.organicRateBps) * BigInt(input.organicDiscountRateBps) * discount,
    BPS * BPS,
  );
  const incrementalMargin = margin - divRoundHalfUp(BigInt(input.incrementalDiscountRateBps) * discount, BPS);
  const costs = contactCost + fixedCost + organicDiscountCost;
  const organicOrdersNumerator = group * BigInt(input.organicRateBps);
  const notes = [
    "Сценарный расчёт. Измеренный прирост появляется только при сопоставимой контрольной группе и наблюдаемых исходах.",
    "Маржа задана до скидки. Скидка вычитается из вклада дополнительной покупки один раз.",
    "Одна учитываемая покупка на покупателя за горизонт предложения.",
  ];
  const base = {
    methodVersion: PAYBACK_METHOD,
    scenario: true as const,
    errors: [],
    discountKopecks: discount,
    contactCost,
    fixedCost,
    marginKopecks: margin,
    organicDiscountCost,
    incrementalMargin,
    organicOrdersNumerator,
    organicOrdersDenominator: BPS,
    totalOrdersDenominator: BPS,
    notes,
  };

  if (costs === 0n) {
    const profit = profitAt(0n, incrementalMargin, costs);
    notes.push(incrementalMargin < 0n
      ? "Затраты нулевые, порог k = 0. Дополнительная покупка уменьшает прибыль, поэтому сверх нуля заказы не добавляются."
      : "Затраты нулевые, порог k = 0.");
    return {
      ...base,
      status: "zero_cost",
      threshold: 0n,
      profitAtThreshold: profit,
      profitBelow: null,
      totalOrdersNumerator: organicOrdersNumerator,
      liftPp: input.groupSize === 0 ? null : 0,
      exceedsGroup: false,
      notes,
    };
  }

  if (incrementalMargin <= 0n) {
    notes.push("При заданных условиях вклад дополнительной покупки неположительный, порог недостижим.");
    return {
      ...base,
      status: "unreachable",
      threshold: null,
      profitAtThreshold: null,
      profitBelow: null,
      totalOrdersNumerator: null,
      liftPp: null,
      exceedsGroup: false,
      notes,
    };
  }

  const threshold = (costs + incrementalMargin - 1n) / incrementalMargin;
  const exceedsGroup = threshold > group;
  if (exceedsGroup) {
    notes.push("Порог выше размера группы: при ограничении одной покупки на покупателя нужная конверсия выше 100%.");
  }
  const profit = profitAt(threshold, incrementalMargin, costs);
  const below = threshold > 0n ? profitAt(threshold - 1n, incrementalMargin, costs) : null;
  const liftPp = input.groupSize === 0 ? null : Number(threshold) / input.groupSize * 100;
  return {
    ...base,
    status: "ok",
    threshold,
    profitAtThreshold: profit,
    profitBelow: below,
    totalOrdersNumerator: organicOrdersNumerator + threshold * BPS,
    liftPp,
    exceedsGroup,
    notes,
  };
}

export function rationalNumber(numerator: bigint, denominator: bigint) {
  return Number(numerator) / Number(denominator);
}

export function kopecksNumber(value: bigint) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error("Сумма не помещается в точное целое число копеек");
  return number;
}
