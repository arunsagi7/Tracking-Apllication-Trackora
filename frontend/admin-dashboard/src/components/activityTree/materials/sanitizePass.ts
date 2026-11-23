import { ShaderPass } from 'postprocessing'
import * as THREE from 'three'

/**
 * Replaces NaN/Inf pixels and clamps extreme HDR values before bloom.
 * A single bad pixel (e.g. a specular singularity in half-float) would otherwise
 * be spread across the whole frame by the bloom blur and blank the canvas.
 */
export function createSanitizePass() {
  const material = new THREE.ShaderMaterial({
    uniforms: { inputBuffer: { value: null } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D inputBuffer; varying vec2 vUv;
      void main(){
        vec4 c = texture2D(inputBuffer, vUv);
        bvec4 bad = bvec4(isnan(c.x) || isinf(c.x), isnan(c.y) || isinf(c.y), isnan(c.z) || isinf(c.z), isnan(c.w) || isinf(c.w));
        c = vec4(bad.x ? 0.0 : c.x, bad.y ? 0.0 : c.y, bad.z ? 0.0 : c.z, bad.w ? 1.0 : c.w);
        gl_FragColor = clamp(c, 0.0, 48.0);
      }`,
    depthWrite: false,
    depthTest: false,
  })
  const pass = new ShaderPass(material, 'inputBuffer')
  pass.name = 'SanitizePass'
  return pass
}
