/**
 * Walter Media Studio — Shared Frontend Utilities
 * STRICT ANTI-XSS POLICY: Zero innerHTML anywhere; uses createElement, textContent, replaceChildren.
 */
(function () {
  'use strict';

  const COUNTRY_CODES = [
    { code: '52', label: '+52 (México)' },
    { code: '1', label: '+1 (EE.UU. / Canadá)' },
    { code: '34', label: '+34 (España)' },
    { code: '57', label: '+57 (Colombia)' },
    { code: '54', label: '+54 (Argentina)' },
    { code: '56', label: '+56 (Chile)' },
    { code: '51', label: '+51 (Perú)' },
    { code: '502', label: '+502 (Guatemala)' },
    { code: '503', label: '+503 (El Salvador)' },
    { code: '504', label: '+504 (Honduras)' },
    { code: '506', label: '+506 (Costa Rica)' },
    { code: '507', label: '+507 (Panamá)' },
    { code: '593', label: '+593 (Ecuador)' },
    { code: '591', label: '+591 (Bolivia)' },
    { code: '595', label: '+595 (Paraguay)' },
    { code: '598', label: '+598 (Uruguay)' },
    { code: '58', label: '+58 (Venezuela)' },
    { code: '55', label: '+55 (Brasil)' },
  ];

  const THEMES = [
    { id: 'corporativo', label: 'Corporativo' },
    { id: 'minimalista', label: 'Minimalista' },
    { id: 'creativo', label: 'Creativo' },
    { id: 'ejecutivo', label: 'Ejecutivo' },
    { id: 'industrial', label: 'Industrial' },
  ];

  // Exact reserved system words list
  const RESERVED_BASE_NAMES = new Set([
    'admin', 'api', 'login', 'panel', 'digitalcard', 'paginaweb', 'ver', 'webhooks', 'static',
  ]);

  function sanitizeBaseSlug(raw) {
    let s = String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    s = s.replace(/^www\./, '').replace(/\.com$/, '');
    return s.replace(/[^a-z0-9]/g, '').slice(0, 48);
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs && typeof attrs === 'object') {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = String(v);
        else if (k === 'textContent') node.textContent = String(v);
        else if (k === 'value') node.value = String(v);
        else if (k === 'checked') node.checked = Boolean(v);
        else if (k === 'disabled') node.disabled = Boolean(v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child === undefined || child === null || child === false) continue;
        if (typeof child === 'string' || typeof child === 'number') node.appendChild(document.createTextNode(String(child)));
        else node.appendChild(child);
      }
    } else if (typeof children === 'string' || typeof children === 'number') {
      node.textContent = String(children);
    }
    return node;
  }

  function clearEl(node) {
    if (node) node.replaceChildren();
  }

  let toastTimer = null;
  function showToast(message, isError) {
    let toast = document.getElementById('dc-global-toast');
    if (!toast) {
      toast = el('div', { id: 'dc-global-toast', className: 'dc-toast', role: 'status' });
      document.body.appendChild(toast);
    }
    toast.className = isError ? 'dc-toast is-error' : 'dc-toast';
    toast.textContent = String(message || '');
    toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 4800);
  }

  async function apiJson(url, options) {
    const opts = Object.assign({ credentials: 'same-origin' }, options || {});
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== 'string') {
      opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, data };
  }

  /**
   * Client-side Canvas compression: strictly < 1 MB and max 1200x1200 px (WebP with JPEG fallback).
   */
  async function compressImageFile(file, maxDimension, quality) {
    if (!file) throw new Error('Selecciona una imagen primero.');
    const mime = (file.type || '').toLowerCase();
    const name = (file.name || '').toLowerCase();

    if (mime.startsWith('video/') || /\.(mp4|mov|webm|avi|mkv|m4v)$/.test(name)) {
      throw new Error('No se permiten archivos de video directos. Usa enlaces externos de video.');
    }
    if (mime === 'application/pdf' || name.endsWith('.pdf')) {
      throw new Error('No se permiten archivos PDF.');
    }
    if (!mime.startsWith('image/') || mime === 'image/svg+xml') {
      throw new Error('Solo se admiten imágenes JPG, PNG o WebP.');
    }

    const bitmap = await createImageBitmap(file);
    const maxDim = Math.min(1200, maxDimension || 1200);
    let width = bitmap.width;
    let height = bitmap.height;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    let q = typeof quality === 'number' ? quality : 0.82;
    let blob = null;
    let outMime = 'image/webp';
    let ext = 'webp';

    // Iteratively ensure output stays strictly < 1 MB
    for (let attempt = 0; attempt < 4; attempt++) {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', q));
      if (!blob || blob.type !== 'image/webp') {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
        outMime = 'image/jpeg';
        ext = 'jpg';
      }
      if (blob && blob.size < 980 * 1024) break;
      q = Math.max(0.42, q - 0.14);
    }

    if (!blob || blob.size >= 1024 * 1024) {
      throw new Error('No se pudo comprimir la imagen por debajo de 1 MB. Intenta con una foto más ligera.');
    }
    return new File([blob], `img.${ext}`, { type: outMime });
  }

  function showConfirmModal(title, message, confirmLabel, danger) {
    return new Promise((resolve) => {
      const dialog = el('dialog', { className: 'dc-modal' });
      const head = el('div', { className: 'dc-modal-head' }, [
        el('h2', { textContent: title }),
        el('button', {
          type: 'button',
          className: 'modal-close',
          textContent: '×',
          onClick: () => {
            dialog.close();
            dialog.remove();
            resolve(false);
          },
        }),
      ]);
      const body = el('div', { className: 'dc-modal-body' }, [
        el('p', { textContent: message }),
        el('div', { className: 'row-actions' }, [
          el('button', {
            type: 'button',
            className: danger ? 'btn-danger' : 'btn-gold',
            textContent: confirmLabel || 'Confirmar',
            onClick: () => {
              dialog.close();
              dialog.remove();
              resolve(true);
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn-subtle',
            textContent: 'Cancelar',
            onClick: () => {
              dialog.close();
              dialog.remove();
              resolve(false);
            },
          }),
        ]),
      ]);
      dialog.appendChild(head);
      dialog.appendChild(body);
      dialog.addEventListener('cancel', () => {
        dialog.remove();
        resolve(false);
      });
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  function showAlertModal(title, message) {
    return new Promise((resolve) => {
      const dialog = el('dialog', { className: 'dc-modal' });
      dialog.appendChild(
        el('div', { className: 'dc-modal-head' }, [
          el('h2', { textContent: title }),
          el('button', {
            type: 'button',
            className: 'modal-close',
            textContent: '×',
            onClick: () => {
              dialog.close();
              dialog.remove();
              resolve();
            },
          }),
        ])
      );
      dialog.appendChild(
        el('div', { className: 'dc-modal-body' }, [
          el('p', { textContent: message }),
          el('button', {
            type: 'button',
            className: 'btn-gold',
            textContent: 'Entendido',
            onClick: () => {
              dialog.close();
              dialog.remove();
              resolve();
            },
          }),
        ])
      );
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  function createCountrySelect(selectedCode, id) {
    const sel = el('select', { id: id || undefined });
    const current = String(selectedCode || '52');
    for (const c of COUNTRY_CODES) {
      const opt = el('option', { value: c.code, textContent: c.label });
      if (c.code === current) opt.selected = true;
      sel.appendChild(opt);
    }
    return sel;
  }

  // PWA Installation Controller (Android beforeinstallprompt + iOS Safari visual guide)
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev;
  });

  function isIosSafari() {
    const ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(ua);
  }

  async function triggerPwaInstall(productName) {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice.catch(() => {});
      deferredInstallPrompt = null;
      return;
    }
    if (isIosSafari()) {
      await showAlertModal(
        `Agregar ${productName} a tu pantalla de inicio (iPhone / Safari)`,
        '1. Toca el botón Compartir (cuadro con flecha hacia arriba) en la barra inferior de Safari.\n2. Desliza hacia abajo y selecciona "Agregar a inicio".\n3. Toca "Agregar" para crear tu acceso directo.'
      );
      return;
    }
    await showAlertModal(
      `Instalar ${productName} como acceso directo`,
      'Abre el menú de tu navegador (⋮) y selecciona "Instalar aplicación" o "Agregar a pantalla principal".'
    );
  }

  window.DC = {
    COUNTRY_CODES,
    THEMES,
    RESERVED_BASE_NAMES,
    sanitizeBaseSlug,
    el,
    clearEl,
    showToast,
    apiJson,
    compressImageFile,
    showConfirmModal,
    showAlertModal,
    createCountrySelect,
    triggerPwaInstall,
  };
})();
