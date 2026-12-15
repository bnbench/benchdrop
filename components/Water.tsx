"use client";
import { useEffect, useRef } from "react";

/**
 * Behind the card: still, dark water, and the card itself as a pane of frosted glass over it. The card's line is its horizon, with a little light lying on it, gold on the
 * left and blue on the right, as on the line itself. Changing the amount or moving to the next screen sends one ring
 * out from under the card. Decoration only: without a graphics
 * card there is nothing and the card is a plain panel, and on a slow one, or with less motion, it is a still picture. The glass is drawn here
 * with the water rather than with backdrop-filter, so it softens the waves but keeps their shape and the rings in them.
 */
const RINGS = 3;
const RING_LIFE = 9;
/** A frame that takes longer than this (ms) is drawn by the processor, and would slow the page down. */
const SLOW_DRAW = 10;
const SLOW_GAP = 70;
const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }";
const FRAGMENT = `
precision highp float;
uniform vec2 size;      // page pixels
uniform float ratio;    // canvas pixels per page pixel
uniform float line;     // the horizon, from the top
uniform float time;
uniform vec3 night, gold, frost;
uniform vec3 rings[${RINGS}]; // where in the water (x, z), and how old
uniform vec4 card;      // left, top, right, bottom
uniform float corner;

const float EYE = 2.2, FOCAL = 900.;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
/** The slope of smooth noise: (x, z). */
vec2 slope(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.), du = 30. * f * f * (f * (f - 2.) + 1.);
  float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + vec2(1, 1));
  return du * vec2(b - a + (a - b - c + d) * u.y, c - a + (a - b - c + d) * u.x);
}
/** The light lying along the horizon, at an angle above it. Frost spreads it out. */
vec3 light(float up, float x, float frosted) {
  float middle = 1. - .5 * exp(-pow((x - .5) * 5., 2.)); // quieter behind the words
  return mix(gold * vec3(.86, .74, .6), frost, smoothstep(.2, .8, x)) * exp(-abs(up) * mix(10., 6.5, frosted)) * mix(1., .6, frosted) * middle;
}
vec3 scene(vec2 at, float frosted) {
  float x = at.x / size.x, d = at.y - line;
  vec3 air = light(min(d, 0.) / FOCAL * 1.6, x, frosted) * .1;
  if (d < -30.) return air;
  float deep = max(d, 0.) + 1.5;
  vec2 w = vec2((at.x - size.x * .5) * EYE / deep, EYE * FOCAL / deep);
  float near = deep / (deep + 70.); // far waves are finer than a pixel: flatten them instead of letting them shimmer
  vec2 s = slope(w * vec2(.55, .8) + vec2(time * .05, time * .11)) * .5
         + slope(w * vec2(1.1, 1.7) + vec2(-time * .09, time * .13) + 17.) * .3 * (1. - frosted * .6)
         + slope(w * vec2(2.3, 3.4) + vec2(time * .12, time * .2) + 41.) * .13 * near * (1. - frosted);
  s *= .18 * near;
  for (int i = 0; i < ${RINGS}; i++) {
    vec2 off = w - rings[i].xy;
    float r = length(off), age = rings[i].z, front = r - age * 1.1;
    s += off / max(r, .2) * sin(front * 4.5) * exp(-front * front * 1.4) * .26 * smoothstep(0., .4, age) * pow(max(0., 1. - age / ${RING_LIFE}.), 1.5);
  }
  vec3 water = light(deep / FOCAL + s.y * 1.5, x + s.x * .25, frosted) * mix(.3, .46, near);
  water *= 1. - smoothstep(.5, 1., deep / (size.y - line));
  float blur = mix(.7, 22., frosted); // the horizon is sharp in the open and soft behind the glass
  return mix(air, water, smoothstep(-blur, blur, d));
}
void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y * ratio - gl_FragCoord.y) / ratio;
  vec2 half_ = (card.zw - card.xy) * .5, from = at - (card.xy + card.zw) * .5;
  vec2 q = abs(from) - half_ + corner;
  float edge = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - corner; // below zero inside the glass
  vec3 c;
  if (edge > .5) {
    c = scene(at, 0.);
    // The glass floats: it keeps a little light off the water under it.
    vec2 o = abs(from - vec2(0., 18.)) - half_ + corner;
    float under = length(max(o, 0.)) + min(max(o.x, o.y), 0.) - corner;
    c *= 1. - .5 * exp(-max(under, 0.) / 26.);
    c -= night * .22 * exp(-max(under, 0.) / 26.);
  } else {
    c = scene(at, 1.); // soft and even right up to the rim: no bright edge, on purpose
    c += vec3(.028, .033, .037);             // the body of the glass
    c += .014 * exp(-(at.y - card.y) / 140.); // light from above
    c += (hash(gl_FragCoord.xy) - .5) * .008; // frost
  }
  c += (hash(gl_FragCoord.xy + 7.) - .5) / 255.; // so the dark gradients do not show as bands
  gl_FragColor = vec4(night + c, 1.);
}`;

