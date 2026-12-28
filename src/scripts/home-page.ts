import { getReducedMotionTarget, shouldLoadMotion, type MotionIntent } from "../lib/motion-loader";
import { initHomeFeatured } from "./home/home-featured";
import { initHomeIdentity } from "./home/home-identity";
import { createHomeTypewriter } from "./home/home-typewriter";
import { updateFeaturedContrast } from "./home/home-work";

type GsapModule = typeof import("gsap").default;
type ScrollTriggerModule = typeof import("gsap/ScrollTrigger").ScrollTrigger;
let gsap: GsapModule;
let sectionTravel: typeof import("./home/section-travel").sectionTravel;
let ScrollTrigger: ScrollTriggerModule;
let homeMotionPromise: Promise<void> | null = null;

let activeHomeShell: HTMLElement | null = null;
let cleanupHomePage = () => {};

const completeHomeLoader = (immediate = false) => {
  const loader = document.querySelector<HTMLElement>("[data-home-loader]");
  const shell = document.querySelector<HTMLElement>(".site-shell");
  document.documentElement.classList.remove("home-is-loading");
  shell?.setAttribute("aria-busy", "false");
  if (!loader) return;

  if (immediate) loader.style.transition = "none";
  loader.classList.add("is-complete");
  loader.setAttribute("aria-hidden", "true");
  window.setTimeout(() => {
    loader.hidden = true;
  }, immediate ? 0 : 440);
};

const initHomePage = () => {
  const shell = document.querySelector<HTMLElement>(".site-shell");
  if (shell && shell === activeHomeShell) return;

  cleanupHomePage();

  if (!shell) {
    activeHomeShell = null;
    document.documentElement.classList.remove("intro-complete");
    return;
  }

  activeHomeShell = shell;
  const pageController = new AbortController();
  const pageSignal = pageController.signal;
  const {
    cleanup: cleanupTypewriter,
    fillElement: fillTypeElement,
    prepareElement: prepareTypeElement,
    typeElement,
    typeText
  } = createHomeTypewriter();
  const homeScrollTriggers: ScrollTrigger[] = [];
  const homeScrollAnimations: gsap.core.Animation[] = [];
  let initialScrollFrame = 0;
  let initialScrollTimeout = 0;
  let viewportSyncFrame = 0;
  let viewportRefreshTimeout = 0;
  let lastSyncedViewportHeight = 0;
  let deferredImageObserver: IntersectionObserver | null = null;
  let updateScrollGeometryCache = () => {};
  let cachedWorkTop = Number.POSITIVE_INFINITY;
  let cachedPanelHeight = window.innerHeight;
  let routeDebounceTimeout = 0;
  let initialReadyTimeout = 0;
  let pendingRoute: string | null = null;
  const portfolioWindow = window as Window & {
    __portfolioLenis?: { resize?: () => void };
    __portfolioScrollToTop?: () => void;
    __portfolioLenisScrollTo?: (target: number | string | HTMLElement, options?: { immediate?: boolean; duration?: number; onComplete?: () => void }) => void;
  };
  let scrollToTopHandler: (() => void) | null = null;

  cleanupHomePage = () => {
    if (scrollToTopHandler && portfolioWindow.__portfolioScrollToTop === scrollToTopHandler) {
      delete portfolioWindow.__portfolioScrollToTop;
    }
    pageController.abort();
    window.cancelAnimationFrame(initialScrollFrame);
    if (initialScrollTimeout) {
      window.clearTimeout(initialScrollTimeout);
    }
    window.cancelAnimationFrame(viewportSyncFrame);
    if (viewportRefreshTimeout) {
      window.clearTimeout(viewportRefreshTimeout);
    }
    if (routeDebounceTimeout) {
      window.clearTimeout(routeDebounceTimeout);
    }
    if (initialReadyTimeout) {
      window.clearTimeout(initialReadyTimeout);
    }
    cleanupTypewriter();
    identityController.cleanup();
    featuredController.cleanup();
    deferredImageObserver?.disconnect();
    document.documentElement.style.removeProperty("--home-viewport-height");
    ScrollTrigger.removeEventListener("refreshInit", updateScrollGeometryCache);
    ScrollTrigger.removeEventListener("refresh", updateScrollGeometryCache);
    homeScrollAnimations.forEach((animation) => animation.kill());
    homeScrollTriggers.forEach((trigger) => trigger.kill());
    document.documentElement.classList.remove("intro-complete");
    activeHomeShell = null;
    cleanupHomePage = () => {};
  };

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const initialSection = shell.dataset.initialSection ?? "intro";
const deferredImages = Array.from(document.querySelectorAll<HTMLImageElement>("img[data-deferred-src]"));
const loadDeferredImage = (image: HTMLImageElement) => {
  const source = image.dataset.deferredSrc;
  if (!source || image.src) return;
  const sourceSet = image.dataset.deferredSrcset;
  if (sourceSet) image.srcset = sourceSet;
  image.src = source;
  image.removeAttribute("data-deferred-src");
  image.removeAttribute("data-deferred-srcset");
};

if (deferredImages.length && "IntersectionObserver" in window) {
  deferredImageObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const image = entry.target as HTMLImageElement;
      loadDeferredImage(image);
      deferredImageObserver?.unobserve(image);
    });
  }, { rootMargin: "0px" });
  deferredImages.forEach((image) => deferredImageObserver?.observe(image));
} else {
  deferredImages.forEach(loadDeferredImage);
}
const navigationEntry = window.performance?.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
const shouldPreserveRestoredWorkScroll = initialSection === "work" && navigationEntry?.type === "back_forward";

