import { useEffect, useRef } from "react";

interface Props {
  isDark: boolean;
  accentHex?: string;
  gap?: number;
  radius?: number;
  className?: string;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r)) return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r)) return [r, g, b];
  }
  return [124, 58, 237];
}

export function DotGlowField({
  isDark,
  accentHex = "#7C3AED",
  gap = 22,
  radius = 165,
  className = "",
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const darkRef = useRef(isDark);
  const accentRef = useRef<[number, number, number]>(parseHexRgb(accentHex));

  useEffect(() => {
    darkRef.current = isDark;
  }, [isDark]);

  useEffect(() => {
    accentRef.current = parseHexRgb(accentHex);
  }, [accentHex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const pointer = {
      x: -9999,
      y: -9999,
      intensity: 0,
      inside: false,
    };

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer =
      typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    function resizeCanvas() {
      if (!canvas || !canvas.parentElement) return;
      const rect = canvas.parentElement.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    function onPointerMove(e: PointerEvent) {
      if (!canvas || reduceMotion || !finePointer) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x >= -radius && x <= rect.width + radius && y >= -radius && y <= rect.height + radius) {
        pointer.x = x;
        pointer.y = y;
        pointer.inside = true;
      } else {
        pointer.inside = false;
      }
    }

    function onPointerLeave() {
      pointer.inside = false;
    }

    resizeCanvas();
    let resizeRaf = 0;
    const ro = new ResizeObserver(() => {
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      resizeRaf = window.requestAnimationFrame(resizeCanvas);
    });
    if (canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("mouseleave", onPointerLeave);

    function drawFrame() {
      if (!ctx) return;

      if (pointer.inside) {
        pointer.intensity = Math.min(1, pointer.intensity + 0.16);
      } else {
        pointer.intensity *= 0.91;
        if (pointer.intensity < 0.01) pointer.intensity = 0;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const dark = darkRef.current;
      const [ar, ag, ab] = accentRef.current;
      const baseRgb: [number, number, number] = dark ? [244, 244, 246] : [24, 20, 31];
      const baseAlpha = dark ? 0.085 : 0.105;

      // Subtle atmospheric bloom around the cursor beneath enlarged dots
      if (pointer.intensity > 0.01) {
        const bloom = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          0,
          pointer.x,
          pointer.y,
          radius
        );
        const coreAlpha = (dark ? 0.13 : 0.085) * pointer.intensity;
        const midAlpha = (dark ? 0.05 : 0.035) * pointer.intensity;
        bloom.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, ${coreAlpha})`);
        bloom.addColorStop(0.45, `rgba(${ar}, ${ag}, ${ab}, ${midAlpha})`);
        bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = bloom;
        ctx.fillRect(
          pointer.x - radius,
          pointer.y - radius,
          radius * 2,
          radius * 2
        );
      }

      const start = gap / 2;
      for (let y = start; y < height; y += gap) {
        for (let x = start; x < width; x += gap) {
          let falloff = 0;
          if (pointer.intensity > 0.01) {
            const dx = x - pointer.x;
            const dy = y - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < radius * radius) {
              const dist = Math.sqrt(distSq);
              const t = 1 - dist / radius;
              falloff = t * t * (3 - 2 * t) * pointer.intensity;
            }
          }

          if (falloff <= 0.005) {
            ctx.fillStyle = `rgba(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}, ${baseAlpha})`;
            ctx.beginPath();
            ctx.arc(x, y, 1.0, 0, Math.PI * 2);
            ctx.fill();
          } else {
            const rDot = 1.0 + 1.85 * falloff;
            const mixAccent = dark ? falloff * 0.52 : falloff * 0.85;
            const cr = Math.round(baseRgb[0] + (ar - baseRgb[0]) * mixAccent);
            const cg = Math.round(baseRgb[1] + (ag - baseRgb[1]) * mixAccent);
            const cb = Math.round(baseRgb[2] + (ab - baseRgb[2]) * mixAccent);
            const alpha = baseAlpha + (dark ? 0.72 : 0.64) * falloff;
            ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(x, y, rDot, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      rafId = window.requestAnimationFrame(drawFrame);
    }

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      ro.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("mouseleave", onPointerLeave);
    };
  }, [gap, radius]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 ${className}`}
    />
  );
}
