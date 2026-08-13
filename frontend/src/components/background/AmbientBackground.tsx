"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const MoltenMetal = dynamic(() => import("./MoltenMetal"), { ssr: false });

export type AmbientTier = "showpiece" | "ambient" | "static";

export function AmbientBackground({ tier, className = "" }: { tier: AmbientTier; className?: string }) {
  const [staticOnly, setStaticOnly] = useState(tier === "static");
  const [moltenColors, setMoltenColors] = useState({ primary: "#5227FF", glow: "#FF9FFC", light: "#FFF7FF" });

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const lowEnd = (navigator.hardwareConcurrency ?? 8) <= 4 || (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 2;
    const update = () => setStaticOnly(tier === "static" || query.matches || lowEnd || document.documentElement.dataset.reduceMotion === "true");
    update();
    query.addEventListener("change", update);
    window.addEventListener("vellum:motionchange", update);
    return () => { query.removeEventListener("change", update); window.removeEventListener("vellum:motionchange", update); };
  }, [tier]);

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
  return (
    <div className={`vellum-backdrop fixed inset-0 -z-10 overflow-hidden ${className}`} aria-hidden="true">
      {!staticOnly && (
        <MoltenMetal
          color1={moltenColors.primary}
          color2={moltenColors.glow}
          color3={moltenColors.light}
          colorMode="molten"
          speed={quiet ? 0.04 : 0.4}
          detail={quiet ? 2 : 4}
          scale={quiet ? 4.8 : 4.1}
          glow={quiet ? 0.92 : 1.6}
          coreSize={quiet ? 0.06 : 0.1}
          swirl={quiet ? 0.7 : 1.5}
          fold={quiet ? -0.12 : -0.25}
          blackPoint={quiet ? 0.18 : 0.1}
          brightness={quiet ? 0.96 : 1.3}
          grain={false}
          opacity={quiet ? 0.42 : 1}
          dprCap={quiet ? 1 : 1.5}
          fpsCap={quiet ? 24 : 40}
          paused={false}
        />
      )}
    </div>
  );
}
