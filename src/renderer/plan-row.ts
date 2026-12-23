// A plan list that scrolls sideways (`[data-list="plans"][data-scroll-selected]`)
// keeps the selected plan centred in its row, as the v4 templates' scripts
// did: smoothly after a press, at once on the first render, on the builder's
// plan switch and when the row's width changes. A redraw (a builder edit)
// scrolls only when the selection moved since the row was last centred.
// The row scrolls itself (never `scrollIntoView`, which would move the page);
// geometry comes from offsets, not `getBoundingClientRect`, which the
// builder's zoom would skew.

export interface PlanRows {
  // After a selection: rows whose selection moved since they were centred.
  centre: (index: number | null, behavior: ScrollBehavior) => void;
  destroy: () => void;
}

const ROWS = '[data-list="plans"][data-scroll-selected]';

export function createPlanRows(
  root: HTMLElement,
  doc: Document,
  selected: () => number | null,
): PlanRows {
  const listeners = new AbortController();
  // per row: the index it was last centred on, and its width then
  const centred = new WeakMap<HTMLElement, number>();
  const widths = new WeakMap<HTMLElement, number>();
  const rows = () => Array.from(root.querySelectorAll<HTMLElement>(ROWS));

  function centreRow(
    row: HTMLElement,
    index: number,
    behavior: ScrollBehavior,
    force: boolean,
  ) {
    if (!force && centred.get(row) === index) return;
    // a row that fits has nothing to scroll: try again when it overflows
    if (row.scrollWidth <= row.clientWidth) return;
    const node = Array.from(row.children).find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset.index === String(index),
    );
    if (!node) return;
    const offset =
      node.offsetParent === row
        ? node.offsetLeft
        : node.offsetLeft - row.offsetLeft;
    const max = row.scrollWidth - row.clientWidth;
    const left = Math.max(
      0,
      Math.min(offset - (row.clientWidth - node.offsetWidth) / 2, max),
    );
    try {
      row.scrollTo?.({ left, behavior });
    } catch {
      row.scrollLeft = left;
    }
    centred.set(row, index);
  }

  const centreAll = (force: boolean) => {
    const index = selected();
    if (index == null) return;
    rows().forEach((row) => centreRow(row, index, "instant", force));
  };

  const resizes =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver((entries) =>
          entries.forEach((entry) => {
            const row = entry.target as HTMLElement;
            const width = row.clientWidth;
            if (widths.get(row) === width) return;
            widths.set(row, width);
            const index = selected();
            if (index != null) centreRow(row, index, "instant", true);
          }),
        );
  rows().forEach((row) => {
    widths.set(row, row.clientWidth);
    resizes?.observe(row);
  });
  // web fonts change the cards' widths, not the row's
  doc.fonts?.addEventListener?.("loadingdone", () => centreAll(true), {
    signal: listeners.signal,
  });

  return {
    centre(index, behavior) {
      if (index == null) return;
      rows().forEach((row) => centreRow(row, index, behavior, false));
    },
    destroy() {
      listeners.abort();
      resizes?.disconnect();
    },
  };
}
