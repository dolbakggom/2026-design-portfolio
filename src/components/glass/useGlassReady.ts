import { useEffect, useState } from "react";

// Keep the HTML interactive during the initial section jump. Starting WebGL
// before the final position also paints a frame of the wrong backdrop.
export function useGlassReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const forced = matchMedia("(forced-colors: active)");
    const root = document.documentElement;
    let frame = 0;
    const start = () => {
      if (root.matches(".home-positioning, .home-is-loading")) return;
      observer.disconnect();
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setReady(!forced.matches));
      });
    };
    const observer = new MutationObserver(start);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    forced.addEventListener("change", start);
    start();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      forced.removeEventListener("change", start);
    };
  }, []);
  return ready;
}