const updateScrollTriggers = () => {
  ScrollTrigger.update();
};

const scrollToPosition = (top: number, mode: "auto" | "smooth" = "smooth", onComplete?: () => void) => {
  // A refresh resizes Lenis, interrupting any Lenis tween in flight. Keep
  // timeline clicks on the same cancellable GSAP tween as keyboard travel.
  if (mode === "smooth") {
    travel(top, false, onComplete);
    return;
  }
  if (portfolioWindow.__portfolioLenisScrollTo) {
    portfolioWindow.__portfolioLenisScrollTo(Math.round(top), { immediate: true });
  } else {
    window.scrollTo({ top: Math.round(top), behavior: "instant" });
  }
  onComplete?.();
};

const commitPendingRoute = () => {
  routeDebounceTimeout = 0;
  const nextRoute = pendingRoute;
  pendingRoute = null;
  if (!nextRoute || window.location.pathname === nextRoute || document.documentElement.classList.contains("is-travelling")) return;

  try {
    window.history.replaceState(null, "", nextRoute);
    window.dispatchEvent(new Event("portfolio:route"));
  } catch (error) {
    console.warn("Skipped route update after browser history throttling.", error);
  }
};

const replaceRoute = (route: string, options: { immediate?: boolean } = {}) => {
  if (pendingRoute === route && !options.immediate) return;
  if (routeDebounceTimeout) {
    window.clearTimeout(routeDebounceTimeout);
    routeDebounceTimeout = 0;
  }

  if (window.location.pathname === route) {
    pendingRoute = null;
    return;
  }

  pendingRoute = route;
  if (options.immediate) {
    commitPendingRoute();
    return;
  }

  routeDebounceTimeout = window.setTimeout(commitPendingRoute, 150);
};

// Scroll positions drive both the address and the glass backdrop. Sticky layers
// behind the visible panel must not be sampled by the DOM painter.
const sections = Array.from(shell.querySelectorAll<HTMLElement>(":scope > section"));
let previousPanel: HTMLElement | undefined;
let stopIndex = 0;
let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
let rotating = false;
const syncPanel = () => {
  const y = window.scrollY;
  const visible = sections.findLast((section) => section.offsetHeight && section.offsetTop <= y + 60);
  if (visible !== previousPanel) {
    sections.forEach((section) => section.toggleAttribute("data-glass-skip", section !== visible));
    previousPanel = visible;
  }
  if (document.documentElement.classList.contains("is-travelling")) return;
  if (!rotating && viewportWidth === innerWidth && viewportHeight === innerHeight) {
    stopIndex = targets().findIndex((target) => Math.abs(y - target) < 3);
  }
  const route = y >= cachedWorkTop - cachedPanelHeight * .45 ? "/work"
    : y < cachedPanelHeight * .55 ? "/"
    : identity?.classList.contains("is-career") ? "/career" : "/about";
  replaceRoute(route);
};
const clearHomeRoute = () => replaceRoute("/work");

