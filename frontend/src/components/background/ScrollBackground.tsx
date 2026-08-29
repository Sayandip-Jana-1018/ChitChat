"use client";

import { useEffect, useRef, useState, useCallback } from "react";

export type ScrollBackgroundVariant = "world" | "chocolate" | "headphone";

interface VariantConfig {
  totalFrames: number;
  prefix: string;
  ext: string;
}

const VARIANT_CONFIGS: Record<ScrollBackgroundVariant, VariantConfig> = {
  world: {
    totalFrames: 361,
    prefix: "/background/world/frame_",
    ext: ".webp",
  },
  chocolate: {
    totalFrames: 361,
    prefix: "/background/chocolate/frame_",
    ext: ".webp",
  },
  headphone: {
    totalFrames: 145,
    prefix: "/background/headphone/frame_",
    ext: ".webp",
  },
};

function getFrameUrl(variant: ScrollBackgroundVariant, index: number): string {
  const config = VARIANT_CONFIGS[variant] || VARIANT_CONFIGS.world;
  const padded = String(index).padStart(4, "0");
  return `${config.prefix}${padded}${config.ext}`;
}

export function ScrollBackground({
  variant = "world",
  className = "",
  opacity = 1,
  paused = false,
}: {
  variant?: ScrollBackgroundVariant;
  className?: string;
  opacity?: number;
  paused?: boolean;
}) {
  const activeConfig = VARIANT_CONFIGS[variant] || VARIANT_CONFIGS.world;
  const totalFrames = activeConfig.totalFrames;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<(HTMLImageElement | null)[]>([]);
  const loadedRef = useRef<boolean[]>([]);
  const currentFrameRef = useRef<number>(1);
  const targetFrameRef = useRef<number>(1);
  const rafIdRef = useRef<number | null>(null);
  const lastDrawnFrameRef = useRef<number>(-1);
  const [, setInitialLoaded] = useState(false);

  // Paint a specific frame onto the canvas with cover sizing
  const renderFrame = useCallback((frameIndex: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const clampedIndex = Math.max(1, Math.min(totalFrames, frameIndex));

    // Find the closest available loaded frame if the requested one is still loading
    let imgToDraw: HTMLImageElement | null = null;
    if (loadedRef.current[clampedIndex] && imagesRef.current[clampedIndex]?.complete) {
      imgToDraw = imagesRef.current[clampedIndex];
    } else {
      // Look outward for the closest loaded frame
      for (let offset = 1; offset < totalFrames; offset++) {
        const left = clampedIndex - offset;
        const right = clampedIndex + offset;
        if (left >= 1 && loadedRef.current[left] && imagesRef.current[left]?.complete) {
          imgToDraw = imagesRef.current[left];
          break;
        }
        if (right <= totalFrames && loadedRef.current[right] && imagesRef.current[right]?.complete) {
          imgToDraw = imagesRef.current[right];
          break;
        }
      }
    }

    if (!imgToDraw || !imgToDraw.naturalWidth) return;

    const cw = canvas.width;
    const ch = canvas.height;
    const iw = imgToDraw.naturalWidth;
    const ih = imgToDraw.naturalHeight;

    // Object-fit: cover logic
    const canvasAspect = cw / ch;
    const imgAspect = iw / ih;
    let dw: number, dh: number, dx: number, dy: number;

    if (canvasAspect > imgAspect) {
      dw = cw;
      dh = cw / imgAspect;
      dx = 0;
      dy = (ch - dh) / 2;
    } else {
      dw = ch * imgAspect;
      dh = ch;
      dx = (cw - dw) / 2;
      dy = 0;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(imgToDraw, dx, dy, dw, dh);
    lastDrawnFrameRef.current = clampedIndex;
  }, [totalFrames]);

  // Update canvas resolution on mount & resize
  useEffect(() => {
    const handleResize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = window.innerWidth;
      const height = window.innerHeight;

      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        renderFrame(Math.round(currentFrameRef.current));
      }
    };

    handleResize();
    window.addEventListener("resize", handleResize, { passive: true });
    return () => window.removeEventListener("resize", handleResize);
  }, [renderFrame]);

  // Preload frames progressively when variant changes
  useEffect(() => {
    let cancelled = false;

    // Reset caches for the active variant
    imagesRef.current = new Array(totalFrames + 1).fill(null);
    loadedRef.current = new Array(totalFrames + 1).fill(false);
    currentFrameRef.current = 1;
    targetFrameRef.current = 1;
    lastDrawnFrameRef.current = -1;
    setInitialLoaded(false);

    // 1. Instantly load the first frame for immediate display
    const firstImg = new Image();
    firstImg.src = getFrameUrl(variant, 1);
    firstImg.onload = () => {
      if (cancelled) return;
      imagesRef.current[1] = firstImg;
      loadedRef.current[1] = true;
      setInitialLoaded(true);
      renderFrame(1);
    };

    // 2. Load milestone keyframes every 10 frames for fast scrub responsiveness
    const milestoneSteps: number[] = [];
    for (let i = 10; i <= totalFrames; i += 10) {
      milestoneSteps.push(i);
    }

    const loadMilestones = async () => {
      for (const frameIdx of milestoneSteps) {
        if (cancelled) return;
        if (!imagesRef.current[frameIdx]) {
          const img = new Image();
          img.src = getFrameUrl(variant, frameIdx);
          img.onload = () => {
            if (cancelled) return;
            imagesRef.current[frameIdx] = img;
            loadedRef.current[frameIdx] = true;
          };
        }
      }
    };

    // 3. Load all remaining frames in small non-blocking chunks
    const loadAllFrames = async () => {
      await loadMilestones();
      if (cancelled) return;

      const batchSize = 8;
      let currentIndex = 1;

      const loadNextBatch = () => {
        if (cancelled || currentIndex > totalFrames) return;

        const limit = Math.min(currentIndex + batchSize, totalFrames + 1);
        for (let i = currentIndex; i < limit; i++) {
          if (!imagesRef.current[i]) {
            const img = new Image();
            img.src = getFrameUrl(variant, i);
            const idx = i;
            img.onload = () => {
              if (cancelled) return;
              imagesRef.current[idx] = img;
              loadedRef.current[idx] = true;
            };
          }
        }
        currentIndex = limit;
        if (currentIndex <= totalFrames && !cancelled) {
          if ("requestIdleCallback" in window) {
            (window as unknown as { requestIdleCallback: (cb: () => void) => number }).requestIdleCallback(loadNextBatch);
          } else {
            setTimeout(loadNextBatch, 16);
          }
        }
      };

      loadNextBatch();
    };

    loadAllFrames();

    return () => {
      cancelled = true;
    };
  }, [variant, totalFrames, renderFrame]);

  // Track scroll, mouse wheel, trackpad, and touch events (Strict bounded range 1..totalFrames, NO wrap)
  useEffect(() => {
    if (paused) return;

    // Check if the current page has natural scroll height
    const getScrollProgress = (): number | null => {
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight > 20) {
        return window.scrollY / docHeight;
      }

      // Check active scrollable containers (e.g., chat message feed, conversations list)
      const scrollContainers = document.querySelectorAll<HTMLElement>(
        "main.overflow-y-auto, .silent-scroll, [data-scroll-container], [role='region'], .overflow-y-auto"
      );
      let maxScrolled = 0;
      let maxScrollHeight = 0;

      scrollContainers.forEach((el) => {
        const scrollable = el.scrollHeight - el.clientHeight;
        if (scrollable > 20 && el.scrollTop > maxScrolled) {
          maxScrolled = el.scrollTop;
          maxScrollHeight = scrollable;
        }
      });

      if (maxScrollHeight > 20) {
        return maxScrolled / maxScrollHeight;
      }

      return null;
    };

    const handleScroll = () => {
      const progress = getScrollProgress();
      if (progress !== null) {
        const clamped = Math.max(0, Math.min(1, progress));
        targetFrameRef.current = 1 + clamped * (totalFrames - 1);
      }
    };

    // Wheel listener: strictly bounded from frame 1 to totalFrames (no infinite loop)
    const handleWheel = (e: WheelEvent) => {
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 24;
      else if (e.deltaMode === 2) delta *= window.innerHeight;

      // Scale frame delta proportionally
      const speed = totalFrames > 200 ? 3.4 : 1.8;
      const frameDelta = (delta / 100) * speed;

      // Strictly clamp between frame 1 and totalFrames
      targetFrameRef.current = Math.max(1, Math.min(totalFrames, targetFrameRef.current + frameDelta));
    };

    // Touch swipe listener for mobile / touchscreens (strictly bounded 1..totalFrames)
    let touchStartY = 0;
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        touchStartY = e.touches[0].clientY;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const currentY = e.touches[0].clientY;
        const deltaY = touchStartY - currentY;
        touchStartY = currentY;

        const speed = totalFrames > 200 ? 0.45 : 0.25;
        const frameDelta = deltaY * speed;
        targetFrameRef.current = Math.max(1, Math.min(totalFrames, targetFrameRef.current + frameDelta));
      }
    };

    // Keydown navigation (ArrowUp / ArrowDown / PageUp / PageDown / Space) strictly clamped
    const handleKeyDown = (e: KeyboardEvent) => {
      const step = totalFrames > 200 ? 8 : 4;
      if (["ArrowDown", "PageDown", " "].includes(e.key)) {
        targetFrameRef.current = Math.min(totalFrames, targetFrameRef.current + step);
      } else if (["ArrowUp", "PageUp"].includes(e.key)) {
        targetFrameRef.current = Math.max(1, targetFrameRef.current - step);
      }
    };

    // Linear animation render loop strictly clamped from 1 to totalFrames
    const tick = () => {
      const diff = targetFrameRef.current - currentFrameRef.current;

      if (Math.abs(diff) > 0.002) {
        currentFrameRef.current += diff * 0.18;

        // Strictly bound within 1..totalFrames (no modulo loop)
        currentFrameRef.current = Math.max(1, Math.min(totalFrames, currentFrameRef.current));

        const frameToDraw = Math.max(1, Math.min(totalFrames, Math.round(currentFrameRef.current)));
        if (frameToDraw !== lastDrawnFrameRef.current) {
          renderFrame(frameToDraw);
        }
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    handleScroll();
    rafIdRef.current = requestAnimationFrame(tick);

    window.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("scroll", handleScroll, { passive: true, capture: true });
    window.addEventListener("wheel", handleWheel, { passive: true });
    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      window.removeEventListener("scroll", handleScroll);
      document.removeEventListener("scroll", handleScroll, { capture: true });
      window.removeEventListener("wheel", handleWheel);
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [paused, totalFrames, renderFrame]);

  return (
    <div
      className={`fixed inset-0 -z-10 pointer-events-none overflow-hidden transition-opacity duration-700 ${className}`}
      style={{ opacity }}
      aria-hidden="true"
    >
      {/* Dynamic 4K Canvas Output */}
      <canvas
        ref={canvasRef}
        className="w-full h-full object-cover block filter brightness-[1.02] contrast-[1.03]"
      />

      {/* Atmospheric Liquid Glass Scrim & Ambient Theme Integration */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top,_var(--scrim)_0%,_transparent_75%)]" />
      <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(180deg,_color-mix(in_oklch,var(--background)_14%,transparent)_0%,_color-mix(in_oklch,var(--background)_32%,transparent)_100%)]" />
      <div className="absolute inset-0 pointer-events-none opacity-40 bg-[radial-gradient(circle_at_80%_20%,_color-mix(in_oklch,var(--accent)_12%,transparent),_transparent_60%)]" />
    </div>
  );
}

export default ScrollBackground;
