// 学区房详情里的「地块 3D」:地形(政府 1 米高程格网 terrain.grid,只取地块周围一小圈)+ 地块边界 + 房屋 + 方位 / 日照。
// 由 schoolhomes.js 的 sh3dInit 用 import() 按需加载(ES 模块;Three.js 在 static/vendor/three/,不走外网)。
// 坐标:数据里 x 东、y 北(米,相对地块中心);场景里 X = x、Z = −y、Y = 海拔 − 这一片的最低海拔(不放大)。
// 两种房屋画法:
//   体块    OpenStreetMap 的平面轮廓按层数拉高(每层 2.7 米 + 示意屋顶)。邻居一律一层。
//   详细    it.model3d(core/sh_model3d.py 读户型图得到的分层房间):楼板、全高的墙、走道、楼梯、四面坡屋顶;自动摆到和房屋轮廓重合最多的位置(见 placeFit)。
// 房子落在哪个高度是推的(2026-12-08 改;以前两层以上一律贴最低处,整层埋在土里,和照片对不上):底层地面取房屋脚下原地面的偏高位置(60% 分位),
// 再把房屋脚下和外面一圈比它高的地面挖平成台地(carve,坡上一侧留一道土坎),比它低的一侧画成垫高的基础。这样和实景一样是「坐在平台上」,没有埋在土里的房间。
// 土地默认半透明,好看出哪一部分在地面以下;房屋四周那圈棕色的线是地面和外墙相交的位置。
import * as THREE from '../vendor/three/three.module.min.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

const DIR8 = { '北': 0, '东北': 45, '东': 90, '东南': 135, '南': 180, '西南': 225, '西': 270, '西北': 315 };
const SUN = { am: [50, 32], noon: [0, 52], pm: [310, 32] };      // [方位角(从北顺时针), 高度角]:南半球太阳在北边,取春秋分前后的大致位置
const FLOOR_H = 2.7, MARGIN = 5;
const ROOM_COL = { bed: '#c7d2fe', living: '#fde68a', dining: '#fcd34d', kitchen: '#fdba74', bath: '#a5f3fc', laundry: '#bae6fd', garage: '#d1d5db', study: '#ddd6fe',
  hall: '#f1f5f9', stairs: '#a8a29e', wardrobe: '#e9d5ff', outdoor: '#d6d3d1', other: '#e7e5e4' };

function label(text, opt) {
  opt = opt || {};
  const fs = 44, pad = 12, c = document.createElement('canvas'), g = c.getContext('2d'), font = '600 ' + fs + 'px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + pad * 2, h = fs + pad * 2;
  c.width = w; c.height = h; g.font = font;
  if (opt.bg) { g.fillStyle = opt.bg; g.beginPath(); g.roundRect(0, 0, w, h, 14); g.fill(); }
  g.textBaseline = 'middle'; g.lineJoin = 'round';
  if (!opt.bg) { g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 9; g.strokeText(text, pad, h / 2 + 2); }
  g.fillStyle = opt.color || '#0f172a'; g.fillText(text, pad, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const H = opt.size || 1.6; sp.scale.set(H * w / h, H, 1); sp.renderOrder = 10;
  return sp;
}
function pip(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function areaOf(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(a) / 2; }
function centroid(p) { return p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]); }
function longAxisBearing(p) {      // 轮廓长轴的方位角(度,从北顺时针,0–180)
  const c = centroid(p); let sxx = 0, syy = 0, sxy = 0;
  p.forEach(q => { const x = q[0] - c[0], y = q[1] - c[1]; sxx += x * x; syy += y * y; sxy += x * y; });
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);      // 长轴和东方向的夹角(逆时针)
  return ((90 - th * 180 / Math.PI) % 180 + 180) % 180;
}

