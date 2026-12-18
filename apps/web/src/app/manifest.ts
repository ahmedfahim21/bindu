/** Launch the authenticated bot list in its own window, with a stable install identity. */
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Bindu",
    short_name: "Bindu",
    description: "Your personal assistant that keeps working.",
    start_url: "/bots",
    scope: "/",
    display: "standalone",
    background_color: "#fffaf0",
    theme_color: "#fffaf0",
    icons: [
      { src: "/bindu-192.png", sizes: "192x192", type: "image/png" },
      { src: "/bindu-512.png", sizes: "512x512", type: "image/png" },
      { src: "/bindu-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
