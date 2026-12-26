import { useEffect, useRef, useState } from "react";
import { kx } from "@thock/ui/kit/primitives";
import { ArtifactFrame } from "./ArtifactFrame";

/** The page is laid out this wide, then drawn small. */
const PAGE_WIDTH = 1120;

/** A small picture of a page, or of one of its saved versions: no scripts,
 *  and loaded only once it is on screen. */
export function PageThumb({ path, version, width, height, className }: {
  path: string;
  version?: number;
  width: number;
  height: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [seen]);
  const scale = width / PAGE_WIDTH;
  return (
    <span ref={ref} aria-hidden style={{ width, height }} className={kx("relative block shrink-0 overflow-hidden bg-hover", className)}>
      {seen && (
        <span className="absolute top-0 left-0 flex" style={{ width: PAGE_WIDTH, height: height / scale, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
          <ArtifactFrame path={path} version={version} title="" reloadKey={0} scripts={false} decorative />
        </span>
      )}
    </span>
  );
}
