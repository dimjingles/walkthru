/* 30 Caroline Avenue: viewer. Builds the scene from window.HOUSE (house-data.js). */
(function () {
  'use strict';
  var H = window.HOUSE, T = window.THREE;
  var $ = function (id) { return document.getElementById(id); };
  if (!T || !H) { $('fail').hidden = false; return; }

  var C = H.colors;
  var COARSE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  // inside the web app the frame can be small on a big screen, so only a touch screen counts as mobile there
  var MOBILE = COARSE || (!/[?&]embed=1/.test(location.search) && Math.min(window.innerWidth, window.innerHeight) < 520);
  var EYE = 5.2, RADIUS = 0.4, FACE = { front: 0, right: 90, rear: 180, left: -90 };
  var deg = Math.PI / 180;

  /* ───────── renderer, scene, lights ───────── */
  var canvas = $('view');
  var renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputEncoding = T.sRGBEncoding;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  var EXPOSURE = 0.9;
  var scene = new T.Scene();
  var camera = new T.PerspectiveCamera(72, 1, 0.25, 520);
  camera.rotation.order = 'YXZ';
  function lin(c) { return new T.Color(c).convertSRGBToLinear(); }
  function rnd(seed) { var s = seed || 1; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
  function hex(c) { return '#' + ('000000' + c.toString(16)).slice(-6); }
  function canvasTex(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    var t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; t.encoding = T.sRGBEncoding; return t;
  }
  var hemi = new T.HemisphereLight(lin(0xf4f7ff), lin(0xd6cfc5), 0.17); scene.add(hemi);
  var sun = new T.DirectionalLight(lin(0xfff0d8), 1.55);
  sun.position.set(7 - 24, 60, -22 + 72); sun.target.position.set(7, 0, -22); scene.add(sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(MOBILE ? 2048 : 4096, MOBILE ? 2048 : 4096);
  (function (c) { c.left = -50; c.right = 50; c.top = 64; c.bottom = -64; c.near = 5; c.far = 240; })(sun.shadow.camera);
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05;
  scene.add(sun);
  // sky dome and a soft studio-style environment for reflections and ambient light
  var baseEnv = null, skyK = 1;
  var sky = new T.Mesh(new T.SphereGeometry(460, 24, 16), new T.MeshBasicMaterial({ side: T.BackSide, map: canvasTex(8, 256, function (g, w, h) {
    var gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#4f86c6'); gr.addColorStop(0.42, '#a9c9e8'); gr.addColorStop(0.5, '#dbe8f2'); gr.addColorStop(0.505, '#93a889'); gr.addColorStop(1, '#6d8560');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }) }));
  scene.add(sky);
  (function () {
    var env = canvasTex(256, 128, function (g, w, h) {
      var gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#eef2f6'); gr.addColorStop(0.45, '#e9e7e2'); gr.addColorStop(0.55, '#dcd6cc'); gr.addColorStop(1, '#cbbfae');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffffff'; [[20, 34, 30, 30], [96, 30, 44, 34], [178, 36, 26, 28], [226, 30, 18, 30]].forEach(function (r) { g.fillRect(r[0], r[1], r[2], r[3]); });
    });
    env.mapping = T.EquirectangularReflectionMapping;
    try { var pm = new T.PMREMGenerator(renderer); baseEnv = pm.fromEquirectangular(env).texture; scene.environment = baseEnv; pm.dispose(); } catch (e) { /* reflections are optional */ }
  })();
  // a light probe: photograph the room in all six directions and use it for reflections and ambient colour
  var cubeRT = null, cubeCam = null, probeRT = null, wantProbe = true;
  function probe(x, y, d) {
    if (!baseEnv) return;
    try {
      if (!cubeCam) {
        var half = renderer.capabilities.isWebGL2 && renderer.extensions.get('EXT_color_buffer_float');
        cubeRT = new T.WebGLCubeRenderTarget(256, { format: T.RGBAFormat, type: half ? T.HalfFloatType : T.UnsignedByteType });
        cubeCam = new T.CubeCamera(0.3, 480, cubeRT); scene.add(cubeCam);
      }
      cubeCam.position.set(x, y, -d); scene.environment = baseEnv;
      cubeCam.update(renderer, scene);
      var pm = new T.PMREMGenerator(renderer), rt = pm.fromCubemap(cubeRT.texture); pm.dispose();
      if (probeRT) probeRT.dispose(); probeRT = rt; scene.environment = rt.texture;
    } catch (e) { scene.environment = baseEnv; }
  }
  // four room lights that follow the viewer from floor to floor
  var lightPool = [];
  for (var li = 0; li < 4; li++) { var pl = new T.PointLight(lin(0xffe3bd), 0, 24, 1.5); scene.add(pl); lightPool.push(pl); }

  /* ───────── materials ───────── */
  var matCache = {}, PRESET = {};
  function preset(list, p) { list.forEach(function (c) { PRESET[c] = p; }); }
  preset([0xb9bcc0, 0xc2c6ca, 0xa9adb1, 0x8f9499, 0x8c9399], { metalness: 1, roughness: 0.34 });
  preset([0xaab3bb], { metalness: 1, roughness: 0.16 });
  preset([0xb08d57], { metalness: 1, roughness: 0.3 });
  preset([0x1b1b1d, 0x1d1d1f], { roughness: 0.22, env: 0.3 });
  preset([0xd4dee4], { metalness: 1, roughness: 0.02, mirror: 0xf4f7f9 });
  preset([0xfbfaf7, 0xffffff, 0xf4f4f2, 0xefece6], { roughness: 0.38 });
  preset([0x2b2726, 0x2a2a2c, 0x222224, 0x1f2226], { roughness: 0.35 });
  function mat(color, o) {
    o = o || {};
    var key = color + '|' + (o.opacity || 1) + '|' + (o.basic ? 'b' : '') + (o.side || '') + (o.map ? o.map.uuid : '') + (o.rough || '');
    if (matCache[key]) return matCache[key];
    var pr = PRESET[color] || {}, m;
    if (o.basic && !pr.mirror) m = new T.MeshBasicMaterial({ color: lin(color) });
    else {
      m = new T.MeshStandardMaterial({ color: lin(pr.mirror || color), roughness: o.rough || pr.roughness || 0.86, metalness: pr.metalness || 0 });
      m.envMapIntensity = pr.env || (pr.metalness ? 1.0 : 0.8);
      if (o.map) { m.map = o.map; m.bumpMap = o.map; m.bumpScale = o.bump || 0.035; }
    }
    if (o.opacity) { m.transparent = true; m.opacity = o.opacity; m.depthWrite = false; m.roughness = 0.04; m.envMapIntensity = 1.4; }
    if (o.side) m.side = o.side;
    return (matCache[key] = m);
  }
  function shade(g, col, k) { g.fillStyle = 'rgb(' + Math.round(col.r * 255 * k) + ',' + Math.round(col.g * 255 * k) + ',' + Math.round(col.b * 255 * k) + ')'; }
  function plankTex(base, seed) {
    return canvasTex(1024, 1024, function (g, w, h) {
      var r = rnd(seed), col = new T.Color(base), rows = 14, rh = h / rows;
      for (var i = 0; i < rows; i++) {
        var x = -r() * 300;
        while (x < w) {
          var len = 260 + r() * 420, k = 0.9 + r() * 0.17;
          shade(g, col, k); g.fillRect(x, i * rh, len, rh);
          for (var j = 0; j < 9; j++) { g.fillStyle = 'rgba(' + (r() < 0.5 ? '70,45,20' : '255,240,210') + ',' + (0.03 + r() * 0.06) + ')'; g.fillRect(x, i * rh + r() * rh, len, 1 + r() * 2); }
          g.fillStyle = 'rgba(50,32,16,0.35)'; g.fillRect(x + len - 1, i * rh, 2, rh);
          x += len;
        }
        g.fillStyle = 'rgba(50,32,16,0.3)'; g.fillRect(0, i * rh, w, 2);
      }
    });
  }
  function tileTex(base, grout, n, seed) {
    return canvasTex(512, 512, function (g, w) {
      var r = rnd(seed), col = new T.Color(base), s = w / n;
      g.fillStyle = hex(grout); g.fillRect(0, 0, w, w);
      for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) {
        shade(g, col, 0.92 + r() * 0.13); g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
        for (var q = 0; q < 14; q++) { g.fillStyle = 'rgba(255,255,255,' + r() * 0.05 + ')'; g.fillRect(i * s + r() * s, j * s + r() * s, r() * 40, r() * 26); }
      }
    });
  }
  // greyscale detail maps that multiply a material's colour; sizes are in feet per tile
  var GREY = {
    brick: [2.67, 2, function (g, w, h, r) {
      g.fillStyle = '#b9b9b9'; g.fillRect(0, 0, w, h);
      var bw = w / 4, bh = h / 9;
      for (var j = 0; j < 9; j++) for (var i = -1; i < 4; i++) { var v = 222 + Math.round(r() * 33); g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.fillRect(i * bw + (j % 2 ? bw / 2 : 0) + 2, j * bh + 2, bw - 4, bh - 4); }
    }],
    hplank: [4, 1.84, function (g, w, h, r) { for (var j = 0; j < 4; j++) { var v = 225 + Math.round(r() * 30); g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.fillRect(0, j * h / 4, w, h / 4); g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(0, j * h / 4, w, 3); } }],
    vplank: [1.84, 4, function (g, w, h, r) { for (var j = 0; j < 4; j++) { var v = 205 + Math.round(r() * 50); g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.fillRect(j * w / 4, 0, w / 4, h); g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(j * w / 4, 0, 3, h); } }],
    shingle: [4, 2.4, function (g, w, h, r) { for (var j = 0; j < 4; j++) { for (var i = 0; i < 8; i++) { var v = 190 + Math.round(r() * 65); g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.fillRect(i * w / 8 + (j % 2 ? w / 16 : 0) - w / 16, j * h / 4, w / 8 + w / 16, h / 4); } g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(0, j * h / 4, w, 3); } }],
    paver: [4, 4, function (g, w, h, r) { g.fillStyle = '#a8a8a8'; g.fillRect(0, 0, w, h); for (var j = 0; j < 2; j++) for (var i = 0; i < 2; i++) { var v = 225 + Math.round(r() * 30); g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.fillRect(i * w / 2 + 2, j * h / 2 + 2, w / 2 - 4, h / 2 - 4); } }],
    noise: [6, 6, function (g, w, h, r) { g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, w, h); for (var i = 0; i < 2600; i++) { var v = 170 + Math.round(r() * 85); g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.5)'; g.fillRect(r() * w, r() * h, 2 + r() * 4, 2 + r() * 4); } }],
    fabric: [1, 1, function (g, w, h, r) { g.fillStyle = '#efefef'; g.fillRect(0, 0, w, h); for (var i = 0; i < 3200; i++) { var v = 200 + Math.round(r() * 55); g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.55)'; g.fillRect(r() * w, r() * h, 2, 2); } }]
  };
  var greyCache = {};
  function greyTex(kind) {
    if (!greyCache[kind]) { var d = GREY[kind]; var t = canvasTex(256, 256, function (g, w, h) { d[2](g, w, h, rnd(kind.length * 97 + 3)); }); t.repeat.set(1 / d[0], 1 / d[1]); greyCache[kind] = t; }
    return greyCache[kind];
  }
  function texMat(kind, color, rough) { return mat(color, { map: greyTex(kind), rough: rough || 0.9 }); }
  function fabric(color) { return texMat('fabric', color, 0.97); }
  /* real surfaces cut from the listing photos: [file, width ft, height ft, mirrored, roughness] */
  var PHOTO = { oak: [2.9, 2.2, true, 0.38], vinyl: [5.2, 2.05, true, 0.45], slate: [4, 4, false, 0.32], paver: [4, 4, false, 0.92], fence: [6.5, 3, true, 0.9], backsplash: [2, 0.5, false, 0.18] }, photoCache = {};
  function photoTex(name) {
    if (!photoCache[name]) { var p = PHOTO[name], t = imgTex('tex/' + name + '.jpg'); t.wrapS = t.wrapT = p[2] ? T.MirroredRepeatWrapping : T.RepeatWrapping; t.repeat.set(1 / p[0], 1 / p[1]); photoCache[name] = t; }
    return photoCache[name];
  }
  function photoMat(name, tint) {
    var key = 'photo-' + name + (tint || '');
    if (!matCache[key]) { var t = photoTex(name); matCache[key] = new T.MeshStandardMaterial({ map: t, color: lin(tint || 0xffffff), roughness: PHOTO[name][3], bumpMap: t, bumpScale: 0.012 }); matCache[key].envMapIntensity = 0.9; }
    return matCache[key];
  }
  var oakMaps = [];
  function floorMat(name) {
    var key = 'floor-' + name;
    if (matCache[key]) return matCache[key];
    var m;
    if (name === 'oak') { m = photoMat('oak').clone(); m.map = photoTex('oak').clone(); m.map.rotation = Math.PI / 2; m.bumpMap = m.map; oakMaps.push(m.map); }
    else if (name === 'vinyl') m = photoMat('vinyl');
    else if (name === 'slate') m = photoMat('slate', 0xb9bcc2);
    else if (name === 'bathTile') { var t4 = tileTex(C.bathTile, 0xbdbdb9, 4, 5); t4.repeat.set(1 / 3, 1 / 3); m = new T.MeshStandardMaterial({ map: t4, roughness: 0.2, bumpMap: t4, bumpScale: 0.015 }); }
    else { m = new T.MeshStandardMaterial({ color: lin(C[name] || 0xcccccc), map: greyTex('fabric'), roughness: 1 }); }
    m.envMapIntensity = 0.9;
    return (matCache[key] = m);
  }
  function artTex(palette, seed) {
    var t = canvasTex(128, 128, function (g, w) {
      var r = rnd(seed);
      g.fillStyle = hex(palette[0]); g.fillRect(0, 0, w, w);
      for (var i = 0; i < 26; i++) {
        g.globalAlpha = 0.35 + r() * 0.4; g.fillStyle = hex(palette[Math.floor(r() * palette.length)]);
        g.beginPath(); g.ellipse(r() * w, r() * w, 8 + r() * 30, 6 + r() * 22, r() * 3, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
    });
    t.wrapS = t.wrapT = T.ClampToEdgeWrapping; return t;
  }
  var imgLoader = new T.TextureLoader();
  function imgTex(url) { var t = imgLoader.load(url, function () { needShadow = true; wantProbe = true; if (/oak/.test(url)) oakMaps.forEach(function (m) { m.image = t.image; m.needsUpdate = true; }); }); t.encoding = T.sRGBEncoding; t.anisotropy = 8; return t; }
  function rugTex(it) {
    return canvasTex(256, 256, function (g, w, h) {
      var r = rnd(Math.round(it.size[0] * 91 + it.size[1] * 13)), a = hex(it.color), b = hex(it.border || it.color);
      g.fillStyle = a; g.fillRect(0, 0, w, h);
      if (it.style === 'stripe') { var n = it.stripes || 9; for (var i = 0; i < n; i++) if (i % 2) { g.fillStyle = b; g.fillRect(0, i * h / n, w, h / n * (it.thin ? 0.35 : 1)); } }
      else if (it.style === 'persian') {
        g.fillStyle = b; g.fillRect(0, 0, w, h); g.fillStyle = a; g.fillRect(18, 18, w - 36, h - 36);
        g.strokeStyle = b; g.lineWidth = 3; g.strokeRect(28, 28, w - 56, h - 56);
        for (var q = 0; q < 420; q++) { g.globalAlpha = 0.12 + r() * 0.3; g.fillStyle = r() < 0.5 ? b : (r() < 0.5 ? '#f1e9dc' : '#5d5560'); var x = 30 + r() * (w - 60), y = 30 + r() * (h - 60), s = 3 + r() * 9; g.beginPath(); g.ellipse(x, y, s, s * 0.6, r() * 3, 0, 7); g.fill(); }
        g.globalAlpha = 0.5; g.fillStyle = b; g.beginPath(); g.ellipse(w / 2, h / 2, w * 0.16, h * 0.22, 0, 0, 7); g.fill(); g.globalAlpha = 1;
      }
      for (var k = 0; k < 2500; k++) { g.fillStyle = 'rgba(' + (r() < 0.5 ? '0,0,0' : '255,255,255') + ',0.05)'; g.fillRect(r() * w, r() * h, 2, 2); }
    });
  }
  function patternTex(kind, base, accent) {
    var key = 'pat' + kind + base + accent;
    if (!matCache[key]) {
      var t = canvasTex(256, 256, function (g, w, h) {
        var r = rnd(base % 9973 + 5); g.fillStyle = hex(base); g.fillRect(0, 0, w, h);
        if (kind === 'floral') for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) { var x = (i + (j % 2 ? 0.5 : 0)) * 64 + 16, y = j * 64 + 32; g.fillStyle = hex(accent); for (var p = 0; p < 6; p++) { g.beginPath(); g.ellipse(x + Math.cos(p * 1.05) * 13, y + Math.sin(p * 1.05) * 13, 9, 9, 0, 0, 7); g.fill(); } g.fillStyle = '#b8574a'; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); }
        else if (kind === 'dots') for (var d = 0; d < 90; d++) { g.fillStyle = hex(accent); g.beginPath(); g.arc(r() * w, r() * h, 2.5, 0, 7); g.fill(); }
        else for (var q = 0; q < 260; q++) { g.globalAlpha = 0.25 + r() * 0.3; g.fillStyle = r() < 0.5 ? hex(accent) : '#f2eadb'; g.beginPath(); g.ellipse(r() * w, r() * h, 4 + r() * 10, 3 + r() * 6, r() * 3, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      });
      t.repeat.set(0.6, 0.6); matCache[key] = new T.MeshStandardMaterial({ map: t, roughness: 0.97 }); matCache[key].envMapIntensity = 0.5;
    }
    return matCache[key];
  }

  /* ───────── helpers ───────── */
  var needShadow = true;
  function lit(m, o) { if (!(o && o.opacity)) m.castShadow = true; m.receiveShadow = true; return m; }
  function box(g, w, h, d, color, x, y, z, o) {
    var m = lit(new T.Mesh(new T.BoxGeometry(w, h, d), typeof color === 'number' ? mat(color, o) : color), o);
    m.position.set(x || 0, (y || 0) + h / 2, z || 0); g.add(m); return m;
  }
  // soft-edged box for upholstery, bedding and cushions
  function rbox(g, w, h, d, color, x, y, z, r) {
    r = Math.min(r || 0.12, w / 2 - 0.01, d / 2 - 0.01, h / 2 - 0.01);
    var b = r * 0.8, hw = w / 2 - b, hd = d / 2 - b, s = new T.Shape();
    s.moveTo(-hw + r, -hd); s.lineTo(hw - r, -hd); s.quadraticCurveTo(hw, -hd, hw, -hd + r); s.lineTo(hw, hd - r); s.quadraticCurveTo(hw, hd, hw - r, hd);
    s.lineTo(-hw + r, hd); s.quadraticCurveTo(-hw, hd, -hw, hd - r); s.lineTo(-hw, -hd + r); s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
    var geo = new T.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 5 });
    geo.rotateX(-Math.PI / 2); geo.translate(0, b, 0);
    var m = lit(new T.Mesh(geo, typeof color === 'number' ? fabric(color) : color));
    m.position.set(x || 0, y || 0, z || 0); g.add(m); return m;
  }
  function cyl(g, rt, rb, h, color, x, y, z, seg, o) {
    var m = lit(new T.Mesh(new T.CylinderGeometry(rt, rb, h, Math.max(seg || 18, 24)), mat(color, o)), o);
    m.position.set(x || 0, (y || 0) + h / 2, z || 0); g.add(m); return m;
  }
  function ball(g, r, color, x, y, z, o) {
    var m = lit(new T.Mesh(new T.IcosahedronGeometry(r, 2), mat(color, o)), o); m.position.set(x, y, z); g.add(m); return m;
  }
  // rescale a box's texture coordinates to feet so detail maps keep their real size
  function worldUV(geo, w, h, d, off) {
    var uv = geo.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (var f = 0; f < 6; f++) for (var i = 0; i < 4; i++) { var k = f * 4 + i; uv.setXY(k, uv.getX(k) * dims[f][0] + (off || 0), uv.getY(k) * dims[f][1]); }
    return geo;
  }
  function legs(g, w, d, h, color, t) {
    t = t || 0.14;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) { box(g, t, h, t, color, s[0] * (w / 2 - t), 0, s[1] * (d / 2 - t)); });
  }
  function polyOf(f) {
    if (f.poly) return f.poly;
    var r = f.rect || f.box; return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
  }
  function shapeOf(poly) {
    var s = new T.Shape(); poly.forEach(function (p, i) { if (i) s.lineTo(p[0], p[1]); else s.moveTo(p[0], p[1]); }); return s;
  }
  function inPoly(x, d, p) {
    var inside = false;
    for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > d) !== (p[j][1] > d) && x < (p[j][0] - p[i][0]) * (d - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
    }
    return inside;
  }

  /* ───────── scene registries ───────── */
  var colliders = [];   // {ax,ad,bx,bd,t,y0,y1}
  var surfaces = [];    // {poly, y} or {poly, ramp:{d0,y0,d1,y1}}
  var pickables = [];   // meshes or groups with userData.label
  var floorMeshes = [];
  var mapData = {};     // level id -> {polys:[], segs:[]}
  var groups = {}, furnGroups = [], fixedGroups = [], mineGroups = [], mineByLevel = {};
  /* built-in pieces stay when you furnish the house yourself; everything else in a level's furniture list is the designer's staging */
  var BUILT_IN = { appliance: 1, backsplash: 1, counter: 1, fridge: 1, laundrySink: 1, microwave: 1, shelves: 1, shower: 1, stove: 1, tallCabinet: 1, toilet: 1, tub: 1, uppers: 1, vanity: 1, wallSink: 1, tree: 1, shrub: 1 };
  var roofGroup = new T.Group(); scene.add(roofGroup);
  var siteGroup = new T.Group(); scene.add(siteGroup);

  function label(obj, text) { if (text) { obj.userData.label = text; pickables.push(obj); } return obj; }
  function addCollider(a, b, t, y0, y1) { colliders.push({ ax: a[0], ad: a[1], bx: b[0], bd: b[1], t: t, y0: y0, y1: y1 }); }

  /* ───────── structure builders ───────── */
  function buildFloorPlanes(L, g) {
    var md = mapData[L.id];
    L.floors.forEach(function (f, i) {
      var poly = polyOf(f), geo = new T.ShapeGeometry(shapeOf(poly));
      geo.rotateX(-Math.PI / 2);
      var m = new T.Mesh(geo, floorMat(f.mat)); m.position.y = L.y + i * 0.012; m.receiveShadow = true;
      m.userData.floorY = L.y; g.add(m); floorMeshes.push(m);
      surfaces.push({ poly: poly, y: L.y }); md.polys.push(poly);
    });
    (L.ceilings || []).forEach(function (f) {
      var geo = new T.ShapeGeometry(shapeOf(polyOf(f).map(function (p) { return [p[0], -p[1]]; }))); geo.rotateX(Math.PI / 2);
      var m = new T.Mesh(geo, mat(0xfdfcfa, { rough: 1 })); m.position.y = L.y + L.h; m.castShadow = true; m.receiveShadow = true; g.add(m);
      m.userData.ceiling = true;
    });
    (L.lights || []).forEach(function (l) {
      if (l.fixture === false) return;
      var r = L.id === 'lower' ? 0.22 : 0.5;
      var fx = new T.Mesh(new T.CylinderGeometry(r, r * 0.9, 0.1, 24), mat(0xfffbf0, { basic: true })); fx.position.set(l.at[0], L.y + L.h - 0.05, -l.at[1]); g.add(fx);
      if (L.id !== 'lower') { var rim = new T.Mesh(new T.CylinderGeometry(r + 0.05, r + 0.05, 0.04, 24), mat(0xb9bcc0)); rim.position.set(l.at[0], L.y + L.h - 0.02, -l.at[1]); g.add(rim); }
    });
  }

  function buildWall(L, w, g) {
    var base = L.y + (w.y0 || 0), y0r = (w.y0 || 0);
    var Ht = w.h || (w.ext ? L.h + L.gap : L.h);
    var ax = w.a[0], ad = w.a[1], bx = w.b[0], bd = w.b[1];
    var len = Math.hypot(bx - ax, bd - ad), ux = (bx - ax) / len, ud = (bd - ad) / len;
    var theta = Math.atan2(ud, ux), t = w.t || 0.4;
    var inner = mat(C.wall), top = mat(C.cut), outer = inner, plusZOut = false;
    if (w.ext) {
      var cn = w.extColor || L.extColor;
      outer = texMat(cn === 'siding' ? 'hplank' : cn === 'foundation' ? 'noise' : 'brick', C[cn] || C.exterior, 0.92);
      // w.out = outward normal [x, d] (drawn plans); otherwise guess from the 30 Caroline house centre
      var mx = w.out ? w.out[0] : (ax + bx) / 2 - 8, md = w.out ? w.out[1] : (ad + bd) / 2 - 22;
      plusZOut = (ud * mx - ux * md) > 0;
    }
    var mats = [inner, inner, top, inner, plusZOut ? outer : inner, plusZOut ? inner : outer];
    if (w.ext) { mats[0] = outer; mats[1] = outer; }
    var matsLow = mats.slice(); matsLow[2] = inner;
    var wg = new T.Group(); g.add(wg);
    function at(s, y) { return new T.Vector3(ax + ux * s, y, -(ad + ud * s)); }
    function strip(s, e, y, h, proj) {
      var b = lit(new T.Mesh(new T.BoxGeometry(e - s, h, w.ext ? proj : t + 2 * proj), mat(C.trim, { rough: 0.5 })));
      b.position.copy(at((s + e) / 2, y + h / 2)); b.rotation.y = theta;
      if (w.ext) { var k = (plusZOut ? -1 : 1) * (t / 2 + proj / 2); b.position.x += ud * k; b.position.z += ux * k; }
      wg.add(b);
    }
    function piece(s, e, yb, yt, collide) {
      if (e - s < 0.01 || yt - yb < 0.01) return;
      var m = lit(new T.Mesh(worldUV(new T.BoxGeometry(e - s, yt - yb, t), e - s, yt - yb, t, s), yt >= Ht - 0.01 ? mats : matsLow));
      m.position.copy(at((s + e) / 2, base + (yb + yt) / 2)); m.rotation.y = theta; wg.add(m);
      if (!y0r && !w.h && t < 1.5) {
        if (yb === 0) strip(s, e, base, 0.42, 0.05);
        if (L.crown && yt >= Ht - 0.01) strip(s, e, L.y + L.h - 0.36, 0.36, 0.1);
      }
      label(m, w.name);
      if (collide !== false) addCollider([ax + ux * s, ad + ud * s], [ax + ux * e, ad + ud * e], t, base + yb, base + yt);
      if (yb <= 0.01 - y0r || yb === 0) mapData[L.id].segs.push([ax + ux * s, ad + ud * s, ax + ux * e, ad + ud * e, t, yb + y0r]);
    }
    var ops = (w.open || []).slice().sort(function (p, q) { return p.at - q.at; }), cur = 0;
    ops.forEach(function (o) {
      piece(cur, o.at, 0, Ht);
      var sill = (o.sill || 0) - y0r, head = (o.head || 6.8) - y0r, s = o.at, e = o.at + o.w, mid = (s + e) / 2;
      piece(s, e, 0, sill, true);
      piece(s, e, head, Ht, true);
      var og = new T.Group(); og.position.copy(at(mid, base)); og.rotation.y = theta; wg.add(og);
      if (o.type === 'window') {
        var glass = box(og, o.w, head - sill, 0.06, 0xa9cbe0, 0, sill, 0, { opacity: 0.32 });
        label(glass, o.name || 'Window');
        var tr = t + 0.12, f = 0.16;
        box(og, o.w, f, tr, C.trim, 0, sill, 0); box(og, o.w, f, tr, C.trim, 0, head - f, 0);
        box(og, f, head - sill - 2 * f, tr, C.trim, -o.w / 2 + f / 2, sill + f, 0); box(og, f, head - sill - 2 * f, tr, C.trim, o.w / 2 - f / 2, sill + f, 0);
        box(og, o.w, 0.1, 0.12, C.trim, 0, sill + (head - sill) * 0.5, 0);
        if (head - sill > 2.5) {
          var cw = 0.3, cd = t + 0.15;
          box(og, cw, head - sill + cw, cd, C.trim, -o.w / 2 - cw / 2, sill, 0); box(og, cw, head - sill + cw, cd, C.trim, o.w / 2 + cw / 2, sill, 0);
          box(og, o.w + 2 * cw + 0.1, cw + 0.05, cd + 0.06, C.trim, 0, head, 0); box(og, o.w + 2 * cw + 0.16, 0.12, t + 0.5, C.trim, 0, sill - 0.12, 0);
        }
        addCollider([ax + ux * s, ad + ud * s], [ax + ux * e, ad + ud * e], t, base + sill, base + head);
        mapData[L.id].segs.push([ax + ux * s, ad + ud * s, ax + ux * e, ad + ud * e, 0.15, 0, 'win']);
      } else if (o.type === 'closet') {
        var n = o.w > 3 ? 2 : 1, pw = o.w / n;
        for (var i = 0; i < n; i++) {
          var p = box(og, pw - 0.04, head - sill, 0.12, 0xfbfaf7, -o.w / 2 + pw * (i + 0.5), sill, (i % 2 ? 0.07 : -0.07));
          label(p, o.name || 'Closet door');
          box(og, 0.06, 0.5, 0.2, 0x55585c, -o.w / 2 + pw * (i + 0.5) + (i % 2 ? -1 : 1) * (pw / 2 - 0.3), sill + 3, (i % 2 ? 0.07 : -0.07));
        }
        addCollider([ax + ux * s, ad + ud * s], [ax + ux * e, ad + ud * e], t, base + sill, base + head);
        mapData[L.id].segs.push([ax + ux * s, ad + ud * s, ax + ux * e, ad + ud * e, 0.15, 0, 'win']);
      } else {
        // door or cased opening: trim, an open door leaf, and a walkable threshold
        var c = 0.3, cd2 = t + 0.14;
        box(og, c, head - sill + c, cd2, C.trim, -o.w / 2 - c / 2 + 0.06, sill, 0); box(og, c, head - sill + c, cd2, C.trim, o.w / 2 + c / 2 - 0.06, sill, 0);
        box(og, o.w + 2 * c - 0.02, c, cd2 + 0.04, C.trim, 0, head - 0.06, 0);
        box(og, 0.05, head - sill, t + 0.02, C.trim, -o.w / 2 + 0.025, sill, 0); box(og, 0.05, head - sill, t + 0.02, C.trim, o.w / 2 - 0.025, sill, 0); box(og, o.w, 0.05, t + 0.02, C.trim, 0, head - 0.05, 0);
        if (o.type === 'door' && o.name) {
          var sw = o.swing || 1, hb = o.hinge === 'b';
          var piv = new T.Group(); piv.position.copy(at(hb ? e - 0.1 : s + 0.1, base + sill));
          piv.rotation.y = hb ? theta + Math.PI + 1.62 * sw : theta - 1.62 * sw; wg.add(piv);
          var leaf = box(piv, o.w - 0.2, head - sill - 0.15, 0.12, o.leafColor || 0xfbfaf7, (o.w - 0.2) / 2, 0, 0);
          label(leaf, o.name || 'Door');
          box(piv, 0.12, 0.12, 0.3, 0x2a2a2c, o.w - 0.5, 3.0, 0);
        }
        var nx = ud, nd = -ux, hw = t / 2 + 0.35;
        surfaces.push({ y: L.y + (o.sill || 0), poly: [
          [ax + ux * s + nx * hw, ad + ud * s + nd * hw], [ax + ux * e + nx * hw, ad + ud * e + nd * hw],
          [ax + ux * e - nx * hw, ad + ud * e - nd * hw], [ax + ux * s - nx * hw, ad + ud * s - nd * hw]] });
      }
      cur = e;
    });
    piece(cur, len, 0, Ht);
  }

  function buildSlab(s, g, yBase, levelId) {
    var m, tgt = s.layer === 'roof' ? roofGroup : g;
    if (s.prism) {
      var geo = new T.ExtrudeGeometry(shapeOf(s.prism), { depth: s.x1 - s.x0, bevelEnabled: false });
      geo.rotateY(Math.PI / 2);
      m = lit(new T.Mesh(geo, mat(s.color))); m.position.set(s.x0, yBase, 0);
    } else {
      var b = s.box;
      m = lit(new T.Mesh(worldUV(new T.BoxGeometry(b[2] - b[0], s.y1 - s.y0, b[3] - b[1]), b[2] - b[0], s.y1 - s.y0, b[3] - b[1]), s.img ? photoMat(s.img, s.tint) : s.tex ? texMat(s.tex, s.color) : mat(s.color)));
      m.position.set((b[0] + b[2]) / 2, yBase + (s.y0 + s.y1) / 2, -(b[1] + b[3]) / 2);
      if (s.walk) { surfaces.push({ poly: polyOf(s), y: yBase + s.y1 }); m.userData.floorY = yBase + s.y1; floorMeshes.push(m); if (levelId && mapData[levelId]) mapData[levelId].polys.push(polyOf(s)); }
    }
    tgt.add(m); label(m, s.name);
  }

  function buildRail(r, g, yBase) {
    var ax = r.a[0], ad = r.a[1], bx = r.b[0], bd = r.b[1], len = Math.hypot(bx - ax, bd - ad);
    var rg = new T.Group(); rg.position.set(ax, yBase, -ad); rg.rotation.y = Math.atan2(bd - ad, bx - ax); g.add(rg);
    label(box(rg, len, 0.14, 0.22, C.trim, len / 2, r.h - 0.14, 0), r.name);
    box(rg, len, 0.1, 0.12, C.trim, len / 2, 0.25, 0);
    for (var s = 0.25; s < len; s += 0.42) box(rg, 0.09, r.h - 0.4, 0.09, C.trim, s, 0.3, 0);
    box(rg, 0.3, r.h + 0.25, 0.3, C.trim, 0.05, 0, 0); box(rg, 0.3, r.h + 0.25, 0.3, C.trim, len - 0.05, 0, 0);
    addCollider(r.a, r.b, 0.2, yBase, yBase + r.h);
  }

  function buildStair(st, g) {
    var n = st.risers, run = (st.d1 - st.d0) / n, rise = (st.y1 - st.y0) / n, w = st.x1 - st.x0;
    var sg = new T.Group(); g.add(sg);
    for (var i = 0; i < n; i++) {
      var topY = st.y0 + rise * (i + 1), dMid = st.d0 + run * (i + 0.5);
      var botY = st.solid !== undefined ? st.solid : topY - rise - 0.7;
      var sm = st.id === 'porch-steps' ? texMat('hplank', st.color, 0.8) : texMat('fabric', st.color, 1);
      var m = box(sg, w, topY - botY, Math.abs(run), sm, (st.x0 + st.x1) / 2, botY, -dMid);
      label(m, st.name);
      box(sg, w, 0.13, 0.16, sm, (st.x0 + st.x1) / 2, topY - 0.13, -(st.d0 + run * i - Math.sign(run) * 0.05));
    }
    var lo = Math.min(st.d0, st.d1), hi = Math.max(st.d0, st.d1);
    surfaces.push({ poly: [[st.x0, lo], [st.x1, lo], [st.x1, hi], [st.x0, hi]], ramp: st });
    var sp = st.spandrel;
    if (sp) {
      var slope = (st.y1 - st.y0) / (st.d1 - st.d0);
      var dTop = st.d0 + (sp.ceiling - 0.5 - st.y0) / slope;
      var pts = [[st.d0, st.y0], [sp.door[0], st.y0], [sp.door[0], sp.doorHead], [sp.door[1], sp.doorHead], [sp.door[1], st.y0],
        [sp.d1, st.y0], [sp.d1, sp.ceiling], [dTop, sp.ceiling], [st.d0, st.y0 + 0.5]];
      var geo = new T.ExtrudeGeometry(shapeOf(pts), { depth: 0.3, bevelEnabled: false }); geo.rotateY(Math.PI / 2);
      var wall = lit(new T.Mesh(geo, mat(C.wall))); wall.position.set(sp.x - 0.15, 0, 0); sg.add(wall); label(wall, 'Staircase wall and closet');
      // balusters, handrail, newel post
      var railEnd = st.d0 + (sp.ceiling - 3.0 - st.y0) / slope;
      for (var d = st.d0 + 0.3; d < dTop - 0.2; d += 0.42) {
        var yb = st.y0 + 0.5 + (d - st.d0) * slope, yt = Math.min(sp.ceiling, yb + 2.5);
        box(sg, 0.09, yt - yb, 0.09, C.trim, sp.x, yb, -d);
      }
      var hl = Math.hypot(railEnd - st.d0, (railEnd - st.d0) * slope);
      var hr = lit(new T.Mesh(new T.BoxGeometry(0.2, 0.18, hl), mat(0x8a5a3a, { rough: 0.4 })));
      hr.position.set(sp.x, st.y0 + 3.05 + (railEnd - st.d0) * slope / 2, -(st.d0 + railEnd) / 2); hr.rotation.x = Math.atan(slope); sg.add(hr);
      label(box(sg, 0.45, sp.ceiling, 0.45, C.trim, sp.x, st.y0, -(st.d0 - 0.25)), 'Newel post');
      addCollider([sp.x, st.d0 - 0.3], [sp.x, sp.door[0]], 0.3, st.y0, sp.ceiling + 0.4);
      addCollider([sp.x, sp.door[1]], [sp.x, sp.d1], 0.3, st.y0, sp.ceiling + 0.4);
      mapData.main.segs.push([sp.x, st.d0, sp.x, sp.door[0], 0.3, 0]);
    }
  }

  /* ───────── furniture ───────── */
  var WHITE = 0xfbfaf7, STEEL = 0xb9bcc0, BLACK = 0x1b1b1d, BRASS = 0xb08d57;
  var F = {
    rug: function (g, it) { var s = it.size; if (it.border) box(g, s[0], 0.03, s[1], it.border, 0, 0.012, 0); box(g, s[0] - (it.border ? 0.6 : 0), 0.04, s[1] - (it.border ? 0.6 : 0), it.color, 0, 0.02, 0); },
    sofa: function (g, it) {
      var w = it.size[0], d = it.size[1], c = it.color;
      box(g, w, 1.0, d, c, 0, 0.3, 0); box(g, w, 1.5, 0.8, c, 0, 1.3, -d / 2 + 0.4);
      box(g, w - 0.2, 0.3, d - 0.9, c, 0, 1.3, 0.4);
      if (it.arms !== 'none') { box(g, 0.7, 0.9, d, c, -w / 2 + 0.35, 1.3, 0); box(g, 0.7, 0.9, d, c, w / 2 - 0.35, 1.3, 0); }
      (it.pillows || []).forEach(function (pc, i, a) {
        var x = -w / 2 + 1.3 + (w - 2.6) * (a.length > 1 ? i / (a.length - 1) : 0.5);
        var p = box(g, 1.3, 1.2, 0.4, pc, x, 1.55, -d / 2 + 1.0); p.rotation.x = -0.25;
      });
      legs(g, w, d, 0.3, 0x5a4636);
    },
    armchair: function (g, it) {
      var r = it.size / 2, c = it.color;
      cyl(g, r * 0.93, r * 0.85, 1.25, c, 0, 0.15, 0, 20);
      for (var i = -3; i <= 3; i++) {
        var a = i * 34 * deg, b = box(g, r * 0.66, 1.35, 0.55, c, Math.sin(a) * (r - 0.28), 1.3, -Math.cos(a) * (r - 0.28)); b.rotation.y = -a;
      }
      if (it.pillow) { var p = box(g, 1.2, 0.9, 0.35, it.pillow, 0, 1.5, -r + 0.9); p.rotation.x = -0.3; }
    },
    coffeeTable: function (g, it) {
      var w = it.size[0], d = it.size[1], c = it.color;
      if (it.round) { cyl(g, w / 2, w / 2, 0.15, c, 0, 1.15, 0, 28); for (var i = 0; i < 3; i++) { var a = i * 120 * deg; box(g, 0.2, 1.15, 0.2, c, Math.cos(a) * w * 0.3, 0, Math.sin(a) * w * 0.3); } }
      else { box(g, w, 0.15, d, c, 0, 1.2, 0); legs(g, w, d, 1.2, c, 0.16); }
      if (it.vase) { cyl(g, 0.3, 0.45, 0.8, 0x2b2726, 0, 1.35, 0, 14); ball(g, 0.4, 0xb85a4a, 0, 2.5, 0); ball(g, 0.3, 0x6b7a3f, 0.2, 2.25, 0.1); }
      if (it.books) { box(g, 1.2, 0.18, 0.9, 0xe8e2d6, 0.2, 1.3, 0.1); box(g, 1.0, 0.15, 0.8, 0xd9774a, 0.25, 1.48, 0.1); }
    },
    plant: function (g, it) {
      var h = it.size; cyl(g, 0.65, 0.5, 0.95, 0xb48d5c, 0, 0, 0, 14); cyl(g, 0.05, 0.05, h * 0.6, 0x5a4a32, 0, 0.9, 0, 6);
      var r = rnd(Math.round(it.at[0] * 31 + it.at[1] * 17));
      for (var i = 0; i < 7; i++) ball(g, 0.38 + r() * 0.3, i % 2 ? 0x4f7a45 : 0x3d6639, (r() - 0.5) * 1.1, 1.3 + r() * (h - 1.5), (r() - 0.5) * 1.1);
    },
    floorLamp: function (g, it) { cyl(g, 0.55, 0.55, 0.08, 0x8a5a3a, 0, 0, 0); cyl(g, 0.045, 0.045, 5.0, 0x8a5a3a, 0, 0, 0, 8); cyl(g, 0.4, 0.75, 0.85, it.shade || 0xffffff, 0, 4.7, 0, 20, { basic: true }); },
    diningTable: function (g, it) {
      var w = it.size[0], l = it.size[1], h = it.size[2], c = it.color;
      box(g, w, 0.22, l, c, 0, h - 0.22, 0); legs(g, w - 0.2, l - 0.4, h - 0.22, c, 0.32);
      cyl(g, 0.75, 0.4, 0.3, 0xefece6, 0, h, 0, 20);
    },
    chair: function (g, it) {
      var c = it.color, lc = it.legs || 0x5a3a26;
      box(g, 1.5, 0.28, 1.45, c, 0, 1.3, 0); box(g, 1.5, 1.25, 0.25, c, 0, 1.55, -0.6); legs(g, 1.5, 1.45, 1.3, lc, 0.13);
    },
    console: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, 0.12, d, it.color, 0, h - 0.12, 0); legs(g, w, d, h - 0.12, it.color, 0.12);
      cyl(g, 0.12, 0.16, 0.55, 0xf2efe8, -w / 2 + 0.5, h, 0, 10); cyl(g, 0.25, 0.2, 0.4, 0xf2efe8, w / 2 - 0.6, h, 0, 12);
      ball(g, 0.35, 0x4f7a45, w / 2 - 0.6, h + 0.6, 0); ball(g, 0.25, 0x4f7a45, w / 2 - 0.35, h + 0.2, 0.3);
    },
    mirror: function (g, it) {
      var r = it.size / 2, a = cyl(g, r, r, 0.08, it.frame || 0x8a6a48, 0, -0.04, 0, 36); a.rotation.x = Math.PI / 2; a.position.set(0, 0, 0.04);
      var b = cyl(g, r - 0.14, r - 0.14, 0.02, 0xd4dee4, 0, 0, 0, 36, { basic: true }); b.rotation.x = Math.PI / 2; b.position.set(0, 0, 0.09);
    },
    hooks: function (g, it) { box(g, it.size, 0.22, 0.1, 0x5a3324, 0, -0.11, 0.05); for (var i = 0; i < 6; i++) { var p = box(g, 0.09, 0.75, 0.09, 0x5a3324, -it.size / 2 + 0.2 + i * (it.size - 0.4) / 5, -0.2, 0.2); p.rotation.x = 0.5; } },
    art: function (g, it) {
      var w = it.size[0], h = it.size[1];
      box(g, w + 0.22, h + 0.22, 0.08, it.frame || 0xfbfaf7, 0, -h / 2 - 0.11, 0.04);
      var m = new T.Mesh(new T.PlaneGeometry(w - 0.25, h - 0.25), new T.MeshLambertMaterial({ map: artTex(it.palette || [0xcccccc], Math.round(it.at[0] * 13 + it.at[1] * 7 + 5)) }));
      m.position.set(0, 0, 0.09); g.add(m);
    },
    /* long scalloped linen shade on two wires from a brass ceiling bar; size = [length, depth, height], bottom = height of the shade's underside above the floor */
    scallopPendant: function (g, it, L) {
      var len = it.size[0], dep = it.size[1], sh = it.size[2], y0 = it.bottom, top = L.h, r = dep / 2, straight = len - dep;
      function outline(inset, scallop, n) {
        var per = 2 * straight + 2 * Math.PI * (r - inset), pts = [], N = n * 10;
        for (var i = 0; i < N; i++) {
          var u = i / N, s = u * per, off = -inset + (scallop ? scallop * (Math.abs(Math.sin(Math.PI * n * u)) - 1) : 0), px, pz, nx, nz, R = r - inset;
          if (s < straight) { px = -straight / 2 + s; pz = r; nx = 0; nz = 1; }
          else if (s < straight + Math.PI * R) { var a1 = (s - straight) / R; px = straight / 2 + Math.sin(a1) * r; pz = Math.cos(a1) * r; nx = Math.sin(a1); nz = Math.cos(a1); }
          else if (s < 2 * straight + Math.PI * R) { px = straight / 2 - (s - straight - Math.PI * R); pz = -r; nx = 0; nz = -1; }
          else { var a2 = (s - 2 * straight - Math.PI * R) / R; px = -straight / 2 - Math.sin(a2) * r; pz = -Math.cos(a2) * r; nx = -Math.sin(a2); nz = -Math.cos(a2); }
          pts.push(new T.Vector2(px + nx * off, pz + nz * off));
        }
        return new T.Shape(pts);
      }
      function slab(shape, h, y, m) { var geo = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }); geo.rotateX(-Math.PI / 2); var me2 = lit(new T.Mesh(geo, m)); me2.position.y = y; g.add(me2); return me2; }
      var linen = new T.MeshStandardMaterial({ color: lin(0xefe4cc), map: greyTex('fabric'), roughness: 1, emissive: lin(0xffdfa8), emissiveIntensity: 0.22 });
      var glow = new T.MeshStandardMaterial({ color: lin(0xfff4dc), roughness: 1, emissive: lin(0xffe2ae), emissiveIntensity: 1.1 });
      var trim = new T.MeshStandardMaterial({ color: lin(0xfbf6ea), roughness: 1, emissive: lin(0xffe8c4), emissiveIntensity: 0.25 });
      slab(outline(0, 0.045, 24), sh - 0.1, y0 + 0.05, linen).castShadow = false;
      slab(outline(-0.012, 0.045, 24), 0.05, y0 + sh - 0.05, trim).castShadow = false; slab(outline(-0.012, 0.045, 24), 0.05, y0, trim).castShadow = false;
      slab(outline(0.13, 0, 12), 0.05, y0 - 0.045, trim).castShadow = false; slab(outline(0.17, 0, 12), 0.02, y0 - 0.05, glow).castShadow = false;
      var cl = len * 0.56, ws = cl * 0.42;
      rbox(g, cl, 0.07, 0.3, BRASS, 0, top - 0.07, 0, 0.03);
      [-ws, ws].forEach(function (x) { cyl(g, 0.006, 0.006, top - y0 - sh - 0.07, 0xb9b3a4, x, y0 + sh, 0, 5); cyl(g, 0.022, 0.022, 0.17, BRASS, x, y0 + sh, 0, 8); });
      var curve = new T.CatmullRomCurve3([new T.Vector3(ws, top - 0.07, 0.02), new T.Vector3(ws + 0.05, top - 0.6, 0.03), new T.Vector3(ws + 0.28, top - 1.2, 0.02), new T.Vector3(ws + 0.3, y0 + sh + 0.35, 0), new T.Vector3(ws + 0.22, y0 + sh, 0)]);
      g.add(lit(new T.Mesh(new T.TubeGeometry(curve, 24, 0.014, 6), mat(0xd8c49a))));
    },
    pendant: function (g, it, L) {
      var top = L.h, y = top - it.drop;
      cyl(g, 0.03, 0.03, it.drop, BRASS, 0, y, 0, 6); cyl(g, 0.25, 0.25, 0.06, BRASS, 0, top - 0.06, 0, 12);
      var bar = box(g, 0.07, 0.07, 3.0, BRASS, 0, y, 0); bar.rotation.y = 0.5;
      [[-0.7, 1.3], [0.7, -1.3], [-0.35, -0.2]].forEach(function (p, i) { if (i === 2) box(g, 1.0, 0.06, 0.06, BRASS, -0.2, y, -0.1); ball(g, 0.36, 0xfffdf4, p[0], y + (i === 2 ? 0 : 0.05), p[1], { basic: true }); });
    },
    bed: function (g, it) {
      var w = it.size[0], l = it.size[1];
      box(g, w, 0.55, l, it.frame, 0, 0.45, 0); legs(g, w, l, 0.45, it.frame, 0.2);
      box(g, w - 0.1, 0.75, l - 0.15, 0xffffff, 0, 1.0, 0);
      box(g, w + 0.12, 0.8, l * 0.66, it.duvet, 0, 1.0, l * 0.16);
      box(g, w + 0.14, 0.82, l * 0.12, 0xffffff, 0, 1.0, -l * 0.2);
      box(g, w + 0.25, 3.7, 0.25, it.headboard, 0, 0, -l / 2 - 0.12);
      var n = w > 4 ? 2 : 1;
      for (var i = 0; i < n; i++) {
        var x = n === 2 ? (i ? w / 4 : -w / 4) : 0, pw = n === 2 ? w / 2 - 0.4 : w - 0.9;
        box(g, pw, 0.45, 1.3, 0xffffff, x, 1.75, -l / 2 + 0.85);
        var p = box(g, Math.min(pw, 1.6), 1.15, 0.4, it.pillows, x, 1.8, -l / 2 + 1.75); p.rotation.x = -0.3;
      }
    },
    nightstand: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      if (it.round) { cyl(g, w / 2, w / 2, 0.1, it.color, 0, h - 0.1, 0, 20); cyl(g, w / 2 - 0.1, w / 2 - 0.1, 0.08, it.color, 0, 0.7, 0, 20); for (var i = 0; i < 3; i++) { var a = i * 120 * deg; box(g, 0.1, h, 0.1, it.color, Math.cos(a) * (w / 2 - 0.15), 0, Math.sin(a) * (w / 2 - 0.15)); } }
      else { box(g, w, h - 0.55, d, it.color, 0, 0.55, 0); legs(g, w, d, 0.55, it.color, 0.1); box(g, w - 0.3, 0.04, 0.03, 0x3a2a20, 0, h - 0.6, d / 2 + 0.01); }
      if (it.lamp !== undefined) { cyl(g, 0.16, 0.3, 0.85, it.lampBase || it.lamp, 0, h, 0, 12); cyl(g, 0.28, 0.6, 0.7, it.lamp === 0x8f2f2a ? it.lamp : 0xfffdf6, 0, h + 0.8, 0, 16, { basic: it.lamp !== 0x8f2f2a }); }
    },
    dresser: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, h - 0.6, d, it.color, 0, 0.6, 0); box(g, w + 0.1, 0.1, d + 0.1, 0xfbfaf7, 0, h, 0); legs(g, w, d, 0.6, 0x2a2a2c, 0.08);
      [0.33, 0.66].forEach(function (k) { box(g, w - 0.1, 0.035, 0.03, 0x4a3324, 0, 0.6 + (h - 0.6) * k, d / 2 + 0.01); });
      box(g, 0.035, h - 0.6, 0.03, 0x4a3324, 0, 0.6, d / 2 + 0.01);
      cyl(g, 0.28, 0.22, 0.6, 0xf2efe8, -w / 2 + 0.7, h + 0.1, 0, 12); ball(g, 0.4, 0x7a2f3a, -w / 2 + 0.7, h + 1.1, 0); ball(g, 0.3, 0x4f7a45, -w / 2 + 0.95, h + 0.9, 0.1);
      box(g, 1.2, 0.14, 0.9, 0x5f7fa0, 0.3, h + 0.1, 0);
    },
    wardrobe: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, h, d, WHITE, 0, 0, 0);
      [-w / 6, w / 6].forEach(function (x) { box(g, 0.03, h - 0.2, 0.03, 0xbdbdb8, x, 0.1, d / 2 + 0.01); });
      box(g, w / 3 - 0.5, h - 1.4, 0.02, 0xd4dee4, 0, 0.7, d / 2 + 0.012, { basic: true });
      [-w / 6 - 0.2, w / 6 + 0.2].forEach(function (x) { box(g, 0.06, 0.9, 0.1, 0x9a9a98, x, h / 2, d / 2 + 0.05); });
    },
    desk: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, 0.14, d, WHITE, 0, h - 0.14, 0); box(g, w - 0.3, 0.35, d - 0.15, WHITE, 0, h - 0.49, 0); legs(g, w, d, h - 0.14, WHITE, 0.14);
      if (it.lamp) { cyl(g, 0.22, 0.28, 1.2, 0x7c8790, w / 2 - 0.6, h, 0, 12); cyl(g, 0.55, 0.55, 0.95, it.lamp, w / 2 - 0.6, h + 1.2, 0, 18, { basic: true }); }
      box(g, 0.9, 0.2, 0.6, 0xe8e2d6, -w / 2 + 0.8, h, 0); cyl(g, 0.15, 0.15, 0.4, 0x8fbf9a, -0.2, h, 0.1, 10);
    },
    bench: function (g, it) { var w = it.size[0], d = it.size[1], h = it.size[2]; box(g, w, 0.14, d, 0x222224, 0, h - 0.14, 0); legs(g, w, d, h - 0.14, 0x222224, 0.12); box(g, 1.8, 0.9, 1.0, 0xd9d9d6, 0.6, 0.02, 0); },
    appliance: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2]; box(g, w, h, d, 0xf4f4f2, 0, 0, 0);
      if (it.kind === 'washer') { var c1 = cyl(g, 0.78, 0.78, 0.08, 0xaab3bb, 0, 0, 0, 24); c1.rotation.x = Math.PI / 2; c1.position.set(0, h * 0.5, d / 2 + 0.04); var c2 = cyl(g, 0.55, 0.55, 0.1, 0x3a4048, 0, 0, 0, 24); c2.rotation.x = Math.PI / 2; c2.position.set(0, h * 0.5, d / 2 + 0.06); }
      else box(g, w, 0.45, 0.3, 0xe2e2df, 0, h, -d / 2 + 0.15);
    },
    laundrySink: function (g, it) { var w = it.size[0], d = it.size[1], h = it.size[2]; box(g, w, h, d, 0xf4f4f2, 0, 0, 0); box(g, w - 0.3, 0.05, d - 0.3, 0xcfd6da, 0, h, 0); cyl(g, 0.05, 0.05, 1.1, 0xaab3bb, 0, h, -d / 2 + 0.2, 8); box(g, 0.08, 0.08, 0.6, 0xaab3bb, 0, h + 1.05, -d / 2 + 0.45); },
    toilet: function (g) {
      box(g, 1.5, 1.4, 0.65, 0xffffff, 0, 1.1, -0.85); var b = cyl(g, 0.65, 0.48, 1.3, 0xffffff, 0, 0, 0.15, 18); b.scale.z = 1.25; var s = cyl(g, 0.68, 0.68, 0.1, 0xf2f2f2, 0, 1.3, 0.15, 18); s.scale.z = 1.25;
    },
    vanity: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2], dark = it.top !== 0xffffff;
      box(g, w, h - (dark ? 0.15 : 1.0) - 0.15, d, WHITE, 0, dark ? 0.15 : 1.0, 0); box(g, w + 0.06, 0.15, d + 0.06, it.top, 0, h - 0.15, 0);
      cyl(g, 0.5, 0.4, 0.06, dark ? 0xf2f2f2 : 0xe4eaee, 0, h - 0.02, 0.05, 18); cyl(g, 0.04, 0.04, 0.6, 0xaab3bb, 0, h, -d / 2 + 0.2, 8); box(g, 0.07, 0.07, 0.45, 0xaab3bb, 0, h + 0.55, -d / 2 + 0.4);
      if (it.mirror) { box(g, w + 0.1, 2.7, 0.08, 0x9aa0a4, 0, 3.9, -d / 2 + 0.05); box(g, w - 0.1, 2.5, 0.02, 0xd4dee4, 0, 4.0, -d / 2 + 0.1, { basic: true }); }
    },
    wallSink: function (g, it) { box(g, 1.5, 0.5, 1.0, 0xffffff, 0, it.y - 0.5, 0.5); cyl(g, 0.04, 0.04, 0.5, 0xaab3bb, 0, it.y, 0.15, 8); box(g, 1.4, 2.0, 0.04, 0xd4dee4, 0, it.y + 1.2, 0.02, { basic: true }); },
    tub: function (g, it) {
      var l = it.size[0], w = it.size[1], h = it.size[2];
      box(g, l, h, w, 0xffffff, 0, 0, 0); box(g, l - 0.5, 0.05, w - 0.5, 0xdfe8ec, 0, h, 0);
      box(g, l * 0.45, 5.2, 0.05, 0xf4f4f2, -l / 4, h, w / 2 - 0.05); box(g, l, 0.06, 0.06, 0x2a2a2c, 0, h + 5.2, w / 2 - 0.05);
      box(g, 1.6, 0.1, 0.7, 0xc9a26a, l / 4, h + 0.05, 0);
    },
    shower: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, 0.18, d, 0xeef0f0, 0, 0, 0); label(box(g, w * 0.6, h, 0.05, 0xbfe0ea, -w * 0.2, 0.18, d / 2, { opacity: 0.28 }), 'Glass shower panel');
      cyl(g, 0.04, 0.04, 3.2, 0xaab3bb, w / 2 - 0.6, 3.0, -d / 2 + 0.15, 8); cyl(g, 0.3, 0.3, 0.06, 0xaab3bb, w / 2 - 0.6, 6.3, -d / 2 + 0.5, 12);
    },
    counter: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, 0.15, d + 0.06, it.open ? WHITE : BLACK, 0, h - 0.15, 0.03);
      if (it.open) { box(g, 0.12, h - 0.15, d, WHITE, -w / 2 + 0.06, 0, 0); box(g, 0.12, h - 0.15, d, WHITE, w / 2 - 0.06, 0, 0); return; }
      box(g, w, h - 0.5, d - 0.08, WHITE, 0, 0.35, -0.04); box(g, w, 0.35, d - 0.3, 0x2a2a2c, 0, 0, -0.15);
      if (it.front) { box(g, w - 0.1, h - 0.6, 0.06, it.front, 0, 0.4, d / 2 - 0.05); box(g, w - 0.5, 0.07, 0.1, 0x8f9499, 0, h - 0.55, d / 2 + 0.03); }
      else {
        var n = Math.max(1, Math.round(w / 1.4));
        for (var i = 0; i < n; i++) { var x = -w / 2 + (i + 0.5) * w / n; if (i) box(g, 0.03, h - 0.55, 0.03, 0xcfcfca, -w / 2 + i * w / n, 0.38, d / 2 - 0.07); box(g, 0.5, 0.05, 0.08, 0xa9adb1, x, h - 0.75, d / 2 - 0.02); shaker(g, x, 0.42, w / n - 0.07, h - 1.52, d / 2 - 0.035); shaker(g, x, h - 1.02, w / n - 0.07, 0.8, d / 2 - 0.035); }
        box(g, w, 0.03, 0.03, 0xcfcfca, 0, h - 1.05, d / 2 - 0.07);
      }
      if (it.sink) { box(g, 2.0, 0.04, 1.25, 0xd8d2c0, -0.4, h, 0.05); cyl(g, 0.045, 0.045, 0.9, 0xaab3bb, -0.4, h, -d / 2 + 0.25, 8); box(g, 0.07, 0.07, 0.5, 0xaab3bb, -0.4, h + 0.85, -d / 2 + 0.47); ball(g, 0.3, 0xe08a3a, 1.6, h + 0.3, 0); ball(g, 0.3, 0xe0a03a, 1.85, h + 0.3, 0.2); }
    },
    uppers: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2], y = it.y;
      box(g, w, h, d, WHITE, 0, y, 0);
      var n = Math.max(1, Math.round(w / 1.4));
      for (var i = 0; i < n; i++) {
        var x = -w / 2 + (i + 0.5) * w / n;
        if (i) box(g, 0.03, h - 0.1, 0.03, 0xcfcfca, -w / 2 + i * w / n, y + 0.05, d / 2 + 0.01);
        if (it.glass) box(g, w / n - 0.4, h * 0.5, 0.03, 0xbcd3dd, x, y + 0.25, d / 2 + 0.012, { basic: true });
        else { box(g, 0.05, 0.5, 0.08, 0xa9adb1, x + w / n * 0.3, y + 0.25, d / 2 + 0.04); if (h > 3) { shaker(g, x, y + 0.04, w / n - 0.07, h * 0.58 - 0.07, d / 2 + 0.015); shaker(g, x, y + h * 0.58 + 0.04, w / n - 0.07, h * 0.42 - 0.08, d / 2 + 0.015); } else shaker(g, x, y + 0.04, w / n - 0.07, h - 0.08, d / 2 + 0.015); }
      }
      if (h > 3) box(g, w, 0.03, 0.03, 0xcfcfca, 0, y + h * 0.58, d / 2 + 0.01);
    },
    shelves: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2], y = it.y;
      box(g, w, h, 0.06, WHITE, 0, y, -d / 2 + 0.03); box(g, 0.08, h, d, WHITE, -w / 2 + 0.04, y, 0); box(g, 0.08, h, d, WHITE, w / 2 - 0.04, y, 0);
      for (var i = 0; i < 3; i++) box(g, w, 0.08, d, WHITE, 0, y + i * (h / 2 - 0.04), 0);
      [0x2f3a45, 0xe8e2d6, 0xa9473c, 0x5a6238].forEach(function (c, i) { box(g, 0.16, 0.9, 0.7, c, -w / 2 + 0.4 + i * 0.2, y + h / 2 + 0.05, 0); });
      cyl(g, 0.5, 0.25, 0.3, 0x2f2a3a, 0.5, y + 0.08, 0, 16);
    },
    microwave: function (g, it) { var w = it.size[0], d = it.size[1], h = it.size[2]; box(g, w, h, d, STEEL, 0, it.y, 0); box(g, w * 0.62, h * 0.7, 0.03, 0x1f2226, -w * 0.13, it.y + h * 0.15, d / 2 + 0.01); },
    stove: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, h - 0.1, d, STEEL, 0, 0, 0); box(g, w, 0.1, d, BLACK, 0, h - 0.1, 0); box(g, w * 0.72, 1.1, 0.03, 0x1f2226, 0, 0.9, d / 2 + 0.01); box(g, w * 0.8, 0.07, 0.12, 0x8f9499, 0, 2.25, d / 2 + 0.05);
      box(g, w, 0.45, 0.15, STEEL, 0, h, -d / 2 + 0.08);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) { cyl(g, 0.3, 0.3, 0.05, 0x3a3d42, s[0] * w * 0.24, h, s[1] * d * 0.2, 12); });
    },
    tallCabinet: function (g, it) { var w = it.size[0], d = it.size[1], h = it.size[2]; box(g, w, h, d, WHITE, 0, 0, 0); box(g, w, 0.03, 0.03, 0xcfcfca, 0, h * 0.62, d / 2 + 0.01); box(g, 0.05, 0.7, 0.08, 0xa9adb1, w / 2 - 0.3, 3.2, d / 2 + 0.04); box(g, 0.05, 0.5, 0.08, 0xa9adb1, w / 2 - 0.3, h * 0.66, d / 2 + 0.04); },
    fridge: function (g, it) { var w = it.size[0], d = it.size[1], h = it.size[2]; box(g, w, h, d, 0xc2c6ca, 0, 0, 0); box(g, w, 0.04, 0.02, 0x4a4e52, 0, h * 0.68, d / 2 + 0.01); box(g, 0.09, 1.5, 0.14, 0x2f3236, -w / 2 + 0.3, h * 0.36, d / 2 + 0.07); box(g, 0.09, 0.9, 0.14, 0x2f3236, -w / 2 + 0.3, h * 0.72, d / 2 + 0.07); },
    credenza: function (g, it) {
      var w = it.size[0], d = it.size[1], h = it.size[2];
      box(g, w, h - 0.4, d, it.color, 0, 0.4, 0); box(g, w - 0.6, 0.4, d - 0.5, it.color, 0, 0, 0);
      if (it.lamp) { cyl(g, 0.15, 0.22, 1.0, 0xb9a070, -w / 2 + 0.8, h, 0, 10); cyl(g, 0.5, 0.5, 0.8, it.lamp, -w / 2 + 0.8, h + 1.0, 0, 16, { basic: true }); }
      box(g, 1.1, 0.12, 0.8, 0x3a3f45, 0.6, h, 0);
    },
    outdoorSeat: function (g, it) {
      var w = it.size[0], d = it.size[1], wk = 0x8f8676, cu = 0xe6e3dc;
      box(g, w, 0.55, d, wk, 0, 0.75, 0); box(g, w, 1.3, 0.35, wk, 0, 1.3, -d / 2 + 0.18); box(g, 0.35, 0.8, d, wk, -w / 2 + 0.18, 1.3, 0); box(g, 0.35, 0.8, d, wk, w / 2 - 0.18, 1.3, 0);
      box(g, w - 0.8, 0.35, d - 0.5, cu, 0, 1.3, 0.1); var b = box(g, w - 0.8, 1.0, 0.35, cu, 0, 1.55, -d / 2 + 0.55); b.rotation.x = -0.2; legs(g, w, d, 0.75, 0x9a6a44, 0.12);
    },
    sideTable: function (g, it) { var r = it.size[0] / 2, h = it.size[1]; cyl(g, r, r, 0.12, it.color, 0, h - 0.12, 0, 18); cyl(g, r * 0.35, r * 0.55, h - 0.24, it.color, 0, 0.12, 0, 12); cyl(g, r * 0.8, r * 0.8, 0.12, it.color, 0, 0, 0, 18); },
    planter: function (g, it) { var s = it.size; box(g, s[0], s[2], s[1], 0x2b2b2d, 0, 0, 0); for (var i = 0; i < 4; i++) ball(g, 0.5, i % 2 ? 0xc8553d : 0x4f7a45, -s[0] / 2 + 0.4 + i * (s[0] - 0.8) / 3, s[2] + 0.3, 0); },
    tree: function (g, it) {
      var hgt = it.size; cyl(g, 0.45, 0.7, hgt * 0.5, 0x6b5642, 0, 0, 0, 10);
      var r = rnd(Math.round(hgt * 7));
      for (var i = 0; i < 16; i++) ball(g, hgt * (0.12 + r() * 0.1), [0x5f8f4e, 0x4d7a42, 0x6c9a55, 0x426b3a][i % 4], (r() - 0.5) * hgt * 0.5, hgt * (0.5 + r() * 0.42), (r() - 0.5) * hgt * 0.5).material = texMat('noise', [0x5f8f4e, 0x4d7a42, 0x6c9a55, 0x426b3a][i % 4], 1);
    },
    shrub: function (g, it) { var s = it.size, r = rnd(9); for (var i = 0; i < 7; i++) ball(g, s[2] * (0.4 + r() * 0.3), i % 2 ? 0x4f7a45 : 0x6a9a52, (r() - 0.5) * s[0], s[2] * 0.4, (r() - 0.5) * s[1]); },
    boxItem: function (g, it) { box(g, it.size[0], it.size[2], it.size[1], it.color, 0, 0, 0); cyl(g, 0.3, 0.3, 2, 0xb9bcc0, 0, it.size[2], 0, 10); },
    cylinderItem: function (g, it) { cyl(g, it.size[0] / 2, it.size[0] / 2, it.size[1], it.color, 0, 0.2, 0, 18); cyl(g, 0.08, 0.08, 1.6, 0xb87333, 0.3, it.size[1], 0, 6); }
  };

  function shaker(g, cx, y, w, h, z) {
    var s = 0.17, p = 0.03;
    box(g, w, s, p, WHITE, cx, y, z); box(g, w, s, p, WHITE, cx, y + h - s, z); box(g, s, h - 2 * s, p, WHITE, cx - w / 2 + s / 2, y + s, z); box(g, s, h - 2 * s, p, WHITE, cx + w / 2 - s / 2, y + s, z);
  }
  F.backsplash = function (g, it) {
    var b = lit(new T.Mesh(worldUV(new T.BoxGeometry(it.size[0], it.size[1], 0.04), it.size[0], it.size[1], 0.04), photoMat('backsplash')));
    b.position.set(0, it.size[1] / 2, 0.02); b.castShadow = false; g.add(b);
  };
  /* soft furnishings, rebuilt with rounded forms and fabric detail */
  F.rug = function (g, it) {
    var s = it.size, m = new T.MeshStandardMaterial({ map: rugTex(it), roughness: 1 }); m.envMapIntensity = 0.4;
    var r = new T.Mesh(new T.BoxGeometry(s[0], 0.05, s[1]), m); r.receiveShadow = true; r.position.y = 0.035; g.add(r);
  };
  F.sofa = function (g, it) {
    var w = it.size[0], d = it.size[1], c = it.color, arms = it.arms !== 'none', aw = arms ? 0.75 : 0;
    var n = Math.max(2, Math.round((w - 2 * aw) / 2.6)), sw = (w - 2 * aw) / n;
    rbox(g, w, 0.7, d, c, 0, 0.3, 0, 0.1); rbox(g, w, 1.7, 0.75, c, 0, 0.9, -d / 2 + 0.38, 0.2);
    if (arms) [-1, 1].forEach(function (s) { rbox(g, 0.75, 1.15, d, c, s * (w / 2 - 0.375), 0.9, 0, 0.22); });
    for (var i = 0; i < n; i++) {
      var x = -w / 2 + aw + sw * (i + 0.5);
      rbox(g, sw - 0.04, 0.48, d - 0.85, c, x, 0.98, 0.36, 0.16);
      var b = rbox(g, sw - 0.06, 1.1, 0.5, c, x, 1.42, -d / 2 + 0.98, 0.2); b.rotation.x = -0.16;
    }
    (it.pillows || []).forEach(function (pc, i, a) {
      var x = -w / 2 + aw + 0.8 + (w - 2 * aw - 1.6) * (a.length > 1 ? i / (a.length - 1) : 0.5);
      var p = rbox(g, 1.25, 1.15, 0.42, pc, x, 1.5, -d / 2 + 1.45, 0.18); p.rotation.x = -0.32; p.rotation.z = (i % 2 ? 0.08 : -0.06);
    });
    legs(g, w - 0.3, d - 0.3, 0.32, 0x4a3a2c, 0.14);
  };
  F.armchair = function (g, it) {
    var r = it.size / 2, c = it.color;
    cyl(g, r * 0.8, r * 0.8, 0.16, 0x7a5a3c, 0, 0, 0, 32);
    var seat = lit(new T.Mesh(new T.CylinderGeometry(r * 0.9, r * 0.86, 1.15, 36), fabric(c))); seat.position.y = 0.72; g.add(seat);
    var sh = new T.Shape(); sh.absarc(0, 0, r, -40 * deg, 220 * deg, false); sh.absarc(0, 0, r - 0.6, 220 * deg, -40 * deg, true);
    var geo = new T.ExtrudeGeometry(sh, { depth: 1.2, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.17, bevelSegments: 4, curveSegments: 28 });
    geo.rotateX(-Math.PI / 2); var back = lit(new T.Mesh(geo, fabric(c))); back.position.y = 1.0; g.add(back);
    if (it.pillow) { var p = rbox(g, 1.2, 0.85, 0.36, it.pillow, 0, 1.4, -r + 1.0, 0.15); p.rotation.x = -0.3; }
  };
  F.bed = function (g, it) {
    var w = it.size[0], l = it.size[1];
    box(g, w, 0.5, l, it.frame, 0, 0.4, 0); legs(g, w, l, 0.4, it.frame, 0.2);
    rbox(g, w - 0.1, 0.8, l - 0.15, 0xffffff, 0, 0.9, 0, 0.18);
    rbox(g, w + 0.25, 0.86, l * 0.68, it.pattern ? patternTex(it.pattern, it.duvet, it.accent || 0xffffff) : it.duvet, 0, 0.9, l * 0.16 + 0.05, 0.2);
    rbox(g, w + 0.27, 0.88, l * 0.1, 0xffffff, 0, 0.9, -l * 0.21, 0.12);
    rbox(g, w + 0.25, 3.7, 0.3, it.headboard, 0, 0, -l / 2 - 0.14, 0.1);
    var n = w > 4 ? 2 : 1;
    for (var i = 0; i < n; i++) {
      var x = n === 2 ? (i ? w / 4 : -w / 4) : 0, pw = n === 2 ? w / 2 - 0.35 : w - 0.8;
      rbox(g, pw, 0.45, 1.25, 0xffffff, x, 1.68, -l / 2 + 0.85, 0.2);
      var p = rbox(g, Math.min(pw, 1.6), 1.1, 0.42, it.pillows, x, 1.72, -l / 2 + 1.75, 0.18); p.rotation.x = -0.32;
    }
  };
  F.chair = function (g, it) {
    var c = it.color, lc = it.legs || 0x5a3a26;
    rbox(g, 1.5, 0.3, 1.45, c, 0, 1.25, 0, 0.1); var b = rbox(g, 1.5, 1.3, 0.28, c, 0, 1.5, -0.62, 0.1); b.rotation.x = -0.06; legs(g, 1.5, 1.45, 1.3, lc, 0.13);
  };
  F.outdoorSeat = function (g, it) {
    var w = it.size[0], d = it.size[1], wk = texMat('vplank', 0x8f8676, 0.9), cu = 0xe6e3dc;
    box(g, w, 0.55, d, wk, 0, 0.75, 0); box(g, w, 1.3, 0.35, wk, 0, 1.3, -d / 2 + 0.18); box(g, 0.35, 0.8, d, wk, -w / 2 + 0.18, 1.3, 0); box(g, 0.35, 0.8, d, wk, w / 2 - 0.18, 1.3, 0);
    rbox(g, w - 0.8, 0.4, d - 0.5, cu, 0, 1.3, 0.1, 0.15); var b = rbox(g, w - 0.8, 1.0, 0.38, cu, 0, 1.55, -d / 2 + 0.6, 0.15); b.rotation.x = -0.2; legs(g, w, d, 0.75, 0x9a6a44, 0.12);
  };
  F.plant = function (g, it) {
    var h = it.size; cyl(g, 0.65, 0.5, 0.95, 0xb48d5c, 0, 0, 0, 20).material = texMat('hplank', 0xb48d5c, 1);
    cyl(g, 0.05, 0.05, h * 0.6, 0x5a4a32, 0, 0.9, 0, 6);
    var r = rnd(Math.round(it.at[0] * 31 + it.at[1] * 17));
    for (var i = 0; i < 16; i++) { var b = ball(g, 0.3 + r() * 0.26, [0x4f7a45, 0x3d6639, 0x5c8a4c][i % 3], (r() - 0.5) * 1.3, 1.25 + r() * (h - 1.5), (r() - 0.5) * 1.3); b.scale.set(1, 0.55 + r() * 0.3, 1); b.rotation.set(r(), r(), r()); }
  };
  F.art = function (g, it) {
    var w = it.size[0], h = it.size[1];
    box(g, w + 0.12, h + 0.12, 0.07, it.frame || 0xfbfaf7, 0, -h / 2 - 0.06, 0.035);
    var pm = new T.MeshStandardMaterial({ map: it.img ? imgTex(it.img) : artTex(it.palette || [0xcccccc], Math.round(it.at[0] * 13 + it.at[1] * 7 + 5)), roughness: 0.5 }); pm.envMapIntensity = 0.5;
    var m = new T.Mesh(new T.PlaneGeometry(w, h), pm); m.position.set(0, 0, 0.076); m.receiveShadow = true; g.add(m);
  };
  /* ───────── products added from a store link ─────────
     Items in HOUSE.myFurniture with type 'product' are drawn from their category and real size:
     size = [width, depth, height] in feet, color = main colour, accent = legs/frame/second colour,
     elev = height of the item's base above the floor (wall art: its centre), image = product photo (art, rugs). */
  var imgCache = {};
  function productTex(url) { if (!imgCache[url]) { imgCache[url] = imgTex(url); imgCache[url].wrapS = imgCache[url].wrapT = T.ClampToEdgeWrapping; } return imgCache[url]; }
  function taper(g, x, z, h, c, t) { cyl(g, t * 0.5, t * 0.32, h, c, x, 0, z, 8); }
  function sofaShape(g, w, d, h, c, a, armsOn, seats) {
    var aw = armsOn ? Math.min(0.75, w * 0.12) : 0, seatH = Math.min(1.55, h * 0.58), backT = Math.min(0.8, d * 0.26), legH = Math.min(0.35, h * 0.13);
    rbox(g, w, seatH - legH - 0.4, d, c, 0, legH, 0, 0.1);
    rbox(g, w, h - legH, backT, c, 0, legH, -d / 2 + backT / 2, 0.18);
    if (armsOn) [-1, 1].forEach(function (s) { rbox(g, aw, Math.max(0.6, h * 0.66 - legH), d, c, s * (w / 2 - aw / 2), legH, 0, 0.18); });
    var n = seats || Math.max(1, Math.round((w - 2 * aw) / 2.6)), sw = (w - 2 * aw) / n;
    for (var i = 0; i < n; i++) rbox(g, sw - 0.04, 0.42, d - backT - 0.05, c, -w / 2 + aw + sw * (i + 0.5), seatH - 0.42, backT / 2, 0.15);
    legs(g, w - 0.3, d - 0.3, legH, a, 0.12);
  }
  function tableShape(g, w, d, h, c, a, round) {
    var top = Math.min(0.14, h * 0.08);
    if (round) { cyl(g, w / 2, w / 2, top, c, 0, h - top, 0, 40); cyl(g, w * 0.08, w * 0.16, h - top, a, 0, 0, 0, 16); cyl(g, w * 0.22, w * 0.24, 0.08, a, 0, 0, 0, 24); }
    else { box(g, w, top, d, c, 0, h - top, 0); legs(g, w - 0.08, d - 0.08, h - top, a, Math.min(0.16, w * 0.06)); }
  }
  function caseShape(g, w, d, h, c, a, rows, cols, open) {
    var legH = h > 3.5 ? 0.15 : 0.35, body = h - legH;
    box(g, w, body, d, c, 0, legH, 0);
    if (open) for (var r = 1; r < rows; r++) box(g, w - 0.12, 0.05, 0.02, 0x2a2622, 0, legH + body * r / rows, d / 2 - 0.02, { basic: true });
    else for (var i = 0; i < rows; i++) for (var j = 0; j < cols; j++) {
      var fw = w / cols - 0.06, fh = body / rows - 0.06, fx = -w / 2 + (j + 0.5) * w / cols, fy = legH + (i + 0.5) * body / rows;
      box(g, fw, fh, 0.03, c, fx, fy - fh / 2, d / 2 + 0.005);
      box(g, Math.min(0.5, fw * 0.3), 0.05, 0.06, a, fx, fy + (cols > 1 && rows === 1 ? 0 : fh * 0.25), d / 2 + 0.04);
    }
    legs(g, w - 0.1, d - 0.1, legH, a, 0.1);
  }
  var P = {
    sofa: function (g, it, w, d, h, c, a) { sofaShape(g, w, d, h, c, a, it.arms !== false); },
    sectional: function (g, it, w, d, h, c, a) {
      var rd = Math.min(d, 3.3); sofaShape(g, w, rd, h, c, a, true);
      var cw = Math.min(rd, w * 0.4), cg = new T.Group(); cg.position.set(it.flip ? -w / 2 + cw / 2 : w / 2 - cw / 2, 0, rd / 2 + (d - rd) / 2 - 0.02); g.add(cg);
      rbox(cg, cw, 1.0, d - rd + 0.02, c, 0, 0.3, 0, 0.12); rbox(cg, cw - 0.1, 0.42, d - rd, c, 0, 1.1, 0, 0.15);
    },
    armchair: function (g, it, w, d, h, c, a) { sofaShape(g, w, d, h, c, a, true, 1); },
    chair: function (g, it, w, d, h, c, a) {
      var sh = Math.min(1.55, h * 0.55);
      rbox(g, w, 0.22, d, c, 0, sh - 0.22, 0, 0.08); var b = rbox(g, w, h - sh, 0.18, c, 0, sh, -d / 2 + 0.09, 0.07); b.rotation.x = -0.08;
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) { taper(g, s[0] * (w / 2 - 0.1), s[1] * (d / 2 - 0.1), sh - 0.22, a, 0.12); });
    },
    stool: function (g, it, w, d, h, c, a) { cyl(g, w / 2, w / 2, 0.14, c, 0, h - 0.14, 0, 28); [0, 1, 2, 3].forEach(function (i) { var an = i * Math.PI / 2 + 0.78; taper(g, Math.cos(an) * w * 0.32, Math.sin(an) * w * 0.32, h - 0.14, a, 0.1); }); cyl(g, w * 0.34, w * 0.34, 0.04, a, 0, h * 0.3, 0, 24); },
    ottoman: function (g, it, w, d, h, c, a) { if (it.round || Math.abs(w - d) < 0.05) { var m = lit(new T.Mesh(new T.CylinderGeometry(w / 2, w / 2, h, 36), fabric(c))); m.position.y = h / 2; g.add(m); } else { rbox(g, w, h - 0.25, d, c, 0, 0.25, 0, 0.15); legs(g, w - 0.2, d - 0.2, 0.25, a, 0.1); } },
    bench: function (g, it, w, d, h, c, a) { box(g, w, 0.16, d, c, 0, h - 0.16, 0); legs(g, w - 0.1, d - 0.1, h - 0.16, a, 0.14); },
    coffeeTable: function (g, it, w, d, h, c, a) { tableShape(g, w, d, h, c, a, it.round); if (!it.round) box(g, w - 0.3, 0.08, d - 0.3, c, 0, h * 0.25, 0); },
    sideTable: function (g, it, w, d, h, c, a) { tableShape(g, w, d, h, c, a, it.round !== false && Math.abs(w - d) < 0.1); },
    diningTable: function (g, it, w, d, h, c, a) { tableShape(g, w, d, h, c, a, it.round); },
    desk: function (g, it, w, d, h, c, a) { tableShape(g, w, d, h, c, a); box(g, Math.min(1.6, w * 0.4), 0.45, d - 0.15, c, w / 2 - Math.min(1.6, w * 0.4) / 2 - 0.05, h - 0.6, 0); },
    console: function (g, it, w, d, h, c, a) { tableShape(g, w, d, h, c, a); box(g, w - 0.2, 0.08, d - 0.1, c, 0, 0.6, 0); },
    bed: function (g, it, w, d, h, c, a) {
      var frameH = 1.0, bed = it.bedding || 0xf3f1ec;
      box(g, w, frameH - 0.3, d, c, 0, 0.3, 0); legs(g, w - 0.2, d - 0.2, 0.3, a, 0.16);
      rbox(g, w - 0.15, 0.8, d - 0.25, 0xffffff, 0, frameH - 0.05, 0.05, 0.18);
      rbox(g, w + 0.1, 0.84, d * 0.7, bed, 0, frameH, d * 0.15 + 0.05, 0.2);
      rbox(g, w, Math.max(2.5, h), 0.3, c, 0, 0, -d / 2 + 0.15, 0.08);
      var n = w > 4 ? 2 : 1;
      for (var i = 0; i < n; i++) { var x = n === 2 ? (i ? w / 4 : -w / 4) : 0, p = rbox(g, n === 2 ? w / 2 - 0.4 : w - 0.8, 0.5, 1.2, 0xffffff, x, frameH + 0.7, -d / 2 + 0.95, 0.2); p.rotation.x = -0.25; }
    },
    nightstand: function (g, it, w, d, h, c, a) { caseShape(g, w, d, h, c, a, 2, 1); },
    dresser: function (g, it, w, d, h, c, a) { caseShape(g, w, d, h, c, a, Math.max(2, Math.round(h / 1.1)), w > 3.5 ? 2 : 1); },
    sideboard: function (g, it, w, d, h, c, a) { caseShape(g, w, d, h, c, a, 1, Math.max(2, Math.round(w / 1.8))); },
    bookcase: function (g, it, w, d, h, c, a) {
      var t = 0.07; box(g, t, h, d, c, -w / 2 + t / 2, 0, 0); box(g, t, h, d, c, w / 2 - t / 2, 0, 0); box(g, w, t, d, c, 0, h - t, 0); box(g, w, 0.03, 0.03, c, 0, 0, -d / 2);
      var n = Math.max(2, Math.round(h / 1.2)), r = rnd(Math.round(w * 100 + h * 7));
      for (var i = 0; i < n; i++) { var y = i * (h - t) / n; box(g, w - 2 * t, t, d - 0.05, c, 0, y, 0); var x = -w / 2 + t + 0.05; while (x < w / 2 - 0.4 && r() < 0.93) { var bw = 0.08 + r() * 0.12, bh = Math.min((h - t) / n - 0.15, 0.6 + r() * 0.35); box(g, bw, bh, d * 0.75, [0x6b4a3a, 0xd8cdb8, 0x3d4a5c, 0x9a3b2f, 0xe6e1d4][Math.floor(r() * 5)], x + bw / 2, y + t, 0); x += bw + 0.01; } }
    },
    tv: function (g, it, w, d, h, c) { box(g, w, h, 0.12, 0x111214, 0, it.elev ? 0 : 0.6, 0); if (!it.elev) { box(g, w * 0.3, 0.05, 0.7, 0x222326, 0, 0, 0); box(g, 0.2, 0.6, 0.1, 0x222326, 0, 0, -0.05); } },
    floorLamp: function (g, it, w, d, h, c, a) { var sr = Math.min(w, 1.6) / 2; cyl(g, sr * 0.7, sr * 0.75, 0.07, a, 0, 0, 0, 24); cyl(g, 0.04, 0.04, h - 1.0, a, 0, 0.07, 0, 8); cyl(g, sr * 0.7, sr, 1.0, c, 0, h - 1.0, 0, 28, { basic: true }); },
    tableLamp: function (g, it, w, d, h, c, a) { var sr = Math.min(w, 1.6) / 2; cyl(g, sr * 0.35, sr * 0.5, h * 0.5, a, 0, 0, 0, 24); cyl(g, sr * 0.65, sr, h * 0.45, c, 0, h * 0.55, 0, 28, { basic: true }); },
    pendant: function (g, it, w, d, h, c, a, L) {
      var ceil = (L && L.h) || 8, hang = it.hang !== undefined ? it.hang : Math.max(0.8, ceil - 6.8 - h), y = ceil - hang - h;
      cyl(g, 0.012, 0.012, hang, 0x2a2a2a, 0, y + h, 0, 6); cyl(g, 0.22, 0.22, 0.05, a, 0, ceil - 0.05, 0, 16);
      if (w > d * 2) { rbox(g, w, h, d, c, 0, y, 0, Math.min(0.15, d / 3)).material = new T.MeshStandardMaterial({ color: lin(c), roughness: 1, emissive: lin(0xffdfa8), emissiveIntensity: 0.3 }); }
      else { var m = new T.Mesh(new T.CylinderGeometry(w * 0.32, w / 2, h, 40, 1, true), new T.MeshStandardMaterial({ color: lin(c), roughness: 0.8, side: T.DoubleSide, emissive: lin(0xffdfa8), emissiveIntensity: 0.25 })); m.position.y = y + h / 2; g.add(m); ball(g, Math.min(w, h) * 0.18, 0xfff6e0, 0, y + h * 0.35, 0, { basic: true }); }
    },
    wallLight: function (g, it, w, d, h, c, a) { var y = it.elev || 5.5; box(g, 0.3, 0.5, 0.06, a, 0, y - 0.25, 0.03); cyl(g, w * 0.3, w / 2, h, c, 0, y - h / 2, d / 2, 24, { basic: true }); },
    art: function (g, it, w, d, h, c) {
      var y = it.elev || 5; box(g, w, h, Math.max(0.05, d), it.accent !== undefined ? it.accent : 0x1b1b1d, 0, y - h / 2, Math.max(0.05, d) / 2);
      var pm = new T.MeshStandardMaterial({ map: it.image ? productTex(it.image) : artTex([c, 0xeeeeee, 0x333333], Math.round(w * 97)), roughness: 0.6 }), m = new T.Mesh(new T.PlaneGeometry(w - 0.14, h - 0.14), pm);
      m.position.set(0, y, Math.max(0.05, d) + 0.002); m.receiveShadow = true; g.add(m);
    },
    mirror: function (g, it, w, d, h, c, a) {
      var y = it.elev || (h > 5 ? h / 2 + 0.05 : 5), round = it.round || Math.abs(w - h) < 0.1;
      if (round) { var f = cyl(g, w / 2, w / 2, 0.06, a, 0, 0, 0, 48); f.rotation.x = Math.PI / 2; f.position.set(0, y, 0.03); var gl = cyl(g, w / 2 - 0.08, w / 2 - 0.08, 0.02, 0xd4dee4, 0, 0, 0, 48, { basic: true }); gl.rotation.x = Math.PI / 2; gl.position.set(0, y, 0.07); }
      else { box(g, w, h, 0.06, a, 0, y - h / 2, 0.03); box(g, w - 0.16, h - 0.16, 0.02, 0xd4dee4, 0, y - h / 2 + 0.08, 0.07, { basic: true }); }
    },
    rug: function (g, it, w, d, h, c, a) {
      var m = new T.Mesh(new T.BoxGeometry(w, 0.04, d), it.image ? new T.MeshStandardMaterial({ map: productTex(it.image), roughness: 1 }) : new T.MeshStandardMaterial({ map: rugTex({ size: [w, d], color: c, border: a, style: it.pattern || 'persian' }), roughness: 1 }));
      m.position.y = 0.02; m.receiveShadow = true; g.add(m);
    },
    plant: function (g, it, w, d, h, c, a) {
      var pr = Math.min(w, d) * 0.3, ph = Math.min(1.2, h * 0.25); cyl(g, pr, pr * 0.8, ph, a, 0, 0, 0, 20);
      var r = rnd(Math.round(w * 50 + h * 30));
      for (var i = 0; i < 14; i++) { var b = ball(g, Math.max(0.15, w * 0.16) * (0.7 + r() * 0.6), [0x4f7a45, 0x3d6639, 0x5c8a4c][i % 3], (r() - 0.5) * w * 0.7, ph + 0.2 + r() * (h - ph - 0.4), (r() - 0.5) * d * 0.7); b.scale.set(1, 0.6 + r() * 0.5, 1); }
    },
    curtains: function (g, it, w, d, h, c, a) { box(g, w + 0.4, 0.06, 0.06, a, 0, h + (it.elev || 0) - 0.1, 0.25); for (var i = 0; i < 2; i++) { var m = new T.Mesh(new T.BoxGeometry(w * 0.28, h, 0.12), fabric(c)); m.position.set((i ? 1 : -1) * (w / 2 - w * 0.12), (it.elev || 0) + h / 2 - 0.15, 0.25); lit(m); g.add(m); } },
    appliance: function (g, it, w, d, h, c, a) { box(g, w, h, d, c, 0, 0, 0); box(g, w - 0.1, 0.04, 0.03, a, 0, h * 0.7, d / 2 + 0.01); box(g, 0.06, h * 0.25, 0.08, a, w / 2 - 0.2, h * 0.4, d / 2 + 0.04); },
    decor: function (g, it, w, d, h, c) { if (Math.abs(w - d) < 0.1) cyl(g, w * 0.4, w / 2, h, c, 0, it.elev || 0, 0, 24); else rbox(g, w, h, d, c, 0, it.elev || 0, 0, Math.min(0.08, h / 3, w / 3)); }
  };
  P.chandelier = P.pendant; P.storage = P.sideboard; P.media = P.sideboard; P.cabinet = P.sideboard; P.loveseat = P.sofa; P.barStool = P.stool; P.shelf = P.bookcase; P.lighting = P.tableLamp;
  var ELEV_INSIDE = { art: 1, mirror: 1, wallLight: 1, curtains: 1, decor: 1 };
  var PRODUCT_FLAT = { rug: 1, art: 1, mirror: 1, pendant: 1, chandelier: 1, wallLight: 1, curtains: 1 };
  F.product = function (g, it, L) {
    var s = it.size || [2, 2, 2], fn = P[it.category] || P.decor, c = it.color !== undefined ? it.color : 0xb8b2a8, a = it.accent !== undefined ? it.accent : 0x3a2e26;
    var sub = new T.Group(); fn(sub, it, Math.max(0.1, s[0]), Math.max(0.05, s[1]), Math.max(0.03, s[2]), c, a, L); g.add(sub);
    if (it.elev && !ELEV_INSIDE[it.category]) sub.position.y = it.elev;   // e.g. a table lamp standing on a nightstand
  };
  var WALL_MOUNTED = { art: 1, mirror: 1, hooks: 1, backsplash: 1 };
  var NOT_SOLID = { backsplash: 1, rug: 1, art: 1, mirror: 1, hooks: 1, pendant: 1, scallopPendant: 1, uppers: 1, microwave: 1, shelves: 1, wallSink: 1 }, furnRects = [];
  function buildFurniture(it, g, L, yBase) {
    var fn = F[it.type]; if (!fn) return;
    var fg = new T.Group();
    fn(fg, it, L);
    fg.position.set(it.at[0], yBase + (WALL_MOUNTED[it.type] ? it.y : 0), -it.at[1]);
    fg.rotation.y = (typeof it.face === 'number' ? it.face : FACE[it.face] || 0) * deg;
    fg.userData.label = it.name; fg.userData.item = it; pickables.push(fg);
    g.add(fg);
    if (!L.site && !NOT_SOLID[it.type] && !(it.type === 'product' && PRODUCT_FLAT[it.category])) {
      fg.updateMatrixWorld(true); var bb = new T.Box3().setFromObject(fg);
      if (bb.max.y - bb.min.y > 0.9) furnRects.push({ x0: bb.min.x + 0.12, x1: bb.max.x - 0.12, d0: -bb.max.z + 0.12, d1: -bb.min.z - 0.12, y0: bb.min.y, y1: bb.max.y, g: g });
    }
  }

  /* ───────── build everything ───────── */
  H.levels.forEach(function (L) {
    mapData[L.id] = { polys: [], segs: [] };
    var g = new T.Group(), fg = new T.Group(), xg = new T.Group(), mg = new T.Group(); scene.add(g); g.add(fg); g.add(xg); g.add(mg); mg.visible = false;
    groups[L.id] = g; furnGroups.push(fg); fixedGroups.push(xg); mineGroups.push(mg); mineByLevel[L.id] = mg;
    buildFloorPlanes(L, g);
    L.walls.forEach(function (w) { buildWall(L, w, g); });
    (L.slabs || []).forEach(function (s) { buildSlab(s, g, L.y, L.id); });
    (L.rails || []).forEach(function (r) { buildRail(r, g, L.y); });
    L.furniture.forEach(function (it) { buildFurniture(it, BUILT_IN[it.type] ? xg : fg, L, L.y); });
    (H.myFurniture || []).forEach(function (it) { if (it.level === L.id) buildFurniture(it, mg, L, L.y); });
  });
  H.stairs.forEach(function (st) { buildStair(st, st.levels[0] === 'site' ? siteGroup : groups[st.levels[0]]); });
  (function buildSite() {
    var S = H.site, fg = new T.Group(), sxg = new T.Group(); siteGroup.add(fg); siteGroup.add(sxg); furnGroups.push(fg); fixedGroups.push(sxg);
    var g = new T.Shape(); g.moveTo(-140, -160); g.lineTo(160, -160); g.lineTo(160, 200); g.lineTo(-140, 200);
    var hole = new T.Path(); (S.footprint || [[-0.8, -1], [-0.8, 25.1], [3.4, 25.1], [3.4, 41.8], [8.5, 41.8], [8.5, 50.3], [15.2, 50.3], [15.2, -1]]).forEach(function (p, i) { if (i) hole.lineTo(p[0], p[1]); else hole.moveTo(p[0], p[1]); });
    g.holes.push(hole);
    var geo = new T.ShapeGeometry(g); geo.rotateX(-Math.PI / 2);
    var gm = new T.Mesh(geo, texMat('noise', 0x6f9457, 1)); gm.receiveShadow = true; gm.position.y = S.groundY; gm.userData.floorY = S.groundY; siteGroup.add(gm); floorMeshes.push(gm);
    // the lawn does not exist under the house, otherwise it would catch you halfway down the stairs to the lower level
    surfaces.push({ poly: [[-140, -160], [160, -160], [160, 200], [-140, 200]], y: S.groundY, holes: S.footprintRects || [[-0.3, -0.8, 14.9, 41.8], [8.5, 41.8, 15.13, 50.3]] });
    S.slabs.forEach(function (s) { buildSlab(s, siteGroup, 0, 'main'); });
    S.rails.forEach(function (r) { buildRail(r, siteGroup, r.y); });
    S.furniture.forEach(function (it) { buildFurniture(it, BUILT_IN[it.type] ? sxg : fg, { site: true, h: 9 }, it.y !== undefined ? it.y : S.groundY); });
  })();

  /* ───────── walking: ground height and collisions ───────── */
  function surfaceY(s, x, d) {
    if (!s.ramp) return s.y;
    var r = s.ramp, k = (d - r.d0) / (r.d1 - r.d0); k = Math.max(0, Math.min(1, k));
    return r.y0 + (r.y1 - r.y0) * k;
  }
  function groundAt(x, d, feet) {
    var best = null;
    for (var i = 0; i < surfaces.length; i++) {
      var s = surfaces[i]; if (!inPoly(x, d, s.poly)) continue;
      if (s.holes && s.holes.some(function (h) { return x > h[0] && x < h[2] && d > h[1] && d < h[3]; })) continue;
      var y = surfaceY(s, x, d);
      if (y <= feet + 1.3 && (best === null || y > best)) best = y;
    }
    return best;
  }
  function collide(p, feet) {
    for (var it = 0; it < 3; it++) for (var i = 0; i < colliders.length; i++) {
      var c = colliders[i]; if (c.y1 < feet + 0.9 || c.y0 > feet + 5.2) continue;
      var vx = c.bx - c.ax, vd = c.bd - c.ad, l2 = vx * vx + vd * vd || 1e-6;
      var t = ((p.x - c.ax) * vx + (p.d - c.ad) * vd) / l2; t = Math.max(0, Math.min(1, t));
      var qx = c.ax + vx * t, qd = c.ad + vd * t, dx = p.x - qx, dd = p.d - qd, dist = Math.hypot(dx, dd), min = RADIUS + c.t / 2;
      if (dist < min) { if (dist < 1e-5) { dx = -vd; dd = vx; dist = Math.hypot(dx, dd); } p.x = qx + dx / dist * min; p.d = qd + dd / dist * min; }
    }
    if (!game) return;
    for (var k = 0; k < furnRects.length; k++) {
      var r = furnRects[k]; if (r.y1 < feet + 0.9 || r.y0 > feet + 5.2 || !r.g.visible) continue;
      var near = p.x > r.x0 - RADIUS && p.x < r.x1 + RADIUS && p.d > r.d0 - RADIUS && p.d < r.d1 + RADIUS;
      if (r.skip) { if (!near) r.skip = false; continue; }
      if (!near) continue;
      var cx = Math.max(r.x0, Math.min(r.x1, p.x)), cd = Math.max(r.d0, Math.min(r.d1, p.d)), ex = p.x - cx, ed = p.d - cd, el = Math.hypot(ex, ed);
      if (el > 1e-5) { if (el < RADIUS) { p.x = cx + ex / el * RADIUS; p.d = cd + ed / el * RADIUS; } }
      else { var pen = [p.x - r.x0, r.x1 - p.x, p.d - r.d0, r.d1 - p.d], mi = pen.indexOf(Math.min.apply(null, pen)); if (mi === 0) p.x = r.x0 - RADIUS; else if (mi === 1) p.x = r.x1 + RADIUS; else if (mi === 2) p.d = r.d0 - RADIUS; else p.d = r.d1 + RADIUS; }
    }
  }
  // furniture the viewer is standing inside (after a jump to a room) stays passable until they step out of it
  function freeSpot() { furnRects.forEach(function (r) { r.skip = me.x > r.x0 - RADIUS && me.x < r.x1 + RADIUS && me.d > r.d0 - RADIUS && me.d < r.d1 + RADIUS; }); }

  /* ───────── state ───────── */
  var mode = 'walk', game = false, locked = false;
  var me = { x: 12.6, d: 2.6, feet: 0, yaw: -20 * deg, pitch: -0.04 };
  var orbit = { tx: 7, ty: 2, td: 22, dist: 82, az: -0.75, pol: 0.95 };
  var showUpTo = 3;     // dollhouse: 0 lower, 1 main, 2 second, 3 whole house
  var keys = {}, pad = { f: 0, t: 0 };
  var levelIds = H.levels.map(function (L) { return L.id; });

  var CLASSIC = ['lower', 'main', 'second'].every(function (id) { return levelIds.indexOf(id) >= 0; });
  var byY = H.levels.slice().sort(function (a, b) { return a.y - b.y; });
  function levelOfFeet(f) {
    if (CLASSIC) return f < -5.8 ? 'lower' : f < 5 ? 'main' : 'second';
    var id = byY[0].id;   // scanned homes: the highest floor at or a little below the feet
    for (var i = 1; i < byY.length; i++) if (f >= byY[i].y - 0.35 * (byY[i].y - byY[i - 1].y)) id = byY[i].id;
    return id;
  }
  function goTo(x, d, y, yawDeg) {
    var gy = groundAt(x, d, y + 0.6); if (gy === null) return false;
    me.x = x; me.d = d; me.feet = gy; if (yawDeg !== undefined) { me.yaw = yawDeg * deg; me.pitch = -0.05; }
    freeSpot();
    return true;
  }
  function applyVisibility() {
    var walk = mode === 'walk';
    levelIds.forEach(function (id, i) { groups[id].visible = walk || i <= showUpTo; });
    roofGroup.visible = walk || showUpTo >= 3;
    scene.traverse(function (o) { if (o.userData.ceiling) o.visible = walk; });
    setLights(walk ? levelOfFeet(me.feet) : levelIds[Math.min(showUpTo, levelIds.length - 1)]);
    needShadow = true; wantProbe = true;
  }
  var litLevel = '';

  /* ───────── pre-rendered lighting ─────────
     Every lit surface gets a second set of texture coordinates into one shared light atlas. Blender ray-traces the light that
     lands on each surface into light/lightmap.jpg (see bake-lighting.py); with it loaded, walk mode shows that light instead of
     the live lamps. The layout below is deterministic, so the same code lays out the atlas for the bake and for viewing. */
  var LM = { size: 4096, gain: 3.6, on: false, tex: null, texs: {}, mats: [], want: true };
  function buildLightmapUVs() {
    scene.updateMatrixWorld(true);
    var list = [], seen = {};
    scene.traverse(function (o) {
      if (!o.isMesh || o === sky) return;
      var ms = Array.isArray(o.material) ? o.material : [o.material];
      if (ms.some(function (m) { return !m.isMeshStandardMaterial || m.transparent; })) return;
      ms.forEach(function (m) { if (!seen[m.uuid]) { seen[m.uuid] = 1; LM.mats.push(m); } });
      list.push(o);
    });
    var charts = [], sc = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    list.forEach(function (o) {
      var g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); o.geometry = g;
      g.computeBoundingBox(); sc.setFromMatrixScale(o.matrixWorld);
      var bb = g.boundingBox, mn = [bb.min.x, bb.min.y, bb.min.z], dim = [bb.max.x - mn[0], bb.max.y - mn[1], bb.max.z - mn[2]];
      var wd = [dim[0] * sc.x, dim[1] * sc.y, dim[2] * sc.z], pos = g.attributes.position, mine = {};
      g.setAttribute('uv2', new T.BufferAttribute(new Float32Array(pos.count * 2), 2));
      for (var t = 0; t < pos.count; t += 3) {
        a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
        b.sub(a); c.sub(a); b.cross(c);
        var n = [Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)], k = n[0] >= n[1] && n[0] >= n[2] ? 0 : n[1] >= n[2] ? 1 : 2;
        var key = k * 2 + ((k === 0 ? b.x : k === 1 ? b.y : b.z) < 0 ? 1 : 0);
        if (!mine[key]) { mine[key] = { g: g, mn: mn, dim: dim, U: (k + 1) % 3, V: (k + 2) % 3, wf: wd[(k + 1) % 3], hf: wd[(k + 2) % 3], big: Math.max(wd[0], wd[1], wd[2]) > 70, tris: [] }; charts.push(mine[key]); }
        mine[key].tris.push(t);
      }
    });
    var S = LM.size, dens = 11, fits = false;
    while (!fits) {
      charts.forEach(function (ch) { var d = ch.big ? 1.2 : dens; ch.w = Math.max(2, Math.min(520, Math.ceil(ch.wf * d))); ch.h = Math.max(2, Math.min(520, Math.ceil(ch.hf * d))); });
      var order = charts.slice().sort(function (p, q) { return q.h - p.h; }), x = 0, y = 0, row = 0; fits = true;
      for (var i = 0; i < order.length; i++) {
        var ch = order[i], fw = ch.w + 2, fh = ch.h + 2;
        if (x + fw > S) { x = 0; y += row; row = 0; }
        if (y + fh > S) { fits = false; break; }
        ch.x = x; ch.y = y; x += fw; if (fh > row) row = fh;
      }
      if (!fits) dens *= 0.9;
    }
    charts.forEach(function (ch) {
      var pos = ch.g.attributes.position.array, uv = ch.g.attributes.uv2.array;
      ch.tris.forEach(function (t) {
        for (var j = t; j < t + 3; j++) {
          var tu = ch.dim[ch.U] > 1e-6 ? (pos[j * 3 + ch.U] - ch.mn[ch.U]) / ch.dim[ch.U] : 0.5, tv = ch.dim[ch.V] > 1e-6 ? (pos[j * 3 + ch.V] - ch.mn[ch.V]) / ch.dim[ch.V] : 0.5;
          uv[j * 2] = (ch.x + 1.5 + tu * (ch.w - 1)) / S; uv[j * 2 + 1] = (ch.y + 1.5 + tv * (ch.h - 1)) / S;
        }
      });
    });
    LM.info = list.length + ' meshes, ' + charts.length + ' charts, ' + dens.toFixed(1) + ' texels/ft';
  }
  function loadLightmap() {
    if (window.__noLightmap || !H.lightmaps) return;   // baked light only exists for hand-built models that list it (HOUSE.lightmaps)
    var f = furnish;
    if (LM.texs[f]) { LM.tex = LM.texs[f]; setBaked(LM.want); return; }
    if (LM.texs[f] === false) { LM.tex = null; setBaked(LM.want); return; }
    imgLoader.load('light/lightmap-' + f + '.jpg', function (t) {
      t.encoding = T.sRGBEncoding; t.generateMipmaps = false; t.minFilter = T.LinearFilter; t.magFilter = T.LinearFilter; LM.texs[f] = t; $('bakedRow').hidden = false;
      if (furnish === f) { LM.tex = t; setBaked(LM.want); }
    }, undefined, function () { LM.texs[f] = false; if (furnish === f) { LM.tex = null; setBaked(LM.want); } });
  }
  function setBaked(on) {
    LM.want = !!on; on = LM.want && !!LM.tex; LM.on = on; $('baked').checked = LM.want;
    LM.mats.forEach(function (m) { m.lightMap = on ? LM.tex : null; m.lightMapIntensity = LM.gain; m.needsUpdate = true; });
    sun.intensity = on ? 0 : 1.55; hemi.intensity = on ? 0 : 0.17; sun.castShadow = !on; renderer.shadowMap.enabled = !on;
    litLevel = ''; needShadow = !on; wantProbe = true;
  }
  function setLights(id) {
    litLevel = id; var L = H.levels[levelIds.indexOf(id)], ls = L.lights || [];
    lightPool.forEach(function (p, i) {
      if (ls[i]) { p.position.set(ls[i].at[0], L.y + L.h - (ls[i].drop || 1.0), -ls[i].at[1]); p.intensity = LM.on ? 0 : (ls[i].power || 0.62); } else p.intensity = 0;
    });
  }
  function isShown(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }

  function step(dt) {
    if (mode !== 'walk') return;
    var f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + pad.f;
    var s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + (pad.s || 0);
    var turn = (keys.ArrowRight || keys.KeyE ? 1 : 0) - (keys.ArrowLeft || keys.KeyQ ? 1 : 0) + pad.t;
    me.yaw += turn * 1.9 * dt;
    if (game) {
      if (keys.Space && !me.air && !me.vy) me.vy = 9.5;
      if (me.vy || me.air) { me.air = (me.air || 0) + me.vy * dt; me.vy -= 30 * dt; if (me.air <= 0) { me.air = 0; me.vy = 0; } }
      me.bob = (f || s) && !me.air ? (me.bob || 0) + dt * (keys.ShiftLeft || keys.ShiftRight ? 13 : 8.5) : 0;
    } else { me.air = 0; me.vy = 0; me.bob = 0; }
    if (f || s) {
      var sp = (keys.ShiftLeft || keys.ShiftRight ? 13 : 6.5) * dt, n = Math.max(1, Math.hypot(f, s));
      var sy = Math.sin(me.yaw), cy = Math.cos(me.yaw);
      var p = { x: me.x + (sy * f + cy * s) / n * sp, d: me.d + (cy * f - sy * s) / n * sp };
      collide(p, me.feet);
      var gy = groundAt(p.x, p.d, me.feet);
      if (gy !== null && gy > me.feet - 2.6) { me.x = p.x; me.d = p.d; me.target = gy; }
    }
    if (me.target !== undefined) { me.feet += (me.target - me.feet) * Math.min(1, dt * 14); }
  }
  function placeCamera() {
    if (mode === 'walk') {
      camera.fov = camera.aspect < 0.8 ? 92 : 72; camera.position.set(me.x, me.feet + EYE + (me.air || 0) + Math.sin(me.bob || 0) * 0.06, -me.d);
      camera.rotation.set(me.pitch, -me.yaw, 0);
    } else {
      camera.fov = 40;
      var od = orbit.dist * (measView ? 1 : Math.max(1, 1.25 / camera.aspect)), sp = Math.sin(orbit.pol), cx = orbit.tx + od * sp * Math.sin(orbit.az), cz = -orbit.td + od * sp * Math.cos(orbit.az);
      camera.position.set(cx, orbit.ty + od * Math.cos(orbit.pol), cz);
      camera.lookAt(orbit.tx, orbit.ty, -orbit.td);
    }
    camera.updateProjectionMatrix();
  }

  /* ───────── input ───────── */
  var pointers = {}, dragMoved = 0, pinch = 0, lastTap = 0;
  var ray = new T.Raycaster(), ndc = new T.Vector2();
  function setNdc(e) { var r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); }
  function pickLabel(e) {
    setNdc(e); ray.setFromCamera(ndc, camera);
    var hits = ray.intersectObjects(scene.children, true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object; if (!isShown(o)) continue;
      if (o.material && o.material.transparent && !o.userData.label) continue;
      while (o && !o.userData.label) o = o.parent;
      return o ? o.userData.label : null;
    }
    return null;
  }
  function pickFloor(e) {
    setNdc(e); ray.setFromCamera(ndc, camera);
    var hits = ray.intersectObjects(floorMeshes, false);
    for (var i = 0; i < hits.length; i++) if (isShown(hits[i].object)) return { x: hits[i].point.x, d: -hits[i].point.z, y: hits[i].object.userData.floorY };
    return null;
  }
  var tip = $('tip'), tipTimer;
  function showTip(text, e, sticky) {
    if (!text) { tip.hidden = true; return; }
    tip.textContent = text; tip.hidden = false;
    var r = canvas.getBoundingClientRect();
    tip.style.left = Math.min(r.width - 180, Math.max(8, e.clientX - r.left + 14)) + 'px'; tip.style.top = Math.max(8, e.clientY - r.top + 14) + 'px';
    clearTimeout(tipTimer); if (sticky) tipTimer = setTimeout(function () { tip.hidden = true; }, 2600);
  }
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId); pointers[e.pointerId] = { x: e.clientX, y: e.clientY, btn: e.button, shift: e.shiftKey }; dragMoved = 0; pinch = 0; tip.hidden = true;
  });
  canvas.addEventListener('pointermove', function (e) {
    var p = pointers[e.pointerId];
    if (!p) { if (e.pointerType === 'mouse' && !game && mode !== 'photo') { if (!pickLabel.t || performance.now() - pickLabel.t > 70) { pickLabel.t = performance.now(); showTip(pickLabel(e), e); } } return; }
    var dx = e.clientX - p.x, dy = e.clientY - p.y, ids = Object.keys(pointers);
    if (ids.length === 2) {
      if (mode === 'photo') { var o2 = pointers[ids[0] === String(e.pointerId) ? ids[1] : ids[0]], d2 = Math.hypot(e.clientX - o2.x, e.clientY - o2.y); if (pinch) pano.fov = Math.max(32, Math.min(95, pano.fov * pinch / d2)); pinch = d2; p.x = e.clientX; p.y = e.clientY; return; }
      var o = pointers[ids[0] === String(e.pointerId) ? ids[1] : ids[0]], dist = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (pinch && mode === 'orbit') {
        orbit.dist = Math.max(18, Math.min(190, orbit.dist * pinch / dist));
        var k2 = orbit.dist * 0.0008, ca2 = Math.cos(orbit.az), sa2 = Math.sin(orbit.az);
        orbit.tx -= (dx * ca2 + dy * sa2) * k2; orbit.td += (-dx * sa2 + dy * ca2) * k2;
      }
      pinch = dist; p.x = e.clientX; p.y = e.clientY; return;
    }
    p.x = e.clientX; p.y = e.clientY; dragMoved += Math.abs(dx) + Math.abs(dy);
    if (mode === 'photo') { var pk = pano.fov / 75; pano.yaw -= dx * 0.0042 * pk; pano.pitch = Math.max(-1.45, Math.min(1.45, pano.pitch + dy * 0.0036 * pk)); }
    else if (mode === 'walk') { me.yaw -= dx * 0.0045; me.pitch = Math.max(-1.2, Math.min(1.2, me.pitch - dy * 0.0035)); }
    else if (p.btn === 2 || p.shift) {
      var k = orbit.dist * 0.0016, ca = Math.cos(orbit.az), sa = Math.sin(orbit.az);
      orbit.tx -= (dx * ca + dy * sa) * k; orbit.td += (-dx * sa + dy * ca) * k;
    } else { orbit.az -= dx * 0.006; orbit.pol = Math.max(0.08, Math.min(1.5, orbit.pol - dy * 0.005)); }
  });
  function endPointer(e) {
    var p = pointers[e.pointerId]; delete pointers[e.pointerId]; if (!p) return;
    if (dragMoved < 6) {
      var now = performance.now();
      if (mode === 'orbit' && now - lastTap < 380) { var hit = pickFloor(e); if (hit && goTo(hit.x, hit.d, hit.y)) { setMode('walk'); } }
      else if (!game && mode !== 'photo') showTip(pickLabel(e), e, true);
      lastTap = now;
    }
  }
  canvas.addEventListener('pointerup', endPointer); canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (mode === 'photo') pano.fov = Math.max(32, Math.min(95, pano.fov * (1 + Math.sign(e.deltaY) * 0.07)));
    else if (mode === 'orbit') orbit.dist = Math.max(18, Math.min(190, orbit.dist * (1 + Math.sign(e.deltaY) * 0.08)));
    else {
      var st = -Math.sign(e.deltaY) * 1.2, p = { x: me.x + Math.sin(me.yaw) * st, d: me.d + Math.cos(me.yaw) * st };
      collide(p, me.feet); var gy = groundAt(p.x, p.d, me.feet); if (gy !== null && gy > me.feet - 2.6) { me.x = p.x; me.d = p.d; me.target = gy; }
    }
  }, { passive: false });
  window.addEventListener('keydown', function (e) { if (e.target.tagName === 'SELECT') return; keys[e.code] = true; if (e.code.indexOf('Arrow') === 0 || e.code === 'Space') e.preventDefault(); });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { keys = {}; });
  /* touch joystick: left thumb moves, dragging anywhere else looks around */
  (function () {
    var st = $('stick'), knob = $('knob'), id = null;
    function set(e) {
      var r = st.getBoundingClientRect(), R = r.width / 2, x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R, m = Math.hypot(x, y);
      if (m > 1) { x /= m; y /= m; }
      knob.style.transform = 'translate(' + (x * R * 0.55) + 'px,' + (y * R * 0.55) + 'px)';
      var dead = 0.14; pad.f = Math.abs(y) < dead ? 0 : -y; pad.s = Math.abs(x) < dead ? 0 : x;
    }
    function end(e) { if (e.pointerId !== id) return; id = null; pad.f = 0; pad.s = 0; knob.style.transform = ''; }
    st.addEventListener('pointerdown', function (e) { e.preventDefault(); id = e.pointerId; st.setPointerCapture(id); set(e); });
    st.addEventListener('pointermove', function (e) { if (e.pointerId === id) set(e); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { st.addEventListener(n, end); });
    $('menuBtn').onclick = function () { var open = document.body.dataset.menu !== 'open'; document.body.dataset.menu = open ? 'open' : 'closed'; $('menuBtn').setAttribute('aria-expanded', open); };
  })();
  [['padF', 'f', 1], ['padB', 'f', -1], ['padL', 't', -1], ['padR', 't', 1]].forEach(function (b) {
    var el = $(b[0]);
    el.addEventListener('pointerdown', function (e) { e.preventDefault(); el.setPointerCapture(e.pointerId); pad[b[1]] = b[2]; });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { el.addEventListener(n, function () { pad[b[1]] = 0; }); });
  });

  /* ───────── interface ───────── */
  /* ───────── photo views: ray-traced 360° stills, one per room (files in pano/) ───────── */
  var pano = { scene: new T.Scene(), cam: new T.PerspectiveCamera(75, 1, 0.1, 200), yaw: 0, pitch: 0, fov: 75, room: null, want: null, tex: {} };
  var photoRooms = H.rooms.filter(function (r) { return (H.photoViews || []).indexOf(r.name) >= 0; });
  pano.cam.rotation.order = 'YXZ';
  (function () {
    var g = new T.SphereGeometry(60, 72, 36); g.scale(-1, 1, 1);
    pano.mesh = new T.Mesh(g, new T.MeshBasicMaterial({ color: 0x1b2836, toneMapped: false })); pano.mesh.rotation.y = -Math.PI / 2; pano.scene.add(pano.mesh);
  })();
  function panoFile(name) { return 'pano/' + name.toLowerCase().replace(/ /g, '-') + '.jpg'; }
  function showPano(name, keepLook) {
    var r = photoRooms.filter(function (q) { return q.name === name; })[0]; if (!r) return false;
    pano.want = name; photoLabel('Loading ' + name);
    function use(t) {
      if (pano.want !== name) return;
      pano.mesh.material.map = t; pano.mesh.material.color.set(0xffffff); pano.mesh.material.needsUpdate = true; pano.room = r;
      if (!keepLook) { pano.yaw = (r.look || 0) * deg; pano.pitch = -0.04; pano.fov = 75; }
      photoLabel(name);
    }
    if (pano.tex[name]) use(pano.tex[name]);
    else imgLoader.load(panoFile(name), function (t) { t.encoding = T.sRGBEncoding; t.generateMipmaps = false; t.minFilter = T.LinearFilter; t.anisotropy = 4; var keep = Object.keys(pano.tex); if (keep.length >= (MOBILE ? 1 : 4)) { var old = keep[0]; if (pano.tex[old] !== pano.mesh.material.map) pano.tex[old].dispose(); delete pano.tex[old]; } pano.tex[name] = t; use(t); }, undefined, function () { if (pano.want === name) photoLabel(name + ': photo view not available'); });
    return true;
  }
  function photoLabel(t) { $('where').textContent = 'Photo view \u00b7 ' + t; lastWhere = ''; }
  function photoStep(dir) {
    var i = photoRooms.indexOf(pano.room); if (i < 0) i = 0;
    showPano(photoRooms[(i + dir + photoRooms.length) % photoRooms.length].name);
  }
  /* ───────── measurements from the hand-marked floor plan ───────── */
  var measOn = false, measView = false, measItems = [], measGroup = new T.Group(), measLayer = $('measLayer');
  measGroup.visible = false; scene.add(measGroup);
  (H.measures || []).forEach(function (m) {
    var li = levelIds.indexOf(m.level); if (li < 0) return;
    var y = H.levels[li].y + 3.4, el = document.createElement('div');
    el.className = 'meas' + (m.kind === 'fixture' ? ' fx' : '') + (m.note ? ' note' : ''); el.textContent = m.text; el.hidden = true; measLayer.appendChild(el);
    var it = { m: m, el: el, level: li, p: new T.Vector3(), line: null };
    if (m.note) it.p.set(m.at[0], y, -m.at[1]);
    else {
      var ax = m.a[0], az = -m.a[1], bx = m.b[0], bz = -m.b[1], len = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / len * 0.28, nz = (bx - ax) / len * 0.28;
      var g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute([ax, y, az, bx, y, bz, ax - nx, y, az - nz, ax + nx, y, az + nz, bx - nx, y, bz - nz, bx + nx, y, bz + nz], 3));
      it.line = new T.LineSegments(g, new T.LineBasicMaterial({ color: m.kind === 'fixture' ? 0xd9409a : 0x14202c, depthTest: false, transparent: true, toneMapped: false }));
      it.line.renderOrder = 50; it.line.frustumCulled = false; measGroup.add(it.line);
      it.p.set((ax + bx) / 2, y, (az + bz) / 2);
    }
    measItems.push(it);
  });
  var measV = new T.Vector3();
  function setMeasures(on) {
    measOn = !!on && measItems.length > 0; $('meas').checked = measOn; measGroup.visible = measOn && mode !== 'photo';
    if (!measOn) measItems.forEach(function (it) { it.el.hidden = true; });
  }
  function drawMeasures() {
    var show = measOn && mode !== 'photo'; measGroup.visible = show; if (!show) return;
    var lv = mode === 'walk' ? levelIds.indexOf(levelOfFeet(me.feet)) : Math.min(showUpTo, levelIds.length - 1), w = canvas.clientWidth, h = canvas.clientHeight;
    var far = mode === 'walk' ? 17 : 1e9, small = mode === 'orbit' && orbit.dist * Math.max(1, 1.25 / camera.aspect) > 95;
    for (var i = 0; i < measItems.length; i++) {
      var it = measItems[i], ok = it.level === lv && !(mode === 'walk' && isOutside);
      if (ok && mode === 'walk') ok = Math.hypot(it.p.x - me.x, -it.p.z - me.d) < far;
      if (it.line) it.line.visible = ok;
      if (ok && small && it.m.kind === 'fixture') ok = false;
      if (ok) { measV.copy(it.p).project(camera); ok = measV.z < 1 && measV.z > -1 && Math.abs(measV.x) < 1.05 && Math.abs(measV.y) < 1.05; }
      it.el.hidden = !ok;
      if (ok) it.el.style.transform = 'translate(' + ((measV.x + 1) / 2 * w).toFixed(1) + 'px,' + ((1 - measV.y) / 2 * h).toFixed(1) + 'px) translate(-50%,-50%)';
    }
  }
  function setMode(m) {
    measView = m === 'measure';
    if (measView) {
      m = 'orbit'; if (showUpTo >= 3) showUpTo = mode === 'walk' ? Math.max(0, levelIds.indexOf(levelOfFeet(me.feet))) : 1;
      orbit.pol = 0.08; orbit.az = 0; orbit.tx = 7; orbit.td = 21; orbit.ty = 0; orbit.dist = 80; setMeasures(true);
    }
    if (m === 'photo' && !photoRooms.length) m = 'walk';
    if (m !== 'walk' && game) setGame(false);
    var was = mode;
    mode = m; document.body.dataset.mode = m; tip.hidden = true;
    $('modeWalk').setAttribute('aria-pressed', m === 'walk'); $('modeOrbit').setAttribute('aria-pressed', m === 'orbit' && !measView); $('modeMeasure').setAttribute('aria-pressed', m === 'orbit' && measView); $('modePhoto').setAttribute('aria-pressed', m === 'photo');
    $('floorLabel').textContent = m === 'walk' ? 'Go to floor' : 'Show floors up to';
    $('help').textContent = m === 'walk'
      ? (MOBILE ? 'Drag to look around. Move with the round pad at the bottom left. Tap anything to see what it is.' : 'Drag to look around. Move with W A S D or the arrow keys, hold Shift to go faster. Click the map to jump. Tap anything to see what it is.')
      : measView ? 'Measurements from your marked-up floor plan, one floor at a time. Dark lines are room and wall sizes, pink are cabinets and fixtures, blue notes are heights. Zoom in to read the small ones. They also show in Walk when Show measurements is ticked.'
      : m === 'photo' ? 'Ray-traced still views, one from the middle of each room. Drag to look all the way around, scroll or pinch to zoom. To move freely, switch back to Walk.'
      : MOBILE ? 'Drag to rotate, pinch to zoom, drag with two fingers to slide. Double-tap a floor to stand there.' : 'Drag to rotate, scroll or pinch to zoom, right-drag or Shift-drag to slide. Double-click a floor to stand there.';
    if (m === 'photo') {
      var near = null, nd = 9;
      if (was === 'walk') photoRooms.forEach(function (r) { var ry = r.y !== undefined ? r.y : H.levels[levelIds.indexOf(r.level)].y, dd = Math.hypot(r.at[0] - me.x, r.at[1] - me.d); if (Math.abs(ry - me.feet) < 3 && dd < nd) { nd = dd; near = r; } });
      var fromWalk = !!near, start = fromWalk ? near.name : (pano.room ? pano.room.name : 'Living room');
      if (fromWalk) { pano.yaw = me.yaw; pano.pitch = me.pitch; pano.fov = 75; }
      if (!showPano(start, fromWalk || (pano.room && pano.room.name === start))) showPano(photoRooms[0].name);
    } else if (was === 'photo' && m === 'walk' && pano.room) { var pr = pano.room, py = pr.y !== undefined ? pr.y : H.levels[levelIds.indexOf(pr.level)].y; if (goTo(pr.at[0], pr.at[1], py)) { me.yaw = pano.yaw; me.pitch = Math.max(-1.2, Math.min(1.2, pano.pitch)); me.target = me.feet; } wantProbe = true; }
    applyVisibility(); syncFloorButtons();
  }
  function syncFloorButtons() {
    var cur = mode === 'walk' ? levelIds.indexOf(levelOfFeet(me.feet)) : showUpTo;
    ['f0', 'f1', 'f2', 'f3'].forEach(function (id, i) { $(id).setAttribute('aria-pressed', i === cur); });
    $('f3').hidden = mode === 'walk';
  }
  var defaultSpot = { lower: 'Laundry and office', main: 'Entry', second: 'Upstairs hall' };
  // scanned houses: start each floor at its first named room
  H.levels.forEach(function (L) { if (!H.rooms.some(function (r) { return r.name === defaultSpot[L.id]; })) { var r = H.rooms.filter(function (q) { return q.level === L.id; })[0]; if (r) defaultSpot[L.id] = r.name; } });
  function goRoom(name) {
    var r = H.rooms.filter(function (q) { return q.name === name; })[0]; if (!r) return;
    var y = r.y !== undefined ? r.y : H.levels[levelIds.indexOf(r.level)].y;
    if (goTo(r.at[0], r.at[1], y, r.look)) { me.target = me.feet; if (mode !== 'walk') setMode('walk'); }
  }
  function setGame(on) {
    game = on; document.body.dataset.game = on ? '1' : '0'; tip.hidden = true;
    if (on) {
      if (mode !== 'walk') setMode('walk');
      freeSpot();
      try { var p = canvas.requestPointerLock && canvas.requestPointerLock(); if (p && p.catch) p.catch(function () { noLock(); }); if (!canvas.requestPointerLock) noLock(); } catch (e) { noLock(); }
    } else if (document.pointerLockElement === canvas) document.exitPointerLock();
  }
  function noLock() { $('gameHint').textContent = 'Drag to look. W A S D to move, Shift to run, Space to jump. Press Esc or the button to leave game mode.'; }
  document.addEventListener('pointerlockchange', function () {
    var was = locked; locked = document.pointerLockElement === canvas;
    if (was && !locked && game) setGame(false);
  });
  document.addEventListener('pointerlockerror', noLock);
  document.addEventListener('mousemove', function (e) {
    if (!locked) return;
    me.yaw += (e.movementX || 0) * 0.0023; me.pitch = Math.max(-1.3, Math.min(1.3, me.pitch - (e.movementY || 0) * 0.0023));
  });
  window.addEventListener('keydown', function (e) { if (e.code === 'Escape' && game && !locked) setGame(false); });
  $('play').onclick = function () { setGame(true); };
  $('stopGame').onclick = function () { setGame(false); };
  canvas.addEventListener('click', function () { if (game && !locked && canvas.requestPointerLock) { try { var p = canvas.requestPointerLock(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* stay in drag-to-look */ } } });
  var lookTimer = 0;
  function lookLabel(now) {
    if (!game || now - lookTimer < 180) return; lookTimer = now;
    var t = pickLabel({ clientX: canvas.getBoundingClientRect().left + canvas.clientWidth / 2, clientY: canvas.getBoundingClientRect().top + canvas.clientHeight / 2 });
    $('lookAt').textContent = t || '';
  }
  $('modeWalk').onclick = function () { setMode('walk'); };
  $('modeOrbit').onclick = function () { setMode('orbit'); };
  $('modePhoto').onclick = function () { setMode('photo'); };
  $('modeMeasure').onclick = function () { setMode('measure'); };
  $('meas').onchange = function () { setMeasures($('meas').checked); };
  // measurements are an overlay (the Show measurements switch) that works in every view, not a view of their own
  $('modeMeasure').hidden = true;
  if (!measItems.length) $('measRow').hidden = true;
  $('photoPrev').onclick = function () { photoStep(-1); }; $('photoNext').onclick = function () { photoStep(1); };
  if (!photoRooms.length) $('modePhoto').hidden = true;
  if (H.levels.length < 3) H.levels.forEach(function (L, i) { $('f' + i).textContent = L.name.replace(/ (floor|level)$/i, ''); });
  for (var fi = H.levels.length; fi < 3; fi++) $('f' + fi).hidden = true;
  if (H.subtitle) document.querySelector('.sub').textContent = H.subtitle;
  ['f0', 'f1', 'f2', 'f3'].forEach(function (id, i) {
    $(id).onclick = function () { if (mode === 'walk') goRoom(defaultSpot[levelIds[i]]); else { showUpTo = i; applyVisibility(); } syncFloorButtons(); };
  });
  var sel = $('roomSel');
  H.rooms.forEach(function (r) { var o = document.createElement('option'); o.value = r.name; o.textContent = r.name; sel.appendChild(o); });
  sel.onchange = function () { if (MOBILE) document.body.dataset.menu = 'closed'; if (sel.value) { if (mode !== 'photo' || !showPano(sel.value)) goRoom(sel.value); } sel.value = ''; sel.blur(); };
  var furnish = 'designer';
  function setFurnish(f) {
    furnish = f === 'empty' || f === 'mine' ? f : 'designer'; $('furn').value = furnish;
    furnGroups.forEach(function (g) { g.visible = furnish === 'designer'; }); fixedGroups.forEach(function (g) { g.visible = furnish !== 'empty'; }); mineGroups.forEach(function (g) { g.visible = furnish === 'mine'; });
    needShadow = true; wantProbe = true; freeSpot(); loadLightmap();
  }
  $('furn').onchange = function () { setFurnish($('furn').value); if (MOBILE) document.body.dataset.menu = 'closed'; };

  /* ───────── map ───────── */
  var MAP = { x0: -5, x1: 17, d0: -15, d1: 76, s: 4.2 };
  var mapEl = $('map'), mctx = mapEl.getContext('2d'), mapCache = {};
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  mapEl.width = Math.round((MAP.x1 - MAP.x0) * MAP.s * dpr); mapEl.height = Math.round((MAP.d1 - MAP.d0) * MAP.s * dpr);
  mapEl.style.width = (MAP.x1 - MAP.x0) * MAP.s + 'px'; mapEl.style.height = (MAP.d1 - MAP.d0) * MAP.s + 'px';
  function mx(x) { return (x - MAP.x0) * MAP.s * dpr; } function my(d) { return (MAP.d1 - d) * MAP.s * dpr; }
  function drawMapBase(id) {
    var c = document.createElement('canvas'); c.width = mapEl.width; c.height = mapEl.height; var g = c.getContext('2d'), md = mapData[id];
    function fillPoly(p, col) { g.fillStyle = col; g.beginPath(); p.forEach(function (q, i) { if (i) g.lineTo(mx(q[0]), my(q[1])); else g.moveTo(mx(q[0]), my(q[1])); }); g.closePath(); g.fill(); }
    if (id === 'main') { fillPoly([[-3.6, 50.3], [14.9, 50.3], [14.9, 74], [-3.6, 74]], 'rgba(233,228,214,0.16)'); fillPoly([[0.2, -13.4], [4.2, -13.4], [4.2, -8.2], [0.2, -8.2]], 'rgba(233,228,214,0.3)'); }
    md.polys.forEach(function (p) { fillPoly(p, 'rgba(240,236,226,0.92)'); });
    md.segs.forEach(function (s) {
      g.strokeStyle = s[6] === 'win' ? '#7fb1cf' : '#1d2a38'; g.lineWidth = Math.max(1.2, s[4] * MAP.s) * dpr; g.lineCap = 'butt';
      g.beginPath(); g.moveTo(mx(s[0]), my(s[1])); g.lineTo(mx(s[2]), my(s[3])); g.stroke();
    });
    H.stairs.forEach(function (st) {
      var lvl = st.id === 'main-stair' ? ['main', 'second'] : st.id === 'porch-steps' ? ['main'] : ['main', 'lower'];
      if (lvl.indexOf(id) < 0) return;
      g.strokeStyle = 'rgba(29,42,56,0.45)'; g.lineWidth = dpr;
      for (var i = 0; i <= st.risers; i++) { var d = st.d0 + (st.d1 - st.d0) * i / st.risers; g.beginPath(); g.moveTo(mx(st.x0), my(d)); g.lineTo(mx(st.x1), my(d)); g.stroke(); }
    });
    return c;
  }
  function drawMap() {
    var id = levelOfFeet(me.feet); if (!mapCache[id]) mapCache[id] = drawMapBase(id);
    mctx.clearRect(0, 0, mapEl.width, mapEl.height); mctx.drawImage(mapCache[id], 0, 0);
    var x = mx(me.x), y = my(me.d), r = 5 * dpr;
    mctx.save(); mctx.translate(x, y); mctx.rotate(me.yaw);
    mctx.fillStyle = 'rgba(201,152,58,0.35)'; mctx.beginPath(); mctx.moveTo(0, 0); mctx.arc(0, 0, r * 4.2, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); mctx.closePath(); mctx.fill();
    mctx.fillStyle = '#e2a93c'; mctx.strokeStyle = '#14202c'; mctx.lineWidth = 1.5 * dpr; mctx.beginPath(); mctx.arc(0, 0, r, 0, 7); mctx.fill(); mctx.stroke();
    mctx.restore();
  }
  mapEl.addEventListener('click', function (e) {
    var r = mapEl.getBoundingClientRect(), x = MAP.x0 + (e.clientX - r.left) / MAP.s, d = MAP.d1 - (e.clientY - r.top) / MAP.s;
    var id = levelOfFeet(me.feet), y = H.levels[levelIds.indexOf(id)].y;
    var p = { x: x, d: d };
    if (groundAt(x, d, y + 0.6) !== null && groundAt(x, d, y + 0.6) > y - 0.5) { collide(p, y); goTo(p.x, p.d, y); me.target = me.feet; }
    else if (id === 'main') { goTo(x, d, H.site.groundY + 4.2) ; me.target = me.feet; }
  });

  /* ───────── status line ───────── */
  var lastWhere = '', isOutside = false, curRoom = null;
  function whereAmI() {
    var id = levelOfFeet(me.feet), best = null, bd = 1e9, outside = me.feet < -2.5 && me.feet > -5 && !(me.x > 9 && me.x < 14.4 && me.d > 41 && me.d < 50) || me.d < -0.8;
    H.rooms.forEach(function (r) {
      if (outside ? r.level !== 'site' : r.level !== id) return;
      var q = r.label || r.at, dd = Math.hypot(q[0] - me.x, q[1] - me.d); if (dd < bd) { bd = dd; best = r; }
    });
    isOutside = outside; curRoom = best && bd < 13 ? best : null;
    var lvl = outside ? 'Outside' : H.levels[levelIds.indexOf(id)].name;
    var t = lvl + (best && bd < 13 ? '  ·  ' + best.name : '');
    if (t !== lastWhere) { wantProbe = true; lastWhere = t; $('where').textContent = t; syncFloorButtons(); }
    if (id !== litLevel) setLights(id);
  }

  /* ───────── rendering: high quality (contact shading, tone mapping, edge smoothing) or plain ───────── */
  var post = (function () {
    try {
      if (!T.EffectComposer || !T.SSAOPass || !T.ShaderPass || !T.FXAAShader || !renderer.capabilities.isWebGL2) return null;
      if (!renderer.extensions.get('EXT_color_buffer_float') && !renderer.extensions.get('EXT_color_buffer_half_float')) return null;
      var rt = new T.WebGLRenderTarget(4, 4, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, type: T.HalfFloatType });
      var comp = new T.EffectComposer(renderer, rt);
      var ssao = new T.SSAOPass(scene, camera, 4, 4);
      ssao.beautyRenderTarget.texture.type = T.HalfFloatType;
      ssao.normalRenderTarget.depthTexture.type = T.UnsignedIntType;
      ssao.kernelRadius = 1.7; ssao.minDistance = 0.00008; ssao.maxDistance = 0.007;
      comp.addPass(ssao);
      if (T.UnrealBloomPass) comp.addPass(new T.UnrealBloomPass(new T.Vector2(256, 256), 0.3, 0.55, 1.2));
      var tone = new T.ShaderPass({
        uniforms: { tDiffuse: { value: null }, exposure: { value: EXPOSURE } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform sampler2D tDiffuse; uniform float exposure; varying vec2 vUv;' +
          'vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }' +
          'void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb * exposure; c *= mix(0.74, 1.0, smoothstep(0.92, 0.3, length(vUv - 0.5))); c = aces(c); c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, 1.08); gl_FragColor = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0/2.2)), 1.0); }'
      });
      comp.addPass(tone);
      var fxaa = new T.ShaderPass(T.FXAAShader); comp.addPass(fxaa);
      return { comp: comp, ssao: ssao, tone: tone, fxaa: fxaa };
    } catch (e) { return null; }
  })();
  var hq = false, lastSize = '', expo = EXPOSURE;
  function setQuality(on) {
    hq = !!on && !!post;
    renderer.toneMapping = hq ? T.NoToneMapping : T.ACESFilmicToneMapping; renderer.toneMappingExposure = EXPOSURE * 1.25;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MOBILE ? (hq ? 1.25 : 1.75) : (hq ? 1.5 : 2)));
    scene.traverse(function (o) { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) { m.needsUpdate = true; }); });
    lastSize = ''; $('hq').checked = hq;
  }
  if (!post) $('hqRow').hidden = true;
  $('hq').onchange = function () { guard.done = true; setQuality($('hq').checked); };
  function resize() {
    var w = canvas.clientWidth, h = canvas.clientHeight, pr = renderer.getPixelRatio(), key = w + 'x' + h + '@' + pr;
    if (key === lastSize || !w || !h) return;
    lastSize = key; renderer.setSize(w, h, false); camera.aspect = w / h; pano.cam.aspect = w / h;
    if (post) { post.comp.setPixelRatio(pr); post.comp.setSize(w, h); post.fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr)); }
  }
  var last = performance.now(), guard = { n: 0, t: 0, done: false };
  function frame(now) {
    var raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;
    resize();
    if (mode === 'photo') {
      var pt = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0); pano.yaw += pt * 1.4 * dt;
      pano.cam.fov = Math.min(112, pano.fov * (pano.cam.aspect < 0.8 ? 1.3 : 1)); pano.cam.updateProjectionMatrix(); pano.cam.rotation.set(pano.pitch, -pano.yaw, 0);
      var tm = renderer.toneMapping; renderer.toneMapping = T.NoToneMapping; renderer.render(pano.scene, pano.cam); renderer.toneMapping = tm;
      drawMeasures(); requestAnimationFrame(frame); return;
    }
    step(dt); placeCamera(); camera.updateMatrixWorld(); drawMeasures();
    if (needShadow) { renderer.shadowMap.needsUpdate = true; needShadow = false; renderer.render(scene, camera); }
    // indoors the camera exposes for the room, so the sky outside the windows blows out as it does in a photo
    var indoors = mode === 'walk' && !isOutside, kT = indoors ? 2.6 : 1, eT = EXPOSURE * (indoors ? 1 : 0.72);
    skyK += (kT - skyK) * Math.min(1, dt * 3); sky.material.color.setScalar(skyK);
    expo += (eT - expo) * Math.min(1, dt * 3); if (post) post.tone.uniforms.exposure.value = expo; renderer.toneMappingExposure = expo * 1.25;
    if (wantProbe) {
      wantProbe = false;
      if (mode !== 'walk') scene.environment = baseEnv;
      else if (isOutside || !curRoom) probe(me.x, me.feet + EYE, me.d);
      else { var pq = curRoom.label || curRoom.at; probe(pq[0], H.levels[levelIds.indexOf(levelOfFeet(me.feet))].y + 5.4, pq[1]); }
    }
    if (hq) {
      var u = post.ssao.ssaoMaterial.uniforms;
      u.cameraProjectionMatrix.value.copy(camera.projectionMatrix); u.cameraInverseProjectionMatrix.value.copy(camera.projectionMatrixInverse);
      post.comp.render();
      // step down automatically on devices that cannot keep up
      if (!guard.done && !window.__keepHQ && ++guard.n > 20) { guard.t += raw; if (guard.n === 80) { guard.done = true; if (guard.t / 60 > 0.06) setQuality(false); } }
    } else renderer.render(scene, camera);
    if (mode === 'walk') { drawMap(); whereAmI(); lookLabel(now); }
    requestAnimationFrame(frame);
  }
  buildLightmapUVs();
  $('baked').onchange = function () { setBaked($('baked').checked); };
  $('bakedRow').hidden = true;
  setFurnish(window.__furnish || 'designer');
  setQuality(!MOBILE || location.hash === '#hq');
  if (MOBILE) { guard.done = false; document.body.dataset.menu = 'closed'; document.body.classList.add('mobile'); }
  // optional start position for links like #dollhouse
  me.target = me.feet;
  function hashMode() { return location.hash === '#dollhouse' ? 'orbit' : location.hash === '#photos' ? 'photo' : 'walk'; }
  setMode(hashMode());
  window.addEventListener('hashchange', function () { setMode(hashMode()); });
  /* ───────── embedding and furnishing (Walkthru app) ─────────
     The web app loads this page in an iframe (?embed=1) and talks to it with postMessage:
       to the viewer:   {type: 'setItems', items}  {type: 'select', id}  {type: 'place', id}  {type: 'focus', id}
                        {type: 'setMode', mode: walk|orbit|plan|photo}  {type: 'setMeasures', on}  {type: 'goRoom', name}  {type: 'showFloor', index}
                        {type: 'setFurnish', value}  {type: 'setEdit', on}  {type: 'snapshot', id}
       from the viewer: {type: 'ready', rooms, levels, photos, measures}  {type: 'selected', id}  {type: 'moved', id, at, level, room}
                        {type: 'placed', id, at, level, room}  {type: 'mode', mode}  {type: 'snapshot', id, dataUrl}
     Every message carries source: 'walkthru-viewer'. Only same-origin parents may change the model. */
  var EMBED = /[?&]embed=1/.test(location.search);
  var ED = { edit: false, sel: null, placing: null, drag: null, box: null };
  var levelById = {}; H.levels.forEach(function (L) { levelById[L.id] = L; });
  function send(type, o) { if (window.parent !== window) { o = o || {}; o.type = type; o.source = 'walkthru-viewer'; window.parent.postMessage(o, location.origin === 'null' ? '*' : location.origin); } }
  function levelAtY(y) { var best = null; H.levels.forEach(function (L) { if (y >= L.y - 0.7 && (!best || L.y > best.y)) best = L; }); return best || H.levels[0]; }
  function roomAt(levelId, x, d) {
    var best = null, bd = 1e9;
    H.rooms.forEach(function (r) { if (r.level !== levelId) return; var p = r.label || r.at, dd = Math.hypot(p[0] - x, p[1] - d); if (dd < bd) { bd = dd; best = r; } });
    return best ? best.name : '';
  }
  function disposeTree(o) { o.traverse(function (c) { if (c.geometry) c.geometry.dispose(); }); }
  function rebuildMine() {
    mineGroups.forEach(function (mg) {
      while (mg.children.length) { var c = mg.children.pop(); var k = pickables.indexOf(c); if (k >= 0) pickables.splice(k, 1); disposeTree(c); }
    });
    furnRects = furnRects.filter(function (r) { return mineGroups.indexOf(r.g) < 0; });
    (H.myFurniture || []).forEach(function (it) { var L = levelById[it.level]; if (L && it.at) buildFurniture(it, mineByLevel[L.id], L, L.y); });
    needShadow = true; wantProbe = true; freeSpot(); outline();
  }
  function groupOf(id) { var f = null; mineGroups.forEach(function (mg) { mg.children.forEach(function (c) { if (c.userData.item && c.userData.item.id === id) f = c; }); }); return f; }
  function outline() {
    if (ED.box) { scene.remove(ED.box); ED.box.geometry.dispose(); ED.box = null; }
    var g = ED.sel && groupOf(ED.sel); if (!g) return;
    ED.box = new T.BoxHelper(g, 0xe2a93c); ED.box.material.depthTest = false; ED.box.material.transparent = true; ED.box.renderOrder = 999; scene.add(ED.box);
  }
  function select(id, quiet) { ED.sel = id || null; outline(); if (!quiet) send('selected', { id: ED.sel }); }
  function pickMine(e) {
    setNdc(e); ray.setFromCamera(ndc, camera);
    var hits = ray.intersectObjects(mineGroups, true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object; if (!isShown(o)) continue;
      while (o && !(o.userData.item && o.parent && mineGroups.indexOf(o.parent) >= 0)) o = o.parent;
      if (o) return { group: o, point: hits[i].point };
    }
    return null;
  }
  function floorPoint(e, y) {
    setNdc(e); ray.setFromCamera(ndc, camera);
    var pl = new T.Plane(new T.Vector3(0, 1, 0), -y), p = new T.Vector3();
    return ray.ray.intersectPlane(pl, p) ? p : null;
  }
  function snap(v) { return Math.round(v * 12) / 12; }  // to the inch
  canvas.addEventListener('pointerdown', function (e) {
    if (!ED.edit || game || mode === 'photo' || e.button === 2) return;
    if (ED.placing) {
      var f = pickFloor(e); if (!f) return;
      var it = (H.myFurniture || []).filter(function (q) { return q.id === ED.placing; })[0]; ED.placing = null; canvas.style.cursor = '';
      if (!it) return;
      var L = levelAtY(f.y); it.level = L.id; it.at = [snap(f.x), snap(f.d)];
      rebuildMine(); select(it.id, true);
      send('placed', { id: it.id, at: it.at, level: it.level, room: roomAt(L.id, f.x, f.d) });
      e.stopImmediatePropagation(); return;
    }
    var hit = pickMine(e);
    if (!hit) { if (ED.sel && mode === 'orbit') select(null); return; }
    var item = hit.group.userData.item; select(item.id);
    var y0 = levelById[item.level].y, p = floorPoint(e, y0);
    if (!p) return;
    ED.drag = { id: e.pointerId, group: hit.group, item: item, dx: hit.group.position.x - p.x, dz: hit.group.position.z - p.z, y0: y0, moved: false };
    canvas.setPointerCapture(e.pointerId);
    e.stopImmediatePropagation();
  }, true);
  canvas.addEventListener('pointermove', function (e) {
    var dr = ED.drag; if (!dr || e.pointerId !== dr.id) return;
    e.stopImmediatePropagation();
    var p = floorPoint(e, dr.y0); if (!p) return;
    dr.group.position.x = snap(p.x + dr.dx); dr.group.position.z = -snap(-(p.z + dr.dz)); dr.moved = true;
    if (ED.box) ED.box.update();
  }, true);
  function endDrag(e) {
    var dr = ED.drag; if (!dr || e.pointerId !== dr.id) return;
    ED.drag = null; e.stopImmediatePropagation();
    if (!dr.moved) return;
    dr.item.at = [dr.group.position.x, -dr.group.position.z];
    rebuildMine();
    send('moved', { id: dr.item.id, at: dr.item.at, level: dr.item.level, room: roomAt(dr.item.level, dr.item.at[0], dr.item.at[1]) });
  }
  canvas.addEventListener('pointerup', endDrag, true); canvas.addEventListener('pointercancel', endDrag, true);
  function focusItem(id) {
    var it = (H.myFurniture || []).filter(function (q) { return q.id === id; })[0]; if (!it || !it.at) return;
    var i = levelIds.indexOf(it.level);
    if (mode !== 'orbit') setMode('orbit');
    showUpTo = i; applyVisibility(); syncFloorButtons();
    orbit.tx = it.at[0]; orbit.td = it.at[1]; orbit.ty = levelById[it.level].y + 2; orbit.dist = Math.min(orbit.dist, 38);
    select(id, true);
  }
  function planView(i) {
    setMode('orbit'); orbit.pol = 0.08; orbit.az = 0;
    if (i !== undefined) { showUpTo = i; applyVisibility(); syncFloorButtons(); }
    var L = H.levels[Math.min(showUpTo, H.levels.length - 1)]; orbit.ty = L.y;
  }
  function snapshot() {
    try { renderer.render(scene, camera); if (hq && post) post.comp.render(); return canvas.toDataURL('image/jpeg', 0.85); } catch (e) { return null; }
  }
  window.addEventListener('message', function (e) {
    var m = e.data; if (!m || typeof m !== 'object' || e.source !== window.parent) return;
    if (e.origin !== location.origin) return;
    switch (m.type) {
      case 'setItems':
        H.myFurniture = (m.items || []).filter(function (it) { return it && it.id && it.type; });
        if (LM.on && furnish === 'mine') setBaked(false);
        LM.texs.mine = false; rebuildMine(); if (furnish !== 'mine' && m.show !== false) setFurnish('mine');
        break;
      case 'select': select(m.id, true); break;
      case 'focus': focusItem(m.id); break;
      case 'place': ED.placing = m.id; canvas.style.cursor = 'copy'; if (mode === 'photo') setMode('orbit'); break;
      case 'cancelPlace': ED.placing = null; canvas.style.cursor = ''; break;
      case 'setEdit': ED.edit = !!m.on; if (!ED.edit) { ED.placing = null; select(null, true); } break;
      case 'setMode': if (m.mode === 'plan') planView(m.floor); else setMode(m.mode); send('mode', { mode: m.mode }); break;
      case 'setMeasures': setMeasures(!!m.on); break;
      case 'goRoom': goRoom(m.name); break;
      case 'showFloor':
        if (mode === 'walk') goRoom(defaultSpot[levelIds[m.index]]); else { showUpTo = m.index; applyVisibility(); if (orbit.pol < 0.1) orbit.ty = H.levels[Math.min(m.index, H.levels.length - 1)].y; }
        syncFloorButtons(); break;
      case 'setFurnish': setFurnish(m.value); break;
      case 'setQuality': setQuality(!!m.on); break;
      case 'snapshot': send('snapshot', { id: m.id, dataUrl: snapshot() }); break;
    }
  });
  window.addEventListener('keydown', function (e) {
    if (!ED.edit || !ED.sel || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.code === 'Escape') select(null);
    else if (e.code === 'KeyR' || e.code === 'Delete' || e.code === 'Backspace') send('key', { id: ED.sel, key: e.code, shift: e.shiftKey });
  });
  if (EMBED) document.body.classList.add('embed');
  send('ready', {
    rooms: H.rooms.map(function (r) { return { name: r.name, level: r.level }; }),
    levels: H.levels.map(function (L) { return { id: L.id, name: L.name, h: L.h }; }),
    photos: photoRooms.length > 0, measures: measItems.length > 0, mobile: MOBILE
  });
  window.__house = { scene: scene, camera: camera, sky: sky, setGame: function (on) { game = on; document.body.dataset.game = on ? '1' : '0'; freeSpot(); }, sim: function (sec) { keys.KeyW = true; for (var i = 0; i < sec * 60; i++) step(1 / 60); keys.KeyW = false; return [me.x.toFixed(1), me.d.toFixed(1), me.feet.toFixed(2)].join(' '); }, me: me, orbit: orbit, goRoom: goRoom, setMode: setMode, pano: pano, showPano: showPano, LM: LM, setBaked: setBaked, setFurnish: setFurnish, setMeasures: setMeasures, rebuildMine: rebuildMine, select: select, ED: ED, setShow: function (i) { showUpTo = i; applyVisibility(); syncFloorButtons(); } };
  requestAnimationFrame(frame);
})();
