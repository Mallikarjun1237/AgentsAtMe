import { useEffect, type RefObject } from "react";

function isNestedScrollable(target: EventTarget | null, root: HTMLElement): boolean {
  let node = target as HTMLElement | null;
  while (node && node !== root) {
    if (
      node.classList?.contains("react-flow") ||
      node.tagName === "TEXTAREA" ||
      node.getAttribute("role") === "dialog"
    ) {
      return true;
    }
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight + 2
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Provides noticeable Lenis-style inertia/momentum wheel scrolling plus a
 * soft elastic rubber-band overscroll bounce at the top/bottom bounds.
 */
export function useSmoothMomentumScroll(
  scrollContainerRef: RefObject<HTMLElement | null>,
  innerContentRef: RefObject<HTMLElement | null>,
  enabled = true
) {
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!enabled || !container) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let targetScroll = container.scrollTop;
    let currentScroll = container.scrollTop;
    let overscrollY = 0;
    let overscrollVel = 0;
    let rafId: number | null = null;
    let wheelIdleTimer: number | null = null;
    let isWheelDriven = false;

    function applyVisualTransform(offset: number) {
      const inner = innerContentRef.current;
      if (!inner) return;
      inner.style.transform =
        Math.abs(offset) > 0.15 ? `translate3d(0, ${offset.toFixed(2)}px, 0)` : "";
    }

    function step() {
      const el = scrollContainerRef.current;
      if (!el) {
        rafId = null;
        return;
      }

      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (targetScroll < 0) targetScroll = 0;
      if (targetScroll > maxScroll) targetScroll = maxScroll;

      // Smooth exponential glide so mouse wheel coasts naturally after release
      const diff = targetScroll - currentScroll;
      currentScroll += diff * 0.095;
      if (Math.abs(diff) < 0.2) {
        currentScroll = targetScroll;
      }
      el.scrollTop = currentScroll;

      // Gentle springy overscroll rebound at top/bottom bounds (similar to image viewer bounce)
      overscrollVel += -overscrollY * 0.11;
      overscrollVel *= 0.8;
      overscrollY += overscrollVel;
      if (Math.abs(overscrollY) < 0.15 && Math.abs(overscrollVel) < 0.15) {
        overscrollY = 0;
        overscrollVel = 0;
      }
      applyVisualTransform(overscrollY);

      if (
        Math.abs(targetScroll - currentScroll) >= 0.2 ||
        Math.abs(overscrollY) > 0.15 ||
        Math.abs(overscrollVel) > 0.15
      ) {
        rafId = window.requestAnimationFrame(step);
      } else {
        rafId = null;
        isWheelDriven = false;
      }
    }

    function ensureAnimating() {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(step);
      }
    }

    function onWheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) return;
      const el = scrollContainerRef.current;
      if (!el) return;
      if (isNestedScrollable(e.target, el)) return;

      e.preventDefault();
      if (!isWheelDriven) {
        currentScroll = el.scrollTop;
        targetScroll = el.scrollTop;
        isWheelDriven = true;
      }

      const multiplier = e.deltaMode === 1 ? 34 : e.deltaMode === 2 ? el.clientHeight : 1;
      const delta = e.deltaY * multiplier * 1.28;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const nextTarget = targetScroll + delta;

      if (nextTarget < 0) {
        targetScroll = 0;
        const push = Math.min(28, Math.abs(nextTarget) * 0.28);
        overscrollY = Math.min(42, overscrollY + push * 0.65);
      } else if (nextTarget > maxScroll) {
        targetScroll = maxScroll;
        const push = Math.min(28, (nextTarget - maxScroll) * 0.28);
        overscrollY = Math.max(-42, overscrollY - push * 0.65);
      } else {
        targetScroll = nextTarget;
      }

      if (wheelIdleTimer !== null) window.clearTimeout(wheelIdleTimer);
      wheelIdleTimer = window.setTimeout(() => {
        isWheelDriven = false;
      }, 420);

      ensureAnimating();
    }

    function onNativeScroll() {
      if (!isWheelDriven && scrollContainerRef.current) {
        currentScroll = scrollContainerRef.current.scrollTop;
        targetScroll = scrollContainerRef.current.scrollTop;
      }
    }

    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("scroll", onNativeScroll, { passive: true });
    return () => {
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("scroll", onNativeScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (wheelIdleTimer !== null) window.clearTimeout(wheelIdleTimer);
      applyVisualTransform(0);
    };
  }, [scrollContainerRef, innerContentRef, enabled]);
}
