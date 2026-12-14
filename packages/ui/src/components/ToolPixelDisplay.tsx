import { useEffect, useRef } from "react";
import { decodeToolBytes, type ToolPixelFrame } from "@mamep2026/plugin-api/host";

/** Render validated plugin pixels without exposing DOM or device handles to the plugin. */
export function ToolPixelDisplay({
  width,
  height,
  title,
  frame,
  scale,
}: {
  width: number;
  height: number;
  title: string;
  frame: ToolPixelFrame | undefined;
  scale?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!frame || frame.width !== width || frame.height !== height) return;
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const pixels = decodeToolBytes(frame.data);
    const image = context.createImageData(width, height);
    const wide = frame.format === "rgb565rle";
    let remaining = 0;
    let offset = 0;
    let packed = 0;
    for (let pixelIndex = 0; pixelIndex < width * height; pixelIndex++) {
      if (wide && remaining === 0) {
        remaining = (pixels[offset] ?? 0) | ((pixels[offset + 1] ?? 0) << 8);
        packed = (pixels[offset + 2] ?? 0) | ((pixels[offset + 3] ?? 0) << 8);
        offset += 4;
      }
      const value = wide ? packed : (pixels[pixelIndex] ?? 0);
      remaining--;
      image.data[pixelIndex * 4] = Math.round(
        ((value >>> (wide ? 11 : 5)) * 255) / (wide ? 31 : 7),
      );
      image.data[pixelIndex * 4 + 1] = Math.round(
        (((value >>> (wide ? 5 : 2)) & (wide ? 63 : 7)) * 255) /
          (wide ? 63 : 7),
      );
      image.data[pixelIndex * 4 + 2] = Math.round(
        ((value & (wide ? 31 : 3)) * 255) / (wide ? 31 : 3),
      );
      image.data[pixelIndex * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }, [frame, width, height]);
  return (
    <canvas
      ref={canvas}
      width={width}
      height={height}
      role="img"
      aria-label={title}
      className="plugin-tool__pixel-display"
      style={
        scale === undefined
          ? undefined
          : { width: width * scale, height: height * scale, maxWidth: "none" }
      }
    />
  );
}
