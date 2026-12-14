/* editor.js — motor gráfico del editor (etapa menú «Más herramientas»).
   SVG principal. Modelo en memoria + historial. Sin npm ni frameworks. */
(() => {
  "use strict";

  const svg = document.getElementById("superficie-dibujo");
  const scene = document.getElementById("escena");
  const workspace = document.querySelector(".lienzo");
  const welcome = document.getElementById("pantalla-bienvenida");
  const toolButtons = [...document.querySelectorAll(".barra [data-tool]")];
  const menuButtons = [
    ...document.querySelectorAll("#menu-herramientas [data-tool]"),
  ];
  const imageInput = document.getElementById("input-imagen");
  const contextMenu = document.getElementById("menu-contextual");
  // El menú se monta directamente en body para escapar de cualquier contexto
  // de apilamiento creado por la barra superior o sus menús desplegables.
  if (contextMenu) document.body.appendChild(contextMenu);
  const contextOrder = document.getElementById("menu-contextual-orden");
  const contextToolButtons = [
    ...document.querySelectorAll("#menu-contextual [data-tool]"),
  ];

  if (!svg || !scene || !workspace) return;

  const NS = "http://www.w3.org/2000/svg";
  const XLINK = "http://www.w3.org/1999/xlink";

  // ── Estado ────────────────────────────────────────────────────────────────
  const model = [];
  let activeTool = "select";
  let selectedId = null;
  let operation = null;
  let nextId = 1;

  let pan = { x: 0, y: 0 };
  let zoom = 1;
  const ZOOM_MIN = 0.15;
  const ZOOM_MAX = 8;
  const ZOOM_STEP = 1.12;

  // Ningún elemento puede tener una dimensión (ancho, alto, longitud) menor a este valor, en unidades del lienzo.
  const MIN_ELEMENT_SIZE = 4;
  // Notas: relleno interior, interlineado y tamaño de letra
  const NOTE_PAD = 12;
  const NOTE_LINE = 22;
  const NOTE_FONT = 16;
  const NOTE_MIN_WIDTH = 60;

  let spacePressed = false;
  let clipboard = null;

  const history = [];
  let historyIndex = -1;
  const HISTORY_LIMIT = 60;
  let historyLocked = false;

  let handlesGroup = null;
  let editor = null; // editor de texto en el lugar (textarea sobre el lienzo)
  let laserLayer = null;

  const FILL_PALETTE = [
    "#ffffff",
    "#ffec99",
    "#ffc9c9",
    "#b2f2bb",
    "#a5d8ff",
    "#d0bfff",
    "#ffd8a8",
    "#e9ecef",
    "#ff6b6b",
    "#339af0",
    "#51cf66",
    "#fcc419",
  ];
  let fillIndex = 0;

  // Estilo inicial y predeterminado de los rectángulos.
  // Se mantiene separado de las demás herramientas para no alterar sus estilos.
  const rectDefaults = {
    fill: "#ffffff",
    stroke: "#25252b",
    "stroke-width": 2,
    rx: null,
    ry: null,
    opacity: null,
  };
  // El rombo conserva sus propios valores predeterminados, independientes del rectángulo.
  const diamondDefaults = {
    fill: "#ffffff",
    stroke: "#25252b",
    "stroke-width": 2,
    opacity: null,
  };

  // Constante Elipse
  const ellipseDefaults = {
    fill: "#ffffff",
    stroke: "#25252b",
    "stroke-width": 2,
  };
  // La flecha conserva sus propiedades de trazo de forma independiente.
  const arrowDefaults = {
    stroke: "#25252b",
    "stroke-width": 2,
    "stroke-dasharray": null,
    "stroke-linecap": "round",
    opacity: null,
  };

  const toolShortcuts = {
    v: "select",
    r: "rect",
    d: "diamond",
    o: "ellipse",
    a: "arrow",
    l: "line",
    p: "pencil",
    t: "text",
    n: "note",
    e: "eraser",
    f: "frame",
    k: "laser",
    b: "bucket",
    9: "image",
  };

  // ── Utilidades ────────────────────────────────────────────────────────────
  function createSvg(tag, attrs = {}) {
    const el = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === "href") el.setAttributeNS(XLINK, "href", v);
      else el.setAttribute(k, v);
    });
    return el;
  }

  function applyViewport() {
    if (editor) closeEditor(true);
    scene.setAttribute(
      "transform",
      `translate(${pan.x} ${pan.y}) scale(${zoom})`,
    );
  }

  function point(event) {
    const rect = svg.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - pan.x) / zoom,
      y: (event.clientY - rect.top - pan.y) / zoom,
    };
  }

  function screenPoint(event) {
    const rect = svg.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function findElement(target) {
    return target instanceof Element ? target.closest("[data-elemento]") : null;
  }

  // Amplía únicamente la zona interactiva de las flechas; no modifica su trazo.
  function findArrowAt(at) {
    const tolerance = 9 / Math.max(zoom, 0.01);
    let closest = null;
    let closestDistance = Infinity;

    for (const item of model) {
      if (item.type !== "arrow") continue;
      const node = scene.querySelector(`[data-elemento="${CSS.escape(item.id)}"]`);
      if (!node) continue;

      const x1 = Number(node.getAttribute("x1"));
      const y1 = Number(node.getAttribute("y1"));
      const x2 = Number(node.getAttribute("x2"));
      const y2 = Number(node.getAttribute("y2"));
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lengthSquared = dx * dx + dy * dy;
      const projection = lengthSquared
        ? Math.max(0, Math.min(1, ((at.x - x1) * dx + (at.y - y1) * dy) / lengthSquared))
        : 0;
      const px = x1 + projection * dx;
      const py = y1 + projection * dy;
      const distance = Math.hypot(at.x - px, at.y - py);
      const strokeWidth = Number(node.getAttribute("stroke-width")) || 2;
      const allowed = tolerance + strokeWidth / 2;

      if (distance <= allowed && distance < closestDistance) {
        closest = node;
        closestDistance = distance;
      }
    }
    return closest;
  }

  function ensureLaserLayer() {
    if (laserLayer) return laserLayer;
    laserLayer = createSvg("g", {
      class: "capa-laser",
      "pointer-events": "none",
    });
    svg.appendChild(laserLayer);
    return laserLayer;
  }

  // ── Historial ─────────────────────────────────────────────────────────────
  function cloneModel() {
    return model.map((item) => ({
      id: item.id,
      type: item.type,
      attrs: { ...item.attrs },
      text: item.text,
      href: item.href,
    }));
  }

  function pushHistory() {
    if (historyLocked) return;
    history.splice(historyIndex + 1);
    history.push({ model: cloneModel(), selectedId, nextId });
    if (history.length > HISTORY_LIMIT) history.shift();
    historyIndex = history.length - 1;
  }

  function restoreFromHistory(entry) {
    historyLocked = true;
    while (scene.firstChild) scene.removeChild(scene.firstChild);
    model.length = 0;
    entry.model.forEach((item) => {
      const node = recreateNode(item);
      if (!node) return;
      node.dataset.elemento = item.id;
      node.dataset.tipo = item.type;
      scene.appendChild(node);
      model.push({
        id: item.id,
        type: item.type,
        attrs: { ...item.attrs },
        text: item.text,
        href: item.href,
      });
    });
    nextId = entry.nextId;
    selectElement(entry.selectedId);
    updateWelcome();
    historyLocked = false;
  }

  function undo() {
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    restoreFromHistory(history[historyIndex]);
  }

  function redo() {
    if (historyIndex >= history.length - 1) return;
    historyIndex += 1;
    restoreFromHistory(history[historyIndex]);
  }

  pushHistory();

  // ── Modelo ────────────────────────────────────────────────────────────────
  function updateWelcome() {
    if (model.length === 0) {
      workspace.classList.remove("con-contenido");
      if (welcome) welcome.removeAttribute("aria-hidden");
    } else {
      workspace.classList.add("con-contenido");
      if (welcome) welcome.setAttribute("aria-hidden", "true");
    }
  }

  function addModel(type, attrs, node, extra = {}) {
    const id = `elemento-${nextId++}`;
    node.dataset.elemento = id;
    node.dataset.tipo = type;
    scene.appendChild(node);
    const record = { id, type, attrs: { ...attrs }, ...extra };
    model.push(record);
    updateWelcome();
    return id;
  }

  function syncAttrsFromNode(id, node) {
    const record = model.find((m) => m.id === id);
    if (!record) return;
    // Notas, marcos y embeds son grupos: sus medidas están en el primer rectángulo.
    if (node.tagName === "g") node = node.querySelector("rect") || node;
    const keepWidth = record.type === "text" ? record.attrs.width : undefined;
    const skip = new Set([
      "data-elemento",
      "data-tipo",
      "data-interactivo",
      "class",
      "transform",
      "style",
    ]);
    record.attrs = Object.fromEntries(
      [...node.attributes]
        .filter((a) => !skip.has(a.name) && !a.name.startsWith("xmlns"))
        .map((a) => [a.name, a.value]),
    );
    if (keepWidth !== undefined) record.attrs.width = keepWidth; // el ancho de ajuste del texto no es atributo SVG
  }

  // Un elemento es degenerado si alguna de sus dimensiones es menor que MIN_ELEMENT_SIZE.
  function isDegenerate(id) {
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    const b = node ? getBounds(id) : null;
    if (!b) return true;
    const type = node.dataset.tipo;
    if (type === "line" || type === "arrow")
      return Math.hypot(b.x2 - b.x1, b.y2 - b.y1) < MIN_ELEMENT_SIZE;
    if (type === "pencil")
      return Math.hypot(b.width, b.height) < MIN_ELEMENT_SIZE; // un trazo recto tiene alto 0: se mide la diagonal
    return b.width < MIN_ELEMENT_SIZE || b.height < MIN_ELEMENT_SIZE;
  }

  function removeElement(id, recordHistory = true) {
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    if (node) node.remove();
    const idx = model.findIndex((m) => m.id === id);
    if (idx >= 0) model.splice(idx, 1);
    if (selectedId === id) {
      selectedId = null;
      clearHandles();
    }
    updateWelcome();
    if (recordHistory) pushHistory();
    emitEditorState();
  }

  function emitEditorState() {
    document.dispatchEvent(new CustomEvent("editor:estado"));
  }

  function selectElement(id) {
    selectedId = id;
    scene.querySelectorAll("[data-elemento]").forEach((node) => {
      node.classList.toggle("seleccionado", node.dataset.elemento === id);
    });
    if (id) showHandles(id);
    else clearHandles();
    emitEditorState();
  }

  // ── Formas ────────────────────────────────────────────────────────────────
  function normalizeBox(start, end) {
    return {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    };
  }

  function makeShape(tool, start, end) {
    const box = normalizeBox(start, end);
    const common =
      tool === "rect"
        ? { ...rectDefaults }
        : tool === "diamond"
          ? { ...diamondDefaults }
          : tool === "ellipse"
            ? { ...ellipseDefaults }
            : { fill: "#ffffff", stroke: "#25252b", "stroke-width": 2 };
    let node, attrs;

    if (tool === "rect" || tool === "frame") {
      attrs = { ...box, ...common };
      Object.keys(attrs).forEach((key) => {
        if (attrs[key] === null || attrs[key] === undefined) delete attrs[key];
      });
      if (tool === "frame") {
        attrs.fill = "rgba(105,101,219,0.04)";
        attrs.stroke = "#6965db";
        attrs["stroke-dasharray"] = "8 4";
        attrs["stroke-width"] = 1.5;
      }
      node = createSvg("rect", attrs);
      if (tool === "frame") {
        const g = createSvg("g");
        g.appendChild(node);
        const label = createSvg("text", {
          x: box.x + 6,
          y: box.y - 6,
          class: "etiqueta-marco",
          fill: "#6965db",
          "font-size": 12,
        });
        label.textContent = "Marco";
        g.appendChild(label);
        node = g;
        attrs = { ...attrs, label: "Marco" };
      }
    } else if (tool === "diamond") {
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      attrs = {
        points: `${cx},${box.y} ${box.x + box.width},${cy} ${cx},${box.y + box.height} ${box.x},${cy}`,
        ...common,
      };
      node = createSvg("polygon", attrs);
    } else if (tool === "ellipse") {
      attrs = {
        cx: box.x + box.width / 2,
        cy: box.y + box.height / 2,
        rx: Math.max(box.width / 2, 0.5),
        ry: Math.max(box.height / 2, 0.5),
        ...common,
      };
      node = createSvg("ellipse", attrs);
    } else {
      const isArrow = tool === "arrow";
      attrs = {
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        fill: "none",
        ...(isArrow ? { ...arrowDefaults, color: arrowDefaults.stroke } : { stroke: "#25252b", "stroke-width": 2 }),
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      };
      Object.keys(attrs).forEach((key) => {
        if (attrs[key] === null || attrs[key] === undefined || attrs[key] === "") delete attrs[key];
      });
      if (isArrow) attrs["marker-end"] = "url(#punta-flecha)";
      node = createSvg("line", attrs);
    }

    const id = addModel(tool === "frame" ? "frame" : tool, attrs, node);
    return { id, node, type: tool === "frame" ? "frame" : tool };
  }

  function updateShape(preview, start, end) {
    const box = normalizeBox(start, end);
    const node = preview.node;
    const type = preview.type;

    if (type === "rect") {
      node.setAttribute("x", box.x);
      node.setAttribute("y", box.y);
      node.setAttribute("width", Math.max(box.width, 1));
      node.setAttribute("height", Math.max(box.height, 1));
    } else if (type === "frame") {
      const rect = node.tagName === "g" ? node.querySelector("rect") : node;
      const label = node.tagName === "g" ? node.querySelector("text") : null;
      if (rect) {
        rect.setAttribute("x", box.x);
        rect.setAttribute("y", box.y);
        rect.setAttribute("width", Math.max(box.width, 1));
        rect.setAttribute("height", Math.max(box.height, 1));
      }
      if (label) {
        label.setAttribute("x", box.x + 6);
        label.setAttribute("y", box.y - 6);
      }
    } else if (type === "diamond") {
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      node.setAttribute(
        "points",
        `${cx},${box.y} ${box.x + box.width},${cy} ${cx},${box.y + box.height} ${box.x},${cy}`,
      );
    } else if (type === "ellipse") {
      node.setAttribute("cx", box.x + box.width / 2);
      node.setAttribute("cy", box.y + box.height / 2);
      node.setAttribute("rx", Math.max(box.width / 2, 0.5));
      node.setAttribute("ry", Math.max(box.height / 2, 0.5));
    } else {
      node.setAttribute("x2", end.x);
      node.setAttribute("y2", end.y);
    }
    syncAttrsFromNode(
      preview.id,
      type === "frame" && node.tagName === "g"
        ? node.querySelector("rect")
        : node,
    );
  }

  function addPencil(start) {
    const node = createSvg("path", {
      d: `M ${start.x} ${start.y}`,
      fill: "none",
      stroke: "#25252b",
      "stroke-width": 2.4,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    const id = addModel("pencil", { d: node.getAttribute("d") }, node);
    return { id, node };
  }

  // ── Texto: medición, ajuste de línea y edición ─────────────────────────────
  const measureCtx = document.createElement("canvas").getContext("2d");

  function measureWidth(str, fontSize) {
    measureCtx.font = `${fontSize}px ${getComputedStyle(svg).fontFamily}`;
    return measureCtx.measureText(str).width;
  }

  // Divide el texto en líneas que no superen maxWidth (0 = sin ajuste).
  function wrapLines(content, maxWidth, fontSize) {
    const out = [];
    String(content)
      .split("\n")
      .forEach((paragraph) => {
        if (!maxWidth) {
          out.push(paragraph);
          return;
        }
        let line = "";
        paragraph.split(" ").forEach((word) => {
          const test = line ? `${line} ${word}` : word;
          if (measureWidth(test, fontSize) <= maxWidth) {
            line = test;
            return;
          }
          if (line) {
            out.push(line);
            line = "";
          }
          if (measureWidth(word, fontSize) <= maxWidth) {
            line = word;
            return;
          }
          let chunk = ""; // palabra más larga que la línea: se parte por letras
          for (const ch of word) {
            if (chunk && measureWidth(chunk + ch, fontSize) > maxWidth) {
              out.push(chunk);
              chunk = ch;
            } else chunk += ch;
          }
          line = chunk;
        });
        out.push(line);
      });
    return out;
  }

  function fillTspans(textNode, lines, x, lineHeight) {
    while (textNode.firstChild) textNode.removeChild(textNode.firstChild);
    lines.forEach((line, i) => {
      const span = createSvg("tspan", { x, dy: i === 0 ? 0 : lineHeight });
      span.textContent = line === "" ? " " : line; // una línea vacía conserva su altura
      textNode.appendChild(span);
    });
  }

  function noteMinHeight(lineCount) {
    return Math.max(40, lineCount * NOTE_LINE + 16);
  }

  // Redistribuye el texto de un elemento "text" o "note" según su ancho actual.
  function layoutText(node, type, attrs, content) {
    if (type === "text") {
      const size = Number(attrs["font-size"]) || 20;
      const lines = wrapLines(content, Number(attrs.width) || 0, size);
      node.setAttribute("x", attrs.x);
      fillTspans(node, lines, Number(attrs.x), size * 1.3);
      return lines;
    }
    const rect = node.querySelector("rect");
    const text = node.querySelector("text");
    const x = Number(rect.getAttribute("x"));
    const y = Number(rect.getAttribute("y"));
    const w = Number(rect.getAttribute("width"));
    const lines = wrapLines(content, Math.max(w - 2 * NOTE_PAD, 20), NOTE_FONT);
    text.setAttribute("x", x + NOTE_PAD);
    text.setAttribute("y", y + 25);
    fillTspans(text, lines, x + NOTE_PAD, NOTE_LINE);
    return lines;
  }

  function buildNote(x, y, width, height, content) {
    const group = createSvg("g");
    group.appendChild(
      createSvg("rect", { x, y, width, height, rx: 4, class: "nota-fondo" }),
    );
    group.appendChild(createSvg("text", { class: "texto-nota" }));
    const lines = layoutText(group, "note", null, content);
    const minH = noteMinHeight(lines.length);
    if (height < minH) group.querySelector("rect").setAttribute("height", minH);
    return group;
  }

  function createTextOrNote(tool, at, content) {
    if (tool === "text") {
      const attrs = { x: at.x, y: at.y, "font-size": 20, fill: "#25252b" };
      const node = createSvg("text", {
        x: at.x,
        y: at.y,
        fill: attrs.fill,
        "font-size": 20,
      });
      layoutText(node, "text", attrs, content);
      return addModel("text", attrs, node, { text: content });
    }
    const longest = Math.max(...content.split("\n").map((l) => l.length));
    const width = Math.max(130, Math.min(280, longest * 9 + 24));
    const group = buildNote(at.x, at.y, width, 76, content);
    const height = Number(group.querySelector("rect").getAttribute("height"));
    return addModel("note", { x: at.x, y: at.y, width, height }, group, {
      text: content,
    });
  }

  // Reaplica el texto de un elemento ya existente (tras editarlo o cambiar su ancho).
  function relayoutElement(id) {
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    const record = model.find((m) => m.id === id);
    if (!node || !record) return;
    if (record.type === "text") {
      layoutText(node, "text", record.attrs, record.text || "");
    } else if (record.type === "note") {
      const lines = layoutText(node, "note", null, record.text || "");
      const rect = node.querySelector("rect");
      const minH = noteMinHeight(lines.length);
      if (Number(rect.getAttribute("height")) < minH)
        rect.setAttribute("height", minH);
      syncAttrsFromNode(id, node);
    }
  }

  function closeEditor(commit) {
    if (!editor) return;
    const ed = editor;
    editor = null;
    const content = ed.area.value.replace(/\s+$/, "");
    ed.area.remove();
    if (ed.node) ed.node.style.visibility = "";
    if (!commit) return;
    if (ed.id) {
      const record = model.find((m) => m.id === ed.id);
      if (!record) return;
      if (!content.trim()) {
        removeElement(ed.id);
        return;
      } // texto vacío: se elimina el elemento
      if (content !== record.text) {
        record.text = content;
        relayoutElement(ed.id);
        selectElement(ed.id);
        pushHistory();
      }
    } else if (content.trim()) {
      const id = createTextOrNote(ed.tool, ed.at, content);
      selectElement(id);
      pushHistory();
    }
  }

  // Abre un textarea sobre el lienzo para escribir o editar un texto o una nota.
  function openTextEditor({ id = null, tool = null, at = null }) {
    closeEditor(true);
    let type = tool;
    let record = null;
    let node = null;
    if (id) {
      record = model.find((m) => m.id === id);
      node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
      if (!record || !node) return;
      type = record.type;
    }
    const area = document.createElement("textarea");
    area.className = type === "note" ? "editor-texto nota" : "editor-texto";
    area.setAttribute(
      "aria-label",
      type === "note" ? "Texto de la nota" : "Texto",
    );
    area.spellcheck = false;
    area.value = record ? record.text || "" : "";

    if (type === "text") {
      const size = record ? Number(record.attrs["font-size"]) || 20 : 20;
      const bx = record ? Number(node.getAttribute("x")) : at.x;
      const by = record ? Number(node.getAttribute("y")) : at.y;
      const wrapW = record ? Number(record.attrs.width) || 0 : 0;
      area.style.left = `${pan.x + bx * zoom}px`;
      area.style.top = `${pan.y + (by - size * 0.95) * zoom}px`;
      area.style.width = `${Math.max(wrapW * zoom, 220)}px`;
      area.style.fontSize = `${size * zoom}px`;
      area.style.lineHeight = "1.3";
      area.style.color = (record && record.attrs.fill) || "#25252b";
      const grow = () => {
        area.style.height = "auto";
        area.style.height = `${area.scrollHeight + 2}px`;
      };
      area.addEventListener("input", grow);
      workspace.appendChild(area);
      grow();
    } else {
      const rect = node ? node.querySelector("rect") : null;
      const bx = rect ? Number(rect.getAttribute("x")) : at.x;
      const by = rect ? Number(rect.getAttribute("y")) : at.y;
      const bw = rect ? Number(rect.getAttribute("width")) : 220;
      const bh = rect ? Number(rect.getAttribute("height")) : 110;
      area.style.left = `${pan.x + bx * zoom}px`;
      area.style.top = `${pan.y + by * zoom}px`;
      area.style.width = `${bw * zoom}px`;
      area.style.height = `${bh * zoom}px`;
      area.style.fontSize = `${NOTE_FONT * zoom}px`;
      area.style.lineHeight = `${NOTE_LINE * zoom}px`;
      area.style.padding = `${NOTE_PAD * zoom}px`;
      workspace.appendChild(area);
    }

    if (node) node.style.visibility = "hidden";
    editor = { area, id, tool, at, node };
    area.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (
        event.key === "Escape" ||
        (event.key === "Enter" && (event.ctrlKey || event.metaKey))
      ) {
        event.preventDefault();
        closeEditor(true);
        // Al terminar de escribir, volver a la herramienta de selección.
        // Evita que Texto o Nota sigan activas para el siguiente clic en el lienzo.
        setTool("select");
      }
    });
    area.addEventListener("pointerdown", (event) => event.stopPropagation());
    area.addEventListener("blur", () => {
      if (editor && editor.area === area) closeEditor(true);
    });
    // El foco se pide después del pointerdown; si no, el propio clic se lo quita al textarea.
    setTimeout(() => {
      if (editor && editor.area === area) {
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
      }
    }, 0);
  }

  function insertImageAt(dataUrl, at, naturalW, naturalH) {
    const maxSide = 320;
    let w = naturalW || 200;
    let h = naturalH || 150;
    if (w > maxSide || h > maxSide) {
      const scale = maxSide / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    const node = createSvg("image", {
      x: at.x - w / 2,
      y: at.y - h / 2,
      width: w,
      height: h,
      href: dataUrl,
      preserveAspectRatio: "xMidYMid meet",
    });
    const id = addModel(
      "image",
      {
        x: at.x - w / 2,
        y: at.y - h / 2,
        width: w,
        height: h,
      },
      node,
      { href: dataUrl },
    );
    selectElement(id);
    pushHistory();
  }

  // ── Incrustación web ──────────────────────────────────────────────────────
  // Solo se aceptan direcciones https://. YouTube se convierte a su dirección de
  // incrustación (la portada y las páginas "watch" envían X-Frame-Options y se bloquean).
  const EMBED_ALLOW = "fullscreen; picture-in-picture"; // solo nombres que Chrome y Firefox reconocen

  function normalizeEmbedUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return { error: "Escribe una dirección." };
    let u;
    try {
      u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    } catch (_) {
      return { error: "La dirección no es válida." };
    }
    if (u.protocol !== "https:")
      return {
        error: "Solo se permiten direcciones que empiecen por https://",
      };
    if (u.origin === window.location.origin) {
      return {
        error: "No se permite incrustar páginas del mismo sitio del editor.",
      };
    }

    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    if (
      host === "youtube.com" ||
      host === "youtube-nocookie.com" ||
      host === "youtu.be"
    ) {
      const parts = u.pathname.split("/").filter(Boolean);
      let id = null;
      if (host === "youtu.be") id = parts[0];
      else if (parts[0] === "watch") id = u.searchParams.get("v");
      else if (["embed", "shorts", "live", "v"].includes(parts[0]))
        id = parts[1];
      const list = u.searchParams.get("list");
      let target;
      if (id && /^[\w-]{11}$/.test(id)) {
        target = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
        const t = u.searchParams.get("t") || u.searchParams.get("start");
        if (t && /^\d+s?$/.test(t))
          target.searchParams.set("start", parseInt(t, 10));
      } else if (list && /^[\w-]+$/.test(list)) {
        target = new URL("https://www.youtube-nocookie.com/embed/videoseries");
        target.searchParams.set("list", list);
      } else {
        return {
          error:
            "YouTube no permite incrustar su portada ni sus páginas generales.\n" +
            "Pega el enlace de un video (watch, youtu.be o shorts) o de una lista de reproducción.",
        };
      }
      return { url: target.href, proveedor: "YouTube" };
    }
    return { url: u.href, proveedor: host };
  }

  function createEmbedFrame(url) {
    const iframe = document.createElement("iframe");
    iframe.src = url; // ya validada por normalizeEmbedUrl
    iframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation",
    );
    iframe.setAttribute("allow", EMBED_ALLOW);
    iframe.setAttribute("allowfullscreen", "");
    iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    iframe.setAttribute("loading", "lazy");
    iframe.setAttribute("title", "Contenido web incrustado");
    iframe.style.cssText =
      "width:100%;height:100%;border:1px solid #6965db;border-radius:6px;background:#fff;";
    return iframe;
  }

  function insertEmbed(url, at) {
    const w = 320;
    const h = 200;
    const fo = createSvg("foreignObject", {
      x: at.x,
      y: at.y,
      width: w,
      height: h,
    });
    const iframe = createEmbedFrame(url);
    fo.appendChild(iframe);
    const border = createSvg("rect", {
      x: at.x,
      y: at.y,
      width: w,
      height: h,
      fill: "none",
      stroke: "#6965db",
      "stroke-width": 1.5,
      rx: 6,
    });
    const g = createSvg("g");
    g.appendChild(border);
    g.appendChild(fo);
    g.appendChild(
      createSvg("rect", {
        x: at.x,
        y: at.y,
        width: w,
        height: h,
        class: "embed-tapa",
      }),
    );
    const id = addModel(
      "embed",
      { x: at.x, y: at.y, width: w, height: h, url },
      g,
      { text: url },
    );
    selectElement(id);
    pushHistory();
  }

  // Un embed se mueve y se selecciona como cualquier elemento: una "tapa" transparente captura el ratón.
  // Con doble clic se desactiva la tapa para poder usar la página incrustada; un clic fuera la restablece.
  function clearEmbedInteractive() {
    scene
      .querySelectorAll("[data-interactivo]")
      .forEach((n) => n.removeAttribute("data-interactivo"));
  }

  function recreateNode(item) {
    const a = item.attrs || {};
    if (item.type === "rect") {
      return createSvg("rect", {
        x: a.x,
        y: a.y,
        width: a.width,
        height: a.height,
        fill: a.fill || "#ffffff",
        stroke: a.stroke || "#25252b",
        "stroke-width": a["stroke-width"] || 2,
      });
    }
    if (item.type === "frame") {
      const g = createSvg("g");
      const rect = createSvg("rect", {
        x: a.x,
        y: a.y,
        width: a.width,
        height: a.height,
        fill: a.fill || "rgba(105,101,219,0.04)",
        stroke: a.stroke || "#6965db",
        "stroke-width": a["stroke-width"] || 1.5,
        "stroke-dasharray": a["stroke-dasharray"] || "8 4",
      });
      g.appendChild(rect);
      const label = createSvg("text", {
        x: Number(a.x) + 6,
        y: Number(a.y) - 6,
        class: "etiqueta-marco",
        fill: "#6965db",
        "font-size": 12,
      });
      label.textContent = a.label || item.text || "Marco";
      g.appendChild(label);
      return g;
    }

    if (item.type === "diamond") {
      return createSvg("polygon", {
        points: a.points,
        fill: a.fill || "#ffffff",
        stroke: a.stroke || "#25252b",
        "stroke-width": a["stroke-width"] || 2,
      });
    }

    if (item.type === "ellipse") {
      const attrs = {
        cx: a.cx,
        cy: a.cy,
        rx: a.rx,
        ry: a.ry,
        fill: a.fill || "#ffffff",
        stroke: a.stroke || "#25252b",
        "stroke-width": a["stroke-width"] || 2,
      };

      ["stroke-dasharray", "stroke-linecap", "opacity"].forEach((k) => {
        if (a[k] !== undefined && a[k] !== null && a[k] !== "") attrs[k] = a[k];
      });

      return createSvg("ellipse", attrs);
    }

    if (item.type === "line" || item.type === "arrow") {
      const attrs = {
        x1: a.x1,
        y1: a.y1,
        x2: a.x2,
        y2: a.y2,
        fill: "none",
        stroke: a.stroke || "#25252b",
        "stroke-width": a["stroke-width"] || 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      };
      if (item.type === "arrow") {
        attrs.color = a.color || a.stroke || "#25252b";
        attrs["marker-end"] = "url(#punta-flecha)";
      }
      ["stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity"].forEach((key) => {
        if (a[key] !== undefined && a[key] !== null && a[key] !== "") attrs[key] = a[key];
      });
      return createSvg("line", attrs);
    }
    if (item.type === "pencil") {
      return createSvg("path", {
        d: a.d || "M 0 0",
        fill: "none",
        stroke: a.stroke || "#25252b",
        "stroke-width": a["stroke-width"] || 2.4,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      });
    }
    if (item.type === "text") {
      const attrs = {
        ...a,
        x: Number(a.x),
        "font-size": Number(a["font-size"]) || 20,
        fill: a.fill || "#25252b",
      };
      const node = createSvg("text", {
        x: attrs.x,
        y: a.y,
        fill: attrs.fill,
        "font-size": attrs["font-size"],
      });
      layoutText(node, "text", attrs, item.text || "");
      return node;
    }
    if (item.type === "note") {
      return buildNote(
        Number(a.x) || 0,
        Number(a.y) || 0,
        Number(a.width) || 140,
        Number(a.height) || 80,
        item.text || "",
      );
    }
    if (item.type === "image") {
      return createSvg("image", {
        x: a.x,
        y: a.y,
        width: a.width,
        height: a.height,
        href: item.href || a.href || "",
        preserveAspectRatio: "xMidYMid meet",
      });
    }
    if (item.type === "embed") {
      const x = Number(a.x) || 0;
      const y = Number(a.y) || 0;
      const w = Number(a.width) || 320;
      const h = Number(a.height) || 200;
      const g = createSvg("g");
      g.appendChild(
        createSvg("rect", {
          x,
          y,
          width: w,
          height: h,
          fill: "none",
          stroke: "#6965db",
          "stroke-width": 1.5,
          rx: 6,
        }),
      );
      const fo = createSvg("foreignObject", { x, y, width: w, height: h });
      const checked = normalizeEmbedUrl(item.text || a.url || "");
      const iframe = createEmbedFrame(checked.url || "about:blank");
      fo.appendChild(iframe);
      g.appendChild(fo);
      g.appendChild(
        createSvg("rect", { x, y, width: w, height: h, class: "embed-tapa" }),
      );
      return g;
    }
    return null;
  }

  // ── Bounds y manijas ──────────────────────────────────────────────────────
  function getBounds(id) {
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    if (!node) return null;
    const type = node.dataset.tipo;

    if (type === "rect" || type === "image") {
      const el = type === "image" ? node : node;
      return {
        x: Number(el.getAttribute("x")),
        y: Number(el.getAttribute("y")),
        width: Number(el.getAttribute("width")),
        height: Number(el.getAttribute("height")),
      };
    }
    if (type === "frame" || type === "embed") {
      const rect = node.querySelector("rect") || node;
      return {
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        width: Number(rect.getAttribute("width")),
        height: Number(rect.getAttribute("height")),
      };
    }
    if (type === "ellipse") {
      const cx = Number(node.getAttribute("cx"));
      const cy = Number(node.getAttribute("cy"));
      const rx = Number(node.getAttribute("rx"));
      const ry = Number(node.getAttribute("ry"));
      return { x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2 };
    }
    if (type === "diamond") {
      const pts = node
        .getAttribute("points")
        .trim()
        .split(/\s+/)
        .map((p) => {
          const [x, y] = p.split(",").map(Number);
          return { x, y };
        });
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
    }
    if (type === "line" || type === "arrow") {
      const x1 = Number(node.getAttribute("x1"));
      const y1 = Number(node.getAttribute("y1"));
      const x2 = Number(node.getAttribute("x2"));
      const y2 = Number(node.getAttribute("y2"));
      return {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1) || 1,
        height: Math.abs(y2 - y1) || 1,
        x1,
        y1,
        x2,
        y2,
      };
    }
    if (type === "text") {
      let bbox = {
        y: Number(node.getAttribute("y")) - 20,
        width: 80,
        height: 24,
      };
      try {
        bbox = node.getBBox();
      } catch (_) {}
      const record = model.find((m) => m.id === id);
      const wrapW = record ? Number(record.attrs.width) || 0 : 0;
      return {
        x: Number(node.getAttribute("x")),
        y: bbox.y,
        width: Math.max(wrapW || bbox.width, 40),
        height: Math.max(bbox.height, 20),
      };
    }
    if (type === "note") {
      const rect = node.querySelector("rect");
      if (!rect) return null;
      return {
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        width: Number(rect.getAttribute("width")),
        height: Number(rect.getAttribute("height")),
      };
    }
    if (type === "pencil") {
      try {
        const bbox = node.getBBox();
        return {
          x: bbox.x,
          y: bbox.y,
          width: bbox.width || 1,
          height: bbox.height || 1,
        };
      } catch {
        return { x: 0, y: 0, width: 1, height: 1 };
      }
    }
    return null;
  }

  function clearHandles() {
    if (handlesGroup) {
      handlesGroup.remove();
      handlesGroup = null;
    }
  }

  function showHandles(id) {
    clearHandles();
    const bounds = getBounds(id);
    if (!bounds) return;
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    const type = node ? node.dataset.tipo : null;
    const isLineLike = type === "line" || type === "arrow";

    handlesGroup = createSvg("g", { class: "manijas", "data-for": id });
    handlesGroup.appendChild(
      createSvg("rect", {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        class: "marco-seleccion",
        fill: "none",
      }),
    );

    const positions =
      type === "text"
        ? [
            { name: "w", x: bounds.x, y: bounds.y + bounds.height / 2 },
            {
              name: "e",
              x: bounds.x + bounds.width,
              y: bounds.y + bounds.height / 2,
            },
          ]
        : isLineLike
          ? [
              { name: "start", x: bounds.x1, y: bounds.y1 },
              { name: "end", x: bounds.x2, y: bounds.y2 },
            ]
          : [
              { name: "nw", x: bounds.x, y: bounds.y },
              { name: "n", x: bounds.x + bounds.width / 2, y: bounds.y },
              { name: "ne", x: bounds.x + bounds.width, y: bounds.y },
              {
                name: "e",
                x: bounds.x + bounds.width,
                y: bounds.y + bounds.height / 2,
              },
              {
                name: "se",
                x: bounds.x + bounds.width,
                y: bounds.y + bounds.height,
              },
              {
                name: "s",
                x: bounds.x + bounds.width / 2,
                y: bounds.y + bounds.height,
              },
              { name: "sw", x: bounds.x, y: bounds.y + bounds.height },
              { name: "w", x: bounds.x, y: bounds.y + bounds.height / 2 },
            ];

    const size = 8 / zoom;
    positions.forEach((p) => {
      handlesGroup.appendChild(
        createSvg("rect", {
          x: p.x - size / 2,
          y: p.y - size / 2,
          width: size,
          height: size,
          class: "manija",
          "data-handle": p.name,
          "data-elemento-padre": id,
        }),
      );
    });
    scene.appendChild(handlesGroup);
  }

  function applyResize(id, handle, startBounds, current) {
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    if (!node) return;
    const type = node.dataset.tipo;
    let { x, y, width, height } = startBounds;
    const minSize = 8;

    if (type === "line" || type === "arrow") {
      const other =
        handle === "start"
          ? {
              x: Number(node.getAttribute("x2")),
              y: Number(node.getAttribute("y2")),
            }
          : {
              x: Number(node.getAttribute("x1")),
              y: Number(node.getAttribute("y1")),
            };
      if (
        Math.hypot(current.x - other.x, current.y - other.y) < MIN_ELEMENT_SIZE
      )
        return; // evita longitud 0
      if (handle === "start") {
        node.setAttribute("x1", current.x);
        node.setAttribute("y1", current.y);
      } else if (handle === "end") {
        node.setAttribute("x2", current.x);
        node.setAttribute("y2", current.y);
      }
      syncAttrsFromNode(id, node);
      showHandles(id);
      return;
    }

    if (type === "text") {
      // el texto solo cambia de ancho y se redistribuye
      const right = x + width;
      let nx = x;
      let nw = width;
      if (handle.includes("w")) {
        nw = Math.max(40, right - current.x);
        nx = right - nw;
      }
      if (handle.includes("e")) nw = Math.max(40, current.x - x);
      const record = model.find((m) => m.id === id);
      if (!record) return;
      record.attrs.x = nx;
      record.attrs.width = nw;
      relayoutElement(id);
      showHandles(id);
      return;
    }

    if (handle.includes("w")) {
      const right = x + width;
      width = Math.max(minSize, right - current.x);
      x = right - width;
    }
    if (handle.includes("e")) width = Math.max(minSize, current.x - x);
    if (handle.includes("n")) {
      const bottom = y + height;
      height = Math.max(minSize, bottom - current.y);
      y = bottom - height;
    }
    if (handle.includes("s")) height = Math.max(minSize, current.y - y);

    if (type === "rect" || type === "image") {
      node.setAttribute("x", x);
      node.setAttribute("y", y);
      node.setAttribute("width", width);
      node.setAttribute("height", height);
    } else if (type === "frame" || type === "embed") {
      const label = node.querySelector("text");
      const fo = node.querySelector("foreignObject");
      node.querySelectorAll("rect").forEach((rect) => {
        // el embed tiene borde y "tapa": ambos cambian
        rect.setAttribute("x", x);
        rect.setAttribute("y", y);
        rect.setAttribute("width", width);
        rect.setAttribute("height", height);
      });
      if (label) {
        label.setAttribute("x", x + 6);
        label.setAttribute("y", y - 6);
      }
      if (fo) {
        fo.setAttribute("x", x);
        fo.setAttribute("y", y);
        fo.setAttribute("width", width);
        fo.setAttribute("height", height);
      }
    } else if (type === "ellipse") {
      node.setAttribute("cx", x + width / 2);
      node.setAttribute("cy", y + height / 2);
      node.setAttribute("rx", width / 2);
      node.setAttribute("ry", height / 2);
    } else if (type === "diamond") {
      const cx = x + width / 2;
      const cy = y + height / 2;
      node.setAttribute(
        "points",
        `${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`,
      );
    } else if (type === "note") {
      const rect = node.querySelector("rect");
      const record = model.find((m) => m.id === id);
      if (width < NOTE_MIN_WIDTH) {
        if (handle.includes("w")) x -= NOTE_MIN_WIDTH - width;
        width = NOTE_MIN_WIDTH;
      }
      const lines = wrapLines(
        record ? record.text || "" : "",
        Math.max(width - 2 * NOTE_PAD, 20),
        NOTE_FONT,
      );
      const minH = noteMinHeight(lines.length); // la nota no puede ser más baja que su texto
      if (height < minH) {
        if (handle.includes("n")) y -= minH - height;
        height = minH;
      }
      rect.setAttribute("x", x);
      rect.setAttribute("y", y);
      rect.setAttribute("width", width);
      rect.setAttribute("height", height);
      layoutText(node, "note", null, record ? record.text || "" : "");
      syncAttrsFromNode(id, node);
      showHandles(id);
      return;
    }

    syncAttrsFromNode(
      id,
      type === "frame" || type === "embed"
        ? node.querySelector("rect") || node
        : node,
    );
    showHandles(id);
  }

  function moveElement(id, dx, dy) {
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    if (!node) return;
    const type = node.dataset.tipo;

    if (
      type === "rect" ||
      type === "ellipse" ||
      type === "line" ||
      type === "arrow" ||
      type === "image"
    ) {
      ["x", "cx", "x1", "x2"].forEach((key) => {
        if (node.hasAttribute(key))
          node.setAttribute(key, Number(node.getAttribute(key)) + dx);
      });
      ["y", "cy", "y1", "y2"].forEach((key) => {
        if (node.hasAttribute(key))
          node.setAttribute(key, Number(node.getAttribute(key)) + dy);
      });
    } else if (type === "diamond") {
      const points = node
        .getAttribute("points")
        .trim()
        .split(/\s+/)
        .map((pair) => {
          const [px, py] = pair.split(",").map(Number);
          return `${px + dx},${py + dy}`;
        })
        .join(" ");
      node.setAttribute("points", points);
    } else if (type === "text") {
      node.setAttribute("x", Number(node.getAttribute("x")) + dx);
      node.setAttribute("y", Number(node.getAttribute("y")) + dy);
      node
        .querySelectorAll("tspan")
        .forEach((t) => t.setAttribute("x", Number(t.getAttribute("x")) + dx));
    } else if (type === "note" || type === "frame" || type === "embed") {
      node.querySelectorAll("rect, foreignObject, image").forEach((part) => {
        if (part.hasAttribute("x"))
          part.setAttribute("x", Number(part.getAttribute("x")) + dx);
        if (part.hasAttribute("y"))
          part.setAttribute("y", Number(part.getAttribute("y")) + dy);
      });
      node.querySelectorAll("text, tspan").forEach((part) => {
        if (part.hasAttribute("x"))
          part.setAttribute("x", Number(part.getAttribute("x")) + dx);
        if (part.hasAttribute("y"))
          part.setAttribute("y", Number(part.getAttribute("y")) + dy);
      });
    } else if (type === "pencil") {
      const d = node.getAttribute("d") || "";
      node.setAttribute(
        "d",
        d.replace(
          /([ML])\s*([-\d.]+)\s+([-\d.]+)/g,
          (_, cmd, x, y) => `${cmd} ${Number(x) + dx} ${Number(y) + dy}`,
        ),
      );
    }
    syncAttrsFromNode(
      id,
      type === "frame" || type === "embed"
        ? node.querySelector("rect") || node
        : node,
    );
    if (selectedId === id) showHandles(id);
  }

  // ── Zoom ──────────────────────────────────────────────────────────────────
  function setZoom(newZoom, centerScreen) {
    const prev = zoom;
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, newZoom));
    if (centerScreen) {
      const wx = (centerScreen.x - pan.x) / prev;
      const wy = (centerScreen.y - pan.y) / prev;
      pan.x = centerScreen.x - wx * zoom;
      pan.y = centerScreen.y - wy * zoom;
    }
    applyViewport();
    if (selectedId) showHandles(selectedId);
  }

  function resetView() {
    pan = { x: 0, y: 0 };
    zoom = 1;
    applyViewport();
    if (selectedId) showHandles(selectedId);
  }

  // ── Portapapeles ──────────────────────────────────────────────────────────
  function serializeElement(id) {
    const record = model.find((m) => m.id === id);
    if (!record) return null;
    return {
      type: record.type,
      attrs: { ...record.attrs },
      text: record.text,
      href: record.href,
    };
  }

  function copySelection() {
    if (!selectedId) return;
    const data = serializeElement(selectedId);
    if (data) clipboard = [data];
  }

  function pasteClipboard(offset = 24) {
    if (!clipboard || !clipboard.length) return;
    let lastId = null;
    clipboard.forEach((item) => {
      const clone = {
        type: item.type,
        attrs: { ...item.attrs },
        text: item.text,
        href: item.href,
      };
      const a = clone.attrs;
      ["x", "cx", "x1", "x2"].forEach((k) => {
        if (a[k] !== undefined) a[k] = Number(a[k]) + offset;
      });
      ["y", "cy", "y1", "y2"].forEach((k) => {
        if (a[k] !== undefined) a[k] = Number(a[k]) + offset;
      });
      if (a.points) {
        a.points = a.points
          .trim()
          .split(/\s+/)
          .map((pair) => {
            const [px, py] = pair.split(",").map(Number);
            return `${px + offset},${py + offset}`;
          })
          .join(" ");
      }
      if (a.d) {
        a.d = a.d.replace(
          /([ML])\s*([-\d.]+)\s+([-\d.]+)/g,
          (_, cmd, x, y) =>
            `${cmd} ${Number(x) + offset} ${Number(y) + offset}`,
        );
      }
      const node = recreateNode(clone);
      if (!node) return;
      lastId = addModel(clone.type, clone.attrs, node, {
        text: clone.text,
        href: clone.href,
      });
    });
    if (lastId) {
      selectElement(lastId);
      pushHistory();
    }
  }

  function duplicateSelection() {
    if (!selectedId) return;
    const data = serializeElement(selectedId);
    if (!data) return;
    clipboard = [data];
    pasteClipboard(28);
  }

  // ── Relleno (cubo) ────────────────────────────────────────────────────────
  function applyBucket(target) {
    if (!target) return;
    const id = target.dataset.elemento;
    const type = target.dataset.tipo;
    if (!["rect", "ellipse", "diamond", "note", "frame"].includes(type)) return;

    fillIndex = (fillIndex + 1) % FILL_PALETTE.length;
    const color = FILL_PALETTE[fillIndex];

    if (type === "note" || type === "frame") {
      const rect = target.querySelector("rect");
      if (rect) {
        rect.setAttribute("fill", color);
        if (type === "note") rect.classList.remove("nota-fondo");
      }
    } else {
      target.setAttribute("fill", color);
    }
    syncAttrsFromNode(
      id,
      type === "note" || type === "frame"
        ? target.querySelector("rect")
        : target,
    );
    pushHistory();
  }

  // ── Dibujar a forma (heurística simple) ───────────────────────────────────
  function detectShapeFromPath(pathNode) {
    const d = pathNode.getAttribute("d") || "";
    const nums = [...d.matchAll(/([-\d.]+)/g)].map((m) => Number(m[1]));
    if (nums.length < 4) return null;
    const xs = [],
      ys = [];
    for (let i = 0; i < nums.length - 1; i += 2) {
      xs.push(nums[i]);
      ys.push(nums[i + 1]);
    }
    const minX = Math.min(...xs),
      maxX = Math.max(...xs);
    const minY = Math.min(...ys),
      maxY = Math.max(...ys);
    const w = maxX - minX,
      h = maxY - minY;
    if (w < 8 && h < 8) return null;

    // Cierre del trazo
    const closed =
      Math.hypot(xs[0] - xs[xs.length - 1], ys[0] - ys[ys.length - 1]) <
      Math.max(w, h) * 0.25;

    if (!closed && (w < 12 || h < 12)) {
      return {
        type: "line",
        start: { x: xs[0], y: ys[0] },
        end: { x: xs[xs.length - 1], y: ys[ys.length - 1] },
      };
    }
    const ratio = w / (h || 1);
    if (closed && ratio > 0.75 && ratio < 1.33) {
      return {
        type: "ellipse",
        start: { x: minX, y: minY },
        end: { x: maxX, y: maxY },
      };
    }
    if (closed) {
      return {
        type: "rect",
        start: { x: minX, y: minY },
        end: { x: maxX, y: maxY },
      };
    }
    return {
      type: "line",
      start: { x: xs[0], y: ys[0] },
      end: { x: xs[xs.length - 1], y: ys[ys.length - 1] },
    };
  }

  // ── Lazo (selección por contención del centro) ────────────────────────────
  function pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x,
        yi = poly[i].y;
      const xj = poly[j].x,
        yj = poly[j].y;
      const intersect =
        yi > py !== yj > py &&
        px < ((xj - xi) * (py - yi)) / (yj - yi + 0.0001) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function selectByLasso(points) {
    if (points.length < 3) return;
    for (let i = model.length - 1; i >= 0; i--) {
      const b = getBounds(model[i].id);
      if (!b) continue;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      if (pointInPoly(cx, cy, points)) {
        selectElement(model[i].id);
        return;
      }
    }
    selectElement(null);
  }

  // ── Herramientas ──────────────────────────────────────────────────────────
  function setTool(tool) {
    if (
      !tool ||
      tool === "text-diagram" ||
      tool === "mermaid" ||
      tool === "sketch-code"
    )
      return;
    if (tool === "image") {
      // acción puntual: abre el selector sin cambiar la herramienta activa
      if (imageInput) {
        imageInput.value = "";
        imageInput.click();
      }
      return;
    }
    activeTool = tool;
    workspace.dataset.herramienta = tool;
    toolButtons.forEach((button) => {
      const active = button.dataset.tool === tool;
      button.classList.toggle("activo", active);
      if (button.hasAttribute("aria-pressed")) {
        button.setAttribute("aria-pressed", String(active));
      }
    });
    menuButtons.forEach((button) => {
      button.classList.toggle("activo", button.dataset.tool === tool);
    });
    contextToolButtons.forEach((button) => {
      button.classList.toggle("activo", button.dataset.tool === tool);
      button.setAttribute("aria-checked", String(button.dataset.tool === tool));
    });
    emitEditorState();
  }

  toolButtons.forEach((button) => {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  });

  menuButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const tool = button.dataset.tool;
      if (button.disabled) return;
      setTool(tool);
    });
  });

  // ── Menú contextual y orden de apilamiento ────────────────────────────────
  function closeContextMenu() {
    if (contextMenu) contextMenu.hidden = true;
  }

  function moveInStack(direction) {
    if (!selectedId) return;
    const index = model.findIndex((item) => item.id === selectedId);
    if (index < 0) return;
    const nextIndex = direction === "front" ? model.length - 1 : 0;
    if (index === nextIndex) return;

    const [record] = model.splice(index, 1);
    clearHandles();
    if (direction === "front") model.push(record);
    else model.unshift(record);

    const node = scene.querySelector(
      `[data-elemento="${CSS.escape(selectedId)}"]`,
    );
    if (node) {
      if (direction === "front") scene.appendChild(node);
      else {
        const firstElement = [...scene.children].find((child) =>
          child.hasAttribute("data-elemento"),
        );
        scene.insertBefore(node, firstElement || scene.firstChild);
      }
    }
    selectElement(selectedId);
    pushHistory();
  }

  function openContextMenu(event) {
    if (!contextMenu) return;
    event.preventDefault();
    const target = findElement(
      document.elementFromPoint(event.clientX, event.clientY),
    );
    if (target) selectElement(target.dataset.elemento);
    else selectElement(null);
    contextOrder.hidden = !selectedId;
    contextMenu.hidden = false;

    const margin = 8;
    const width = contextMenu.offsetWidth;
    const height = contextMenu.offsetHeight;
    const left = Math.max(
      margin,
      Math.min(event.clientX, window.innerWidth - width - margin),
    );
    const top = Math.max(
      margin,
      Math.min(event.clientY, window.innerHeight - height - margin),
    );
    contextMenu.style.left = `${left}px`;
    contextMenu.style.top = `${top}px`;
    contextToolButtons.forEach((button) => {
      const active = button.dataset.tool === activeTool;
      button.classList.toggle("activo", active);
      button.setAttribute("aria-checked", String(active));
    });
  }

  svg.addEventListener("contextmenu", openContextMenu);
  contextMenu?.addEventListener("click", (event) => {
    const actionButton = event.target.closest("[data-action]");
    if (actionButton) {
      if (actionButton.dataset.action === "bring-front") moveInStack("front");
      if (actionButton.dataset.action === "send-back") moveInStack("back");
      closeContextMenu();
      return;
    }
    const toolButton = event.target.closest("[data-tool]");
    if (toolButton) {
      setTool(toolButton.dataset.tool);
      closeContextMenu();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (
      contextMenu &&
      !contextMenu.hidden &&
      !contextMenu.contains(event.target)
    )
      closeContextMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeContextMenu();
  });
  window.addEventListener("resize", closeContextMenu);

  if (imageInput) {
    imageInput.addEventListener("change", () => {
      const file = imageInput.files && imageInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result;
        const img = new Image();
        img.onload = () => {
          const center = {
            x: (svg.clientWidth / 2 - pan.x) / zoom,
            y: (svg.clientHeight / 2 - pan.y) / zoom,
          };
          insertImageAt(dataUrl, center, img.naturalWidth, img.naturalHeight);
          setTool("select");
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  // ── Puntero ───────────────────────────────────────────────────────────────
  svg.addEventListener("dblclick", (event) => {
    if (activeTool !== "select") return;
    // Con la captura del puntero, event.target es el propio SVG: se busca el elemento bajo el cursor.
    const target = findElement(
      document.elementFromPoint(event.clientX, event.clientY),
    );
    if (!target) return;
    if (target.dataset.tipo === "embed") {
      clearEmbedInteractive();
      target.setAttribute("data-interactivo", "1");
    } else if (
      target.dataset.tipo === "text" ||
      target.dataset.tipo === "note"
    ) {
      openTextEditor({ id: target.dataset.elemento });
    }
  });

  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    clearEmbedInteractive();
    const at = point(event);
    const screenAt = screenPoint(event);
    const handleTarget = event.target.closest?.(".manija");
    let target = findElement(event.target);
    const tool = spacePressed ? "hand" : activeTool;
    if (!target && tool === "select") {
      const underPointer = document.elementFromPoint(event.clientX, event.clientY);
      target = findElement(underPointer) || findArrowAt(at);
    }

    if (handleTarget && activeTool === "select") {
      const handle = handleTarget.dataset.handle;
      const id = handleTarget.dataset.elementoPadre;
      const bounds = getBounds(id);
      if (bounds) {
        operation = {
          kind: "resize",
          id,
          handle,
          startBounds: { ...bounds },
          startPoint: at,
        };
        svg.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }
    }

    if (tool === "hand") {
      operation = { kind: "pan", last: screenAt };
      workspace.classList.add("arrastrando");
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (tool === "eraser") {
      if (target) removeElement(target.dataset.elemento);
      return;
    }

    if (tool === "bucket") {
      applyBucket(target);
      return;
    }

    if (tool === "laser") {
      const layer = ensureLaserLayer();
      const path = createSvg("path", {
        d: `M ${at.x} ${at.y}`,
        fill: "none",
        stroke: "#ff3b3b",
        "stroke-width": 3 / zoom,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        opacity: "0.9",
        class: "trazo-laser",
      });
      layer.appendChild(path);
      operation = { kind: "laser", path, points: [at] };
      svg.setPointerCapture(event.pointerId);
      return;
    }

    if (tool === "embed") {
      const raw = window.prompt(
        "Dirección https:// a incrustar.\nYouTube: pega el enlace de un video. Otros sitios pueden bloquear la incrustación:",
        "https://",
      );
      if (raw !== null && raw.trim() && raw.trim() !== "https://") {
        const checked = normalizeEmbedUrl(raw);
        if (checked.error) window.alert(checked.error);
        else insertEmbed(checked.url, at);
      }
      setTool("select");
      return;
    }

    if (tool === "select" || tool === "lasso") {
      if (tool === "lasso") {
        operation = { kind: "lasso", points: [at], preview: null };
        const preview = createSvg("polyline", {
          points: `${at.x},${at.y}`,
          fill: "rgba(105,101,219,0.08)",
          stroke: "#6965db",
          "stroke-width": 1.2,
          "stroke-dasharray": "4 3",
          class: "lazo-preview",
        });
        scene.appendChild(preview);
        operation.preview = preview;
        svg.setPointerCapture(event.pointerId);
        return;
      }
      if (target) {
        selectElement(target.dataset.elemento);
        operation = { kind: "move", id: target.dataset.elemento, last: at };
        svg.setPointerCapture(event.pointerId);
      } else {
        selectElement(null);
      }
      return;
    }

    if (tool === "text" || tool === "note") {
      if (
        target &&
        (target.dataset.tipo === "text" || target.dataset.tipo === "note")
      ) {
        selectElement(target.dataset.elemento);
        openTextEditor({ id: target.dataset.elemento }); // clic sobre un texto existente: se edita
      } else {
        openTextEditor({ tool, at });
      }
      return;
    }

    if (tool === "shape-detect") {
      operation = { kind: "shape-detect", stroke: addPencil(at) };
      svg.setPointerCapture(event.pointerId);
      return;
    }

    if (
      ["rect", "diamond", "ellipse", "line", "arrow", "frame"].includes(tool)
    ) {
      const preview = makeShape(tool, at, at);
      operation = { kind: "shape", preview, start: at };
      svg.setPointerCapture(event.pointerId);
      return;
    }

    if (tool === "pencil") {
      operation = { kind: "pencil", stroke: addPencil(at) };
      svg.setPointerCapture(event.pointerId);
    }
  });

  svg.addEventListener("pointermove", (event) => {
    if (!operation) return;
    const at = point(event);

    if (operation.kind === "pan") {
      const now = screenPoint(event);
      pan.x += now.x - operation.last.x;
      pan.y += now.y - operation.last.y;
      operation.last = now;
      applyViewport();
    } else if (operation.kind === "shape") {
      updateShape(operation.preview, operation.start, at);
    } else if (
      operation.kind === "pencil" ||
      operation.kind === "shape-detect"
    ) {
      const stroke = operation.stroke;
      const d = stroke.node.getAttribute("d");
      stroke.node.setAttribute("d", `${d} L ${at.x} ${at.y}`);
      syncAttrsFromNode(stroke.id, stroke.node);
    } else if (operation.kind === "move") {
      const dx = at.x - operation.last.x;
      const dy = at.y - operation.last.y;
      moveElement(operation.id, dx, dy);
      operation.last = at;
    } else if (operation.kind === "resize") {
      applyResize(operation.id, operation.handle, operation.startBounds, at);
    } else if (operation.kind === "laser") {
      operation.points.push(at);
      const d = operation.path.getAttribute("d");
      operation.path.setAttribute("d", `${d} L ${at.x} ${at.y}`);
    } else if (operation.kind === "lasso") {
      operation.points.push(at);
      if (operation.preview) {
        operation.preview.setAttribute(
          "points",
          operation.points.map((p) => `${p.x},${p.y}`).join(" "),
        );
      }
    }
  });

  function finishOperation() {
    if (operation) {
      if (operation.kind === "laser") {
        const path = operation.path;
        path.style.transition = "opacity 0.8s ease";
        path.style.opacity = "0";
        setTimeout(() => path.remove(), 850);
      } else if (operation.kind === "lasso") {
        if (operation.preview) operation.preview.remove();
        selectByLasso(operation.points);
      } else if (operation.kind === "shape-detect") {
        const stroke = operation.stroke;
        const detected = detectShapeFromPath(stroke.node);
        let keptId = stroke.id;
        if (detected) {
          removeElement(stroke.id, false);
          keptId = makeShape(detected.type, detected.start, detected.end).id;
        }
        if (isDegenerate(keptId)) {
          removeElement(keptId, false); // sin tamaño: no se conserva ni entra al historial
        } else {
          selectElement(keptId);
          pushHistory();
        }
      } else if (
        ["shape", "pencil", "move", "resize"].includes(operation.kind)
      ) {
        const createdId = operation.preview?.id || operation.stroke?.id;
        if (createdId && isDegenerate(createdId)) {
          removeElement(createdId, false); // clic sin arrastre: no se crea ningún elemento
        } else {
          pushHistory();
          if (createdId) selectElement(createdId);
        }
      }
    }
    operation = null;
    workspace.classList.remove("arrastrando");
  }

  svg.addEventListener("pointerup", finishOperation);
  svg.addEventListener("pointercancel", finishOperation);
  svg.addEventListener("lostpointercapture", finishOperation);

  svg.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const screen = screenPoint(event);
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      setZoom(zoom * factor, screen);
    },
    { passive: false },
  );

  // ── Teclado ───────────────────────────────────────────────────────────────
  document.addEventListener("keydown", (event) => {
    const tag = document.activeElement?.tagName;
    const inField = tag === "INPUT" || tag === "TEXTAREA";

    if (event.code === "Space" && !event.repeat && !inField) {
      spacePressed = true;
      event.preventDefault();
    }

    if ((event.ctrlKey || event.metaKey) && !inField) {
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
        return;
      }
      if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        redo();
        return;
      }
      if (key === "c") {
        event.preventDefault();
        copySelection();
        return;
      }
      if (key === "v") {
        event.preventDefault();
        pasteClipboard();
        return;
      }
      if (key === "d" && event.shiftKey) {
        event.preventDefault();
        toggleDebugPanel();
        return;
      }
      if (key === "d") {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (key === "0") {
        event.preventDefault();
        resetView();
        return;
      }
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (inField) return;

    // Shift+X → shape-detect
    if (event.key.toLowerCase() === "x" && event.shiftKey) {
      setTool("shape-detect");
      return;
    }

    const key = event.key.toLowerCase();
    if (toolShortcuts[key]) setTool(toolShortcuts[key]);
    if (key === "escape") {
      clearEmbedInteractive();
      selectElement(null);
      finishOperation();
      setTool("select");
    }
    if (key === "delete" || key === "backspace") {
      if (selectedId) removeElement(selectedId);
    }
  });

  document.addEventListener("keyup", (event) => {
    if (event.code === "Space") spacePressed = false;
  });

  window.addEventListener("blur", () => {
    spacePressed = false;
    finishOperation();
  });

  // ── Panel de depuración ───────────────────────────────────────────────────
  let debugPanel = null;
  let debugVisible = false;
  let debugOverlay = false;
  let debugTimer = null;
  const debugLogLines = [];

  function debugLog(msg) {
    const stamp = new Date().toLocaleTimeString("es-ES", { hour12: false });
    debugLogLines.push(`[${stamp}] ${msg}`);
    if (debugLogLines.length > 40) debugLogLines.shift();
    if (debugPanel) {
      const logEl = debugPanel.querySelector(".log");
      if (logEl) {
        logEl.textContent = debugLogLines.slice(-12).join("\n");
        logEl.scrollTop = logEl.scrollHeight;
      }
    }
  }

  function buildDebugPanel() {
    if (debugPanel) return debugPanel;
    const el = document.createElement("aside");
    el.className = "panel-debug";
    el.hidden = true;
    el.setAttribute("aria-label", "Panel de depuración");
    el.innerHTML = `
      <h2>Depuración</h2>
      <div class="filas"></div>
      <div class="acciones">
        <button type="button" data-act="dump">Volcar modelo</button>
        <button type="button" data-act="validate">Validar DOM↔model</button>
        <button type="button" data-act="overlay">Overlay bounds</button>
        <button type="button" data-act="history">Ver historial</button>
        <button type="button" data-act="clearlog">Limpiar log</button>
      </div>
      <div class="log" aria-live="polite"></div>
      <div class="atajo">Ctrl+Shift+D para cerrar</div>
    `;
    document.body.appendChild(el);
    el.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "dump") {
        console.groupCollapsed("[editor] modelo completo");
        console.log(JSON.parse(JSON.stringify(model)));
        console.log("selectedId:", selectedId);
        console.log("viewport:", { pan: { ...pan }, zoom });
        console.groupEnd();
        debugLog(`Modelo volcado (${model.length} elementos)`);
      } else if (act === "validate") {
        debugLog(validateModelDom().message);
        refreshDebugPanel();
      } else if (act === "overlay") {
        debugOverlay = !debugOverlay;
        btn.classList.toggle("activo", debugOverlay);
        debugOverlay ? drawDebugOverlay() : clearDebugOverlay();
        debugLog(debugOverlay ? "Overlay ON" : "Overlay OFF");
      } else if (act === "history") {
        console.groupCollapsed(`[editor] historial (${history.length})`);
        history.forEach((entry, i) => {
          console.log(
            `${i === historyIndex ? "→" : " "} #${i} n=${entry.model.length}`,
          );
        });
        console.groupEnd();
        debugLog(`Historial ${historyIndex}/${history.length - 1}`);
      } else if (act === "clearlog") {
        debugLogLines.length = 0;
        const logEl = el.querySelector(".log");
        if (logEl) logEl.textContent = "";
      }
    });
    debugPanel = el;
    return el;
  }

  function validateModelDom() {
    const domIds = new Set(
      [...scene.querySelectorAll("[data-elemento]")].map(
        (n) => n.dataset.elemento,
      ),
    );
    const modelIds = new Set(model.map((m) => m.id));
    const onlyDom = [...domIds].filter((id) => !modelIds.has(id));
    const onlyModel = [...modelIds].filter((id) => !domIds.has(id));
    if (onlyDom.length === 0 && onlyModel.length === 0) {
      return {
        ok: true,
        message: `OK — ${model.length} elementos sincronizados`,
      };
    }
    return {
      ok: false,
      message: `DESYNC — DOM:[${onlyDom}] model:[${onlyModel}]`,
    };
  }

  let overlayGroup = null;
  function clearDebugOverlay() {
    if (overlayGroup) {
      overlayGroup.remove();
      overlayGroup = null;
    }
  }
  function drawDebugOverlay() {
    clearDebugOverlay();
    if (!debugOverlay) return;
    overlayGroup = createSvg("g", {
      class: "debug-overlay",
      "pointer-events": "none",
    });
    model.forEach((item) => {
      const b = getBounds(item.id);
      if (!b) return;
      overlayGroup.appendChild(
        createSvg("rect", {
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          fill: "none",
          stroke: item.id === selectedId ? "#6ddea8" : "#f0c14a",
          "stroke-width": 1,
          "stroke-dasharray": "3 2",
          "vector-effect": "non-scaling-stroke",
        }),
      );
      const label = createSvg("text", {
        x: b.x + 2,
        y: b.y - 4,
        fill: item.id === selectedId ? "#6ddea8" : "#f0c14a",
        "font-size": 10 / zoom,
        "font-family": "ui-monospace, monospace",
      });
      label.textContent = `${item.id} (${item.type})`;
      overlayGroup.appendChild(label);
    });
    scene.appendChild(overlayGroup);
  }

  function refreshDebugPanel() {
    if (!debugPanel || !debugVisible) return;
    const rows = debugPanel.querySelector(".filas");
    if (!rows) return;
    const validation = validateModelDom();
    const op = operation ? operation.kind : "—";
    const sel = selectedId
      ? `${selectedId} (${model.find((m) => m.id === selectedId)?.type || "?"})`
      : "—";
    const data = [
      ["Herramienta", activeTool],
      ["Selección", sel],
      ["Operación", op],
      ["Elementos", String(model.length)],
      ["Historial", `${historyIndex} / ${Math.max(history.length - 1, 0)}`],
      ["Zoom", `${(zoom * 100).toFixed(0)}%`],
      ["Pan", `${pan.x.toFixed(0)}, ${pan.y.toFixed(0)}`],
      ["nextId", String(nextId)],
      ["Clipboard", clipboard ? `${clipboard.length} item(s)` : "vacío"],
      ["DOM↔model", validation.ok ? "OK" : "ERROR"],
    ];
    rows.innerHTML = data
      .map(([k, v]) => {
        let cls = "valor";
        if (k === "DOM↔model") cls += validation.ok ? " ok" : " err";
        if (k === "Operación" && op !== "—") cls += " warn";
        return `<div class="fila"><span class="clave">${k}</span><span class="${cls}">${v}</span></div>`;
      })
      .join("");
    if (debugOverlay) drawDebugOverlay();
  }

  function toggleDebugPanel() {
    buildDebugPanel();
    debugVisible = !debugVisible;
    debugPanel.hidden = !debugVisible;
    if (debugVisible) {
      refreshDebugPanel();
      debugLog("Panel abierto");
      if (debugTimer) clearInterval(debugTimer);
      debugTimer = setInterval(refreshDebugPanel, 250);
    } else {
      if (debugTimer) {
        clearInterval(debugTimer);
        debugTimer = null;
      }
      clearDebugOverlay();
      debugOverlay = false;
    }
  }

  window.__editorDebug = {
    getModel: () => JSON.parse(JSON.stringify(model)),
    getHistory: () => history.length,
    getViewport: () => ({ pan: { ...pan }, zoom }),
    validate: validateModelDom,
    open: () => {
      if (!debugVisible) toggleDebugPanel();
    },
    close: () => {
      if (debugVisible) toggleDebugPanel();
    },
  };

  // ── API pública para el panel contextual de propiedades ──────────────────
  function setShapeStyle(id, type, props, commit = true) {
    if (!["rect", "diamond", "ellipse", "arrow"].includes(type)) return;
    const record = model.find((item) => item.id === id && item.type === type);
    if (!record) return;
    const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
    if (!node) return;

    Object.entries(props).forEach(([key, value]) => {
      if (value === null || value === undefined || value === "") {
        node.removeAttribute(key);
        delete record.attrs[key];
      } else {
        node.setAttribute(key, String(value));
        record.attrs[key] = String(value);
        // La punta usa currentColor; se sincroniza con el trazo para que ambos
        // mantengan el mismo color al cambiar la propiedad.
        if (type === "arrow" && key === "stroke") {
          node.setAttribute("color", String(value));
          record.attrs.color = String(value);
        }
      }
    });
    syncAttrsFromNode(id, node);
    if (commit) pushHistory();
    emitEditorState();
  }

  function setShapeDefaults(type, props) {
    const defaults =
      type === "rect"
        ? rectDefaults
        : type === "diamond"
          ? diamondDefaults
          : type === "ellipse"
            ? ellipseDefaults
            : type === "arrow"
              ? arrowDefaults
              : null;
    if (!defaults) return;
    Object.entries(props).forEach(([key, value]) => {
      if (value === null || value === undefined || value === "")
        delete defaults[key];
      else defaults[key] = value;
    });
    emitEditorState();
  }

  // Compatibilidad con cualquier integración previa del panel de rectángulos.
  function setRectStyle(id, props, commit = true) {
    setShapeStyle(id, "rect", props, commit);
  }

  function setRectDefaults(props) {
    setShapeDefaults("rect", props);
  }

  window.editorAPI = {
    getState() {
      const record = model.find((item) => item.id === selectedId);
      return {
        tool: activeTool,
        selectedId,
        selectedType: record?.type || null,
        style: ["rect", "diamond", "ellipse", "arrow"].includes(record?.type)
          ? { ...record.attrs }
          : {},
        defaults: {
          ...(record?.type === "arrow" || activeTool === "arrow"
            ? arrowDefaults
            : activeTool === "diamond"
              ? diamondDefaults
              : activeTool === "ellipse"
                ? ellipseDefaults
                : rectDefaults),
        },
      };
    },
    setShapeStyle,
    setShapeDefaults,
    setArrowDirection(id, direction) {
      if (direction !== "left" && direction !== "right") return;
      const record = model.find((item) => item.id === id && item.type === "arrow");
      const node = scene.querySelector(`[data-elemento="${CSS.escape(id)}"]`);
      if (!record || !node) return;
      const x1 = Number(node.getAttribute("x1"));
      const y1 = Number(node.getAttribute("y1"));
      const x2 = Number(node.getAttribute("x2"));
      const y2 = Number(node.getAttribute("y2"));
      const current = x2 >= x1 ? "right" : "left";
      if (current !== direction) {
        node.setAttribute("x1", x2);
        node.setAttribute("y1", y2);
        node.setAttribute("x2", x1);
        node.setAttribute("y2", y1);
        syncAttrsFromNode(id, node);
        showHandles(id);
        pushHistory();
        emitEditorState();
      }
    },
    setRectStyle,
    setRectDefaults,
    commitHistory: pushHistory,
    arrange(direction) {
      moveInStack(direction === "front" ? "front" : "back");
    },
    duplicate: duplicateSelection,
    remove() {
      if (selectedId) removeElement(selectedId);
    },
  };

  applyViewport();
  setTool("select");
})();
