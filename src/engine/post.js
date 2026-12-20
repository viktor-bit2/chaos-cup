// Custom HDR post-processing pipeline, tuned for mobile GPUs (iPad) and Macs.
//  scene (MSAA, half-float, linear) -> [SAO half-res + bilateral blur] -> [mip-chain bloom]
//  -> composite (AO, bloom, exposure, Khronos-neutral / ACES tonemap, grading, vignette, CA, dither) -> canvas
import * as THREE from 'three';

const VERT = /* glsl */`
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function fsMaterial(frag, uniforms, defines = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: frag, uniforms, defines,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
}

// --- bloom shaders -----------------------------------------------------------------------
const PREFILTER = /* glsl */`
precision highp float;
uniform sampler2D tSrc; uniform vec2 texel; uniform float threshold; uniform float knee; uniform float clampMax;
in vec2 vUv; out vec4 outColor;
vec3 karis(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25); }
vec3 pre(vec3 c) {
  c = min(c, vec3(clampMax));
  float br = max(c.r, max(c.g, c.b));
  float rq = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  rq = (rq * rq) / (4.0 * knee + 1e-5);
  float w = max(rq, br - threshold) / max(br, 1e-5);
  return c * w;
}
void main() {
  // 4-tap box with Karis average (kills fireflies on tiny speculars)
  vec2 o = texel * 0.75;
  vec3 a = pre(texture(tSrc, vUv + vec2(-o.x, -o.y)).rgb);
  vec3 b = pre(texture(tSrc, vUv + vec2( o.x, -o.y)).rgb);
  vec3 c = pre(texture(tSrc, vUv + vec2(-o.x,  o.y)).rgb);
  vec3 d = pre(texture(tSrc, vUv + vec2( o.x,  o.y)).rgb);
  outColor = vec4((karis(a) + karis(b) + karis(c) + karis(d)) * 0.25, 1.0);
}`;

const DOWN = /* glsl */`
precision highp float;
uniform sampler2D tSrc; uniform vec2 texel;
in vec2 vUv; out vec4 outColor;
void main() {
  // 13-tap downsample (Jimenez 2014)
  vec2 t = texel;
  vec3 a = texture(tSrc, vUv + t * vec2(-2.0, 2.0)).rgb;
  vec3 b = texture(tSrc, vUv + t * vec2( 0.0, 2.0)).rgb;
  vec3 c = texture(tSrc, vUv + t * vec2( 2.0, 2.0)).rgb;
  vec3 d = texture(tSrc, vUv + t * vec2(-2.0, 0.0)).rgb;
  vec3 e = texture(tSrc, vUv).rgb;
  vec3 f = texture(tSrc, vUv + t * vec2( 2.0, 0.0)).rgb;
  vec3 g = texture(tSrc, vUv + t * vec2(-2.0,-2.0)).rgb;
  vec3 h = texture(tSrc, vUv + t * vec2( 0.0,-2.0)).rgb;
  vec3 i = texture(tSrc, vUv + t * vec2( 2.0,-2.0)).rgb;
  vec3 j = texture(tSrc, vUv + t * vec2(-1.0, 1.0)).rgb;
  vec3 k = texture(tSrc, vUv + t * vec2( 1.0, 1.0)).rgb;
  vec3 l = texture(tSrc, vUv + t * vec2(-1.0,-1.0)).rgb;
  vec3 m = texture(tSrc, vUv + t * vec2( 1.0,-1.0)).rgb;
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  outColor = vec4(col, 1.0);
}`;

const UP = /* glsl */`
precision highp float;
uniform sampler2D tSrc; uniform vec2 texel; uniform float radius; uniform float weight;
in vec2 vUv; out vec4 outColor;
void main() {
  vec2 t = texel * radius;
  vec3 s = texture(tSrc, vUv).rgb * 4.0;
  s += (texture(tSrc, vUv + vec2(-t.x, 0.0)).rgb + texture(tSrc, vUv + vec2(t.x, 0.0)).rgb +
        texture(tSrc, vUv + vec2(0.0, -t.y)).rgb + texture(tSrc, vUv + vec2(0.0, t.y)).rgb) * 2.0;
  s += texture(tSrc, vUv + vec2(-t.x, -t.y)).rgb + texture(tSrc, vUv + vec2(t.x, -t.y)).rgb +
       texture(tSrc, vUv + vec2(-t.x, t.y)).rgb + texture(tSrc, vUv + vec2(t.x, t.y)).rgb;
  outColor = vec4(s * (weight / 16.0), 1.0);
}`;

// --- SAO (scalable ambient obscurance), half resolution ----------------------------------
const SAO = /* glsl */`
precision highp float;
uniform sampler2D tDepth; uniform vec2 resolution; uniform mat4 projInv; uniform vec2 projScale;
uniform float radius; uniform float intensity; uniform float bias; uniform float frame;
in vec2 vUv; out vec4 outColor;
vec3 viewPos(vec2 uv) {
  float d = texture(tDepth, uv).r;
  vec4 c = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 v = projInv * c; return v.xyz / v.w;
}
float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  float d = texture(tDepth, vUv).r;
  if (d >= 0.99999) { outColor = vec4(1.0); return; }
  vec3 p = viewPos(vUv);
  vec2 px = 1.0 / resolution;
  // normal from the smaller-gradient neighbours (avoids edge halos)
  vec3 pr = viewPos(vUv + vec2(px.x, 0.0)), pl = viewPos(vUv - vec2(px.x, 0.0));
  vec3 pu = viewPos(vUv + vec2(0.0, px.y)), pd = viewPos(vUv - vec2(0.0, px.y));
  vec3 dx = abs(pr.z - p.z) < abs(p.z - pl.z) ? pr - p : p - pl;
  vec3 dy = abs(pu.z - p.z) < abs(p.z - pd.z) ? pu - p : p - pd;
  vec3 n = normalize(cross(dx, dy));
  float ssR = radius * projScale.y / max(0.1, -p.z); // projected radius in uv
  float phi = hash(gl_FragCoord.xy) * 6.2831853;
  float ao = 0.0;
  const int N = SAMPLES;
  for (int i = 0; i < N; i++) {
    float a = (float(i) + 0.5) / float(N);
    float ang = a * 6.2831853 * 2.875 + phi; // golden-ish spiral, 7 turns over N
    vec2 off = vec2(cos(ang), sin(ang)) * a * ssR;
    vec3 q = viewPos(vUv + off);
    vec3 v = q - p;
    float vv = dot(v, v);
    float vn = dot(v, n);
    float f = max(radius * radius - vv, 0.0);
    ao += f * f * f * max((vn - bias) / (0.01 + vv), 0.0);
  }
  float r6 = pow(radius, 6.0);
  ao = max(0.0, 1.0 - ao * intensity * (5.0 / (r6 * float(N))));
  outColor = vec4(vec3(ao), 1.0);
}`;

const BLUR = /* glsl */`
precision highp float;
uniform sampler2D tSrc; uniform sampler2D tDepth; uniform vec2 dir; uniform float near; uniform float far;
in vec2 vUv; out vec4 outColor;
float lin(float d) { float z = d * 2.0 - 1.0; return (2.0 * near * far) / (far + near - z * (far - near)); }
void main() {
  float c = lin(texture(tDepth, vUv).r);
  float sum = 0.0, wsum = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUv + dir * float(i);
    float z = lin(texture(tDepth, uv).r);
    float w = (1.0 - abs(float(i)) / 4.0) * exp(-abs(z - c) * 4.0 / max(c * 0.05, 0.05));
    sum += texture(tSrc, uv).r * w; wsum += w;
  }
  outColor = vec4(vec3(sum / max(wsum, 1e-4)), 1.0);
}`;

// --- composite -----------------------------------------------------------------------------
const COMPOSITE = /* glsl */`
precision highp float;
uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tAO;
uniform float bloomStrength; uniform float exposure; uniform float saturation; uniform float contrast;
uniform float vignette; uniform float ca; uniform float aoStrength; uniform float time; uniform vec3 tint;
uniform vec2 resolution; uniform float fade; uniform vec3 fadeColor; uniform float flash;
in vec2 vUv; out vec4 outColor;

