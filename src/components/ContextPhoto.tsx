import { useState, type ComponentPropsWithoutRef } from "react";

type Props = Omit<ComponentPropsWithoutRef<"img">, "onError" | "src"> & {
  src: string;
  position?: { x: number; y: number };
};

export function ContextPhoto({
  src,
  alt = "",
  position,
  style,
  ...image
}: Props) {
  const [failedSource, setFailedSource] = useState<string>();
  if (failedSource === src) return null;
  return (
    <img
      {...image}
      alt={alt}
      src={src}
      style={
        position
          ? { ...style, objectPosition: position.x + "% " + position.y + "%" }
          : style
      }
      onError={() => setFailedSource(src)}
    />
  );
}
