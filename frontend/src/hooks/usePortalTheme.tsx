import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

interface SunBurstState {
  key: number;
  x: number;
  y: number;
  size: number;
  toDark: boolean;
}

export function usePortalTheme() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("agentsatme_theme") === "dark";
  });
  const [sunBurst, setSunBurst] = useState<SunBurstState | null>(null);
  const themeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  function toggleThemeWithSunRays(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    const nextDark = !isDark;
    const rect =
      themeBtnRef.current?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxRadius = Math.hypot(
      Math.max(cx, window.innerWidth - cx),
      Math.max(cy, window.innerHeight - cy)
    );

    const commitTheme = () => {
      document.documentElement.classList.toggle("dark", nextDark);
      localStorage.setItem("agentsatme_theme", nextDark ? "dark" : "light");
      setIsDark(nextDark);
    };

    const burstSize = Math.ceil(maxRadius * 2.15);
    setSunBurst({ key: Date.now(), x: cx, y: cy, size: burstSize, toDark: nextDark });
    setTimeout(() => setSunBurst(null), 700);

    const docAny = document as any;
    if (typeof docAny.startViewTransition === "function") {
      const transition = docAny.startViewTransition(() => {
        flushSync(commitTheme);
      });
      transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${cx}px ${cy}px)`,
                `circle(${maxRadius}px at ${cx}px ${cy}px)`,
              ],
            },
            {
              duration: 620,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              pseudoElement: "::view-transition-new(root)",
            }
          );
        })
        .catch(() => {});
    } else {
      commitTheme();
    }
  }

  return { isDark, sunBurst, themeBtnRef, toggleThemeWithSunRays };
}

export function SunRayBurstOverlay({ sunBurst }: { sunBurst: SunBurstState | null }) {
  if (!sunBurst) return null;
  return (
    <div
      key={sunBurst.key}
      aria-hidden="true"
      className="sun-ray-corona fixed pointer-events-none z-[120] rounded-full"
      style={{
        left: sunBurst.x,
        top: sunBurst.y,
        width: sunBurst.size,
        height: sunBurst.size,
        background: sunBurst.toDark
          ? "repeating-conic-gradient(from 0deg, rgba(255, 255, 255, 0.14) 0deg 10deg, transparent 10deg 24deg)"
          : "repeating-conic-gradient(from 0deg, rgba(255, 168, 76, 0.24) 0deg 10deg, transparent 10deg 24deg)",
        maskImage: "radial-gradient(circle, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.45) 45%, transparent 72%)",
        WebkitMaskImage:
          "radial-gradient(circle, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.45) 45%, transparent 72%)",
      }}
    />
  );
}
