// Display-space finish after tone mapping: AgX "Medium High Contrast"-like punch, soft vignette, fine film grain.
import * as THREE from "three";
export const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    grain: { value: 0.035 },
    contrast: { value: 0.14 },
    vignette: { value: 0.32 },
    resolution: { value: new THREE.Vector2(1920, 1080) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float time, grain, contrast, vignette; uniform vec2 resolution;
    varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // gentle S-curve around mid grey (display space)
      vec3 x = clamp(c.rgb, 0.0, 1.0);
      vec3 s = x * x * (3.0 - 2.0 * x);
      c.rgb = mix(x, s, contrast);
      // vignette
      vec2 q = vUv - 0.5; q.x *= resolution.x / resolution.y * 0.75;
      c.rgb *= 1.0 - vignette * smoothstep(0.25, 0.95, length(q));
      // grain, stronger in the mids
      float n = hash(vUv * resolution + fract(time * 13.7) * 91.0) - 0.5;
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb += n * grain * (1.0 - abs(l - 0.45) * 1.2);
      gl_FragColor = c;
    }`,
};