vec3 neutralTonemap(vec3 color) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  const float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}
vec3 acesTonemap(vec3 x) {
  x *= 0.6;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

void main() {
  vec2 uv = vUv;
  vec2 cc = uv - 0.5;
  float r2 = dot(cc, cc);
  vec3 col;
  #if USE_CA
    vec2 off = cc * r2 * ca;
    col = vec3(texture(tScene, uv - off).r, texture(tScene, uv).g, texture(tScene, uv + off).b);
  #else
    col = texture(tScene, uv).rgb;
  #endif
  #if USE_AO
    float ao = texture(tAO, uv).r;
    col *= mix(1.0, ao, aoStrength);
  #endif
  #if USE_BLOOM
    col += texture(tBloom, uv).rgb * bloomStrength;
  #endif
  col *= exposure * tint;
  #if TONE == 1
    col = acesTonemap(col);
  #else
    col = neutralTonemap(col);
  #endif
  col = clamp(col, 0.0, 1.0);
  col = toSRGB(col);
  // grading in display space
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation);
  col = (col - 0.5) * contrast + 0.5;
  // vignette
  col *= mix(1.0, smoothstep(0.95, 0.2, sqrt(r2) * 1.25), vignette);
  col = mix(col, vec3(1.0), flash);
  col = mix(col, fadeColor, fade);
  // dither against banding
  col += (hash(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}`;

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, null);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);

    const gl = renderer.getContext();
    this.hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;

    this.params = {};
    this.resetParams();
    this.opts = { msaa: 4, bloom: true, ao: false };
    this.w = 0; this.h = 0;
    this.mips = [];
    this.time = 0;

    this.matPre = fsMaterial(PREFILTER, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 }, knee: { value: 0.5 }, clampMax: { value: 64 } });
    this.matDown = fsMaterial(DOWN, { tSrc: { value: null }, texel: { value: new THREE.Vector2() } });
    this.matUp = fsMaterial(UP, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, radius: { value: 1 }, weight: { value: 1 } });
    this.matUp.blending = THREE.CustomBlending;
    this.matUp.blendEquation = THREE.AddEquation; this.matUp.blendSrc = THREE.OneFactor; this.matUp.blendDst = THREE.OneFactor;
    this.matUp.transparent = true;
    this.matSAO = fsMaterial(SAO, {
      tDepth: { value: null }, resolution: { value: new THREE.Vector2() }, projInv: { value: new THREE.Matrix4() },
      projScale: { value: new THREE.Vector2() }, radius: { value: 1 }, intensity: { value: 1 }, bias: { value: 0.02 }, frame: { value: 0 },
    }, { SAMPLES: 10 });
    this.matBlur = fsMaterial(BLUR, { tSrc: { value: null }, tDepth: { value: null }, dir: { value: new THREE.Vector2() }, near: { value: 0.1 }, far: { value: 100 } });
    this.compositeDefines = { USE_BLOOM: 1, USE_AO: 0, USE_CA: 0, TONE: 0 };
    this.matComp = fsMaterial(COMPOSITE, {
      tScene: { value: null }, tBloom: { value: null }, tAO: { value: null },
      bloomStrength: { value: 0.5 }, exposure: { value: 1 }, saturation: { value: 1 }, contrast: { value: 1 },
      vignette: { value: 0.3 }, ca: { value: 0 }, aoStrength: { value: 0.7 }, time: { value: 0 }, tint: { value: new THREE.Color(1, 1, 1) },
      resolution: { value: new THREE.Vector2() }, fade: { value: 0 }, fadeColor: { value: new THREE.Color(0, 0, 0) }, flash: { value: 0 },
    }, this.compositeDefines);
  }

  configure({ msaa, bloom, ao }) {
    const samples = Math.min(msaa || 0, this.maxSamples);
    const changed = samples !== this.opts.msaa || ao !== this.opts.ao;
    this.opts = { msaa: samples, bloom, ao };
    if (changed && this.w) { const w = this.w, h = this.h; this.w = 0; this.setSize(w, h); }
    this.updateDefines();
  }

  updateDefines() {
    const d = this.matComp.defines;
    const want = { USE_BLOOM: this.opts.bloom ? 1 : 0, USE_AO: this.opts.ao ? 1 : 0, USE_CA: this.params.ca > 0 ? 1 : 0, TONE: this.params.tone | 0 };
    let dirty = false;
    for (const k in want) if (d[k] !== want[k]) { d[k] = want[k]; dirty = true; }
    if (dirty) this.matComp.needsUpdate = true;
  }

  setSize(w, h) {
    w = Math.max(2, Math.floor(w)); h = Math.max(2, Math.floor(h));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.disposeTargets();
    const type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type, samples: this.opts.msaa, depthBuffer: true, stencilBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    this.sceneRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
    if (this.opts.ao) {
      this.sceneRT.depthTexture = new THREE.DepthTexture(w, h);
      this.sceneRT.depthTexture.type = THREE.UnsignedIntType;
      const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
      const aoOpts = { type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
      this.aoRT = new THREE.WebGLRenderTarget(hw, hh, aoOpts);
      this.aoRT2 = new THREE.WebGLRenderTarget(hw, hh, aoOpts);
    }
    // bloom mip chain
    this.mips = [];
    let mw = w >> 1, mh = h >> 1;
    for (let i = 0; i < 6 && mw >= 4 && mh >= 4; i++) {
      const rt = new THREE.WebGLRenderTarget(mw, mh, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
      this.mips.push(rt);
      mw >>= 1; mh >>= 1;
    }
  }

  disposeTargets() {
    this.sceneRT?.depthTexture?.dispose();
    this.sceneRT?.dispose(); this.aoRT?.dispose(); this.aoRT2?.dispose();
    for (const m of this.mips) m.dispose();
    this.sceneRT = this.aoRT = this.aoRT2 = null; this.mips = [];
  }

  pass(mat, target, clear = true) {
    this.quad.material = mat;
    const r = this.renderer;
    r.setRenderTarget(target);
    r.autoClear = clear;
    r.render(this.quadScene, this.quadCam);
    r.autoClear = true;
  }

  // Default grading. Called before every scene build (each game tunes on top of these).
  resetParams() {
    Object.assign(this.params, {
      exposure: 1.0, bloomStrength: 0.55, bloomThreshold: 1.0, bloomKnee: 0.5, bloomRadius: 1.0,
      saturation: 1.08, contrast: 1.04, vignette: 0.35, ca: 0.0, aoStrength: 0.75, aoRadius: 0.9, aoIntensity: 1.0,
      tint: new THREE.Color(1, 1, 1), tone: 0, fade: 0, fadeColor: new THREE.Color(0, 0, 0), flash: 0, flashDecay: 4,
    });
  }

  render(scene, camera, dt) {
    const r = this.renderer, p = this.params;
    this.time += dt;
    if (p.flash > 0) p.flash = Math.max(0, p.flash - dt * p.flashDecay);
    this.updateDefines();
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);
    const st = this.stats || (this.stats = { calls: 0, triangles: 0 });
    st.calls = r.info.render.calls; st.triangles = r.info.render.triangles;

    // --- ambient occlusion
    if (this.opts.ao && this.aoRT) {
      const s = this.matSAO.uniforms;
      s.tDepth.value = this.sceneRT.depthTexture;
      s.resolution.value.set(this.aoRT.width, this.aoRT.height);
      s.projInv.value.copy(camera.projectionMatrixInverse);
      s.projScale.value.set(camera.projectionMatrix.elements[0] * 0.5, camera.projectionMatrix.elements[5] * 0.5);
      s.radius.value = p.aoRadius; s.intensity.value = p.aoIntensity;
      this.pass(this.matSAO, this.aoRT);
      const b = this.matBlur.uniforms;
      b.tDepth.value = this.sceneRT.depthTexture; b.near.value = camera.near; b.far.value = camera.far;
      b.tSrc.value = this.aoRT.texture; b.dir.value.set(1 / this.aoRT.width, 0);
      this.pass(this.matBlur, this.aoRT2);
      b.tSrc.value = this.aoRT2.texture; b.dir.value.set(0, 1 / this.aoRT.height);
      this.pass(this.matBlur, this.aoRT);
    }

    // --- bloom
    if (this.opts.bloom && this.mips.length) {
      const pre = this.matPre.uniforms;
      pre.tSrc.value = this.sceneRT.texture;
      pre.texel.value.set(1 / this.w, 1 / this.h);
      pre.threshold.value = p.bloomThreshold; pre.knee.value = p.bloomKnee;
      this.pass(this.matPre, this.mips[0]);
      const dn = this.matDown.uniforms;
      for (let i = 1; i < this.mips.length; i++) {
        dn.tSrc.value = this.mips[i - 1].texture;
        dn.texel.value.set(1 / this.mips[i - 1].width, 1 / this.mips[i - 1].height);
        this.pass(this.matDown, this.mips[i]);
      }
      const up = this.matUp.uniforms;
      for (let i = this.mips.length - 1; i > 0; i--) {
        up.tSrc.value = this.mips[i].texture;
        up.texel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
        up.radius.value = p.bloomRadius; up.weight.value = 1.0;
        this.pass(this.matUp, this.mips[i - 1], false);
      }
    }

    // --- composite to screen
    const c = this.matComp.uniforms;
    c.tScene.value = this.sceneRT.texture;
    c.tBloom.value = this.mips.length ? this.mips[0].texture : null;
    c.tAO.value = this.aoRT ? this.aoRT.texture : null;
    c.bloomStrength.value = p.bloomStrength / Math.max(1, this.mips.length - 1) * 2.0;
    c.exposure.value = p.exposure; c.saturation.value = p.saturation; c.contrast.value = p.contrast;
    c.vignette.value = p.vignette; c.ca.value = p.ca; c.aoStrength.value = p.aoStrength; c.time.value = this.time;
    c.tint.value.copy(p.tint); c.resolution.value.set(this.w, this.h);
    c.fade.value = p.fade; c.fadeColor.value.copy(p.fadeColor); c.flash.value = p.flash;
    this.pass(this.matComp, null);
  }
}