export function Water() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
    if (!gl || matchMedia("(prefers-reduced-transparency: reduce)").matches) return;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle over everything
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, "p");
    gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const css = getComputedStyle(document.documentElement);
    for (const name of ["night", "gold", "frost"]) {
      const hex = parseInt(css.getPropertyValue(`--${name}`).trim().slice(1), 16);
      gl.uniform3f(at(name), (hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
    }
    const u = { size: at("size"), ratio: at("ratio"), line: at("line"), time: at("time"), rings: at("rings"), card: at("card"), corner: at("corner") };

    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const rings = new Float32Array(RINGS * 3).map((_, i) => (i % 3 === 2 ? RING_LIFE : 0));
    let width = 0, height = 0, line = 0, said = "", next = 0;
    let pane = "";
    let slow = false, late = 0;
    let clock = 40, last = 0, frame = 0, seen = true;

    const draw = () => {
      gl.uniform1f(u.time, clock);
      gl.uniform3fv(u.rings, rings);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    /** The card moves and grows with its contents, so the horizon is looked up, not assumed. */
    const measure = () => {
      const bar = document.querySelector(".mirror__line")?.getBoundingClientRect();
      const glass = document.querySelector(".mirror__card");
      if (!bar || !glass) return;
      const card = glass.getBoundingClientRect();
      const now = [
        document.documentElement.clientWidth,
        Math.round(Math.min(card.bottom + scrollY + 260, document.body.offsetHeight)),
        Math.round(bar.top + bar.height / 2 + scrollY),
      ] as const;
      if (now[0] !== width || now[1] !== height || now[2] !== line) {
        [width, height, line] = now;
        const ratio = Math.min(1.5, devicePixelRatio || 1, 1600 / width); // soft shapes: they do not need every pixel of a sharp screen
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        canvas.style.height = `${height}px`;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(u.size, width, height);
        gl.uniform1f(u.ratio, ratio);
        gl.uniform1f(u.line, line);
        pane = "";
      }
      const box = [card.left, card.top + scrollY, card.right, card.bottom + scrollY];
      if (box.join() !== pane) {
        pane = box.join();
        gl.uniform4fv(u.card, box);
        gl.uniform1f(u.corner, parseFloat(getComputedStyle(glass).borderTopLeftRadius));
        draw();
      }
      const words = `${document.querySelector(".mirror h1")?.textContent}|${document.querySelector<HTMLElement>(".amount__grow")?.dataset.value}`;
      if (said && words !== said && !still.matches && !slow) {
        const d = (card.bottom + scrollY - line) * 0.45; // it starts under the amount
        rings.set([0, 2.2 * 900 / d, 0], 3 * next);
        next = (next + 1) % RINGS;
      }
      said = words;
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 31) return; // 30 a second
      // It was quick enough at the start, but the page is falling behind now: stop for good.
      late = now - last > SLOW_GAP ? late + 1 : Math.max(0, late - 0.5);
      if (late > 12) {
        slow = true;
        rings.fill(RING_LIFE);
        draw();
        return cancelAnimationFrame(frame);
      }
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      clock += dt;
      measure();
      for (let i = 2; i < rings.length; i += 3) rings[i] = Math.min(RING_LIFE, rings[i]! + dt);
      draw();
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!seen || slow || still.matches) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    measure();
    // Reading a pixel back waits for the drawing to finish. The first one also pays for the setup, so the best counts.
    const took = [0, 1, 2].map(() => {
      const from = performance.now();
      draw();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return performance.now() - from;
    });
    slow = Math.min(...took) > SLOW_DRAW;
    run();
    const root = document.documentElement;
    root.classList.add("has-glass");
    const lost = () => { root.classList.remove("has-glass"); cancelAnimationFrame(frame); canvas.hidden = true; };
    canvas.addEventListener("webglcontextlost", lost);
    const timer = setInterval(measure, 300);
    const eye = new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; run(); });
    eye.observe(canvas);
    still.addEventListener("change", run);
    addEventListener("resize", measure);
    return () => {
      root.classList.remove("has-glass");
      canvas.removeEventListener("webglcontextlost", lost);
      cancelAnimationFrame(frame);
      clearInterval(timer);
      eye.disconnect();
      still.removeEventListener("change", run);
      removeEventListener("resize", measure);
    };
  }, []);

  return <canvas ref={ref} className="water" aria-hidden="true" />;
}
