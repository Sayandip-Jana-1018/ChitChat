"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { getStoredBackgroundMode, type BackgroundMode } from "@/lib/theme";

const MoltenMetal = dynamic(() => import("./MoltenMetal"), { ssr: false });
const ScrollBackground = dynamic(() => import("./ScrollBackground"), { ssr: false });

export type AmbientTier = "showpiece" | "ambient" | "static";

export function AmbientBackground({ tier, className = "" }: { tier: AmbientTier; className?: string }) {
  const [staticOnly, setStaticOnly] = useState(tier === "static");
  const [pulse, setPulse] = useState(false);
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>("metal");
  const [moltenColors, setMoltenColors] = useState({ primary: "#5227FF", glow: "#FF9FFC", light: "#FFF7FF" });

  useEffect(() => {
    // Read stored background mode after hydration
    setBackgroundMode(getStoredBackgroundMode());

    const onBackgroundChange = (event: Event) => {
      const customEvent = event as CustomEvent<{ mode?: BackgroundMode }>;
      const mode = customEvent.detail?.mode ?? getStoredBackgroundMode();
      setBackgroundMode(mode);
    };

    window.addEventListener("vellum:backgroundchange", onBackgroundChange);
    return () => window.removeEventListener("vellum:backgroundchange", onBackgroundChange);
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const lowEnd = (navigator.hardwareConcurrency ?? 8) <= 4 || (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 2;
    // Publish the device class for the CSS layer: [data-perf="low"] in globals.css
    // drops backdrop blur to near-zero on weak GPUs, independently of whether the
    // shader runs, because stacked backdrop-filter is the real cost on those.
    document.documentElement.dataset.perf = lowEnd ? "low" : "high";
    const update = () => setStaticOnly(tier === "static" || query.matches || lowEnd || document.documentElement.dataset.reduceMotion === "true");
    update();
    query.addEventListener("change", update);
    window.addEventListener("vellum:motionchange", update);
    return () => { query.removeEventListener("change", update); window.removeEventListener("vellum:motionchange", update); };
  }, [tier]);

  useEffect(() => {
    // A brief brightening of the field when a message is sent, so the app visibly
    // answers the action. A single step up then settle (not a per-frame ramp), so
    // the shader's colour uniforms are not recomputed on every frame.
    let timer: number | undefined;
    const onPulse = () => {
      setPulse(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPulse(false), 620);
    };
    window.addEventListener("vellum:pulse", onPulse);
    return () => { window.removeEventListener("vellum:pulse", onPulse); window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    function syncMoltenColors() {
      const styles = getComputedStyle(document.documentElement);
      setMoltenColors({
        primary: styles.getPropertyValue("--molten-color-1").trim(),
        glow: styles.getPropertyValue("--molten-color-2").trim(),
        light: styles.getPropertyValue("--molten-color-3").trim(),
      });
    }
    syncMoltenColors();
    window.addEventListener("vellum:accentchange", syncMoltenColors);
    return () => window.removeEventListener("vellum:accentchange", syncMoltenColors);
  }, []);

  const quiet = tier === "ambient";
  const glowBase = quiet ? 0.92 : 1.6;
  const brightnessBase = quiet ? 0.96 : 1.3;

  const isVideoBg =
    backgroundMode === "world" ||
    backgroundMode === "chocolate" ||
    backgroundMode === "headphone" ||
    (backgroundMode as string) === "scroll";

  const videoVariant =
    backgroundMode === "chocolate"
      ? "chocolate"
      : backgroundMode === "headphone"
      ? "headphone"
      : "world";

  return (
    <div className={`vellum-backdrop fixed inset-0 -z-10 overflow-hidden ${className}`} aria-hidden="true">
      {!staticOnly && (
        <>
          {/* 1. Molten Metal WebGL Shader Layer */}
          <div
            className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
              backgroundMode === "metal" ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
          >
            <MoltenMetal
              color1={moltenColors.primary}
              color2={moltenColors.glow}
              color3={moltenColors.light}
              colorMode="molten"
              speed={quiet ? 0.04 : 0.4}
              detail={quiet ? 2 : 4}
              scale={quiet ? 4.8 : 4.1}
              glow={pulse ? glowBase * 1.24 : glowBase}
              coreSize={quiet ? 0.06 : 0.1}
              swirl={quiet ? 0.7 : 1.5}
              fold={quiet ? -0.12 : -0.25}
              blackPoint={quiet ? 0.18 : 0.1}
              brightness={pulse ? brightnessBase * 1.12 : brightnessBase}
              grain={false}
              opacity={quiet ? 0.42 : 1}
              dprCap={quiet ? 1 : 1.5}
              fpsCap={quiet ? 24 : 40}
              paused={backgroundMode !== "metal"}
            />
          </div>

          {/* 2. 4K Cinematic Scroll Scrubber Layer */}
          <div
            className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
              isVideoBg ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
          >
            <ScrollBackground
              variant={videoVariant}
              opacity={quiet ? 0.55 : 1}
              paused={!isVideoBg}
            />
          </div>
        </>
      )}
    </div>
  );
}

export default AmbientBackground;
