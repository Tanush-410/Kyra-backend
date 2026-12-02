// Picks the MediaPipe delegate for this browser.
//
// MediaPipe's "GPU" delegate runs its model as WebGL shaders. On a machine where WebGL is software-rendered
// (llvmpipe, SwiftShader: Firefox on the Jetson Xavier), those shaders are emulated on the CPU, which is far
// slower than MediaPipe's own CPU path (WebAssembly + SIMD) and froze the page for seconds per frame
// ("This page is slowing down Firefox"). So: real GPU -> "GPU", software WebGL -> "CPU".
//
// Override with VITE_MEDIAPIPE_DELEGATE=CPU or =GPU in .env.local.

let cached = null;

export function webglRenderer() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return "no-webgl";
    let name = String(gl.getParameter(gl.RENDERER));
    // Chromium reports a generic name here; its debug extension has the real one.
    if (/^(webkit webgl|mozilla)$/i.test(name.trim())) {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      if (ext) name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    }
    return name;
  } catch {
    return "unknown";
  }
}

export function pickDelegate() {
  if (cached) return cached;
  const forced = String(import.meta.env.VITE_MEDIAPIPE_DELEGATE || "").toUpperCase();
  const renderer = webglRenderer();
  if (forced === "CPU" || forced === "GPU") {
    cached = { delegate: forced, renderer, reason: "VITE_MEDIAPIPE_DELEGATE" };
  } else if (/llvmpipe|softpipe|swiftshader|software|no-webgl|unknown/i.test(renderer)) {
    cached = { delegate: "CPU", renderer, reason: "software WebGL" };
  } else {
    cached = { delegate: "GPU", renderer, reason: "hardware WebGL" };
  }
  console.info(`[mediapipe] delegate ${cached.delegate} (${cached.reason}; renderer: ${renderer})`);
  return cached;
}
