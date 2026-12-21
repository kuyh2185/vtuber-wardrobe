// 옷 겉면 칠하기. 칠은 옷 메시의 UV 그림 위에 쌓이고, 붓은 3D 거리로 잰다.
// UV 공간에 삼각형을 펼쳐 그리고 조각마다 "붓 중심과의 3D 거리"를 재므로 이음선 양쪽이 같이 칠해진다.
// src = 확정된 칠, stroke = 지금 긋는 획(MAX 섞기라 겹쳐 그어도 진해지지 않음), out = 화면에 쓰는 그림(이음선 밖으로 번짐 처리).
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
      uniforms: { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uN: { value: new THREE.Vector3(0, 0, 1) }, uR: { value: .03 }, uHard: { value: .6 } },
      fragmentShader: `
        uniform vec3 uA, uB, uN; uniform float uR, uHard; varying vec3 vP; varying vec3 vN;
        void main(){
          vec3 ab = uB - uA; float t = clamp(dot(vP - uA, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
          float d = length(vP - (uA + ab * t));
          float w = 1.0 - smoothstep(uR * uHard, uR, d);
          // 붓이 공 모양이라 가까운 다른 면(반대쪽 다리 안쪽, 얇은 팔 뒤)까지 묻는다. 누른 면과 등진 곳은 뺀다.
          w *= smoothstep(-0.15, 0.3, dot(normalize(vN), uN));
          if (w <= 0.0) discard;
          gl_FragColor = vec4(w, w, w, w);
        }`,
    });

    // 화면 전체 사각형 장면: 채우기·합치기·번지기·복사
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene(); this.quadScene.add(this.quad);
    this.fillMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: { uCol: { value: new THREE.Vector4() } },
      fragmentShader: `uniform vec4 uCol; void main(){ gl_FragColor = uCol; }` });
    this.copyMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: { t: { value: null } },
      fragmentShader: `uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }` });
    const at = `
      uniform sampler2D tSrc, tStroke, tIsl; uniform vec4 uCol; uniform vec2 px; varying vec2 vUv;
      vec4 at(vec2 uv){ vec4 s = texture2D(tSrc, uv); float a = texture2D(tStroke, uv).r * uCol.a; return vec4(mix(s.rgb, uCol.rgb, a), s.a); }`;
    const uni = () => ({ tSrc: { value: null }, tStroke: { value: this.stroke.texture }, tIsl: { value: this.isl.texture }, uCol: { value: this.col }, px: { value: new THREE.Vector2(1 / size, 1 / size) } });
    this.mergeMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: uni(),
      fragmentShader: at + `void main(){ gl_FragColor = at(vUv); }` });
    // 이음선 밖 빈칸은 가까운 섬 안쪽 색으로 채운다. 안 하면 칠한 자리 가장자리에 바탕색 선이 비친다.
    this.showMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, depthTest: false, uniforms: uni(),
      fragmentShader: at + `
        const vec2 D[8] = vec2[8](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),vec2(.7071,.7071),vec2(-.7071,.7071),vec2(.7071,-.7071),vec2(-.7071,-.7071));
        void main(){
          if (texture2D(tIsl, vUv).r > .5) { gl_FragColor = at(vUv); return; }
          for (int r = 1; r <= 6; r++) for (int k = 0; k < 8; k++) {
            vec2 q = vUv + D[k] * px * float(r);
            if (texture2D(tIsl, q).r > .5) { gl_FragColor = at(q); return; }
          }
          gl_FragColor = at(vUv);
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

  fill(color) { // color: THREE.Color(선형)
    this.fillMat.uniforms.uCol.value.set(color.r, color.g, color.b, 1);
    this.draw(this.quadScene, this.fillMat, this.src, true);
    this.dirty = true;
  }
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
  end() {
    if (!this.painting) return;
    this.mergeMat.uniforms.tSrc.value = this.src.texture;
    this.draw(this.quadScene, this.mergeMat, this.tmp, true);
    [this.src, this.tmp] = [this.tmp, this.src];
    this.clearStroke(); this.painting = false; this.dirty = true;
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
    this.spare.push(this.src); this.src = prev; this.dirty = true;
    return true;
  }

  update() { // 바뀐 프레임에만 화면용 그림을 다시 만든다
    if (!this.dirty) return;
    this.showMat.uniforms.tSrc.value = this.src.texture;
    this.draw(this.quadScene, this.showMat, this.out, true);
    this.dirty = false;
  }
}