const introLogo = document.querySelector<HTMLElement>(".intro-logo");
const introTypeTarget = document.querySelector<HTMLElement>("[data-intro-typewriter]");
const homeLoader = document.querySelector<HTMLElement>("[data-home-loader]");

if (introTypeTarget && !reduceMotion) {
  const phrase = introTypeTarget.dataset.introTypewriter ?? introTypeTarget.textContent ?? "";
  introTypeTarget.textContent = "";
  gsap.set(introLogo, { autoAlpha: 0, filter: "blur(18px)", scale: 0.94 });

  const loadReady = document.readyState === "complete"
    ? Promise.resolve()
    : new Promise<void>((resolve) => window.addEventListener("load", () => resolve(), { once: true, signal: pageSignal }));
  const fontsReady = document.fonts?.ready?.then(() => undefined).catch(() => undefined) ?? Promise.resolve();
  const readyTimeout = new Promise<void>((resolve) => {
    initialReadyTimeout = window.setTimeout(resolve, 4500);
  });

  void Promise.race([Promise.all([loadReady, fontsReady]), readyTimeout]).then(() => {
    if (pageSignal.aborted) return;
    if (initialReadyTimeout) {
      window.clearTimeout(initialReadyTimeout);
      initialReadyTimeout = 0;
    }
    completeHomeLoader();
    const introTimeline = gsap.timeline({ defaults: { ease: "power3.out", overwrite: "auto" } });
    introTimeline
      .to(introLogo, { autoAlpha: 1, filter: "blur(0px)", scale: 1, duration: 1.45 }, homeLoader ? 0.18 : 0)
      .add(() => {
        typeText(introTypeTarget, phrase, 64, () => {
          document.documentElement.classList.add("intro-complete");
        });
      }, homeLoader ? 1.18 : 1);
    homeScrollAnimations.push(introTimeline);
  });
} else {
  completeHomeLoader(true);
  document.documentElement.classList.add("intro-complete");
}

const introSection = document.querySelector<HTMLElement>(".intro-section");
const workSection = document.querySelector<HTMLElement>("#work");
const gallerySection = document.querySelector<HTMLElement>(".gallery-section");

const getWorkTop = () => cachedWorkTop;
const getPanelHeight = () => cachedPanelHeight;
cachedWorkTop = workSection?.offsetTop ?? Number.POSITIVE_INFINITY;
cachedPanelHeight = introSection?.offsetHeight || window.innerHeight;
const featuredController = initHomeFeatured({
  gsap,
  ScrollTrigger,
  reduceMotion,
  signal: pageSignal,
  getPanelHeight,
  scrollToPosition,
  clearHomeRoute,
  updateScrollTriggers,
  registerAnimation: (animation) => homeScrollAnimations.push(animation),
  registerTrigger: (trigger) => homeScrollTriggers.push(trigger)
});

const identityController = initHomeIdentity({
  gsap,
  ScrollTrigger,
  reduceMotion,
  signal: pageSignal,
  getWorkTop,
  getPanelHeight,
  prepareTypeElement,
  fillTypeElement,
  typeElement,
  scrollToPosition,
  replaceRoute,
  updateScrollTriggers,
  registerAnimation: (animation) => homeScrollAnimations.push(animation),
  registerTrigger: (trigger) => homeScrollTriggers.push(trigger)
});
const { identity, identityStage } = identityController;

