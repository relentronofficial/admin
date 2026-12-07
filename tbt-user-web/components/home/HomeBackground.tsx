"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";

/**
 * The /login page background (the page /mentorship sends signed-out members to):
 * the admin-set login photo(s), a slideshow when there are 2+, with the same dark
 * and red overlays. Fixed behind the /home page so it stays put while scrolling.
 */
export function HomeBackground() {
  const { config } = useSiteConfig();
  const imgs = config?.loginBgImages;
  const slides: string[] = Array.isArray(imgs) && imgs.length >= 2 ? imgs : [];
  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    if (slides.length < 2) return;
    const id = setInterval(() => setSlideIdx((i) => (i + 1) % slides.length), 5000);
    return () => clearInterval(id);
  }, [slides.length]);

  return (
    <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden pointer-events-none bg-black">
      <div className="absolute inset-0 z-0">
        {slides.length >= 2 ? (
          slides.map((src, i) => (
            <Image
              key={src}
              src={src}
              alt=""
              fill
              className="object-cover"
              priority={i === 0}
              quality={90}
              style={{
                opacity: i === slideIdx ? 1 : 0,
                transition: "opacity 1.2s ease-in-out",
                zIndex: i === slideIdx ? 1 : 0,
              }}
            />
          ))
        ) : (
          <>
            <Image
              src={config?.loginBgUrl ?? "/loginfinal.png"}
              alt=""
              fill
              className="object-cover hidden md:block"
              priority
              quality={90}
            />
            <Image
              src={config?.loginBgMobileUrl ?? config?.loginBgUrl ?? "/loginfinal.png"}
              alt=""
              fill
              className="object-cover md:hidden"
              priority
              quality={90}
            />
          </>
        )}
      </div>
      <div className="absolute inset-0 z-10 bg-gradient-to-b from-black/70 via-black/30 to-black/80" />
      <div className="absolute inset-0 z-10 bg-gradient-to-r from-black/50 via-transparent to-black/50" />
      <div
        className="absolute inset-0 z-10 opacity-20"
        style={{ background: "radial-gradient(ellipse at center, transparent 40%, rgba(180,0,0,0.4) 100%)" }}
      />
    </div>
  );
}
