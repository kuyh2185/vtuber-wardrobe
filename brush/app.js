// 옷 붓 시험판 2단계: 캐릭터 몸을 살짝 부풀린 한 겹(바탕 옷)을 입히고, 그 위를 붓으로 칠하고 자른다.
// 바탕 옷은 손님 아바타의 몸 메시에서 바로 만들므로 어떤 체형이든 맞고, 같은 뼈에 묶여 같이 움직인다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils, MToonMaterial } from '@pixiv/three-vrm';
import { Painter } from './paint.js';

const $ = id => document.getElementById(id);
const stage = $('stage');
const AV = [
  { id: 'D', file: 'AvatarSample_D.vrm', label: '샘플 D' },
  { id: 'E', file: 'AvatarSample_E.vrm', label: '샘플 E' },
  { id: 'G', file: 'AvatarSample_G.vrm', label: '샘플 G' },
];
const COLORS = ['#f6f1ea', '#1d1a22', '#ff5c9a', '#e5bc63', '#5fb8ff', '#7ad39b', '#a77bff', '#d64545'];
const BASES = [['#25222c', '먹색'], ['#f3eee8', '흰색'], ['#e9c6cf', '분홍'], ['#3a4a6b', '남색']];
const OFF = .0035; // 몸에서 3.5mm 띄운다. 더 붙이면 무릎·팔꿈치를 굽힐 때 살이 뚫고 나온다.

const TOOLS = [
  ['paint', '칠하기', '옷 위를 누른 채 끌면 칠해져요'],
  ['cut', '자르기', '보이는 앞면만 그은 대로 잘려요. 목선·구멍 낼 때 써요'],
  ['ring', '한 바퀴 자르기', '팔·다리·몸통을 누르면 그 자리가 한 바퀴 반듯하게 잘려요. 누른 채 끌면 그만큼 넓게 잘려요'],
  ['mend', '되살리기', '자른 곳을 문지르면 다시 메워져요'],
  ['drop', '조각 떼기', '자른 선으로 둘러싸인 곳을 누르면 그 조각이 통째로 떨어져요'],
];
const S = { av: null, avs: {}, motion: 'walk', t: 0, tool: 'paint', mirror: true, brush: { color: COLORS[0], radius: .025, hard: .55, opacity: 1 }, base: BASES[0][0] };
window.__T = S;

// ---- 무대 ----
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
stage.prepend(renderer.domElement);
const canvas = renderer.domElement;
const scene = new THREE.Scene();
scene.add(new THREE.AmbientLight(0xffffff, .9));
const keyL = new THREE.DirectionalLight(0xfff4ee, 1.6); keyL.position.set(-1, 2, 2.4); scene.add(keyL);
const rimL = new THREE.DirectionalLight(0xc8a8ff, .5); rimL.position.set(2, 1.5, -2); scene.add(rimL);
const cam = new THREE.PerspectiveCamera(28, 1, .05, 50);
const orbit = new OrbitControls(cam, canvas);
orbit.enableDamping = true; orbit.minDistance = .35; orbit.maxDistance = 7;
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
const loader = new GLTFLoader();
loader.register(p => new VRMLoaderPlugin(p));

function fit() {
  const W = stage.clientWidth, H = stage.clientHeight;
  renderer.setSize(W, H, false); cam.aspect = W / H; cam.updateProjectionMatrix();
}
addEventListener('resize', fit);

