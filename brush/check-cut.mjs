// 2단계 자르기 점검: 반팔(팔꿈치 아래 자르고 아래팔 떼기)·반바지(무릎 위 자르고 정강이 떼기)·목선 파기를 좌우 같이로 하고 사진을 남긴다.
// PLAYWRIGHT=<playwright 경로> node brush/check-cut.mjs out/brush-cut   (서버: 저장소 폴더에서 python -m http.server 8123 --bind 127.0.0.1)
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const out = process.argv[2] || 'out/brush-cut';
const av = process.argv[3] || 'D';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
await page.goto('http://127.0.0.1:8123/brush/index.html');
await page.waitForFunction(() => window.__T?.ready, null, { timeout: 90000 });
if (av !== 'D') { await page.click(`[data-av="${av}"]`); await page.waitForFunction(a => window.__T.av?.id === a, av, { timeout: 90000 }); }
await page.click('[data-mo="idle"]');
await page.waitForTimeout(1500);
const info = await page.evaluate(() => { const g = window.__T.av.suit.geometry; g.computeBoundingBox(); const b = g.boundingBox; return { tris: g.index.count / 3, xmin: b.min.x.toFixed(3), xmax: b.max.x.toFixed(3), fps: window.__T.fps }; });
console.log('suit', JSON.stringify(info));

const at = n => page.evaluate(n => window.__T.screenOf(n), n);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const tool = t => page.click(`[data-tool="${t}"]`);
const radius = r => page.evaluate(r => { const i = document.getElementById('rad'); i.value = r; i.dispatchEvent(new Event('input', { bubbles: true })); }, r);
const drag = async pts => {
  await page.mouse.move(pts[0].x, pts[0].y); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 10 });
  await page.mouse.up(); await page.waitForTimeout(150);
};
const click = async p => { await page.mouse.click(p.x, p.y); await page.waitForTimeout(250); };
const tag = () => page.textContent('#tag');

// 반팔
await tool('ring'); await radius(.02);
const elb = await at('leftLowerArm'), hand = await at('leftHand');
const c1 = lerp(elb, hand, .12);
await drag([c1, lerp(elb, hand, .2)]);
await tool('drop'); await click(lerp(elb, hand, .6));
console.log('sleeve drop', (await page.evaluate(() => window.__T.lastDrop))?.toFixed(3), await tag());
// 반바지
await tool('ring'); await radius(.02);
const hip = await at('leftUpperLeg'), knee = await at('leftLowerLeg'), foot = await at('leftFoot');
const c2 = lerp(knee, hip, .3);
// 일부러 옆으로 넘겨 그어 본다: 다른 다리·몸통은 안 잘려야 한다
await drag([c2, lerp(knee, hip, .2), { x: c2.x - 120, y: c2.y }]);
await tool('drop'); await click(lerp(knee, foot, .45));
console.log('leg drop', (await page.evaluate(() => window.__T.lastDrop))?.toFixed(3), await tag());
// 목선: 앞판만 U자로
await tool('cut'); await radius(.03);
const neck = await at('neck'), chest = await at('upperChest').catch(() => null) || await at('chest');
const dy = (chest.y - neck.y);
await drag([{ x: neck.x - 38, y: neck.y + dy * .15 }, { x: neck.x - 22, y: neck.y + dy * .7 }, { x: neck.x, y: neck.y + dy * .9 }, { x: neck.x + 22, y: neck.y + dy * .7 }, { x: neck.x + 38, y: neck.y + dy * .15 }]);
await page.mouse.move(5, 5);
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/1-front.png` });

const view = async (dx, dz, bone = 'spine', near = 1) => {
  await page.evaluate(([dx, dz, bone, near]) => { const T = window.__T; const c = T.av.vrm.humanoid.getRawBoneNode(bone).getWorldPosition(T.cam.position.clone()); T.orbit.target.copy(c); T.cam.position.set(c.x + dx * near, c.y + .05, c.z + dz * near); T.orbit.update(); }, [dx, dz, bone, near]);
  await page.waitForTimeout(500);
};
await view(0, 3.6, 'hips'); await page.screenshot({ path: `${out}/2-full-front.png` });
await view(3.6, 0, 'hips'); await page.screenshot({ path: `${out}/3-full-side.png` });
await view(0, -3.6, 'hips'); await page.screenshot({ path: `${out}/4-full-back.png` });
await view(.5, 1.1, 'upperChest'); await page.screenshot({ path: `${out}/5-neck-close.png` });
// 되살리기: 오른 정강이 일부를 다시 메움
await view(0, 3.6, 'hips');
await tool('mend'); await radius(.04);
const kR = await at('rightLowerLeg'), fR = await at('rightFoot');
const m1 = lerp(kR, fR, .55);
await page.evaluate(() => { window.__T.mirror = false; });
await drag([{ x: m1.x - 15, y: m1.y }, { x: m1.x + 15, y: m1.y }]);
await page.mouse.move(5, 5); await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/6-mend.png` });
// 걷기 중 모습과 속도
await page.click('[data-mo="walk"]');
await page.waitForTimeout(2200);
console.log('fps walk', await page.evaluate(() => window.__T.fps));
await page.screenshot({ path: `${out}/7-walk.png` });
// 되돌리기 끝까지 → 처음 모습
for (let i = 0; i < 9; i++) await page.keyboard.press('Control+z');
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/8-undo.png` });
console.log('errors', errs.length ? '\n' + errs.join('\n') : 0);
await browser.close();
