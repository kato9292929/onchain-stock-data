/**
 * The PHOSPHOR landing's behaviour: loader, binary decode, the CRT dive and return, the sticky 3D stage with its
 * four panels, the source marquee and the poster carousel. Browser-only; start() returns a cleanup.
 */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin";
import Lenis from "lenis";
import type { Scene } from "./scene";

gsap.registerPlugin(ScrollTrigger, ScrambleTextPlugin);

const easeInOutQuart = (x: number) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);

type State = "loading" | "idle" | "diving" | "done" | "returning" | "skipped";

export function start(root: HTMLElement): () => void {
  const q = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as T;
  const qa = <T extends Element = HTMLElement>(s: string) => [...root.querySelectorAll(s)] as T[];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(t: Window | Element | Document, ev: K | string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
    t.addEventListener(ev, fn as EventListener, opts);
    cleanups.push(() => t.removeEventListener(ev, fn as EventListener, opts));
  };
  const timers: number[] = [];
  const later = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
  const ctx = gsap.context(() => {}, root);
  let dead = false;

  // ── vh + scroll restoration ──
  const setVh = () => root.style.setProperty("--vh", `${innerHeight * 0.01}px`);
  setVh();
  const prevRestore = history.scrollRestoration;
  history.scrollRestoration = "manual";
  window.scrollTo(0, 0);

  // ── split into words and characters ──
  const charsOf = new Map<Element, HTMLElement[]>();
  const split = (el: HTMLElement) => {
    const out: HTMLElement[] = [];
    const walk = (node: Node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = child.textContent ?? "";
          if (!text.trim()) {
            continue;
          }
          const frag = document.createDocumentFragment();
          for (const part of text.split(/(\s+)/)) {
            if (!part) continue;
            if (/^\s+$/.test(part)) {
              frag.append(document.createTextNode(" "));
              continue;
            }
            const w = document.createElement("span");
            w.className = "w";
            for (const ch of part) {
              const c = document.createElement("span");
              c.className = "c";
              c.dataset.o = ch;
              c.textContent = ch;
              w.append(c);
              out.push(c);
            }
            frag.append(w);
          }
          child.replaceWith(frag);
        } else if (child instanceof HTMLElement && child.tagName !== "BR" && child.dataset.rise === undefined) {
          walk(child);
        }
      }
    };
    walk(el);
    charsOf.set(el, out);
  };
  qa("[data-split]").forEach(split);
  const chars = (el: Element | null) => (el ? charsOf.get(el) ?? [] : []);
  const stag = (el: Element) => Number((el as HTMLElement).dataset.stagger ?? 0.02);

  /** Elements drawn with the holographic gradient are not split (split letters break background-clip: text): they rise in. */
  const rise = (el: Element) => {
    if (reduced) gsap.set(el, { autoAlpha: 1, y: 0 });
    else gsap.fromTo(el, { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 0.9, ease: "power3.out", overwrite: true });
  };
  const decode = (el: Element | null, opts: { fast?: boolean } = {}) => {
    if (!el) return;
    el.querySelectorAll("[data-rise]").forEach(rise);
    if ((el as HTMLElement).dataset.rise !== undefined) return rise(el);
    const cs = chars(el);
    if (!cs.length) return;
    if (reduced) {
      gsap.set(cs, { opacity: 1 });
      return;
    }
    const S = opts.fast ? 0.015 : stag(el);
    gsap.killTweensOf(cs);
    cs.forEach((c) => (c.textContent = c.dataset.o ?? ""));
    gsap.set(cs, { opacity: 0 });
    gsap.to(cs, {
      duration: opts.fast ? 0.15 : 0.3,
      stagger: S,
      scrambleText: { text: "{original}", speed: 0, chars: "01", tweenLength: false, revealDelay: opts.fast ? 0.15 : 0.2 },
    });
    gsap.set(cs, { opacity: 1, stagger: S });
  };
  const hide = (el: Element | null) => {
    gsap.set(chars(el), { opacity: 0 });
    if (el) gsap.set(el.querySelectorAll("[data-rise]"), { autoAlpha: 0 });
  };
  const rescramble = (cs: HTMLElement[], step = 20) =>
    cs.forEach((c, i) =>
      later(step * i, () => {
        gsap.set(c, { opacity: 1 });
        gsap.to(c, { duration: 0.3, scrambleText: { text: c.dataset.o ?? "", speed: 0, chars: "01", tweenLength: false, revealDelay: 0.2 } });
      }),
    );
  qa("[data-hover-scramble]").forEach((el) =>
    on(el, "mouseenter", () => {
      if (reduced) return;
      rescramble([...el.querySelectorAll<HTMLElement>(".c")]);
    }),
  );

  // ── Lenis on the GSAP ticker ──
  const lenis = new Lenis({ duration: 1 });
  const raf = (t: number) => lenis.raf(t * 1000);
  gsap.ticker.add(raf);
  gsap.ticker.lagSmoothing(0);
  lenis.on("scroll", ScrollTrigger.update);
  lenis.stop();
  cleanups.push(() => {
    gsap.ticker.remove(raf);
    lenis.destroy();
  });

  // ── cursor bubble ──
  const bubble = q("[data-bubble]");
  const bubbleText = q("[data-bubble-text]");
  const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
  const pos = { ...mouse };
  let dragging = false;
  let bubbleOn = "";
  const tick = () => {
    const ratio = gsap.ticker.deltaRatio(60);
    const k = (1 - (1 - 0.15) ** ratio) * (dragging ? 0.75 : 1);
    pos.x += (mouse.x - pos.x) * k;
    pos.y += (mouse.y - pos.y) * k;
    bubble.style.transform = `translate(${pos.x + 18}px, ${pos.y + 18}px)`;
  };
  gsap.ticker.add(tick);
  cleanups.push(() => gsap.ticker.remove(tick));
  const touch = matchMedia("(hover: none)").matches;
  const setBubble = (text: string) => {
    if (touch || innerWidth < 991) text = "";
    if (text === bubbleOn) return;
    bubbleOn = text;
    bubble.classList.toggle("show", !!text);
    if (text && !reduced) {
      gsap.to(bubbleText, { duration: 0.8, delay: 0.4, scrambleText: { text, speed: 0.8, chars: "01" } });
    } else if (text) bubbleText.textContent = text;
  };
  on(window, "pointermove", (e: PointerEvent) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    const t = (e.target as Element | null)?.closest?.("[data-cursor-bubble-text]") as HTMLElement | null;
    setBubble(t && root.contains(t) && !(t.dataset.off === "1") ? t.dataset.cursorBubbleText ?? "" : "");
  });

  // ── menu ──
  const menu = q("[data-menu]");
  const tab = q("[data-menu-tab]");
  const rows = qa("[data-menu-row]");
  rows.forEach(split);
  let menuOpen = false;
  const openMenu = (v: boolean) => {
    if (v === menuOpen) return;
    menuOpen = v;
    menu.classList.toggle("open", v);
    tab.setAttribute("aria-expanded", String(v));
    if (v) {
      const cs = rows.flatMap((r) => chars(r));
      gsap.set(cs, { opacity: 0 });
      later(400, () => (reduced ? gsap.set(cs, { opacity: 1 }) : rescramble(cs)));
    }
  };
  on(tab, "click", () => openMenu(!menuOpen));
  on(menu, "mouseenter", () => openMenu(true));
  on(menu, "mouseleave", () => openMenu(false));
  on(window, "keydown", (e: KeyboardEvent) => e.key === "Escape" && openMenu(false));

  // ── elements ──
  const hero = q("[data-hero]");
  const loop = q("[data-loop]");
  const loopVideo = q<HTMLVideoElement>("[data-loop-video]");
  const diveWrap = q("[data-dive]");
  const diveVideo = q<HTMLVideoElement>("[data-dive-video]");
  const retVideo = q<HTMLVideoElement>("[data-return-video]");
  const shade = q("[data-shade]");
  const boot = q("[data-boot]");
  const clickLayer = q("[data-click]");
  const line1 = q('[data-line="1"]');
  const line2 = q('[data-line="2"]');
  const line3 = q('[data-line="3"]');
  const corner = q("[data-corner]");
  const skip = q("[data-skip]");
  const hairline = q("[data-hairline]");
  const aboutText = q("[data-about-text]");
  const about = q("[data-about]");
  const how = q("[data-how]");
  const sceneBox = q("[data-scene]");
  const panels = qa("[data-panel]");

  // ── CRT boot text pinned on the video's screen ──
  const placeBoot = () => {
    const vw = innerWidth;
    const vh = innerHeight;
    const s = Math.max(vw / 1920, vh / 1080);
    const ox = (vw - 1920 * s) / 2;
    const oy = (vh - 1080 * s) / 2;
    boot.style.left = `${ox + (790 + 30) * s}px`;
    boot.style.top = `${oy + (368 + 40) * s}px`;
    boot.style.fontSize = `${Math.max(7, 19 * s)}px`;
  };
  placeBoot();
  let bootGen = 0;
  const BOOT = ["> loading jp market...", "> connecting x402...", "> ready."];
  const typeBoot = async () => {
    const gen = ++bootGen;
    const wait = (ms: number) => new Promise<void>((r) => later(ms, r));
    let done = "";
    const render = (cur: string) => {
      const html = (done + cur)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/^>/gm, "<b>&gt;</b>");
      boot.innerHTML = `${html}<span class="cur">_</span>`;
    };
    for (const lineText of BOOT) {
      for (let i = 1; i <= lineText.length; i++) {
        if (gen !== bootGen) return;
        render(lineText.slice(0, i));
        await wait(reduced ? 0 : 34);
      }
      done += lineText + "\n";
      if (gen !== bootGen) return;
      render("");
      await wait(reduced ? 0 : 260);
    }
  };

  // ── state ──
  let state: State = "loading";
  const setState = (v: State) => {
    state = v;
    root.dataset.state = v;
  };
  let doneAt = 0;
  let autoTimer = 0;

  const showHeroChrome = () => {
    gsap.set([corner, skip, hairline], { autoAlpha: 1 });
  };

  const finishDive = (fast: boolean) => {
    if (state !== "diving") return;
    setState("done");
    decode(aboutText, { fast: true });
    gsap.to(hero, {
      autoAlpha: 0,
      duration: fast ? 0.8 : 2,
      ease: fast ? "power2.inOut" : "none",
      delay: fast ? 0 : 0.5,
      onComplete: () => {
        hero.style.display = "none";
        diveVideo.pause();
      },
    });
    later(fast ? 300 : 1500, () => {
      lenis.start();
      doneAt = performance.now();
    });
  };

  const dive = () => {
    if (state !== "idle") return;
    setState("diving");
    clearTimeout(autoTimer);
    clickLayer.style.display = "none";
    setBubble("");
    hide(aboutText);
    if (reduced) {
      gsap.to(hero, { autoAlpha: 0, duration: 0.6 });
      later(600, () => {
        setState("done");
        hero.style.display = "none";
        gsap.set(chars(aboutText), { opacity: 1 });
        gsap.set(aboutText.querySelectorAll("[data-rise]"), { autoAlpha: 1, y: 0 });
        lenis.start();
        doneAt = performance.now();
      });
      return;
    }
    retVideo.style.visibility = "hidden";
    diveVideo.style.visibility = "visible";
    gsap.set(shade, { opacity: 1 });
    diveVideo.currentTime = 0;
    void diveVideo.play().catch(() => {});
    gsap.to(diveWrap, {
      opacity: 1,
      duration: 0.45,
      ease: "sine.inOut",
      onComplete: () =>
        void later(600, () => {
          loop.style.visibility = "hidden";
          loopVideo.pause();
        }),
    });
    gsap.to(shade, { opacity: 0, duration: 1.8, delay: 0.35, ease: "sine.inOut" });
    gsap.to(boot, { opacity: 0, duration: 0.35 });
    gsap.to([line1, line3], { xPercent: -100, duration: 1.5, ease: "power4.in" });
    gsap.to(line2, { xPercent: 100, duration: 1.5, ease: "power4.in" });
    gsap.to([corner, hairline, skip], { autoAlpha: 0, duration: 1.5, ease: "power4.in" });
    const dur = Number.isFinite(diveVideo.duration) && diveVideo.duration > 0 ? diveVideo.duration : 6.16;
    later((dur - 1) * 1000, () => finishDive(false));
  };

  const skipIntro = () => {
    if (state !== "idle" && state !== "diving") return;
    clearTimeout(autoTimer);
    setState("skipped");
    lenis.start();
    gsap.to([loop, line1, line2, line3, corner, skip, hairline, boot], { autoAlpha: 0, duration: 1, ease: "power4.inOut" });
    setBubble("");
    gsap.set(chars(aboutText), { opacity: 1 });
    gsap.set(aboutText.querySelectorAll("[data-rise]"), { autoAlpha: 1, y: 0 });
    gsap.fromTo(about, { autoAlpha: 0 }, { autoAlpha: 1, duration: 1, ease: "power4.inOut" });
    gsap.to(hero, {
      autoAlpha: 0,
      duration: 1,
      onComplete: () => {
        hero.style.display = "none";
        setState("done");
        doneAt = performance.now();
      },
    });
  };

  const backToHero = () => {
    if (state !== "done" || performance.now() - doneAt < 700 || window.scrollY > 2) return;
    setState("returning");
    lenis.stop();
    lenis.scrollTo(0, { immediate: true, force: true });
    hero.style.display = "";
    gsap.set([line1, line2, line3, corner, skip, hairline, loop, boot], { clearProps: "opacity,visibility" });
    gsap.set([line1, line3], { xPercent: -100 });
    gsap.set(line2, { xPercent: 100 });
    gsap.set([corner, skip, boot], { autoAlpha: 0 });
    loop.style.visibility = "visible";
    loopVideo.pause();
    loopVideo.currentTime = 0;
    gsap.fromTo(hero, { autoAlpha: 0 }, { autoAlpha: 1, duration: reduced ? 0.6 : 0.5, ease: "sine.inOut" });

    const land = () => {
      void loopVideo.play().catch(() => {});
      gsap.to([line1, line2, line3], { xPercent: 0, duration: reduced ? 0 : 1.5, ease: "power4.out" });
      gsap.to([corner, skip, hairline], { autoAlpha: 1, duration: 0.8 });
      decode(corner);
      gsap.to(boot, { autoAlpha: 1, duration: 0.4 });
      void typeBoot();
      clickLayer.style.display = "";
      setState("idle");
    };
    if (reduced) {
      gsap.set([line1, line2, line3], { xPercent: 0 });
      land();
      return;
    }
    gsap.set(diveWrap, { opacity: 1 });
    diveVideo.style.visibility = "hidden";
    retVideo.style.visibility = "visible";
    gsap.set(shade, { opacity: 0 });
    const dur = Number.isFinite(retVideo.duration) && retVideo.duration > 0 ? retVideo.duration : 6.16;
    retVideo.currentTime = 1;
    retVideo.playbackRate = 1.4;
    void retVideo.play().catch(() => {});
    const rd = (dur - 1) / 1.4;
    later((rd - 1.7) * 1000, () => gsap.to(shade, { opacity: 1, duration: 1.6, ease: "sine.inOut" }));
    later((rd - 0.55) * 1000, land);
    later((rd - 0.45) * 1000, () => gsap.to(diveWrap, { opacity: 0, duration: 0.45, ease: "sine.inOut", onComplete: () => retVideo.pause() }));
  };

  // intents
  on(clickLayer, "click", dive);
  on(skip, "click", skipIntro);
  on(window, "keydown", (e: KeyboardEvent) => {
    if (state === "idle" && ["Enter", " ", "ArrowDown", "PageDown"].includes(e.key) && document.activeElement === clickLayer) dive();
    else if (state === "idle" && ["ArrowDown", "PageDown", " "].includes(e.key)) dive();
    if (["ArrowUp", "PageUp", "Home"].includes(e.key)) backToHero();
  });
  on(
    window,
    "wheel",
    (e: WheelEvent) => {
      if (state === "idle" && e.deltaY > 0) dive();
      else if (state === "diving" && e.deltaY > 0 && diveVideo.currentTime > 3.2) finishDive(true);
      else if (e.deltaY < 0) backToHero();
    },
    { passive: true },
  );
  let touchY = 0;
  on(window, "touchstart", (e: TouchEvent) => (touchY = e.touches[0]?.clientY ?? 0), { passive: true });
  on(
    window,
    "touchmove",
    (e: TouchEvent) => {
      const dy = touchY - (e.touches[0]?.clientY ?? 0);
      if (Math.abs(dy) < 12) return;
      if (state === "idle" && dy > 0) dive();
      else if (state === "diving" && dy > 0 && diveVideo.currentTime > 3.2) finishDive(true);
      else if (dy < 0) backToHero();
    },
    { passive: true },
  );

  // ── anchors ──
  const scrollToTarget = (name: string) => {
    openMenu(false);
    const go = () => {
      const howTop = how.getBoundingClientRect().top + window.scrollY;
      const target =
        name === "top" ? 0 : name === "explore" || name === "offer" ? howTop + innerHeight : (q("#credits")?.getBoundingClientRect().top ?? 0) + window.scrollY;
      if (name === "top" && window.scrollY < 2) {
        backToHero();
        return;
      }
      lenis.scrollTo(target, { duration: 1, easing: easeInOutQuart, force: true });
      if (name === "top") later(1100, backToHero);
    };
    if (state === "idle" || state === "diving") {
      skipIntro();
      later(1000, go);
    } else go();
  };
  qa("[data-anchor]").forEach((a) =>
    on(a, "click", (e: MouseEvent) => {
      e.preventDefault();
      scrollToTarget(a.dataset.anchor ?? "top");
    }),
  );
  qa("[data-next]").forEach((b) =>
    on(b, "click", () => {
      const i = Number(b.dataset.next);
      const howTop = how.getBoundingClientRect().top + window.scrollY;
      const target = i >= 3 ? (q("#credits")?.getBoundingClientRect().top ?? 0) + window.scrollY : howTop + (i + 2) * innerHeight;
      lenis.scrollTo(target, { duration: 1, easing: easeInOutQuart, force: true });
    }),
  );

  // ── loader → page enter ──
  const loaderEl = q("[data-loader]");
  const enter = () => {
    window.scrollTo(0, 0);
    const scr = qa("[data-split], [data-rise]").filter(
      (el) => !el.closest("[data-stage]") && !el.closest("[data-credits]") && !el.closest("[data-menu-drop]") && !el.parentElement?.closest("[data-split]"),
    );
    const go = () => {
      scr.forEach((el) => decode(el));
      later(reduced ? 0 : 700, () => void typeBoot());
      setState("idle");
      autoTimer = window.setTimeout(dive, reduced ? 4300 : 4300);
      timers.push(autoTimer);
    };
    if (reduced) go();
    else later(500, go);
  };
  if (reduced) {
    gsap.set(loaderEl, { autoAlpha: 0 });
    later(200, enter);
  } else {
    const box = q("[data-loader-box]");
    const pct = q("[data-loader-pct]");
    const n = { v: 0 };
    const tl = gsap.timeline();
    tl.to(box, { opacity: 1, duration: 0.5 }, 0)
      .to(n, { v: 100, duration: 2.2, delay: 0.3, snap: { v: 1 }, onUpdate: () => void (pct.textContent = `${n.v}%`) }, 0)
      .set(qa("[data-loader-seg]"), { opacity: 1, stagger: 0.075 }, 0.6)
      .to(q("[data-loader-word]"), { duration: 0.8, scrambleText: { text: "Booting Japanese stock market ...", speed: 0.8 } }, 1.6)
      .to(box, { scale: 0.5, duration: 1.4, ease: "power4.in" }, 2.6)
      .to(loaderEl, { autoAlpha: 0, duration: 0.8, ease: "power2.inOut" }, 3.0)
      .add(enter, 3.0);
  }

  // ── stage: entry timeline, panels, 3D ──
  let P = 0;
  let scene: Scene | null = null;
  let sceneVisible = true;
  const decoded = new Set<number>();
  const decodePanel = (i: number) => {
    if (decoded.has(i)) return;
    decoded.add(i);
    panels[i]?.querySelectorAll("[data-split], [data-rise]").forEach((el) => decode(el));
  };
  const track = q("[data-track]");
  const trackIn = document.createElement("div");
  trackIn.className = "ph-track-in";
  track.append(trackIn);
  let trackX = 0;
  const steps = qa("[data-step]");

  const mm = gsap.matchMedia();
  let mobile = false;
  mm.add("(min-width: 991px)", () => {
    mobile = false;
    panels.forEach((p, i) => steps[i].append(p));
    const tl = gsap.timeline({ scrollTrigger: { trigger: how, start: "0% 0%", end: "0% -100%", scrub: true } });
    tl.fromTo(panels[0], { xPercent: 110 }, { xPercent: 0, ease: "power1.out", duration: 1 }, 0)
      .to(about, { autoAlpha: 0, filter: "blur(0.5em)", scale: 0.8, ease: "none", duration: 0.75 }, 0)
      .fromTo(sceneBox, { xPercent: -100 }, { xPercent: 0, ease: "power1.out", duration: 1 }, 0);
    return () => {
      gsap.set([panels[0], about, sceneBox], { clearProps: "all" });
    };
  });
  mm.add("(max-width: 990px)", () => {
    mobile = true;
    panels.forEach((p) => trackIn.append(p));
    const tl = gsap.timeline({ scrollTrigger: { trigger: how, start: "0% 0%", end: "0% -100%", scrub: true } });
    tl.fromTo(track, { yPercent: 100 }, { yPercent: 0, ease: "power1.out", duration: 1 }, 0)
      .to(about, { autoAlpha: 0, filter: "blur(0.5em)", scale: 0.8, ease: "none", duration: 0.75 }, 0)
      .fromTo(sceneBox, { xPercent: -100 }, { xPercent: 0, ease: "power1.out", duration: 1 }, 0);
    return () => {
      panels.forEach((p, i) => steps[i].append(p));
      gsap.set([track, about, sceneBox, trackIn], { clearProps: "all" });
    };
  });
  cleanups.push(() => mm.revert());

  let last = performance.now();
  const stageTick = () => {
    const now = performance.now();
    const dt = Math.min(64, now - last);
    last = now;
    P = -how.getBoundingClientRect().top / innerHeight;
    if (mobile) {
      const seg = Math.floor(P - 1);
      const f = P - 1 - seg;
      const target = Math.min(3, Math.max(0, seg + smooth(clamp01((f - 0.18) / 0.64))));
      trackX += (target - trackX) * (1 - 0.88 ** (dt / 16.7));
      trackIn.style.transform = `translateX(${-trackX * 100}%)`;
      const active = Math.round(Math.min(3, Math.max(0, trackX)));
      if (P > 0.3) decodePanel(active);
    } else {
      if (P > 0.3) decodePanel(0);
      for (let i = 1; i < 4; i++) if (P > i + 0.4) decodePanel(i);
    }
    if (scene && sceneVisible) scene.update(P, dt, now / 1000);
  };
  gsap.ticker.add(stageTick);
  cleanups.push(() => gsap.ticker.remove(stageTick));

  const canvas = q<HTMLCanvasElement>("[data-scene-canvas]");
  import("./scene").then(({ createScene }) => {
    if (dead) return;
    scene = createScene(canvas, { reduced, listed: canvas.dataset.listed });
  });
  const io = new IntersectionObserver(([e]) => (sceneVisible = e.isIntersecting));
  io.observe(q("[data-stage]"));
  cleanups.push(() => io.disconnect());

  // ── credits: heading, marquee, carousel ──
  const credH = q("[data-credits-h]");
  ScrollTrigger.create({ trigger: credH, start: "0% 90%", once: true, onEnter: () => decode(credH) });
  const strip = q("[data-marquee-strip]");
  const inner = q("[data-marquee-inner]");
  strip.append(inner.cloneNode(true));
  const parts = [...strip.children];
  let marquee: gsap.core.Tween | null = null;
  const buildMarquee = () => {
    marquee?.kill();
    const mult = innerWidth <= 540 ? 0.25 : innerWidth <= 1024 ? 0.5 : 1;
    gsap.set(parts, { xPercent: 0 });
    marquee = gsap.to(parts, { xPercent: -100, ease: "none", repeat: -1, duration: ((22 * inner.offsetWidth) / innerWidth) * mult, paused: true });
    marquee.totalProgress(0.5);
  };
  buildMarquee();
  const mq = q("[data-marquee]");
  ScrollTrigger.create({
    trigger: mq,
    start: "top bottom",
    end: "bottom top",
    onToggle: (self) => (self.isActive && !reduced ? marquee?.play() : marquee?.pause()),
    onUpdate: (self) => marquee && gsap.to(marquee, { timeScale: self.direction, duration: 0.3, overwrite: true }),
  });
  if (!reduced) gsap.fromTo(strip, { x: "10vw" }, { x: "-10vw", ease: "none", scrollTrigger: { trigger: mq, start: "top bottom", end: "bottom top", scrub: true } });

  let flkty: { destroy: () => void } | null = null;
  const carousel = q("[data-carousel]");
  import("flickity").then(({ default: Flickity }) => {
    if (dead) return;
    const f = new Flickity(carousel, {
      watchCSS: true,
      contain: false,
      wrapAround: false,
      dragThreshold: 10,
      prevNextButtons: false,
      pageDots: false,
      cellAlign: "center",
      selectedAttraction: 0.015,
      friction: 0.25,
      percentPosition: true,
      initialIndex: 1,
    });
    flkty = f;
    const transform = () => {
      const W = innerWidth;
      const map = (x: number, a: number, b: number) => {
        const t = Math.max(-1, Math.min(1, x / W));
        return t < 0 ? b + (a - b) * -t : b + (a - b) * t;
      };
      f.slides.forEach((slide: { target: number; cells: { element: HTMLElement }[] }) => {
        const x = f.x < 0 ? slide.target - Math.abs(f.x) : slide.target + f.x;
        const s = map(x, 0.5, 1);
        const r = Math.max(-45, Math.min(45, (x / W) * 45));
        slide.cells.forEach((c) => {
          const card = c.element.querySelector<HTMLElement>(".ph-card");
          if (card) card.style.transform = `scale(${s}) perspective(${W}px) rotateY(${r}deg)`;
        });
      });
    };
    f.on("scroll", transform);
    transform();
    on(window, "resize", transform);
    f.on("dragStart", () => (dragging = true));
    f.on("dragEnd", () => (dragging = false));
    // clicking a side card selects it instead of following its link
    qa("[data-poster]").forEach((a, i) =>
      on(a, "click", (e: MouseEvent) => {
        if (f.selectedIndex !== i) {
          e.preventDefault();
          f.select(i);
        }
      }),
    );
    let busy = false;
    let queued = 0;
    const step = (dir: number) => {
      busy = true;
      f.select(f.selectedIndex + dir);
      later(500, () => {
        busy = false;
        if (queued) {
          const d = queued;
          queued = 0;
          step(d);
        }
      });
    };
    on(
      carousel,
      "wheel",
      (e: WheelEvent) => {
        const dir = e.deltaY > 0 ? 1 : -1;
        const atEnd = (dir > 0 && f.selectedIndex >= f.cells.length - 1) || (dir < 0 && f.selectedIndex <= 0);
        if (atEnd || Math.abs(e.deltaY) < 2) return;
        e.preventDefault();
        if (busy) queued = dir;
        else step(dir);
      },
      { passive: false },
    );
  });

  // ── resize ──
  on(window, "resize", () => {
    setVh();
    placeBoot();
    buildMarquee();
    scene?.resize();
  });

  return () => {
    dead = true;
    timers.forEach(clearTimeout);
    cleanups.forEach((f) => f());
    flkty?.destroy();
    scene?.dispose();
    ctx.revert();
    ScrollTrigger.getAll().forEach((t) => t.kill());
    history.scrollRestoration = prevRestore;
  };
}
