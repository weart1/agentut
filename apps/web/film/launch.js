// The launch film: a scene for Three.js, first written by GPT-6.3 Astra from our brief, then finished here. draw(t) depends on the time alone.
window.LONG = 16;

export function create({ THREE: T, RoundedBoxGeometry, RoomEnvironment, canvas, W, H }) {
  const renderer = new T.WebGLRenderer({
    canvas, antialias: true, alpha: false, preserveDrawingBuffer: true,
    powerPreference: "high-performance"
  });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = false;

  const scene = new T.Scene();
  const aspect = W / H, portrait = H > W;
  const camera = new T.PerspectiveCamera(32, aspect, .1, 100);
  const PI = Math.PI, TAU = PI * 2;
  const ink = "#0b1230", blue = "#1453ff", violet = "#7424ff";
  const white = "#ffffff", sky = "#00b4ff";
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const mix = (a, b, u) => a + (b - a) * u;
  const smooth = x => (x = clamp(x), x * x * (3 - 2 * x));
  const ease = (t, a, b) => smooth((t - a) / (b - a));
  const out = x => 1 - Math.pow(1 - clamp(x), 4);
  const spring = x => {
    x = clamp(x);
    return x === 1 ? 1 : 1 - Math.exp(-6.6 * x) * Math.cos(9.3 * x) * (1 - x * x);
  };
  const enter = (t, a, d) => spring((t - a) / d);
  function key(t, times, values) {
    if (t <= times[0]) return values[0];
    for (let i = 1; i < times.length; i++) {
      if (t <= times[i]) return mix(values[i - 1], values[i], ease(t, times[i - 1], times[i]));
    }
    return values[values.length - 1];
  }

  const pmrem = new T.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, .04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.62;
  if (room.dispose) room.dispose();
  pmrem.dispose();

  const hemi = new T.HemisphereLight(0xffffff, 0xc6cbff, 0.55);
  scene.add(hemi);
  function light(color, intensity, x, y, z) {
    const l = new T.DirectionalLight(color, intensity);
    l.position.set(x, y, z);
    scene.add(l);
    return l;
  }
  light(0xfffaff, 1.7, -4, 7, 5);
  light(0xc2d6ff, 1.1, 5, 3, -3);
  light(0xffe9d0, .65, 4, -1, 4);

  const planeGeometry = new T.PlaneGeometry(1, 1);
  const geometryCache = new Map();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  function group(parent = scene, x = 0, y = 0, z = 0) {
    const g = new T.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  }
  function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
    const m = new T.Mesh(geometry, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  function cached(id, make) {
    if (!geometryCache.has(id)) geometryCache.set(id, make());
    return geometryCache.get(id);
  }
  function physical(color, metalness = .1, roughness = .23, extra = {}) {
    return new T.MeshPhysicalMaterial({
      color, metalness, roughness, clearcoat: .85, clearcoatRoughness: .13,
      envMapIntensity: 1.35, ...extra
    });
  }
  function basic(color) {
    return new T.MeshBasicMaterial({ color, toneMapped: false });
  }
  const chrome = physical("#c2c8e0", .92, .16, { envMapIntensity: 1.75 });
  const pearl = physical("#f4f6ff", .42, .19);
  const polished = physical("#ffffff", .18, .16);
  const cobalt = physical("#1045fa", .2, .2);
  const deepBlue = physical("#082aa8", .26, .19);
  const cyan = physical("#18c9ff", .32, .16);
  const purple = physical("#7424ff", .23, .19);
  const gold = physical("#ffb51e", .72, .19, { envMapIntensity: 1.65 });
  const lightGold = physical("#ffdb64", .65, .16);
  const emerald = physical("#00a962", .25, .18);
  const mint = physical("#42efab", .32, .17);

  function box(parent, w, h, d, r, material, x = 0, y = 0, z = 0, segments = 4) {
    const id = `b${w},${h},${d},${r},${segments}`;
    const geo = cached(id, () => new RoundedBoxGeometry(w, h, d, segments, Math.min(r, w / 2, h / 2, d / 2)));
    return mesh(parent, geo, material, x, y, z);
  }
  function ball(parent, r, material, x, y, z) {
    const m = mesh(parent, cached("ball", () => new T.SphereGeometry(1, 32, 20)), material, x, y, z);
    m.scale.setScalar(r);
    return m;
  }
  function cylinder(parent, radius, depth, material, x = 0, y = 0, z = 0, bevel = .035) {
    const id = `c${radius},${depth},${bevel}`;
    const geo = cached(id, () => {
      const p = [], r = radius, h = depth / 2, b = Math.min(bevel, h * .95);
      p.push(new T.Vector2(0, -h), new T.Vector2(r - b, -h));
      for (let i = 1; i <= 5; i++) {
        const a = -PI / 2 + i * PI / 10;
        p.push(new T.Vector2(r - b + b * Math.cos(a), -h + b + b * Math.sin(a)));
      }
      for (let i = 0; i <= 5; i++) {
        const a = i * PI / 10;
        p.push(new T.Vector2(r - b + b * Math.cos(a), h - b + b * Math.sin(a)));
      }
      p.push(new T.Vector2(0, h));
      return new T.LatheGeometry(p, 64);
    });
    return mesh(parent, geo, material, x, y, z);
  }
  function torus(parent, radius, tube, material, x = 0, y = 0, z = 0) {
    return mesh(parent, cached(`t${radius},${tube}`, () => new T.TorusGeometry(radius, tube, 12, 64)), material, x, y, z);
  }
  function rod(parent, a, b, r, material) {
    const va = new T.Vector3(...a), vb = new T.Vector3(...b);
    const dir = vb.clone().sub(va);
    const m = cylinder(parent, r, dir.length(), material, 0, 0, 0, r * .6);
    m.position.copy(va).lerp(vb, .5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
    ball(parent, r, material, ...a);
    ball(parent, r, material, ...b);
    return m;
  }

  function textureCanvas(w, h, paint) {
    const c = document.createElement("canvas");
    c.width = Math.ceil(w);
    c.height = Math.ceil(h);
    const ctx = c.getContext("2d");
    if (paint) paint(ctx, c.width, c.height);
    const texture = new T.CanvasTexture(c);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = maxAniso;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.magFilter = T.LinearFilter;
    return { c, ctx, texture };
  }
  function plane(parent, w, h, material, x = 0, y = 0, z = 0, order = 0) {
    const m = mesh(parent, planeGeometry, material, x, y, z);
    m.scale.set(w, h, 1);
    m.renderOrder = order;
    return m;
  }
  function image(parent, texture, w, h, x, y, z, order = 5) {
    return plane(parent, w, h, new T.MeshBasicMaterial({
      map: texture, transparent: true, depthWrite: false, toneMapped: false,
      side: T.FrontSide
    }), x, y, z, order);
  }
  function rounded(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  const studio = textureCanvas(1024, 1024, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w * .24, h);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(.42, "#fbfcff");
    g.addColorStop(1, "#eff1fa");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    const r = c.createRadialGradient(w * .47, h * .42, 0, w * .47, h * .42, w * .67);
    r.addColorStop(0, "rgba(255,255,255,.9)");
    r.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = r;
    c.fillRect(0, 0, w, h);
  });
  scene.background = studio.texture;

  const shadowMap = textureCanvas(512, 512, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, "rgba(21,22,76,.88)");
    g.addColorStop(.3, "rgba(34,37,103,.64)");
    g.addColorStop(.62, "rgba(59,60,143,.25)");
    g.addColorStop(.85, "rgba(86,91,168,.06)");
    g.addColorStop(1, "rgba(91,95,184,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  }).texture;
  function shadow(parent, w, h, x, y, z, opacity = .5, order = -5) {
    const m = image(parent, shadowMap, w, h, x, y, z, order);
    m.material.opacity = opacity;
    return m;
  }

  function label(parent, text, size, x, y, z, opts = {}) {
    const {
      color = white, weight = 600, width = 0, align = "center",
      order = 12, dynamic = false, caret = false
    } = opts;
    const density = 310;
    const px = Math.max(48, Math.round(size * density));
    const probe = document.createElement("canvas").getContext("2d");
    const font = `${weight} ${px}px "Agentut Sans", sans-serif`;
    probe.font = font;
    const natural = probe.measureText(text || " ").width / px * size;
    const ww = width || natural + size * .28;
    const hh = size * 1.55;
    const { c, ctx, texture } = textureCanvas(Math.max(8, ww * px / size), hh * px / size);
    const m = image(parent, texture, ww, hh, x, y, z, order);
    let last = null;
    function set(value, showCaret = false) {
      const id = value + (showCaret ? "\u0001" : "\u0000");
      if (last === id) return;
      last = id;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.font = font;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = color;
      const measure = ctx.measureText(value);
      const max = c.width - px * (caret ? .18 : .08);
      const scale = Math.min(1, max / Math.max(1, measure.width));
      const tw = measure.width * scale;
      const xx = align === "left" ? px * .025 : align === "right" ? c.width - tw - px * .025 : (c.width - tw) / 2;
      const metrics = ctx.measureText("Hg");
      const yy = c.height / 2 + ((metrics.actualBoundingBoxAscent || px * .75) - (metrics.actualBoundingBoxDescent || px * .2)) / 2;
      ctx.save();
      ctx.translate(xx, yy);
      ctx.scale(scale, 1);
      ctx.fillText(value, 0, 0);
      ctx.restore();
      if (showCaret) {
        ctx.fillStyle = blue;
        ctx.fillRect(xx + tw + px * .045, yy - px * .79, Math.max(3, px * .055), px * .97);
      }
      texture.needsUpdate = true;
    }
    set(text);
    m.userData.set = set;
    m.userData.width = ww;
    return m;
  }

  const logoTexture = textureCanvas(512, 512, (c, w, h) => {
    c.scale(w / 200, h / 200);
    const g = c.createLinearGradient(8, 5, 190, 196);
    g.addColorStop(0, "#008eff");
    g.addColorStop(.38, blue);
    g.addColorStop(1, violet);
    rounded(c, 0, 0, 200, 200, 46);
    c.fillStyle = g;
    c.fill();
    c.translate(100, 100);
    c.strokeStyle = white;
    c.lineWidth = 17;
    c.lineJoin = c.lineCap = "round";
    c.beginPath();
    c.moveTo(-36, 40); c.lineTo(0, -40); c.lineTo(36, 40);
    c.moveTo(-22, 16); c.lineTo(24, 16);
    c.stroke();
  }).texture;
  function mark(parent, size, x, y, z) {
    return image(parent, logoTexture, size, size, x, y, z, 13);
  }

  const vertex = `
    varying vec2 vUv;
    void main(){
      vUv=uv;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`;
  const faceFragment = `
    varying vec2 vUv;
    uniform vec2 uSize;
    uniform float uRadius;
    uniform float uDark;
    uniform vec2 uTilt;
    uniform float uArc;
    float sd(vec2 p,vec2 b,float r){
      vec2 q=abs(p)-b+r;
      return min(max(q.x,q.y),0.)+length(max(q,0.))-r;
    }
    float bell(float x,float w){return exp(-x*x/(w*w));}
    void main(){
      vec2 uv=vUv;
      vec2 p=(uv-.5)*uSize;
      float d=sd(p,uSize*.5,uRadius);
      float aa=max(fwidth(d),.0001);
      if(d>aa) discard;
      vec3 col;
      float x=uv.x,y=uv.y;
      if(uDark>.5){
        vec3 c1=vec3(.012,.017,.052);
        vec3 c2=vec3(.003,.004,.020);
        vec3 c3=vec3(.012,.008,.070);
        col=mix(c1,c2,smoothstep(.0,.86,x));
        col=mix(col,c3,.62*(1.-y));
        col+=vec3(.013,.012,.022)*pow(1.-x,3.);
        vec2 q=vec2((x-.82-uTilt.x*.22)*uSize.x/uSize.y,
                    y-1.235-uTilt.y*.19);
        q.y+=q.x*.14;
        float r=length(q*vec2(.87,1.));
        float v=r-.305;
        float mask=smoothstep(.20,.77,y)*smoothstep(.02,.47,x)*uArc;
        vec3 spectrum=vec3(0.);
        spectrum+=vec3(.07,.05,.14)*bell(v,.155);
        spectrum+=vec3(.62,.27,.52)*bell(v-.104,.026);
        spectrum+=vec3(.03,.13,.95)*bell(v-.058,.049);
        spectrum+=vec3(.045,.105,.55)*bell(v-.031,.032);
        spectrum+=vec3(1.,.17,.028)*bell(v+.008,.025);
        spectrum+=vec3(1.,.77,.10)*bell(v+.034,.025);
        spectrum+=vec3(1.,.98,.93)*(1.-smoothstep(-.065,-.026,v));
        spectrum+=vec3(.62,.58,.7)*bell(v+.055,.015);
        col+=spectrum*mask;
        vec2 b=vec2((x-.2+uTilt.x*.19)*uSize.x/uSize.y,y+.052+uTilt.y*.06);
        float glow=length(b*vec2(.76,1.25));
        col+=vec3(.2,.21,.39)*exp(-glow*glow*16.);
        col+=vec3(1.,1.,1.25)*exp(-glow*glow*105.);
        float s=(y-.69+x*.28+uTilt.x*.35);
        col+=vec3(.009,.009,.015)*bell(s,.16);
      }else{
        col=mix(vec3(.79,.817,.91),vec3(1.),y*.76+.18);
        col+=vec3(.065,.06,.065)*bell(x+y*.18-.22,.29);
        col-=vec3(.025,.026,.012)*smoothstep(.55,1.,x)*(1.-y);
        col+=vec3(.06)*bell(y+x*.26-.94,.13);
      }
      float line=bell(d+.025,.012+aa*.35);
      float edge=exp(min(0.,d)*28.);
      col=mix(col,vec3(.53,.61,.88),edge*.24);
      col+=vec3(.54,.59,.76)*line*(.46+.35*y);
      col+=vec3(.26,.28,.38)*bell(d+.006,.008);
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`;

  function shapeGeometry(w, h, radius, depth) {
    return cached(`s${w},${h},${radius},${depth}`, () => {
      const s = new T.Shape(), x = -w / 2, y = -h / 2;
      const r = Math.min(radius, w / 2, h / 2);
      s.moveTo(x + r, y);
      s.lineTo(x + w - r, y);
      s.absarc(x + w - r, y + r, r, -PI / 2, 0, false);
      s.lineTo(x + w, y + h - r);
      s.absarc(x + w - r, y + h - r, r, 0, PI / 2, false);
      s.lineTo(x + r, y + h);
      s.absarc(x + r, y + h - r, r, PI / 2, PI, false);
      s.lineTo(x, y + r);
      s.absarc(x + r, y + r, r, PI, PI * 1.5, false);
      const b = Math.min(.055, depth * .23, r * .24);
      const geo = new T.ExtrudeGeometry(s, {
        depth: depth - b * 2, bevelEnabled: true, bevelSegments: 4,
        steps: 1, bevelSize: b, bevelThickness: b, curveSegments: 9
      });
      geo.translate(0, 0, -depth / 2 + b);
      return geo;
    });
  }

  function slab(parent, w, h, dark = true, r = .48, depth = .29, arc = 1) {
    const g = group(parent);
    const under = group(g);
    shadow(under, w * 1.39, h * 1.48, .10, -.29, -depth - .10, .44);
    shadow(under, w * 1.18, h * .91, .02, -.37, -depth - .085, .49);
    const shell = mesh(g, shapeGeometry(w, h, r, depth), chrome, 0, 0, -depth / 2);
    const rim = mesh(g, shapeGeometry(w - .058, h - .058, r - .029, .105), pearl, 0, 0, -.026);
    const fw = w - .12, fh = h - .12;
    const uniforms = {
      uSize: { value: new T.Vector2(fw, fh) },
      uRadius: { value: r - .06 },
      uDark: { value: dark ? 1 : 0 },
      uTilt: { value: new T.Vector2() },
      uArc: { value: arc }
    };
    const mat = new T.ShaderMaterial({
      vertexShader: vertex, fragmentShader: faceFragment, uniforms,
      toneMapped: false
    });
    const face = plane(g, fw, fh, mat, 0, 0, .033);
    g.userData.tilt = (x, y) => uniforms.uTilt.value.set(x, y);
    g.userData.arc = uniforms.uArc;
    g.userData.face = face;
    return g;
  }

  const panelCache = new Map();
  function panel(parent, w, h, r, x, y, z, style = "white", order = 3) {
    const id = [w, h, r, style].join("/");
    if (!panelCache.has(id)) {
      const density = 220;
      const tex = textureCanvas(w * density, h * density, (c, cw, ch) => {
        const p = Math.max(1.5, density * .009);
        const colors = {
          white: ["#ffffff", "#f1f3ff", "#d4d9ec", "#ffffff", "#aab3d2"],
          black: ["#27293b", "#0c0d19", "#050612", "#7c819d", "#272e56"],
          chip: ["#596079", "#373b54", "#292d49", "#e8ebff", "#a5add3"],
          cream: ["#fffdf3", "#ffefce", "#ffe0b3", "#ffffff", "#d8ad79"],
          mint: ["#f0fff9", "#cefae9", "#a2ead9", "#ffffff", "#72bfa9"],
          blue: ["#66caff", "#275fff", "#1334df", "#9de6ff", "#102dd8"],
          track: ["#444967", "#343951", "#242941", "#777d9f", "#252944"],
          active: ["#6aebff", "#209bff", "#334aff", "#94eeff", "#1b60ff"],
          silver: ["#ffffff", "#fafbff", "#eceffa", "#ffffff", "#aeb6d0"]
        }[style];
        const g = c.createLinearGradient(0, 0, cw * .19, ch);
        g.addColorStop(0, colors[0]);
        g.addColorStop(.48, colors[1]);
        g.addColorStop(1, colors[2]);
        rounded(c, p, p, cw - p * 2, ch - p * 2, r * density);
        c.fillStyle = g;
        c.fill();
        const b = c.createLinearGradient(0, 0, 0, ch);
        b.addColorStop(0, colors[3]); b.addColorStop(1, colors[4]);
        c.strokeStyle = b;
        c.lineWidth = p * 1.65;
        c.stroke();
        if (h > .18) {
          const sheen = c.createLinearGradient(0, 0, 0, ch * .43);
          sheen.addColorStop(0, "rgba(255,255,255,.21)");
          sheen.addColorStop(1, "rgba(255,255,255,0)");
          c.fillStyle = sheen;
          c.fill();
        }
      }).texture;
      panelCache.set(id, tex);
    }
    return image(parent, panelCache.get(id), w, h, x, y, z, order);
  }
  function button(parent, text, w, h, x, y, z, dark = false, size = .27) {
    const g = group(parent, x, y, z);
    shadow(g, w * 1.25, h * 1.8, 0, -.075, -.015, dark ? .6 : .33, 4);
    panel(g, w, h, h / 2, 0, 0, 0, dark ? "black" : "silver", 6);
    label(g, text, size, 0, .009, .015, {
      color: dark ? white : ink, weight: 650, width: w - .19, order: 12
    });
    return g;
  }

  function arrow(parent, x, y, z, length, color = white) {
    const g = group(parent, x, y, z);
    const tex = textureCanvas(150, 150, (c, w, h) => {
      c.lineCap = c.lineJoin = "round";
      c.strokeStyle = color;
      c.lineWidth = 12;
      c.beginPath();
      c.moveTo(15, 75); c.lineTo(132, 75);
      c.moveTo(80, 23); c.lineTo(132, 75); c.lineTo(80, 127);
      c.stroke();
    }).texture;
    image(g, tex, length, length, 0, 0, 0, 15);
    return g;
  }

  // The first two beats share one continuously widening glass body.
  const intro = group();
  const hero = slab(intro, 8.65, 5.05, true, .62, .34);
  const identity = group(intro, 0, .02, .08);
  mark(identity, 1.16, -2.02, .26, .02);
  label(identity, "Agentut", 1.04, .63, .28, .025, { weight: 600, width: 3.83 });
  label(identity, "Sell the agent you built", .325, 0, -.68, .02, { weight: 500 });

  const form = group(intro, 0, 0, .085);
  mark(form, .43, -3.57, 1.81, .025);
  label(form, "Agentut", .325, -2.65, 1.82, .03, { weight: 600, width: 1.26 });
  label(form, "Where does your agent live?", .515, 0, .87, .025, {
    weight: 600, width: 7.36
  });
  shadow(form, 8.05, 1.42, 0, -.31, .005, .62, 1);
  panel(form, 7.38, .98, .39, 0, -.17, .025, "white");
  const address = label(form, "", .322, -.79, -.155, .065, {
    color: ink, weight: 550, width: 5.18, align: "left", dynamic: true, caret: true
  });
  const check = button(form, "Check", 1.48, .72, 2.81, -.17, .065, true, .31);
  const chips = [];
  [
    ["n8n", .95, -1.32],
    ["Dify", 1.02, -.22],
    ["Langflow", 1.59, 1.2]
  ].forEach(([s, w, x]) => {
    const g = group(form, x, -1.25, .04);
    panel(g, w, .52, .26, 0, 0, 0, "chip");
    label(g, s, .235, 0, .005, .02, { weight: 550, width: w - .14 });
    chips.push(g);
  });

  // Product sculptures.
  function envelope(parent) {
    const g = group(parent);
    box(g, 1.72, 1.18, .29, .14, cobalt);
    box(g, 1.60, 1.06, .17, .08, polished, 0, .015, .115);
    rod(g, [-.72, .40, .23], [0, -.13, .255], .059, cobalt);
    rod(g, [0, -.13, .255], [.72, .40, .23], .059, cobalt);
    rod(g, [-.72, -.42, .216], [-.25, -.015, .22], .032, cyan);
    rod(g, [.72, -.42, .216], [.25, -.015, .22], .032, cyan);
    const seal = cylinder(g, .155, .085, physical("#ff6a0d", .23, .18), 0, -.11, .30);
    seal.rotation.x = PI / 2;
    return g;
  }
  function parcel(parent) {
    const g = group(parent);
    box(g, 1.45, 1.31, 1.22, .115, cobalt);
    box(g, 1.49, .35, 1.26, .075, deepBlue, 0, .485, 0);
    box(g, 1.48, .31, 1.27, .075, cobalt, 0, .52, 0);
    box(g, .32, 1.34, 1.26, .045, cyan, 0, 0, 0);
    box(g, .33, .045, 1.29, .019, cyan, 0, .681, 0);
    box(g, .34, .37, .036, .014, cyan, 0, .5, .64);
    box(g, .42, .28, .031, .014, polished, .39, -.25, .624);
    for (let i = 0; i < 5; i++) {
      box(g, .018 + (i % 2) * .014, .14, .012, .004, deepBlue, .265 + i * .059, -.25, .646);
    }
    return g;
  }
  function bubble(parent) {
    const g = group(parent);
    const body = mesh(g, shapeGeometry(1.65, 1.10, .40, .48), purple);
    const tailShape = new T.Shape();
    tailShape.moveTo(-.52, -.28);
    tailShape.quadraticCurveTo(-.36, -.58, -.57, -.82);
    tailShape.quadraticCurveTo(-.15, -.78, .12, -.38);
    tailShape.lineTo(-.52, -.28);
    const tail = new T.ExtrudeGeometry(tailShape, {
      depth: .26, bevelEnabled: true, bevelThickness: .055,
      bevelSize: .045, bevelSegments: 4, curveSegments: 12
    });
    mesh(g, tail, purple, 0, 0, -.16);
    for (let i = -1; i <= 1; i++) {
      const b = ball(g, .112, polished, i * .38, .025, .26);
      b.scale.z *= .75;
    }
    return g;
  }

  const gallery = group();
  const cards = [];
  for (let i = 0; i < 3; i++) {
    const center = i === 1;
    const root = group(gallery);
    const glass = slab(root, 3.26, 4.67, center, .43, .26, center ? .92 : 0);
    const content = group(root, 0, 0, .065);
    shadow(content, 2.45, .59, 0, .04, .012, .62, 2);
    const toy = [envelope, parcel, bubble][i](content);
    toy.position.set(0, .98, .70);
    const fg = center ? white : ink;
    label(content, ["Office", "Retail", "Support"][i], .242, 0, -.30, .025, {
      color: center ? "#ced6ff" : "#606881", weight: 550
    });
    label(content, ["Mail Helper", "Order Desk", "Night Chat"][i], .405, 0, -.79, .03, {
      color: fg, weight: 750, width: 2.85
    });
    const btn = button(content, center ? "Set a price" : "Draft ready", 2.36, .66, 0, -1.67, .045, false, .275);
    cards.push({ root, glass, content, toy, btn });
  }

  const pricing = group();
  const priceGlass = slab(pricing, 8.18, 4.87, true, .61, .32, .89);
  const priceUI = group(pricing, 0, 0, .08);
  label(priceUI, "Name your price", .54, 0, 1.42, .015, { weight: 650 });
  const number = label(priceUI, "$24", 1.27, -.72, .36, .025, {
    weight: 800, width: 2.76, dynamic: true
  });
  label(priceUI, "a month", .39, 1.37, .18, .025, { weight: 500, width: 1.85 });
  const trackY = -.76, trackW = 5.85;
  panel(priceUI, trackW, .175, .087, 0, trackY, .02, "track");
  const fill = panel(priceUI, trackW, .175, .087, 0, trackY, .035, "active", 5);
  const knob = group(priceUI, 0, trackY, .15);
  shadow(knob, .93, .70, .04, -.10, -.09, .8, 6);
  const knobBack = cylinder(knob, .305, .14, chrome);
  knobBack.rotation.x = PI / 2;
  const knobFace = cylinder(knob, .264, .145, polished, 0, 0, .043);
  knobFace.rotation.x = PI / 2;
  const knobBlue = cylinder(knob, .158, .08, cobalt, 0, 0, .115);
  knobBlue.rotation.x = PI / 2;
  const left = label(priceUI, "About $18.54 is left for you. Estimate", .302, 0, -1.58, .025, {
    weight: 500, color: "#e2e6ff", width: 6.95
  });

  function coinStack(parent) {
    const g = group(parent);
    const coins = [];
    for (let i = 0; i < 5; i++) {
      const c = group(g, Math.sin(i * 1.9) * .035, -.53 + i * .184, Math.cos(i * 2.4) * .025);
      cylinder(c, .705, .18, gold);
      const rim = torus(c, .645, .025, lightGold, 0, .081, 0);
      rim.rotation.x = PI / 2;
      const rim2 = torus(c, .655, .018, lightGold, 0, -.066, 0);
      rim2.rotation.x = PI / 2;
      coins.push(c);
    }
    const top = group(g, .25, .68, .02);
    top.rotation.set(1.06, -.12, -.30);
    cylinder(top, .67, .17, gold);
    const edge = torus(top, .595, .032, lightGold, 0, .085, 0);
    edge.rotation.x = PI / 2;
    const face = cylinder(top, .525, .026, lightGold, 0, .087, 0);
    const dollar = label(top, "$", .69, 0, .108, 0, {
      color: "#a86609", weight: 850, width: .76, order: 14
    });
    dollar.rotation.x = -PI / 2;
    g.userData.coins = coins;
    g.userData.top = top;
    return g;
  }

  function medal(parent) {
    const g = group(parent);
    const star = new T.Shape();
    for (let i = 0; i < 96; i++) {
      const a = TAU * i / 96;
      const r = .90 + .045 * Math.cos(a * 12);
      if (!i) star.moveTo(r, 0);
      else star.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    star.closePath();
    const geo = new T.ExtrudeGeometry(star, {
      depth: .22, bevelEnabled: true, bevelThickness: .065, bevelSize: .05, bevelSegments: 4
    });
    mesh(g, geo, emerald, 0, 0, -.12);
    const disc = cylinder(g, .775, .18, emerald, 0, 0, .115);
    disc.rotation.x = PI / 2;
    torus(g, .716, .043, mint, 0, 0, .218);
    rod(g, [-.37, .01, .268], [-.105, -.265, .27], .091, polished);
    rod(g, [-.105, -.265, .27], [.405, .306, .27], .091, polished);
    return g;
  }

  const revenue = group();
  const receiptCards = [];
  for (let i = 0; i < 2; i++) {
    const root = group(revenue);
    const glass = slab(root, 3.81, 4.15, false, .46, .27, 0);
    const ui = group(root, 0, 0, .07);
    panel(ui, 3.43, 2.84, .32, 0, .415, .015, i ? "mint" : "cream");
    shadow(ui, 2.65, .65, 0, -.53, .035, .66, 5);
    const toy = i ? medal(ui) : coinStack(ui);
    toy.position.set(0, .47, .69);
    label(ui, i ? "Renewal" : "New buyer", .356, -.60, -1.45, .035, {
      color: ink, weight: 750, width: 2.12, align: "left"
    });
    button(ui, "$24", 1.02, .61, 1.14, -1.45, .045, false, .325);
    receiptCards.push({ root, glass, toy });
  }
  const service = group(revenue, 0, 2.48, .30);
  const serviceGlass = slab(service, 5.44, .83, true, .40, .17, .37);
  label(service, "Payments · Taxes · Refunds", .306, 0, .01, .075, {
    weight: 600, width: 4.98
  });

  const finish = group();
  const lockup = group(finish, 0, .97, 0);
  mark(lockup, 1.39, -2.44, 0, .04);
  label(lockup, "Agentut", 1.29, .78, .015, .04, {
    color: ink, weight: 600, width: 4.69
  });
  const tagline = label(finish, "You built the agent. We bring the checkout.", .404, 0, -.33, .04, {
    color: ink, weight: 550, width: 9.13
  });
  const cta = group(finish, 0, -1.56, 0);
  const ctaGlass = slab(cta, 4.06, .91, true, .445, .20, .46);
  label(cta, "Import your agent", .33, -.24, .01, .076, {
    weight: 600, width: 2.95
  });
  arrow(cta, 1.50, .008, .08, .30);

  // Cursor is rendered in a camera-facing layer, with its tip locked to world-space targets.
  const cursorScene = new T.Scene();
  const cursorCamera = new T.OrthographicCamera(-aspect, aspect, 1, -1, .1, 20);
  cursorCamera.position.z = 5;
  const pointer = group(cursorScene);
  const cursorTexture = textureCanvas(384, 456, (c, w, h) => {
    c.scale(w / 192, h / 228);
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(28, 20);
    c.lineTo(163, 123);
    c.lineTo(103, 131);
    c.lineTo(133, 194);
    c.lineTo(100, 209);
    c.lineTo(69, 145);
    c.lineTo(30, 186);
    c.closePath();
    c.shadowColor = "rgba(9,22,94,.65)";
    c.shadowBlur = 13;
    c.shadowOffsetY = 8;
    c.strokeStyle = "#ffffff";
    c.lineWidth = 10;
    c.stroke();
    c.shadowColor = "transparent";
    const g = c.createLinearGradient(29, 28, 125, 200);
    g.addColorStop(0, "#56cfff");
    g.addColorStop(.38, "#1453ff");
    g.addColorStop(1, "#2520bb");
    c.fillStyle = g;
    c.fill();
    c.strokeStyle = "#1a48dd";
    c.lineWidth = 2;
    c.stroke();
    c.beginPath();
    c.moveTo(36, 37); c.lineTo(37, 153);
    c.strokeStyle = "rgba(255,255,255,.64)";
    c.lineWidth = 3;
    c.stroke();
  }).texture;
  const pointerHeight = portrait ? .137 : .188;
  const pointerWidth = pointerHeight * 384 / 456;
  image(pointer, cursorTexture, pointerWidth, pointerHeight,
    pointerWidth * (.5 - 28 / 192), -pointerHeight * (.5 - 20 / 228), .03, 30);
  const ripple = group(cursorScene);
  const rippleTex = textureCanvas(256, 256, (c, w, h) => {
    c.beginPath();
    c.arc(128, 128, 113, 0, TAU);
    c.lineWidth = 9;
    c.strokeStyle = "#489aff";
    c.shadowBlur = 12;
    c.shadowColor = "#b9dfff";
    c.stroke();
    c.lineWidth = 3;
    c.strokeStyle = "#ffffff";
    c.stroke();
  }).texture;
  const ring = image(ripple, rippleTex, 1, 1, 0, 0, 0, 20);
  const projected = new T.Vector3();
  function target(object, x = 0, y = 0, z = 0) {
    projected.set(x, y, z);
    object.localToWorld(projected);
    projected.project(camera);
    return [projected.x * aspect, projected.y];
  }
  function cursorAt(x, y, size = 1, angle = 0, pulse = -1) {
    pointer.visible = true;
    pointer.position.set(x, y, 0);
    pointer.scale.setScalar(size);
    pointer.rotation.z = angle;
    if (pulse >= 0 && pulse < 1) {
      ripple.visible = true;
      ripple.position.set(x, y, 0);
      const d = (.055 + .29 * out(pulse)) * (portrait ? .75 : 1);
      ripple.scale.setScalar(d);
      ring.material.opacity = (1 - pulse) * .95;
    }
  }

  function pose(g, x, y, z, rx, ry, rz, s = 1) {
    g.position.set(x, y, z);
    g.rotation.set(rx, ry, rz, "YXZ");
    g.scale.setScalar(Math.max(.0001, s));
  }
  function show(g, a) {
    g.visible = a > .001;
    g.scale.setScalar(Math.max(.0001, a));
  }
  const url = "https://shop.example.com/mcp";
  const fovFactor = 2 * Math.tan(camera.fov * PI / 360);
  function frame(width, height, push = 1, x = 0, y = 0, roll = 0) {
    const visibleHeight = Math.max(height, width / aspect) / push;
    camera.position.set(x, y, visibleHeight / fovFactor);
    camera.rotation.set(0, 0, roll);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  renderer.autoClear = false;

  return function draw(time) {
    const t = clamp(Number.isFinite(time) ? time : 0, 0, 16);
    intro.visible = t < 5.43;
    gallery.visible = t >= 4.98 && t < 8.43;
    pricing.visible = t >= 7.97 && t < 10.99;
    revenue.visible = t >= 10.55 && t < 13.75;
    finish.visible = t >= 13.25;
    pointer.visible = false;
    ripple.visible = false;

    if (intro.visible) {
      const a = enter(t, -.035, 1.19);
      const b = ease(t, 1.75, 2.38);
      const flip = ease(t, 4.96, 5.41);
      const drift = ease(t, .75, 1.81);
      const rx = mix(.32, -.065, a) + .09 * b + .10 * flip;
      const ry = mix(-1.10, -.105, a) + .055 * drift + .12 * b - 2.34 * flip;
      const rz = mix(-.22, .078, a) - .095 * drift + .072 * b - .30 * flip;
      pose(intro, mix(-.86, 0, a) - 4.8 * flip, .05 + .43 * (1 - a) + 1.1 * flip,
        -1.9 * (1 - a) - 2.6 * flip, rx, ry, rz, 1 - .24 * flip);
      hero.scale.x = mix(.745, 1, b);
      hero.userData.tilt(ry + .13 * Math.sin(t * 2.1), rx + .09 * Math.cos(t * 1.7));
      hero.userData.arc.value = mix(1, .77, b);
      const old = 1 - ease(t, 1.72, 2.045);
      identity.visible = old > .001;
      identity.scale.setScalar(Math.max(.001, old * (.82 + .18 * a)));
      identity.position.y = .02 + .35 * (1 - old);
      const formIn = enter(t, 1.92, .61);
      form.visible = formIn > .001;
      form.scale.setScalar(Math.max(.001, formIn));
      form.position.y = -.26 * (1 - formIn);
      const typed = clamp((t - 2.35) / 1.48);
      const letters = Math.min(url.length, Math.floor(url.length * typed + .00001));
      address.userData.set(url.slice(0, letters), t < 4.47 && (typed < 1 || Math.floor(t * 3.8) % 2 === 0));
      chips.forEach((g, i) => show(g, enter(t, 2.15 + i * .07, .46)));
      check.scale.setScalar(key(t, [4.47, 4.6, 4.72, 4.90], [1, .89, 1.045, 1]));
    }

    if (gallery.visible) {
      const exit = ease(t, 7.97, 8.40);
      const focus = key(t, [5.6, 6.05, 6.55, 7.16], [0, .12, 1, 0]);
      pose(gallery, 0, .015, 0, 0, 0, 0);
      cards.forEach(({ root, glass, toy, btn }, i) => {
        const side = i - 1;
        const a = enter(t, 5.015 + Math.abs(side) * .105 + (i === 2 ? .055 : 0), .85);
        const away = ease(t, 7.96 + (2 - i) * .028, 8.38);
        const x = side * (3.63 + .34 * focus) + (1 - a) * (side * 3.8 + 1.75) + away * (side * 4.8 - 2.1);
        const y = -.015 - .09 * Math.abs(side) + (1 - a) * (i === 0 ? 3.7 : -4.4) + away * (i === 2 ? 5.1 : -5.6);
        const rx = -.06 + .24 * (1 - a) + away * .55;
        const ry = -side * .14 + (1 - a) * (i === 0 ? -1.4 : 1.47)
          + .04 * Math.sin((t - 5) * 2.9 + i) + away * 1.9;
        const rz = -side * .105 + (i === 1 ? .025 : 0)
          + (1 - a) * (side * .48 - .29) + away * (side * .7 - .26);
        pose(root, x, y, (i === 1 ? .31 : -.16) + (i === 1 ? .34 : -.38) * focus - 1.6 * (1 - a) - away * 2,
          rx, ry, rz, 1 - .16 * (1 - a) - .22 * exit);
        glass.userData.tilt(ry, rx + .09 * Math.sin(t * 2.8));
        const toyIn = enter(t, 5.13 + Math.abs(side) * .115, .70);
        const float = Math.sin((t - 5.3) * 3.35 + i * 1.5);
        toy.position.y = .96 + .045 * float + .34 * (1 - toyIn);
        toy.position.z = .73 + .12 * focus + .38 * (1 - toyIn);
        toy.scale.setScalar(Math.max(.001, toyIn * (i === 1 ? .93 : .96)));
        toy.rotation.set(
          i === 1 ? .26 + .055 * float : -.08 + .09 * float,
          (i === 1 ? -.43 : i === 0 ? .28 : -.29) + .11 * Math.sin(t * 2.1 + i) + .7 * (1 - toyIn),
          (i === 1 ? -.075 : i === 0 ? .12 : -.105) + .055 * float
        );
        btn.scale.setScalar(i === 1 ? key(t, [7.46, 7.6, 7.72, 7.89], [1, .88, 1.045, 1]) : 1);
      });
    }

    const drag = ease(t, 8.93, 9.98);
    const progress = mix(.14, .84, drag);
    if (pricing.visible) {
      const a = enter(t, 8.005, .78);
      const leave = ease(t, 10.56, 10.97);
      const rx = mix(.30, -.045, a) + .05 * drag - .45 * leave;
      const ry = mix(1.36, -.075, a) + .12 * drag + 1.86 * leave;
      const rz = mix(.37, -.055, a) + .085 * drag + .48 * leave;
      pose(pricing, (1 - a) * 4.1 + 5.5 * leave, -.16 * (1 - a) + 2.3 * leave,
        -2.2 * (1 - a) - 2 * leave, rx, ry, rz, 1 - .22 * (1 - a) - .25 * leave);
      priceGlass.userData.tilt(ry + .14 * drag, rx - .07 * drag);
      const uiIn = enter(t, 8.11, .55);
      show(priceUI, uiIn);
      priceUI.position.y = -.17 * (1 - uiIn);
      const price = Math.round(9 + 15 * drag);
      number.userData.set("$" + price);
      // The same count as the calculator on the page: payment fee, 10% for runs, 10% commission.
      left.userData.set(`About $${((price - price * .029 - .3 - price * .1) * .9).toFixed(2)} is left for you. Estimate`);
      const knobX = trackW * (progress - .5);
      knob.position.x = knobX;
      knob.scale.setScalar(key(t, [8.68, 8.88, 9.05, 9.98, 10.09, 10.28], [1, .91, 1.08, 1.08, .96, 1]));
      fill.scale.x = trackW * progress;
      fill.position.x = -trackW * (1 - progress) / 2;
    }

    if (revenue.visible) {
      const depart = ease(t, 13.18, 13.72);
      const bump = key(t, [10.6, 11.34, 11.91, 12.63, 13.19], [0, .05, -.028, .025, 0]);
      pose(revenue, 0, -.035, 0, 0, 0, bump * .27);
      receiptCards.forEach(({ root, glass, toy }, i) => {
        const side = i ? 1 : -1;
        const a = enter(t, 10.60 + i * .24, .83);
        const leave = ease(t, 13.17 + i * .055, 13.69);
        const tx = portrait ? 2.025 : 2.21;
        const rx = -.07 + .36 * (1 - a) + .37 * leave;
        const ry = -side * .10 + side * 1.24 * (1 - a) + side * 1.1 * leave;
        const rz = -side * .072 + .015 * Math.sin(t * 3 + i) + side * .53 * (1 - a) + side * .63 * leave;
        pose(root, side * tx + side * 4.1 * (1 - a) + side * 6.1 * leave,
          -.53 + (i ? -3.3 : 3.75) * (1 - a) + (i ? 2.4 : -2.7) * leave,
          (i ? .13 : 0) - 1.6 * (1 - a) - 1.2 * leave, rx, ry, rz, 1 - .16 * (1 - a) - .22 * depart);
        glass.userData.tilt(ry, rx);
        const b = enter(t, 10.74 + .24 * i, .65);
        toy.scale.setScalar(Math.max(.001, b * (i ? 1.02 : .94)));
        toy.position.y = .48 + .044 * Math.sin(t * 3.8 + i) + .6 * (1 - b);
        toy.position.z = .70 + .36 * (1 - b);
        toy.rotation.set(i ? -.13 : .24, (i ? -.31 : -.21) + .1 * Math.sin(t * 3 + i) + 1.2 * (1 - b),
          i ? -.09 + .08 * Math.cos(t * 3) : -.04);
        if (!i) {
          toy.userData.coins.forEach((coin, j) => {
            const c = enter(t, 10.76 + j * .052, .48);
            coin.position.y = -.53 + j * .184 + 1.05 * (1 - c);
            coin.scale.setScalar(Math.max(.001, c));
          });
          const c = enter(t, 11.00, .66);
          const top = toy.userData.top;
          top.position.y = .68 + .95 * (1 - c);
          top.rotation.x = 1.06 + 1.85 * (1 - c) + .07 * Math.sin(t * 4);
          top.rotation.z = -.30 + .15 * Math.cos(t * 3.1);
          top.scale.setScalar(Math.max(.001, c));
        }
      });
      const a = enter(t, 10.79, .71);
      pose(service, 0, 2.38 + 1.85 * (1 - a) + depart * 3.5, .30,
        -.055, -.06, -.025 + .19 * (1 - a), a * (1 - depart));
      serviceGlass.userData.tilt(-.09, .035);
    }

    if (finish.visible) {
      const a = enter(t, 13.28, .83);
      const b = enter(t, 13.54, .68);
      const c = enter(t, 13.79, .81);
      pose(finish, 0, 0, 0, 0, 0, 0);
      pose(lockup, 0, .97 + .45 * (1 - a), 0, 0, -.30 * (1 - a), .045 * (1 - a), a);
      tagline.visible = b > .001;
      tagline.scale.set(tagline.userData.width * Math.max(.001, b), .404 * 1.55 * Math.max(.001, b), 1);
      tagline.position.y = -.33 - .32 * (1 - b);
      pose(cta, 0, -1.56 - .48 * (1 - c), 0, .18 * (1 - c), -.30 * (1 - c), .035 * (1 - c), c);
      ctaGlass.userData.tilt(-.16, .04);
    }

    // Camera framing is specified in world-space extents for both delivery ratios.
    if (t < 5) {
      const push = key(t,
        [0, .57, 1.15, 1.75, 2.39, 2.71, 3.53, 4.19, 4.71, 5],
        portrait
          ? [.88, 1.025, 1, 1, 1.07, 1.035, 1.04, 1, 1, .96]
          : [.85, 1.045, .99, 1.02, 1.29, 1.235, 1.24, .97, 1, 1.07]);
      const morph = ease(t, 1.75, 2.35);
      const width = mix(7.86, 9.87, morph);
      const height = mix(6.52, 5.96, morph);
      const pan = key(t, [1.75, 2.48, 3.4, 4.17], [0, -.12, .03, 0]);
      frame(width, height, push, pan, -.045 * morph, -.013 * Math.sin(t * 1.5));
    } else if (t < 8) {
      const push = key(t, [5, 5.53, 5.94, 6.47, 6.66, 7.19, 7.59, 8],
        portrait ? [.94, 1.025, 1, 1.52, 1.46, 1, 1, .95]
          : [.94, 1.03, 1, 1.49, 1.41, 1, 1.015, .98]);
      const focus = key(t, [5.97, 6.48, 6.67, 7.18], [0, 1, 1, 0]);
      frame(11.74, 6.45, push, -.095 * focus, .13 * focus, -.036 * focus);
    } else if (t < 10.6) {
      const push = key(t, [8, 8.47, 8.85, 9.58, 10.05, 10.4, 10.6],
        portrait ? [.92, 1.035, 1, 1.035, 1.015, 1, .98]
          : [.90, 1.065, 1.02, 1.13, 1.09, 1, .98]);
      frame(9.60, 6.06, push, .10 * drag, -.055 * drag, .014 * (1 - drag));
    } else if (t < 13.25) {
      const push = key(t, [10.6, 11.12, 11.48, 11.86, 12.54, 13.08, 13.25],
        [.92, 1.035, .985, 1.02, 1.035, 1, .97]);
      const pan = key(t, [10.6, 11.02, 11.44, 11.94, 12.6], [0, -.25, .16, 0, 0]);
      frame(portrait ? 9.34 : 10.0, 6.78, push, pan, .05);
    } else {
      const push = key(t, [13.25, 13.76, 14.2, 14.6], [.93, 1.035, .992, 1]);
      frame(10.36, 6.29, push, 0, -.015);
    }

    scene.updateMatrixWorld(true);
    if (t >= 4.01 && t < 5.04) {
      const p = target(check, .12, -.055, .04);
      const a = out((t - 4.01) / .53);
      const leave = ease(t, 4.79, 5.04);
      const x = mix(aspect * 1.13, p[0], a) + Math.sin(a * PI) * .07 + .30 * leave;
      const y = mix(-1.12, p[1], a) + Math.sin(a * PI) * .10 - .66 * leave;
      const press = key(t, [4.48, 4.60, 4.73], [1, .79, 1]);
      cursorAt(x, y, press * (1 - leave), -.14 * (1 - a), (t - 4.6) / .37);
    } else if (t >= 7.015 && t < 8.04) {
      const p = target(cards[1].btn, .24, -.075, .035);
      const a = out((t - 7.015) / .52);
      const leave = ease(t, 7.83, 8.04);
      const x = mix(aspect * .77, p[0], a) + .12 * Math.sin(a * PI) + .42 * leave;
      const y = mix(-1.17, p[1], a) - .065 * Math.sin(a * PI) - .48 * leave;
      const press = key(t, [7.47, 7.60, 7.73], [1, .78, 1]);
      cursorAt(x, y, press * (1 - leave), .1 * (1 - a), (t - 7.6) / .36);
    } else if (t >= 8.43 && t < 10.52) {
      const p = target(knob, .04, -.025, .17);
      const a = out((t - 8.43) / .46);
      const leave = ease(t, 10.08, 10.52);
      const x = mix(aspect * .68, p[0], a) + .12 * Math.sin(a * PI) + leave * aspect * .68;
      const y = mix(-1.12, p[1], a) - .08 * Math.sin(a * PI) - .86 * leave;
      const press = key(t, [8.73, 8.91, 9.9, 10.01, 10.12], [1, .84, .84, .95, 1]);
      const pulse = t < 9.38 ? (t - 8.91) / .35 : (t - 10) / .35;
      cursorAt(x, y, press * (1 - leave), -.065 * Math.sin(drag * PI), pulse);
    }

    renderer.clear(true, true, true);
    renderer.render(scene, camera);
    if (pointer.visible || ripple.visible) {
      renderer.clearDepth();
      renderer.render(cursorScene, cursorCamera);
    }
  };
}