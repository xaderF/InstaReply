import type { ContactSegment } from "../../api/types";
import { SEGMENT_LABEL, SEGMENTS } from "../../lib/labels";

/** A dropdown of the four contact segments. */
export function SegmentSelect({
  value,
  onChange,
  disabled,
  label
}: {
  value: ContactSegment;
  onChange: (segment: ContactSegment) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as ContactSegment)}
    >
      {SEGMENTS.map((segment) => (
        <option key={segment} value={segment}>
          {SEGMENT_LABEL[segment]}
        </option>
      ))}
    </select>
  );
}
