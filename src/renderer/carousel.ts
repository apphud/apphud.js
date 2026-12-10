// Declarative carousels of a template (`[data-carousel]`), since template
// scripts never run. One carousel holds:
// - one `[data-carousel-track]`: its element children (a list's <template>
//   aside) are the slides, aligned at their start (`scroll-snap-align: start`);
// - optional `[data-carousel-prev]` / `[data-carousel-next]` buttons, and
//   `[data-carousel-dot]` / `[data-carousel-label]` nodes: the i-th of each,
//   in document order, belongs to the i-th slide.
// The current slide, dot and label carry `is-active`; the arrows carry
// `is-disabled` (and `aria-disabled`) at the ends: no carousel loops. A track
// that scrolls (scroll-snap) is scrolled to the slide and follows a swipe; one
// that does not (stacked slides) only switches the classes.
// Geometry comes from offsets and scroll positions only: the builder's device
// frame applies CSS `zoom`, which `getBoundingClientRect` would include.

interface Carousel {
  node: HTMLElement;
  track: HTMLElement;
  index: number;
  width: number;
}

export interface Carousels {
  // After a redraw: the classes again, the index kept within the slides.
  paint: () => void;
  // A click on an arrow or a dot: true when it was one.
  click: (target: Element) => boolean;
  destroy: () => void;
}

const CAROUSEL = "[data-carousel]";

export function createCarousels(root: HTMLElement, doc: Document): Carousels {
  const view = doc.defaultView;
  const listeners = new AbortController();
  const { signal } = listeners;
  const frames = new Set<number>();

  const carousels: Carousel[] = Array.from(
    root.querySelectorAll<HTMLElement>(CAROUSEL),
  ).flatMap((node) => {
    const track = node.querySelector<HTMLElement>("[data-carousel-track]");
    return track ? [{ node, track, index: 0, width: track.clientWidth }] : [];
  });

  const slides = (carousel: Carousel) =>
    Array.from(carousel.track.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && !(child instanceof HTMLTemplateElement),
    );

  // the carousel's own parts, not those of a carousel inside it
  const parts = (carousel: Carousel, attribute: string) =>
    Array.from(
      carousel.node.querySelectorAll<HTMLElement>(`[${attribute}]`),
    ).filter((part) => part.closest(CAROUSEL) === carousel.node);

  const scrolls = (carousel: Carousel) =>
    carousel.track.scrollWidth > carousel.track.clientWidth;

  const offsetOf = (carousel: Carousel, slide: HTMLElement) =>
    slide.offsetParent === carousel.track
      ? slide.offsetLeft
      : slide.offsetLeft - carousel.track.offsetLeft;

  function paint(carousel: Carousel) {
    const count = slides(carousel).length;
    carousel.index = Math.max(0, Math.min(carousel.index, count - 1));
    const { index } = carousel;
    slides(carousel).forEach((slide, i) =>
      slide.classList.toggle("is-active", i === index),
    );
    parts(carousel, "data-carousel-dot").forEach((dot, i) => {
      dot.classList.toggle("is-active", i === index);
      if (i === index) dot.setAttribute("aria-current", "true");
      else dot.removeAttribute("aria-current");
    });
    parts(carousel, "data-carousel-label").forEach((label, i) =>
      label.classList.toggle("is-active", i === index),
    );
    const ends: [string, boolean][] = [
      ["data-carousel-prev", index <= 0],
      ["data-carousel-next", index >= count - 1],
    ];
    ends.forEach(([attribute, end]) =>
      parts(carousel, attribute).forEach((arrow) => {
        arrow.classList.toggle("is-disabled", end);
        arrow.setAttribute("aria-disabled", String(end));
      }),
    );
  }

  function scrollToSlide(carousel: Carousel, behavior: ScrollBehavior) {
    if (!scrolls(carousel)) return;
    const slide = slides(carousel)[carousel.index];
    if (!slide) return;
    const { track } = carousel;
    const max = track.scrollWidth - track.clientWidth;
    const left = Math.max(0, Math.min(offsetOf(carousel, slide), max));
    try {
      track.scrollTo?.({ left, behavior });
    } catch {
      track.scrollLeft = left;
    }
  }

  function go(carousel: Carousel, index: number) {
    const count = slides(carousel).length;
    if (index < 0 || index >= count || index === carousel.index) return;
    carousel.index = index;
    paint(carousel);
    scrollToSlide(carousel, "smooth");
  }

  // A swipe moves the index to the slide nearest the track's start.
  function follow(carousel: Carousel) {
    const { scrollLeft } = carousel.track;
    let nearest = carousel.index;
    let distance = Infinity;
    slides(carousel).forEach((slide, i) => {
      const gap = Math.abs(offsetOf(carousel, slide) - scrollLeft);
      if (gap < distance) {
        distance = gap;
        nearest = i;
      }
    });
    if (nearest !== carousel.index) {
      carousel.index = nearest;
      paint(carousel);
    }
  }

  carousels.forEach((carousel) => {
    let frame = 0;
    carousel.track.addEventListener(
      "scroll",
      () => {
        if (frame || !view?.requestAnimationFrame) return;
        frame = view.requestAnimationFrame(() => {
          frames.delete(frame);
          frame = 0;
          follow(carousel);
        });
        frames.add(frame);
      },
      { passive: true, signal },
    );
  });

  // the track's width changed (rotation, the builder's device): back to the
  // current slide's start at once
  const resizes =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() =>
          carousels.forEach((carousel) => {
            const width = carousel.track.clientWidth;
            if (width === carousel.width) return;
            carousel.width = width;
            scrollToSlide(carousel, "instant");
          }),
        );
  carousels.forEach((carousel) => resizes?.observe(carousel.track));

  return {
    paint: () => carousels.forEach(paint),
    click(target) {
      const node = target.closest<HTMLElement>(CAROUSEL);
      const carousel = carousels.find((item) => item.node === node);
      if (!carousel) return false;
      const part = (attribute: string) => {
        const found = target.closest<HTMLElement>(`[${attribute}]`);
        return found && found.closest(CAROUSEL) === carousel.node
          ? found
          : null;
      };
      if (part("data-carousel-prev")) {
        go(carousel, carousel.index - 1);
        return true;
      }
      if (part("data-carousel-next")) {
        go(carousel, carousel.index + 1);
        return true;
      }
      const dot = part("data-carousel-dot");
      if (dot) {
        go(carousel, parts(carousel, "data-carousel-dot").indexOf(dot));
        return true;
      }
      return false;
    },
    destroy() {
      listeners.abort();
      resizes?.disconnect();
      frames.forEach((id) => view?.cancelAnimationFrame(id));
      frames.clear();
    },
  };
}
