// Proof-of-work for the apply form. The server hands out a signed challenge; we find a number (nonce) so that
// SHA-256(challenge + ":" + nonce) starts with `bits` zero bits. A person pays this once, in the background, while
// filling in the form (about a second). A bot sending thousands of fake applications pays it every single time,
// whatever IP address, email or phone number it makes up. Bundled in front of apply.js by tools/seo.py.
const powMake = (() => {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const IV = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);

  // One SHA-256 compression: H (8 words) is updated with the 16-word block m.
  function block(H, m) {
    for (let i = 0; i < 16; i++) W[i] = m[i];
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      W[i] = (W[i - 16] + (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) + W[i - 7] + (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10))) | 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }

  const words = (bytes, off, out) => { for (let i = 0; i < 16; i++) { const o = off + i * 4; out[i] = (bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]; } };

  /**
   * Returns run(budgetMs): searches for a nonce for at most budgetMs and returns it as a string, or null to be called again.
   * The challenge is the same for every attempt, so the blocks it fills completely are hashed only once (the "midstate").
   */
  function make(prefix, bits) {
    const pre = new Uint8Array(prefix.length); for (let i = 0; i < prefix.length; i++) pre[i] = prefix.charCodeAt(i) & 0x7f;   // the challenge is plain ASCII
    const full = pre.length >> 6, mid = new Uint32Array(IV), m = new Uint32Array(16);
    for (let b = 0; b < full; b++) { words(pre, b * 64, m); block(mid, m); }
    const rest = pre.subarray(full * 64), buf = new Uint8Array(128), H = new Uint32Array(8), digits = new Uint8Array(16);
    let nd = 1; digits[0] = 48;                                   // the nonce counts up in decimal: "0", "1", "2", ...
    const shift = bits >= 32 ? 0 : 32 - bits;
    return function run(budgetMs) {
      const end = Date.now() + budgetMs;
      for (let n = 0; ; n++) {
        if ((n & 1023) === 1023 && Date.now() > end) return null;
        buf.fill(0);
        buf.set(rest, 0); buf.set(digits.subarray(0, nd), rest.length);
        const len = rest.length + nd, blocks = len + 9 <= 64 ? 1 : 2, total = (pre.length + nd) * 8;
        buf[len] = 0x80;
        buf[blocks * 64 - 4] = (total >>> 24) & 255; buf[blocks * 64 - 3] = (total >>> 16) & 255; buf[blocks * 64 - 2] = (total >>> 8) & 255; buf[blocks * 64 - 1] = total & 255;   // lengths here stay far below 2^32 bits
        H.set(mid);
        for (let b = 0; b < blocks; b++) { words(buf, b * 64, m); block(H, m); }
        if (shift === 0 || (H[0] >>> shift) === 0) { let s = ''; for (let i = 0; i < nd; i++) s += String.fromCharCode(digits[i]); return s; }
        let i = nd - 1;                                           // nonce + 1
        while (i >= 0 && digits[i] === 57) { digits[i] = 48; i--; }
        if (i >= 0) digits[i]++; else { digits.fill(48, 0, nd + 1); digits[0] = 49; nd++; }
      }
    };
  }

  /** Solve in small time slices so the page stays responsive. Resolves with the nonce. */
  const solve = (prefix, bits) => new Promise((resolve) => {
    const run = make(prefix, bits);
    const tick = () => { const n = run(25); if (n !== null) resolve(n); else setTimeout(tick, 0); };
    tick();
  });
  return { make, solve };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = powMake;   // for the tests; the browser has no `module`
