// 옷 겉면 칠하기. 칠은 옷 메시의 UV 그림 위에 쌓이고, 붓은 3D 거리로 잰다.
// UV 공간에 삼각형을 펼쳐 그리고 조각마다 "붓 중심과의 3D 거리"를 재므로 이음선 양쪽이 같이 칠해진다.
// src = 확정된 칠, stroke = 지금 긋는 획(MAX 섞기라 겹쳐 그어도 진해지지 않음), out = 화면에 쓰는 그림(이음선 밖으로 번짐 처리).
// 알파는 옷이 있는지(1)·잘렸는지(0)다. 획은 방식에 따라 색을 칠하거나(0) 알파를 깎거나(1) 되살린다(2).
import * as THREE from 'three';

const QUAD_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const UV_VS = `varying vec3 vP; varying vec3 vN; void main(){ vP = position; vN = normal; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }`;

export class Painter {
  constructor(renderer, geometry, size = 2048) {
    this.r = renderer; this.size = size;
    const rt = (cs = THREE.SRGBColorSpace) => new THREE.WebGLRenderTarget(size, size, {
      type: THREE.UnsignedByteType, colorSpace: cs, depthBuffer: false, generateMipmaps: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.rt = rt;
    this.src = rt(); this.tmp = rt(); this.out = rt();
    this.stroke = rt(THREE.NoColorSpace); this.isl = rt(THREE.NoColorSpace);
    // 잘린 곳을 CPU에서 알기 위한 작은 사본(구멍 너머 누르기, 조각 떼기)
    this.LO = 512; this.lo = new THREE.WebGLRenderTarget(this.LO, this.LO, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.loPx = new Uint8Array(this.LO * this.LO * 4).fill(255);
    this.mode = { value: 0 }; this.gate = { value: 1 };
    this.history = []; this.spare = [];
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.col = new THREE.Vector4(1, 1, 1, 1);
    this.dirty = true;

    // UV 공간 장면: 옷 메시를 펼친 모양
    this.flat = new THREE.Mesh(geometry);
    this.flat.frustumCulled = false;
    this.flatScene = new THREE.Scene(); this.flatScene.add(this.flat);
    this.islMat = new THREE.ShaderMaterial({ vertexShader: UV_VS, fragmentShader: `void main(){ gl_FragColor = vec4(1.0); }`, side: THREE.DoubleSide, depthTest: false });
    this.dabMat = new THREE.ShaderMaterial({
      vertexShader: UV_VS, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uN: { value: new THREE.Vector3(0, 0, 1) }, uR: { value: .03 }, uHard: { value: .6 }, uGate: this.gate },
      fragmentShader: `
        uniform vec3 uA, uB, uN; uniform float uR, uHard, uGate; varying vec3 vP; varying vec3 vN;
        void main(){
          vec3 ab = uB - uA; float t = clamp(dot(vP - uA, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
          float d = length(vP - (uA + ab * t));
          float w = 1.0 - smoothstep(uR * uHard, uR, d);
          // 붓이 공 모양이라 가까운 다른 면(반대쪽 다리 안쪽, 얇은 팔 뒤)까지 묻는다. 누른 면과 등진 곳은 뺀다.
          // 가위(uGate 0)는 앞뒤를 같이 자른다: 팔·다리를 가로질러 한 번 그으면 한 바퀴가 잘린다.
          w *= mix(1.0, smoothstep(-0.15, 0.3, dot(normalize(vN), uN)), uGate);
          if (w <= 0.0) discard;
          gl_FragColor = vec4(w, w, w, w);
        }`,
    });

    // 한 바퀴 자르기: 한 팔·다리(같은 무리 번호)에서 뼈 방향으로 [lo, hi] 사이 띠를 통째로
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: `attribute float grp; varying vec3 vP; varying float vG; void main(){ vP = position; vG = grp; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }`,
      side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uP: { value: new THREE.Vector3() }, uAx: { value: new THREE.Vector3(0, 1, 0) }, uLo: { value: 0 }, uHi: { value: 0 }, uG: { value: 0 }, uR: this.dabMat.uniforms.uR, uHard: this.dabMat.uniforms.uHard },
      fragmentShader: `
        uniform vec3 uP, uAx; uniform float uLo, uHi, uG, uR, uHard; varying vec3 vP; varying float vG;
        void main(){
          if (abs(vG - uG) > .5) discard;
          float d = dot(vP - uP, uAx), e = max(0.0, max(uLo - d, d - uHi));
          float w = 1.0 - smoothstep(uR * uHard, uR, e);
          if (w <= 0.0) discard;
          gl_FragColor = vec4(w);
        }`,
    });

