import { GlassButton, type GlassButtonProps } from "../liquid-glass/glass-button";

export function AdminAction({ className = "", ...props }: GlassButtonProps) {
  return (
    <GlassButton {...props} surface="hybrid" material="tinted" size="md"
      tempo="quick" pull={false} className={`glass-action ${className}`} />
  );
}
