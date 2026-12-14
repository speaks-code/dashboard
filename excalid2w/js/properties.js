/* properties.js — barras verticales de propiedades para rectángulos y rombos.
   Mismo estilo que la barra superior: botones con icono; las opciones con varios valores
   abren un submenú a la derecha del botón.
   Solo se comunica con el motor mediante window.editorAPI y el evento "editor:estado".
   No toca la escena SVG ni el modelo. Sin dependencias externas. */
(() => {
  "use strict";

  const app = document.querySelector(".app");
  if (!app) return;
  const api = window.editorAPI;
  if (!api) {
    console.warn("properties.js: no existe window.editorAPI. Verifica que editor.js tenga el bloque " +
      "«API para paneles externos» y que se cargue ANTES que properties.js.");
    return;
  }

  function createPropertiesBar(shapeType) {
    const NS = "http://www.w3.org/2000/svg";

    const STROKE_COLORS = [
      { label: "Negro", value: "#25252b" },
      { label: "Rojo", value: "#e03131" },
      { label: "Verde", value: "#2f9e44" },
      { label: "Azul", value: "#1971c2" },
      { label: "Naranja", value: "#f08c00" }
    ];
    const FILL_COLORS = [
      { label: "Sin relleno", value: "transparent" },
      { label: "Rosa", value: "#ffc9c9" },
      { label: "Verde claro", value: "#b2f2bb" },
      { label: "Celeste", value: "#a5d8ff" },
      { label: "Amarillo", value: "#ffec99" },
      { label: "Blanco", value: "#ffffff" }
    ];
    const WIDTHS = [
      { label: "Borde fino", value: 1 },
      { label: "Borde medio", value: 2 },
      { label: "Borde grueso", value: 4 },
      { label: "Borde muy grueso", value: 6 }
    ];
    const DASHES = {
      solid: { label: "Borde continuo", dash: null, cap: null },
      dashed: { label: "Borde discontinuo", dash: "10 6", cap: null },
      dotted: { label: "Borde punteado", dash: "2 6", cap: "round" }
    };
    const CORNERS = [
      { label: "Esquinas rectas", value: 0 },
      { label: "Esquinas redondeadas", value: 12 }
    ];

    const refreshers = [];
    const elementOnly = [];
    const items = [];

    // ── Utilidades de DOM (sin innerHTML) ─────────────────────────────────────
    function el(tag, props = {}) {
      const node = document.createElement(tag);
      Object.entries(props).forEach(([k, v]) => {
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else node.setAttribute(k, v);
      });
      return node;
    }

    // Icono SVG a partir de una lista de formas [etiqueta, atributos].
    function icon(shapes) {
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("class", "ico");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      shapes.forEach(([tag, attrs]) => {
        const shape = document.createElementNS(NS, tag);
        Object.entries(attrs).forEach(([k, v]) => shape.setAttribute(k, v));
        svg.appendChild(shape);
      });
      return svg;
    }

    // Icono del sprite que ya existe en index.html.
    function spriteIcon(id) {
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("class", "ico");
      svg.setAttribute("aria-hidden", "true");
      const use = document.createElementNS(NS, "use");
      use.setAttribute("href", `#${id}`);
      svg.appendChild(use);
      return svg;
    }

    // ── Estado ────────────────────────────────────────────────────────────────
    function view() {
      const st = api.getState();
      const isTarget = st.selectedType === shapeType;
      return { st, isTarget, style: (isTarget ? st.style : st.defaults) || {} };
    }

    function dashKind(style) {
      const d = style["stroke-dasharray"];
      if (d === DASHES.dashed.dash) return "dashed";
      if (d === DASHES.dotted.dash) return "dotted";
      return "solid";
    }

    // Aplica a la forma seleccionada (si corresponde) y recuerda el valor para las próximas.
    // commit=false: cambio continuo (selector de color, deslizador); el historial se cierra aparte.
    function apply(props, commit = true) {
      const { st, isTarget } = view();
      if (isTarget) api.setShapeStyle(st.selectedId, shapeType, props, commit);
      api.setShapeDefaults(shapeType, props);
      refresh();
    }

    function commitIfElement() {
      if (view().isTarget) api.commitHistory();
    }

    // ── Barra y submenús ──────────────────────────────────────────────────────
    const bar = el("aside", {
      class: "barra-props", role: "toolbar", "aria-orientation": "vertical",
      "aria-label": { rect: "Propiedades del rectángulo", diamond: "Propiedades del rombo", ellipse: "Propiedades de la elipse", arrow: "Propiedades de la flecha" }[shapeType], hidden: ""
    });

    function closeAll(except = null) {
      items.forEach((it) => {
        if (it === except || it.fly.hidden) return;
        it.fly.hidden = true;
        it.btn.setAttribute("aria-expanded", "false");
        it.btn.classList.remove("activo");
      });
    }

    function toggle(it) {
      const open = it.fly.hidden;
      closeAll(it);
      it.fly.hidden = !open;
      it.btn.setAttribute("aria-expanded", String(open));
      it.btn.classList.toggle("activo", open);
    }

    // Botón de la barra que abre un submenú. indicatorKey: propiedad cuyo color se muestra bajo el icono.
    function addFlyoutItem(label, shapes, indicatorKey, build) {
      const wrap = el("div", { class: "pp-item" });
      const btn = el("button", {
        type: "button", class: "btn", title: label, "aria-label": label,
        "aria-haspopup": "true", "aria-expanded": "false"
      });
      btn.appendChild(icon(shapes));
      if (indicatorKey) {
        const ind = el("span", { class: "pp-ind", "aria-hidden": "true" });
        btn.appendChild(ind);
        refreshers.push(() => {
          const v = String(view().style[indicatorKey] || "").toLowerCase();
          const none = v === "transparent";
          ind.classList.toggle("pp-ind-none", none);
          ind.style.background = /^#[0-9a-f]{6}$/.test(v) ? v : "";
        });
      }
      const fly = el("div", { class: "pp-flyout", role: "group", "aria-label": label, hidden: "" });
      if (label === "Sentido") {
        fly.classList.add("pp-flyout-sentido");
        fly.style.width = "max-content";
        fly.style.minWidth = "0";
        fly.style.paddingInline = "8px";
      }
      fly.appendChild(el("h3", { class: "pp-etq", text: label }));
      build(fly);
      const it = { btn, fly };
      btn.addEventListener("click", () => toggle(it));
      wrap.appendChild(btn);
      wrap.appendChild(fly);
      bar.appendChild(wrap);
      items.push(it);
    }

    // Botón de acción directa (sin submenú).
    function addAction(label, iconNode, onClick) {
      const btn = el("button", { type: "button", class: "btn", title: label, "aria-label": label });
      btn.appendChild(iconNode);
      btn.addEventListener("click", () => { closeAll(); onClick(); });
      bar.appendChild(btn);
      elementOnly.push(btn);
    }

    function addSeparator(onlyElement) {
      const sep = el("span", { class: "pp-sep", role: "separator" });
      bar.appendChild(sep);
      if (onlyElement) elementOnly.push(sep);
    }

    // Fila de opciones con estado activo (aria-pressed).
    function choices(fly, list, isActive, pick, cls) {
      const row = el("div", { class: "pp-fila" });
      if (fly.classList.contains("pp-flyout-sentido")) {
        row.style.display = "flex";
        row.style.width = "max-content";
        row.style.gap = "6px";
      }
      const buttons = list.map((item) => {
        const b = el("button", {
          type: "button", class: cls, title: item.label, "aria-label": item.label, "aria-pressed": "false"
        });
        item.decorate(b);
        if (fly.classList.contains("pp-flyout-sentido")) {
          b.style.width = "34px";
          b.style.minWidth = "34px";
          b.style.paddingInline = "0";
          b.style.textAlign = "center";
        }
        b.addEventListener("click", () => { pick(item); closeAll(); });
        row.appendChild(b);
        return { b, item };
      });
      refreshers.push(() => {
        const style = view().style;
        buttons.forEach(({ b, item }) => b.setAttribute("aria-pressed", String(isActive(item, style))));
      });
      fly.appendChild(row);
      return row;
    }

    function colorItems(list) {
      return list.map((c) => ({
        ...c,
        decorate: (b) => {
          if (c.value === "transparent") b.classList.add("pp-sw-none");
          else b.style.background = c.value;
        }
      }));
    }

    function addCustomColor(row, key, label) {
      const input = el("input", { type: "color", class: "pp-color", "aria-label": label, title: label });
      input.addEventListener("input", () => apply({ [key]: input.value }, false));
      input.addEventListener("change", commitIfElement);
      refreshers.push(() => {
        const v = String(view().style[key] || "").toLowerCase();
        if (/^#[0-9a-f]{6}$/.test(v)) input.value = v;
      });
      row.appendChild(input);
    }

    // ── Opciones de construcción de la forma ──────────────────────────────────
    if (shapeType === "arrow") {
      addFlyoutItem("Sentido",
        [["path", { d: "M4 12h15m-5-5 5 5-5 5" }]],
        null,
        (fly) => choices(fly,
          [
            { key: "left", label: "Hacia la izquierda", decorate: (b) => { b.textContent = "←"; } },
            { key: "right", label: "Hacia la derecha", decorate: (b) => { b.textContent = "→"; } },
          ],
          (item, style) => (Number(style.x2) >= Number(style.x1) ? "right" : "left") === item.key,
          (item) => {
            const st = view().st;
            if (st.selectedType === "arrow") api.setArrowDirection(st.selectedId, item.key);
          }, "pp-op"));
    }

    addFlyoutItem(shapeType === "arrow" ? "Color" : "Color del borde",
      [["rect", { x: 5, y: 5, width: 14, height: 14, rx: 2, "stroke-width": 3 }]],
      "stroke",
      (fly) => {
        const row = choices(fly, colorItems(STROKE_COLORS),
          (item, s) => String(s.stroke || "").toLowerCase() === item.value,
          (item) => apply({ stroke: item.value }), "pp-sw");
        addCustomColor(row, "stroke", "Color de borde personalizado");
      });

    if (shapeType !== "arrow") addFlyoutItem("Color de fondo",
      [["rect", { x: 5, y: 5, width: 14, height: 14, rx: 2, fill: "currentColor", "fill-opacity": "0.3" }]],
      "fill",
      (fly) => {
        const row = choices(fly, colorItems(FILL_COLORS),
          (item, s) => String(s.fill || "").toLowerCase() === item.value,
          (item) => apply({ fill: item.value }), "pp-sw");
        addCustomColor(row, "fill", "Color de fondo personalizado");
      });

    addFlyoutItem(shapeType === "arrow" ? "Grosor" : "Ancho del borde",
      [["line", { x1: 4, y1: 7, x2: 20, y2: 7, "stroke-width": 1 }],
       ["line", { x1: 4, y1: 12, x2: 20, y2: 12, "stroke-width": 2.5 }],
       ["line", { x1: 4, y1: 18, x2: 20, y2: 18, "stroke-width": 4.5 }]],
      null,
      (fly) => choices(fly,
        WIDTHS.map((w) => ({
          ...w,
          decorate: (b) => b.appendChild(icon([["line", {
            x1: 4, y1: 12, x2: 20, y2: 12, "stroke-width": w.value, "stroke-linecap": "round"
          }]]))
        })),
        (item, s) => Number(s["stroke-width"]) === item.value,
        (item) => apply({ "stroke-width": item.value }), "pp-op"));

    addFlyoutItem(shapeType === "arrow" ? "Estilo de línea" : "Estilo del borde",
      [["line", { x1: 4, y1: 8, x2: 20, y2: 8 }],
       ["line", { x1: 4, y1: 13, x2: 20, y2: 13, "stroke-dasharray": "4 3" }],
       ["line", { x1: 4, y1: 18, x2: 20, y2: 18, "stroke-dasharray": "0.1 3.4", "stroke-linecap": "round" }]],
      null,
      (fly) => choices(fly,
        Object.entries(DASHES).map(([key, d]) => ({
          key, label: d.label,
          decorate: (b) => b.appendChild(icon([["line", {
            x1: 4, y1: 12, x2: 20, y2: 12, "stroke-width": 2.2,
            "stroke-dasharray": key === "dashed" ? "4 3" : key === "dotted" ? "0.1 3.4" : "none",
            "stroke-linecap": key === "dotted" ? "round" : "butt"
          }]]))
        })),
        (item, s) => dashKind(s) === item.key,
        (item) => apply({
          "stroke-dasharray": DASHES[item.key].dash,
          "stroke-linecap": DASHES[item.key].cap
        }), "pp-op"));

    if (shapeType === "rect") {
      addFlyoutItem("Esquinas",
        [["path", { d: "M5 19v-7a7 7 0 0 1 7-7h7" }]],
        null,
        (fly) => choices(fly,
          CORNERS.map((c) => ({
            ...c,
            decorate: (b) => b.appendChild(icon([["rect", {
              x: 5, y: 5, width: 14, height: 14, rx: c.value ? 5 : 0
            }]]))
          })),
          (item, s) => (Number(s.rx) > 0) === (item.value > 0),
          (item) => apply({ rx: item.value || null, ry: item.value || null }), "pp-op"));
    }

    addFlyoutItem("Opacidad",
      [["circle", { cx: 12, cy: 12, r: 8 }], ["path", { d: "M12 4a8 8 0 0 1 0 16z", fill: "currentColor" }]],
      null,
      (fly) => {
        const row = el("div", { class: "pp-fila pp-fila-op" });
        const range = el("input", {
          type: "range", min: "10", max: "100", step: "5", value: "100", "aria-label": "Opacidad"
        });
        const out = el("output", { class: "pp-valor" });
        range.addEventListener("input", () => {
          const pct = Number(range.value);
          apply({ opacity: pct >= 100 ? null : String(pct / 100) }, false);
        });
        range.addEventListener("change", commitIfElement);
        refreshers.push(() => {
          const s = view().style;
          const o = s.opacity === undefined ? 1 : Number(s.opacity);
          const pct = Math.round((Number.isFinite(o) ? o : 1) * 100);
          range.value = String(pct);
          out.textContent = `${pct} %`;
        });
        row.appendChild(range);
        row.appendChild(out);
        fly.appendChild(row);
      });

    // Acciones sobre la forma seleccionada
    addSeparator(true);
    addAction("Traer delante", spriteIcon("i-traer-delante"), () => api.arrange("front"));
    addAction("Enviar atrás", spriteIcon("i-enviar-atras"), () => api.arrange("back"));
    addAction("Duplicar (Ctrl+D)", icon([
      ["rect", { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
      ["path", { d: "M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" }]
    ]), () => api.duplicate());
    addAction("Eliminar (Supr)", icon([
      ["path", { d: "M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" }]
    ]), () => api.remove());

    app.appendChild(bar);

    // ── Sincronización ────────────────────────────────────────────────────────
    function refresh() {
      const { st, isTarget } = view();
      const anotherStyledShapeIsSelected = ["rect", "diamond", "ellipse", "arrow"].includes(st.selectedType) && !isTarget;
      const show = isTarget || (!anotherStyledShapeIsSelected && st.tool === shapeType);
      bar.hidden = !show;
      if (!show) { closeAll(); return; }
      elementOnly.forEach((n) => { n.hidden = !isTarget; });
      refreshers.forEach((fn) => fn());
    }

    document.addEventListener("editor:estado", refresh);
    document.addEventListener("pointerdown", (event) => {
      if (!bar.contains(event.target)) closeAll();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeAll();
    });
    refresh();
  }

  createPropertiesBar("rect");
  createPropertiesBar("diamond");
  createPropertiesBar("ellipse");
  createPropertiesBar("arrow");
})();