updateScrollGeometryCache = () => {
  cachedWorkTop = workSection?.offsetTop ?? Number.POSITIVE_INFINITY;
  cachedPanelHeight = introSection?.offsetHeight || window.innerHeight;
  featuredController.updateGeometry();
  identityController.updateGeometry();
};
const supportsLargeViewportHeight = typeof CSS !== "undefined" && CSS.supports?.("height", "100lvh") === true;
const shouldUseViewportHeightFallback = () => identityController.isMobileLayout() && !supportsLargeViewportHeight;
const getFallbackViewportHeight = () => Math.round(window.innerHeight);
const syncHomeViewportHeight = () => {
  if (!shouldUseViewportHeightFallback()) {
    if (lastSyncedViewportHeight !== 0) {
      document.documentElement.style.removeProperty("--home-viewport-height");
      lastSyncedViewportHeight = 0;
      return true;
    }
    return false;
  }

  const nextHeight = Math.max(1, getFallbackViewportHeight());
  if (Math.abs(nextHeight - lastSyncedViewportHeight) < 1) return false;

  lastSyncedViewportHeight = nextHeight;
  document.documentElement.style.setProperty("--home-viewport-height", `${nextHeight}px`);
  return true;
};

syncHomeViewportHeight();
updateScrollGeometryCache();
ScrollTrigger.addEventListener("refreshInit", updateScrollGeometryCache);
ScrollTrigger.addEventListener("refresh", updateScrollGeometryCache);

const scrollToIntroFromFloatingButton = () => {
  travel(0);
  replaceRoute("/", { immediate: true });
};

scrollToTopHandler = scrollToIntroFromFloatingButton;
portfolioWindow.__portfolioScrollToTop = scrollToIntroFromFloatingButton;

let initialWorkAlignmentPending = initialSection === "work" && !shouldPreserveRestoredWorkScroll;
let initialWorkJumped = false;
for (const event of ["wheel", "touchstart", "pointerdown", "keydown", "click"]) {
  window.addEventListener(event, () => { initialWorkAlignmentPending = false; }, {
    passive: true, once: true, signal: pageSignal
  });
}

const refreshHomeScrollLayout = (force = false) => {
  const viewportChanged = syncHomeViewportHeight();
  updateScrollGeometryCache();
  if (!force && !viewportChanged) return;

  featuredController.syncScrollHeight();
  updateScrollGeometryCache();
  identityController.queueTimelineFromScroll();
  portfolioWindow.__portfolioLenis?.resize?.();
  ScrollTrigger.update();

  if (viewportRefreshTimeout) {
    window.clearTimeout(viewportRefreshTimeout);
  }
  viewportRefreshTimeout = window.setTimeout(() => {
    syncHomeViewportHeight();
    featuredController.syncScrollHeight();
    updateScrollGeometryCache();
    identityController.queueTimelineFromScroll();
    portfolioWindow.__portfolioLenis?.resize?.();
    ScrollTrigger.refresh();
    if (rotating) {
      rotating = false;
      if (stopIndex >= 0) travel(targets()[stopIndex], true);
    }
    // Pin spacers can shift the gallery after the initial route jump.
    if (initialWorkAlignmentPending && initialWorkJumped && gallerySection) {
      initialWorkAlignmentPending = false;
      portfolioWindow.__portfolioLenis?.resize?.();
      scrollToPosition(gallerySection.offsetTop, "auto");
      replaceRoute("/work", { immediate: true });
    }
  }, 180);
};

let forceNextRefresh = false;
const queueHomeScrollLayoutRefresh = (force = false) => {
  // A visualViewport event can follow resize within the same frame. Keep
  // the stronger request so the featured spacer is measured after rotation.
  forceNextRefresh ||= force;
  window.cancelAnimationFrame(viewportSyncFrame);
  viewportSyncFrame = window.requestAnimationFrame(() => {
    const requested = forceNextRefresh;
    forceNextRefresh = false;
    refreshHomeScrollLayout(requested);
  });
};

if (identityStage) {
  homeScrollAnimations.push(gsap.fromTo(
    identityStage,
    { "--career-work-dim": 0 },
    {
      "--career-work-dim": 0.82,
      ease: "none",
      scrollTrigger: {
        trigger: "#work",
        start: "top bottom",
        end: "top top",
        scrub: true,
        invalidateOnRefresh: true
      }
    }
  ));
}

