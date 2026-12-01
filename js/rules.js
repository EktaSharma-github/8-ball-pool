/* 8-ball rules: racking, legal targets, and shot evaluation (fouls, groups, win/loss). */
(function () {
  'use strict';
  const Pool = (window.Pool = window.Pool || {});
  const { W, H, R } = Pool.Physics;

  const FOOT = { x: W * 0.75, y: H / 2 };
  const HEAD_X = W * 0.25;
  const CUE_START = { x: W * 0.2, y: H / 2 };

  function groupOf(id) {
    if (id === 0) return 'cue';
    if (id === 8) return 'eight';
    return id < 8 ? 'solid' : 'stripe';
  }
  const other = (g) => (g === 'solid' ? 'stripe' : 'solid');
  const groupLabel = (g) => (g === 'solid' ? 'Solids (1–7)' : g === 'stripe' ? 'Stripes (9–15)' : 'Open table');

  function shuffle(a, rng) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function newRack(rng = Math.random) {
    const pos = [];
    const dx = R * Math.sqrt(3) + 0.2, dy = 2 * R + 0.2;
    for (let r = 0; r < 5; r++) for (let i = 0; i <= r; i++) pos.push({ x: FOOT.x + r * dx, y: FOOT.y + (i - r / 2) * dy });
    const solids = shuffle([1, 2, 3, 4, 5, 6, 7], rng);
    const stripes = shuffle([9, 10, 11, 12, 13, 14, 15], rng);
    const ids = new Array(15).fill(null);
    ids[4] = 8;
    if (rng() < 0.5) { ids[10] = solids.pop(); ids[14] = stripes.pop(); }
    else { ids[10] = stripes.pop(); ids[14] = solids.pop(); }
    const rest = shuffle(solids.concat(stripes), rng);
    for (let i = 0; i < 15; i++) if (ids[i] === null) ids[i] = rest.pop();
    const balls = [{ id: 0, x: CUE_START.x, y: CUE_START.y, pocketed: false }];
    for (let i = 0; i < 15; i++) balls.push({ id: ids[i], x: pos[i].x, y: pos[i].y, pocketed: false });
    return balls;
  }

  function newGame(names, breaker) {
    return {
      balls: newRack(), turn: breaker || 0, breaker: breaker || 0,
      groups: [null, null], open: true, breakShot: true,
      ballInHand: true, kitchen: true, winner: null, winReason: null,
      names: names.slice(0, 2), shotNo: 0,
    };
  }

  function clone(s) { return JSON.parse(JSON.stringify(s)); }
  const ball = (s, id) => s.balls.find((b) => b.id === id);
  const onTable = (s, id) => { const b = ball(s, id); return b && !b.pocketed; };
  function remaining(s, g) {
    if (!g) return 7;
    return s.balls.filter((b) => !b.pocketed && groupOf(b.id) === g).length;
  }

  // Which balls may the player legally hit first right now?
  function legalTargets(s, p) {
    const objs = s.balls.filter((b) => !b.pocketed && b.id !== 0);
    if (s.breakShot) return objs.map((b) => b.id);
    if (s.open || !s.groups[p]) return objs.filter((b) => b.id !== 8).map((b) => b.id);
    const g = s.groups[p];
    const mine = objs.filter((b) => groupOf(b.id) === g).map((b) => b.id);
    return mine.length ? mine : [8];
  }

  function isFree(balls, x, y, ignoreId) {
    if (x < R || x > W - R || y < R || y > H - R) return false;
    for (const b of balls) {
      if (b.pocketed || b.id === ignoreId) continue;
      const dx = b.x - x, dy = b.y - y;
      if (dx * dx + dy * dy < (2 * R + 0.5) * (2 * R + 0.5)) return false;
    }
    return true;
  }

  function findFreeSpot(balls, x, y, ignoreId, maxX) {
    const lim = maxX || W - R;
    if (isFree(balls, x, y, ignoreId) && x <= lim) return { x, y };
    for (let rad = 2 * R; rad < 600; rad += R) {
      for (let a = 0; a < 24; a++) {
        const px = x + Math.cos((a / 24) * Math.PI * 2) * rad;
        const py = y + Math.sin((a / 24) * Math.PI * 2) * rad;
        if (px <= lim && isFree(balls, px, py, ignoreId)) return { x: px, y: py };
      }
    }
    return { x, y };
  }

  /* Evaluate a finished shot.
   * pre: state before the shot (with the cue ball where it was struck from)
   * w: finished physics world. Returns { state, out }. */
  function evaluate(pre, w) {
    const ev = w.ev;
    const p = pre.turn, o = 1 - p;
    const s = clone(pre);
    s.balls = w.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, pocketed: b.pocketed }));
    const potted = ev.potted.map((x) => x.id);
    const cueIn = potted.includes(0);
    const eightIn = potted.includes(8);
    const obj = potted.filter((id) => id !== 0 && id !== 8);
    const myGroup = pre.groups[p];

    let foul = null;
    if (ev.firstHit === null) foul = 'nohit';
    else if (!pre.breakShot) {
      if (pre.open || !myGroup) { if (ev.firstHit === 8) foul = 'hit8'; }
      else {
        const need = remaining(pre, myGroup) > 0 ? myGroup : 'eight';
        if (groupOf(ev.firstHit) !== need) foul = need === 'eight' ? 'mustHit8' : 'wrongball';
      }
    }
    if (cueIn && !foul) foul = 'scratch';
    if (!foul && potted.length === 0 && !ev.railAfterContact) foul = 'norail';

    const out = {
      shooter: p, foul, cueIn, potted, obj, eightIn, firstHit: ev.firstHit,
      assigned: null, winner: null, winReason: null, cont: false, breakShot: pre.breakShot, eightRespot: false,
    };

    if (eightIn && !pre.breakShot) {
      const cleared = myGroup && !pre.open && remaining(pre, myGroup) === 0;
      if (cleared && !foul) { out.winner = p; out.winReason = 'win'; }
      else {
        out.winner = o;
        out.winReason = !cleared ? 'early8' : cueIn ? 'scratch8' : 'foul8';
      }
      s.winner = out.winner; s.winReason = out.winReason;
    } else {
      if (eightIn) {
        const e = ball(s, 8);
        const spot = findFreeSpot(s.balls, FOOT.x, FOOT.y, 8);
        e.pocketed = false; e.x = spot.x; e.y = spot.y;
        out.eightRespot = true;
      }
      if (!foul && pre.open && !pre.breakShot && obj.length) {
        const g = groupOf(obj[0]);
        s.groups[p] = g; s.groups[o] = other(g); s.open = false;
        out.assigned = g;
      }
      if (foul) { s.turn = o; s.ballInHand = true; }
      else {
        let legal;
        if (pre.breakShot || pre.open) legal = obj.length > 0;
        else legal = obj.some((id) => groupOf(id) === myGroup);
        out.cont = legal;
        if (!legal) s.turn = o;
        s.ballInHand = false;
      }
      if (cueIn) {
        const c = ball(s, 0);
        const spot = findFreeSpot(s.balls, CUE_START.x, CUE_START.y, 0);
        c.pocketed = false; c.x = spot.x; c.y = spot.y;
      }
    }
    s.breakShot = false; s.kitchen = false; s.shotNo++;
    return { state: s, out };
  }

  Pool.Rules = {
    FOOT, HEAD_X, CUE_START, groupOf, other, groupLabel, newRack, newGame, clone,
    ball, onTable, remaining, legalTargets, isFree, findFreeSpot, evaluate,
  };
})();
