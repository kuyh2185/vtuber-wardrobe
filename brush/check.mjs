// 붓 시험판 점검: 불러오기 오류, 프레임 수, 걷는 중 칠하기, 이음선, 되돌리기를 사진으로 남긴다.
// PLAYWRIGHT=<playwright 경로> node brush/check.mjs out/brush   (서버: 저장소 폴더에서 python -m http.server 8123 --bind 127.0.0.1)
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const out = process.argv[2] || 'out/brush';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
await page.goto('http://127.0.0.1:8123/brush/index.html');
await page.waitForFunction(() => window.__T?.ready, null, { timeout: 90000 });
await page.waitForTimeout(2500);
const gl = await page.evaluate(() => { const c = document.querySelector('canvas').getContext('webgl2'); const d = c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?'; });
console.log('gpu', gl, 'fps idle-walk', await page.evaluate(() => window.__T.fps));
await page.screenshot({ path: `${out}/1-start.png` });

const at = n => page.evaluate(n => window.__T.screenOf(n), n);
const drag = async (pts, hold = 0) => {
  await page.mouse.move(pts[0].x, pts[0].y); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 8 });
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up();
};
// 1) 흰색으로 왼다리 허벅지→정강이 세로 줄
await page.evaluate(() => { const T = window.__T; T.brush.color = '#f6f1ea'; T.brush.radius = .03; T.brush.hard = .6; document.querySelector('[data-col="#f6f1ea"]').click(); });
const hipL = await at('leftUpperLeg'), kneeL = await at('leftLowerLeg'), footL = await at('leftFoot');
await drag([{ x: hipL.x, y: hipL.y + 20 }, kneeL, { x: (kneeL.x + footL.x) / 2, y: (kneeL.y + footL.y) / 2 }]);
// 3) 노랑으로 오른 정강이 위에 커서를 멈춘 채 1.5초(몸이 움직이며 칠해지는지)
await page.evaluate(() => document.querySelector('[data-col="#e5bc63"]').click());
const kneeR = await at('rightLowerLeg'), footR = await at('rightFoot');
const mid = { x: (kneeR.x + footR.x) / 2, y: (kneeR.y + footR.y) / 2 };
await drag([mid, { x: mid.x + 1, y: mid.y }], 1500);
await page.waitForTimeout(1200);
const fpsPaint = await page.evaluate(() => window.__T.fps);
console.log('fps after paint', fpsPaint);
await page.screenshot({ path: `${out}/2-painted-front.png` });
// 뒤에서
await page.evaluate(() => { const T = window.__T; const t = T.orbit.target; T.cam.position.set(-.4, t.y + .1, -3.9); T.orbit.update(); });
await page.waitForTimeout(600);
await page.screenshot({ path: `${out}/3-back.png` });
// 가만히 세우고 이음선 시험: 앞·옆·뒤에서 몸통을 가로질러 긋는다
await page.evaluate(() => document.querySelector('[data-mo="idle"]').click());
await page.waitForTimeout(500);
const view = async (dx, dz) => {
  await page.evaluate(([dx, dz]) => { const T = window.__T; const c = T.av.vrm.humanoid.getRawBoneNode('spine').getWorldPosition(T.cam.position.clone()); c.y += .08; T.orbit.target.copy(c); T.cam.position.set(c.x + dx, c.y + .02, c.z + dz); T.orbit.update(); }, [dx, dz]);
  await page.waitForTimeout(500);
};
const across = async (col, y) => {
  await page.evaluate(c => document.querySelector(`[data-col="${c}"]`).click(), col);
  await drag([{ x: 490, y }, { x: 300, y }, { x: 90, y }, { x: 490, y: y + 1 }, { x: 690, y }, { x: 890, y }]);
};
await view(0, 1.1); await across('#ff5c9a', 330);
await view(1.1, 0); await across('#5fb8ff', 420);
await view(0, -1.1); await across('#7ad39b', 510);
for (const [n, dx, dz] of [['front', 0, 1.1], ['side', 1.1, 0], ['back', 0, -1.1], ['side2', -1.1, 0]]) { await view(dx, dz); await page.mouse.move(5, 5); await page.screenshot({ path: `${out}/4-seam-${n}.png` }); }
// 되돌리기 끝까지 → 처음 색
for (let i = 0; i < 9; i++) await page.keyboard.press('Control+z');
await view(0, 1.1); await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/5-undo.png` });
console.log('errors', errs.length ? '\n' + errs.join('\n') : 0);
await browser.close();
