import { Observer } from "gsap/Observer";
import { ScrollToPlugin } from "gsap/ScrollToPlugin";
import gsap from "gsap";

type TravelOptions = {
  signal: AbortSignal;
  targets: () => number[];
  destinations: () => Record<string, number>;
  sync: () => void;
};

const localInput = "input, textarea, select, [contenteditable], [role=dialog], [role=slider], [role=tablist], [data-lenis-prevent]";
const isLocal = (target: EventTarget | null) => target instanceof Element && !!target.closest(localInput);

export function sectionTravel({ signal, targets, destinations, sync }: TravelOptions) {
  gsap.registerPlugin(Observer, ScrollToPlugin);
  const root = document.documentElement;
  // Let the route decide the target on popstate, without a competing native scroll.
  const restoration = history.scrollRestoration;
  history.scrollRestoration = "manual";
  window.addEventListener("pagehide", () => {
    if (location.pathname === "/work") {
      history.replaceState({ ...history.state, workScroll: window.scrollY }, "");
    }
  }, { signal });
  const gallery = document.querySelector<HTMLElement>(".gallery-section")!;
  const identity = document.querySelector<HTMLElement>("[data-identity]")!;
  const copy = identity.querySelector<HTMLElement>(".identity-copy")!;
  const canScrollCopy = (target: EventTarget | null, delta: number) =>
    target instanceof Node && copy.contains(target) && !identity.classList.contains("is-career") &&
    (delta > 0 ? copy.scrollTop + copy.clientHeight < copy.scrollHeight - 1 : copy.scrollTop > 1);
  let movement: gsap.core.Tween | undefined;
  let wheelActive = false;
  let touchHandled = false;
  let touchY: number | undefined;
  let lockedUntil = 0;
  const atGallery = (delta: number) => {
    const distance = scrollY - gallery.offsetTop;
    return distance > 2 || (distance >= -2 && delta > 0);
  };

  const travel = (y: number, immediate = false, onComplete?: () => void) => {
    movement?.kill();
    const firstAbout = y === destinations()["/about"] && !identity.dataset.aboutPlayed;
    lockedUntil = performance.now() + (immediate ? 0 : firstAbout ? 2300 : 1040);
    root.classList.toggle("is-travelling", !immediate);
    movement = gsap.to(window, {
      scrollTo: { y: Math.round(y), autoKill: false },
      ease: "power2.inOut",
      duration: immediate ? 0 : 1,
      onComplete: () => {
        root.classList.remove("is-travelling");
        sync();
        onComplete?.();
      }
    });
  };
  const step = (direction: number) => {
    if (performance.now() < lockedUntil || root.classList.contains("home-is-loading")) return;
    const stops = targets();
    const next = direction > 0
      ? stops.find((y) => y > scrollY + 3)
      : stops.reverse().find((y) => y < scrollY - 3);
    if (next !== undefined) travel(next);
  };
  const observer = Observer.create({
    type: "wheel",
    target: window,
    preventDefault: true,
    ignoreCheck: (event) => {
      const wheel = event as WheelEvent;
      return wheel.ctrlKey || Math.abs(wheel.deltaX) > Math.abs(wheel.deltaY) ||
        isLocal(wheel.target) || canScrollCopy(wheel.target, wheel.deltaY) || (!wheelActive && atGallery(wheel.deltaY));
    },
    onWheel: ({ deltaY }) => {
      if (wheelActive || !deltaY) return;
      wheelActive = true;
      step(deltaY);
    },
    onStopDelay: 0.18,
    onStop: () => { wheelActive = false; }
  });
  // Keep taps, horizontal control drags and two-finger magnification native.
  window.addEventListener("touchstart", (event) => {
    touchHandled = false;
    touchY = event.touches.length === 1 && !isLocal(event.target) ? event.touches[0].clientY : undefined;
  }, { passive: true, signal });
  window.addEventListener("touchmove", (event) => {
    if (touchY === undefined || event.touches.length !== 1) return;
    const dy = touchY - event.touches[0].clientY;
    if (!touchHandled && (atGallery(dy) || canScrollCopy(event.target, dy))) {
      touchY = undefined;
      return;
    }
    if (event.cancelable) event.preventDefault();
    if (touchHandled || Math.abs(dy) < 32) return;
    touchHandled = true;
    step(dy);
  }, { passive: false, signal });
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || isLocal(event.target)) return;
    if (event.key === " " && event.target instanceof Element && event.target.closest("button,a")) return;
    const dy = ["PageDown", "ArrowDown"].includes(event.key) ? 1
      : ["PageUp", "ArrowUp"].includes(event.key) ? -1
      : event.key === " " ? (event.shiftKey ? -1 : 1) : 0;
    if (dy && canScrollCopy(event.target, dy)) return;
    if (dy && !atGallery(dy)) {
      event.preventDefault();
      if (!event.repeat) step(dy);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      travel(event.key === "Home" ? 0 : gallery.offsetTop);
    }
  }, { signal });

  const navigate = (path: string, pop = false) => {
    const top = destinations()[path];
    if (top === undefined) return;
    if (!pop && location.pathname !== path) history.pushState(null, "", path);
    window.dispatchEvent(new Event("portfolio:route"));
    travel(top, pop || Math.abs(scrollY - top) > innerHeight * 2);
  };
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>(".section-nav a, a.intro-scroll-cue");
    if (!link) return;
    event.preventDefault();
    navigate(link.pathname);
  }, { signal, capture: true });
  window.addEventListener("popstate", () => navigate(location.pathname, true), { signal });
  signal.addEventListener("abort", () => {
    history.scrollRestoration = restoration;
    observer.kill();
    movement?.kill();
    root.classList.remove("is-travelling");
  }, { once: true });
  return travel;
}