const destinations = () => ({
  "/": 0,
  "/about": identityController.getIdentityScrollForProgress(0.05),
  "/career": identityController.getCareerEntryTop(),
  "/work": gallerySection?.offsetTop ?? cachedWorkTop
});
const targets = () => [
  0, destinations()["/about"],
  ...identityController.getCareerStops(), cachedWorkTop,
  ...featuredController.getStops(), destinations()["/work"]
];
const travel = sectionTravel({ signal: pageSignal, targets, destinations, sync: () => {
  ScrollTrigger.update();
  syncPanel();
} });
let syncFrame = 0;
window.addEventListener("scroll", () => {
  if (!syncFrame) syncFrame = requestAnimationFrame(() => {
    syncFrame = 0;
    if (!pageSignal.aborted) syncPanel();
  });
}, { passive: true, signal: pageSignal });
window.addEventListener("portfolio:gallery", () => refreshHomeScrollLayout(true), { signal: pageSignal });
window.addEventListener("pageshow", (event) => {
  if (event.persisted) syncPanel();
}, { signal: pageSignal });

const scrollToInitialSection = () => {
  if (initialSection === "intro" || (initialSection === "work" && !initialWorkAlignmentPending && !shouldPreserveRestoredWorkScroll)) { syncPanel(); return; }

  // The initial Lenis bounds may still exclude the featured pin spacer.
  portfolioWindow.__portfolioLenis?.resize?.();
  if (shouldPreserveRestoredWorkScroll && Number.isFinite(history.state?.workScroll)) {
    scrollToPosition(history.state.workScroll, "auto");
    syncPanel();
    replaceRoute("/work", { immediate: true });
    updateScrollTriggers();
    return;
  }

  const identitySection = document.querySelector<HTMLElement>("[data-identity]");
  const targetTop =
    initialSection === "work"
      ? gallerySection?.offsetTop ?? workSection?.offsetTop
      : identitySection
        ? initialSection === "career"
          ? identityController.getCareerEntryTop()
          : identityController.getIdentityScrollForProgress(0.05)
        : 0;

  scrollToPosition(targetTop ?? 0, "auto");
  syncPanel();
  if (initialSection === "work") initialWorkJumped = true;
  if (initialSection === "about") {
    identityController.playAboutIntro();
  }
  if (initialSection === "work") {
    replaceRoute("/work", { immediate: true });
  }
  if (initialSection === "career") {
    identityController.showCareerInitial();
  }
  updateScrollTriggers();
  if (initialSection === "work") {
    window.requestAnimationFrame(() => replaceRoute("/work", { immediate: true }));
  }
};

initialScrollFrame = window.requestAnimationFrame(() => {
  initialScrollTimeout = window.setTimeout(() => {
    scrollToInitialSection();
    requestAnimationFrame(() => document.documentElement.classList.remove("home-positioning"));
  }, 60);
});

window.addEventListener("load", () => {
  refreshHomeScrollLayout(true);
}, { once: true, signal: pageSignal });
window.addEventListener("resize", () => {
  // A rotation can move a featured slide by several screens. Follow the
  // previous stop by index and leave arbitrary gallery scroll offsets alone.
  if (viewportWidth !== innerWidth || viewportHeight !== innerHeight) {
    rotating = stopIndex >= 0 && !document.documentElement.classList.contains("home-positioning");
    viewportWidth = innerWidth;
    viewportHeight = innerHeight;
  }
  queueHomeScrollLayoutRefresh(true);
}, { signal: pageSignal });
window.visualViewport?.addEventListener("resize", () => queueHomeScrollLayoutRefresh(), { signal: pageSignal });
window.visualViewport?.addEventListener("scroll", () => queueHomeScrollLayoutRefresh(), { signal: pageSignal });
window.addEventListener("orientationchange", () => {
  window.setTimeout(() => refreshHomeScrollLayout(true), 260);
}, { signal: pageSignal });
window.setTimeout(() => refreshHomeScrollLayout(true), 250);

updateFeaturedContrast(pageSignal);

};

let homeMotionIntentCleanup = () => {};

