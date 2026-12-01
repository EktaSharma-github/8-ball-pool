/* App controller: screens, input, game loop, online sync, coach UI. */
(function () {
  'use strict';
  const { Physics, Rules, Coach, Render, Net } = window.Pool;
  const { R, W, H, DT } = Physics;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const store = {
    get(k, d) { try { const v = localStorage.getItem('8bc.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('8bc.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  const app = {
    mode: null, me: 0, botLevel: 'medium', state: null, world: null, acc: 0, lastT: 0,
    aim: { angle: Math.PI, power: 0.5, spinX: 0, spinY: 0 },
    guide: store.get('guide', true), coachLevel: store.get('coach', 'full'), voice: store.get('voice', false),
    plan: null, overlay: null, msg: null, lastReviewShot: -9,
    stats: [Coach.newStats(), Coach.newStats()],
    link: null, isHost: false, remoteAim: null, botAim: null, pendingResult: null, awaitingResult: false,
    shooterLocal: false, preShot: null, lastShot: null, shotPlan: null, lastOut: null,
    drag: null, placingValid: true, view: null, dpr: 1, botTimer: null, gameId: 0, lastSend: 0,
  };

  const canvas = $('#table');
  const ctx = canvas.getContext('2d');

  /* ---------------- screens ---------------- */
  function showScreen(name) {
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + name));
    if (name === 'game') requestAnimationFrame(resize);
  }
  const openModal = (id) => $('#' + id).classList.remove('hidden');
  const closeModal = (id) => $('#' + id).classList.add('hidden');

  function myName() {
    const n = ($('#screen-online').classList.contains('active') ? $('#online-name').value : $('#name-input').value).trim() || $('#name-input').value.trim();
    if (n) store.set('name', n);
    return n || 'You';
  }

  $$('[data-go]').forEach((b) => b.addEventListener('click', () => {
    unlockAudio();
    const g = b.dataset.go;
    if (g === 'rules') return openModal('modal-rules');
    if (g === 'home') { leaveGame(); return showScreen('home'); }
    if (g === 'online') { resetLobby(); $('#online-name').value = $('#name-input').value.trim(); }
    if (g === 'local') { $('#local-p1').value = $('#name-input').value.trim(); }
    showScreen(g);
  }));
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));

  $('#name-input').value = store.get('name', '');
  $('#coach-level').value = app.coachLevel;
  $('#voice-toggle').checked = app.voice;
  $('#online-name').addEventListener('input', (e) => { $('#name-input').value = e.target.value; });
  $('#coach-level').addEventListener('change', (e) => { app.coachLevel = e.target.value; store.set('coach', app.coachLevel); });
  $('#voice-toggle').addEventListener('change', (e) => { app.voice = e.target.checked; store.set('voice', app.voice); });

  $('#btn-local-start').addEventListener('click', () => {
    const a = $('#local-p1').value.trim() || 'Player 1', b = $('#local-p2').value.trim() || 'Player 2';
    startGame('local', [a, b], 0);
  });
  $$('[data-bot]').forEach((b) => b.addEventListener('click', () => {
    app.botLevel = b.dataset.bot;
    startGame('bot', [myName(), 'Coach Bot'], 0);
  }));

  /* ---------------- game lifecycle ---------------- */
  function startGame(mode, names, breaker, opts) {
    clearTimeout(app.botTimer);
    app.mode = mode; app.gameId++;
    app.state = opts && opts.state ? opts.state : Rules.newGame(names, breaker);
    app.stats = [Coach.newStats(), Coach.newStats()];
    app.world = null; app.pendingResult = null; app.awaitingResult = false; app.overlay = null;
    app.lastOut = null; app.remoteAim = null; app.botAim = null; app.msg = null; app.lastReviewShot = -9;
    app.aim.spinX = 0; app.aim.spinY = 0; updateSpinUI();
    hideCoach(true); closeModal('modal-over');
    $('#emotes').classList.toggle('hidden', mode !== 'online');
    showScreen('game');
    onTurnStart();
  }

  function leaveGame() {
    clearTimeout(app.botTimer);
    if (app.link) { app.link.send({ t: 'bye' }); app.link.close(); app.link = null; }
    app.state = null; app.world = null; app.mode = null;
    if (window.speechSynthesis) speechSynthesis.cancel();
  }

  function isHumanTurn() {
    const s = app.state;
    if (!s || s.winner !== null) return false;
    if (app.mode === 'local') return true;
    if (app.mode === 'bot') return s.turn === 0;
    return s.turn === app.me;
  }
  const canAct = () => isHumanTurn() && !app.world && !app.awaitingResult;
  const humanIdx = () => (app.mode === 'online' ? app.me : 0);

  function onTurnStart() {
    const s = app.state;
    if (!s) return;
    clearTimeout(app.botTimer);
    updateHud();
    app.plan = null;
    if (s.winner !== null) { setStatus(''); setTimeout(showGameOver, 1500); return; }
    const p = s.turn;
    if (isHumanTurn()) {
      defaultAim();
      const who = app.mode === 'local' ? `${s.names[p]}'s turn` : 'Your turn';
      setStatus(who + (s.ballInHand ? (s.kitchen ? ' · place the cue ball behind the line' : ' · ball in hand — drag the white ball') : ''));
      app.placingValid = Rules.isFree(s.balls, Rules.ball(s, 0).x, Rules.ball(s, 0).y, 0);
      if (app.coachLevel !== 'off') {
        const gid = app.gameId, shotNo = s.shotNo;
        setTimeout(() => {
          if (!app.state || app.gameId !== gid || app.state.shotNo !== shotNo) return;
          app.plan = Coach.plan(app.state, p);
          const reviewJustShown = app.lastReviewShot === shotNo - 1 && app.msg && !$('#coach').classList.contains('hidden');
          if (app.coachLevel === 'full' && !reviewJustShown) {
            const tip = Coach.turnTip(app.state, p, app.plan, app.lastOut, app.state.names);
            if (app.mode === 'local') tip.title = `${app.state.names[p]} — ${tip.title.toLowerCase()}`;
            showCoach(tip);
          } else if (reviewJustShown) pulseHint();
        }, 80);
      }
    } else if (app.mode === 'bot') {
      setStatus('Coach Bot is thinking…');
      app.botTimer = setTimeout(botMove, 900);
    } else {
      setStatus(`${s.names[p]}'s turn`);
    }
    updateControls();
  }

  function defaultAim() {
    const s = app.state, cue = Rules.ball(s, 0);
    if (s.breakShot) { app.aim.angle = Math.atan2(Rules.FOOT.y - cue.y, Rules.FOOT.x - cue.x); app.aim.power = 1; syncPower(); return; }
    const ts = Rules.legalTargets(s, s.turn).map((id) => Rules.ball(s, id));
    ts.sort((a, b) => Math.hypot(a.x - cue.x, a.y - cue.y) - Math.hypot(b.x - cue.x, b.y - cue.y));
    if (ts[0]) app.aim.angle = Math.atan2(ts[0].y - cue.y, ts[0].x - cue.x);
    if (app.aim.power > 0.9) { app.aim.power = 0.5; syncPower(); }
  }

  /* ---------------- shooting ---------------- */
  function shoot() {
    if (!canAct()) return;
    const s = app.state, cue = Rules.ball(s, 0);
    if (s.ballInHand && (!Rules.isFree(s.balls, cue.x, cue.y, 0) || (s.kitchen && cue.x > Rules.HEAD_X))) {
      toast("Can't leave the cue ball there"); return;
    }
    unlockAudio();
    const shot = { angle: app.aim.angle, power: app.aim.power, spinX: app.aim.spinX, spinY: app.aim.spinY };
    const v = Physics.shotVelocity(shot.angle, shot.power);
    const msg = { vx: v.vx, vy: v.vy, spinX: shot.spinX, spinY: shot.spinY };
    app.preShot = Rules.clone(s); app.lastShot = shot; app.shooterLocal = true; app.shotPlan = app.plan;
    app.overlay = null;
    if (app.msg && !app.msg.review) hideCoach();
    startWorld(s.balls, msg);
    if (app.mode === 'online') app.link.send(Object.assign({ t: 'shot', balls: s.balls }, msg));
    app.aim.spinX = 0; app.aim.spinY = 0; updateSpinUI();
    setStatus('');
    updateControls();
  }

  function startWorld(balls, shot) {
    app.world = Physics.makeWorld(balls, shot);
    app.world.sfx = [];
    app.acc = 0;
  }

  function onWorldDone() {
    const w = app.world;
    app.world = null;
    if (!app.shooterLocal) {
      if (app.pendingResult) applyResult(app.pendingResult);
      return;
    }
    app.shooterLocal = false;
    const pre = app.preShot, p = pre.turn;
    const res = Rules.evaluate(pre, w);
    app.state = res.state; app.lastOut = res.out;
    const human = app.mode !== 'bot' || p === 0;
    if (human) {
      const plan = app.shotPlan || Coach.plan(pre, p, { fast: true });
      const m = Coach.analyze({ pre, shot: app.lastShot, w, res, plan, me: pre.names[p], opp: pre.names[1 - p], stats: app.stats[p] });
      m.pre = pre; m.review = true;
      if (app.mode === 'local') m.title = `${pre.names[p]}: ${m.title}`;
      if (app.coachLevel !== 'off') { showCoach(m); app.lastReviewShot = pre.shotNo; }
    }
    outcomeToast(res.out, pre.names);
    if (app.mode === 'online') app.link.send({ t: 'result', state: app.state, out: res.out });
    onTurnStart();
  }

  function applyResult(msg) {
    app.pendingResult = null; app.awaitingResult = false;
    app.state = msg.state; app.lastOut = msg.out;
    outcomeToast(msg.out, msg.state.names);
    onTurnStart();
  }

  function outcomeToast(o, names) {
    const who = names[o.shooter];
    if (o.winner !== null) return;
    if (o.foul) toast(`Foul! ${who} ${Coach.FOUL_NAMES[o.foul]}`);
    else if (o.assigned) toast(`${who}: ${o.assigned === 'solid' ? 'Solids' : 'Stripes'}`);
  }

  /* ---------------- bot ---------------- */
  function botMove() {
    const s = app.state;
    if (app.mode !== 'bot' || !s || s.turn !== 1 || app.world || s.winner !== null) return;
    const b = Coach.botShot(s, 1, app.botLevel);
    if (!b) return;
    if (s.ballInHand) {
      const c = Rules.ball(s, 0);
      const spot = Rules.isFree(s.balls, b.cue.x, b.cue.y, 0) ? b.cue : Rules.findFreeSpot(s.balls, b.cue.x, b.cue.y, 0);
      c.x = spot.x; c.y = spot.y;
    }
    app.botAim = { angle: b.angle - 0.25, power: 0 };
    setStatus('Coach Bot is lining up…');
    const t0 = performance.now(), gid = app.gameId;
    const anim = () => {
      if (app.gameId !== gid || !app.botAim) return;
      const k = Math.min(1, (performance.now() - t0) / 900);
      const e = 1 - Math.pow(1 - k, 3);
      app.botAim.angle = b.angle - 0.25 * (1 - e);
      app.botAim.power = b.power * 0.8 * e;
      if (k < 1) requestAnimationFrame(anim);
      else app.botTimer = setTimeout(() => {
        if (app.gameId !== gid) return;
        app.botAim = null;
        const v = Physics.shotVelocity(b.angle, b.power);
        app.preShot = Rules.clone(app.state); app.lastShot = b; app.shooterLocal = true; app.shotPlan = null;
        startWorld(app.state.balls, { vx: v.vx, vy: v.vy, spinX: 0, spinY: b.spinY });
        setStatus('');
      }, 250);
    };
    requestAnimationFrame(anim);
  }

  /* ---------------- input ---------------- */
  function tablePt(e) {
    const r = canvas.getBoundingClientRect();
    return Render.toTable(app.view, e.clientX - r.left, e.clientY - r.top);
  }
  function setAimTo(p) {
    const cue = Rules.ball(app.state, 0);
    const dx = p.x - cue.x, dy = p.y - cue.y;
    if (dx * dx + dy * dy < (R * 0.6) ** 2) return;
    app.aim.angle = Math.atan2(dy, dx);
    sendAim();
  }
  function sendAim(force) {
    if (app.mode !== 'online' || !app.link) return;
    const now = performance.now();
    if (!force && now - app.lastSend < 70) return;
    app.lastSend = now;
    app.link.send({ t: 'aim', a: app.aim.angle, p: app.aim.power * 0.8 });
  }
  function placeCue(p) {
    const s = app.state, cue = Rules.ball(s, 0);
    const maxX = s.kitchen ? Rules.HEAD_X : W - R;
    cue.x = Math.max(R, Math.min(maxX, p.x));
    cue.y = Math.max(R, Math.min(H - R, p.y));
    app.placingValid = Rules.isFree(s.balls, cue.x, cue.y, 0);
    if (app.mode === 'online' && app.link) {
      const now = performance.now();
      if (now - app.lastSend > 60) { app.lastSend = now; app.link.send({ t: 'place', x: cue.x, y: cue.y }); }
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!app.state) return;
    unlockAudio();
    if (app.overlay && app.overlay.ghostBalls) { app.overlay = null; return; }
    if (!canAct()) return;
    canvas.setPointerCapture(e.pointerId);
    const p = tablePt(e), s = app.state, cue = Rules.ball(s, 0);
    $('#coach').classList.add('faded');
    if (s.ballInHand && Math.hypot(p.x - cue.x, p.y - cue.y) < R * 3.4) { app.drag = 'cue'; }
    else { app.drag = 'aim'; setAimTo(p); }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!app.drag || !canAct()) return;
    const p = tablePt(e);
    if (app.drag === 'cue') placeCue(p); else setAimTo(p);
  });
  const endDrag = () => {
    $('#coach').classList.remove('faded');
    if (app.drag === 'cue' && app.mode === 'online' && app.link) {
      const c = Rules.ball(app.state, 0);
      app.link.send({ t: 'place', x: c.x, y: c.y });
    }
    app.drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // fine aim (hold to repeat, accelerating)
  function holdRepeat(btn, dir) {
    let timer = null, t0 = 0;
    const tick = () => {
      if (!canAct()) return stop();
      const held = performance.now() - t0;
      const step = held < 400 ? 0.08 : held < 1500 ? 0.25 : 0.8;
      app.aim.angle += (dir * step * Math.PI) / 180;
      sendAim();
      timer = setTimeout(tick, held < 400 ? 120 : 35);
    };
    const start = (e) => { e.preventDefault(); if (!canAct()) return; t0 = performance.now(); clearTimeout(timer); tick(); };
    const stop = () => { clearTimeout(timer); timer = null; sendAim(true); };
    btn.addEventListener('pointerdown', start);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
  }
  holdRepeat($('#aim-left'), -1);
  holdRepeat($('#aim-right'), 1);

  const powerEl = $('#power');
  function syncPower() { powerEl.value = Math.round(app.aim.power * 100); $('#power-val').textContent = Math.round(app.aim.power * 100) + '%'; }
  powerEl.addEventListener('input', () => { app.aim.power = powerEl.value / 100; $('#power-val').textContent = powerEl.value + '%'; sendAim(); });
  $('#btn-shoot').addEventListener('click', shoot);

  // spin
  function updateSpinUI() {
    const x = 50 + app.aim.spinX * 38, y = 50 - app.aim.spinY * 38;
    $('.spin-dot').style.left = x + '%'; $('.spin-dot').style.top = y + '%';
    $('.pad-dot').style.left = x + '%'; $('.pad-dot').style.top = y + '%';
  }
  $('#spin-btn').addEventListener('click', () => openModal('modal-spin'));
  const pad = $('.pad-ball');
  const padSet = (e) => {
    const r = pad.getBoundingClientRect();
    let x = ((e.clientX - r.left) / r.width - 0.5) / 0.38, y = -((e.clientY - r.top) / r.height - 0.5) / 0.38;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    app.aim.spinX = Math.round(x * 20) / 20; app.aim.spinY = Math.round(y * 20) / 20;
    updateSpinUI();
  };
  pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); padSet(e); });
  pad.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') padSet(e); });
  $('#spin-reset').addEventListener('click', () => { app.aim.spinX = 0; app.aim.spinY = 0; updateSpinUI(); });
  $('#spin-done').addEventListener('click', () => closeModal('modal-spin'));
  $('#modal-spin').addEventListener('click', (e) => { if (e.target.id === 'modal-spin') closeModal('modal-spin'); });

  // hint
  $('#btn-hint').addEventListener('click', () => {
    $('#btn-hint').classList.remove('pulse');
    if (!isHumanTurn() || app.world) { toast('Coach will help on your turn'); return; }
    const s = app.state;
    if (!app.plan) app.plan = Coach.plan(s, s.turn);
    const tip = Coach.turnTip(s, s.turn, app.plan, app.lastOut, s.names);
    tip.title = '💡 ' + (app.plan && app.plan.kind === 'safety' ? 'Play safe' : "Coach's pick");
    showCoach(tip);
    if (app.plan) app.overlay = { plan: app.plan };
  });

  // menu
  $('#btn-menu').addEventListener('click', () => { $('#menu-coach').value = app.coachLevel; openModal('modal-menu'); });
  $('#menu-close').addEventListener('click', () => closeModal('modal-menu'));
  $('#menu-rules').addEventListener('click', () => { closeModal('modal-menu'); openModal('modal-rules'); });
  $('#menu-guide').addEventListener('click', () => { app.guide = !app.guide; store.set('guide', app.guide); toast(app.guide ? 'Aim guide on' : 'Aim guide off'); closeModal('modal-menu'); });
  $('#menu-voice').addEventListener('click', () => { app.voice = !app.voice; store.set('voice', app.voice); $('#voice-toggle').checked = app.voice; toast(app.voice ? '🔊 Coach voice on' : 'Coach voice off'); closeModal('modal-menu'); });
  $('#menu-coach').addEventListener('change', (e) => { app.coachLevel = e.target.value; store.set('coach', app.coachLevel); $('#coach-level').value = app.coachLevel; });
  $('#menu-quit').addEventListener('click', () => { closeModal('modal-menu'); leaveGame(); showScreen('home'); });

  // emotes
  $$('#emotes button').forEach((b) => b.addEventListener('click', () => {
    if (!app.link) return;
    app.link.send({ t: 'emote', text: b.dataset.emote });
    toast('You: ' + b.dataset.emote);
  }));

  /* ---------------- coach UI ---------------- */
  function showCoach(m) {
    app.msg = m;
    const el = $('#coach');
    el.className = m.mood || 'info';
    el.querySelector('.coach-title').textContent = m.title || '';
    el.querySelector('.coach-text').textContent = m.text || '';
    el.querySelector('.coach-tip').textContent = m.tip || '';
    const acts = el.querySelector('.coach-actions');
    acts.innerHTML = '';
    if (m.plan && m.showPlan) {
      const show = document.createElement('button');
      show.className = 'btn';
      show.textContent = m.review ? '👀 Show me the better way' : '👀 Show me';
      show.onclick = () => {
        app.overlay = { plan: m.plan, ghostBalls: m.review ? m.pre.balls : null };
        if (m.review) toast('Faded balls = where they were. Tap the table to close.');
      };
      acts.appendChild(show);
      if (!m.review && canAct() && m.plan.kind !== 'kick') {
        const set = document.createElement('button');
        set.className = 'btn';
        set.textContent = '🎯 Line it up for me';
        set.onclick = () => applyPlan(m.plan);
        acts.appendChild(set);
      }
    }
    $('#coach-reopen').classList.add('hidden');
    speak([m.title, m.text, m.tip].filter(Boolean).join('. '));
  }
  function hideCoach(forget) {
    $('#coach').classList.add('hidden');
    if (forget) app.msg = null;
    $('#coach-reopen').classList.toggle('hidden', !app.msg);
  }
  $('.coach-close').addEventListener('click', () => { hideCoach(); if (window.speechSynthesis) speechSynthesis.cancel(); });
  $('#coach-reopen').addEventListener('click', () => { if (app.msg) { const m = app.msg; showCoach(m); } });

  function applyPlan(plan) {
    if (!canAct()) return;
    const s = app.state;
    if (s.ballInHand && plan.cue) {
      const c = Rules.ball(s, 0);
      c.x = plan.cue.x; c.y = plan.cue.y;
      app.placingValid = Rules.isFree(s.balls, c.x, c.y, 0);
      if (app.mode === 'online') app.link.send({ t: 'place', x: c.x, y: c.y });
    }
    app.aim.angle = plan.angle; app.aim.power = plan.power;
    app.aim.spinX = 0; app.aim.spinY = plan.spinY || 0;
    syncPower(); updateSpinUI(); sendAim(true);
    app.overlay = { plan };
    toast(`Set: ${Math.round(plan.power * 100)}% power${plan.spinY < -0.2 ? ', draw' : plan.spinY > 0.2 ? ', follow' : ''}`);
  }

  function pulseHint() { $('#btn-hint').classList.add('pulse'); }

  function speak(text) {
    if (!app.voice || !window.speechSynthesis) return;
    try {
      speechSynthesis.cancel();
      const clean = text.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu, '').replace(/—/g, ',').replace(/~/g, 'about ');
      const u = new SpeechSynthesisUtterance(clean);
      u.rate = 1.04; u.pitch = 1;
      speechSynthesis.speak(u);
    } catch (e) { /* ignore */ }
  }

  let toastTimer = null;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function setStatus(t) { $('#status').textContent = t; }

  /* ---------------- HUD ---------------- */
  function updateHud() {
    const s = app.state;
    if (!s) return;
    for (let i = 0; i < 2; i++) {
      const el = $('#pl' + i);
      let nm = s.names[i];
      if (app.mode === 'online' && i === app.me) nm += ' (you)';
      el.querySelector('.nm').textContent = nm;
      const g = s.groups[i];
      el.querySelector('.grp').textContent = g ? (g === 'solid' ? 'Solids' : 'Stripes') + ` · ${Rules.remaining(s, g)} left` : 'Open table';
      el.classList.toggle('active', s.winner === null && s.turn === i);
      const mb = el.querySelector('.mini-balls');
      mb.innerHTML = '';
      if (g) {
        const ids = g === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
        ids.push(8);
        for (const id of ids) {
          const d = document.createElement('span');
          d.className = 'mb' + (id > 8 ? ' stripe' : '') + (Rules.onTable(s, id) ? '' : ' gone');
          d.style.backgroundColor = Render.colorOf(id);
          mb.appendChild(d);
        }
      }
    }
  }
  function updateControls() { $('.controls').classList.toggle('locked', !canAct()); }

  /* ---------------- game over ---------------- */
  function showGameOver() {
    const s = app.state;
    if (!s || s.winner === null) return;
    const wn = s.winner, ln = 1 - wn, names = s.names;
    let title;
    if (app.mode === 'online') title = wn === app.me ? 'You win! 🎉' : `${names[wn]} wins`;
    else if (app.mode === 'bot') title = wn === 0 ? 'You beat the bot! 🎉' : 'Coach Bot wins';
    else title = `${names[wn]} wins! 🎉`;
    const iWon = app.mode === 'local' || wn === humanIdx();
    $('#over-icon').textContent = iWon ? '🏆' : '🎱';
    $('#over-title').textContent = title;
    const reasons = {
      win: `${names[wn]} cleared their group and sank the 8.`,
      early8: `${names[ln]} sank the 8 too early.`,
      scratch8: `${names[ln]} scratched while potting the 8.`,
      foul8: `${names[ln]} fouled on the 8-ball shot.`,
    };
    $('#over-reason').textContent = reasons[s.winReason] || '';
    const players = app.mode === 'local' ? [0, 1] : [humanIdx()];
    const row = (label, f) => `<div>${label}</div>` + players.map((i) => `<div>${f(app.stats[i])}</div>`).join('') + (players.length === 1 ? '<div></div>' : '');
    const acc = (st) => (st.attempts ? Math.round((Math.min(st.pots, st.attempts) / st.attempts) * 100) + '%' : '—');
    $('#over-stats').innerHTML = `<div class="stat-grid"><div class="h"></div>${players.map((i) => `<div class="h">${escapeHtml(names[i])}</div>`).join('')}${players.length === 1 ? '<div></div>' : ''}` +
      row('Shots', (st) => st.shots) + row('Balls potted', (st) => st.pots) + row('Pot success', acc) +
      row('Fouls', (st) => st.fouls) + row('Scratches', (st) => st.scratch) + '</div>';
    const tips = $('#over-tips');
    tips.innerHTML = '';
    for (const i of players) {
      for (const t of Coach.summaryTips(app.stats[i])) {
        const li = document.createElement('li');
        li.textContent = (players.length > 1 ? names[i] + ': ' : '') + t;
        tips.appendChild(li);
      }
    }
    $('#over-wait').textContent = '';
    openModal('modal-over');
  }
  $('#over-home').addEventListener('click', () => { closeModal('modal-over'); leaveGame(); showScreen('home'); });
  $('#over-again').addEventListener('click', () => {
    if (app.mode === 'online') {
      if (!app.link || !app.link.open) { toast('Your friend has left'); return; }
      if (app.isHost) startOnlineRematch();
      else { app.link.send({ t: 'rematch' }); $('#over-wait').textContent = 'Asked your friend for a rematch…'; }
      return;
    }
    const prev = app.state;
    closeModal('modal-over');
    startGame(app.mode, prev.names, 1 - prev.breaker);
  });

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  /* ---------------- online ---------------- */
  function resetLobby() {
    if (app.link) { app.link.close(); app.link = null; }
    $('#lobby-choose').classList.remove('hidden');
    $('#lobby-wait').classList.add('hidden');
    $('#lobby-error').textContent = '';
    $('#btn-create').disabled = false; $('#btn-join').disabled = false;
  }
  function makeLink() {
    if (app.link) app.link.close();
    app.link = new Net.Link({
      onCode: (code) => {
        $('#room-code').textContent = code;
        $('#lobby-status').textContent = 'Waiting for your friend to join…';
      },
      onOpen: () => {
        if (!app.isHost) app.link.send({ t: 'hello', name: myName(), v: 1 });
        else $('#lobby-status').textContent = 'Friend connected! Starting…';
      },
      onData: handleNet,
      onClose: () => {
        if (app.mode === 'online') {
          setStatus('Your friend disconnected');
          showCoach({ mood: 'bad', title: 'Connection lost', text: 'Your friend left or lost their connection.', tip: 'Go back to the menu and create a new room to play again.' });
        }
      },
      onError: (msg) => {
        if (app.mode === 'online') toast(msg);
        else { $('#lobby-error').textContent = msg; $('#btn-create').disabled = false; $('#btn-join').disabled = false; }
      },
    });
    return app.link;
  }
  $('#btn-create').addEventListener('click', async () => {
    $('#lobby-error').textContent = '';
    $('#btn-create').disabled = true;
    app.isHost = true;
    $('#lobby-choose').classList.add('hidden');
    $('#lobby-wait').classList.remove('hidden');
    $('#room-code').textContent = '·····';
    $('#lobby-status').textContent = 'Creating room…';
    try { await makeLink().host(); }
    catch (e) { $('#lobby-error').textContent = e.message; resetLobbyButtons(); }
  });
  function resetLobbyButtons() { $('#btn-create').disabled = false; $('#btn-join').disabled = false; $('#lobby-choose').classList.remove('hidden'); $('#lobby-wait').classList.add('hidden'); }
  async function joinRoom(code) {
    code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5) { $('#lobby-error').textContent = 'Room codes are 5 letters/numbers.'; return; }
    $('#lobby-error').textContent = '';
    $('#btn-join').disabled = true;
    app.isHost = false;
    $('#lobby-error').textContent = '';
    $('#lobby-choose').classList.add('hidden');
    $('#lobby-wait').classList.remove('hidden');
    $('#room-code').textContent = code;
    $('#lobby-status').textContent = 'Connecting to your friend…';
    try { await makeLink().join(code); }
    catch (e) { $('#lobby-error').textContent = e.message; resetLobbyButtons(); }
  }
  $('#btn-join').addEventListener('click', () => joinRoom($('#join-code').value));
  $('#join-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom($('#join-code').value); });
  $('#btn-share').addEventListener('click', async () => {
    const code = $('#room-code').textContent;
    const url = location.origin + location.pathname + '?room=' + code;
    const text = `Play 8-ball with me! Room code ${code}`;
    try {
      if (navigator.share) await navigator.share({ title: '8 Ball Coach', text, url });
      else { await navigator.clipboard.writeText(url); toastLobby('Link copied!'); }
    } catch (e) {
      try { await navigator.clipboard.writeText(url); toastLobby('Link copied!'); } catch (e2) { toastLobby(url); }
    }
  });
  function toastLobby(t) { $('#lobby-status').textContent = t; }

  function startOnlineRematch() {
    const prev = app.state;
    startGame('online', prev.names, 1 - prev.breaker);
    app.link.send({ t: 'start', state: app.state });
  }

  function handleNet(d) {
    if (!d || typeof d !== 'object') return;
    switch (d.t) {
      case 'hello':
        if (!app.isHost) return;
        app.me = 0;
        startGame('online', [myName(), String(d.name || 'Friend').slice(0, 14)], 0);
        app.link.send({ t: 'start', state: app.state });
        break;
      case 'start':
        if (app.isHost) return;
        app.me = 1;
        startGame('online', null, null, { state: d.state });
        break;
      case 'aim':
        if (!isHumanTurn()) app.remoteAim = { angle: +d.a || 0, power: +d.p || 0 };
        break;
      case 'place':
        if (app.state && !isHumanTurn() && app.state.ballInHand) {
          const c = Rules.ball(app.state, 0);
          c.x = +d.x; c.y = +d.y;
        }
        break;
      case 'shot':
        if (!app.state || isHumanTurn()) return;
        app.remoteAim = null; app.awaitingResult = true; app.pendingResult = null;
        app.shooterLocal = false;
        startWorld(d.balls, { vx: +d.vx, vy: +d.vy, spinX: +d.spinX || 0, spinY: +d.spinY || 0 });
        setStatus('');
        updateControls();
        break;
      case 'result':
        if (app.world) app.pendingResult = d;
        else applyResult(d);
        break;
      case 'emote':
        toast(`${app.state ? app.state.names[1 - app.me] : 'Friend'}: ${String(d.text).slice(0, 30)}`);
        break;
      case 'rematch':
        if (app.isHost && app.state && app.state.winner !== null) startOnlineRematch();
        break;
      case 'full':
        $('#lobby-error').textContent = 'That room already has two players.';
        resetLobbyButtons();
        break;
      case 'bye':
        if (app.mode === 'online') setStatus('Your friend left the game');
        break;
    }
  }

  /* ---------------- audio ---------------- */
  let actx = null;
  function unlockAudio() {
    if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
  }
  function blip(freq, dur, vol, type) {
    if (!actx || actx.state !== 'running') return;
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function playSfx(list) {
    let n = 0;
    for (const s of list) {
      if (n > 3) break;
      if (s.type === 'ball' && s.v > 40) { blip(1400 + Math.random() * 400, 0.04, Math.min(0.35, s.v / 3000), 'triangle'); n++; }
      else if (s.type === 'rail' && s.v > 80) { blip(170, 0.08, Math.min(0.25, s.v / 4000)); n++; }
      else if (s.type === 'pocket') { blip(95, 0.22, 0.4); n++; }
    }
  }

  /* ---------------- render loop ---------------- */
  function resize() {
    const wrap = $('#table-wrap');
    const r = wrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    app.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(r.width * app.dpr);
    canvas.height = Math.round(r.height * app.dpr);
    app.view = Render.computeView(r.width, r.height);
    const names = Render.pocketNames(app.view);
    Coach.setPocketNamer((i) => names[i]);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));
  if (window.ResizeObserver) new ResizeObserver(resize).observe($('#table-wrap'));

  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, app.lastT ? (t - app.lastT) / 1000 : 0);
    app.lastT = t;
    if (app.world) {
      app.acc += dt;
      let n = 0;
      while (app.acc >= DT && !app.world.done && n < 60) { Physics.step(app.world); app.acc -= DT; n++; }
      playSfx(app.world.sfx); app.world.sfx.length = 0;
      if (app.world.done) onWorldDone();
    }
    if (!app.state || !app.view || !$('#screen-game').classList.contains('active')) return;
    const s = app.state;
    const balls = app.world ? app.world.balls : s.balls;
    const my = canAct();
    Render.draw(ctx, app.view, app.dpr, {
      balls, time: t,
      kitchen: s.kitchen && s.ballInHand && !app.world,
      aim: my ? { angle: app.aim.angle, guide: app.guide, cue: true, pull: app.aim.power * 0.8 } : null,
      legalSet: my ? new Set(Rules.legalTargets(s, s.turn)) : null,
      placing: my && s.ballInHand ? { valid: app.placingValid } : null,
      plan: app.overlay && app.overlay.plan, ghostBalls: app.overlay && app.overlay.ghostBalls,
      remoteAim: app.world || my ? null : app.mode === 'bot' ? app.botAim : app.remoteAim,
    });
    updateControls();
  }
  requestAnimationFrame(frame);

  /* ---------------- deep link ---------------- */
  const params = new URLSearchParams(location.search);
  const room = params.get('room');
  if (room) {
    history.replaceState(null, '', location.pathname);
    resetLobby();
    showScreen('online');
    $('#join-code').value = room.toUpperCase();
    $('#online-name').value = store.get('name', '');
  }

  // debug/testing hook
  window.__app = app;
})();
