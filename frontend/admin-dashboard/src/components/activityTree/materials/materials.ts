import * as THREE from 'three'
import { getBarkNormalMap } from './textures'

/* ------------------------------------------------------------------ */
/* Bark: metallic glass with flowing energy veins                      */
/* ------------------------------------------------------------------ */

export interface BarkUniforms {
  uTime: { value: number }
  uHighlight: { value: number }
  uBase: { value: number }
  uVeinA: { value: THREE.Color }
  uVeinB: { value: THREE.Color }
  uGold: { value: THREE.Color }
  uVeinCount: { value: number }
  uTwist: { value: number }
  uFlowScale: { value: number }
  uRim: { value: THREE.Color }
}

export function createBarkMaterial(opts: {
  veinA?: string
  veinB?: string
  veinCount?: number
  twist?: number
  flowScale?: number
  base?: number
  color?: string
  rim?: string
}): THREE.MeshPhysicalMaterial & { userData: { uniforms: BarkUniforms } } {
  const mat = new THREE.MeshPhysicalMaterial({
    color: opts.color ?? '#cfd6e6',
    metalness: 0.88,
    roughness: 0.17,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    iridescence: 0.35,
    iridescenceIOR: 1.35,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 520,
    envMapIntensity: 1.15,
    normalMap: getBarkNormalMap(),
    normalScale: new THREE.Vector2(0.5, 0.5),
  })
  const uniforms: BarkUniforms = {
    uTime: { value: 0 },
    uHighlight: { value: 0 },
    uBase: { value: opts.base ?? 1 },
    uVeinA: { value: new THREE.Color(opts.veinA ?? '#38bdf8') },
    uVeinB: { value: new THREE.Color(opts.veinB ?? '#8b5cf6') },
    uGold: { value: new THREE.Color('#ffb347') },
    uVeinCount: { value: opts.veinCount ?? 2 },
    uTwist: { value: opts.twist ?? 0.6 },
    uFlowScale: { value: opts.flowScale ?? 3 },
    uRim: { value: new THREE.Color(opts.rim ?? '#ffae6b') },
  }
  mat.defines = { ...(mat.defines ?? {}), USE_UV: '' }
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime; uniform float uHighlight; uniform float uBase;
        uniform vec3 uVeinA; uniform vec3 uVeinB; uniform vec3 uGold;
        uniform float uVeinCount; uniform float uTwist; uniform float uFlowScale; uniform vec3 uRim;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float along = vUv.x;
          float a = fract(vUv.y * uVeinCount + along * uTwist);
          float line = smoothstep(0.075, 0.0, abs(a - 0.5));
          float lane = floor(vUv.y * uVeinCount + along * uTwist);
          float flow = fract(along * uFlowScale - uTime * 0.35 + lane * 0.37);
          float pulse = smoothstep(0.0, 0.04, flow) * (1.0 - smoothstep(0.04, 0.32, flow));
          vec3 veinCol = mix(uVeinA, uVeinB, clamp(along * 1.2, 0.0, 1.0));
          float strength = uBase * 1.0 + uHighlight * 2.4;
          totalEmissiveRadiance += veinCol * line * (1.1 + 3.2 * pulse) * strength;
          totalEmissiveRadiance += uGold * line * pulse * 0.9 * strength;
          totalEmissiveRadiance += veinCol * uHighlight * 0.18;
          // warm light leaking from the glass edges (fresnel)
          float fr = pow(clamp(1.0 - abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.6);
          totalEmissiveRadiance += uRim * fr * (1.5 * uBase + 1.6 * uHighlight);
        }`,
      )
  }
  mat.customProgramCacheKey = () => 'bark-v3'
  return Object.assign(mat, { userData: { uniforms } })
}

/* ------------------------------------------------------------------ */
/* Flow tube: bright energy path trunk → selected mango                */
/* ------------------------------------------------------------------ */

export function createFlowMaterial(colorA = '#5eead4', colorB = '#a78bfa') {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uReveal: { value: 0 },
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uOpacity; uniform float uReveal;
      uniform vec3 uColorA; uniform vec3 uColorB;
      varying vec2 vUv;
      void main(){
        if (vUv.x > uReveal) discard;
        float f = fract(vUv.x * 7.0 - uTime * 1.4);
        float p = smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.08, 0.55, f));
        vec3 c = mix(uColorA, uColorB, vUv.x) * (1.6 + 4.0 * p);
        float head = smoothstep(uReveal - 0.04, uReveal, vUv.x) * step(uReveal, 0.999);
        c += vec3(3.0) * head;
        gl_FragColor = vec4(c * uOpacity, uOpacity);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  })
}

/* ------------------------------------------------------------------ */
/* Fresnel rim glow shell                                              */
/* ------------------------------------------------------------------ */

export function createGlowMaterial(color: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uIntensity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uIntensity;
      varying vec3 vN; varying vec3 vV;
      void main(){
        float f = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.4);
        gl_FragColor = vec4(uColor * f * uIntensity, f * uIntensity);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  })
}

/* ------------------------------------------------------------------ */
/* Leaves: grow-in + wind sway injected into a physical material       */
/* ------------------------------------------------------------------ */

export const leafUniforms = { uTime: { value: 0 }, uGrow: { value: 0 } }

const leafVertexHead = /* glsl */ `
  #include <common>
  uniform float uTime; uniform float uGrow;`
const leafVertexBody = /* glsl */ `
  #include <begin_vertex>
  {
    vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
    float h = fract(sin(dot(iPos, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float delay = h * 0.55 + clamp((iPos.y - 4.0) / 8.0, 0.0, 1.0) * 0.3;
    float g = clamp((uGrow - delay) / 0.3, 0.0, 1.0);
    g = 1.0 - pow(1.0 - g, 3.0);
    transformed *= g;
    float tip = position.y / 0.62;
    float sway = sin(uTime * 1.3 + h * 6.2831 + iPos.x * 0.4) * 0.05 + sin(uTime * 2.7 + h * 12.0) * 0.018;
    transformed.z += sway * tip * tip;
    transformed.x += sway * 0.4 * tip;
  }`

export function patchLeafMaterial<T extends THREE.Material>(mat: T, key: string): T {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, leafUniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', leafVertexHead)
      .replace('#include <begin_vertex>', leafVertexBody)
  }
  mat.customProgramCacheKey = () => key
  return mat
}

/* ------------------------------------------------------------------ */
/* Backdrop: soft light-grey studio gradient                           */
/* ------------------------------------------------------------------ */

export function createBackdropMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vP;
      void main(){
        float y = vP.y;
        vec3 top = vec3(0.80, 0.83, 0.93);
        vec3 mid = vec3(0.90, 0.91, 0.96);
        vec3 low = vec3(0.84, 0.86, 0.92);
        vec3 c = y > 0.0 ? mix(mid, top, smoothstep(0.0, 0.5, y)) : mix(mid, low, smoothstep(0.0, 0.35, -y));
        // lavender / cyan haze
        c += vec3(0.02, 0.0, 0.05) * smoothstep(0.2, -0.9, vP.x) * smoothstep(-0.3, 0.4, y);
        c += vec3(0.05, 0.05, 0.04) * exp(-pow(length(vP.xy - vec2(0.0, 0.05)) * 2.2, 2.0));
        c += vec3(0.0, 0.025, 0.04) * smoothstep(0.2, 0.9, vP.x);
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
}
