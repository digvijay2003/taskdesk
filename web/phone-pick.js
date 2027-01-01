// Made by scripts/phone-pick.mjs from pickInPage of web/picker.ts (do not edit here).
(function (x, y) {
  return (function pickInPage(opts = {}) {

  const w = window;
  w.__dreamshiftPick?.cancel();
  if (opts.stop) return Promise.resolve(null);
  const accent = opts.accent || '#2f6feb';
  const doc = document;
  // The overlay's host (made below for a pick by pointer), never an element to pick.
  let overlay = null;

  /** The deepest element under the point: into open shadow roots and frames of the same site. */
  const deepest = (x, y) => {
    let d = doc;
    let dx = 0;
    let dy = 0;
    let el = null;
    for (let i = 0; i < 20; i++) {
      const next = d.elementFromPoint(x - dx, y - dy);
      if (!next || next === el || next === overlay) break;
      el = next;
      if (el.shadowRoot && el.shadowRoot.mode === 'open') {
        d = el.shadowRoot;
        continue;
      }
      if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) {
        let inner = null;
        try {
          inner = el.contentDocument;
        } catch {
          inner = null;
        }
        if (!inner) return { el, dx, dy, frame: el.src || 'a frame' };
        const r = el.getBoundingClientRect();
        dx += r.left + el.clientLeft;
        dy += r.top + el.clientTop;
        d = inner;
        continue;
      }
      break;
    }
    return { el, dx, dy };
  };

  // Where each element's own frame sits in the top page (an element in a frame of the same site).
  const offsets = new WeakMap();
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    const o = offsets.get(el) ?? { dx: 0, dy: 0 };
    return { x: r.left + o.dx, y: r.top + o.dy, width: r.width, height: r.height };
  };

  const short = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id && el.id.length < 40) s += `#${el.id}`;
    const cls = Array.from(el.classList).filter((c) => c.length < 32).slice(0, 2);
    if (cls.length) s += `.${cls.join('.')}`;
    return s;
  };

  // ---- what the agent reads ----

  const unique = (d, sel) => {
    try {
      return d.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  };
  // Class names a build tool makes up (css-1x2y3z, sc-abc, jsx-123, svelte-xyz, hashed modules) say nothing.
  const madeUp = (c) => /^(css|sc|jsx|svelte|emotion|tw)-[\w-]+$/i.test(c) || /_[a-z0-9]{5,}$/i.test(c) || /\d{3,}/.test(c);
  const esc = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, (m) => `\\${m}`));
  const selectorOf = (el) => {
    const d = el.getRootNode();
    if (el.id && unique(d, `#${esc(el.id)}`)) return `#${esc(el.id)}`;
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e.tagName !== 'HTML'; e = e.parentElement) {
      if (e !== el && e.id && unique(d, `#${esc(e.id)}`)) {
        parts.unshift(`#${esc(e.id)}`);
        break;
      }
      let p = e.tagName.toLowerCase();
      let test = null;
      for (const a of ['data-testid', 'data-test', 'data-cy']) {
        const v = e.getAttribute(a);
        if (v) {
          test = [a, v];
          break;
        }
      }
      if (test) p += `[${test[0]}="${test[1].replace(/[\\"]/g, '\\$&')}"]`;
      else {
        const cls = Array.from(e.classList).filter((c) => /^[a-zA-Z_-][\w-]*$/.test(c) && c.length < 40 && !madeUp(c)).slice(0, 2);
        if (cls.length) p += `.${cls.map(esc).join('.')}`;
        const parent = e.parentElement;
        if (parent) {
          const same = Array.from(parent.children).filter((s) => s.tagName === e .tagName);
          if (same.length > 1) p += `:nth-of-type(${same.indexOf(e) + 1})`;
        }
      }
      parts.unshift(p);
      const sel = parts.join(' > ');
      if (unique(d, sel)) return sel;
    }
    return parts.join(' > ');
  };

  const pathOf = (el) => {
    const out = [];
    for (let e = el; e && e.tagName !== 'HTML' && e.tagName !== 'BODY' && out.length < 6; e = e.parentElement) out.unshift(short(e));
    return out.join(' > ');
  };

  // Self-contained copies of shared/text/clip.ts: pickInPage is serialized with toString() and runs in the page,
  // where module imports do not exist.
  const cut = (s, max) => {
    if (s.length <= max) return s;
    if (max <= 0) return '';
    const c = s.charCodeAt(max - 1);
    return s.slice(0, c >= 0xd800 && c <= 0xdbff ? max - 1 : max);
  };
  const cutDots = (s, max) => (s.length <= max ? s : `${cut(s, max - 1).trimEnd()}…`);

  // Never what a person typed: a framework may mirror a field into its HTML (React writes an input's value attribute
  // and a textarea's text as they change), so a field has no text and its value stays out of the HTML.
  const textOf = (el) => {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return '';
    const t = ((el).innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    return cutDots(t, 300);
  };
  const untyped = (html) =>
    html
      .replace(/<input\b(?:\s+[^\s"'>\/=]+(?:="[^"]*")?)*\s*\/?>/gi, (tag) => tag.replace(/\svalue="[^"]*"/gi, ''))
      .replace(/(<textarea\b(?:\s+[^\s"'>\/=]+(?:="[^"]*")?)*\s*>)[\s\S]*?(<\/textarea>)/gi, '$1$2');

  const htmlOf = (el) => {
    const full = untyped(el.outerHTML);
    if (full.length <= 1500) return full;
    // Long: the opening tag, how many children, the closing tag.
    const open = full.slice(0, full.indexOf('>') + 1);
    const n = el.children.length;
    const tagName = el.tagName.toLowerCase();
    return `${open.length > 600 ? `${cut(open, 600)}…>` : open}…${n ? ` ${n} child element${n === 1 ? '' : 's'}` : ''} …</${tagName}>`;
  };

  const STYLE_KEYS = [
    'display', 'position', 'width', 'height', 'margin', 'padding', 'gap', 'flex-direction', 'justify-content', 'align-items',
    'grid-template-columns', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'color',
    'background-color', 'background-image', 'border', 'border-radius', 'box-shadow', 'opacity', 'overflow', 'z-index',
  ];
  const DEFAULTS = new Set(['none', 'normal', 'auto', '0px', 'rgba(0, 0, 0, 0)', 'static', 'visible', 'start', '1', 'stretch', 'row', '0px none rgb(0, 0, 0)']);
  const stylesOf = (el) => {
    const cs = getComputedStyle(el);
    const out = {};
    for (const k of STYLE_KEYS) {
      let v = cs.getPropertyValue(k).trim();
      if (!v || DEFAULTS.has(v)) continue;
      if (k === 'border' && /^0px /.test(v)) continue;
      if (k === 'margin' && v === '0px') continue;
      if (k === 'font-family') v = v.split(',')[0].replace(/["']/g, '').trim();
      if (k === 'opacity' && v === '1') continue;
      if (k === 'z-index' && v === 'auto') continue;
      v = cutDots(v, 120);
      out[k] = v;
    }
    return out;
  };

  /** The component the element belongs to, read from the page's dev build (React, Vue, Svelte, Angular). */
  function componentOf(el) {
    const any = el;
    // React: the fiber on the element; its own debug source is where this element is written.
    const fiberKey = Object.keys(any).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    if (fiberKey) {

      const host = any[fiberKey];
      const nameOf = (t) => {
        if (!t || typeof t === 'string') return '';
        const o = t;
        return o.displayName || o.name || o.render?.displayName || o.render?.name || (o.type ? nameOf(o.type) : '');
      };
      const chain = [];
      for (let f = host.return; f && chain.length < 4; f = f.return) {
        const n = nameOf(f.type);
        if (n && /^[A-Z]/.test(n) && !chain.includes(n)) chain.push(n);
      }
      const src = host._debugSource;
      // React 19 has no _debugSource: the stack of where the element was made (its first frame outside React). Its
      // place is in the served (compiled) module; describe() maps it back through the module's source map.
      // The top frame is always React's own jsxDEV; its address does not say so in a Turbopack chunk.
      let file;
      let line;
      let column;
      let at;
      if (src?.fileName) {
        file = src.fileName;
        line = src.lineNumber;
        column = src.columnNumber;
      } else {
        const stack = host._debugStack?.stack ?? '';
        for (const l of stack.replace(/^Error.*\n/, '').split('\n').slice(1)) {
          const m = /\(?((?:https?|file|webpack[\w-]*):\/\/\S+?):(\d+):(\d+)\)?\s*$/.exec(l);
          if (!m || /node_modules|react-dom|react\.development|jsx-runtime|jsx-dev-runtime|\/\.vite\/deps\//.test(m[1])) continue;
          at = m[1];
          file = m[1].replace(/^(https?:\/\/[^/]+|file:\/\/|webpack[\w-]*:\/\/\/?(?:\([\w-]+\)\/\.\/)?)/, '').replace(/\?[^/]*$/, '');
          line = Number(m[2]);
          column = Number(m[3]);
          break;
        }
      }
      if (chain.length || file) return { framework: 'react', chain: chain.length ? chain : ['?'], file, line, column, ...(at ? { compiled: at } : {}) };
    }
    // Vue 3, then Vue 2.

    const vue = any.__vueParentComponent;
    if (vue) {
      const chain = [];
      for (let c = vue; c && chain.length < 4; c = c.parent) {
        const n = c.type?.__name || c.type?.name || (c.type?.__file ? c.type.__file.split('/').pop()?.replace(/\.vue$/, '') : '');
        if (n && !chain.includes(n)) chain.push(n);
      }
      // The component whose template writes the element: for content in a slot that is not the component around it.
      const owner = (any.__vnode)?.ctx ?? vue;
      return { framework: 'vue', chain: chain.length ? chain : ['?'], file: owner.type?.__file };
    }
    const vue2 = any.__vue__;
    if (vue2?.$options) return { framework: 'vue', chain: [vue2.$options.name || '?'], file: vue2.$options.__file };
    // Svelte (dev): where the element is written.
    for (let e = el; e; e = e.parentElement) {
      const meta = (e).__svelte_meta;
      if (meta?.loc?.file) return { framework: 'svelte', chain: [meta.loc.file.split('/').pop()?.replace(/\.svelte$/, '') || '?'], file: meta.loc.file, line: meta.loc.line != null ? meta.loc.line + 1 : undefined, column: meta.loc.column };
    }
    // Angular (dev): the component that owns the element.
    const ng = (window).ng;
    const owner = ng?.getOwningComponent?.(el);
    if (owner?.constructor?.name) return { framework: 'angular', chain: [owner.constructor.name.replace(/^_/, '')] };
    return undefined;
  }

  /** A place in a served module, back in its source: through the module's source map (inline, as Vite and most dev
   *  servers serve it, or a .map next to it). Null when there is none or it does not say. */
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const original = async (url, line, column) => {
    try {
      if (!/^https?:/.test(url)) return null;
      const get = (u) => {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 2000);
        return fetch(u, { signal: ctl.signal, credentials: 'same-origin' }).finally(() => clearTimeout(t));
      };
      const code = await (await get(url)).text();
      if (code.length > 8_000_000) return null;
      const ref = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(code.slice(-2_000_000));
      if (!ref) return null;

      let map;
      if (ref[1].startsWith('data:')) {
        const b64 = ref[1].slice(ref[1].indexOf(',') + 1);
        const raw = ref[1].includes(';base64,') ? atob(b64) : decodeURIComponent(b64);
        map = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (ch) => ch.charCodeAt(0))));
      } else map = await (await get(new URL(ref[1], url).href)).json();
      // Turbopack: one map per module of the chunk, each from its offset on. The last one that starts before the place.
      const part = map.sections?.findLast(({ offset: o }) => o.line < line - 1 || (o.line === line - 1 && o.column < column));
      if (part) {
        if (part.offset.line === line - 1) column -= part.offset.column;
        line -= part.offset.line;
        map = part.map;
      }
      const lines = (map.mappings ?? '').split(';');
      if (line < 1 || line > lines.length) return null;
      let src = 0;
      let sLine = 0;
      let sCol = 0;
      let best = null;
      for (let i = 0; i < line; i++) {
        let gCol = 0;
        for (const seg of lines[i].split(',')) {
          if (!seg) continue;
          const v = [];
          let n = 0;
          let shift = 0;
          for (const ch of seg) {
            const d = B64.indexOf(ch);
            if (d < 0) return null;
            n += (d & 31) << shift;
            if (d & 32) shift += 5;
            else {
              v.push(n & 1 ? -(n >> 1) : n >> 1);
              n = 0;
              shift = 0;
            }
          }
          gCol += v[0];
          if (v.length >= 4) {
            src += v[1];
            sLine += v[2];
            sCol += v[3];
          }
          // The last segment of the asked line that starts at or before the asked column.
          if (i === line - 1 && v.length >= 4 && gCol <= column - 1) best = [src, sLine, sCol];
        }
      }
      if (!best) return null;
      const name = map.sources?.[best[0]];
      if (!name) return null;
      // Vite names the file by its path in the project (/src/x.tsx) or on disk; others relative to the map.
      let file = (map.sourceRoot ? `${map.sourceRoot.replace(/\/$/, '')}/` : '') + name;
      if (/^https?:/.test(file)) file = new URL(file).pathname;
      else if (/^file:/.test(file)) file = decodeURI(new URL(file).pathname);
      else if (!file.startsWith('/') && !/^[a-z]+:/i.test(file)) file = new URL(file, url).pathname;
      return { file: file.replace(/^\/@fs\//, '/').replace(/^webpack:\/\/[^/]*\//, ''), line: best[1] + 1, column: best[2] + 1 };
    } catch {
      return null;
    }
  };

  const describe = async (el, more) => {
    const component = componentOf(el);
    if (component?.compiled && component.line && component.column) {
      const back = await original(component.compiled, component.line, component.column);
      if (back) {
        component.file = back.file;
        component.line = back.line;
        component.column = back.column;
        delete component.compiled;
      }
    }
    const r = rectOf(el);
    const vx = Math.max(0, r.x);
    const vy = Math.max(0, r.y);
    const vw = Math.min(innerWidth, r.x + r.width) - vx;
    const vh = Math.min(innerHeight, r.y + r.height) - vy;
    const o = offsets.get(el);
    const role = el.getAttribute('role') || undefined;
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('placeholder') || undefined;
    return {
      url: location.href,
      title: doc.title,
      tag: el.tagName.toLowerCase(),
      id: el.id || undefined,
      classes: Array.from(el.classList).slice(0, 12),
      selector: selectorOf(el),
      path: pathOf(el),
      text: textOf(el),
      html: htmlOf(el),
      role,
      label,
      rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
      visible: vw > 0 && vh > 0 ? { x: Math.round(vx), y: Math.round(vy), width: Math.round(vw), height: Math.round(vh) } : null,
      viewport: { width: innerWidth, height: innerHeight },
      dpr: devicePixelRatio || 1,
      styles: stylesOf(el),
      component,
      frame: o?.frame,
      more,
    };
  };

  if (opts.at) {
    const v = window.visualViewport;
    const vw = v?.width || innerWidth;
    const vh = v?.height || innerHeight;
    const left = v?.offsetLeft || 0;
    const top = v?.offsetTop || 0;
    const hit = deepest(left + opts.at.x * vw, top + opts.at.y * vh);
    const el = hit.el;
    if (!el) return Promise.resolve(null);
    offsets.set(el, { dx: hit.dx, dy: hit.dy, frame: hit.frame });
    return describe(el, false).then((p) => {
      const r = rectOf(el);
      return { ...p, crop: { x: (r.x - left) / vw, y: (r.y - top) / vh, width: r.width / vw, height: r.height / vh } };
    });
  }

  // ---- a pick by pointer or keys ----

  // The overlay: a box and a label in a shadow root on <html>, never in the page's own tree or styles.
  const host = doc.createElement('taskdesk-picker');
  overlay = host;
  const root = host.attachShadow({ mode: 'closed' });
  Object.assign(host.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483647', display: 'block' });
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', border: `2px solid ${accent}`, background: 'rgba(47,111,235,.12)', borderRadius: '2px',
    boxSizing: 'border-box', display: 'none', transition: 'all 60ms ease-out',
  });
  const tag = doc.createElement('div');
  Object.assign(tag.style, {
    position: 'fixed', display: 'none', font: '600 11px/1.3 -apple-system, system-ui, sans-serif', color: '#fff',
    background: accent, padding: '3px 6px', borderRadius: '4px', whiteSpace: 'nowrap', maxWidth: '70vw',
    overflow: 'hidden', textOverflow: 'ellipsis', boxShadow: '0 1px 4px rgba(0,0,0,.25)',
  });
  // A marked area: a dashed frame while the person drags.
  const mark = doc.createElement('div');
  Object.assign(mark.style, {
    position: 'fixed', border: `1.5px dashed ${accent}`, background: 'rgba(47,111,235,.06)', boxSizing: 'border-box', display: 'none',
  });
  root.append(box, tag, mark);
  doc.documentElement.append(host);
  // The crosshair over the whole page: a constructed sheet (allowed under a strict CSP, unlike an inline <style>).
  let cursor = null;
  try {
    cursor = new CSSStyleSheet();
    cursor.replaceSync('*, *::before, *::after { cursor: crosshair !important; }');
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, cursor];
  } catch {
    cursor = null;
  }

  let current = null;
  // ↑ goes to the parent; ↓ back down the way ↑ came.
  const down = [];

  const draw = () => {
    if (!current) {
      box.style.display = tag.style.display = 'none';
      return;
    }
    const r = rectOf(current);
    Object.assign(box.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
    const comp = componentOf(current);
    tag.textContent = `${comp ? `<${comp.chain[0]}> ` : ''}${short(current)}  ${Math.round(r.width)}×${Math.round(r.height)}`;
    tag.style.display = 'block';
    const above = r.y > 24;
    tag.style.left = `${Math.max(2, Math.min(r.x, innerWidth - 200))}px`;
    tag.style.top = `${above ? r.y - 22 : Math.min(innerHeight - 22, r.y + r.height + 4)}px`;
  };

  const setCurrent = (el, keep = false) => {
    if (!keep) down.length = 0;
    current = el;
    draw();
  };

  // ---- events ----

  return new Promise((resolve) => {
    let lastX = -1;
    let lastY = -1;
    // A click is being described (the source map may take a moment): later clicks and keys wait for it.
    let closing = false;
    const at = (x, y) => {
      lastX = x;
      lastY = y;
      const hit = deepest(x, y);
      if (hit.el) offsets.set(hit.el, { dx: hit.dx, dy: hit.dy, frame: hit.frame });
      if (hit.el !== current) setCurrent(hit.el);
    };
    // Frames of the same site get the same listeners (their clicks would reach their own page otherwise); their
    // events say where in the frame, so each is moved by where its frame sits in the top page.
    const offsetOf = (win) => {
      let dx = 0;
      let dy = 0;
      for (let v = win; v !== window; ) {
        const f = v.frameElement;
        if (!f) break;
        const r = f.getBoundingClientRect();
        dx += r.left + f.clientLeft;
        dy += r.top + f.clientTop;
        const up = f.ownerDocument.defaultView;
        if (!up) break;
        v = up;
      }
      return { dx, dy };
    };
    const topXY = (e) => {
      const v = e.view;
      if (!v || v === window) return [e.clientX, e.clientY];
      const o = offsetOf(v);
      return [e.clientX + o.dx, e.clientY + o.dy];
    };
    const wins = [];
    const collect = (win) => {
      wins.push(win);
      for (let i = 0; i < win.frames.length; i++) {
        try {
          const f = win.frames[i];
          if (f.document) collect(f);
        } catch {
          // a frame of another site: picked as a whole (deepest)
        }
      }
    };
    collect(window);
    const sheets = [];
    for (const v of wins.slice(1)) {
      try {
        const sh = new (v).CSSStyleSheet();
        sh.replaceSync('*, *::before, *::after { cursor: crosshair !important; }');
        v.document.adoptedStyleSheets = [...v.document.adoptedStyleSheets, sh];
        sheets.push([v.document, sh]);
      } catch {
        // no constructed sheets there: the frame keeps its cursor
      }
    }
    const onMove = (e) => at(...topXY(e));
    const onPointerMove = (e) => {
      onDrag(e);
    };
    const swallow = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Dragging marks an area: from the press, once the pointer moved more than a few pixels.
    let press = null;
    let area = null;
    let dragged = false;
    // Pointer events: the page's pointerdown is cancelled, which also holds back its mouse events while pressed.
    const onDown = (e) => {
      swallow(e);
      if (e.button !== 0 || closing) return;
      const [x, y] = topXY(e);
      press = { x, y };
      area = null;
    };
    const onDrag = (e) => {
      if (!press || !(e.buttons & 1)) return false;
      swallow(e);
      const [x, y] = topXY(e);
      if (!area && Math.abs(x - press.x) < 6 && Math.abs(y - press.y) < 6) return false;
      const x0 = Math.max(0, Math.min(press.x, x));
      const y0 = Math.max(0, Math.min(press.y, y));
      area = { x: x0, y: y0, width: Math.min(innerWidth, Math.max(press.x, x)) - x0, height: Math.min(innerHeight, Math.max(press.y, y)) - y0 };
      box.style.display = tag.style.display = 'none';
      Object.assign(mark.style, { display: 'block', left: `${area.x}px`, top: `${area.y}px`, width: `${area.width}px`, height: `${area.height}px` });
      return true;
    };
    // The smallest element that holds the whole area (from the one under its middle, up).
    const around = (a) => {
      const hit = deepest(a.x + a.width / 2, a.y + a.height / 2);
      let el = hit.el;
      if (el) offsets.set(el, { dx: hit.dx, dy: hit.dy, frame: hit.frame });
      while (el && el.parentElement && el.tagName !== 'BODY') {
        const r = rectOf(el);
        if (r.x <= a.x + 2 && r.y <= a.y + 2 && r.x + r.width >= a.x + a.width - 2 && r.y + r.height >= a.y + a.height - 2) break;
        const up = el.parentElement;
        const o = offsets.get(el);
        if (o) offsets.set(up, o);
        el = up;
      }
      return el ?? doc.body;
    };
    const onUp = (e) => {
      swallow(e);
      const a = area;
      press = null;
      area = null;
      if (!a || closing) return;
      dragged = true;
      closing = true;
      const r = { x: Math.round(a.x), y: Math.round(a.y), width: Math.round(a.width), height: Math.round(a.height) };
      void describe(around(a), e.shiftKey).then((p) => finish({ ...p, area: r, visible: r }));
    };
    const onClick = (e) => {
      swallow(e);
      if (e.button !== 0) return;
      // The click that ends a drag: the area is picked already.
      if (dragged) return;
      at(...topXY(e));
      if (current && !closing) {
        closing = true;
        void describe(current, e.shiftKey).then(finish);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        swallow(e);
        finish(null);
      } else if (e.key === 'Enter' && current) {
        swallow(e);
        if (closing) return;
        closing = true;
        void describe(current, e.shiftKey).then(finish);
      } else if (e.key === 'ArrowUp' && current?.parentElement && current.parentElement.tagName !== 'HTML') {
        swallow(e);
        down.push(current);
        const parent = current.parentElement;
        const o = offsets.get(current);
        if (o) offsets.set(parent, o);
        setCurrent(parent, true);
      } else if (e.key === 'ArrowDown' && down.length) {
        swallow(e);
        setCurrent(down.pop() ?? null, true);
      }
    };
    const onScroll = () => (lastX >= 0 ? at(lastX, lastY) : draw());
    const blocked = ['mousedown', 'mouseup', 'dblclick', 'contextmenu', 'auxclick', 'touchstart', 'dragstart', 'selectstart'];
    const finish = (out) => {
      for (const v of wins) {
        try {
          v.removeEventListener('mousemove', onMove, true);
          v.removeEventListener('click', onClick, true);
          v.removeEventListener('pointerdown', onDown, true);
          v.removeEventListener('pointermove', onPointerMove, true);
          v.removeEventListener('pointerup', onUp, true);
          v.removeEventListener('keydown', onKey, true);
          v.removeEventListener('scroll', onScroll, true);
          for (const t of blocked) v.removeEventListener(t, swallow, true);
        } catch {
          // the frame went away
        }
      }
      for (const [d, sh] of sheets) {
        try {
          d.adoptedStyleSheets = d.adoptedStyleSheets.filter((x) => x !== sh);
        } catch {
          // gone
        }
      }
      host.remove();
      if (cursor) doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== cursor);
      if (w.__dreamshiftPick === handle) delete w.__dreamshiftPick;
      resolve(out);
    };
    const handle = { cancel: () => finish(null) };
    w.__dreamshiftPick = handle;
    for (const v of wins) {
      v.addEventListener('mousemove', onMove, true);
      v.addEventListener('click', onClick, true);
      v.addEventListener('pointerdown', onDown, true);
      v.addEventListener('pointermove', onPointerMove, true);
      v.addEventListener('pointerup', onUp, true);
      v.addEventListener('keydown', onKey, true);
      v.addEventListener('scroll', onScroll, true);
      for (const t of blocked) v.addEventListener(t, swallow, true);
    }
  });
})({ at: { x: x, y: y } }).then(function (p) {
    return p && JSON.stringify(Object.assign({}, p, { styles: Object.entries(p.styles) }));
  });
})
