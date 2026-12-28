import { useGlassReady } from "./useGlassReady";
import { useEffect, useState, type CSSProperties } from "react";
import { GlassLayer } from "../liquid-glass/glass-layer";

// Liquid takes its base tone from the page root, which stays black even over
// the light gallery. Supply the section tint independently of the sampled image.
const paper = { tintColor: "#ffffff" };
const ink = { tintColor: "#222222" };
const links = [
  ["/", "Intro"], ["/about", "About"], ["/career", "Career"], ["/work", "Work"]
];

export default function Navigation({ initial }: { initial: string }) {
  const ready = useGlassReady();
  const [path, setPath] = useState(initial);
  useEffect(() => {
    const sync = () => setPath(location.pathname);
    sync();
    window.addEventListener("portfolio:route", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("portfolio:route", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  const index = Math.max(0, links.findIndex(([href]) => href === path));
  return (
    <nav className="section-nav" aria-label="포트폴리오" data-glass-host=""
      style={{ "--position": index } as CSSProperties}>
      <GlassLayer disabled={!ready} surface="liquid" floating swell={false} flash={0.25} blur={10} tint={0.68}
        optics={path === "/work" ? paper : ink}
        except=".home-loader, .gallery-filter-clone" />
      <span className="nav-marker" aria-hidden="true" />
      {links.map(([href, label], i) => (
        <a key={href} href={href} aria-current={index === i ? "location" : undefined}>{label}</a>
      ))}
    </nav>
  );
}