// ---- 바탕 옷 만들기 ----
const matName = o => [].concat(o.material)[0].name || '';
function bodyPiece(vrm) { // 몸 피부 조각 중 삼각형이 가장 많은 것 = 몸통·팔·다리(손·발·목은 따로 떨어져 있음)
  let best = null, n = 0;
  vrm.scene.traverse(o => {
    if (!o.isSkinnedMesh || !/Body.*SKIN/i.test(matName(o))) return;
    const g = o.geometry, c = g.groups.length ? g.groups[0].count : g.index.count;
    if (c > n) { n = c; best = o; }
  });
  return best;
}
// 삼각형마다 네 조각으로 나눈다(모양은 그대로). 자른 선과 조각 떼기가 이 촘촘함만큼 정확해진다.
function subdivide(g) {
  const ix = g.index.array, n0 = g.attributes.position.count, mid = new Map(), extra = [];
  const m = (a, b) => {
    const k = a < b ? a * 1e6 + b : b * 1e6 + a;
    let v = mid.get(k);
    if (v === undefined) { v = n0 + extra.length; extra.push([a, b]); mid.set(k, v); }
    return v;
  };
  const out = new Uint32Array(ix.length * 4);
  for (let t = 0, o = 0; t < ix.length; t += 3, o += 12) {
    const a = ix[t], b = ix[t + 1], c = ix[t + 2], ab = m(a, b), bc = m(b, c), ca = m(c, a);
    out.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o);
  }
  const n = n0 + extra.length, ng = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const s = a.itemSize, arr = new a.array.constructor(n * s);
    arr.set(a.array.subarray(0, n0 * s));
    const na = new THREE.BufferAttribute(arr, s, a.normalized);
    if (!name.startsWith('skin')) extra.forEach(([p, q], i) => { for (let c = 0; c < s; c++) na.setComponent(n0 + i, c, (a.getComponent(p, c) + a.getComponent(q, c)) / 2); });
    ng.setAttribute(name, na);
  }
  // 뼈 가중치: 두 끝점 것을 합쳐 큰 넷만 남긴다
  const SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, SIn = ng.attributes.skinIndex, SWn = ng.attributes.skinWeight;
  extra.forEach(([p, q], i) => {
    const w = new Map();
    for (const v of [p, q]) for (let c = 0; c < 4; c++) { const x = SW.getComponent(v, c); if (x > 0) { const b = SI.getComponent(v, c); w.set(b, (w.get(b) || 0) + x / 2); } }
    const top = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4), sum = top.reduce((s, x) => s + x[1], 0) || 1;
    for (let c = 0; c < 4; c++) { SIn.setComponent(n0 + i, c, top[c] ? top[c][0] : 0); SWn.setComponent(n0 + i, c, top[c] ? top[c][1] / sum : 0); }
  });
  ng.setIndex(new THREE.BufferAttribute(out, 1));
  return ng;
}
// 같은 자리 정점을 한 마디로 묶은 이웃 표(이음선을 건너 조각 떼기를 퍼뜨릴 때 쓴다)
function meshGraph(g) {
  const pos = g.attributes.position, ix = g.index.array, gid = new Int32Array(pos.count), map = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
    let v = map.get(k); if (v === undefined) map.set(k, v = map.size);
    gid[i] = v;
  }
  const nb = Array.from({ length: map.size }, () => new Set());
  for (let t = 0; t < ix.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = gid[ix[t + e]], b = gid[ix[t + (e + 1) % 3]];
    nb[a].add(b); nb[b].add(a);
  }
  return { gid, nb: nb.map(x => [...x]), n: map.size };
}
function suitGeometry(body) {
  const g0 = body.geometry, gr = g0.groups[0];
  const ix0 = g0.index.array, start = gr ? gr.start : 0, end = gr ? gr.start + gr.count : ix0.length;
  const remap = new Map(), keep = [], ix = new Uint32Array(end - start);
  for (let i = start; i < end; i++) {
    let k = remap.get(ix0[i]);
    if (k === undefined) { k = keep.length; remap.set(ix0[i], k); keep.push(ix0[i]); }
    ix[i - start] = k;
  }
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) {
    const a = g0.attributes[name], s = a.itemSize, arr = new a.array.constructor(keep.length * s);
    keep.forEach((v, i) => { for (let c = 0; c < s; c++) arr[i * s + c] = a.array[v * s + c]; });
    g.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  g.setIndex(new THREE.BufferAttribute(ix, 1));
  return offsetSuit(subdivide(g));
}
function offsetSuit(g) {
  // 이음선에서 갈라진 정점은 법선이 달라 띄울 때 틈이 벌어진다. 같은 자리 정점끼리 법선을 모은다.
  const pos = g.attributes.position, nor = g.attributes.normal, key = i => `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
  const sum = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = key(i), v = sum.get(k) || sum.set(k, new THREE.Vector3()).get(k);
    v.x += nor.getX(i); v.y += nor.getY(i); v.z += nor.getZ(i);
  }
  for (let i = 0; i < pos.count; i++) {
    const n = sum.get(key(i)).clone().normalize();
    nor.setXYZ(i, n.x, n.y, n.z);
    pos.setXYZ(i, pos.getX(i) + n.x * OFF, pos.getY(i) + n.y * OFF, pos.getZ(i) + n.z * OFF);
  }
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
  return g;
}
// 정점마다 어느 무리(몸통·목·왼팔·오른팔·왼다리·오른다리)인지: 가장 크게 끄는 뼈를 따라 올라가 만나는 사람 뼈로 정한다
const GROUPS = [null,
  { bones: ['hips', 'spine', 'chest', 'upperChest'], from: 'hips', to: 'neck', mirror: 1 },
  { bones: ['neck', 'head'], from: 'neck', to: 'head', mirror: 2 },
  { bones: ['leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand'], from: 'leftUpperArm', to: 'leftHand', mirror: 4 },
  { bones: ['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand'], from: 'rightUpperArm', to: 'rightHand', mirror: 3 },
  { bones: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes'], from: 'leftUpperLeg', to: 'leftFoot', mirror: 6 },
  { bones: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes'], from: 'rightUpperLeg', to: 'rightFoot', mirror: 5 },
];
function limbGroups(vrm, suit) {
  const hum = vrm.humanoid, node2g = new Map();
  GROUPS.forEach((G, g) => G && G.bones.forEach(n => { const o = hum.getRawBoneNode(n); if (o) node2g.set(o, g); }));
  const bg = suit.skeleton.bones.map(b => { for (let o = b; o; o = o.parent) if (node2g.has(o)) return node2g.get(o); return 0; });
  const SI = suit.geometry.attributes.skinIndex, SW = suit.geometry.attributes.skinWeight, n = SI.count;
  const vgrp = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let best = 0, bw = -1;
    for (let c = 0; c < 4; c++) { const w = SW.getComponent(i, c); if (w > bw) { bw = w; best = SI.getComponent(i, c); } }
    vgrp[i] = bg[best];
  }
  suit.geometry.setAttribute('grp', new THREE.BufferAttribute(Float32Array.from(vgrp), 1));
  // 뼈 방향(기본 자세, 옷 메시 좌표)
  const at = name => suit.worldToLocal(hum.getRawBoneNode(name).getWorldPosition(new THREE.Vector3()));
  const axis = GROUPS.map(G => G && at(G.to).sub(at(G.from)).normalize());
  return { vgrp, axis, mirror: GROUPS.map(G => G?.mirror ?? 0) };
}
function dressSuit(av) {
  const body = bodyPiece(av.vrm);
  const geo = suitGeometry(body);
  const painter = new Painter(renderer, geo);
  painter.fill(new THREE.Color(S.base), false);
  painter.update();
  av.graph = meshGraph(geo);
  const mat = new MToonMaterial({
    map: painter.texture, shadeMultiplyTexture: painter.texture,
    shadeColorFactor: new THREE.Color(.72, .68, .82), shadingShiftFactor: -.05, shadingToonyFactor: .82,
    rimLightingMixFactor: 1, parametricRimColorFactor: new THREE.Color(.18, .14, .24), parametricRimFresnelPowerFactor: 4, parametricRimLiftFactor: .05,
    alphaTest: .5,
  });
  mat.update(0); // 구멍 기준값(alphaTest)은 update에서야 셰이더로 간다. 이 재질은 VRM이 대신 불러 주지 않는다
  const suit = new THREE.SkinnedMesh(geo, mat);
  suit.name = 'BrushSuit';
  suit.position.copy(body.position); suit.quaternion.copy(body.quaternion); suit.scale.copy(body.scale);
  suit.frustumCulled = false;
  body.parent.add(suit);
  suit.bind(body.skeleton, body.bindMatrix);
  suit.updateMatrixWorld(true);
  av.limbs = limbGroups(av.vrm, suit);
  av.suit = suit; av.painter = painter;
}

// ---- 캐릭터 ----
async function loadAv(id) {
  if (S.avs[id]) return S.avs[id];
  $('load').classList.remove('off');
  try {
    const gltf = await loader.loadAsync('../samples/' + AV.find(a => a.id === id).file);
    const vrm = gltf.userData.vrm;
    const v0 = vrm.meta.metaVersion === '0';
    if (v0) VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse(o => { if (o.isMesh && /CLOTH/i.test(matName(o))) o.visible = false; });
    const av = { id, vrm, f: v0 ? -1 : 1 };
    vrm.scene.updateMatrixWorld(true);
    av.hip0 = vrm.humanoid.getNormalizedBoneNode('hips').position.y;
    av.top = new THREE.Box3().setFromObject(vrm.scene).max.y;
    dressSuit(av);
    return S.avs[id] = av;
  } finally { $('load').classList.add('off'); }
}
async function setAv(id) {
  const av = await loadAv(id);
  if (S.av === av) return;
  if (S.av) scene.remove(S.av.vrm.scene);
  S.av = av; scene.add(av.vrm.scene);
  const H = av.top, D = H / 2 / Math.tan(cam.fov * Math.PI / 360) * 1.15;
  orbit.target.set(0, H * .5, 0); cam.position.set(D * .15, H * .55, D);
  applyBrush();
  ui();
}

// ---- 움직임: VRM 1.0 기준 부호로 적고 0.x는 x·z를 뒤집는다 ----
function pose(av, t) {
  const h = av.vrm.humanoid, f = av.f;
  const set = (b, x, y, z) => h.getNormalizedBoneNode(b)?.rotation.set(f * x, y, f * z);
  const sn = Math.sin, cs = Math.cos, hips = h.getNormalizedBoneNode('hips');
  const br = sn(t * 1.7) * .012;
  for (const b of ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot']) set(b, 0, 0, 0);
  set('leftUpperArm', 0, 0, -1.22 - br); set('rightUpperArm', 0, 0, 1.22 + br);
  set('leftLowerArm', 0, -.15, 0); set('rightLowerArm', 0, .15, 0);
  hips.position.y = av.hip0;
  if (S.motion === 'walk') {
    const p = t * 5.4, s = sn(p), c = cs(p);
    set('leftUpperLeg', -s * .42, 0, 0); set('rightUpperLeg', s * .42, 0, 0);
    set('leftLowerLeg', Math.max(0, c) * .75 + .05, 0, 0); set('rightLowerLeg', Math.max(0, -c) * .75 + .05, 0, 0);
    set('leftFoot', s * .15, 0, 0); set('rightFoot', -s * .15, 0, 0);
    set('leftUpperArm', s * .32, 0, -1.22); set('rightUpperArm', -s * .32, 0, 1.22);
    set('hips', 0, s * .08, 0); set('spine', .04, -s * .1, 0); set('head', 0, s * .05, 0);
    hips.position.y = av.hip0 - Math.abs(c) * .018 + .006;
  } else {
    set('spine', 0, 0, sn(t * .9) * .012); set('chest', br, 0, 0); set('head', 0, sn(t * .6) * .05, 0);
  }
}

// ---- 붓 ----
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), bary = new THREE.Vector3(), tri = new THREE.Triangle();
const toRest = (s, face, point, out) => { // 움직이는 몸 위 한 점 → 기본 자세(칠 그림 기준) 위치
  const rest = s.geometry.attributes.position, { a, b, c } = face;
  s.getVertexPosition(a, A).applyMatrix4(s.matrixWorld);
  s.getVertexPosition(b, B).applyMatrix4(s.matrixWorld);
  s.getVertexPosition(c, C).applyMatrix4(s.matrixWorld);
  tri.set(A, B, C).getBarycoord(point, bary);
  return out.set(0, 0, 0)
    .addScaledVector(new THREE.Vector3().fromBufferAttribute(rest, a), bary.x)
    .addScaledVector(new THREE.Vector3().fromBufferAttribute(rest, b), bary.y)
    .addScaledVector(new THREE.Vector3().fromBufferAttribute(rest, c), bary.z);
};
function hit(x, y) {
  const av = S.av; if (!av) return null;
  const r = canvas.getBoundingClientRect();
  ndc.set((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, cam);
  av.suit.boundingSphere = null; // 움직이는 중이라 매번 다시 잰다
  // 잘린 곳은 건너뛰고 그 너머 옷을 잡는다. 되살리기만 잘린 곳을 잡는다.
  const hs = ray.intersectObject(av.suit, false);
  const h = hs.find(h => S.tool === 'mend' || av.painter.alphaAt(h.uv.x, h.uv.y) > .5);
  if (!h) return null;
  const s = av.suit, { a, b, c } = h.face;
  const p = toRest(s, h.face, h.point, new THREE.Vector3());
  const n = tri.getNormal(new THREE.Vector3());
  if (n.dot(ray.ray.direction) > 0) n.negate();
  const nr = s.geometry.attributes.normal, rn = new THREE.Vector3()
    .addScaledVector(new THREE.Vector3().fromBufferAttribute(nr, a), bary.x)
    .addScaledVector(new THREE.Vector3().fromBufferAttribute(nr, b), bary.y)
    .addScaledVector(new THREE.Vector3().fromBufferAttribute(nr, c), bary.z).normalize();
  return { rest: p, restN: rn, point: h.point, normal: n, face: h.face };
}
const ring = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .85, depthTest: false }));
ring.renderOrder = 10; ring.visible = false; scene.add(ring);
function showRing(h) {
  ring.visible = !!h;
  if (!h) return;
  ring.position.copy(h.point).addScaledVector(h.normal, .002);
  ring.lookAt(h.point.clone().add(h.normal));
  ring.scale.setScalar(S.brush.radius);
}
function applyBrush() {
  const b = S.brush, p = S.av?.painter;
  if (!p) return;
  p.setBrush({ color: new THREE.Color(b.color), opacity: b.opacity, radius: b.radius, hard: b.hard });
  p.setMode({ paint: 0, cut: 1, ring: 1, mend: 2, drop: 1 }[S.tool], S.tool !== 'ring');
}
// 좌우 같이: 몸 메시는 x=0을 기준으로 좌우가 맞다
const flipX = v => v && new THREE.Vector3(-v.x, v.y, v.z);
function dab(a, b, n) {
  const p = S.av.painter;
  p.dab(a, b, n);
  if (S.mirror) p.dab(flipX(a), flipX(b), flipX(n));
}
// 한 바퀴 자르기: 처음 누른 곳의 팔·다리(무리)와 뼈 방향을 잡고, 끈 범위만큼 뼈에 수직인 띠를 자른다
function ringAt(h) {
  const L = S.av.limbs, v = h.face.a, g = L.vgrp[v];
  if (!g) return null;
  const ax = L.axis[g], d = h.rest.dot(ax);
  return { g, ax, p0: new THREE.Vector3(), d0: d };
}
function ringCut(r, d) {
  const p = S.av.painter, L = S.av.limbs, lo = Math.min(r.d0, d), hi = Math.max(r.d0, d);
  p.ring(r.p0, r.ax, lo, hi, r.g);
  if (S.mirror) p.ring(r.p0, flipX(r.ax), lo, hi, L.mirror[r.g]);
}
function stroke(h) {
  if (S.tool === 'ring') {
    P.ring = P.ring || ringAt(h);
    if (!P.ring) return;
    // 같은 팔·다리 위에 있을 때만 띠를 늘린다(손이 몸통으로 넘어가도 몸통은 안 잘림)
    if (S.av.limbs.vgrp[h.face.a] === P.ring.g) P.ring.d1 = h.rest.dot(P.ring.ax);
    ringCut(P.ring, P.ring.d1 ?? P.ring.d0);
    return;
  }
  dab(P.last || h.rest, h.rest, h.restN); P.last = h.rest;
}
// 조각 떼기: 누른 자리에서 잘리지 않은 곳을 따라 퍼지다가 자른 선에서 멈춘다
function dropPiece(h) {
  const av = S.av, { gid, nb, n } = av.graph, geo = av.suit.geometry, U = geo.attributes.uv, P = geo.attributes.position, ix = geo.index.array;
  av.painter.syncLo();
  const ga = new Float32Array(n).fill(1);
  for (let i = 0; i < U.count; i++) { const a = av.painter.alphaAt(U.getX(i), U.getY(i)); if (a < ga[gid[i]]) ga[gid[i]] = a; }
  const inR = new Uint8Array(n), q = [];
  const seed = g => { if (ga[g] > .5 && !inR[g]) { inR[g] = 1; q.push(g); } };
  [h.face.a, h.face.b, h.face.c].forEach(v => seed(gid[v]));
  if (S.mirror) { // 반대쪽에서 가장 가까운 정점부터
    const m = flipX(h.rest); let best = 0, bd = Infinity;
    for (let i = 0; i < P.count; i++) { const d = (P.getX(i) - m.x) ** 2 + (P.getY(i) - m.y) ** 2 + (P.getZ(i) - m.z) ** 2; if (d < bd) { bd = d; best = i; } }
    seed(gid[best]);
  }
  let size = q.length;
  while (q.length) { const g = q.pop(); for (const k of nb[g]) if (!inR[k] && ga[k] > .5) { inR[k] = 1; q.push(k); size++; } }
  if (!size) return say('잘린 자리를 눌렀어요. 남아 있는 옷 위를 눌러 주세요');
  const tris = [];
  for (let t = 0; t < ix.length; t += 3) {
    const a = gid[ix[t]], b = gid[ix[t + 1]], c = gid[ix[t + 2]];
    if ((inR[a] || inR[b] || inR[c]) && (inR[a] || ga[a] <= .5) && (inR[b] || ga[b] <= .5) && (inR[c] || ga[c] <= .5)) tris.push(ix[t], ix[t + 1], ix[t + 2]);
  }
  av.painter.cutTris(tris);
  S.lastDrop = size / n;
  say(size / n > .5 ? '옷 절반 넘게 떨어졌어요. 선이 덜 닫혔다면 되돌리기(Ctrl+Z) 후 선을 이어 주세요' : '떼어 냈어요');
}
let sayT = 0;
function say(t) {
  $('tag').textContent = t; clearTimeout(sayT);
  sayT = setTimeout(() => { $('tag').textContent = TOOLS.find(x => x[0] === S.tool)[2]; }, 3500);
}

const P = { down: false, x: 0, y: 0, last: null, over: false };
// 캡처 단계에서 먼저 받아, 옷 위를 눌렀으면 칠하고 빈 곳이면 화면 돌리기에 넘긴다.
stage.addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.target !== canvas) return;
  const h = hit(e.clientX, e.clientY);
  orbit.enabled = !h;
  if (!h) return;
  canvas.setPointerCapture(e.pointerId);
  if (S.tool === 'drop') { orbit.enabled = true; dropPiece(h); return; }
  P.down = true; P.x = e.clientX; P.y = e.clientY; P.last = null; P.ring = null;
  S.av.painter.begin(); stroke(h);
}, { capture: true });
canvas.addEventListener('pointermove', e => { P.x = e.clientX; P.y = e.clientY; P.over = true; });
canvas.addEventListener('pointerleave', () => { P.over = false; });
const up = () => { if (P.down) { S.av.painter.end(); P.down = false; P.last = null; P.ring = null; } orbit.enabled = true; };
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); S.av?.painter.undo(); } });

// ---- 그리기 반복 ----
const fps = { n: 0, t0: performance.now(), v: 0 };
let last = performance.now();
function loop(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  S.t += dt;
  const av = S.av;
  if (av) {
    pose(av, S.t); av.vrm.update(dt);
    av.vrm.scene.updateMatrixWorld(true);
    // 커서가 가만히 있어도 몸이 움직이면 그 아래를 계속 칠한다(영상처럼)
    const h = (P.down || P.over) ? hit(P.x, P.y) : null;
    showRing(h);
    if (P.down && h) stroke(h);
    else if (P.down) P.last = null;
    av.painter.update();
  }
  orbit.update();
  renderer.render(scene, cam);
  fps.n++;
  if (now - fps.t0 > 1000) { fps.v = Math.round(fps.n * 1000 / (now - fps.t0)); fps.n = 0; fps.t0 = now; $('fps').textContent = `${fps.v} fps`; }
  S.fps = fps.v;
  requestAnimationFrame(loop);
}

// ---- 옆 판 ----
function ui() {
  const b = S.brush;
  $('panel-body').innerHTML = `
    <h3>도구</h3><div class="row">${TOOLS.map(([k, n]) => `<button class="chip" data-tool="${k}" aria-pressed="${S.tool === k}">${n}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px"><button class="chip" id="mirror" aria-pressed="${S.mirror}">좌우 같이</button></div>
    <h3>캐릭터</h3><div class="row">${AV.map(a => `<button class="chip" data-av="${a.id}" aria-pressed="${S.av?.id === a.id}">${a.label}</button>`).join('')}</div>
    <h3>움직임</h3><div class="row"><button class="chip" data-mo="walk" aria-pressed="${S.motion === 'walk'}">걷기</button><button class="chip" data-mo="idle" aria-pressed="${S.motion === 'idle'}">가만히</button></div>
    <h3>붓 색</h3><div class="row sw">${COLORS.map(c => `<button class="dot" data-col="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${b.color === c}"></button>`).join('')}
      <label class="dot pick" style="--c:${b.color}" aria-label="다른 색"><input type="color" id="pick" value="${b.color}"></label></div>
    <h3>붓 크기 <output>${Math.round(b.radius * 200)}cm</output></h3><input type="range" id="rad" min=".004" max=".12" step=".002" value="${b.radius}">
    <h3>가장자리 <output>${b.hard > .85 ? '또렷하게' : b.hard < .3 ? '흐리게' : '중간'}</output></h3><input type="range" id="hard" min=".05" max=".98" step=".01" value="${b.hard}">
    <h3>진하기 <output>${Math.round(b.opacity * 100)}%</output></h3><input type="range" id="op" min=".1" max="1" step=".05" value="${b.opacity}">
    <h3>바탕 옷 색 <small>(칠한 것만 지움)</small></h3><div class="row">${BASES.map(([c, n]) => `<button class="chip" data-base="${c}"><i style="background:${c}"></i>${n}</button>`).join('')}</div>
    <div class="row end"><button class="ghost" id="undo">되돌리기 (Ctrl+Z)</button></div>`;
}
$('panel-body').addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.av) { await setAv(t.dataset.av); }
  else if (t.dataset.tool) { S.tool = t.dataset.tool; applyBrush(); ui(); say(TOOLS.find(x => x[0] === S.tool)[2]); }
  else if (t.id === 'mirror') { S.mirror = !S.mirror; ui(); }
  else if (t.dataset.mo) { S.motion = t.dataset.mo; ui(); }
  else if (t.dataset.col) { S.brush.color = t.dataset.col; applyBrush(); ui(); }
  else if (t.dataset.base) { S.base = t.dataset.base; S.av.painter.snapshot(); S.av.painter.fill(new THREE.Color(S.base)); }
  else if (t.id === 'undo') S.av?.painter.undo();
});
$('panel-body').addEventListener('input', e => {
  const t = e.target, b = S.brush;
  if (t.id === 'pick') { b.color = t.value; applyBrush(); t.parentElement.style.setProperty('--c', t.value); return; }
  if (t.id === 'rad') b.radius = +t.value;
  if (t.id === 'hard') b.hard = +t.value;
  if (t.id === 'op') b.opacity = +t.value;
  applyBrush();
  const o = t.previousElementSibling?.querySelector('output');
  if (o) o.textContent = t.id === 'rad' ? `${Math.round(b.radius * 200)}cm` : t.id === 'op' ? `${Math.round(b.opacity * 100)}%` : (b.hard > .85 ? '또렷하게' : b.hard < .3 ? '흐리게' : '중간');
});

fit();
requestAnimationFrame(loop);
setAv('D').then(() => { S.ready = true; }).catch(e => { console.error(e); $('load').textContent = '캐릭터를 받지 못했어요. 새로고침해 주세요'; });

// 점검 스크립트용: 뼈 위치를 화면 좌표로
S.screenOf = name => {
  const o = S.av.vrm.humanoid.getRawBoneNode(name), p = o.getWorldPosition(new THREE.Vector3()).project(cam), r = canvas.getBoundingClientRect();
  return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
};
S.cam = cam; S.orbit = orbit;