const loadHomeMotion = (intent: MotionIntent) => {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!shouldLoadMotion({ route: window.location.pathname, reducedMotion, intent })) return;
  if (homeMotionPromise) return;

  document.dispatchEvent(new CustomEvent("portfolio:motion-intent"));
  homeMotionPromise = Promise.all([import("gsap"), import("gsap/ScrollTrigger"), import("./home/section-travel")])
    .then(([gsapModule, scrollTriggerModule, travelModule]) => {
      sectionTravel = travelModule.sectionTravel;
      gsap = gsapModule.default;
      ScrollTrigger = scrollTriggerModule.ScrollTrigger;
      gsap.registerPlugin(ScrollTrigger);
      initHomePage();
    })
    .catch(() => {
      document.documentElement.classList.add("motion-load-failed");
      completeHomeLoader(true);
      homeMotionPromise = null;
    });
};

const prepareHomeMotion = () => {
  homeMotionIntentCleanup();
  const controller = new AbortController();
  const signal = controller.signal;
  const route = window.location.pathname;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reducedMotion) {
    document.documentElement.classList.add("intro-complete");
    document.querySelectorAll<HTMLImageElement>("img[data-deferred-src]").forEach((image) => {
      if (image.dataset.deferredSrcset) image.srcset = image.dataset.deferredSrcset;
      image.src = image.dataset.deferredSrc!;
      image.removeAttribute("data-deferred-src");
    });
    updateFeaturedContrast(signal);
    document.querySelectorAll<HTMLElement>("[data-featured-panel]").forEach(panel => {
      panel.removeAttribute("aria-hidden");
      panel.querySelector("a")?.removeAttribute("tabindex");
    });
    completeHomeLoader(true);
    const target = getReducedMotionTarget(route);
    const identity = document.querySelector<HTMLElement>("[data-identity]");
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    document.documentElement.style.scrollBehavior = "auto";
    const career = document.querySelector<HTMLElement>("[data-career-list]");
    const work = document.querySelector<HTMLElement>("#work");
    const syncStaticRoute = () => {
      const threshold = window.innerHeight * 0.35;
      const current = [work, career, identity].find((element) => element && element.getBoundingClientRect().top <= threshold);
      const path = current === work ? "/work" : current === career ? "/career" : current === identity ? "/about" : "/";
      if (path !== location.pathname) {
        history.replaceState(history.state, "", path);
        window.dispatchEvent(new Event("portfolio:route"));
      }
    };
    const jumpToReducedMotionTarget = () => {
      if (target) {
        const targetElement = document.querySelector<HTMLElement>(
          target.career ? "[data-career-list]" : route === "/work" ? ".gallery-section" : target.selector
        );
        if (targetElement) window.scrollTo(0, scrollY + targetElement.getBoundingClientRect().top);
      } else if (route === "/") {
        window.scrollTo(0, 0);
      }
    };
    window.requestAnimationFrame(jumpToReducedMotionTarget);
    window.setTimeout(() => {
      if (signal.aborted) return;
      jumpToReducedMotionTarget();
      window.addEventListener("scroll", syncStaticRoute, { passive: true, signal });
      document.documentElement.classList.remove("home-positioning");
    }, 100);
  }

  if (shouldLoadMotion({ route, reducedMotion, intent: "initial" })) {
    loadHomeMotion("initial");
  } else if (!reducedMotion && route === "/") {
    window.addEventListener("wheel", () => loadHomeMotion("wheel"), { once: true, passive: true, signal });
    window.addEventListener("touchstart", () => loadHomeMotion("touch"), { once: true, passive: true, signal });
    window.addEventListener("keydown", (event) => {
      if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) {
        loadHomeMotion("keyboard");
      }
    }, { signal });
    const idleTimer = window.setTimeout(() => loadHomeMotion("idle"), 1500);
    homeMotionIntentCleanup = () => {
      controller.abort();
      window.clearTimeout(idleTimer);
    };
    return;
  }

  homeMotionIntentCleanup = () => controller.abort();
};

document.addEventListener("astro:before-swap", () => {
  homeMotionIntentCleanup();
  cleanupHomePage();
  homeMotionPromise = null;
  document.documentElement.style.removeProperty("scroll-behavior");
});
document.addEventListener("astro:page-load", prepareHomeMotion);
prepareHomeMotion();
