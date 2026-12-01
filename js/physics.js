/* Physics engine: deterministic fixed-step 2D billiards.
 * Table units: playing surface is W x H (2:1). Ball radius R. */
(function () {
  'use strict';
  const Pool = (window.Pool = window.Pool || {});

  const W = 1000, H = 500, R = 11.5;
  const CM = 34;   // corner pocket mouth length along each rail
  const SM = 22;   // side pocket half-mouth
  const POCKETS = [
    { x: -4, y: -4, r: 27, corner: true },
    { x: W / 2, y: -10, r: 20, corner: false },
    { x: W + 4, y: -4, r: 27, corner: true },
    { x: -4, y: H + 4, r: 27, corner: true },
    { x: W / 2, y: H + 10, r: 20, corner: false },
    { x: W + 4, y: H + 4, r: 27, corner: true },
  ];
  const MAX_SPEED = 2100;
  const FRICTION = 190;     // constant rolling deceleration (units/s^2)
  const DRAG = 0.12;        // proportional slowdown (1/s)
  const STOP = 3;
  const BALL_REST = 0.96, RAIL_REST = 0.78;
  const DT = 1 / 240;
  const OUT = -6;           // how far past the rail line a ball may go inside a pocket mouth
  const MAX_TIME = 22;

  const inCornerMouthX = (x) => x < CM || x > W - CM;
  const inCornerMouthY = (y) => y < CM || y > H - CM;
  const inSideMouth = (x) => Math.abs(x - W / 2) < SM;

  function shotVelocity(angle, power) {
    const s = Math.max(0.02, Math.min(1, power)) * MAX_SPEED;
    return { vx: Math.cos(angle) * s, vy: Math.sin(angle) * s };
  }

  function makeWorld(balls, shot) {
    const w = {
      balls: balls.map((b) => ({ id: b.id, x: b.x, y: b.y, vx: 0, vy: 0, pocketed: !!b.pocketed })),
      ev: {
        firstHit: null, hitInfo: null, potted: [], railAfterContact: false,
        cueRailsBeforeHit: 0, railHits: 0, time: 0,
      },
      spinX: 0, spinY: 0, done: false, record: false, paths: null, steps: 0, sfx: null,
    };
    if (shot) {
      const cue = w.balls.find((b) => b.id === 0);
      cue.vx = shot.vx; cue.vy = shot.vy;
      w.spinX = shot.spinX || 0; w.spinY = shot.spinY || 0;
    }
    return w;
  }

  function sfx(w, type, v) { if (w.sfx) w.sfx.push({ type, v }); }

  function onRail(w, b, axis, vnAbs, dirX, dirY) {
    w.ev.railHits++;
    if (w.ev.firstHit !== null) w.ev.railAfterContact = true;
    if (b.id === 0) {
      if (w.ev.firstHit === null) w.ev.cueRailsBeforeHit++;
      if (w.spinX) {
        // side spin: push rebound toward the "english" side of the travel direction
        const rpx = -dirY, rpy = dirX;
        if (axis === 'x') b.vy += w.spinX * 0.3 * vnAbs * Math.sign(rpy || 1);
        else b.vx += w.spinX * 0.3 * vnAbs * Math.sign(rpx || 1);
        w.spinX *= 0.5;
      }
    }
    sfx(w, 'rail', vnAbs);
  }

  function rails(w, b) {
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy) || 1;
    const dx = b.vx / sp, dy = b.vy / sp;
    if (!inCornerMouthY(b.y)) {
      if (b.x < R) { b.x = R; if (b.vx < 0) { const vn = -b.vx; b.vx = vn * RAIL_REST; onRail(w, b, 'x', vn, dx, dy); } }
      else if (b.x > W - R) { b.x = W - R; if (b.vx > 0) { const vn = b.vx; b.vx = -vn * RAIL_REST; onRail(w, b, 'x', vn, dx, dy); } }
    } else {
      if (b.x < OUT) { b.x = OUT; if (b.vx < 0) { const vn = -b.vx; b.vx = vn * 0.5; onRail(w, b, 'x', vn, dx, dy); } }
      else if (b.x > W - OUT) { b.x = W - OUT; if (b.vx > 0) { const vn = b.vx; b.vx = -vn * 0.5; onRail(w, b, 'x', vn, dx, dy); } }
    }
    if (!inCornerMouthX(b.x) && !inSideMouth(b.x)) {
      if (b.y < R) { b.y = R; if (b.vy < 0) { const vn = -b.vy; b.vy = vn * RAIL_REST; onRail(w, b, 'y', vn, dx, dy); } }
      else if (b.y > H - R) { b.y = H - R; if (b.vy > 0) { const vn = b.vy; b.vy = -vn * RAIL_REST; onRail(w, b, 'y', vn, dx, dy); } }
    } else {
      if (b.y < OUT) { b.y = OUT; if (b.vy < 0) { const vn = -b.vy; b.vy = vn * 0.5; onRail(w, b, 'y', vn, dx, dy); } }
      else if (b.y > H - OUT) { b.y = H - OUT; if (b.vy > 0) { const vn = b.vy; b.vy = -vn * 0.5; onRail(w, b, 'y', vn, dx, dy); } }
    }
  }

  function pockets(w, b) {
    for (let i = 0; i < POCKETS.length; i++) {
      const p = POCKETS[i];
      const dx = b.x - p.x, dy = b.y - p.y;
      if (dx * dx + dy * dy < p.r * p.r) {
        b.pocketed = true; b.vx = 0; b.vy = 0; b.x = p.x; b.y = p.y;
        w.ev.potted.push({ id: b.id, pocket: i, t: w.ev.time });
        sfx(w, 'pocket', 1);
        return;
      }
    }
  }

  function collide(w) {
    const bs = w.balls, n = bs.length, D = 2 * R, D2 = D * D;
    for (let i = 0; i < n; i++) {
      const a = bs[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < n; j++) {
        const b = bs[j];
        if (b.pocketed) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= D2 || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        const ov = (D - d) / 2;
        a.x -= nx * ov; a.y -= ny * ov; b.x += nx * ov; b.y += ny * ov;
        const vrel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (vrel <= 0) continue;
        let cue = null, obj = null, cvx = 0, cvy = 0;
        const first = w.ev.firstHit === null && (a.id === 0 || b.id === 0);
        if (first) { cue = a.id === 0 ? a : b; obj = cue === a ? b : a; cvx = cue.vx; cvy = cue.vy; }
        const J = (vrel * (1 + BALL_REST)) / 2;
        a.vx -= J * nx; a.vy -= J * ny; b.vx += J * nx; b.vy += J * ny;
        sfx(w, 'ball', vrel);
        if (first) {
          const v0 = Math.sqrt(cvx * cvx + cvy * cvy) || 1;
          const dirX = cvx / v0, dirY = cvy / v0;
          const full = Math.abs(dirX * nx + dirY * ny);
          // follow / draw: 0 spin = natural roll (mild follow); negative = draw
          const sy = w.spinY;
          const ff = sy >= 0 ? 0.22 + 0.4 * sy : 0.22 + 0.75 * sy;
          cue.vx += dirX * ff * v0 * full;
          cue.vy += dirY * ff * v0 * full;
          w.spinY = 0;
          w.ev.firstHit = obj.id;
          w.ev.hitInfo = {
            cueX: cue.x, cueY: cue.y, objX: obj.x, objY: obj.y,
            dirX, dirY, v0, objVx: obj.vx, objVy: obj.vy,
            cut: (Math.acos(Math.min(1, full)) * 180) / Math.PI,
          };
        }
      }
    }
  }

  function step(w) {
    const bs = w.balls;
    let moving = false;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.pocketed) continue;
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp > 0) {
        const ns = sp - FRICTION * DT - DRAG * sp * DT;
        if (ns < STOP) { b.vx = 0; b.vy = 0; }
        else { const k = ns / sp; b.vx *= k; b.vy *= k; }
      }
      if (b.vx === 0 && b.vy === 0) continue;
      b.x += b.vx * DT; b.y += b.vy * DT;
      rails(w, b);
      pockets(w, b);
    }
    collide(w);
    w.ev.time += DT;
    w.steps++;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!b.pocketed && (b.vx !== 0 || b.vy !== 0)) { moving = true; break; }
    }
    if (w.record && (w.steps % 4 === 0 || !moving)) {
      for (const b of bs) {
        if (b.pocketed && !(w.paths[b.id] && w.paths[b.id].open)) continue;
        const p = (w.paths[b.id] = w.paths[b.id] || { pts: [], open: true });
        const last = p.pts[p.pts.length - 1];
        if (!last || last[0] !== b.x || last[1] !== b.y) p.pts.push([b.x, b.y]);
        if (b.pocketed) p.open = false;
      }
    }
    if (!moving || w.ev.time > MAX_TIME) {
      w.done = true;
      for (const b of bs) { b.vx = 0; b.vy = 0; }
    }
  }

  function simulate(balls, shot, record) {
    const w = makeWorld(balls, shot);
    if (record) { w.record = true; w.paths = {}; }
    while (!w.done) step(w);
    return w;
  }

  Pool.Physics = {
    W, H, R, POCKETS, CM, SM, MAX_SPEED, DT,
    shotVelocity, makeWorld, step, simulate,
  };
})();
