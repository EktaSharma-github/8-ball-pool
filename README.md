# 🎱 8 Ball Coach

A mobile-first 8-ball pool game you can play **online with a friend**, with a built-in **coach** that teaches you the rules and reviews every shot. It tells you when you did something wrong ("Nah, not like that…"), explains why, and shows what you should have done instead.

No install and no account. It's a static web page that runs in your phone's browser.

## Features

- **Play a friend online**: create a room, share the 5-letter code or invite link, and play phone-to-phone over WebRTC (via PeerJS). You see your friend aim live, and there are quick emoji reactions.
- **Pass & play**: two players on one phone. The coach addresses each player by name.
- **Practice vs Coach Bot**: Easy, Medium or Hard. The bot uses the same brain as the coach.
- **The Coach**
  - Finds the best shot by running candidate shots through the game's own physics (target ball, pocket, power, follow/draw). It also checks where the cue ball ends up for your next shot.
  - When you have **ball in hand**, it shows where to place the cue ball.
  - When there's no good pot, it suggests a **safety** that leaves your opponent the least.
  - **After every shot** it explains what happened like a real coach:
    - fouls: scratch, wrong ball first, no hit, no cushion, hitting the 8 early
    - misses: overcut or undercut (by how many degrees), not enough pace, rattled in the jaws
    - bad shot choice: "the 6 in the corner was the easier shot"
    - position: "good pot, but you left yourself nothing"
    - leaving your opponent an easy shot
  - **👀 Show me the better way** replays the position with faded balls and draws the better shot: ghost ball, object-ball path, cue-ball path and pocket.
  - **🎯 Line it up for me** sets the aim, power and spin, so you can feel what a good shot looks like.
  - **End-of-game report**: your stats plus personalised tips based on your habits (for example "you tend to overcut").
  - Optional **🔊 coach voice** reads the advice aloud.
- **Aim guide**: ghost-ball circle, object-ball direction and the cue ball's tangent line. A red ✕ means you're aiming at a ball you're not allowed to hit first.
- **Spin**: follow, draw and side english.
- Full **8-ball rules** (casual "no-call"), explained in plain language under *Learn the rules & basics*.

## How to play on your phones

The game has to be hosted at a public URL so both phones can open it. Any static host works:

### Option A — GitHub Pages
1. Push this repo to GitHub (on a public repo, or a plan that allows Pages for private repos).
2. Go to **Settings → Pages**, choose *Deploy from a branch*, then pick the branch and the `/ (root)` folder.
3. Open `https://<your-username>.github.io/<repo-name>/` on your phone.

### Option B — Netlify Drop (30 seconds, no account setup)
1. Go to https://app.netlify.com/drop
2. Drag this whole folder onto the page and open the URL it gives you.

Then:
1. You: **Play a friend online → Create a room → Share invite link**.
2. Your friend opens the link (or enters the code) and taps **Join**.
3. The host breaks first. Rematches alternate the break.

Tip: on your phone, use *Add to Home Screen* and it opens full-screen like an app.

## Controls

| Action | How |
|---|---|
| Aim | Touch / drag anywhere on the table |
| Fine aim | Hold ⟲ / ⟳ |
| Power | Slider |
| Shoot | **SHOOT** |
| Spin | Tap the little white ball |
| Ball in hand | Drag the cue ball |
| Coach's pick | 💡 |

## Run locally

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

(Local, pass-and-play and bot modes also work offline. Online mode needs internet.)

## Notes on online play

- Connections are direct between the two phones (WebRTC). The free PeerJS cloud server is only used to find each other.
- Some very strict mobile-carrier or corporate networks block direct connections. If you can't connect, try both phones on Wi-Fi.
- The shooter's phone runs the shot and sends the final table state, so both phones always agree.

## Code layout

```
index.html        screens & modals
css/style.css     mobile-first styles (portrait table rotates to fill the screen)
js/physics.js     deterministic fixed-step ball physics
js/rules.js       racking, fouls, groups, win/loss
js/coach.js       shot finder (simulation-based), shot review, tips, bot
js/render.js      canvas rendering, aim guide, coach overlays
js/net.js         PeerJS room host/join
js/main.js        UI, input, game loop, online sync
```