    // 화면 전체 사각형 장면: 채우기·합치기·번지기·복사
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene(); this.quadScene.add(this.quad);
    this.fillMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: { uCol: { value: new THREE.Vector4() }, t: { value: null }, uKeep: { value: 1 } },
      fragmentShader: `uniform vec4 uCol; uniform sampler2D t; uniform float uKeep; varying vec2 vUv;
        void main(){ gl_FragColor = vec4(uCol.rgb, mix(1.0, texture2D(t, vUv).a, uKeep)); }` });
    this.solidMat = new THREE.ShaderMaterial({ vertexShader: UV_VS, fragmentShader: `void main(){ gl_FragColor = vec4(1.0); }`, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    this.copyMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: { t: { value: null } },
      fragmentShader: `uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }` });
    const at = `
      uniform sampler2D tSrc, tStroke, tIsl; uniform vec4 uCol; uniform vec2 px; uniform int uMode; varying vec2 vUv;
      vec4 at(vec2 uv){
        vec4 s = texture2D(tSrc, uv); float k = texture2D(tStroke, uv).r;
        if (uMode == 1) return vec4(s.rgb, s.a * (1.0 - k));
        if (uMode == 2) return vec4(s.rgb, max(s.a, k));
        return vec4(mix(s.rgb, uCol.rgb, k * uCol.a), s.a);
      }`;
    const uni = () => ({ tSrc: { value: null }, tStroke: { value: this.stroke.texture }, tIsl: { value: this.isl.texture }, uCol: { value: this.col }, px: { value: new THREE.Vector2(1 / size, 1 / size) }, uMode: this.mode });
    this.mergeMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: uni(),
      fragmentShader: at + `void main(){ gl_FragColor = at(vUv); }` });
    // 이음선 밖 빈칸은 가까운 섬 안쪽 색으로 채운다. 안 하면 칠한 자리 가장자리에 바탕색 선이 비친다.
    this.showMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: uni(),
      fragmentShader: at + `
        const vec2 D[8] = vec2[8](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),vec2(.7071,.7071),vec2(-.7071,.7071),vec2(.7071,-.7071),vec2(-.7071,-.7071));
        // 잘린 가장자리 바로 안쪽은 어둡게 해서 단 처리한 선처럼 보이게 한다
        vec4 hem(vec4 c){ return vec4(c.rgb * mix(.42, 1.0, smoothstep(.5, .8, c.a)), c.a); }
        void main(){
          if (texture2D(tIsl, vUv).r > .5) { gl_FragColor = hem(at(vUv)); return; }
          for (int r = 1; r <= 6; r++) for (int k = 0; k < 8; k++) {
            vec2 q = vUv + D[k] * px * float(r);
            if (texture2D(tIsl, q).r > .5) { gl_FragColor = hem(at(q)); return; }
          }
          gl_FragColor = hem(at(vUv));
        }` });

    this.draw(this.flatScene, this.islMat, this.isl, true);
    this.clearStroke();
  }

  get texture() { return this.out.texture; }

  draw(scene, mat, target, clear) {
    const r = this.r, keep = r.getRenderTarget(), auto = r.autoClear;
    const mesh = scene === this.flatScene ? this.flat : this.quad;
    mesh.material = mat;
    r.setRenderTarget(target); r.autoClear = false;
    if (clear) { r.setClearColor(0x000000, 0); r.clear(true, false, false); }
    r.render(scene, this.cam);
    r.setRenderTarget(keep); r.autoClear = auto;
  }
  clearStroke() {
    const r = this.r, keep = r.getRenderTarget();
    r.setRenderTarget(this.stroke); r.setClearColor(0x000000, 0); r.clear(true, false, false); r.setRenderTarget(keep);
  }

  fill(color, keepCuts = true) { // color: THREE.Color(선형). 자른 곳은 그대로 둔다
    const u = this.fillMat.uniforms;
    u.uCol.value.set(color.r, color.g, color.b, 1); u.t.value = this.src.texture; u.uKeep.value = keepCuts ? 1 : 0;
    this.draw(this.quadScene, this.fillMat, this.tmp, true);
    [this.src, this.tmp] = [this.tmp, this.src];
    this.dirty = true; this.loDirty = true;
  }
  setMode(m, gate = true) { this.mode.value = m; this.gate.value = gate ? 1 : 0; }
  setBrush({ color, opacity = 1, radius, hard }) {
    if (color) this.col.set(color.r, color.g, color.b, opacity);
    if (radius != null) this.dabMat.uniforms.uR.value = radius;
    if (hard != null) this.dabMat.uniforms.uHard.value = hard;
  }

  begin() { this.snapshot(); this.clearStroke(); this.painting = true; }
  dab(a, b, n) {
    this.dabMat.uniforms.uA.value.copy(a); this.dabMat.uniforms.uB.value.copy(b);
    if (n) this.dabMat.uniforms.uN.value.copy(n);
    this.draw(this.flatScene, this.dabMat, this.stroke, false);
    this.dirty = true;
  }
  ring(p, ax, lo, hi, g) { // 기준점·뼈 방향(기본 자세 기준)·띠 범위·무리 번호
    const u = this.ringMat.uniforms;
    u.uP.value.copy(p); u.uAx.value.copy(ax); u.uLo.value = lo; u.uHi.value = hi; u.uG.value = g;
    this.draw(this.flatScene, this.ringMat, this.stroke, false);
    this.dirty = true;
  }
  end() {
    if (!this.painting) return;
    this.mergeMat.uniforms.tSrc.value = this.src.texture;
    this.draw(this.quadScene, this.mergeMat, this.tmp, true);
    [this.src, this.tmp] = [this.tmp, this.src];
    this.clearStroke(); this.painting = false; this.dirty = true; this.loDirty = true;
  }
  // 고른 삼각형을 통째로 자른다(조각 떼기). 되돌리기 한 번에 묶인다.
  cutTris(indices) {
    const keep = this.mode.value;
    this.setMode(1, this.gate.value === 1);
    this.begin();
    const g = new THREE.BufferGeometry();
    for (const k in this.flat.geometry.attributes) g.setAttribute(k, this.flat.geometry.attributes[k]);
    g.setIndex(indices);
    const old = this.flat.geometry; this.flat.geometry = g;
    this.draw(this.flatScene, this.solidMat, this.stroke, false);
    this.flat.geometry = old; g.dispose();
    this.end();
    this.mode.value = keep;
  }
  alphaAt(u, v) { // 0~1, 512 사본 기준
    this.syncLo();
    const L = this.LO, x = Math.min(L - 1, Math.max(0, u * L | 0)), y = Math.min(L - 1, Math.max(0, v * L | 0));
    return this.loPx[(y * L + x) * 4 + 3] / 255;
  }
  syncLo() {
    if (!this.loDirty) return;
    this.update();
    this.copyMat.uniforms.t.value = this.out.texture;
    this.draw(this.quadScene, this.copyMat, this.lo, true);
    this.r.readRenderTargetPixels(this.lo, 0, 0, this.LO, this.LO, this.loPx);
    this.loDirty = false;
  }

  snapshot() {
    const keep = this.spare.pop() || this.rt();
    this.copyMat.uniforms.t.value = this.src.texture;
    this.draw(this.quadScene, this.copyMat, keep, true);
    this.history.push(keep);
    if (this.history.length > 8) this.spare.push(this.history.shift());
  }
  undo() {
    const prev = this.history.pop();
    if (!prev) return false;
    this.spare.push(this.src); this.src = prev; this.dirty = true; this.loDirty = true;
    return true;
  }

  update() { // 바뀐 프레임에만 화면용 그림을 다시 만든다
    if (!this.dirty) return;
    this.showMat.uniforms.tSrc.value = this.src.texture;
    this.draw(this.quadScene, this.showMat, this.out, true);
    this.dirty = false;
  }
}
