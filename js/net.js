/* Peer-to-peer online play using PeerJS (WebRTC). No game server needed:
 * the host creates a room code, the friend joins with the code or link. */
(function () {
  'use strict';
  const Pool = (window.Pool = window.Pool || {});
  const PREFIX = 'eightball-coach-v1-';
  const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  // Bundled locally; CDN as a fallback.
  const LIBS = ['js/vendor/peerjs.min.js', 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js'];

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => (window.Peer ? resolve() : reject(new Error('Networking library failed to load')));
      s.onerror = () => reject(new Error('Could not load the networking library. Check your internet connection.'));
      document.head.appendChild(s);
    });
  }
  async function loadLib() {
    if (window.Peer) return;
    let err;
    for (const src of LIBS) { try { await loadScript(src); return; } catch (e) { err = e; } }
    throw err;
  }
  const genCode = () => Array.from({ length: 5 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join('');

  class Link {
    constructor(h) { this.h = h; this.peer = null; this.conn = null; this.code = null; }

    async host(attempt) {
      await loadLib();
      attempt = attempt || 0;
      this.code = genCode();
      const peer = (this.peer = new window.Peer(PREFIX + this.code, { debug: 1 }));
      peer.on('open', () => this.h.onCode && this.h.onCode(this.code));
      peer.on('connection', (c) => {
        if (this.conn && this.conn.open) {
          c.on('open', () => { c.send({ t: 'full' }); setTimeout(() => c.close(), 400); });
          return;
        }
        this._wire(c);
      });
      peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* ignore */ } });
      peer.on('error', (e) => {
        if (e.type === 'unavailable-id' && attempt < 4) { peer.destroy(); this.host(attempt + 1); return; }
        this.h.onError && this.h.onError(friendly(e));
      });
    }

    async join(code) {
      await loadLib();
      this.code = code.toUpperCase().trim();
      const peer = (this.peer = new window.Peer({ debug: 1 }));
      let opened = false;
      const timer = setTimeout(() => { if (!opened) this.h.onError && this.h.onError("Couldn't reach that room. Check the code and make sure your friend still has the room open."); }, 20000);
      peer.on('open', () => {
        const c = peer.connect(PREFIX + this.code, { reliable: true });
        c.on('open', () => { opened = true; clearTimeout(timer); });
        this._wire(c);
      });
      peer.on('error', (e) => { clearTimeout(timer); this.h.onError && this.h.onError(friendly(e)); });
    }

    _wire(c) {
      this.conn = c;
      c.on('open', () => this.h.onOpen && this.h.onOpen());
      c.on('data', (d) => this.h.onData && this.h.onData(d));
      c.on('close', () => { if (this.conn === c) this.h.onClose && this.h.onClose(); });
      c.on('error', () => this.h.onClose && this.h.onClose());
    }

    send(m) { if (this.conn && this.conn.open) this.conn.send(m); }
    get open() { return !!(this.conn && this.conn.open); }
    close() { try { if (this.conn) this.conn.close(); } catch (e) { /* */ } try { if (this.peer) this.peer.destroy(); } catch (e) { /* */ } this.conn = null; this.peer = null; }
  }

  function friendly(e) {
    switch (e && e.type) {
      case 'peer-unavailable': return 'Room not found. Check the code — your friend must keep the game open.';
      case 'network': case 'server-error': case 'socket-error': case 'socket-closed': return 'Network problem connecting to the matchmaking server. Try again.';
      case 'browser-incompatible': return 'This browser does not support online play. Try Chrome or Safari.';
      default: return (e && e.message) || 'Connection error.';
    }
  }

  Pool.Net = { Link };
})();
