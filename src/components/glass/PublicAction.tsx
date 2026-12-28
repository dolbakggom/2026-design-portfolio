import { GlassButton } from "../liquid-glass/glass-button";
import { GlassLayer } from "../liquid-glass/glass-layer";

type ActionProps =
  | { kind: "email" | "phone" | "link"; label: string; href: string }
  | { kind: "back" | "featured" | "previous" | "next" };

export default function PublicAction(props: ActionProps) {
  const { kind } = props;
  if (kind === "back") {
    return (
      <GlassButton className="glass-action work-back-link" size="lg" surface="liquid"
        aria-label="작업물 목록으로 돌아가기" data-history-back="">
        <span aria-hidden="true">←</span>
      </GlassButton>
    );
  }
  if ("href" in props) {
    return (
      <GlassButton asChild size="lg" surface="hybrid" material="tinted" className="glass-action contact-link">
        <a href={props.href}>
          {kind !== "link" && (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
              <path d={kind === "email" ? "M3 5h18v14H3zM3 5l9 7 9-7" : "M6.5 4.5 9 4l2 5-1.5 1.2a11 11 0 0 0 4.3 4.3L15 13l5 2-.5 2.5c-.2 1-1.2 1.7-2.3 1.5C10.7 18 6 13.3 5 6.8c-.2-1.1.5-2.1 1.5-2.3Z"} />
            </svg>
          )}
          {props.label}
          {kind === "link" && <span aria-hidden="true">↗</span>}
        </a>
      </GlassButton>
    );
  }
  // These pills sit inside existing full-panel links. Keep a single focus target.
  return (
    <span data-glass-host="" className={kind === "featured" ? "glass-action featured-more" : "glass-action work-project-navigation-direction"}>
      <GlassLayer surface="liquid" blur={10} tint={0.72} pull={false} />
      {kind === "featured" && <>더 알아보기 <span aria-hidden="true">↗</span></>}
      {kind === "previous" && <><span className="work-project-navigation-arrow is-previous" aria-hidden="true">←</span> Previous</>}
      {kind === "next" && <>Next <span className="work-project-navigation-arrow is-next" aria-hidden="true">→</span></>}
    </span>
  );
}
