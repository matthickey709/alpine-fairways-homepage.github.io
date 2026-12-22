/* Alpine Fairways homepage: one continuous take.
   Contour map -> land -> daylight -> pixel desk -> pour -> trivia board -> map again.

   Runs only while <html> has the "staged" class, set in the page head when WebGL2 is there,
   reduced motion is off and the window is tall enough. Otherwise the page keeps the plain
   layout, and site.js animates its cards. Scrolling is always the browser's own: this file
   only reads the position. */
(function () {
  'use strict';
  var root = document.documentElement;
  if (!root.classList.contains('staged')) return;

  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var span = function (v, a, b) { return clamp((v - a) / (b - a), 0, 1); };
  var smooth = function (t) { return t * t * (3 - 2 * t); };
  var inOut = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var outExpo = function (t) { return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); };

  /* ======================== WebGL helpers ======================== */
  function Layer(canvas, vs, fs, opts) {
    this.canvas = canvas;
    this.opts = opts || {};
    this.vs = vs; this.fs = fs;
    this.gl = canvas.getContext('webgl2', {
      alpha: true, premultipliedAlpha: true, antialias: !!this.opts.antialias, depth: !!this.opts.depth,
      powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true
    });
    if (!this.gl) return;
    var self = this;
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); self.lost = true; });
    canvas.addEventListener('webglcontextrestored', function () { self.lost = false; self.build(); wake(); });
    this.ok = this.build();
  }
  Layer.prototype.build = function () {
    var gl = this.gl, prog = gl.createProgram();
    var add = function (type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, '#version 300 es\nprecision highp float;\n' + src);
      gl.compileShader(sh);
      gl.attachShader(prog, sh);
      return sh;
    };
    add(gl.VERTEX_SHADER, this.vs);
    add(gl.FRAGMENT_SHADER, this.fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    this.prog = prog;
    this.u = {};
    for (var i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i < n; i++) {
      var info = gl.getActiveUniform(prog, i);
      this.u[info.name] = { at: gl.getUniformLocation(prog, info.name), type: info.type };
    }
    gl.useProgram(prog);
    if (this.opts.setup) this.opts.setup(gl, prog);
    else {
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      var at = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    }
    return true;
  };
  Layer.prototype.size = function (w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.w = w; this.h = h;
  };
  Layer.prototype.set = function (vals) {
    var gl = this.gl;
    for (var k in vals) {
      var u = this.u[k], v = vals[k];
      if (!u) continue;
      if (u.type === gl.FLOAT) gl.uniform1f(u.at, v);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2f(u.at, v[0], v[1]);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3f(u.at, v[0], v[1], v[2]);
      else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.at, false, v);
    }
  };
  Layer.prototype.draw = function (vals) {
    if (this.lost) return;
    var gl = this.gl;
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.set(vals);
    if (this.opts.draw) this.opts.draw(gl); else gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  var QUAD = 'in vec2 aPos; void main(){ gl_Position = vec4(aPos, 0., 1.); }';
  var NOISE = [
    'float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);',
    '  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }'
  ].join('\n');

  /* ======================== The land ======================== */
  var X0 = -15, X1 = 15, Z0 = -21, Z1 = 6;
  var small = Math.min(window.innerWidth, window.innerHeight) < 600;
  var NX = small ? 280 : 440, NZ = small ? 260 : 400;
  var mesh = null;

  function landMesh() {
    if (mesh) return mesh;
    var perm = new Float32Array(65536), seed = 20261;
    for (var s = 0; s < 65536; s++) { seed = (seed * 16807) % 2147483647; perm[s] = seed / 2147483647; }
    function n2(x, y) {
      var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10); fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
      var a = perm[((yi & 255) << 8) | (xi & 255)], b = perm[((yi & 255) << 8) | ((xi + 1) & 255)];
      var c = perm[(((yi + 1) & 255) << 8) | (xi & 255)], d = perm[(((yi + 1) & 255) << 8) | ((xi + 1) & 255)];
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    }
    function ss(a, b, v) { return smooth(clamp((v - a) / (b - a), 0, 1)); }
    function height(x, z) {
      var amp = 1, f = 0.24, sum = 0, tot = 0, prev = 1;
      for (var o = 0; o < 3; o++) {
        var w = 2 * n2(x * f + 31.7 * o + 9.2, z * f + 17.3 * o + 4.1) - 1, n = 1.06 - Math.sqrt(w * w + (o ? 0.05 : 0.02)); // rounded creases keep the lines clean
        n *= n; sum += n * amp * prev; tot += amp; prev = 0.35 + 0.65 * n; amp *= 0.36; f *= 2.05;
      }
      var ridge = sum / tot;
      var valley = ss(0.4, 6.5, Math.abs(x - Math.sin(z * 0.36) * 1.1));
      var far = ss(-6, -14, z);
      var big = Math.exp(-(Math.pow(x - 7.4, 2) / 13 + Math.pow(z + 9.5, 2) / 14));
      var left = Math.exp(-(Math.pow(x + 8.8, 2) / 11 + Math.pow(z + 11, 2) / 18));
      return ridge * (0.45 + (1.1 + 0.45 * ss(-4, 4, x)) * valley + 0.75 * far) + big * (1.7 + ridge * 2.1) + left * (0.25 + ridge * 0.75) + 0.1 * n2(x * 0.9, z * 0.9);
    }
    var v = new Float32Array(NX * NZ * 5), hs = new Float32Array(NX * NZ), i, j, k = 0;
    var dx = (X1 - X0) / (NX - 1), dz = (Z1 - Z0) / (NZ - 1);
    for (j = 0; j < NZ; j++) for (i = 0; i < NX; i++) hs[j * NX + i] = height(X0 + i * dx, Z0 + j * dz);
    for (j = 0; j < NZ; j++) for (i = 0; i < NX; i++) {
      var q = j * NX + i;
      v[k++] = X0 + i * dx; v[k++] = Z0 + j * dz; v[k++] = hs[q];
      v[k++] = (hs[i < NX - 1 ? q + 1 : q] - hs[i ? q - 1 : q]) / (2 * dx);
      v[k++] = (hs[j < NZ - 1 ? q + NX : q] - hs[j ? q - NX : q]) / (2 * dz);
    }
    var idx = new Uint32Array((NX - 1) * (NZ - 1) * 6); k = 0;
    for (j = NZ - 2; j >= 0; j--) for (i = 0; i < NX - 1; i++) { // near rows first, so hidden land is skipped early
      var a = j * NX + i;
      idx[k++] = a; idx[k++] = a + NX; idx[k++] = a + 1;
      idx[k++] = a + 1; idx[k++] = a + NX; idx[k++] = a + NX + 1;
    }
    return (mesh = { v: v, idx: idx });
  }

  var LAND_VS = [
    'in vec3 aLand; in vec2 aGrad;',
    'uniform mat4 uMVP; uniform float uRise; uniform vec3 uCam;',
    'out float vH; out vec3 vN; out vec3 vP; out float vD;',
    'void main(){',
    '  vec3 p = vec3(aLand.x, aLand.z * uRise, aLand.y);',
    '  vH = aLand.z; vP = p; vD = distance(p, uCam);',
    '  vN = vec3(-aGrad.x * uRise, 1., -aGrad.y * uRise);',
    '  gl_Position = uMVP * vec4(p, 1.);',
    '}'
  ].join('\n');

  var LAND_FS = [
    'in float vH; in vec3 vN; in vec3 vP; in float vD; out vec4 o;',
    'uniform float uRise, uDraw, uDawn, uDay, uTime, uPx, uFade; uniform vec2 uPtr;',
    NOISE,
    'float iso(float f, float w){ float d = fwidth(f); float l = 1. - smoothstep(w - .5, w + .5, abs(fract(f - .5) - .5) / max(d, 1e-5)); return l * (1. - smoothstep(.22, .6, d)); }',
    'void main(){',
    '  vec3 N = normalize(vN);',
    '  vec3 sun = normalize(vec3(-.62, .42, -.55));',
    '  float lit = max(dot(N, sun), 0.);',
    '  float up = smoothstep(0., 3.4, vH);',
    // surface: navy at night, warm paper by day
    '  vec3 night = mix(vec3(.030,.045,.135), vec3(.105,.150,.360), lit * .9 + up * .12);',
    '  night += vec3(.50,.36,.17) * pow(lit, 3.) * .28 * uRise;',
    '  vec3 day = mix(vec3(.80,.755,.67), vec3(.975,.95,.905), lit * .85 + .15);',
    '  vec3 flat_ = mix(vec3(.071,.102,.251), vec3(.106,.153,.361), .35 + .25 * up);',
    '  vec3 c = mix(flat_, night, uRise);',
    '  vec3 dawn = mix(vec3(.235,.150,.235), vec3(.900,.560,.360), lit) ;',
    '  c = mix(c, dawn, uDawn * .8 * uRise);',
    '  c = mix(c, day, uDay);',
    // contour lines, every fifth one heavier
    '  float f = vH * 7.;',
    '  float minor = iso(f, .55 * uPx), major = iso(f / 5., .85 * uPx);',
    // first drawn outward from the summit
    '  float r = distance(vP.xz, vec2(7.2, -9.4)) + noise(vP.xz * .8) * 2.4;',
    '  float front = uDraw * 30.;',
    '  float shown = smoothstep(front, front - 2.2, r);',
    '  float tip = exp(-pow((r - front + 1.6) * .8, 2.)) * (1. - uDraw);',
    '  float line = max(minor * .42, major * .8) * shown;',
    // a slow band of light climbs the land
    '  float band = mod(uTime * .34, 5.6) - .5;',
    '  float climb = exp(-pow((vH - band) * 2.6, 2.));',
    '  float near = exp(-dot(gl_FragCoord.xy - uPtr, gl_FragCoord.xy - uPtr) / pow(170. * uPx, 2.));',
    '  vec3 gold = mix(vec3(.722,.588,.298), vec3(1., .86, .56), clamp(climb * .8 + near * .9 + tip, 0., 1.));',
    '  gold = mix(gold, vec3(.66,.53,.27), uDay);',
    '  float glow = line * (1. + climb * .75 + near * 1.1 + tip * 1.4);',
    '  c = mix(c, gold, clamp(glow, 0., 1.));',
    '  c += gold * near * .05 * (1. - uDay);',
    // mist lies in the valleys and thickens with distance
    '  float mist = 1. - exp(-pow(vD * mix(.058, .115, uDay), 1.7) * mix(1., exp(-vP.y * .42), .8));',
    '  mist += (noise(vP.xz * .7 + vec2(uTime * .05, 0.)) - .5) * .16 * smoothstep(1.4, .0, vP.y);',
    '  mist = clamp(mist, 0., 1.) * uRise;',
    '  vec3 air = mix(mix(vec3(.215,.225,.405), vec3(.905,.620,.450), uDawn), vec3(.961,.941,.910), uDay);',
    '  c = mix(c, air, mist * mix(.86, 1., uDay));',
    // ends of the world fade out
    '  float edge = smoothstep(15., 12.5, abs(vP.x)) * smoothstep(-21., -18., vP.z);',
    '  float a = mix(1., edge, uRise) * uFade;',
    '  o = vec4(c * a, a);',
    '}'
  ].join('\n');

  function land(canvas) {
    var count = 0;
    return new Layer(canvas, LAND_VS, LAND_FS, {
      antialias: true, depth: true,
      setup: function (gl, prog) {
        var m = landMesh(); count = m.idx.length;
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
        var a = gl.getAttribLocation(prog, 'aLand'), g = gl.getAttribLocation(prog, 'aGrad');
        gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(g); gl.vertexAttribPointer(g, 2, gl.FLOAT, false, 20, 12);
        gl.enable(gl.DEPTH_TEST);
      },
      draw: function (gl) { gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0); }
    });
  }

  // Camera from position + yaw + pitch, so it can look straight down without flipping.
  function camera(c, aspect) {
    var f = 1 / Math.tan(c.fov / 2), n = 0.05, r = 60;
    var cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    var R = [cy, 0, sy], U = [-sy * sp, cp, cy * sp], B = [-sy * cp, -sp, cy * cp]; // right, up, back
    var P = [c.x, c.y, c.z], dot = function (a) { return a[0] * P[0] + a[1] * P[1] + a[2] * P[2]; };
    var V = [R[0], U[0], B[0], 0, R[1], U[1], B[1], 0, R[2], U[2], B[2], 0, -dot(R), -dot(U), -dot(B), 1];
    var a = f / aspect, z1 = (r + n) / (n - r), z2 = 2 * r * n / (n - r), M = new Float32Array(16);
    for (var i = 0; i < 4; i++) {
      M[i * 4] = a * V[i * 4]; M[i * 4 + 1] = f * V[i * 4 + 1];
      M[i * 4 + 2] = z1 * V[i * 4 + 2] + z2 * V[i * 4 + 3]; M[i * 4 + 3] = -V[i * 4 + 2];
    }
    return M;
  }
  function mixCam(a, b, t) { var o = {}; for (var k in a) o[k] = lerp(a[k], b[k], t); return o; }

  /* ======================== The desk (The Daily Suspect) ======================== */
  var DESK_PX = 4; // one art pixel is 4 CSS pixels, like the case file
  var DESK_FS = [
    'uniform vec2 uRes, uLamp; uniform float uIn, uOn; out vec4 o;',
    NOISE,
    'float bayer(vec2 p){ int x = int(mod(p.x, 4.)), y = int(mod(p.y, 4.));',
    '  int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(m[y*4+x]) + .5) / 16.; }',
    'void main(){',
    '  vec2 p = floor(vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y));',
    // page breaks into blocks, spreading from the lower right
    '  vec2 b = floor(p / 5.);',
    '  float d = distance(b * 5. / uRes, vec2(.72, 1.)) / 1.35;',
    '  float th = d * .72 + hash(b + 7.) * .28;',
    '  if (th > uIn) discard;',
    // planks
    '  float row = floor(p.y / 26.), y = mod(p.y, 26.);',
    '  float seam = mod(p.x + hash(vec2(row, 3.)) * 260., 190.);',
    '  float g = noise(vec2(p.x * .035 + row * 13., p.y * .55));',
    '  float g2 = noise(vec2(p.x * .012 + row * 7., p.y * .22 + 40.));',
    '  float wood = .50 + (hash(vec2(row, 9.)) - .5) * .12 + (g - .5) * .22 + (g2 - .5) * .22;',
    // lamp
    '  vec2 q = (p - uLamp * uRes) / min(uRes.x * 2., uRes.y * 1.5);',
    '  float lamp = 1. - smoothstep(.02, .66, length(q * vec2(1., 1.25)));',
    '  float v = wood * mix(.42, .30 + lamp * 1.45, uOn);',
    '  if (y < 1. || seam < 1.) v *= .35; else if (y < 2.) v += .06;',
    '  float i = floor(clamp(v, 0., .999) * 6. + (bayer(p) - .5) * .95);',
    '  vec3 c = i < .5 ? vec3(.090,.066,.082) : i < 1.5 ? vec3(.169,.114,.102) : i < 2.5 ? vec3(.267,.180,.129)',
    '    : i < 3.5 ? vec3(.369,.251,.161) : i < 4.5 ? vec3(.420,.290,.184) : vec3(.529,.373,.224);',
    '  if (th > uIn - .035) c = vec3(.114,.102,.141);',
    '  o = vec4(c, 1.);',
    '}'
  ].join('\n');

  /* ======================== The pour (Proper Drop) ========================
     Glass outline is Proper Drop's own nonic (pintGlass.js), solved as a half-width per height. */
  var POUR_FS = [
    'uniform vec2 uRes, uC; uniform float uS, uTop, uSettle, uTime, uWave, uGlass, uPx; out vec4 o;',
    NOISE,
    'float hw(float y){',
    '  if (y < 4.2) return mix(7.5, 7.3, (y - 1.) / 3.2);',
    '  if (y < 8.4) { float t = (y - 4.2) / 4.2; t = t - .05 * t * (1. - t); return 7.3*(1.-t)*(1.-t) + 2.*8.7*t*(1.-t) + 7.4*t*t; }',
    '  return mix(7.4, 5., (y - 8.4) / 22.6);',
    '}',
    'float cells(vec2 p){ vec2 i = floor(p), f = fract(p); float d = 1.;',
    '  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++){ vec2 g = vec2(x,y); vec2 r = g + vec2(hash(i+g), hash(i+g+31.)) - f; d = min(d, dot(r,r)); } return sqrt(d); }',
    'void main(){',
    '  vec2 s = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);',
    '  vec2 g = (s - uC) / uS + vec2(10., 16.);',
    '  float x = g.x - 10., px = 1. / uS;',
    '  float w = hw(clamp(g.y, 1., 31.));',
    '  float side = w - abs(x);',
    '  float inside = smoothstep(-px, px, side) * smoothstep(1. - px, 1. + px, g.y) * smoothstep(31. + px, 31. - px, g.y);',
    // the surface rolls while it pours
    '  float wav = (sin(x * .9 + uTime * 2.1) * .5 + sin(x * 2.1 - uTime * 3.1) * .22 + (noise(vec2(x * .7, uTime * .9)) - .5) * 1.1) * uWave;',
    '  float top = uTop + wav, neck = top + 3.2 + wav * .5 + (noise(vec2(x * 1.6, uTime * .35)) - .5) * .5 * uWave;',
    '  float wet = smoothstep(top - px, top + px, g.y) * inside;',
    // stout: tan surge that clears from the bottom up
    '  float depth = clamp((g.y - neck) / (31. - neck), 0., 1.);',
    '  vec3 tan_ = mix(vec3(.663,.533,.408), vec3(.431,.314,.224), depth);',
    '  float fall = noise(vec2(x * 1.5 + noise(vec2(x * .6, g.y * .16)) * 2., g.y * .42 - uTime * 1.5));',
    '  float fall2 = noise(vec2(x * 5., g.y * 1.1 - uTime * 2.6));',
    '  tan_ *= .80 + fall * .30 + fall2 * .14;',
    '  float wall = smoothstep(2.6, 0., side);',
    '  tan_ *= 1. - wall * .22 * fall;',
    // bubbles sink along the glass, as they do in a real one
    '  vec2 bp = vec2(x * 1.5, g.y * 1.5 - uTime * 2.2); vec2 bi = floor(bp), bf = fract(bp) - .5;',
    '  float br = .05 + .11 * hash(bi + 3.); vec2 bo = (vec2(hash(bi), hash(bi + 11.)) - .5) * .6;',
    '  float bub = smoothstep(br, br * .55, length(bf - bo)) * step(.45, hash(bi + 5.));',
    '  tan_ += vec3(.95,.86,.70) * bub * .20;',
    '  vec3 stout = mix(vec3(.170,.094,.066), vec3(.090,.052,.038), depth);',
    '  stout += vec3(.45,.10,.05) * pow(1. - clamp(side / 2.2, 0., 1.), 2.) * .13;',
    '  float line = 31.8 - uSettle * (31.8 - neck + 2.4);',
    '  float clear = smoothstep(line - 1.5, line + 2.6, g.y + (fall - .5) * 3.);',
    '  vec3 body = mix(tan_, stout, clear);',
    // cream head
    '  float big = smoothstep(26., 80., uS / uPx);',
    '  vec3 cream = mix(vec3(.945,.890,.752), vec3(.902,.835,.682), smoothstep(top, neck, g.y));',
    '  float foam = cells(g * 2.6) * .6 + cells(g * 6.1 + 9.) * .4;',
    '  cream *= mix(1., .90 + foam * .19, big);',
    '  cream += .06 * smoothstep(.34, .0, g.y - top);',
    '  float blur = mix(px * 1.5, .9, big * (1. - uSettle));',
    '  vec3 c = mix(cream, body, smoothstep(neck - blur, neck + blur, g.y));',
    // glass
    '  float shine = smoothstep(.55, .0, abs(side - 1.25)) * smoothstep(3., 9., g.y) * smoothstep(30., 22., g.y) * step(x, 0.);',
    '  c += vec3(1., .95, .85) * shine * .10 * uGlass;',
    '  float empty = inside * (1. - wet);',
    '  vec3 pre = c * wet + vec3(.953,.925,.867) * (.04 + shine * .06) * empty * uGlass;',
    '  float a = wet + (.04 + shine * .06) * empty * uGlass;',
    '  float edge = abs(side); float cap = min(abs(g.y - 1.), abs(g.y - 31.));',
    '  float rim = max(smoothstep(.15 + px, .15 - px, edge) * step(.85, g.y) * step(g.y, 31.15), smoothstep(.15 + px, .15 - px, cap) * step(-.15, side));',
    '  rim *= .5 * uGlass;',
    '  o = vec4(mix(pre, vec3(.953,.925,.867), rim), mix(a, 1., rim));',
    '}'
  ].join('\n');

  /* ======================== Set the stage ======================== */
  var hero = $('[data-hero]'), title = $('.hero__title'), dayEl = $('.hero__day'), dawnEl = $('.hero__dawn');
  var theatre = $('.theatre'), view = $('.theatre__view');
  var worlds = { suspect: $('.chapter--suspect'), pint: $('.chapter--pint'), trivia: $('.chapter--trivia') };
  var closer = $('.closer'), header = $('.site-header');
  var layers = {};
  try {
    layers.hero = land($('.hero__land'));
    layers.desk = layers.hero.ok && new Layer($('.world__desk'), QUAD, DESK_FS);
    layers.pour = layers.desk && layers.desk.ok && new Layer($('.world__pour'), QUAD, POUR_FS);
  } catch (e) { layers.pour = null; }
  if (!layers.pour || !layers.pour.ok) { root.classList.remove('staged'); return; }

  /* Timeline of the pinned stretch, in screens of scroll */
  var T = {
    desk: [0.12, 0.72], suspect: 0.62, ask: [0.95, 1.75],
    flood: [2.05, 2.62], out: [2.6, 3.15], pint: 2.98, settle: [2.95, 3.6],
    flip: [4.0, 4.55], home: [4.5, 5.05], trivia: 4.88, pick: 5.2, open: 5.32, answer: 5.85,
    leave: 6.35, end: 7.35
  };
  var FLIGHT = 1.1; // screens of scroll spent flying before the page arrives
  root.style.setProperty('--flight', FLIGHT);
  root.style.setProperty('--theatre', T.end + 1);

  var REST = { suspect: 1.85, pint: 3.75, trivia: 5.5 }; // where each venture sits still

  var vh = 1, vw = 1, dpr = 1, quality = 1, fit = {}, top0 = 0, closerTop = 0, closerH = 1;
  var folder = $('.ds-folder'), rows = $$('.ds-log li'), tags = $('[data-tags]');
  var pintSlot = $('.pint'), score = $('[data-score]'), word = $('[data-word]');
  var tb = $('.tb'), triviaScene = $('.scene--trivia');
  rows.forEach(function (li) { li._n = $('span', li).textContent.length; });

  function box(el, within) { // layout box, ignoring transforms
    var x = 0, y = 0, w = el.offsetWidth, h = el.offsetHeight;
    while (el && el !== within) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
    return { x: x, y: y, w: w, h: h };
  }

  function measure() {
    vh = view.offsetHeight || window.innerHeight; vw = root.clientWidth;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var y = window.pageYOffset;
    top0 = theatre.getBoundingClientRect().top + y;
    closerTop = closer.getBoundingClientRect().top + y; closerH = closer.offsetHeight;

    var slot = $('.scene--suspect');
    fit.folder = Math.min(slot.clientWidth / (folder.offsetWidth + 24), slot.clientHeight / (folder.offsetHeight + 20), 1.45);
    folder.style.setProperty('--fit', fit.folder.toFixed(4));

    var g = box(pintSlot.parentNode, view); // the glass sits centred in its slot, 20 x 32 units
    fit.s = Math.min(g.w / 18, g.h / 31);
    fit.gx = g.x + g.w / 2; fit.gy = g.y + g.h / 2;

    var b = box(tb, view);
    fit.tb = { x: b.x + b.w / 2, y: b.y + b.h / 2, cover: Math.max(vw / b.w, vh / b.h) * 1.12 };

    var area = Math.min(1, Math.sqrt(2600000 / (vw * vh * dpr * dpr)));
    fit.px = dpr * area * quality;
    layers.desk.size(vw / DESK_PX, vh / DESK_PX);
    layers.pour.size(vw * fit.px, vh * fit.px);
  }

  /* The two landscapes are the big canvases, so each holds its memory only while it's near. */
  function hold(layer, near, w, h) {
    if (near) layer.size(w * fit.px, h * fit.px); else if (layer.w > 1) layer.size(1, 1);
  }

  /* ---- Pointer: a lantern on the land, a lamp on the desk, a slight lean on the rest ---- */
  var ptr = { x: 0.72, y: 0.3, tx: 0.72, ty: 0.3, on: 0, ton: 0 };
  if (window.matchMedia('(hover: hover)').matches) {
    window.addEventListener('pointermove', function (e) {
      ptr.tx = e.clientX / vw; ptr.ty = e.clientY / vh; ptr.ton = 1; wake();
    }, { passive: true });
    document.addEventListener('mouseleave', function () { ptr.ton = 0; });
  }

  /* ---- Hero ---- */
  var portrait = false;
  var MAP = { x: 1.2, y: 14.5, z: -7.2, yaw: 0, pitch: -Math.PI / 2, fov: 0.72 };
  function restCam() { return portrait ? { x: 0.6, y: 3.2, z: 5, yaw: 0.16, pitch: -0.02, fov: 0.98 } : { x: 0, y: 3.1, z: 4.8, yaw: 0.02, pitch: 0.13, fov: 0.74 }; }
  function dawnCam() { return { x: 0.7, y: 2.7, z: -3.4, yaw: 0.14, pitch: 0.0, fov: portrait ? 1.05 : 0.86 }; }

  var introLen = 3.6, introT = 0;
  try { // the full opening once per visit; a short one when coming back to the page
    if (sessionStorage.getItem('af-intro')) introT = 1.5;
    sessionStorage.setItem('af-intro', '1');
  } catch (e) { /* storage blocked: play it in full */ }
  if (window.pageYOffset > 40) introT = introLen;

  function drawHero(time, h) {
    portrait = vw < vh * 0.8;
    var tilt = inOut(span(introT, 1.0, introLen)), fly = smooth(clamp(h / FLIGHT, 0, 1));
    var cam = mixCam(mixCam(MAP, restCam(), tilt), dawnCam(), fly);
    cam.x += Math.sin(time * 0.11) * 0.12 * tilt + (ptr.x - 0.5) * 0.35 * ptr.on * tilt;
    cam.y += Math.sin(time * 0.17) * 0.03 * tilt;
    cam.yaw += (ptr.x - 0.5) * 0.05 * ptr.on * tilt;
    var dawn = smooth(span(h / FLIGHT, 0.12, 0.55)), day = smooth(span(h / FLIGHT, 0.46, 0.94));
    var gone = smooth(span(h / FLIGHT, 0.68, 0.86)); // all page-cream by the time the page's edge appears
    layers.hero.draw({
      uMVP: camera(cam, vw / vh), uCam: [cam.x, cam.y, cam.z],
      uRise: smooth(span(introT, 0.85, introLen - 0.3)), uDraw: Math.pow(span(introT, 0.1, 2.3), 0.9),
      uDawn: dawn, uDay: day, uTime: time, uPx: fit.px, uFade: 1 - gone,
      uPtr: ptr.on > 0.01 ? [ptr.x * vw * fit.px, (1 - ptr.y) * vh * fit.px] : [-9999, -9999]
    });
    dayEl.style.opacity = day.toFixed(3); dawnEl.style.opacity = dawn.toFixed(3);
    dayEl.style.setProperty('--gone', gone.toFixed(3));
    // the name rises from behind the ridge, and sets behind it again
    var up = outExpo(span(introT, 1.5, introLen + 0.5));
    title.style.transform = 'translate3d(0,' + ((1 - up) * 46 + fly * 74).toFixed(2) + 'vh,0)';
    title.style.opacity = (span(introT, 1.3, 1.9) * (1 - span(fly, 0.3, 0.62))).toFixed(3);
    hero.style.setProperty('--gone', span(h, 0.02, 0.4).toFixed(3));
  }

  /* ---- Pinned worlds ---- */
  function scoreWord(n) {
    return n < 2 ? 'Swill' : n < 4 ? 'Some Bad' : n < 6 ? 'Half Decent' : n < 8 ? 'Proper Drop' : n < 9 ? 'Wicked' : 'Absolute Creamer';
  }
  function text(el, v) { if (el.textContent !== v) el.textContent = v; }
  function on(el, cls, v) { if (el.classList.contains(cls) !== v) el.classList.toggle(cls, v); }

  function drawTheatre(time, t) {
    var active = t < T.flood[1] - 0.12 ? 'suspect' : t < T.flip[1] - 0.05 ? 'pint' : 'trivia';
    on(worlds.suspect, 'on', t > T.suspect && t < T.flood[0] + 0.32);
    on(worlds.pint, 'on', t > T.pint && t < T.flip[0] + 0.1);
    on(worlds.trivia, 'on', t > T.trivia);
    for (var k in worlds) on(worlds[k], 'is-front', k === active && t > T.desk[1] - 0.2);

    /* desk */
    var desk = span(t, T.desk[0], T.desk[1]), pull = span(t, T.out[0], T.out[1]);
    var showDesk = desk > 0 && pull <= 0;
    on(worlds.suspect, 'is-shown', showDesk);
    if (showDesk) {
      var lit = smooth(span(t, T.desk[1] - 0.15, T.desk[1] + 0.2));
      layers.desk.draw({
        uRes: [layers.desk.w, layers.desk.h], uIn: desk * 1.06, uOn: lit,
        uLamp: [lerp(portrait ? 0.5 : 0.68, ptr.x, ptr.on * 0.8), lerp(portrait ? 0.62 : 0.45, ptr.y, ptr.on * 0.8)]
      });
      var spent = 0;
      rows.forEach(function (li, i) {
        var a = lerp(T.ask[0], T.ask[1], i / 5), typed = span(t, a, a + 0.1), said = t > a + 0.125;
        var kk = Math.round(typed * li._n) / li._n;
        if (li._k !== kk) { li._k = kk; li.style.setProperty('--k', kk.toFixed(3)); }
        on(li, 'on', said);
        if (said && !li.hasAttribute('data-free')) spent++;
      });
      text(tags, String(20 - spent));
    }

    /* pour */
    var flood = span(t, T.flood[0], T.flood[1]), flip = span(t, T.flip[0], T.flip[1]);
    var showPint = flood > 0 && t < T.home[1];
    on(worlds.pint, 'is-shown', showPint);
    if (showPint) {
      var sBig = Math.max(vw / 10.5, vh / 13), e = inOut(pull);
      var s = Math.exp(lerp(Math.log(sBig), Math.log(fit.s), e));
      var place = (1 / s - 1 / sBig) / (1 / fit.s - 1 / sBig); // keeps the pull-back on a straight line
      var half = vh / 2 / sBig, low = 16 + half + 0.8, high = 16 - half - 3.9;
      var settle = span(t, T.settle[0], T.settle[1]);
      var level = pull > 0 ? lerp(high, 5.04, smooth(pull)) : lerp(low, high, flood);
      worlds.pint.style.setProperty('--bg', pull > 0 ? '1' : '0');
      layers.pour.draw({
        uRes: [layers.pour.w, layers.pour.h], uS: s * fit.px, uPx: fit.px,
        uC: [lerp(vw / 2, fit.gx + (ptr.x - 0.5) * -8 * ptr.on, place) * fit.px, lerp(vh / 2, fit.gy, place) * fit.px],
        uTop: level, uSettle: smooth(settle), uTime: time % 600, uGlass: smooth(pull),
        uWave: lerp(0.55, 0.0, smooth(span(t, T.out[0] + 0.1, T.settle[1] - 0.1)))
      });
      var n = 8.6 * smooth(span(t, T.pint - 0.05, T.settle[1] - 0.05));
      text(score, n.toFixed(1)); text(word, n < 0.2 ? '' : scoreWord(n));
      worlds.pint.style.setProperty('--settle', smooth(settle).toFixed(3));
    }

    /* board */
    var showTrivia = flip > 0;
    on(worlds.trivia, 'is-shown', showTrivia);
    if (showTrivia) {
      var h = inOut(span(t, T.home[0], T.home[1]));
      var sc = Math.exp(lerp(Math.log(fit.tb.cover), 0, h));
      var pl = fit.tb.cover > 1 ? (1 / sc - 1 / fit.tb.cover) / (1 - 1 / fit.tb.cover) : h;
      var dx = (vw / 2 - fit.tb.x) * (1 - pl), dy = (vh / 2 - fit.tb.y) * (1 - pl);
      tb.style.transform = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + sc.toFixed(4) + ')' +
        ' rotateY(' + ((ptr.x - 0.5) * 5 * ptr.on * h).toFixed(2) + 'deg) rotateX(' + ((0.5 - ptr.y) * 4 * ptr.on * h).toFixed(2) + 'deg)';
      triviaScene.style.setProperty('--p', (flip * 0.66).toFixed(4));
      worlds.trivia.style.setProperty('--bg', span(t, T.flip[1] - 0.06, T.flip[1]).toFixed(3));
      on(tb, 'is-picked', t > T.pick); on(tb, 'is-open', t > T.open); on(tb, 'is-answered', t > T.answer);
    }

    /* the next page slides over and this one falls back */
    var away = smooth(span(t, T.leave, T.end));
    view.style.setProperty('--away', away.toFixed(3));
  }

  /* ---- Closer: the land lies back down into a map ---- */
  function makeCloser() {
    if (layers.closer) return;
    layers.closer = land($('.closer__land'));
    if (!layers.closer.ok) { layers.closer = { skip: true, size: function () {} }; return; }
    layers.closer.size(1, 1);
    closer.classList.add('has-land');
  }
  function drawCloser(time, y) {
    makeCloser();
    if (layers.closer.skip) return;
    hold(layers.closer, true, vw, closerH);
    var p = span(y, closerTop - vh, closerTop + closerH - vh), k = smooth(span(p, 0.15, 1));
    var cam = mixCam({ x: -0.6, y: 3.1, z: 3.6, yaw: 0.1, pitch: -0.2, fov: 0.9 }, { x: 0.2, y: 13, z: -7.4, yaw: 0, pitch: -Math.PI / 2, fov: 0.72 }, k);
    layers.closer.draw({
      uMVP: camera(cam, vw / closerH), uCam: [cam.x, cam.y, cam.z], uRise: 1 - smooth(span(p, 0.3, 1)), uDraw: 1,
      uDawn: 0, uDay: 0, uTime: time, uPx: fit.px, uFade: 1,
      uPtr: ptr.on > 0.01 ? [ptr.x * vw * fit.px, (closerH - (ptr.y * vh + y - closerTop)) * fit.px] : [-9999, -9999]
    });
  }

  /* Dress rehearsal: the first showing of each world is slow (shaders, layers, fonts), so once
     the hero has settled every beat is run once, all but invisible. Scrolling cancels it. */
  var beats = [0.4, 0.9, 1.3, 1.85, 2.3, 2.5, 2.75, 3.0, 3.4, 4.1, 4.4, 4.7, 5.0, 5.4, 6.0], beat = -1, wait = 0;
  function rehearse() {
    if (beat >= beats.length) return;
    if (sm > 0.02) { if (beat >= 0) endRehearsal(); beat = beats.length; return; }
    if (wait++ % 4) return; // a few frames each, so nothing piles up
    if (++beat === 0) view.classList.add('is-rehearsing');
    if (beat < beats.length) drawTheatre(clock, beats[beat]);
    else { endRehearsal(); makeCloser(); mesh = null; }
  }
  function endRehearsal() { view.classList.remove('is-rehearsing'); drawTheatre(clock, -0.1); }

  /* ---- Header follows whatever is behind it ---- */
  function paintHeader(y, h, t) {
    var pale = (h > FLIGHT * 0.7 && t < T.desk[0] + 0.46) || (t > T.flood[0] + 0.45 && t < T.out[0] + 0.3); // daylight, or foam
    var mode = pale ? 'pale' : t < T.end - 0.08 ? 'clear' : 'solid';
    if (y > closerTop - 34) mode = 'dark';
    if (mode === paintHeader.last) return;
    paintHeader.last = mode;
    header.classList.toggle('is-solid', mode === 'solid' || mode === 'dark');
    header.classList.toggle('is-pale', mode === 'pale');
    header.classList.toggle('is-dark', mode === 'dark');
  }

  /* ======================== Frame loop ======================== */
  var running = false, last = 0, clock = 0, sm = null, slow = 0, fast = 0;
  function wake() { if (!running) { running = true; last = 0; requestAnimationFrame(frame); } }

  function frame(now) {
    if (!root.classList.contains('staged')) { running = false; return; }
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0.016; last = now; clock += dt;
    // Drop resolution rather than frames on slower graphics (before drawing, as resizing clears the canvas).
    if (dt > 0.024) slow++; else fast++;
    if (slow + fast > 90) { if (slow > 45 && quality > 0.5) { quality *= 0.75; measure(); } slow = fast = 0; }
    var raw = window.pageYOffset / vh;
    if (sm === null) sm = raw;
    sm += (raw - sm) * (1 - Math.exp(-dt * 11)); // takes the steps out of a mouse wheel
    if (Math.abs(raw - sm) < 0.0004) sm = raw;
    var ease = 1 - Math.exp(-dt * 6);
    ptr.x += (ptr.tx - ptr.x) * ease; ptr.y += (ptr.ty - ptr.y) * ease; ptr.on += (ptr.ton - ptr.on) * ease;

    var t = sm - top0 / vh, y = sm * vh, busy = false;
    var heroOn = sm < FLIGHT + 1, theatreOn = t > 0 && t < T.end + 0.05, closerOn = y > closerTop - vh * 1.1;
    hold(layers.hero, heroOn, vw, vh);
    if (heroOn) {
      if (introT < introLen + 0.5) introT = sm > 0.05 ? introT + dt * 3 : introT + dt;
      drawHero(clock, sm); busy = true;
      if (introT > introLen + 0.4) rehearse();
    }
    if (theatreOn || drawTheatre.on) { drawTheatre(clock, t); busy = true; }
    drawTheatre.on = theatreOn;
    if (closerOn) { drawCloser(clock, y); busy = true; }
    else if (layers.closer && !layers.closer.skip) hold(layers.closer, false);
    paintHeader(y, sm, t);

    if (busy || sm !== raw) requestAnimationFrame(frame); else running = false;
  }

  /* ---- Keyboard: tabbing to a link brings its venture into view ---- */
  Object.keys(worlds).forEach(function (k) {
    worlds[k].addEventListener('focusin', function (e) {
      if (!e.target.matches(':focus-visible') || worlds[k].classList.contains('on')) return;
      window.scrollTo({ top: top0 + REST[k] * vh, behavior: 'instant' });
    });
  });

  var fits = window.matchMedia('(min-height: 540px)'), still = window.matchMedia('(prefers-reduced-motion: reduce)');
  function check() {
    var ok = fits.matches && !still.matches;
    if (ok !== root.classList.contains('staged')) {
      root.classList.toggle('staged', ok);
      if (!ok) { header.classList.remove('is-pale'); tb.style.transform = title.style.transform = title.style.opacity = ''; paintHeader.last = null; }
    }
    if (ok) { measure(); wake(); }
    window.dispatchEvent(new Event('scroll'));
  }
  window.addEventListener('scroll', wake, { passive: true });
  window.addEventListener('resize', check, { passive: true });
  window.addEventListener('load', check);
  still.addEventListener('change', check);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(check);

  measure();
  wake();
  root.setAttribute('data-stage', 'ready'); // the page head falls back to the plain layout without this
})();
