import { useGlassReady } from "./useGlassReady";
import { useEffect, useRef, useState } from "react";
import { GlassLayer } from "../liquid-glass/glass-layer";
import { GlassLens } from "../liquid-glass/glass-lens";
import { getRovingTabIndex } from "../../lib/keyboard-navigation";
import { filterGallery } from "../../scripts/home/home-work";

const categories = ["ALL", "UI/UX", "BI/BX"];
const filterId = (category: string) => "work-filter-" + category.toLowerCase().replace("/", "-");

export default function WorkFilter() {
  const ready = useGlassReady();
  const [selected, setSelected] = useState("ALL");
  const motion = useRef<typeof import("gsap").default | null>(null);
  useEffect(() => {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void import("gsap").then(({ default: gsap }) => { motion.current = gsap; });
    }
  }, []);
  return (
    <div className="category-filter" role="tablist" aria-label="Work category" aria-orientation="horizontal" data-glass-host="">
      <GlassLayer disabled={!ready} surface="hybrid" swell={false} material="tinted" />
      <GlassLens disabled={!ready} surface="hybrid" value={selected} />
      {categories.map((category, index) => {
        const active = selected === category;
        return (
          <button type="button" role="tab" key={category} id={filterId(category)} data-filter={category}
            aria-selected={active} aria-controls="work-gallery-grid" tabIndex={active ? 0 : -1}
            onClick={() => {
              if (active) return;
              setSelected(category);
              filterGallery(category, filterId(category), motion.current);
            }}
            onKeyDown={(event) => {
              const next = getRovingTabIndex(index, event.key, categories.length);
              if (next === null) return;
              event.preventDefault();
              const target = document.getElementById(filterId(categories[next]));
              target?.focus();
              target?.click();
            }}>
            {active && <span data-glass-highlight="" />}
            <span className="filter-label">{category}</span>
          </button>
        );
      })}
    </div>
  );
}
