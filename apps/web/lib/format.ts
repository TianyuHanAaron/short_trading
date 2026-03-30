export function formatCurrency(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) {
    return "—";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2
  }).format(value);
}

export function formatPercent(value: number | null | undefined, fractionDigits = 2) {
  if (value == null || Number.isNaN(value)) {
    return "—";
  }

  return `${value.toFixed(fractionDigits)}%`;
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) {
    return "—";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return date.toLocaleString();
}

export function formatDurationMs(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) {
    return "—";
  }

  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}s`;
  }

  return `${value}ms`;
}

export function humanizeToken(value: string | null | undefined) {
  if (!value) {
    return "—";
  }

  return value.replaceAll("_", " ");
}

export function compactId(value: string | null | undefined, width = 6) {
  if (!value) {
    return "—";
  }

  if (value.length <= width * 2 + 1) {
    return value;
  }

  return `${value.slice(0, width)}…${value.slice(-width)}`;
}

export function statusClass(value: number | null | undefined) {
  if (value == null || value === 0 || Number.isNaN(value)) {
    return "";
  }

  return value > 0 ? "positive" : "negative";
}
