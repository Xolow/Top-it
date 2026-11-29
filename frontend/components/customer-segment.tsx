export const RISK = "VIP в зоне риска";
export const SHORT = "VIP: мало истории";
export const ACTIVE = "Активные VIP";

const segments = new Map([
  [RISK, { zone: "risk", label: "В зоне риска" }],
  [SHORT, { zone: "short", label: "Мало истории" }],
  [ACTIVE, { zone: "active", label: "Активные VIP" }],
]);

export function SegmentLabel({ segment }: { segment: string }) {
  const status = segments.get(segment);

  return (
    <span className="segment-label" data-zone={status?.zone}>
      <span aria-hidden />{status?.label ?? segment}
    </span>
  );
}
