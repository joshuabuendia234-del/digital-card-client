// Utilidades anti-XSS (sin innerHTML), compresión Canvas < 1 MB y catálogo de estados de México
window.DCPortal = (() => {
  const MX_STATES = [
    "Aguascalientes", "Baja California", "Baja California Sur", "Campeche", "Chiapas",
    "Chihuahua", "Ciudad de México", "Coahuila", "Colima", "Durango", "Estado de México",
    "Guanajuato", "Guerrero", "Hidalgo", "Jalisco", "Michoacán", "Morelos", "Nayarit",
    "Nuevo León", "Oaxaca", "Puebla", "Querétaro", "Quintana Roo", "San Luis Potosí",
    "Sinaloa", "Sonora", "Tabasco", "Tamaulipas", "Tlaxcala", "Veracruz", "Yucatán", "Zacatecas",
  ];

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "className") node.className = String(v);
      else if (k === "text") node.textContent = String(v);
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "dataset" && typeof v === "object") {
        for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
      } else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, String(v));
    }
    const list = Array.isArray(children) ? children : [children];
    for (const c of list) {
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function toast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  async function api(path, options = {}) {
    const init = { method: options.method || "GET", credentials: "include", headers: options.headers || {} };
    if (options.json !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.json);
    } else if (options.formData) {
      init.body = options.formData;
    }
    const res = await fetch(path, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error HTTP ${res.status}`);
    return data;
  }

  // Compresión obligatoria en navegador vía HTML5 Canvas (máx 1200x1200 px, estricto < 1 MB)
  async function compressImageCanvas(file, maxSide = 1200, maxBytes = 1000000) {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      throw new Error("Prohibido subir archivos de video o PDF. Selecciona únicamente una imagen JPG, PNG o WebP.");
    }
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    if (width > maxSide || height > maxSide) {
      const r = Math.min(maxSide / width, maxSide / height);
      width = Math.round(width * r);
      height = Math.round(height * r);
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    let quality = 0.85;
    let blob = null;
    while (quality >= 0.4) {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", quality));
      if (blob && blob.size < maxBytes) break;
      quality -= 0.1;
    }
    if (!blob || blob.size >= 1048576) {
      throw new Error("La imagen no pudo comprimirse por debajo de 1 MB.");
    }
    return new File([blob], `upload-${Date.now()}.webp`, { type: "image/webp" });
  }

  // Campo con botón rápido de limpiar (×) y selección total al doble clic
  function clearableInput(inputNode) {
    inputNode.addEventListener("dblclick", () => {
      if (typeof inputNode.select === "function") inputNode.select();
    });
    const clearBtn = el("button", {
      type: "button",
      className: "clear-x-btn",
      title: "Limpiar campo",
      text: "×",
      onClick: () => {
        inputNode.value = "";
        inputNode.focus();
      },
    });
    return el("div", { className: "input-clear-wrap" }, [inputNode, clearBtn]);
  }

  // Descarga de QR en PNG de alta resolución a partir del endpoint SVG
  async function downloadQrPng(svgUrl, fileName) {
    const res = await fetch(svgUrl, { credentials: "include" });
    const svgText = await res.text();
    const img = new Image();
    const svgBlob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const blobUrl = URL.createObjectURL(svgBlob);
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = blobUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.drawImage(img, 0, 0, 1024, 1024);
    URL.revokeObjectURL(blobUrl);
    const pngUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = pngUrl;
    a.download = fileName;
    a.click();
  }

  function renderBannerSlot(container, bannerData) {
    clearNode(container);
    if (bannerData && bannerData.image_url) {
      container.href = bannerData.target_url || "#";
      container.appendChild(el("img", { src: bannerData.image_url, alt: "Espacio publicitario 800×200 DIGITAL CARD" }));
    } else {
      container.href = "#registro-box";
      container.appendChild(
        el("div", { style: "text-align:center; padding:0.5rem;" }, [
          el("div", { className: "gold-title", style: "font-size:clamp(1rem,2vw,1.5rem);", text: "DIGITAL CARD" }),
          el("small", { style: "color:#d4d4d8;", text: "Tarjetas Virtuales, Páginas Web, Paquete 2x1 y Tarjetas NFC — Espacios 800×200" }),
        ])
      );
    }
  }

  return { MX_STATES, el, clearNode, toast, api, compressImageCanvas, clearableInput, downloadQrPng, renderBannerSlot };
})();
