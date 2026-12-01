/* Canvas renderer. The table is drawn in table units through a view matrix;
 * in portrait the table is rotated so it fills a phone screen. */
(function () {
  'use strict';
  const Pool = (window.Pool = window.Pool || {});
  const { W, H, R, POCKETS, CM, SM } = Pool.Physics;
  const RAIL = 42, CUSH = 13;
  const COLORS = { 1: '#f6c21c', 2: '#1d4ed8', 3: '#dc2626', 4: '#7c3aed', 5: '#f97316', 6: '#15803d', 7: '#8b1a1a', 8: '#111111' };
  const colorOf = (id) => (id === 0 ? '#f8f6ee' : COLORS[id > 8 ? id - 8 : id]);
  const TAU = Math.PI * 2;

  function computeView(cw, ch) {
    const tw = W + 2 * RAIL, th = H + 2 * RAIL;
    const portrait = ch > cw * 1.1;
    let s, a, b, c, d, e, f;
    if (!portrait) { s = Math.min(cw / tw, ch / th); a = s; b = 0; c = 0; d = s; e = (cw - s * W) / 2; f = (ch - s * H) / 2; }
    else { s = Math.min(cw / th, ch / tw); a = 0; b = -s; c = s; d = 0; e = (cw - s * H) / 2; f = (ch + s * W) / 2; }
    return { s, a, b, c, d, e, f, portrait, rot: Math.atan2(b, a), cw, ch };
  }
  function toTable(v, X, Y) {
    const det = v.a * v.d - v.b * v.c;
    return { x: (v.d * (X - v.e) - v.c * (Y - v.f)) / det, y: (-v.b * (X - v.e) + v.a * (Y - v.f)) / det };
  }
  function toScreen(v, x, y) { return { x: v.a * x + v.c * y + v.e, y: v.b * x + v.d * y + v.f }; }

  function pocketNames(v) {
    const cx = v.cw / 2, cy = v.ch / 2;
    return POCKETS.map((p) => {
      const s = toScreen(v, p.x, p.y);
      const h = s.x < cx - 20 ? 'left' : s.x > cx + 20 ? 'right' : 'middle';
      const vv = s.y < cy - 20 ? 'top' : s.y > cy + 20 ? 'bottom' : 'middle';
      if (p.corner) return `${vv}-${h} corner`;
      return h === 'middle' ? `${vv} side pocket` : `${h} side pocket`;
    });
  }

  function castRay(balls, cx, cy, ang, skipId) {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let best = Infinity, hit = null;
    for (const b of balls) {
      if (b.pocketed || b.id === 0 || b.id === skipId) continue;
      const fx = cx - b.x, fy = cy - b.y;
      const B = fx * dx + fy * dy, C = fx * fx + fy * fy - 4 * R * R;
      const disc = B * B - C;
      if (disc < 0) continue;
      const t = -B - Math.sqrt(disc);
      if (t > 0 && t < best) { best = t; hit = b; }
    }
    const tx = dx > 0 ? (W - R - cx) / dx : dx < 0 ? (R - cx) / dx : Infinity;
    const ty = dy > 0 ? (H - R - cy) / dy : dy < 0 ? (R - cy) / dy : Infinity;
    const tr = Math.max(0, Math.min(tx, ty));
    if (hit && best < tr) return { type: 'ball', ball: hit, gx: cx + dx * best, gy: cy + dy * best, t: best, dx, dy };
    return { type: 'rail', x: cx + dx * tr, y: cy + dy * tr, axis: tx < ty ? 'x' : 'y', dx, dy, t: tr };
  }

  /* ---------- table ---------- */
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function drawTable(ctx, scene) {
    // wood
    const wood = ctx.createLinearGradient(0, -RAIL, 0, H + RAIL);
    wood.addColorStop(0, '#6b3d1f'); wood.addColorStop(0.5, '#4a2812'); wood.addColorStop(1, '#6b3d1f');
    ctx.fillStyle = wood; rr(ctx, -RAIL, -RAIL, W + 2 * RAIL, H + 2 * RAIL, 22); ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,170,0.18)'; ctx.lineWidth = 2; rr(ctx, -RAIL + 3, -RAIL + 3, W + 2 * RAIL - 6, H + 2 * RAIL - 6, 19); ctx.stroke();
    // cloth (incl. cushion band)
    ctx.fillStyle = '#0d5c3a'; ctx.fillRect(-CUSH, -CUSH, W + 2 * CUSH, H + 2 * CUSH);
    const cloth = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.62);
    cloth.addColorStop(0, '#1f8a57'); cloth.addColorStop(1, '#126b42');
    ctx.fillStyle = cloth; ctx.fillRect(0, 0, W, H);
    // pockets
    for (const p of POCKETS) {
      const pr = p.corner ? 23 : 20;
      ctx.fillStyle = '#050505'; ctx.beginPath(); ctx.arc(p.x, p.y, pr, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 3; ctx.stroke();
    }
    // cushions
    ctx.fillStyle = '#0f6a42';
    const seg = (pts) => { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); ctx.fill(); };
    const k = CUSH * 0.9;
    seg([CM - k + 6, -CUSH, W / 2 - SM - 4, -CUSH, W / 2 - SM + 2, 0, CM + 6, 0]);
    seg([W / 2 + SM + 4, -CUSH, W - CM + k - 6, -CUSH, W - CM - 6, 0, W / 2 + SM - 2, 0]);
    seg([CM - k + 6, H + CUSH, W / 2 - SM - 4, H + CUSH, W / 2 - SM + 2, H, CM + 6, H]);
    seg([W / 2 + SM + 4, H + CUSH, W - CM + k - 6, H + CUSH, W - CM - 6, H, W / 2 + SM - 2, H]);
    seg([-CUSH, CM - k + 6, -CUSH, H - CM + k - 6, 0, H - CM - 6, 0, CM + 6]);
    seg([W + CUSH, CM - k + 6, W + CUSH, H - CM + k - 6, W, H - CM - 6, W, CM + 6]);
    // cushion edge highlight
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 2; ctx.strokeRect(0, 0, W, H);
    // diamonds
    ctx.fillStyle = '#f3e7c9';
    const dm = -(RAIL + CUSH) / 2;
    for (let i = 1; i < 8; i++) {
      if (i === 4) continue;
      const x = (W / 8) * i;
      dia(ctx, x, dm); dia(ctx, x, H - dm);
    }
    for (let i = 1; i < 4; i++) { const y = (H / 4) * i; dia(ctx, dm, y); dia(ctx, W - dm, y); }
    // head string / foot spot
    const Rules = Pool.Rules;
    if (scene.kitchen) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([8, 8]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(Rules.HEAD_X, 0); ctx.lineTo(Rules.HEAD_X, H); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(0, 0, Rules.HEAD_X, H);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath(); ctx.arc(Rules.FOOT.x, Rules.FOOT.y, 2.5, 0, TAU); ctx.fill();
  }
  function dia(ctx, x, y) { ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 3, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - 3, y); ctx.closePath(); ctx.fill(); }

  /* ---------- balls ---------- */
  function drawBall(ctx, b, rot, alpha) {
    ctx.save();
    ctx.translate(b.x, b.y); ctx.rotate(-rot);
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.33)'; ctx.beginPath(); ctx.arc(2, 2.6, R, 0, TAU); ctx.fill();
    const col = colorOf(b.id);
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU);
    if (b.id > 8) {
      ctx.fillStyle = '#f6f3ea'; ctx.fill();
      ctx.save(); ctx.clip(); ctx.fillStyle = col; ctx.fillRect(-R, -R * 0.56, 2 * R, R * 1.12); ctx.restore();
    } else { ctx.fillStyle = col; ctx.fill(); }
    if (b.id > 0) {
      ctx.fillStyle = '#fbfaf5'; ctx.beginPath(); ctx.arc(0, 0, R * 0.5, 0, TAU); ctx.fill();
      ctx.fillStyle = '#111'; ctx.font = `bold ${R * (b.id > 9 ? 0.56 : 0.66)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(b.id), 0, R * 0.04);
    }
    const g = ctx.createRadialGradient(-R * 0.38, -R * 0.42, 0.5, 0, 0, R * 1.05);
    g.addColorStop(0, 'rgba(255,255,255,0.75)'); g.addColorStop(0.25, 'rgba(255,255,255,0.12)');
    g.addColorStop(0.7, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill();
    ctx.restore();
  }

  /* ---------- cue + guides ---------- */
  function drawCue(ctx, cx, cy, ang, pull, alpha) {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const s0 = R + 5 + pull * 75;
    const P = (d) => [cx - dx * d, cy - dy * d];
    ctx.save(); ctx.globalAlpha = alpha == null ? 1 : alpha; ctx.lineCap = 'round';
    const line = (a, b, w, c) => { const p = P(a), q = P(b); ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); };
    // shadow
    ctx.save(); ctx.translate(3, 4); line(s0, s0 + 380, 9, 'rgba(0,0,0,0.25)'); ctx.restore();
    line(s0 + 250, s0 + 380, 11, '#2b170b');
    line(s0 + 235, s0 + 250, 9.5, '#c9a227');
    line(s0 + 12, s0 + 235, 7.5, '#e7c48d');
    line(s0 + 3, s0 + 12, 6.5, '#f5f5f0');
    line(s0, s0 + 3, 6, '#3b82f6');
    ctx.restore();
  }

  function drawGuide(ctx, scene, cue) {
    const a = scene.aim;
    const hit = castRay(scene.balls, cue.x, cue.y, a.angle);
    ctx.save();
    ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    const sx = cue.x + hit.dx * R, sy = cue.y + hit.dy * R;
    if (hit.type === 'ball') {
      const legal = !scene.legalSet || scene.legalSet.has(hit.ball.id);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(hit.gx - hit.dx * R, hit.gy - hit.dy * R); ctx.stroke();
      ctx.strokeStyle = legal ? 'rgba(255,255,255,0.9)' : 'rgba(255,90,90,0.95)';
      ctx.beginPath(); ctx.arc(hit.gx, hit.gy, R, 0, TAU); ctx.stroke();
      if (!legal) {
        ctx.beginPath(); ctx.moveTo(hit.gx - 6, hit.gy - 6); ctx.lineTo(hit.gx + 6, hit.gy + 6); ctx.moveTo(hit.gx + 6, hit.gy - 6); ctx.lineTo(hit.gx - 6, hit.gy + 6); ctx.stroke();
      }
      const b = hit.ball;
      const nx = (b.x - hit.gx) / (2 * R), ny = (b.y - hit.gy) / (2 * R);
      const cos = Math.max(0, hit.dx * nx + hit.dy * ny);
      const L1 = 40 + 220 * cos;
      ctx.strokeStyle = legal ? 'rgba(255,240,150,0.95)' : 'rgba(255,90,90,0.7)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(b.x + nx * R, b.y + ny * R); ctx.lineTo(b.x + nx * (R + L1), b.y + ny * (R + L1)); ctx.stroke();
      let tx = hit.dx - cos * nx, ty = hit.dy - cos * ny; const tl = Math.hypot(tx, ty);
      if (tl > 0.02) {
        tx /= tl; ty /= tl;
        const L2 = 20 + 110 * tl;
        ctx.setLineDash([4, 5]); ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(hit.gx, hit.gy); ctx.lineTo(hit.gx + tx * L2, hit.gy + ty * L2); ctx.stroke(); ctx.setLineDash([]);
      }
    } else {
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(hit.x, hit.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(hit.x, hit.y, R, 0, TAU); ctx.stroke();
      const rx = hit.axis === 'x' ? -hit.dx : hit.dx, ry = hit.axis === 'y' ? -hit.dy : hit.dy;
      ctx.setLineDash([4, 6]); ctx.beginPath(); ctx.moveTo(hit.x, hit.y); ctx.lineTo(hit.x + rx * 90, hit.y + ry * 90); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function drawPath(ctx, pts, style, width, dash) {
    if (!pts || pts.length < 2) return;
    ctx.save(); ctx.strokeStyle = style; ctx.lineWidth = width; if (dash) ctx.setLineDash(dash);
    ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke(); ctx.restore();
  }

  function drawPlan(ctx, plan, balls, t) {
    const pulse = 0.5 + 0.5 * Math.sin(t / 180);
    ctx.save();
    if (plan.paths) {
      for (const id in plan.paths) {
        const n = +id;
        if (n === 0 || n === plan.target) continue;
        drawPath(ctx, plan.paths[id].pts, 'rgba(255,255,255,0.18)', 1.2, [3, 5]);
      }
      if (plan.paths[plan.target]) drawPath(ctx, plan.paths[plan.target].pts, 'rgba(255,214,10,0.95)', 3);
      if (plan.paths[0]) drawPath(ctx, plan.paths[0].pts, 'rgba(255,255,255,0.85)', 2, [5, 6]);
    }
    if (plan.ghost) {
      ctx.strokeStyle = 'rgba(255,214,10,0.95)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.arc(plan.ghost.x, plan.ghost.y, R, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    }
    if (plan.cue) {
      ctx.strokeStyle = `rgba(255,255,255,${0.5 + 0.5 * pulse})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(plan.cue.x, plan.cue.y, R + 5, 0, TAU); ctx.stroke();
    }
    const tb = balls.find((b) => b.id === plan.target);
    if (tb) {
      ctx.strokeStyle = `rgba(255,214,10,${0.45 + 0.55 * pulse})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(tb.x, tb.y, R + 6 + pulse * 3, 0, TAU); ctx.stroke();
    }
    if (plan.pocket != null) {
      const p = POCKETS[plan.pocket];
      ctx.strokeStyle = `rgba(255,214,10,${0.5 + 0.5 * pulse})`; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(p.x, p.y, (p.corner ? 26 : 23) + pulse * 4, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  function draw(ctx, view, dpr, scene) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.cw, view.ch);
    ctx.setTransform(dpr * view.a, dpr * view.b, dpr * view.c, dpr * view.d, dpr * view.e, dpr * view.f);
    drawTable(ctx, scene);
    if (scene.ghostBalls) for (const b of scene.ghostBalls) if (!b.pocketed) drawBall(ctx, b, view.rot, 0.28);
    if (scene.plan) drawPlan(ctx, scene.plan, scene.ghostBalls || scene.balls, scene.time);
    const cue = scene.balls.find((b) => b.id === 0);
    if (scene.aim && scene.aim.guide && cue && !cue.pocketed) drawGuide(ctx, scene, cue);
    for (const b of scene.balls) if (!b.pocketed) drawBall(ctx, b, view.rot, 1);
    if (scene.placing && cue) {
      const pulse = 0.5 + 0.5 * Math.sin(scene.time / 150);
      ctx.strokeStyle = scene.placing.valid ? `rgba(120,255,160,${0.5 + 0.5 * pulse})` : 'rgba(255,80,80,0.95)';
      ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(cue.x, cue.y, R + 7 + pulse * 3, 0, TAU); ctx.stroke();
    }
    if (scene.aim && scene.aim.cue && cue && !cue.pocketed) drawCue(ctx, cue.x, cue.y, scene.aim.angle, scene.aim.pull || 0, 1);
    if (scene.remoteAim && cue && !cue.pocketed) {
      const ra = scene.remoteAim;
      ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(cue.x, cue.y); ctx.lineTo(cue.x + Math.cos(ra.angle) * 200, cue.y + Math.sin(ra.angle) * 200); ctx.stroke(); ctx.restore();
      drawCue(ctx, cue.x, cue.y, ra.angle, ra.power || 0, 0.85);
    }
  }

  Pool.Render = { computeView, toTable, toScreen, pocketNames, castRay, draw, drawBall, colorOf, RAIL };
})();
