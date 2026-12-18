import { useEffect, useState } from "react";
import { sampleBanner, type Palette } from "../../domain/bookingColors";

export function useBannerColors(url?: string, saved?: Palette) {
  const [result, setResult] = useState<{ url: string; colors?: Palette }>();
  useEffect(() => {
    if (!url || saved) return;
    let active = true;
    const image = new Image();
    image.crossOrigin = "anonymous";
    const finish = (colors?: Palette) => {
      if (active) {
        setResult({ url, colors });
        active = false;
      }
    };
    image.onerror = () => finish();
    image.onload = () => {
      if (!active) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 96;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish();
        ctx.drawImage(image, 0, 0, 96, 64);
        finish(sampleBanner(ctx.getImageData(0, 0, 96, 64).data));
      } catch {
        finish();
      }
    };
    const timeout = window.setTimeout(() => finish(), 10000);
    image.src = url;
    return () => {
      window.clearTimeout(timeout);
      active = false;
      image.onerror = null;
      image.onload = null;
    };
  }, [url, saved]);
  const colors = saved ?? (result?.url === url ? result?.colors : undefined);
  return { colors, loading: !!url && !saved && result?.url !== url };
}
