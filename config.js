// ---------------------------------------------------------------------------------------------
//  "They Lied to You About Prosperity" 3D book: settings. Edit this file only; no build step.
// ---------------------------------------------------------------------------------------------
export default {
  // The "Get your copy" button. Change this one line to point somewhere else.
  buyUrl: "https://theyliedtoyou.com",
  buyLabel: "Get your copy",
  openBuyInNewTab: true,

  // Intro: "realtime" (built-in camera move), "video" (pre-rendered clip, crossfades into the live scene), or "none".
  // People with "reduce motion" switched on always skip the intro.
  intro: {
    mode: "none",
    allowSkip: true,
    // Used when mode is "video". Put the files in assets/video/. The live camera must match the clip's last frame.
    video: {
      mp4: "assets/video/intro_1080.mp4",      // H.264, 1920x1080 (or 2560x1440 as mp4Hi)
      mp4Hi: "assets/video/intro_1440.mp4",
      webm: "assets/video/intro_1080.webm",
      poster: "assets/poster.webp",
      crossfadeSeconds: 0.8,
      // camera at the clip's LAST frame, in Blender coordinates (metres, Z up), copied from the render scene.
      endCamera: { position: [0.0, -0.33, 0.42], target: [-0.02, 0.0, 0.01], lensMm: 50, sensorMm: 36 },
      // what the book shows at that frame: "contents" (open on the contents spread) or "closed"
      endBookState: "contents",
    },
  },

  // Which chapter-opening pages are shipped and clickable (1..27). Chapters not listed are shown in the
  // contents but do nothing when clicked. Only these page images exist in the bundle.
  chapters: "all",            // or e.g. [1, 2, 5, 9, 13, 15, 17, 21, 24, 27]

  // Colours of the page chrome (buttons, hint, loader). The 3D scene itself is baked from the Blender set.
  colors: {
    background: "#0b0806",
    accent: "#c9a25a",        // gold
    text: "#efe6d6",
    highlight: "#d9a441",     // hover glow on a chapter line
  },

  // Quality: "auto" picks by device, or force "high" / "low".
  quality: "auto",
  // Film grain on the final image (0 = off, 0.04 = subtle).
  grain: 0.035,
  // Soft depth of field when nobody has touched the scene for a few seconds.
  idleDepthOfField: true,
  // Show the small hint text after the intro.
  showHint: true,
};
