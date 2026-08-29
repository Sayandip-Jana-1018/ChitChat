"use client";

import { useEffect, useRef, useState, useCallback } from "react";

const TOTAL_FRAMES = 361;
const PAD_LENGTH = 4;
const FRAME_PREFIX = "/background/frame_";
const FRAME_EXT = ".webp";

function getFrameUrl(index: number): string {
  const padded = String(index).padStart(PAD_LENGTH, "0");
  return `${FRAME_PREFIX}${padded}${FRAME_EXT}`;
}

export function ScrollBackground({
  className = "",
  opacity = 1,
  paused = false,
}: {
  className?: string;
  opacity?: number;
  paused?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<(HTMLImageElement | null)[]>(new Array(TOTAL_FRAMES + 1).fill(null));
  const loadedRef = useRef<boolean[]>(new Array(TOTAL_FRAMES + 1).fill(false));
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

    // Find the closest available loaded frame if the requested one is still loading
    let imgToDraw: HTMLImageElement | null = null;
    if (loadedRef.current[frameIndex] && imagesRef.current[frameIndex]?.complete) {
      imgToDraw = imagesRef.current[frameIndex];
    } else {
      // Look outward for the closest loaded frame
      for (let offset = 1; offset < TOTAL_FRAMES; offset++) {
        const left = frameIndex - offset;
        const right = frameIndex + offset;
        if (left >= 1 && loadedRef.current[left] && imagesRef.current[left]?.complete) {
          imgToDraw = imagesRef.current[left];
          break;
        }
        if (right <= TOTAL_FRAMES && loadedRef.current[right] && imagesRef.current[right]?.complete) {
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
    lastDrawnFrameRef.current = frameIndex;
  }, []);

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

  // Preload frames progressively (milestones first, then all remaining)
  useEffect(() => {
    let cancelled = false;

    // 1. Instantly load the first frame for immediate display
    const firstImg = new Image();
    firstImg.src = getFrameUrl(1);
    firstImg.onload = () => {
      if (cancelled) return;
      imagesRef.current[1] = firstImg;
      loadedRef.current[1] = true;
      setInitialLoaded(true);
      renderFrame(1);
    };

    // 2. Load milestone keyframes every 10 frames for fast scrub responsiveness
    const milestoneSteps: number[] = [];
    for (let i = 10; i <= TOTAL_FRAMES; i += 10) {
      milestoneSteps.push(i);
    }

    const loadMilestones = async () => {
      for (const frameIdx of milestoneSteps) {
        if (cancelled) return;
        if (!imagesRef.current[frameIdx]) {
          const img = new Image();
          img.src = getFrameUrl(frameIdx);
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
        if (cancelled || currentIndex > TOTAL_FRAMES) return;

        const limit = Math.min(currentIndex + batchSize, TOTAL_FRAMES + 1);
        for (let i = currentIndex; i < limit; i++) {
          if (!imagesRef.current[i]) {
            const img = new Image();
            img.src = getFrameUrl(i);
            const idx = i;
            img.onload = () => {
              if (cancelled) return;
              imagesRef.current[idx] = img;
              loadedRef.current[idx] = true;
            };
          }
        }
        currentIndex = limit;
        if (currentIndex <= TOTAL_FRAMES && !cancelled) {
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
  }, [renderFrame]);

  // Track scroll, mouse wheel, trackpad, and touch events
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
        targetFrameRef.current = 1 + clamped * (TOTAL_FRAMES - 1);
      }
    };

    // Wheel listener: works on single-screen views (like Welcome page) as well as scrollable pages
    const handleWheel = (e: WheelEvent) => {
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 24;
      else if (e.deltaMode === 2) delta *= window.innerHeight;

      // ~3 frames per standard scroll notch
      const frameDelta = (delta / 100) * 3.4;

      const progress = getScrollProgress();
      if (progress === null) {
        // Unbounded continuous rotation / scrubbing on non-scrollable views
        targetFrameRef.current = ((targetFrameRef.current - 1 + frameDelta) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES + 1;
      } else {
        // Natural scroll is handled by scroll listener, but add fine scrub responsiveness
        targetFrameRef.current = Math.max(1, Math.min(TOTAL_FRAMES, targetFrameRef.current + frameDelta));
      }
    };

    // Touch swipe listener for mobile / touchscreens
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

        const frameDelta = deltaY * 0.45;
        const progress = getScrollProgress();
        if (progress === null) {
          targetFrameRef.current = ((targetFrameRef.current - 1 + frameDelta) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES + 1;
        }
      }
    };

    // Keydown navigation (ArrowUp / ArrowDown / PageUp / PageDown / Space)
    const handleKeyDown = (e: KeyboardEvent) => {
      if (["ArrowDown", "PageDown", " "].includes(e.key)) {
        targetFrameRef.current = ((targetFrameRef.current - 1 + 6) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES + 1;
      } else if (["ArrowUp", "PageUp"].includes(e.key)) {
        targetFrameRef.current = ((targetFrameRef.current - 1 - 6) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES + 1;
      }
    };

    // Smooth animation render loop with sub-frame interpolation and circular shortest-path wrapping
    const tick = () => {
      let diff = targetFrameRef.current - currentFrameRef.current;

      // Handle circular shortest distance wrapping for 360 loop
      if (diff > TOTAL_FRAMES / 2) {
        diff -= TOTAL_FRAMES;
      } else if (diff < -TOTAL_FRAMES / 2) {
        diff += TOTAL_FRAMES;
      }

      if (Math.abs(diff) > 0.002) {
        currentFrameRef.current += diff * 0.18;

        // Keep within 1..TOTAL_FRAMES
        currentFrameRef.current = ((currentFrameRef.current - 1) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES + 1;

        const frameToDraw = Math.max(1, Math.min(TOTAL_FRAMES, Math.round(currentFrameRef.current)));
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
  }, [paused, renderFrame]);

  return (
    <div
      className={`fixed inset-0 -z-10 pointer-events-none overflow-hidden transition-opacity duration-700 ${className}`}
      style={{ opacity }}
      aria-hidden="true"
    >
      {/* 4K Canvas Output */}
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