export function mount(el, it) {
  const t = it.terrain || {}, G0 = t.grid;
  if (!G0 || !G0.z || !G0.rows || !G0.cols) return null;
  const shape = (it.drv || {}).shape || {}, sk = shape.sketch || (it.drv || {}).near || {};
  const parcel = (sk.parcel || []).length > 2 ? sk.parcel : null;
  const owns = (sk.buildings || []).filter(b => b.length > 2).sort((a, b) => areaOf(b) - areaOf(a));
  const st = { sun: 'noon', spin: false, glass: true, detail: !!(it.model3d && (it.model3d.levels || []).length), level: 'all', model: it.model3d || null, roof: true, cut: false };
  // 只取地块(没有就取本房 / 房源坐标)周围 MARGIN 米的那一小块格网
  const span = p => Math.max(Math.max.apply(null, p.map(q => q[0])) - Math.min.apply(null, p.map(q => q[0])), Math.max.apply(null, p.map(q => q[1])) - Math.min.apply(null, p.map(q => q[1])));
  const big = parcel && owns[0] && span(parcel) > Math.max(45, span(owns[0]) * 2.2);      // 地块比房子大很多(后排地带长车道、大地块):围着房子取景,地块只露出一部分
  const pad = big ? 9 : MARGIN, foc = big ? owns[0] : (parcel || (owns[0] ? owns[0] : [[-12, -12], [12, 12]]));
  const fx0 = Math.min.apply(null, foc.map(q => q[0])) - pad, fx1 = Math.max.apply(null, foc.map(q => q[0])) + pad, fy0 = Math.min.apply(null, foc.map(q => q[1])) - pad, fy1 = Math.max.apply(null, foc.map(q => q[1])) + pad;
  const c0 = Math.max(0, Math.floor((fx0 - G0.x0) / G0.cell)), c1 = Math.min(G0.cols - 1, Math.ceil((fx1 - G0.x0) / G0.cell)), r0 = Math.max(0, Math.floor((G0.y0 - fy1) / G0.cell)), r1 = Math.min(G0.rows - 1, Math.ceil((G0.y0 - fy0) / G0.cell));
  if (c1 - c0 < 2 || r1 - r0 < 2) return null;
  const cell = G0.cell, rows = r1 - r0 + 1, cols = c1 - c0 + 1, Z = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) Z[r * cols + c] = G0.z[(r + r0) * G0.cols + c + c0];
  const Z0 = Float32Array.from(Z);      // 原始地面;Z 是挖出房屋台地之后的(见 carve),地形、等高线、贴地的线都用 Z
  let zmin = Infinity, zmax = -Infinity; Z.forEach(v => { if (v < zmin) zmin = v; if (v > zmax) zmax = v; });
  const gx0 = G0.x0 + c0 * cell, gy0 = G0.y0 - r0 * cell, gx1 = gx0 + (cols - 1) * cell, gy1 = gy0 - (rows - 1) * cell;
  const R = Math.max(gx1 - gx0, gy0 - gy1) / 2, cx = (gx0 + gx1) / 2, cy = (gy0 + gy1) / 2;
  const elevIn = (Z, x, y) => {
    let fc = (x - gx0) / cell, fr = (gy0 - y) / cell;
    fc = Math.max(0, Math.min(cols - 1.001, fc)); fr = Math.max(0, Math.min(rows - 1.001, fr));
    const c = Math.floor(fc), r = Math.floor(fr), u = fc - c, v = fr - r;
    return (Z[r * cols + c] * (1 - u) + Z[r * cols + c + 1] * u) * (1 - v) + (Z[(r + 1) * cols + c] * (1 - u) + Z[(r + 1) * cols + c + 1] * u) * v;
  };
  const elev = (x, y) => elevIn(Z, x, y);
  const Y = (x, y) => elev(x, y) - zmin;
  const P = (x, y, up) => new THREE.Vector3(x, Y(x, y) + (up || 0), -y);
  const inGrid = (x, y) => x >= gx0 && x <= gx1 && y <= gy0 && y >= gy1;

  const W = el.clientWidth || 560, Hh = el.clientHeight || 420;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(W, Hh);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.innerHTML = ''; el.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#eaf2fb');
  const camera = new THREE.PerspectiveCamera(36, W / Hh, 0.3, R * 40);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.minDistance = 4; controls.maxDistance = R * 8;
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9c4b0', 1.15));
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  const sc = sun.shadow.camera; sc.left = -R * 1.6; sc.right = R * 1.6; sc.top = R * 1.6; sc.bottom = -R * 1.6; sc.near = 1; sc.far = R * 10;
  scene.add(sun); scene.add(sun.target);
  let world = null, focus = new THREE.Vector3(), bury = null;

  function storeys() {
    const lv = (it.ai || {}).levels;
    if (lv === '单层') return [1, '描述里说是单层'];
    if (lv === '双层') return [2, '描述里说是双层'];
    if (lv === '三层及以上') return [3, '描述里说是三层或以上'];
    const fa = (it.drv || {}).floor_area || it.floor_area, ba = shape.bld_area;
    if (fa && ba) return [Math.max(1, Math.min(3, Math.round(fa / ba))), '按建筑面积 ÷ 占地面积估的'];
    return [1, '没有层数信息，按一层画'];
  }
  // 本房落地:polys = 房屋的平面(体块是轮廓,详细是每间房的四角)。按原地面定底层高度 f0,再把脚下和外面一圈高出 f0 的地面挖平。
  // 返回 { lo, hi, f0, cut }(都是相对 zmin 的高度;lo / hi = 房屋脚下原地面的最低 / 最高处)
  const APRON = 1.5, BATTER = 2.2, SEAT_Q = 0.6;
  function carve(polys) {
    const hs = [];
    polys.forEach(pts => { for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
      for (let j = 0; j < k; j++) { const x = a[0] + (b[0] - a[0]) * j / k, y = a[1] + (b[1] - a[1]) * j / k; if (inGrid(x, y)) hs.push(elevIn(Z0, x, y) - zmin); } } });
    const inside = (x, y) => polys.some(p => pip(x, y, p));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (inside(gx0 + c * cell, gy0 - r * cell)) hs.push(Z0[r * cols + c] - zmin);
    if (!hs.length) return null;
    hs.sort((a, b) => a - b);
    const lo = hs[0], hi = hs[hs.length - 1], f0 = hs[Math.min(hs.length - 1, Math.round((hs.length - 1) * SEAT_Q))], pad = f0 + zmin - 0.04;
    const dseg = (x, y, a, b) => { const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy, t = L ? Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L)) : 0; return Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t); };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, x = gx0 + c * cell, y = gy0 - r * cell; if (Z[i] <= pad) continue;
      let d = 0;
      if (!inside(x, y)) { d = Infinity; polys.forEach(p => { for (let k = 0; k < p.length; k++) d = Math.min(d, dseg(x, y, p[k], p[(k + 1) % p.length])); }); }
      if (d >= APRON + BATTER) continue;
      const u = d <= APRON ? 0 : (d - APRON) / BATTER, w = 1 - u * u * (3 - 2 * u);
      Z[i] = Math.min(Z[i], Z0[i] - (Z0[i] - pad) * w);
    }
    return { lo: lo, hi: hi, f0: f0, cut: hi - f0 > 0.3 };
  }
  // 邻居:一圈轮廓 → 周围地面的最低 / 最高处,坐在最高处
  function seat(pts, n) {
    const ys = [];
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]))); for (let j = 0; j < k; j++) ys.push(Y(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k)); }
    const lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), cut = n >= 2 && hi - lo > 1.0;
    return { lo: lo, hi: hi, f0: cut ? lo : hi, cut: cut };
  }
  function extrude(pts, y0, y1, color, opacity) {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(q => new THREE.Vector2(q[0], q[1]))), { depth: y1 - y0, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: color, side: THREE.DoubleSide, transparent: opacity != null, opacity: opacity == null ? 1 : opacity }));
    m.castShadow = true; m.receiveShadow = true; return m;
  }
  function loopLine(pts, yOf, color) {      // 沿轮廓的一圈线;yOf(x, y) 给高度
    const v = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
      for (let j = 0; j < k; j++) { const x0 = a[0] + (b[0] - a[0]) * j / k, y0 = a[1] + (b[1] - a[1]) * j / k, x1 = a[0] + (b[0] - a[0]) * (j + 1) / k, y1 = a[1] + (b[1] - a[1]) * (j + 1) / k; v.push(x0, yOf(x0, y0), -y0, x1, yOf(x1, y1), -y1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: color, depthTest: false, transparent: true })); l.renderOrder = 6; return l;
  }
  function house(pts, n, own, mySeat) {       // 体块:基础(架空时)+ 墙体 + 每层的楼面线 + 地面线 + 示意屋顶
    const g = new THREE.Group(), s = mySeat || seat(pts, n), c = centroid(pts), top = s.f0 + n * FLOOR_H, roofH = own ? 1.5 : 1.2;
    if (s.f0 - s.lo > 0.3) g.add(extrude(pts, s.lo - 0.3, s.f0, '#9ca3af'));
    g.add(extrude(pts, s.f0, top, own ? '#fbf6ea' : '#cbd5e1', own ? null : 0.3));
    if (!own) { g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.material.depthWrite = false; o.renderOrder = 1; } }); g.userData = { top: top, c: c, seat: s }; return g; }      // 邻居:只画半透明的墙体,不画屋顶、不投影,免得挡住本房
    if (own) {
      for (let k = 0; k <= n; k++) g.add(loopLine(pts, () => s.f0 + k * FLOOR_H, k === 0 ? '#1e293b' : '#64748b'));
      g.add(loopLine(pts, (x, y) => Y(x, y) + 0.03, '#92400e'));
    }
    const k = 0.42, q2 = pts.map(q => [c[0] + (q[0] - c[0]) * k, c[1] + (q[1] - c[1]) * k]), pos = [];
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length, a = [pts[i][0], top, -pts[i][1]], b = [pts[j][0], top, -pts[j][1]], d = [q2[j][0], top + roofH, -q2[j][1]], e = [q2[i][0], top + roofH, -q2[i][1]];
      pos.push.apply(pos, [].concat(a, b, d, a, d, e));
    }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.computeVertexNormals();
    const rmat = new THREE.MeshLambertMaterial({ color: own ? '#b4532a' : '#aab2bd', side: THREE.DoubleSide });
    const rm = new THREE.Mesh(rg, rmat); rm.castShadow = true; g.add(rm);
    const cap = new THREE.ShapeGeometry(new THREE.Shape(q2.map(q => new THREE.Vector2(q[0], q[1])))); cap.rotateX(-Math.PI / 2); cap.translate(0, top + roofH, 0);
    const cm = new THREE.Mesh(cap, rmat); cm.castShadow = true; g.add(cm);
    g.userData = { top: top + roofH, c: c, seat: s };
    return g;
  }
  // ---------- 详细:按户型图建完整的房子(楼板、全高的墙、走道、楼梯、屋顶),摆到地图上的房屋轮廓上 ----------
  // 摆放(placeFit):户型图上的指北针经常读错,所以朝向以房屋轮廓为准——取轮廓主要边的方向,4 个朝向 × 几档缩放 × 平移里挑和轮廓重合度(交并比)最高的;
  // 重合度差不多时,再看指北针和「车库朝街道」。用户点过「转 90°」(M.rot 有值)就固定那个朝向,只调缩放和位置。
  const isIn = r => r.t !== 'outdoor' && r.t !== 'void';
  function mainRooms(M) {      // 最底层里连成一片的主体(独立的棚屋、附属建筑不参与摆放);返回 {ind: 主体室内, out: 贴着主体的露台}
    const lv0 = (M.levels || []).filter(l => l.order === 0), rooms = [].concat.apply([], lv0.map(l => l.rooms)), ind = rooms.filter(isIn);
    const touch = (a, b) => a.x0 <= b.x1 + 0.6 && b.x0 <= a.x1 + 0.6 && a.y0 <= b.y1 + 0.6 && b.y0 <= a.y1 + 0.6;
    const comp = new Array(ind.length).fill(-1); let nc = 0;
    for (let i = 0; i < ind.length; i++) { if (comp[i] >= 0) continue; const q = [i]; comp[i] = nc; while (q.length) { const a = q.pop(); for (let b = 0; b < ind.length; b++) if (comp[b] < 0 && touch(ind[a], ind[b])) { comp[b] = nc; q.push(b); } } nc++; }
    const area = new Array(nc).fill(0); ind.forEach((r, i) => { area[comp[i]] += (r.x1 - r.x0) * (r.y1 - r.y0); });
    const best = area.indexOf(Math.max.apply(null, area)), main = ind.filter((r, i) => comp[i] === best);
    ind.forEach((r, i) => { r._det = comp[i] !== best; });
    return { ind: main, out: rooms.filter(r => r.t === 'outdoor' && main.some(m => touch(m, r))) };
  }
  function placeFit(M) {
    const mr = mainRooms(M), ind = mr.ind;
    const pc = [(Math.min.apply(null, ind.map(r => r.x0)) + Math.max.apply(null, ind.map(r => r.x1))) / 2, (Math.min.apply(null, ind.map(r => r.y0)) + Math.max.apply(null, ind.map(r => r.y1))) / 2];
    const fp = owns[0];
    if (!fp) return { beta: -(M.north_deg || 0) + (M.rot || 0), s: 1, c: [0, 0], pc: pc, iou: null, ind: ind };
    const fc = [(Math.min.apply(null, fp.map(q => q[0])) + Math.max.apply(null, fp.map(q => q[0]))) / 2, (Math.min.apply(null, fp.map(q => q[1])) + Math.max.apply(null, fp.map(q => q[1]))) / 2], aF = areaOf(fp);
    let sx = 0, sy = 0;      // 轮廓主要边的方向(按边长加权,90° 一个周期)
    for (let i = 0; i < fp.length; i++) { const a = fp[i], b = fp[(i + 1) % fp.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), an = Math.atan2(b[1] - a[1], b[0] - a[0]) * 4; sx += L * Math.cos(an); sy += L * Math.sin(an); }
    const base = 90 - Math.atan2(sy, sx) / 4 * 180 / Math.PI;
    const pts = rs => { const o = []; rs.forEach(r => { const nx = Math.max(1, Math.round((r.x1 - r.x0) / 0.9)), ny = Math.max(1, Math.round((r.y1 - r.y0) / 0.9)), w = (r.x1 - r.x0) * (r.y1 - r.y0) / (nx * ny); for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) o.push([r.x0 + (r.x1 - r.x0) * (a + 0.5) / nx - pc[0], r.y0 + (r.y1 - r.y0) * (b + 0.5) / ny - pc[1], w]); }); return o; };
    const variants = [pts(ind)].concat(mr.out.length ? [pts(ind.concat(mr.out))] : []).map(p => ({ p: p, a: p.reduce((t, q) => t + q[2], 0) }));
    const garage = ind.filter(r => r.t === 'garage')[0], gv = garage ? [(garage.x0 + garage.x1) / 2 - pc[0], (garage.y0 + garage.y1) / 2 - pc[1]] : null;
    const sd = DIR8[shape.street_dir] != null && !shape.rear ? DIR8[shape.street_dir] * Math.PI / 180 : null;
    const iou = (V, be, sc, dx, dy) => { const cb = Math.cos(be) * sc, sb = Math.sin(be) * sc; let I = 0; for (let k = 0; k < V.p.length; k++) { const q = V.p[k]; if (pip(fc[0] + dx + q[0] * cb + q[1] * sb, fc[1] + dy - q[0] * sb + q[1] * cb, fp)) I += q[2] * sc * sc; } return I / (aF + V.a * sc * sc - I); };
    const rots = M.rot != null ? [M.rot] : [0, 90, 180, 270].map(k => base + k);
    let best = null;
    rots.forEach(deg => {
      const be = deg * Math.PI / 180;
      let bonus = 0;
      if (M.rot == null) {
        if (M.north_deg != null) bonus += 0.02 * Math.cos((deg + M.north_deg) * Math.PI / 180);
        if (gv && sd != null) { const ge = gv[0] * Math.cos(be) + gv[1] * Math.sin(be), gn = -gv[0] * Math.sin(be) + gv[1] * Math.cos(be), L = Math.hypot(ge, gn) || 1; bonus += 0.03 * (ge * Math.sin(sd) + gn * Math.cos(sd)) / L; }
      }
      variants.forEach(V => [0.95, 1.0, 1.05, 1.1, 1.15, 1.2].forEach(sc => {
        let loc = { v: -1, dx: 0, dy: 0 };
        for (let dx = -5; dx <= 5; dx++) for (let dy = -5; dy <= 5; dy++) { const v = iou(V, be, sc, dx, dy); if (v > loc.v) loc = { v: v, dx: dx, dy: dy }; }
        const c0 = { dx: loc.dx, dy: loc.dy };
        for (let dx = c0.dx - 0.75; dx <= c0.dx + 0.76; dx += 0.25) for (let dy = c0.dy - 0.75; dy <= c0.dy + 0.76; dy += 0.25) { const v = iou(V, be, sc, dx, dy); if (v > loc.v) loc = { v: v, dx: dx, dy: dy }; }
        if (!best || loc.v + bonus > best.score) best = { score: loc.v + bonus, iou: loc.v, beta: deg, s: sc, c: [fc[0] + loc.dx, fc[1] + loc.dy] };
      }));
    });
    return { beta: best.beta, s: best.s, c: best.c, pc: pc, iou: best.iou, ind: ind };
  }
  // 每间房实际在第几层(r._e,0 起):户型图上写的「1st / 2nd / 3rd Floor」不一定是一层压一层——错层的房子常常是两翼各两层、图上却编成三层。
  // 所以上面的楼层一律「落」到它正下方的房间上:同一张楼层图里连成一片的房间算一块,正下方压着谁就比谁高一层;下面什么都没有的(户型图没对齐)按图上的层序。
  function settle(M) {
    const lvls = (M.levels || []).slice().sort((a, b) => a.order - b.order), placed = [];
    const touch = (a, b) => a.x0 <= b.x1 + 0.4 && b.x0 <= a.x1 + 0.4 && a.y0 <= b.y1 + 0.4 && b.y0 <= a.y1 + 0.4;
    const over = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    lvls.forEach(lv => {
      // 对位:上层和下层在户型图上是分开画的,靠楼梯对出来的位置常差一两米。外墙一般是上下对齐的,所以在 ±2.5 米里挪一挪,挪到压在下层上的面积最大(挪得越远扣一点分);多压不了多少就不动。
      if (lv.order > 0 && placed.length && !lv._snap) {
        const up = lv.rooms.filter(r => isIn(r) && r.t !== 'stairs'), lo = placed.filter(r => r.t !== 'stairs');
        const ov = (dx, dy) => { let a = 0; up.forEach(r => lo.forEach(q => { a += Math.max(0, Math.min(r.x1 + dx, q.x1) - Math.max(r.x0 + dx, q.x0)) * Math.max(0, Math.min(r.y1 + dy, q.y1) - Math.max(r.y0 + dy, q.y0)); })); return a; };
        const a0 = ov(0, 0), area = up.reduce((t, r) => t + (r.x1 - r.x0) * (r.y1 - r.y0), 0); let b = { v: a0, dx: 0, dy: 0 };
        for (let i = -25; i <= 25; i++) for (let j = -25; j <= 25; j++) { const dx = i / 10, dy = j / 10, v = ov(dx, dy) - 0.6 * Math.hypot(dx, dy); if (v > b.v) b = { v: v, dx: dx, dy: dy }; }
        lv._snap = [0, 0];
        if ((b.dx || b.dy) && ov(b.dx, b.dy) - a0 >= Math.max(2, 0.03 * area)) { lv.rooms.forEach(r => { r.x0 += b.dx; r.x1 += b.dx; r.y0 += b.dy; r.y1 += b.dy; }); lv._snap = [b.dx, b.dy]; }
      }
      const ind = lv.rooms.filter(isIn), comp = new Array(ind.length).fill(-1); let nc = 0;
      for (let i = 0; i < ind.length; i++) { if (comp[i] >= 0) continue; const q = [i]; comp[i] = nc; while (q.length) { const a = q.pop(); for (let b = 0; b < ind.length; b++) if (comp[b] < 0 && touch(ind[a], ind[b])) { comp[b] = nc; q.push(b); } } nc++; }
      for (let c = 0; c < nc; c++) {
        const rs = ind.filter((r, i) => comp[i] === c), sup = {}; let e = -1, bestA = 0;
        // 压在哪一层上:按压住的面积算,面积最大的那一层说了算(楼梯间每层都画在同一个位置,不算数)
        if (lv.order > 0) rs.forEach(r => { if (r.t === 'stairs') return; placed.forEach(q => { if (q.t === 'stairs') return; const o = over(r, q); if (o > 0.5) sup[q._e] = (sup[q._e] || 0) + o; }); });
        Object.keys(sup).forEach(k => { if (sup[k] > bestA) { bestA = sup[k]; e = +k + 1; } });
        if (e < 0) e = lv.order;
        rs.forEach(r => { r._e = e; });
      }
      const common = ind.length ? ind.map(r => r._e).sort((a, b) => a - b)[Math.floor(ind.length / 2)] : lv.order;
      lv.rooms.filter(r => !isIn(r)).forEach(r => { const t = ind.filter(q => touch(q, r))[0]; r._e = t ? t._e : common; });
      ind.forEach(r => placed.push(r));
    });
    return placed.length ? Math.max.apply(null, placed.map(r => r._e)) + 1 : 1;
  }
  function box(w, h, d, x, y, z, color, opt) {
    opt = opt || {};
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: color, transparent: opt.opacity != null, opacity: opt.opacity == null ? 1 : opt.opacity }));
    m.position.set(x, y, z); m.castShadow = opt.shadow !== false; m.receiveShadow = true; return m;
  }
  // 屋顶。四面坡:屋面高度 = 离外墙线(带出檐)的距离 × 坡度,对任意形状的平面都成立;两面坡 / 单面坡:只沿短边方向量距离,屋脊顺着长边;平屋顶:一块板。
  // 被上一层盖住的地方不画;没被盖住但只是窄窄一条的(出檐贴着上层外墙、上下层没对齐留下的缝,不到 1 米宽)不起坡,只封一块平板。
  function roofOf(rects, above, yEave, o) {
    o = o || {};
    const form = o.form || 'hip', OV = o.eave == null ? 0.45 : o.eave, RES = 0.25, PITCH = form === 'flat' ? 0 : Math.tan((o.pitch || 24) * Math.PI / 180), LIFT = form === 'flat' ? 0.15 : 0;
    const x0 = Math.min.apply(null, rects.map(r => r[0])) - OV - RES, x1 = Math.max.apply(null, rects.map(r => r[2])) + OV + RES, y0 = Math.min.apply(null, rects.map(r => r[1])) - OV - RES, y1 = Math.max.apply(null, rects.map(r => r[3])) + OV + RES;
    const nx = Math.ceil((x1 - x0) / RES) + 1, ny = Math.ceil((y1 - y0) / RES) + 1, N = nx * ny, D = new Float32Array(N), U = new Uint8Array(N), IN = new Uint8Array(N), CORE = new Uint8Array(N);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * RES, y = y0 + j * RES, k = j * nx + i;
      IN[k] = rects.some(r => x >= r[0] - OV && x <= r[2] + OV && y >= r[1] - OV && y <= r[3] + OV) ? 1 : 0;
      CORE[k] = rects.some(r => x >= r[0] - 0.01 && x <= r[2] + 0.01 && y >= r[1] - 0.01 && y <= r[3] + 0.01) ? 1 : 0;
      U[k] = above.some(r => x > r[0] + 0.05 && x < r[2] - 0.05 && y > r[1] + 0.05 && y < r[3] - 0.05) ? 1 : 0;
      D[k] = IN[k] ? 1e9 : 0;
    }
    const relax = (i, j, di, dj, w) => { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) return; const v = D[b * nx + a] + w; if (v < D[j * nx + i]) D[j * nx + i] = v; };
    if (form === 'gable' || form === 'skillion') {
      const ax = (x1 - x0) >= (y1 - y0) ? [0, 1] : [1, 0];      // 屋脊顺长边 → 沿短边量
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) relax(i, j, -ax[0], -ax[1], 1);
      if (form === 'gable') for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) relax(i, j, ax[0], ax[1], 1);
    } else {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { relax(i, j, -1, 0, 1); relax(i, j, 0, -1, 1); relax(i, j, -1, -1, 1.414); relax(i, j, 1, -1, 1.414); }
      for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { relax(i, j, 1, 0, 1); relax(i, j, 0, 1, 1); relax(i, j, 1, 1, 1.414); relax(i, j, -1, 1, 1.414); }
    }
    // 该起坡的范围:没被上层盖住的部分,去掉窄条(先缩 0.5 米再胀回来)
    const K = 2, R = new Uint8Array(N), E = new Uint8Array(N), KEEP = new Uint8Array(N);
    for (let k = 0; k < N; k++) R[k] = IN[k] && !U[k] ? 1 : 0;
    const any = above.length > 0;
    if (!any) KEEP.set(R); else {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let ok = 1; for (let b = -K; b <= K && ok; b++) for (let a = -K; a <= K; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny || !R[jj * nx + ii]) { ok = 0; break; } } E[j * nx + i] = ok; }
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { if (!R[j * nx + i]) continue; let ok = 0; for (let b = -K; b <= K && !ok; b++) for (let a = -K; a <= K; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < nx && jj < ny && E[jj * nx + ii]) { ok = 1; break; } } KEEP[j * nx + i] = ok; }
    }
    const pos = []; let ridge = yEave;
    const V = (i, j, flat) => { const h = flat ? yEave + 0.02 : yEave + LIFT + Math.max(0, D[j * nx + i] - 1) * RES * PITCH; if (h > ridge) ridge = h; return [x0 + i * RES, h, -(y0 + j * RES)]; };
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const k = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i];
      if (k.every(q => U[q])) continue;
      let flat = false;
      if (k.every(q => KEEP[q])) flat = false;
      else if ((form === 'gable' || form === 'skillion') && k.some(q => KEEP[q]) && k.every(q => KEEP[q] || !IN[q])) flat = false;      // 山墙一头:屋面在一格里落到檐口,把山墙封上
      else if (k.every(q => CORE[q] && !U[q])) flat = true;      // 窄条:只封平板
      else continue;
      const a = V(i, j, flat), b = V(i + 1, j, flat), c = V(i + 1, j + 1, flat), d = V(i, j + 1, flat);
      pos.push.apply(pos, [].concat(a, b, c, a, c, d));
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: o.color || '#a8502c', side: THREE.DoubleSide })); m.castShadow = true; m.userData.ridge = ridge; return m;
  }
  // 两面坡 / 单面坡的房子,一层里常常是几个体块各起各的坡、中间用平顶的走道连着:把这一层的房间按「连成一片的非走道房间」分块,走道和楼梯落在哪块的范围里就归哪块,落在两块之间的单独做平顶。
  function roofGroups(rooms, Lf, form) {
    if (form !== 'gable' && form !== 'skillion') return [{ rects: rooms.map(Lf), form: form }];
    const conn = r => r.t === 'hall' || r.t === 'stairs', main = rooms.filter(r => !conn(r));
    if (!main.length) return [{ rects: rooms.map(Lf), form: 'flat' }];
    const touch = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > -0.3 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > -0.3 && (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.5 || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5);
    const comp = new Array(main.length).fill(-1); let nc = 0;
    for (let i = 0; i < main.length; i++) { if (comp[i] >= 0) continue; const q = [i]; comp[i] = nc; while (q.length) { const a = q.pop(); for (let b = 0; b < main.length; b++) if (comp[b] < 0 && touch(main[a], main[b])) { comp[b] = nc; q.push(b); } } nc++; }
    const gs = []; for (let c = 0; c < nc; c++) { const rs = main.filter((r, i) => comp[i] === c); gs.push({ rs: rs, bb: [Math.min.apply(null, rs.map(r => r.x0)), Math.min.apply(null, rs.map(r => r.y0)), Math.max.apply(null, rs.map(r => r.x1)), Math.max.apply(null, rs.map(r => r.y1))] }); }
    const flat = [];
    rooms.filter(conn).forEach(r => {
      const a = (r.x1 - r.x0) * (r.y1 - r.y0); let best = null, bv = 0;
      gs.forEach(g => { const o = Math.max(0, Math.min(r.x1, g.bb[2]) - Math.max(r.x0, g.bb[0])) * Math.max(0, Math.min(r.y1, g.bb[3]) - Math.max(r.y0, g.bb[1])); if (o > bv) { bv = o; best = g; } });
      if (best && bv >= 0.6 * a) best.rs.push(r); else flat.push(r);
    });
    const out = gs.map(g => ({ rects: g.rs.map(Lf), form: form }));
    if (flat.length) out.push({ rects: flat.map(Lf), form: 'flat' });
    return out;
  }
  function placed() {      // 户型图摆到地图上的位置(placeFit 的结果)和「户型图坐标 → 地图坐标」
    const M = st.model;
    if (!st.fitRes || st.fitKey !== String(M.rot)) { st.fitRes = placeFit(M); st.fitKey = String(M.rot); }
    const F = st.fitRes, be = F.beta * Math.PI / 180, cb = Math.cos(be) * F.s, sb = Math.sin(be) * F.s;
    const w = (px, py) => [F.c[0] + (px - F.pc[0]) * cb + (py - F.pc[1]) * sb, F.c[1] - (px - F.pc[0]) * sb + (py - F.pc[1]) * cb];
    return { F: F, be: be, corners: r => [w(r.x0, r.y0), w(r.x1, r.y0), w(r.x1, r.y1), w(r.x0, r.y1)] };
  }
  function detail(grp) {
    const M = st.model, lvls = M.levels || [];
    const pl = placed(), F = pl.F, be = pl.be, corners = pl.corners;
    const n = settle(M);
    const s = st.seat || { lo: Y(F.c[0], F.c[1]), hi: Y(F.c[0], F.c[1]), f0: Y(F.c[0], F.c[1]), cut: false };
    // 房子在自己的坐标里建(x 向户型图右、z 向户型图下,单位米),整体转到位
    const hg = new THREE.Group(); hg.position.set(F.c[0], s.f0, -F.c[1]); hg.rotation.y = -be; grp.add(hg);
    const L = r => [(r.x0 - F.pc[0]) * F.s, (r.y0 - F.pc[1]) * F.s, (r.x1 - F.pc[0]) * F.s, (r.y1 - F.pc[1]) * F.s];      // [x0, y0, x1, y1] 米
    const one = st.level !== 'all', wallH = st.cut || one ? 1.15 : 2.45, th = 0.12, showRoof = st.roof && !one && !st.cut;
    let ridge = 0;
    const allIn = [].concat.apply([], lvls.map(l => l.rooms.filter(isIn)));
    // 实景照片读出来的外形(model3d.look):屋顶形式 / 坡度 / 颜色 / 出檐、外墙颜色、窗的大小、车库门、阳台栏杆
    const lk = M.look || null, lr = (lk && lk.roof) || {}, lw = (lk && lk.wall) || {};
    const rform = lr.form === 'mixed' || !lr.form ? 'hip' : lr.form, ropt = { pitch: lr.pitch_deg || 24, eave: lr.eave_m == null ? 0.45 : lr.eave_m, color: lr.color || '#a8502c' };
    const inAt = (x, y, e) => allIn.some(u => { if (u._e !== e) return false; const q = L(u); return x > q[0] && x < q[2] && y > q[1] && y < q[3]; });
    const full = wallH > 2, glz = lk ? (lk.glazing || 'normal') : null;
    const sdL = DIR8[shape.street_dir] != null && !shape.rear ? (a => [Math.sin(a) * Math.cos(be) - Math.cos(a) * Math.sin(be), Math.sin(a) * Math.sin(be) + Math.cos(a) * Math.cos(be)])(DIR8[shape.street_dir] * Math.PI / 180) : null;
    const sides = q => [      // 一间房的四面墙:[沿 x 还是 y, 长, 墙心 x, 墙心 y(户型图坐标), 朝外的方向]
      { ax: 'x', len: q[2] - q[0], cx: (q[0] + q[2]) / 2, cy: q[3], n: [0, 1] }, { ax: 'x', len: q[2] - q[0], cx: (q[0] + q[2]) / 2, cy: q[1], n: [0, -1] },
      { ax: 'y', len: q[3] - q[1], cx: q[0], cy: (q[1] + q[3]) / 2, n: [-1, 0] }, { ax: 'y', len: q[3] - q[1], cx: q[2], cy: (q[1] + q[3]) / 2, n: [1, 0] }];
    const outside = (sd, e) => [0.2, 0.5, 0.8].filter(f => { const u = (f - 0.5) * sd.len; return !inAt(sd.cx + (sd.ax === 'x' ? u : 0) + sd.n[0] * 0.35, sd.cy + (sd.ax === 'y' ? u : 0) + sd.n[1] * 0.35, e); }).length;
    const panel = (sd, wid, y, hgt, color, opacity, off) => { const t = 0.1, px = sd.cx + sd.n[0] * (off || 0), py = sd.cy + sd.n[1] * (off || 0); return sd.ax === 'x' ? box(wid, hgt, t, px, y + hgt / 2, -py, color, { opacity: opacity, shadow: false }) : box(t, hgt, wid, px, y + hgt / 2, -py, color, { opacity: opacity, shadow: false }); };
    if (s.f0 - s.lo > 0.3) F.ind.forEach(r => { const q = L(r); hg.add(box(q[2] - q[0], s.f0 - s.lo + 0.3, q[3] - q[1], (q[0] + q[2]) / 2, -(s.f0 - s.lo + 0.3) / 2 - 0.15, -(q[1] + q[3]) / 2, '#9ca3af')); });      // 架空的一侧:基础
    lvls.forEach((lv, li) => {
      if (one && +st.level !== li) return;
      lv.rooms.forEach(r => {
        if (r.t === 'void') return;
        const y0 = r._e * FLOOR_H, hasUp = allIn.some(u => u._e === r._e + 1);
        const q = L(r), W = q[2] - q[0], Dp = q[3] - q[1], mx = (q[0] + q[2]) / 2, mz = -(q[1] + q[3]) / 2, out = r.t === 'outdoor';
        if (!(r.t === 'stairs' && r._e > 0)) hg.add(box(W, out ? 0.1 : 0.15, Dp, mx, y0 - (out ? 0.05 : 0.075), mz, out ? '#c4a77d' : (ROOM_COL[r.t] || ROOM_COL.other), { shadow: false }));
        if (!out) {
          const sd4 = sides(q), ext = sd4.map(sd => outside(sd, r._e)), wcol = (r._e > 0 && lw.upper) || lw.color || '#f5f1e8';
          [[W, th, mx, mz - Dp / 2 + th / 2], [W, th, mx, mz + Dp / 2 - th / 2], [th, Dp, mx - W / 2 + th / 2, mz], [th, Dp, mx + W / 2 - th / 2, mz]].forEach((a, i) => hg.add(box(a[0], wallH, a[1], a[2], y0 + wallH / 2, a[3], ext[i] >= 2 && showRoof ? wcol : '#f5f1e8')));
          ridge = Math.max(ridge, y0 + wallH);
          if (lk && full) {
            if (r.t === 'garage') {      // 车库门:开在朝街的那面外墙上(不知道街在哪边就开在最长的外墙上)
              let bi = -1, bv = -1e9; sd4.forEach((sd, i) => { if (ext[i] < 3) return; const v = sdL ? sd.n[0] * sdL[0] + sd.n[1] * sdL[1] : sd.len; if (v > bv) { bv = v; bi = i; } });
              if (bi >= 0 && (!sdL || bv > 0.3)) { const sd = sd4[bi], nd = Math.max(1, (lk.garage || {}).doors || 1), each = Math.min(nd > 1 ? 2.7 : 4.8, (sd.len - 0.4 - (nd - 1) * 0.4) / nd);
                if (each > 1.8) for (let k = 0; k < nd; k++) { const u = (k - (nd - 1) / 2) * (each + 0.4); hg.add(panel(Object.assign({}, sd, { cx: sd.cx + (sd.ax === 'x' ? u : 0), cy: sd.cy + (sd.ax === 'y' ? u : 0) }), each, y0, 2.15, (lk.garage || {}).color || '#9ca3af')); } }
            } else if (['bed', 'living', 'dining', 'kitchen', 'study', 'bath'].indexOf(r.t) >= 0) sd4.forEach((sd, i) => {      // 窗:每面完全朝外的墙上一樘,大小按照片里窗的大小和房间用途定(位置是示意)
              if (ext[i] < 3 || sd.len < 1.4) return;
              const pub = r.t === 'living' || r.t === 'dining', frac = r.t === 'bath' ? 0.25 : glz === 'large' ? (pub ? 0.75 : 0.55) : glz === 'small' ? 0.28 : (pub ? 0.55 : 0.4);
              const wid = Math.max(0.6, Math.min(sd.len - 0.6, sd.len * frac, 5)), tall = pub && glz === 'large', sill = r.t === 'bath' ? 1.4 : tall ? 0.08 : 0.9, head = 2.15;
              if (wid > 0.5) hg.add(panel(sd, wid, y0 + sill, head - sill, '#8ec5e8', 0.8));
            });
          }
        } else if (lk && full && r._e > 0 && lk.rail && lk.rail !== 'none') {      // 楼上的阳台 / 露台:不靠着房间的边上立栏杆
          const glassy = lk.rail === 'glass';
          sides(q).forEach(sd => { if (outside(sd, r._e) < 3 || sd.len < 0.8) return; hg.add(panel(sd, sd.len, y0, 1.0, glassy ? '#bfe3f5' : lk.rail === 'timber' ? '#a16207' : lk.rail === 'solid' ? ((lw.upper || lw.color) || '#e5e7eb') : '#475569', glassy ? 0.45 : lk.rail === 'solid' ? null : 0.7, -0.05)); });
        }
        if (r.t === 'stairs' && hasUp) {      // 楼梯:沿长边一跑 15 级
          const alongX = W >= Dp, run = (alongX ? W : Dp) - 0.3, wid = Math.min(1.1, (alongX ? Dp : W) - 0.3), N = 15;
          for (let k = 0; k < N; k++) {
            const u = -run / 2 + run * (k + 0.5) / N, hh = FLOOR_H * (k + 1) / N;
            hg.add(alongX ? box(run / N, 0.05, wid, mx + u, y0 + hh, mz, '#8b5a2b') : box(wid, 0.05, run / N, mx, y0 + hh, mz + u, '#8b5a2b'));
          }
          hg.add(alongX ? box(run, 0.08, 0.08, mx, y0 + FLOOR_H / 2, mz + wid / 2, '#334155') : box(0.08, 0.08, run, mx + wid / 2, y0 + FLOOR_H / 2, mz, '#334155'));
        }
        if (!showRoof) { const sp = label(r.zh || r.n, { color: out ? '#57534e' : '#0f172a', size: Math.max(0.5, Math.min(1.0, Math.min(W, Dp) * 0.28)) }); sp.position.set(mx, y0 + (out ? 0.5 : wallH + 0.45), mz); hg.add(sp); }
      });
    });
    if (showRoof) for (let e = 0; e < n; e++) {      // 屋顶按实际所在的层分组:这一层的房间上面没有再压着房间的地方才盖屋顶
      const mine = allIn.filter(r => r._e === e), up = allIn.filter(r => r._e === e + 1).map(L);
      if (mine.length) roofGroups(mine, L, rform).forEach(g => { const rf = roofOf(g.rects, up, e * FLOOR_H + wallH, Object.assign({}, ropt, { form: g.form })); if (rf) { hg.add(rf); ridge = Math.max(ridge, rf.userData.ridge); } });
    }
    if (!one || +st.level === 0) F.ind.forEach(r => grp.add(loopLine(corners(r), (x, y) => Y(x, y) + 0.03, '#92400e')));
    if (owns[0] && !showRoof) grp.add(loopLine(owns[0], (x, y) => Y(x, y) + 0.06, '#1d4ed8'));      // 地图上的房屋轮廓(蓝线):对照摆得对不对
    st.fit = { overlap: F.iou == null ? null : Math.round(F.iou * 100), rot: F.beta, scale: F.s, height: Math.round((s.f0 - s.lo + ridge) * 10) / 10, roof: showRoof, snap: lvls.filter(l => l._snap && (l._snap[0] || l._snap[1])).map(l => [l.name, l._snap[0], l._snap[1]]) };
    return { seat: s, n: n, top: s.f0 + ridge, c: F.c };
  }

  function build() {
    if (world) { scene.remove(world); world.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } }); }
    world = new THREE.Group(); scene.add(world);
    const glass = st.glass;
    // 先定本房落在哪、把台地挖出来(之后的地形、等高线、贴地的线都按挖过的地面画)
    Z.set(Z0); st.seat = null; st.seats = [];
    if (st.detail && st.model) { const pl = placed(); st.seat = carve(pl.F.ind.map(pl.corners)); }
    else st.seats = owns.map(b => b.every(q => inGrid(q[0], q[1])) ? carve([b]) : null);
    // 地形
    const pos = new Float32Array(rows * cols * 3), col = new Float32Array(rows * cols * 3), idx = [];
    const cin = new THREE.Color('#a9d68a'), cout = new THREE.Color('#d3d8c8'), tmp = new THREE.Color();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, x = gx0 + c * cell, y = gy0 - r * cell, z = Z[i];
      pos[i * 3] = x; pos[i * 3 + 1] = z - zmin; pos[i * 3 + 2] = -y;
      tmp.copy(parcel && pip(x, y, parcel) ? cin : cout).multiplyScalar(0.9 + 0.1 * (zmax > zmin ? (z - zmin) / (zmax - zmin) : 0));
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
      if (r < rows - 1 && c < cols - 1) idx.push(i, i + cols, i + 1, i + 1, i + cols, i + cols + 1);
    }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setAttribute('color', new THREE.BufferAttribute(col, 3)); tg.setIndex(idx); tg.computeVertexNormals();
    const tm = new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: glass, opacity: glass ? 0.5 : 1, depthWrite: !glass, side: THREE.DoubleSide }));
    tm.receiveShadow = !glass; tm.renderOrder = 3; world.add(tm);
    // 四周的土层
    const bot = -Math.max(2.5, (zmax - zmin) * 0.25), sp = [], ring = [];
    for (let c = 0; c < cols; c++) ring.push([0, c]);
    for (let r = 1; r < rows; r++) ring.push([r, cols - 1]);
    for (let c = cols - 2; c >= 0; c--) ring.push([rows - 1, c]);
    for (let r = rows - 2; r > 0; r--) ring.push([r, 0]);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], ia = (a[0] * cols + a[1]) * 3, ib = (b[0] * cols + b[1]) * 3;
      sp.push(pos[ia], pos[ia + 1], pos[ia + 2], pos[ib], pos[ib + 1], pos[ib + 2], pos[ib], bot, pos[ib + 2], pos[ia], pos[ia + 1], pos[ia + 2], pos[ib], bot, pos[ib + 2], pos[ia], bot, pos[ia + 2]);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.computeVertexNormals();
    const sm = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: '#c9b38f', side: THREE.DoubleSide, transparent: glass, opacity: glass ? 0.28 : 1, depthWrite: !glass })); sm.renderOrder = 2; world.add(sm);
    // 等高线(从格网现算):高差小就 0.5 米一条
    const range = zmax - zmin, step = range <= 4 ? 0.5 : range <= 14 ? 1 : 2, minor = [], major = [], tag = {};
    for (let lv = Math.ceil(zmin / step) * step; lv <= zmax; lv += step) {
      const whole = Math.abs(lv - Math.round(lv)) < 1e-6, out = (step < 1 ? whole : Math.abs(lv / 5 - Math.round(lv / 5)) < 1e-6) ? major : minor;
      for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
        const v = [Z[r * cols + c], Z[r * cols + c + 1], Z[(r + 1) * cols + c + 1], Z[(r + 1) * cols + c]];
        if (Math.min(v[0], v[1], v[2], v[3]) >= lv || Math.max(v[0], v[1], v[2], v[3]) < lv) continue;
        const xy = [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]], pts = [];
        for (let e = 0; e < 4; e++) {
          const f = (e + 1) % 4;
          if ((v[e] < lv) !== (v[f] < lv)) { const u = (lv - v[e]) / (v[f] - v[e]); pts.push([gx0 + (xy[e][0] + u * (xy[f][0] - xy[e][0])) * cell, gy0 - (xy[e][1] + u * (xy[f][1] - xy[e][1])) * cell]); }
        }
        for (let k = 0; k + 1 < pts.length; k += 2) {
          const yy = lv - zmin + 0.05;
          out.push(pts[k][0], yy, -pts[k][1], pts[k + 1][0], yy, -pts[k + 1][1]);
          if (whole && (!tag[lv] || pts[k][0] < tag[lv][0])) tag[lv] = [pts[k][0], pts[k][1], yy];
        }
      }
    }
    [[minor, '#c08a3e', 0.5], [major, '#92400e', 0.9]].forEach(a => {
      if (!a[0].length) return;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a[0], 3));
      world.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: a[1], transparent: true, opacity: a[2] })));
    });
    const lvs = Object.keys(tag).map(Number).sort((a, b) => a - b), every = lvs.length > 10 ? 2 : 1;
    lvs.forEach((lv, i) => { if (i % every) return; const s = label(lv + ' m', { color: '#92400e', size: R * 0.06 }); s.position.set(tag[lv][0] - R * 0.06, tag[lv][2] + 0.3, -tag[lv][1]); world.add(s); });
    // 地块边界:贴地的线 + 一圈半透明的「围栏」
    if (parcel) {
      const top = [], fence = [];
      for (let i = 0; i < parcel.length; i++) {
        const a = parcel[i], b = parcel[(i + 1) % parcel.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
        for (let k = 0; k < n; k++) {
          const p = P(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, 0.1), q = P(a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n, 0.1), fh = 0.7;
          top.push(p.x, p.y + fh, p.z, q.x, q.y + fh, q.z, p.x, p.y, p.z, q.x, q.y, q.z);
          fence.push(p.x, p.y, p.z, q.x, q.y, q.z, q.x, q.y + fh, q.z, p.x, p.y, p.z, q.x, q.y + fh, q.z, p.x, p.y + fh, p.z);
        }
      }
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
      world.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#b91c1c' })));
      const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(fence, 3));
      const fm = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: '#dc2626', transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false })); fm.renderOrder = 4; world.add(fm);
    } else if (!owns.length) {
      const pin = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.6, 16), new THREE.MeshLambertMaterial({ color: '#dc2626' })); pin.rotation.x = Math.PI; pin.position.copy(P(0, 0, 1.5)); world.add(pin);
    }
    // 房屋
    const n = storeys()[0];
    (sk.near || []).forEach(b => { if (b.length > 2 && b.every(q => inGrid(q[0], q[1]))) world.add(house(b, 1, false)); });      // 只画整栋都在取景范围里的邻居
    let ownTop = null; bury = null;
    if (st.detail && st.model) {
      const g = new THREE.Group(); world.add(g);
      const d = detail(g);
      bury = { n: d.n, seat: d.seat };
      ownTop = new THREE.Vector3(d.c[0], d.top, -d.c[1]);
    } else {
      owns.forEach((b, i) => {
        if (!b.every(q => inGrid(q[0], q[1]))) return;
        const h = house(b, n, true, st.seats[i]); world.add(h);
        if (i === 0) { bury = { n: n, seat: h.userData.seat }; ownTop = new THREE.Vector3(h.userData.c[0], h.userData.top, -h.userData.c[1]); }
      });
      if (ownTop) { const s = label('本房', { bg: '#dc2626', color: '#fff', size: R * 0.075 }); s.position.copy(ownTop).add(new THREE.Vector3(0, R * 0.07, 0)); world.add(s); }
    }
    // 方位
    [['北', cx, gy0 + R * 0.1, '#dc2626'], ['南', cx, gy1 - R * 0.1, '#475569'], ['东', gx1 + R * 0.1, cy, '#475569'], ['西', gx0 - R * 0.1, cy, '#475569']].forEach(a => {
      const s = label(a[0], { color: a[3], size: R * (a[0] === '北' ? 0.1 : 0.07) }); s.position.set(a[1], Y(Math.max(gx0, Math.min(gx1, a[1])), Math.max(gy1, Math.min(gy0, a[2]))) + R * 0.06, -a[2]); world.add(s);
    });
    if (shape.street_dir && DIR8[shape.street_dir] != null && !shape.rear) {
      const a = DIR8[shape.street_dir] * Math.PI / 180, d = R * 2, x = Math.max(gx0 + 1, Math.min(gx1 - 1, Math.sin(a) * d)), y = Math.max(gy1 + 1, Math.min(gy0 - 1, Math.cos(a) * d));
      const s = label((shape.street || '街道') + ' 这一侧', { bg: 'rgba(30,41,59,.85)', color: '#fff', size: R * 0.065 }); s.position.copy(P(x, y, R * 0.06)); world.add(s);
    }
    if (t.slope_pct > 4 && t.down_deg != null) {
      const a = t.down_deg * Math.PI / 180, far = R * 0.95, sx = Math.max(gx0 + 1, Math.min(gx1 - 1, -Math.sin(a + 1.2) * far)), sy = Math.max(gy1 + 1, Math.min(gy0 - 1, -Math.cos(a + 1.2) * far));      // 箭头放在边上,别压着房子
      const L = R * 0.4, from = P(sx, sy, 0), to = P(Math.max(gx0, Math.min(gx1, sx + Math.sin(a) * L)), Math.max(gy1, Math.min(gy0, sy + Math.cos(a) * L)), 0); from.y += 0.8; to.y += 0.8;
      const dir = to.clone().sub(from), len = dir.length();
      if (len > 2) { world.add(new THREE.ArrowHelper(dir.normalize(), from, len, 0xdc2626, Math.min(2.4, len * 0.25), Math.min(1.3, len * 0.12)));
        const s = label('下坡 ' + t.slope_pct + '%', { color: '#b91c1c', size: R * 0.06 }); s.position.copy(to).add(new THREE.Vector3(0, R * 0.06, 0)); world.add(s); }
    }
    const fc = owns[0] ? centroid(owns[0]) : [cx, cy];
    focus.copy(P(fc[0], fc[1], 1.5));
    setSun(st.sun);
  }

  function setSun(k) {
    st.sun = SUN[k] ? k : 'noon';
    const az = SUN[st.sun][0] * Math.PI / 180, alt = SUN[st.sun][1] * Math.PI / 180, d = R * 4;
    sun.position.set(focus.x + Math.sin(az) * Math.cos(alt) * d, focus.y + Math.sin(alt) * d, focus.z - Math.cos(az) * Math.cos(alt) * d);
    sun.target.position.copy(focus);
  }
  function setView(k) {
    const d = R * 2.35, f = focus;
    let p;
    if (k === 'top') p = [f.x, f.y + d * 1.1, f.z + 0.01];
    else if (k === 'street' && DIR8[shape.street_dir] != null) { const a = DIR8[shape.street_dir] * Math.PI / 180; p = [f.x + Math.sin(a) * d * 0.85, f.y + d * 0.2, f.z - Math.cos(a) * d * 0.85]; }
    else if (k === 'down' && t.down_deg != null) { const a = t.down_deg * Math.PI / 180; p = [f.x + Math.sin(a) * d * 0.9, f.y + d * 0.06, f.z - Math.cos(a) * d * 0.9]; }
    else if (k === 'side' && t.down_deg != null) { const a = (t.down_deg + 90) * Math.PI / 180; p = [f.x + Math.sin(a) * d * 0.9, f.y + d * 0.04, f.z - Math.cos(a) * d * 0.9]; }      // 垂直于坡向平视:看剖面
    else p = [f.x + d * 0.35, f.y + d * 0.55, f.z + d * 0.75];
    camera.position.set(p[0], p[1], p[2]); controls.target.copy(f); controls.update();
  }

  build(); setView('iso');
  let alive = true;
  (function loop() {
    if (!alive) return;
    if (!el.isConnected) { api.dispose(); return; }
    const w = el.clientWidth, h = el.clientHeight;
    if (w && h && (renderer.domElement.clientWidth !== w || renderer.domElement.clientHeight !== h)) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    controls.autoRotate = st.spin; controls.autoRotateSpeed = 1.6; controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  })();
  const api = {
    setView: setView, setSun: setSun,
    setSpin: v => { st.spin = !!v; },
    setGlass: v => { st.glass = !!v; build(); },
    setDetail: (on, model) => { if (model) { st.model = model; st.fitRes = null; } st.detail = !!on && !!st.model; st.level = 'all'; build(); },
    setLevel: v => { st.level = v; build(); },
    setRot: v => { if (st.model) { st.model.rot = ((+v || 0) % 360 + 360) % 360; build(); } },
    setRoof: v => { st.roof = !!v; if (v) st.cut = false; build(); },
    setCut: v => { st.cut = !!v; build(); },
    info: () => {
      const s = bury && bury.seat;
      return { storeys: storeys(), own: owns.length, near: (sk.near || []).length, parcel: !!parcel, cell: cell, range: Math.round((zmax - zmin) * 10) / 10,
        big: !!big, street: DIR8[shape.street_dir] != null && !shape.rear, down: t.slope_pct > 4 && t.down_deg != null, detail: st.detail,
        levels: st.model ? (st.model.levels || []).map(l => l.name) : [], north: st.model ? st.model.north_deg : null, rot: st.fit ? st.fit.rot : 0, overlap: st.fit ? st.fit.overlap : null, scale: st.fit ? st.fit.scale : 1, snap: st.fit ? st.fit.snap || [] : [], look: st.model ? st.model.look || null : null, height: st.fit ? st.fit.height : null, roof: st.roof, cut: st.cut,
        bury: s ? { n: bury.n, cut: s.cut, depth: Math.round(Math.max(0, s.hi - s.f0) * 10) / 10, stilt: Math.round(Math.max(0, s.f0 - s.lo) * 10) / 10, diff: Math.round((s.hi - s.lo) * 10) / 10 } : null };
    },
    dispose: () => { if (!alive) return; alive = false; controls.dispose(); renderer.dispose(); try { renderer.forceContextLoss(); } catch (e) {} },
  };
  return api;
}
