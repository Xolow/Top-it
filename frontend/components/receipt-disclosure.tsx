import { ChevronDown, ReceiptText } from "lucide-react";
import type { ReactNode } from "react";

const countFormat = new Intl.NumberFormat("ru-RU");

export function ReceiptDisclosure({ count, expanded, children }: {
  count: number;
  expanded?: boolean;
  children: ReactNode;
}) {
  return <details className="basket-lines" open={expanded}>
    <summary className="pixel-field basket-lines-toggle">
      <ReceiptText size={18} aria-hidden />
      <span className="basket-lines-label">
        <span className="basket-lines-show">Показать товарные строки</span>
        <span className="basket-lines-hide">Скрыть товарные строки</span>
      </span>
      <span className="basket-lines-count">
        <span className="sr-only">Строк: </span>{countFormat.format(count)}
      </span>
      <ChevronDown size={18} className="basket-lines-chevron" aria-hidden />
    </summary>
    <div className="basket-lines-body">{children}</div>
  </details>;
}
