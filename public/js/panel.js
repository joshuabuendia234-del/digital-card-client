/**
 * Walter Media Studio — Private Product Panel (Digital Card & Página Web Express)
 * STRICT ANTI-XSS: zero innerHTML anywhere; uses document.createElement & textContent only.
 */
(function () {
  'use strict';

  const {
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
  } = window.DC;

  const PRODUCT = document.body.dataset.product === 'pagina_web' ? 'pagina_web' : 'digital_card';
  const IS_WEB = PRODUCT === 'pagina_web';
  const PRODUCT_TITLE = IS_WEB ? 'Página Web Express' : 'Digital Card';
  const FORMAL_NOTICE =
    'Aviso importante: Este enlace y su código QR son los únicos medios de acceso directo para sus clientes; para visualizar su perfil, compártalos exactamente como se muestran aquí.';

  const DAYS = [
    ['monday', 'Lunes'],
    ['tuesday', 'Martes'],
    ['wednesday', 'Miércoles'],
    ['thursday', 'Jueves'],
    ['friday', 'Viernes'],
    ['saturday', 'Sábado'],
    ['sunday', 'Domingo'],
  ];

  let state = null;
  let justCreatedProfile = false;
  let currentEditorTab = 'datos';

  function currentPerfilIdParam() {
    return new URLSearchParams(window.location.search).get('perfilId') || '';
  }

  function isPrefillRequested() {
    return new URLSearchParams(window.location.search).get('prefill') === '1';
  }

  async function loadPanel() {
    const pid = currentPerfilIdParam();
    const qs = new URLSearchParams({ producto: PRODUCT });
    if (pid) qs.set('perfilId', pid);

    const { ok, status, data } = await apiJson(`/api/me?${qs.toString()}`);
    if (!ok) {
      if (status === 401) {
        document.getElementById('panel-unauth').classList.remove('hidden');
        document.getElementById('panel-main-root').classList.add('hidden');
      }
      return;
    }

    state = data;
    document.getElementById('panel-unauth').classList.add('hidden');
    document.getElementById('panel-main-root').classList.remove('hidden');

    const emailBadge = document.getElementById('panel-user-email');
    emailBadge.textContent = data.user.email;
    emailBadge.classList.remove('hidden');
    document.getElementById('btn-logout').classList.remove('hidden');
    document.getElementById('btn-pwa-fixed').classList.remove('hidden');
    if (data.user.role === 'admin') {
      const admBtn = document.getElementById('btn-go-admin');
      if (data.adminBaseUrl) admBtn.href = data.adminBaseUrl;
      admBtn.classList.remove('hidden');
    }

    // Step 2 of exact Gmail flow: First access shows modal with 4 mandatory legal checkboxes BEFORE asking name/phone!
    if (!data.user.legal_accepted && data.user.role !== 'admin') {
      openLegalModal4(data.legalDocs);
      return;
    }

    renderQuickSwitcher(data);
    renderTrialBanner(data);
    renderContrataYa(data);

    if (!data.activeProfile) {
      renderFirstTimeForm(data);
      clearEl(document.getElementById('post-save-root'));
    } else {
      renderFullProfileEditor(data.activeProfile, data);
      renderPostSaveBottom(data.activeProfile, data);
    }
  }

  function openLegalModal4(docs) {
    const dlg = document.getElementById('modal-legal-4');
    const c1 = document.getElementById('chk-l-1');
    const c2 = document.getElementById('chk-l-2');
    const c3 = document.getElementById('chk-l-3');
    const c4 = document.getElementById('chk-l-4');
    const btn = document.getElementById('btn-accept-4-legal');
    const fb = document.getElementById('legal-4-feedback');

    const sync = () => {
      btn.disabled = !(c1.checked && c2.checked && c3.checked && c4.checked);
    };
    c1.onchange = sync;
    c2.onchange = sync;
    c3.onchange = sync;
    c4.onchange = sync;
    sync();

    const openDoc = (title, text) => {
      document.getElementById('doc-reader-title').textContent = title;
      document.getElementById('doc-reader-body').textContent = text || '';
      document.getElementById('modal-doc-reader').showModal();
    };
    document.getElementById('view-doc-1').onclick = () => openDoc('Términos y Condiciones', docs.terminos);
    document.getElementById('view-doc-2').onclick = () => openDoc('Política de Retención y Respaldo', docs.retencion);
    document.getElementById('view-doc-3').onclick = () => openDoc('Aviso de Privacidad (LFPDPPP)', docs.privacidad);
    document.getElementById('view-doc-4').onclick = () => openDoc('Uso Lícito y Deslinde de Responsabilidad', docs.usoLicito);

    btn.onclick = async () => {
      fb.textContent = 'Registrando aceptación legal...';
      const res = await apiJson('/api/client/accept-legal', {
        method: 'POST',
        body: {
          producto: PRODUCT,
          checkTerminos: c1.checked,
          checkRetencion: c2.checked,
          checkPrivacidad: c3.checked,
          checkUsoLicito: c4.checked,
        },
      });
      if (!res.ok) {
        fb.textContent = res.data.error || 'Error al registrar aceptación.';
        fb.className = 'form-feedback is-error';
        return;
      }
      dlg.close();
      await loadPanel();
    };

    if (!dlg.open) dlg.showModal();
  }

  function renderQuickSwitcher(data) {
    const slot = document.getElementById('quick-switch-slot');
    clearEl(slot);

    // Admin unlimited multi-account selector: complete list of ALL created Digital Cards & Páginas Web Express
    if (data.user.role === 'admin' && (data.allOwnedProfiles || []).length > 0) {
      const sel = el('select', { className: 'btn-subtle' });
      sel.appendChild(el('option', { value: '', textContent: 'Cambiar a cualquier cuenta/página creada...' }));
      for (const p of data.allOwnedProfiles) {
        const lbl = `${p.producto === 'pagina_web' ? '[Web Express]' : '[Digital Card]'} ${p.nombre_publico} (${p.slug_final})`;
        const opt = el('option', { value: `${p.producto}|${p.id}`, textContent: lbl });
        if (data.activeProfile && data.activeProfile.id === p.id) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        if (!sel.value) return;
        const [prod, id] = sel.value.split('|');
        window.location.href = prod === 'pagina_web' ? `/paginaweb/panel?perfilId=${encodeURIComponent(id)}` : `/panel?perfilId=${encodeURIComponent(id)}`;
      });
      slot.appendChild(el('span', { className: 'promo-badge', textContent: 'Selector rápido Admin:' }));
      slot.appendChild(sel);
      return;
    }

    // Regular user owning BOTH products: clean visible quick-switch tab without re-login!
    if (data.hasBothProducts) {
      const targetHref = IS_WEB ? '/panel' : '/paginaweb/panel';
      const targetLabel = IS_WEB ? 'Cambiar a mi Digital Card' : 'Cambiar a mi Página Web Express';
      slot.appendChild(
        el('a', { className: 'btn-outline-gold', href: targetHref, textContent: targetLabel })
      );
    }
  }

  function renderTrialBanner(data) {
    const slot = document.getElementById('trial-banner-slot');
    clearEl(slot);
    if (data.user.role === 'admin') return;

    const tc = data.trialConfig;
    const p = data.activeProfile;
    if (!tc.pruebaActiva && !p) return;

    const dias = tc.diasPrueba;
    const expiryDateStr = p
      ? String(p.fecha_vencimiento || '').slice(0, 10)
      : new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
    const remDays = p ? p.commercial.remainingDays : dias;

    slot.appendChild(
      el('div', { className: 'trial-banner' }, [
        el('div', {}, [
          el('strong', {
            textContent:
              remDays > 0
                ? `Prueba gratuita activa: ${dias} días sin costo (vence el ${expiryDateStr})`
                : `Tu prueba gratuita de ${dias} días venció el ${expiryDateStr}`,
          }),
          el('div', {
            className: 'cost-desc',
            textContent:
              remDays > 0
                ? `Contador diario: te quedan ${remDays} día(s) de vigencia en ${PRODUCT_TITLE}.`
                : 'Renueva en "Contrata ya" para reactivar tu enlace público (tus datos se conservan 120 días).',
          }),
        ]),
        el('span', { className: 'promo-badge', textContent: remDays > 0 ? `${remDays} días restantes` : 'Vencido' }),
      ])
    );
  }

  /**
   * Collapsible "Contrata ya" strictly implementing the 3 dynamic visibility windows from D1 config_global!
   */
  function renderContrataYa(data) {
    const slot = document.getElementById('contrata-ya-slot');
    clearEl(slot);
    if (data.user.role === 'admin' || !data.activeProfile) return;

    const c = data.activeProfile.commercial;
    const stage = c.stage; // 'discount' | 'middle' | 'expiry_warning' | 'expired' | 'paid_active'

    const details = el('details', { className: 'contrata-details' });
    // Auto-open during discount or expiry warning/expired; STAY COLLAPSED in middle period!
    if (stage === 'discount' || stage === 'expiry_warning' || stage === 'expired') {
      details.open = true;
    }

    const summaryText =
      stage === 'discount'
        ? `Contrata ya — ${c.porcentajeDescuento}% de descuento inicial (${c.discountDaysLeft} día(s) restantes)`
        : stage === 'expiry_warning'
          ? `Contrata ya — Aviso de vencimiento (${c.remainingDays} día(s) restantes)`
          : stage === 'expired'
            ? 'Contrata ya — Renueva para reactivar tu enlace público'
            : 'Contrata ya';

    details.appendChild(el('summary', { textContent: summaryText }));

    const body = el('div', { className: 'contrata-body' });

    if (stage === 'discount') {
      body.appendChild(
        el('div', { className: 'formal-notice-box' }, [
          el('strong', {
            textContent: `Descuento inicial del ${c.porcentajeDescuento}% por pago anticipado — quedan ${c.discountDaysLeft} día(s) de los primeros ${c.diasDescuentoInicial} días.`,
          }),
        ])
      );
      body.appendChild(
        el('div', { className: 'price-diff-grid' }, [
          el('div', { className: 'price-diff-box' }, [
            el('strong', { textContent: 'Precio Nacional (Mercado Pago)' }),
            el('div', { className: 'plan-price', textContent: `$${c.precioNacionalDescuento} MXN` }),
            el('div', { className: 'cost-desc', textContent: `Precio regular: $${c.precioNacional} MXN (ahorras ${c.porcentajeDescuento}%)` }),
          ]),
          el('div', { className: 'price-diff-box' }, [
            el('strong', { textContent: 'Precio Internacional (PayPal y Stripe)' }),
            el('div', { className: 'plan-price', textContent: `$${c.precioInternacionalDescuento} MXN` }),
            el('div', { className: 'cost-desc', textContent: `Precio regular: $${c.precioInternacional} MXN (incluye comisiones internacionales)` }),
          ]),
        ])
      );
    } else if (stage === 'expiry_warning' || stage === 'expired') {
      body.appendChild(
        el('div', { className: 'formal-notice-box' }, [
          el('strong', {
            textContent:
              stage === 'expired'
                ? 'Tu periodo gratuito venció. Contrata tu anualidad regular para reactivar tu enlace público inmediatamente.'
                : `Aviso de vencimiento: estás en los últimos ${c.diasAvisoVencimiento} días de tu prueba (${c.remainingDays} día(s) restantes).`,
          }),
        ])
      );
      body.appendChild(
        el('div', { className: 'price-diff-grid' }, [
          el('div', { className: 'price-diff-box' }, [
            el('strong', { textContent: 'Precio Regular Nacional (Mercado Pago)' }),
            el('div', { className: 'plan-price', textContent: `$${c.precioNacional} MXN / año` }),
          ]),
          el('div', { className: 'price-diff-box' }, [
            el('strong', { textContent: 'Precio Regular Internacional (PayPal y Stripe)' }),
            el('div', { className: 'plan-price', textContent: `$${c.precioInternacional} MXN / año` }),
          ]),
        ])
      );
    } else if (stage === 'middle') {
      body.appendChild(
        el('p', {
          className: 'cost-desc',
          textContent: `Tu prueba gratuita de ${c.diasPrueba} días sigue activa (${c.remainingDays} días restantes). Si deseas contratar anticipadamente tu anualidad regular, contáctanos o ingresa tu NIP aquí:`,
        })
      );
    } else {
      body.appendChild(
        el('p', {
          className: 'cost-desc',
          textContent: `Tu anualidad está activa hasta ${String(data.activeProfile.fecha_vencimiento).slice(0, 10)}.`,
        })
      );
    }

    // Admin Global WhatsApp (dynamic pre-filled message) & Active Admin Global Payment Gateways
    const gwRow = el('div', { className: 'row-actions' });
    if (c.waClientHref) {
      gwRow.appendChild(
        el('a', {
          className: 'btn-action btn-whatsapp',
          href: c.waClientHref,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'Contratar por WhatsApp',
        })
      );
    }
    if (c.adminGateways.mercadopago) {
      gwRow.appendChild(
        el('a', {
          className: 'btn-pay-gw',
          href: c.adminGateways.mercadopago,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'Pagar con Mercado Pago (Nacional)',
        })
      );
    }
    if (c.adminGateways.paypal) {
      gwRow.appendChild(
        el('a', {
          className: 'btn-pay-gw',
          href: c.adminGateways.paypal,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'Pagar con PayPal (Internacional)',
        })
      );
    }
    if (c.adminGateways.stripe) {
      gwRow.appendChild(
        el('a', {
          className: 'btn-pay-gw',
          href: c.adminGateways.stripe,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'Pagar con Stripe (Internacional)',
        })
      );
    }
    if (gwRow.childNodes.length > 0) body.appendChild(gwRow);

    // NIP activation (1 full year from activation)
    const nipIn = el('input', { type: 'text', placeholder: '¿Tienes un NIP anual? Ej. WMS-XXXX-XXXX', maxlength: '28' });
    const nipBtn = el('button', {
      type: 'button',
      className: 'btn-outline-gold',
      textContent: 'Activar NIP (1 año)',
      onClick: async () => {
        const res = await apiJson(`/api/client/profile/${data.activeProfile.id}/nip`, {
          method: 'POST',
          body: { codigo_nip: nipIn.value.trim() },
        });
        if (!res.ok) return showToast(res.data.error || 'NIP inválido.', true);
        showToast(res.data.message);
        await loadPanel();
      },
    });
    body.appendChild(el('div', { className: 'row-actions' }, [nipIn, nipBtn]));

    details.appendChild(body);
    slot.appendChild(details);
  }

  /**
   * First-Time Single-Pass Capture Form with Editable Slug Preview & Reserved-Word Validation
   */
  function renderFirstTimeForm(data) {
    const root = document.getElementById('editor-root');
    clearEl(root);

    const pre = isPrefillRequested() && data.prefillSource ? data.prefillSource : null;
    const preBase = pre ? sanitizeBaseSlug(pre.slug_final) : '';

    const nombreIn = el('input', { type: 'text', value: pre?.nombre_publico || '', required: true, maxlength: '100', placeholder: 'Nombre público o comercial *' });
    const legalIn = el('input', { type: 'text', value: pre?.nombre_legal || '', maxlength: '120', placeholder: 'Nombre legal completo (oculto si hay alias)' });
    const profIn = el('input', {
      type: 'text',
      value: pre?.profesion_categoria || '',
      maxlength: '90',
      placeholder: IS_WEB ? 'Categoría artística o giro (Ej. Cantante, Grupo, Salón)' : 'Profesión o título (Ej. Licenciado, Médico, Arquitecto)',
    });
    const ccSel = createCountrySelect(pre?.codigo_pais || '52');
    const phoneIn = el('input', { type: 'tel', value: pre?.telefono_principal || '', required: true, maxlength: '15', placeholder: '5512345678 *' });
    const estadoIn = el('input', { type: 'text', value: pre?.estado_ubicacion || '', maxlength: '80', placeholder: 'Estado (Ej. Jalisco, CDMX)' });
    const munIn = el('input', { type: 'text', value: pre?.municipio_ciudad || '', maxlength: '80', placeholder: 'Municipio / Ciudad' });
    const cobIn = el('input', { type: 'text', value: pre?.cobertura_estados || '', maxlength: '240', placeholder: 'Cobertura opcional en otros estados' });
    const baseSlugIn = el('input', { type: 'text', value: preBase, maxlength: '48', placeholder: 'ej. payasito (minúsculas, sin espacios)' });

    const slugFeedback = el('p', { className: 'form-feedback' });
    const saveBtn = el('button', { type: 'submit', className: 'btn-gold', textContent: 'Guardar y Crear Enlace Definitivo' });

    function validateSlugInput() {
      const cleaned = sanitizeBaseSlug(baseSlugIn.value);
      if (baseSlugIn.value !== cleaned) baseSlugIn.value = cleaned;
      if (!cleaned) {
        slugFeedback.textContent = '';
        slugFeedback.className = 'form-feedback';
        saveBtn.disabled = false;
        return;
      }
      if (RESERVED_BASE_NAMES.has(cleaned)) {
        slugFeedback.textContent = 'Este nombre no está disponible, elige otro';
        slugFeedback.className = 'form-feedback is-error';
        saveBtn.disabled = true;
      } else {
        const preview = IS_WEB ? `www.${cleaned}.com` : `${cleaned}.com`;
        slugFeedback.textContent = `Vista previa de enlace: ${data.publicSiteUrl}/${preview} (si ya existe, se asignará número consecutivo automáticamente)`;
        slugFeedback.className = 'form-feedback is-ok';
        saveBtn.disabled = false;
      }
    }

    nombreIn.addEventListener('input', () => {
      if (!baseSlugIn.dataset.touched) {
        baseSlugIn.value = sanitizeBaseSlug(nombreIn.value);
        validateSlugInput();
      }
    });
    baseSlugIn.addEventListener('input', () => {
      baseSlugIn.dataset.touched = '1';
      validateSlugInput();
    });
    validateSlugInput();

    const slugGroup = el('div', { className: 'slug-preview-group' }, [
      IS_WEB ? el('span', { className: 'slug-affix', textContent: 'www.' }) : null,
      baseSlugIn,
      el('span', { className: 'slug-affix', textContent: '.com' }),
    ]);

    const form = el('form', { className: 'portal-card', novalidate: true }, [
      el('h2', { textContent: pre ? `Crear tu ${PRODUCT_TITLE} (datos precargados)` : `Configura tu ${PRODUCT_TITLE}` }),
      el('p', { className: 'cost-desc', textContent: 'Captura única de tus datos iniciales. Tu enlace quedará único e inmutable después de guardar.' }),
      el('div', { className: 'form-grid' }, [
        el('div', { className: 'field' }, [el('label', { textContent: 'Nombre público / alias comercial *' }), nombreIn]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Nombre legal completo (opcional)' }), legalIn]),
        el('div', { className: 'field' }, [el('label', { textContent: IS_WEB ? 'Categoría / Giro' : 'Profesión / Título' }), profIn]),
        el('div', { className: 'field' }, [
          el('label', { textContent: 'Teléfono principal obligatorio (+52 predeterminado) *' }),
          el('div', { className: 'phone-e164-row' }, [ccSel, phoneIn]),
        ]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Estado' }), estadoIn]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Municipio / Ciudad' }), munIn]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Cobertura en otros estados (opcional)' }), cobIn]),
      ]),
      el('div', { className: 'field', style: 'margin-top:16px' }, [
        el('label', {
          textContent: IS_WEB
            ? 'Vista previa editable de tu enlace (prefijo fijo www. y terminación .com):'
            : 'Vista previa editable de tu enlace (sin prefijo, terminación fija .com):',
        }),
        slugGroup,
        slugFeedback,
      ]),
      el('div', { className: 'formal-notice-box', textContent: FORMAL_NOTICE }),
      el('div', { className: 'row-actions', style: 'margin-top:14px' }, [saveBtn]),
    ]);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (RESERVED_BASE_NAMES.has(sanitizeBaseSlug(baseSlugIn.value))) {
        showToast('Este nombre no está disponible, elige otro', true);
        return;
      }
      const payload = {
        producto: PRODUCT,
        nombre_publico: nombreIn.value.trim(),
        nombre_legal: legalIn.value.trim(),
        profesion_categoria: profIn.value.trim(),
        codigo_pais: ccSel.value,
        telefono_principal: phoneIn.value.trim(),
        estado_ubicacion: estadoIn.value.trim(),
        municipio_ciudad: munIn.value.trim(),
        cobertura_estados: cobIn.value.trim(),
        base_slug: baseSlugIn.value.trim() || nombreIn.value.trim(),
        // Carry over prefill fields when created from cross-sell button
        eslogan: pre?.eslogan || '',
        tema: pre?.tema || 'corporativo',
        quienes_somos: pre?.quienes_somos || '',
        horario: pre?.horario || {},
        costos: pre?.costos || [],
        promociones: pre?.promociones || [],
        enlaces: pre?.enlaces || [],
        paypal_url: pre?.paypal_url || '',
        mercadopago_url: pre?.mercadopago_url || '',
        stripe_url: pre?.stripe_url || '',
      };

      const res = await apiJson('/api/client/profile/create', { method: 'POST', body: payload });
      if (!res.ok) return showToast(res.data.error || 'No se pudo guardar.', true);

      justCreatedProfile = true;
      showToast(res.data.message);
      // Remove ?prefill=1 from URL cleanly
      window.history.replaceState({}, '', IS_WEB ? '/paginaweb/panel' : '/panel');
      await loadPanel();
    });

    root.appendChild(form);
  }

  /**
   * Full Profile Editor (Tabs: Datos, Contenido, Enlaces Ilimitados, Multimedia, Pasarelas Propias, Temas & Métricas)
   */
  function renderFullProfileEditor(profile, data) {
    const root = document.getElementById('editor-root');
    clearEl(root);

    const draft = {
      nombre_publico: profile.nombre_publico || '',
      nombre_legal: profile.nombre_legal || '',
      profesion_categoria: profile.profesion_categoria || '',
      eslogan: profile.eslogan || '',
      tema: profile.tema || 'corporativo',
      codigo_pais: profile.codigo_pais || '52',
      telefono_principal: profile.telefono_principal || '',
      telefonos_secundarios: Array.isArray(profile.telefonos_secundarios) ? profile.telefonos_secundarios.map((x) => Object.assign({}, x)) : [],
      correo_publico: profile.correo_publico || '',
      estado_ubicacion: profile.estado_ubicacion || '',
      municipio_ciudad: profile.municipio_ciudad || '',
      cobertura_estados: profile.cobertura_estados || '',
      domicilio_fisico: profile.domicilio_fisico || '',
      maps_url: profile.maps_url || '',
      timezone: profile.timezone || 'America/Mexico_City',
      quienes_somos: profile.quienes_somos || '',
      horario: Object.assign({}, profile.horario || {}),
      costos: Array.isArray(profile.costos) ? profile.costos.map((x) => Object.assign({}, x)) : [],
      promociones: Array.isArray(profile.promociones) ? profile.promociones.map((x) => Object.assign({}, x)) : [],
      faq: Array.isArray(profile.faq) ? profile.faq.map((x) => Object.assign({}, x)) : [],
      logros: Array.isArray(profile.logros) ? profile.logros.map((x) => Object.assign({}, x)) : [],
      enlaces: Array.isArray(profile.enlaces) ? profile.enlaces.map((x) => Object.assign({}, x)) : [],
      datos_bancarios: Object.assign({}, profile.datos_bancarios || {}),
      paypal_url: profile.paypal_url || '',
      mercadopago_url: profile.mercadopago_url || '',
      stripe_url: profile.stripe_url || '',
    };

    const card = el('section', { className: 'portal-card' });

    // Header showing immutable slug & anonymous metrics
    card.appendChild(
      el('div', { className: 'row-actions', style: 'justify-content:space-between;margin-bottom:14px' }, [
        el('div', {}, [
          el('h2', { textContent: `${profile.nombre_publico} — ${profile.slug_final}` }),
          el('div', {
            className: 'cost-desc',
            textContent: `Visitas anónimas: ${profile.visitas || 0} · Descargas vCard (.vcf): ${profile.descargas_vcard || 0} · Enlace inmutable`,
          }),
        ]),
        el('a', {
          className: 'btn-outline-gold',
          href: profile.publicUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'Abrir Vista Pública',
        }),
      ])
    );

    const tabs = [
      { id: 'datos', label: 'Datos y Ubicación' },
      { id: 'contenido', label: IS_WEB ? 'Contenido, FAQ y Logros' : 'Contenido y Logros' },
      { id: 'enlaces', label: 'Enlaces Ilimitados' },
      { id: 'media', label: `Fotos (${profile.multimedia.galeria.length}/${profile.galeriaMax})` },
      { id: 'pagos', label: 'Mis Pasarelas de Pago' },
      { id: 'temas', label: '5 Temas y Vista Previa' },
    ];

    let activeTab = currentEditorTab || 'datos';
    const tabBtns = [];
    const tabPanels = {};
    let footerSaveBtn = null;
    const syncFooterVisibility = () => {
      if (footerSaveBtn) footerSaveBtn.classList.toggle('hidden', activeTab === 'media');
    };
    const tabBar = el('div', { className: 'panel-tabs' });
    for (const t of tabs) {
      const b = el('button', {
        type: 'button',
        className: `panel-tab-btn ${t.id === activeTab ? 'is-active' : ''}`,
        textContent: t.label,
        onClick: () => {
          activeTab = t.id;
          currentEditorTab = activeTab;
          tabBtns.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.tid === activeTab));
          for (const [k, pnl] of Object.entries(tabPanels)) pnl.classList.toggle('hidden', k !== activeTab);
          syncFooterVisibility();
          if (activeTab === 'temas') renderLivePreview();
        },
      });
      b.dataset.tid = t.id;
      tabBtns.push(b);
      tabBar.appendChild(b);
    }
    card.appendChild(tabBar);

    async function saveDraft(customToast) {
      const res = await apiJson(`/api/client/profile/${profile.id}`, { method: 'PUT', body: draft });
      if (!res.ok) return showToast(res.data.error || 'Error al guardar.', true);
      showToast(customToast || 'Cambios guardados correctamente.');
      await loadPanel();
    }

    // ---- TAB 1: DATOS Y UBICACIÓN ----
    const pDatos = el('div', {});
    const mkIn = (val, ph, onChange, type) => {
      const inp = el('input', { type: type || 'text', value: val || '', placeholder: ph || '' });
      inp.addEventListener('input', () => onChange(inp.value));
      return inp;
    };
    const ccSel = createCountrySelect(draft.codigo_pais);
    ccSel.addEventListener('change', () => (draft.codigo_pais = ccSel.value));

    pDatos.appendChild(
      el('div', { className: 'form-grid' }, [
        el('div', { className: 'field' }, [el('label', { textContent: 'Nombre público / alias *' }), mkIn(draft.nombre_publico, '', (v) => (draft.nombre_publico = v))]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Nombre legal (oculto si hay alias)' }), mkIn(draft.nombre_legal, '', (v) => (draft.nombre_legal = v))]),
        el('div', { className: 'field' }, [el('label', { textContent: IS_WEB ? 'Categoría artística / giro' : 'Profesión / título' }), mkIn(draft.profesion_categoria, '', (v) => (draft.profesion_categoria = v))]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Eslogan / frase breve' }), mkIn(draft.eslogan, '', (v) => (draft.eslogan = v))]),
        el('div', { className: 'field' }, [
          el('label', { textContent: 'Teléfono principal obligatorio *' }),
          el('div', { className: 'phone-e164-row' }, [ccSel, mkIn(draft.telefono_principal, '5512345678', (v) => (draft.telefono_principal = v), 'tel')]),
        ]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Correo público (opcional)' }), mkIn(draft.correo_publico, '', (v) => (draft.correo_publico = v), 'email')]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Estado' }), mkIn(draft.estado_ubicacion, '', (v) => (draft.estado_ubicacion = v))]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Municipio / Ciudad' }), mkIn(draft.municipio_ciudad, '', (v) => (draft.municipio_ciudad = v))]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Cobertura en otros estados' }), mkIn(draft.cobertura_estados, '', (v) => (draft.cobertura_estados = v))]),
        IS_WEB ? el('div', { className: 'field' }, [el('label', { textContent: 'Domicilio físico (opcional)' }), mkIn(draft.domicilio_fisico, '', (v) => (draft.domicilio_fisico = v))]) : null,
        el('div', { className: 'field' }, [el('label', { textContent: 'Enlace oficial de Google Maps' }), mkIn(draft.maps_url, 'https://maps.google.com/...', (v) => (draft.maps_url = v), 'url')]),
      ])
    );

    // Secondary phones
    const secPhonesBox = el('div', { style: 'margin-top:14px' });
    function renderSecPhones() {
      clearEl(secPhonesBox);
      secPhonesBox.appendChild(el('strong', { textContent: 'Teléfonos secundarios (con etiqueta):' }));
      draft.telefonos_secundarios.forEach((sp, i) => {
        const lIn = mkIn(sp.label, 'Etiqueta (Ej. Oficina)', (v) => (sp.label = v));
        const cS = createCountrySelect(sp.countryCode || '52');
        cS.addEventListener('change', () => (sp.countryCode = cS.value));
        const nIn = mkIn(sp.number, 'Número', (v) => (sp.number = v), 'tel');
        secPhonesBox.appendChild(
          el('div', { className: 'form-grid', style: 'margin-top:6px;align-items:center' }, [
            lIn,
            cS,
            nIn,
            el('button', {
              type: 'button',
              className: 'btn-danger',
              textContent: 'Quitar',
              onClick: () => {
                draft.telefonos_secundarios.splice(i, 1);
                renderSecPhones();
              },
            }),
          ])
        );
      });
      secPhonesBox.appendChild(
        el('button', {
          type: 'button',
          className: 'btn-subtle',
          style: 'margin-top:8px',
          textContent: '+ Agregar teléfono secundario',
          onClick: () => {
            draft.telefonos_secundarios.push({ label: 'Oficina', countryCode: '52', number: '' });
            renderSecPhones();
          },
        })
      );
    }
    renderSecPhones();
    pDatos.appendChild(secPhonesBox);
    tabPanels.datos = pDatos;

    // ---- TAB 2: CONTENIDO, HORARIO, COSTOS, PROMOS, FAQ (WEB), LOGROS ----
    const pCont = el('div', { className: 'hidden' });
    const aboutArea = el('textarea', { rows: '4', maxlength: '3000', placeholder: 'Quiénes somos...' });
    aboutArea.value = draft.quienes_somos;
    aboutArea.addEventListener('input', () => (draft.quienes_somos = aboutArea.value));
    pCont.appendChild(el('div', { className: 'field' }, [el('label', { textContent: 'Quiénes somos' }), aboutArea]));

    // Schedule
    const schedWrap = el('div', { style: 'margin-top:16px' }, [el('h3', { textContent: 'Horario (Abierto / Cerrado en tiempo real)' })]);
    for (const [dk, dl] of DAYS) {
      if (!draft.horario[dk]) draft.horario[dk] = { enabled: false, open: '09:00', close: '18:00' };
      const dObj = draft.horario[dk];
      const chk = el('input', { type: 'checkbox', checked: Boolean(dObj.enabled) });
      const op = el('input', { type: 'time', value: dObj.open || '09:00' });
      const cl = el('input', { type: 'time', value: dObj.close || '18:00' });
      chk.addEventListener('change', () => (dObj.enabled = chk.checked));
      op.addEventListener('change', () => (dObj.open = op.value));
      cl.addEventListener('change', () => (dObj.close = cl.value));
      schedWrap.appendChild(
        el('div', { className: 'row-actions', style: 'margin-top:6px' }, [
          el('label', { style: 'width:110px;display:inline-flex;gap:6px;align-items:center' }, [chk, el('span', { textContent: dl })]),
          op,
          el('span', { textContent: 'a' }),
          cl,
        ])
      );
    }
    pCont.appendChild(schedWrap);

    // Costs
    const costsBox = el('div', { style: 'margin-top:18px' });
    function renderCosts() {
      clearEl(costsBox);
      costsBox.appendChild(el('h3', { textContent: 'Costos / Servicios' }));
      draft.costos.forEach((c, i) => {
        const fIn = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
        const upBtn = el('button', {
          type: 'button',
          className: 'btn-outline-gold',
          textContent: 'Subir',
          onClick: async () => {
            if (!fIn.files?.[0]) return showToast('Selecciona una foto.', true);
            try {
              const comp = await compressImageFile(fIn.files[0], 1200, 0.8);
              const fd = new FormData();
              fd.append('slot', 'cost');
              fd.append('file', comp);
              const r = await apiJson(`/api/client/profile/${profile.id}/media/photo`, { method: 'POST', body: fd });
              if (!r.ok) throw new Error(r.data.error);
              c.photoKey = r.data.key;
              if (!c.title || !c.title.trim()) c.title = 'Servicio';
              await saveDraft('Foto de servicio subida y guardada automáticamente.');
            } catch (e) {
              showToast(e.message, true);
            }
          },
        });
        costsBox.appendChild(
          el('div', { className: 'nip-unlock-box', style: 'margin-top:8px' }, [
            el('div', { className: 'form-grid' }, [
              mkIn(c.title, 'Servicio / Paquete', (v) => (c.title = v)),
              mkIn(String(c.price ?? 0), 'Precio', (v) => (c.price = Number(v) || 0), 'number'),
              mkIn(c.description, 'Descripción', (v) => (c.description = v)),
            ]),
            el('div', { className: 'row-actions', style: 'margin-top:8px' }, [
              fIn,
              upBtn,
              c.photoKey ? el('span', { className: 'promo-badge', textContent: 'Foto cargada' }) : null,
              el('button', {
                type: 'button',
                className: 'btn-danger',
                textContent: 'Quitar',
                onClick: () => {
                  draft.costos.splice(i, 1);
                  renderCosts();
                },
              }),
            ]),
          ])
        );
      });
      costsBox.appendChild(
        el('button', {
          type: 'button',
          className: 'btn-subtle',
          style: 'margin-top:8px',
          textContent: '+ Agregar servicio / costo',
          onClick: () => {
            draft.costos.push({ id: `c-${Date.now()}`, title: '', description: '', price: 0, currency: 'MXN' });
            renderCosts();
          },
        })
      );
    }
    renderCosts();
    pCont.appendChild(costsBox);

    // Promotions
    const promosBox = el('div', { style: 'margin-top:18px' });
    function renderPromos() {
      clearEl(promosBox);
      promosBox.appendChild(el('h3', { textContent: 'Promociones' }));
      draft.promociones.forEach((p, i) => {
        promosBox.appendChild(
          el('div', { className: 'form-grid', style: 'margin-top:8px;align-items:center' }, [
            mkIn(p.title, 'Título promoción', (v) => (p.title = v)),
            mkIn(p.description, 'Descripción', (v) => (p.description = v)),
            mkIn(p.validUntil || '', 'Vigencia', (v) => (p.validUntil = v), 'date'),
            el('button', {
              type: 'button',
              className: 'btn-danger',
              textContent: 'Quitar',
              onClick: () => {
                draft.promociones.splice(i, 1);
                renderPromos();
              },
            }),
          ])
        );
      });
      promosBox.appendChild(
        el('button', {
          type: 'button',
          className: 'btn-subtle',
          style: 'margin-top:8px',
          textContent: '+ Agregar promoción',
          onClick: () => {
            draft.promociones.push({ id: `p-${Date.now()}`, title: '', description: '', validUntil: '' });
            renderPromos();
          },
        })
      );
    }
    renderPromos();
    pCont.appendChild(promosBox);

    // Logros y Certificaciones (< 1 MB with explicit "Subir" button)
    const logrosBox = el('div', { style: 'margin-top:18px' });
    function renderLogros() {
      clearEl(logrosBox);
      logrosBox.appendChild(el('h3', { textContent: 'Logros y Certificaciones (< 1 MB)' }));
      draft.logros.forEach((l, i) => {
        const fIn = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
        const upBtn = el('button', {
          type: 'button',
          className: 'btn-outline-gold',
          textContent: 'Subir',
          onClick: async () => {
            if (!fIn.files?.[0]) return showToast('Selecciona imagen de certificado/logro.', true);
            try {
              const comp = await compressImageFile(fIn.files[0], 1200, 0.8);
              const fd = new FormData();
              fd.append('slot', 'logro');
              fd.append('file', comp);
              const r = await apiJson(`/api/client/profile/${profile.id}/media/photo`, { method: 'POST', body: fd });
              if (!r.ok) throw new Error(r.data.error);
              l.photoKey = r.data.key;
              if (!l.title || !l.title.trim()) l.title = 'Certificación';
              await saveDraft('Certificación subida y guardada automáticamente.');
            } catch (e) {
              showToast(e.message, true);
            }
          },
        });
        logrosBox.appendChild(
          el('div', { className: 'nip-unlock-box', style: 'margin-top:8px' }, [
            el('div', { className: 'form-grid' }, [
              mkIn(l.title, 'Título del logro o certificación', (v) => (l.title = v)),
              mkIn(l.issuer || '', 'Institución', (v) => (l.issuer = v)),
              mkIn(l.year || '', 'Año', (v) => (l.year = v)),
            ]),
            el('div', { className: 'row-actions', style: 'margin-top:8px' }, [
              fIn,
              upBtn,
              l.photoKey ? el('span', { className: 'promo-badge', textContent: 'Imagen cargada' }) : null,
              el('button', {
                type: 'button',
                className: 'btn-danger',
                textContent: 'Quitar',
                onClick: () => {
                  draft.logros.splice(i, 1);
                  renderLogros();
                },
              }),
            ]),
          ])
        );
      });
      logrosBox.appendChild(
        el('button', {
          type: 'button',
          className: 'btn-subtle',
          style: 'margin-top:8px',
          textContent: '+ Agregar logro / certificación',
          onClick: () => {
            draft.logros.push({ id: `l-${Date.now()}`, title: '', issuer: '', year: '' });
            renderLogros();
          },
        })
      );
    }
    renderLogros();
    pCont.appendChild(logrosBox);

    // Exclusive FAQ Accordion editor for Página Web Express
    if (IS_WEB) {
      const faqBox = el('div', { style: 'margin-top:18px' });
      function renderFaq() {
        clearEl(faqBox);
        faqBox.appendChild(el('h3', { textContent: 'Preguntas Frecuentes (FAQ en acordeón)' }));
        draft.faq.forEach((f, i) => {
          faqBox.appendChild(
            el('div', { className: 'form-grid', style: 'margin-top:8px;align-items:center' }, [
              mkIn(f.q, 'Pregunta', (v) => (f.q = v)),
              mkIn(f.a, 'Respuesta', (v) => (f.a = v)),
              el('button', {
                type: 'button',
                className: 'btn-danger',
                textContent: 'Quitar',
                onClick: () => {
                  draft.faq.splice(i, 1);
                  renderFaq();
                },
              }),
            ])
          );
        });
        faqBox.appendChild(
          el('button', {
            type: 'button',
            className: 'btn-subtle',
            style: 'margin-top:8px',
            textContent: '+ Agregar pregunta frecuente',
            onClick: () => {
              draft.faq.push({ q: '', a: '' });
              renderFaq();
            },
          })
        );
      }
      renderFaq();
      pCont.appendChild(faqBox);
    }
    tabPanels.contenido = pCont;

    // ---- TAB 3: ENLACES ILIMITADOS CON BOTÓN EXPLÍCITO "Subir enlace" ----
    const pLinks = el('div', { className: 'hidden' });
    pLinks.appendChild(
      el('p', {
        className: 'cost-desc',
        textContent: 'Agrega todos los enlaces que necesites (TikTok, Facebook, YouTube, Instagram, X, LinkedIn, WhatsApp u otros) y videos externos compatibles con CSP.',
      })
    );

    const platSel = el('select', {}, [
      el('option', { value: 'facebook', textContent: 'Facebook' }),
      el('option', { value: 'tiktok', textContent: 'TikTok' }),
      el('option', { value: 'youtube', textContent: 'YouTube' }),
      el('option', { value: 'instagram', textContent: 'Instagram' }),
      el('option', { value: 'x', textContent: 'X (Twitter)' }),
      el('option', { value: 'linkedin', textContent: 'LinkedIn' }),
      el('option', { value: 'whatsapp', textContent: 'WhatsApp adicional' }),
      el('option', { value: 'otro', textContent: 'Otro enlace web' }),
    ]);
    const linkLabelIn = el('input', { type: 'text', placeholder: 'Etiqueta (Ej. Mi Instagram)', maxlength: '60' });
    const linkUrlIn = el('input', { type: 'url', placeholder: 'https://...' });
    const btnSubirEnlace = el('button', {
      type: 'button',
      className: 'btn-gold',
      textContent: 'Subir enlace',
      onClick: async () => {
        if (!linkUrlIn.value.trim()) return showToast('Ingresa el enlace primero.', true);
        draft.enlaces.push({
          id: `lnk-${Date.now()}`,
          platform: platSel.value,
          label: linkLabelIn.value.trim() || platSel.value.toUpperCase(),
          url: linkUrlIn.value.trim(),
        });
        linkLabelIn.value = '';
        linkUrlIn.value = '';
        await saveDraft('Enlace subido y guardado.');
      },
    });

    const linksListEl = el('div', { className: 'socials-row', style: 'margin:12px 0' });
    for (const lnk of draft.enlaces) {
      linksListEl.appendChild(
        el('span', { className: 'social-pill' }, [
          el('span', { textContent: `${lnk.label} (${lnk.platform})` }),
          el('button', {
            type: 'button',
            className: 'link-btn link-btn-warn',
            textContent: '×',
            onClick: async () => {
              draft.enlaces = draft.enlaces.filter((x) => x.id !== lnk.id);
              await saveDraft('Enlace eliminado.');
            },
          }),
        ])
      );
    }

    // External Videos section with explicit "Subir enlace" button
    const vidUrlIn = el('input', { type: 'url', placeholder: 'https://www.youtube.com/watch?v=... (YouTube, TikTok, Instagram, Facebook)' });
    const vidCapIn = el('input', { type: 'text', placeholder: 'Título del video (opcional)', maxlength: '140' });
    const btnSubirVideo = el('button', {
      type: 'button',
      className: 'btn-gold',
      textContent: 'Subir enlace',
      onClick: async () => {
        const res = await apiJson(`/api/client/profile/${profile.id}/video`, {
          method: 'POST',
          body: { url: vidUrlIn.value.trim(), caption: vidCapIn.value.trim() },
        });
        if (!res.ok) return showToast(res.data.error || 'Enlace inválido.', true);
        showToast('Enlace de video subido.');
        await loadPanel();
      },
    });

    const vidsListEl = el('div', { className: 'media-manager-grid' });
    for (const v of profile.multimedia.videos || []) {
      vidsListEl.appendChild(
        el('div', { className: 'media-tile' }, [
          el('div', { className: 'media-tile-foot' }, [
            el('strong', { textContent: v.caption || 'Video externo' }),
            el('span', { className: 'cost-desc', textContent: v.url }),
            el('button', {
              type: 'button',
              className: 'btn-danger',
              textContent: 'Eliminar',
              onClick: async () => {
                await apiJson(`/api/client/profile/${profile.id}/media/videos/${v.id}`, { method: 'DELETE' });
                await loadPanel();
              },
            }),
          ]),
        ])
      );
    }

    pLinks.appendChild(
      el('div', { className: 'nip-unlock-box' }, [
        el('h3', { textContent: 'Redes Sociales y Enlaces Ilimitados' }),
        el('div', { className: 'form-grid' }, [platSel, linkLabelIn, linkUrlIn, btnSubirEnlace]),
        linksListEl,
      ])
    );
    pLinks.appendChild(
      el('div', { className: 'nip-unlock-box', style: 'margin-top:14px' }, [
        el('h3', { textContent: 'Videos Externos Embebidos' }),
        el('div', { className: 'form-grid' }, [vidUrlIn, vidCapIn, btnSubirVideo]),
        vidsListEl,
      ])
    );
    tabPanels.enlaces = pLinks;

    // ---- TAB 4: MULTIMEDIA CON BOTÓN EXPLÍCITO "Subir" EN TODAS LAS SECCIONES ----
    const pMedia = el('div', { className: 'hidden' });
    pMedia.appendChild(
      el('p', {
        className: 'cost-desc',
        textContent: `Compresión automática en tu navegador (< 1 MB, máx. 1200×1200 px). No es obligatorio subir fotos ni videos. Cuota galería: ${profile.multimedia.galeria.length}/${profile.galeriaMax} fotos.${
          IS_WEB ? ` Nuestras instalaciones: ${profile.multimedia.instalaciones.length}/5 fotos.` : ''
        }`,
      })
    );

    function createPhotoUploaderBox(title, slotName, currentUrl, maxDim, extraDeleteLogo) {
      const fIn = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
      const capIn = slotName === 'galeria' || slotName === 'instalaciones' ? el('input', { type: 'text', placeholder: 'Pie de foto opcional', maxlength: '140' }) : null;
      const upBtn = el('button', {
        type: 'button',
        className: 'btn-gold',
        textContent: 'Subir',
        onClick: async () => {
          if (!fIn.files?.[0]) return showToast('Selecciona una foto antes de pulsar Subir.', true);
          try {
            showToast('Comprimiendo imagen (< 1 MB, máx. 1200×1200 px)...');
            const comp = await compressImageFile(fIn.files[0], maxDim || 1200, 0.82);
            const fd = new FormData();
            fd.append('slot', slotName);
            if (capIn) fd.append('caption', capIn.value.trim());
            fd.append('file', comp);
            const res = await apiJson(`/api/client/profile/${profile.id}/media/photo`, { method: 'POST', body: fd });
            if (!res.ok) throw new Error(res.data.error || 'Error al subir');
            showToast('Fotografía subida y guardada automáticamente.');
            await loadPanel();
          } catch (e) {
            showToast(e.message, true);
          }
        },
      });

      const children = [
        el('strong', { textContent: title }),
        currentUrl ? el('img', { src: currentUrl, alt: title, style: 'max-height:70px;border-radius:8px;margin:8px 0' }) : null,
        el('div', { className: 'field', style: 'margin-top:6px' }, [fIn, capIn, upBtn]),
      ];

      if (extraDeleteLogo && currentUrl) {
        children.push(
          el('button', {
            type: 'button',
            className: 'btn-danger',
            style: 'margin-top:8px',
            textContent: 'Eliminar Logotipo',
            onClick: async () => {
              const ok = await showConfirmModal(
                'Confirmar eliminación de logotipo',
                '¿Estás seguro que desea eliminar su logotipo de su página web/tarjeta?',
                'Sí, eliminar',
                true
              );
              if (!ok) return;
              const r = await apiJson(`/api/client/profile/${profile.id}/logo`, { method: 'DELETE' });
              if (r.ok) {
                showToast('Logotipo eliminado.');
                await loadPanel();
              }
            },
          })
        );
      }
      return el('div', { className: 'nip-unlock-box' }, children);
    }

    pMedia.appendChild(
      el('div', { className: 'form-grid', style: 'margin-top:10px' }, [
        createPhotoUploaderBox('Foto de Perfil', 'foto_perfil', profile.fotoPerfilUrl, 800, false),
        createPhotoUploaderBox('Logotipo Opcional', 'logo', profile.logoUrl, 800, true),
        IS_WEB ? createPhotoUploaderBox('Hero Panorámico Opcional', 'hero', profile.heroUrl, 1200, false) : null,
      ])
    );

    // Gallery uploader + grid
    pMedia.appendChild(el('div', { style: 'margin-top:14px' }, [createPhotoUploaderBox(`Galería (${profile.multimedia.galeria.length}/${profile.galeriaMax} fotos)`, 'galeria', null, 1200, false)]));
    const galGrid = el('div', { className: 'media-manager-grid' });
    for (const g of profile.multimedia.galeria || []) {
      galGrid.appendChild(
        el('div', { className: 'media-tile' }, [
          el('img', { src: g.url, alt: g.caption || 'Galería' }),
          el('div', { className: 'media-tile-foot' }, [
            el('span', { textContent: g.caption || 'Foto' }),
            el('button', {
              type: 'button',
              className: 'btn-danger',
              textContent: 'Eliminar',
              onClick: async () => {
                await apiJson(`/api/client/profile/${profile.id}/media/galeria/${g.id}`, { method: 'DELETE' });
                await loadPanel();
              },
            }),
          ]),
        ])
      );
    }
    pMedia.appendChild(galGrid);

    // Exclusive "Nuestras instalaciones" (up to 5 photos) for Página Web Express
    if (IS_WEB) {
      pMedia.appendChild(
        el('div', { style: 'margin-top:18px' }, [
          createPhotoUploaderBox(`Nuestras instalaciones (${profile.multimedia.instalaciones.length}/5 fotos — exclusivo Página Web Express)`, 'instalaciones', null, 1200, false),
        ])
      );
      const instGrid = el('div', { className: 'media-manager-grid' });
      for (const ins of profile.multimedia.instalaciones || []) {
        instGrid.appendChild(
          el('div', { className: 'media-tile' }, [
            el('img', { src: ins.url, alt: ins.caption || 'Instalaciones' }),
            el('div', { className: 'media-tile-foot' }, [
              el('span', { textContent: ins.caption || 'Instalación' }),
              el('button', {
                type: 'button',
                className: 'btn-danger',
                textContent: 'Eliminar',
                onClick: async () => {
                  await apiJson(`/api/client/profile/${profile.id}/media/instalaciones/${ins.id}`, { method: 'DELETE' });
                  await loadPanel();
                },
              }),
            ]),
          ])
        );
      }
      pMedia.appendChild(instGrid);
    }
    tabPanels.media = pMedia;

    // ---- TAB 5: CLIENT'S OWN PAYMENT GATEWAYS (SEPARATE FROM ADMIN GLOBAL GATEWAYS) ----
    const pPagos = el('div', { className: 'hidden' });
    pPagos.appendChild(
      el('p', {
        className: 'cost-desc',
        textContent:
          'Agrega tus propios enlaces de cobro para que tus clientes te paguen directamente. Si dejas algún campo vacío, permanecerá oculto en tu vista pública.',
      })
    );
    pPagos.appendChild(
      el('div', { className: 'form-grid', style: 'margin-top:10px' }, [
        el('div', { className: 'field' }, [el('label', { textContent: 'Mi PayPal (URL)' }), mkIn(draft.paypal_url, 'https://paypal.me/...', (v) => (draft.paypal_url = v), 'url')]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Mi Mercado Pago (URL de cobro)' }), mkIn(draft.mercadopago_url, 'https://link.mercadopago.com.mx/...', (v) => (draft.mercadopago_url = v), 'url')]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Mi Stripe (Payment Link URL)' }), mkIn(draft.stripe_url, 'https://buy.stripe.com/...', (v) => (draft.stripe_url = v), 'url')]),
      ])
    );
    pPagos.appendChild(
      el('div', { className: 'row-actions', style: 'margin-top:12px' }, [
        el('button', { type: 'button', className: 'btn-gold', textContent: 'Guardar', onClick: () => saveDraft('Tus pasarelas de pago fueron guardadas.') }),
      ])
    );
    tabPanels.pagos = pPagos;

    // ---- TAB 6: 5 TEMAS Y VISTA PREVIA EN TIEMPO REAL ----
    const pTemas = el('div', { className: 'hidden' });
    const themeSelect = el('select', {});
    for (const th of THEMES) {
      const opt = el('option', { value: th.id, textContent: th.label });
      if (th.id === draft.tema) opt.selected = true;
      themeSelect.appendChild(opt);
    }
    const previewContainer = el('div', { className: 'preview-canvas-body' });

    function renderLivePreview() {
      clearEl(previewContainer);
      const wrap = el('div', { className: `theme-${draft.tema}` });
      wrap.appendChild(
        el('div', { className: 'client-hero-black' }, [
          profile.fotoPerfilUrl
            ? el('img', { className: 'client-avatar', src: profile.fotoPerfilUrl, alt: draft.nombre_publico, style: 'margin:0 auto 8px;width:76px;height:76px' })
            : el('div', { className: 'client-avatar client-avatar-fallback', textContent: draft.nombre_publico.slice(0, 2).toUpperCase(), style: 'margin:0 auto 8px;width:76px;height:76px;font-size:1.4rem' }),
          draft.profesion_categoria ? el('p', { className: 'client-profession-label', textContent: draft.profesion_categoria }) : null,
          el('h3', { className: 'client-public-name-gold', textContent: draft.nombre_publico }),
          draft.eslogan ? el('p', { className: 'client-tagline', textContent: draft.eslogan }) : null,
          el('span', { className: 'wa-top-inline', textContent: `WhatsApp +${draft.codigo_pais}${draft.telefono_principal}` }),
        ])
      );
      wrap.appendChild(
        el('div', { className: 'card-section' }, [
          el('p', { className: 'about-paragraph', textContent: draft.quienes_somos || 'Aquí se mostrará tu descripción, horarios, costos y enlaces.' }),
        ])
      );
      previewContainer.appendChild(wrap);
    }
    themeSelect.addEventListener('change', () => {
      draft.tema = themeSelect.value;
      renderLivePreview();
    });
    pTemas.appendChild(
      el('div', { className: 'field', style: 'max-width:320px;margin-bottom:12px' }, [
        el('label', { textContent: 'Elige uno de los 5 temas (encabezado negro + dorado siempre fijo):' }),
        themeSelect,
      ])
    );
    pTemas.appendChild(el('div', { className: 'preview-device-frame', style: IS_WEB ? '' : 'max-width:480px' }, [previewContainer]));
    tabPanels.temas = pTemas;

    card.appendChild(pDatos);
    card.appendChild(pCont);
    card.appendChild(pLinks);
    card.appendChild(pMedia);
    card.appendChild(pPagos);
    card.appendChild(pTemas);

    // Restore previously active tab across refreshes
    for (const [k, pnl] of Object.entries(tabPanels)) pnl.classList.toggle('hidden', k !== activeTab);
    if (activeTab === 'temas') renderLivePreview();

    // Save + Mass Content Deletion (Soft-Delete -> Respaldo Oculto)
    footerSaveBtn = el('button', { type: 'button', className: 'btn-gold', textContent: 'Guardar Cambios', onClick: () => saveDraft() });
    syncFooterVisibility();
    const footerActions = el('div', { className: 'row-actions', style: 'justify-content:space-between;margin-top:18px;padding-top:14px;border-top:1px solid rgba(212,175,55,0.22)' }, [
      footerSaveBtn,
      data.user.role !== 'admin'
        ? el('button', {
            type: 'button',
            className: 'btn-danger',
            textContent: 'Eliminar todo mi contenido',
            onClick: async () => {
              const ok = await showConfirmModal(
                'Confirmar eliminación de contenido',
                '¿Deseas ocultar y retirar todo el contenido de tu perfil?',
                'Sí, eliminar contenido',
                true
              );
              if (!ok) return;
              const r = await apiJson(`/api/client/profile/${profile.id}/soft-delete`, { method: 'POST' });
              if (!r.ok) return showToast(r.data.error || 'Error', true);
              // Exact required modal message for Soft-Delete legal backup!
              await showAlertModal('Respaldo de Seguridad Legal', r.data.message);
              await loadPanel();
            },
          })
        : null,
    ]);
    card.appendChild(footerActions);
    root.appendChild(card);
  }

  /**
   * POST-SAVE BOTTOM SECTION (STRICTLY AT THE BOTTOM, SEPARATE LINK & CLIENT-SIDE QR BLOCKS + PWA + CROSS-SELL)
   */
  function renderPostSaveBottom(profile, data) {
    const root = document.getElementById('post-save-root');
    clearEl(root);

    const wrap = el('section', { className: 'portal-card' });

    // Formal notice directly above Link & QR
    wrap.appendChild(el('div', { className: 'formal-notice-box', textContent: FORMAL_NOTICE }));

    // 1) SEPARATE BLOCK: PUBLIC LINK with independent "Copiar" and "Compartir" buttons
    wrap.appendChild(
      el('div', { className: 'post-save-block' }, [
        el('h3', { textContent: '1. Tu Enlace Público Definitivo' }),
        el('p', { className: 'mono-copy', textContent: profile.publicUrl }),
        el('div', { className: 'row-actions', style: 'margin-top:10px' }, [
          el('button', {
            type: 'button',
            className: 'btn-gold',
            textContent: 'Copiar',
            onClick: async () => {
              await navigator.clipboard.writeText(profile.publicUrl).catch(() => {});
              showToast('Enlace copiado exactamente como se muestra.');
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn-outline-gold',
            textContent: 'Compartir',
            onClick: async () => {
              if (navigator.share) {
                await navigator.share({ title: profile.nombre_publico, text: profile.nombre_publico, url: profile.publicUrl }).catch(() => {});
              } else {
                window.open(`https://wa.me/?text=${encodeURIComponent(`${profile.nombre_publico} — ${profile.publicUrl}`)}`, '_blank', 'noopener');
              }
            },
          }),
        ]),
      ])
    );

    // 2) SEPARATE BLOCK: CLIENT-SIDE QR (HTML5 Canvas — zero Worker load!) with independent "Copiar", "Compartir" & "Imprimir"
    const qrCanvas = el('canvas', { className: 'qr-canvas-box', 'aria-label': `Código QR de ${profile.slug_final}` });
    window.DCQR.renderToCanvas(qrCanvas, profile.publicUrl, 520);

    wrap.appendChild(
      el('div', { className: 'post-save-block' }, [
        el('h3', { textContent: '2. Tu Código QR de Acceso Directo' }),
        qrCanvas,
        el('div', { className: 'row-actions', style: 'margin-top:10px' }, [
          el('button', {
            type: 'button',
            className: 'btn-gold',
            textContent: 'Copiar',
            onClick: async () => {
              const mode = await window.DCQR.copyQrImage(profile.publicUrl);
              showToast(mode === 'copied' ? 'Imagen del código QR copiada.' : 'Código QR descargado como PNG.');
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn-outline-gold',
            textContent: 'Compartir',
            onClick: async () => {
              await window.DCQR.shareQrImage(profile.publicUrl, profile.nombre_publico);
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn-subtle',
            textContent: 'Imprimir',
            onClick: () => window.DCQR.printQrImage(profile.publicUrl, profile.nombre_publico),
          }),
        ]),
      ])
    );

    // First-save visible PWA installation prompt right after getting Link & QR
    if (justCreatedProfile) {
      wrap.appendChild(
        el('div', { className: 'trial-banner', style: 'margin-top:14px' }, [
          el('div', {}, [
            el('strong', { textContent: `Acceso directo en tu celular (${PRODUCT_TITLE})` }),
            el('div', { className: 'cost-desc', textContent: 'Agrega tu panel a la pantalla de inicio para entrar con un toque.' }),
          ]),
          el('button', {
            type: 'button',
            className: 'btn-gold',
            textContent: 'Agregar a inicio',
            onClick: () => triggerPwaInstall(PRODUCT_TITLE),
          }),
        ])
      );
      justCreatedProfile = false;
    }

    // Cross-sell invitation directly below Link & QR (when user doesn't have the other product yet, or for quick jump)
    const inviteText = IS_WEB
      ? '¿Deseas crear tu Digital Card aquí gratuita con tus datos ya existentes?'
      : '¿Deseas crear tu Página Web Express aquí gratuita con tus datos ya existentes?';
    const targetCreateUrl = IS_WEB ? '/panel?prefill=1' : '/paginaweb/panel?prefill=1';

    wrap.appendChild(
      el('div', { className: 'post-save-block', style: 'text-align:center' }, [
        el('p', { style: 'margin:0 0 12px;font-weight:700;color:#f3d479', textContent: inviteText }),
        el('a', {
          className: 'btn-gold',
          href: data.hasBothProducts ? (IS_WEB ? '/panel' : '/paginaweb/panel') : targetCreateUrl,
          textContent: data.hasBothProducts ? (IS_WEB ? 'Ir a mi Digital Card' : 'Ir a mi Página Web Express') : 'Crear ahora',
        }),
      ])
    );

    root.appendChild(wrap);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('close-doc-reader').addEventListener('click', () => document.getElementById('modal-doc-reader').close());
    document.getElementById('btn-pwa-fixed').addEventListener('click', () => triggerPwaInstall(PRODUCT_TITLE));
    document.getElementById('btn-logout').addEventListener('click', async () => {
      await apiJson('/api/auth/logout', { method: 'POST' });
      window.location.href = IS_WEB ? '/paginaweb' : '/';
    });
    loadPanel();
  });
})();
