/* The Coach: finds the best shot by simulating candidates with the real physics,
 * reviews every shot like a human coach, tracks your habits, and drives the practice bot. */
(function () {
  'use strict';
  const Pool = (window.Pool = window.Pool || {});
  const { W, H, R, POCKETS, simulate, shotVelocity } = Pool.Physics;
  const Rules = Pool.Rules;
  const deg = (r) => (r * 180) / Math.PI;
  const pct = (p) => Math.round(p * 100) + '%';
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  let pocketName = (i) => ['top-left corner', 'top side pocket', 'top-right corner', 'bottom-left corner', 'bottom side pocket', 'bottom-right corner'][i];
  function setPocketNamer(fn) { pocketName = fn; }

  /* ---------- geometry ---------- */
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx - px, qy = ay + t * dy - py;
    return Math.sqrt(qx * qx + qy * qy);
  }
  function blockerOn(balls, ax, ay, bx, by, ignore, clr) {
    for (const b of balls) {
      if (b.pocketed || ignore.includes(b.id)) continue;
      if (segDist(b.x, b.y, ax, ay, bx, by) < clr) return b.id;
    }
    return null;
  }
  const clear = (balls, ax, ay, bx, by, ignore) => blockerOn(balls, ax, ay, bx, by, ignore, 2 * R - 0.5) === null;

  function cutLabel(c) {
    if (c < 7) return 'dead straight';
    if (c < 22) return 'a slight cut';
    if (c < 42) return 'a half-ball cut';
    if (c < 62) return 'a thin cut';
    return 'a very thin cut';
  }
  function powerWord(p) { return p < 0.33 ? 'soft' : p < 0.55 ? 'medium' : p < 0.78 ? 'firm' : 'hard'; }
  function spinWords(s) {
    if (s < -0.2) return 'with a little draw (tap the lower half of the cue ball)';
    if (s > 0.2) return 'with some follow (tap the top half of the cue ball)';
    return 'center ball';
  }

  /* All geometrically possible pots for player p from cue position. */
  function candidates(state, p, cuePos) {
    const cue = cuePos || Rules.ball(state, 0);
    const out = [];
    for (const t of Rules.legalTargets(state, p)) {
      const tb = Rules.ball(state, t);
      if (!tb || tb.pocketed) continue;
      POCKETS.forEach((pk, pi) => {
        const dx = pk.x - tb.x, dy = pk.y - tb.y, L = Math.sqrt(dx * dx + dy * dy);
        const ux = dx / L, uy = dy / L;
        if (!pk.corner && Math.abs(uy) < 0.42) return;
        const gx = tb.x - ux * 2 * R, gy = tb.y - uy * 2 * R;
        if (gx < R - 1 || gx > W - R + 1 || gy < R - 1 || gy > H - R + 1) return;
        const cx = gx - cue.x, cy = gy - cue.y, d1 = Math.sqrt(cx * cx + cy * cy);
        if (d1 < 1) return;
        const cos = (cx * ux + cy * uy) / d1;
        if (cos < 0.2) return;
        if (!clear(state.balls, cue.x, cue.y, gx, gy, [0, t])) return;
        if (!clear(state.balls, tb.x, tb.y, pk.x, pk.y, [0, t])) return;
        const ease = Math.pow(cos, 1.6) / (1 + d1 / 700) / (1 + L / 500);
        out.push({ target: t, pocket: pi, ghost: { x: gx, y: gy }, angle: Math.atan2(cy, cx), cut: deg(Math.acos(Math.min(1, cos))), d1, d2: L, ease, cue: { x: cue.x, y: cue.y } });
      });
    }
    out.sort((a, b) => b.ease - a.ease);
    return out;
  }

  function bestEase(state, p) {
    if (state.winner !== null && state.winner !== undefined) return 0;
    if (state.ballInHand && state.turn === p) return 0.8;
    const c = candidates(state, p);
    return c.length ? c[0].ease : 0;
  }

  function trial(state, cue, angle, power, spinY, record) {
    const pre = Rules.clone(state);
    const c = Rules.ball(pre, 0);
    c.x = cue.x; c.y = cue.y; c.pocketed = false;
    const v = shotVelocity(angle, power);
    const w = simulate(pre.balls, { vx: v.vx, vy: v.vy, spinX: 0, spinY }, record);
    return { pre, w, r: Rules.evaluate(pre, w) };
  }

  /* ---------- planning ---------- */
  const POWERS = [0.28, 0.42, 0.58, 0.78];
  const SPINS = [-0.6, 0, 0.5];

  function scorePot(c, r, p, power, spin) {
    const o = r.out;
    if (o.winner === p) return { score: 10 + c.ease, next: 1 };
    if (o.winner !== null || o.foul || !o.cont || !o.potted.includes(c.target)) return null;
    const next = bestEase(r.state, p);
    const cleared = !r.state.open && Rules.remaining(r.state, r.state.groups[p]) === 0 && !Rules.onTable(r.state, 8) ? 1 : 0;
    return { score: c.ease * 1.2 + next + cleared - power * 0.1 - Math.abs(spin) * 0.04, next };
  }

  function finalize(plan, state) {
    const { w, r } = trial(state, plan.cue, plan.angle, plan.power, plan.spinY, true);
    plan.paths = w.paths;
    plan.after = r.state;
    plan.outcome = r.out;
    if (plan.kind === 'pot') {
      const n = candidates(r.state, state.turn);
      plan.nextTarget = n.length ? n[0] : null;
    }
    return plan;
  }

  function planPot(state, p, cands, powers, spins) {
    let best = null;
    for (const c of cands) {
      for (const power of powers) for (const spin of spins) {
        const { r } = trial(state, c.cue, c.angle, power, spin);
        const s = scorePot(c, r, p, power, spin);
        if (s && (!best || s.score > best.score)) best = Object.assign({ kind: 'pot' }, c, { power, spinY: spin, score: s.score, nextEase: s.next });
      }
    }
    return best;
  }

  function placements(state, p) {
    const out = [];
    const maxX = state.kitchen ? Rules.HEAD_X : W - R;
    for (const t of Rules.legalTargets(state, p)) {
      const tb = Rules.ball(state, t);
      POCKETS.forEach((pk, pi) => {
        const dx = pk.x - tb.x, dy = pk.y - tb.y, L = Math.sqrt(dx * dx + dy * dy);
        const ux = dx / L, uy = dy / L;
        if (!pk.corner && Math.abs(uy) < 0.42) return;
        if (!clear(state.balls, tb.x, tb.y, pk.x, pk.y, [0, t])) return;
        const gx = tb.x - ux * 2 * R, gy = tb.y - uy * 2 * R;
        for (const d of [90, 160, 240]) for (const a of [0, -14, 14, -28, 28]) {
          const ar = (a * Math.PI) / 180;
          const bx = -ux * Math.cos(ar) + uy * Math.sin(ar), by = -uy * Math.cos(ar) - ux * Math.sin(ar);
          const x = gx + bx * d, y = gy + by * d;
          if (x < R + 2 || x > maxX - 2 || y < R + 2 || y > H - R - 2) continue;
          if (!Rules.isFree(state.balls, x, y, 0)) continue;
          if (!clear(state.balls, x, y, gx, gy, [0, t])) continue;
          const cos = Math.cos(ar);
          const ease = Math.pow(cos, 1.6) / (1 + d / 700) / (1 + L / 500);
          out.push({ target: t, pocket: pi, ghost: { x: gx, y: gy }, angle: Math.atan2(gy - y, gx - x), cut: Math.abs(a), d1: d, d2: L, ease, cue: { x, y } });
        }
      });
    }
    out.sort((a, b) => b.ease - a.ease);
    // keep variety: at most 2 per target/pocket combo
    const seen = {}, res = [];
    for (const c of out) {
      const k = c.target + ':' + c.pocket;
      seen[k] = (seen[k] || 0) + 1;
      if (seen[k] <= 3) res.push(c);
      if (res.length >= 12) break;
    }
    return res;
  }

  function planSafety(state, p, cue) {
    let best = null;
    for (const t of Rules.legalTargets(state, p)) {
      const tb = Rules.ball(state, t);
      const dx = tb.x - cue.x, dy = tb.y - cue.y, L = Math.sqrt(dx * dx + dy * dy);
      if (L < 2 * R) continue;
      const base = Math.atan2(dy, dx), half = Math.asin(Math.min(1, (2 * R * 0.6) / L));
      for (const off of [-1, 0, 1]) {
        const ang = base + off * half;
        const tx = cue.x + Math.cos(ang) * (L - 2 * R), ty = cue.y + Math.sin(ang) * (L - 2 * R);
        if (!clear(state.balls, cue.x, cue.y, tx, ty, [0, t])) continue;
        for (const power of [0.16, 0.26, 0.4]) {
          const { r } = trial(state, cue, ang, power, 0);
          const o = r.out;
          if (o.winner === 1 - p || o.foul) continue;
          let score, oppEase = null;
          if (o.winner === p) score = 5;
          else if (o.cont) score = 1 + bestEase(r.state, p);
          else { oppEase = bestEase(r.state, 1 - p); score = -oppEase; }
          if (!best || score > best.score) best = { kind: 'safety', target: t, cue: { x: cue.x, y: cue.y }, angle: ang, power, spinY: 0, score, oppEase, pocket: null };
        }
      }
    }
    return best;
  }

  function planBreak(state) {
    const cue = Rules.ball(state, 0);
    let apex = null, bd = 1e9;
    for (const b of state.balls) {
      if (b.id === 0 || b.pocketed) continue;
      const d = Math.abs(b.x - Rules.FOOT.x) + Math.abs(b.y - Rules.FOOT.y);
      if (d < bd) { bd = d; apex = b; }
    }
    const c = { x: cue.x, y: cue.y };
    return { kind: 'break', target: apex.id, cue: c, angle: Math.atan2(apex.y - c.y, apex.x - c.x), power: 1, spinY: -0.1, pocket: null };
  }

  function plan(state, p, opts) {
    opts = opts || {};
    if (state.winner !== null && state.winner !== undefined) return null;
    if (state.breakShot) return planBreak(state);
    const cue = Rules.ball(state, 0);
    let best = null;
    if (state.ballInHand) {
      const pl = placements(state, p);
      if (pl.length) best = planPot(state, p, pl.slice(0, opts.fast ? 5 : 10), [0.32, 0.48, 0.66], [-0.5, 0, 0.4]);
    }
    if (!best) {
      const cands = candidates(state, p, cue);
      if (cands.length) best = planPot(state, p, cands.slice(0, opts.fast ? 4 : 6), opts.fast ? [0.35, 0.55, 0.75] : POWERS, opts.fast ? [-0.5, 0, 0.4] : SPINS);
    }
    if (!best) best = planSafety(state, p, { x: cue.x, y: cue.y });
    if (!best) {
      // snookered: just make a legal hit attempt at the nearest legal ball
      const ts = Rules.legalTargets(state, p).map((id) => Rules.ball(state, id));
      ts.sort((a, b) => Math.hypot(a.x - cue.x, a.y - cue.y) - Math.hypot(b.x - cue.x, b.y - cue.y));
      const t = ts[0];
      if (!t) return null;
      best = { kind: 'kick', target: t.id, cue: { x: cue.x, y: cue.y }, angle: Math.atan2(t.y - cue.y, t.x - cue.x), power: 0.5, spinY: 0, pocket: null };
    }
    return finalize(best, state);
  }

  function describe(plan) {
    if (!plan) return '';
    if (plan.kind === 'break') return 'cue ball near the middle of the head line, then hit the front ball full at max power';
    if (plan.kind === 'pot') {
      return `the ${plan.target} into the ${pocketName(plan.pocket)} — ${cutLabel(plan.cut)}, ${powerWord(plan.power)} pace (~${pct(plan.power)}), ${spinWords(plan.spinY)}`;
    }
    if (plan.kind === 'safety') return `roll softly into the ${plan.target} (~${pct(plan.power)} power) and leave the cue ball where your opponent has no clear pot`;
    return `you're snookered — just make sure you hit the ${plan.target} first (~${pct(plan.power)} power)`;
  }

  /* ---------- stats ---------- */
  function newStats() {
    return { shots: 0, pots: 0, attempts: 0, fouls: 0, scratch: 0, wrongball: 0, hit8: 0, mustHit8: 0, nohit: 0, norail: 0, thin: 0, thick: 0, short: 0, rattle: 0, badPos: 0, goodPos: 0, hardChoice: 0, safeties: 0 };
  }

  const FOUL_NAMES = {
    nohit: "didn't hit any ball", hit8: 'hit the 8 first on an open table', mustHit8: "didn't hit the 8 first",
    wrongball: 'hit the wrong group first', scratch: 'scratched — cue ball in a pocket', norail: 'no ball touched a cushion after contact',
  };

  const NOPE = ['Nah, not like that.', 'Whoa — not like that!', 'Hmm, no no no.', "Okay, stop — let's fix that.", 'Not like that, my friend.', "Ooh. Let's talk about that one."];
  const CLOSE = ['So close!', 'Ahh, almost!', 'Unlucky — but fixable.', 'Close one.'];
  const GOOD = ["Yes! That's it.", 'Clean!', 'Beautiful shot.', "Now we're talking!", 'Nice one!', "That's how it's done."];
  const MEH = ['Not bad.', 'Okay…', 'Hmm.'];

  function intendedPocket(hi, plan, t) {
    const ax = hi.objVx, ay = hi.objVy, al = Math.sqrt(ax * ax + ay * ay);
    if (al < 1) return null;
    const a = { x: ax / al, y: ay / al };
    let best = null;
    POCKETS.forEach((pk, i) => {
      const vx = pk.x - hi.objX, vy = pk.y - hi.objY, L = Math.sqrt(vx * vx + vy * vy);
      const ux = vx / L, uy = vy / L;
      const dot = a.x * ux + a.y * uy;
      if (dot <= 0) return;
      const err = deg(Math.atan2(a.x * uy - a.y * ux, dot));
      const cand = { i, err, L, ux, uy };
      if (plan && plan.kind === 'pot' && plan.target === t && plan.pocket === i && Math.abs(err) < 15) cand.boost = true;
      if (!best || cand.boost || (!best.boost && Math.abs(err) < Math.abs(best.err))) best = cand;
    });
    if (best) best.a = a;
    return best;
  }

  /* Review the shot just taken. Returns a coach message. */
  function analyze(ctx) {
    const { pre, shot, w, res, plan, me, opp } = ctx;
    const st = ctx.stats;
    const o = res.out, ev = w.ev, p = pre.turn, after = res.state;
    const myG = after.groups[p] || pre.groups[p];
    st.shots++;
    const msg = { mood: 'bad', title: '', text: '', tip: '', showPlan: false, plan };
    const planTxt = plan ? describe(plan) : '';
    const better = (lead) => (plan && plan.kind !== 'break' ? `${lead || 'Better here:'} ${planTxt}.` : '');
    const potNames = (ids) => ids.length === 1 ? `the ${ids[0]}` : 'the ' + ids.slice(0, -1).join(', ') + ' and the ' + ids[ids.length - 1];

    if (o.foul) { st.fouls++; if (st[o.foul] !== undefined) st[o.foul]++; }

    // ---- game over ----
    if (o.winner !== null) {
      if (o.winner === p) {
        msg.mood = 'win';
        msg.title = pick(['🏆 That\'s the game!', '🏆 Game over — you win!']);
        msg.text = `Cleared your group and dropped the 8 clean, ${me}. That's exactly how you close a rack.`;
        msg.tip = 'Keep the same routine: pick the easiest ball, check the path, think where the cue ball stops.';
      } else {
        msg.title = pick(NOPE);
        const gl = myG ? (myG === 'solid' ? 'solids' : 'stripes') : 'group';
        if (o.winReason === 'early8') {
          msg.text = `The 8 went down before you cleared your ${gl}. That's an instant loss in 8-ball.`;
          msg.tip = 'Treat the 8 like a bomb until it\'s your last ball: never hit it first and keep your shots away from it.';
        } else if (o.winReason === 'scratch8') {
          msg.text = 'You sank the 8… but the cue ball went in too. That\'s a loss.';
          msg.tip = 'On the 8, use the softest pace that gets it there, and add a little draw on straight shots so the cue ball can\'t follow it in.';
        } else {
          msg.text = `The 8 dropped, but on a foul (${FOUL_NAMES[o.foul] || 'foul'}). That counts as a loss.`;
          msg.tip = 'When you shoot the 8, make sure the 8 is the very first ball you touch.';
        }
        msg.showPlan = !!plan;
      }
      return msg;
    }

    // ---- break ----
    if (o.breakShot) {
      if (o.foul === 'scratch') {
        msg.title = 'Scratch on the break.';
        msg.text = `Cue ball went in, so ${opp} gets ball in hand.`;
        msg.tip = 'Hit the front ball dead-square. A full hit transfers the energy into the rack and the cue ball stops near the middle instead of flying around.';
      } else if (o.foul) {
        msg.title = pick(NOPE);
        msg.text = `Foul on the break: you ${FOUL_NAMES[o.foul]}.`;
        msg.tip = 'Aim straight at the front ball of the triangle and hit hard.';
      } else if (o.obj.length) {
        msg.mood = 'good';
        msg.title = pick(GOOD);
        msg.text = `Strong break — ${potNames(o.obj)} dropped${o.eightRespot ? ' (the 8 went in too, so it gets re-spotted)' : ''}. The table is still open.`;
        msg.tip = 'Now take the easiest ball on the table. Whatever you sink first becomes your group — solids or stripes.';
        st.pots += o.obj.length;
      } else {
        msg.mood = 'info';
        msg.title = 'Decent break.';
        msg.text = `Nothing dropped this time — it happens. ${opp}'s turn.`;
        msg.tip = 'For a stronger break, hit the front ball as square as possible at 100% power.';
      }
      return msg;
    }

    // ---- fouls ----
    if (o.foul) {
      msg.showPlan = !!plan;
      msg.title = pick(NOPE);
      const tail = ` ${opp} gets ball in hand.`;
      if (o.foul === 'nohit') {
        msg.text = `You didn't touch any ball. That's a foul.` + tail;
        msg.tip = 'Use the aim line: the white circle shows exactly where the cue ball will be when it makes contact. ' + better('Here I\'d have played');
      } else if (o.foul === 'hit8') {
        msg.text = 'You hit the 8 first. On an open table you can hit anything EXCEPT the 8.' + tail;
        msg.tip = better('Instead go for');
      } else if (o.foul === 'mustHit8') {
        msg.text = `All your ${myG === 'solid' ? 'solids' : 'stripes'} are down, so the 8 is the only legal ball now — you hit the ${o.firstHit} first.` + tail;
        msg.tip = better('Do this instead:');
      } else if (o.foul === 'wrongball') {
        const mine = myG === 'solid' ? 'solids (1–7)' : 'stripes (9–15)';
        msg.text = (o.firstHit === 8
          ? `You hit the 8 first — the 8 is off-limits until all your ${mine} are down.`
          : `You hit the ${o.firstHit} first — that's ${opp}'s ball. Your first contact must be one of your ${mine}.`) + tail;
        msg.tip = better('Do this instead:');
      } else if (o.foul === 'scratch') {
        const hi = ev.hitInfo;
        let why;
        if (!hi) why = 'You missed every ball and the cue ball dropped.';
        else if (hi.cut < 20 && shot.spinY > -0.2) why = 'On a straight-ish shot the cue ball follows the object ball, and it rolled right in behind it.';
        else why = 'After contact the cue ball runs off at about 90° from the object ball\'s path (the "tangent line") — and that line led straight into a pocket.';
        msg.text = (o.obj.length ? `You sank ${potNames(o.obj)}, but scratched. ` : 'Scratch — the cue ball went in. ') + why + tail;
        const fixes = [];
        if (hi && hi.cut < 20) fixes.push('hit low on the cue ball (draw) so it stops or comes back');
        else fixes.push('change the cue ball\'s path: follow (top) bends it forward, draw (bottom) pulls it back');
        if (shot.power > 0.7) fixes.push(`use less power — ${pct(shot.power)} was way more than needed`);
        msg.tip = 'Next time: ' + fixes.join(', and ') + '. Watch the dotted line in the aim guide — that\'s where the cue ball heads after contact.';
      } else if (o.foul === 'norail') {
        msg.text = 'Too soft! After the cue ball hits a ball, some ball has to touch a cushion (or go in). Nothing did.' + tail;
        msg.tip = 'Even on a safety, give it enough pace that the object ball or the cue ball reaches a rail.';
      }
      return msg;
    }

    // ---- legal pot(s) ----
    if (o.cont) {
      st.pots += o.obj.length; st.attempts++;
      msg.mood = 'good';
      msg.title = pick(GOOD);
      let text = `You sank ${potNames(o.obj)}.`;
      if (o.assigned) text += ` That makes you ${o.assigned === 'solid' ? 'SOLIDS (1–7)' : 'STRIPES (9–15)'} — ${opp} gets ${o.assigned === 'solid' ? 'stripes' : 'solids'}.`;
      const g = after.groups[p];
      if (g && Rules.remaining(after, g) === 0) text += ' All your balls are down — now sink the 8 to win!';
      msg.text = text;
      const next = candidates(after, p);
      if (next.length && next[0].ease > 0.42) {
        st.goodPos++;
        msg.tip = `Great position — the ${next[0].target} to the ${pocketName(next[0].pocket)} is set up nicely.`;
      } else if (next.length) {
        msg.tip = `Next is playable: the ${next[0].target} to the ${pocketName(next[0].pocket)} (${cutLabel(next[0].cut)}).`;
      } else {
        st.badPos++;
        msg.mood = 'ok';
        msg.title = pick(MEH) + ' Good pot, poor position.';
        let adv = 'before you shoot, picture where the cue ball will stop and use follow (top) or draw (bottom) to steer it.';
        if (plan && plan.kind === 'pot' && o.obj.includes(plan.target) && shot.power - plan.power > 0.2) adv = `that pot only needed about ${pct(plan.power)} power — softer pace keeps the cue ball under control.`;
        msg.tip = 'You left yourself no clear pot. Think one shot ahead: ' + adv;
        msg.showPlan = !!plan && plan.kind === 'pot';
      }
      return msg;
    }

    // ---- legal miss ----
    const t = ev.firstHit, hi = ev.hitInfo;
    const oppEase = bestEase(after, 1 - p);
    const ip = hi ? intendedPocket(hi, plan, t) : null;
    msg.showPlan = !!plan;
    if (!ip || Math.abs(ip.err) > 28) {
      if (oppEase < 0.15) {
        st.safeties++;
        msg.mood = 'good';
        msg.title = 'Smart safety.';
        msg.text = `No pot, but ${opp} has nothing easy now. That's real pool thinking.`;
        msg.tip = plan && plan.kind === 'pot' ? `Though there was a pot on: ${planTxt}.` : 'When there\'s no good pot, this is exactly what you should do.';
        msg.showPlan = plan && plan.kind === 'pot';
      } else if (plan && plan.kind === 'safety') {
        const followed = Math.abs(shot.angle - plan.angle) < 0.02 && Math.abs(shot.power - plan.power) < 0.08;
        msg.mood = 'ok';
        msg.title = followed ? 'Right idea.' : 'Good idea, so-so result.';
        msg.text = followed
          ? `That was my pick too — the balls just didn't leave ${opp} as stuck as I hoped. That's pool.`
          : `Playing safe was the right call, but ${opp} still has a look at a pot.`;
        msg.tip = followed ? 'Keep making smart choices like that; over a game they pay off.' : `Sharper version: ${planTxt}.`;
        msg.showPlan = !followed;
      } else {
        msg.title = pick(NOPE);
        msg.text = `The ${t} wasn't heading toward any pocket, and ${opp} now has a look at the table.`;
        msg.tip = plan && plan.kind === 'safety' ? `There was no clean pot — a proper safety was the play: ${planTxt}.` : better('Do this instead:');
      }
      return msg;
    }
    st.attempts++;
    const pk = POCKETS[ip.i];
    const tol = deg(Math.atan((pk.r - 4) / ip.L));
    const err = Math.abs(ip.err);
    const fb = w.balls.find((b) => b.id === t);
    const prog = (fb.x - hi.objX) * ip.ux + (fb.y - hi.objY) * ip.uy;
    const lines = [];
    let tip = '';
    if (err <= Math.min(tol * 1.05, 5) && prog < ip.L - 20 && ev.railHits === 0) {
      st.short++;
      msg.title = pick(CLOSE);
      const need = plan && plan.kind === 'pot' && plan.target === t ? plan.power : Math.min(1, shot.power + 0.15);
      lines.push(`Your line on the ${t} was perfect — it just died before the ${pocketName(ip.i)}.`);
      tip = `${pct(shot.power)} power wasn't enough. Try around ${pct(Math.max(need, shot.power + 0.1))}. Pool players say "never up, never in".`;
    } else if (err <= Math.min(tol * 1.35, 6)) {
      st.rattle++;
      msg.title = pick(CLOSE);
      lines.push(`The ${t} hit the jaws of the ${pocketName(ip.i)} — you were only about ${err.toFixed(1)}° off.`);
      tip = 'Aim for the dead center of the pocket, and a slightly smoother, softer pace lets balls drop instead of rattling out.';
    } else {
      const dir = { x: hi.dirX, y: hi.dirY };
      const ang = (ax, ay) => deg(Math.acos(Math.max(-1, Math.min(1, dir.x * ax + dir.y * ay))));
      const idealCut = ang(ip.ux, ip.uy), actualCut = ang(ip.a.x, ip.a.y);
      const thin = actualCut > idealCut;
      st[thin ? 'thin' : 'thick']++;
      msg.title = pick(NOPE);
      lines.push(`You ${thin ? 'overcut' : 'undercut'} the ${t} by about ${err.toFixed(0)}° — the hit was too ${thin ? 'thin' : 'full'}, so it missed the ${pocketName(ip.i)}.`);
      tip = thin
        ? `Aim fuller: hit more of the ${t}. Put the white ghost circle so it sits exactly opposite the pocket, touching the ${t}.`
        : `Aim thinner: hit less of the ${t}. Move the ghost circle further out toward the edge, exactly opposite the pocket.`;
    }
    // shot selection critique
    const myCands = candidates(pre, p, Rules.ball(pre, 0));
    const chosen = myCands.find((c) => c.target === t && c.pocket === ip.i);
    if (plan && plan.kind === 'pot' && (plan.target !== t || plan.pocket !== ip.i) && (!chosen || plan.ease > chosen.ease + 0.12)) {
      st.hardChoice++;
      lines.push(!chosen ? 'Also, that pot wasn\'t really on — the path was blocked or too steep.' : 'Honestly though, you picked a harder shot than you needed.');
      tip += ` The better shot: ${planTxt}.`;
    } else if (plan && plan.kind === 'safety') {
      lines.push('There was no good pot here, so a safety was smarter.');
      tip += ` Try: ${planTxt}.`;
    }
    if (oppEase > 0.45) lines.push(`Heads up — you've left ${opp} an easy one.`);
    msg.text = lines.join(' ');
    msg.tip = tip;
    return msg;
  }

  /* Message at the start of a human's turn. */
  function turnTip(state, p, plan, lastOut, names) {
    const opp = names[1 - p];
    let pre = '';
    if (lastOut && lastOut.shooter !== p && lastOut.foul) pre = `${opp} fouled (${FOUL_NAMES[lastOut.foul]}). `;
    if (state.breakShot) return { mood: 'info', title: 'Break time!', text: 'Drag the white ball anywhere behind the line, aim at the front ball of the triangle and hit it full at 100%.', tip: '', plan, showPlan: true };
    let text;
    if (state.ballInHand) text = pre + 'Ball in hand — drag the white ball anywhere you like.' + (plan && plan.kind === 'pot' ? ` I'd set up ${describe(plan)}.` : '');
    else if (!plan) text = pre + 'Your shot.';
    else if (plan.kind === 'pot') text = pre + `Your shot. Best look: ${describe(plan)}.`;
    else if (plan.kind === 'safety') text = pre + `No clean pot here. Play safe: ${describe(plan)}.`;
    else text = pre + `Tricky spot — ${describe(plan)}.`;
    let tip = '';
    if (state.open) tip = 'Table is open: hit any ball except the 8. The first ball you sink decides your group.';
    else if (Rules.remaining(state, state.groups[p]) === 0) tip = 'Only the 8 left for you. Hit it first and keep the cue ball out of the pockets!';
    return { mood: 'info', title: state.ballInHand ? 'Ball in hand!' : 'Your turn', text, tip, plan, showPlan: !!plan };
  }

  function summaryTips(st) {
    const tips = [];
    if (st.scratch >= 2) tips.push(`You scratched ${st.scratch} times. Learn the tangent line: after hitting a ball, the cue ball leaves at 90° to the object ball's path. On straight shots, hit low (draw) to stop it.`);
    if (st.wrongball + st.hit8 + st.mustHit8 >= 1) tips.push('Know your target: your first contact must always be one of your own balls (or the 8 when you\'re down to it).');
    if (st.thin > st.thick + 1) tips.push('You tend to overcut (hit too thin). Aim a touch fuller than feels natural.');
    if (st.thick > st.thin + 1) tips.push('You tend to hit balls too full. Aim a touch thinner — line the ghost ball up exactly opposite the pocket.');
    if (st.short >= 2) tips.push('Several balls stopped short. Firmer pace — never up, never in.');
    if (st.rattle >= 2) tips.push('Lots of rattles: aim for the center of the pocket and use a smoother, softer stroke.');
    if (st.badPos >= 2) tips.push('Position: you often potted and left nothing. Decide where the cue ball should stop BEFORE you shoot.');
    if (st.hardChoice >= 2) tips.push('Shot selection: you picked harder shots than needed. Look for the straightest ball closest to a pocket first.');
    if (st.norail >= 1 || st.nohit >= 1) tips.push('Always hit a legal ball and get something to a cushion — free ball-in-hand wins games for your opponent.');
    if (!tips.length) tips.push('Solid, disciplined game. Next level: plan two balls ahead, not just one.');
    return tips.slice(0, 4);
  }

  /* ---------- bot ---------- */
  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  const BOT = { easy: { aim: 2.2, pow: 0.15, fast: true }, medium: { aim: 0.8, pow: 0.08, fast: true }, hard: { aim: 0.35, pow: 0.04, fast: false } };
  function botShot(state, p, level) {
    const cfg = BOT[level] || BOT.medium;
    const pl = plan(state, p, { fast: cfg.fast });
    if (!pl) return null;
    const errA = pl.kind === 'break' ? gauss() * 0.6 : gauss() * cfg.aim;
    return {
      cue: pl.cue, angle: pl.angle + (errA * Math.PI) / 180,
      power: Math.max(0.1, Math.min(1, pl.power * (1 + gauss() * cfg.pow))), spinX: 0, spinY: pl.spinY, plan: pl,
    };
  }

  Pool.Coach = {
    setPocketNamer, candidates, plan, describe, analyze, turnTip, summaryTips, newStats, botShot,
    FOUL_NAMES, cutLabel, segDist,
  };
})();
