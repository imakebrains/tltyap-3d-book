// Soft coffee steam over the mug: a camera-facing card with drifting noise wisps (cheap, no simulation).
import * as THREE from "three";
export function makeSteam({ position, width = 0.09, height = 0.2, intensity = 0.5 }) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 }, intensity: { value: intensity } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec2 vUv; uniform float time, intensity;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*n(p); p*=2.03; a*=0.5; } return v; }
      void main(){
        vec2 uv = vUv;
        float t = time * 0.11;
        // columns that sway and rise
        float sway = (fbm(vec2(uv.y * 2.0 - t * 1.4, 3.1)) - 0.5) * 0.35 * uv.y;
        vec2 p = vec2((uv.x - 0.5 + sway) * 3.2, uv.y * 2.4 - t * 2.6);
        float w = fbm(p + fbm(p * 1.7 + t) * 0.9);
        float wisps = smoothstep(0.52, 0.86, w);
        float col = exp(-pow((uv.x - 0.5 + sway) * 3.4, 2.0));
        float fade = smoothstep(0.0, 0.12, uv.y) * (1.0 - smoothstep(0.45, 1.0, uv.y));
        float a = wisps * col * fade * intensity;
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * a, a);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  mesh.position.copy(position).add(new THREE.Vector3(0, height / 2, 0));
  mesh.renderOrder = 5;
  mesh.update = (camera, t) => {
    mat.uniforms.time.value = t;
    // face the camera around the vertical axis only
    const d = camera.position.clone().sub(mesh.position); mesh.rotation.set(0, Math.atan2(d.x, d.z), 0);
  };
  return mesh;
}
