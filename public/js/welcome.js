(() => {
  const { el, clearNode, toast, api, renderBannerSlot } = window.DCPortal;

  let CFG = null;
  let FLOW_MODE = "regular"; // 'regular' | 'courtesy'
  let FLOW_TOKEN = "";

  function openModal(title, nodes) {
    document.getElementById("modal-title").textContent = title;
    const body = document.getElementById("modal-body");
    clearNode(body);
    (Array.isArray(nodes) ? nodes : [nodes]).forEach((n) => body.appendChild(n));
    document.getElementById("modal-backdrop").hidden = false;
  }

  function closeModal() {
    document.getElementById("modal-backdrop").hidden = true;
  }

  function getLegalChecks() {
    return {
      terms_service: document.getElementById("chk-terms").checked,
      retention_backup: document.getElementById("chk-retention").checked,
      privacy_lfpdppp: document.getElementById("chk-privacy").checked,
      lawful_use_disclaimer: document.getElementById("chk-lawful").checked,
    };
  }

  function allLegalChecked() {
    const l = getLegalChecks();
    return l.terms_service && l.retention_backup && l.privacy_lfpdppp && l.lawful_use_disclaimer;
  }

  function hasBasicFormFilled() {
    const nameVal = (document.getElementById("reg-legal-name")?.value || "").trim();
    const phoneVal = (document.getElementById("reg-phone")?.value || "").replace(/\D/g, "");
    return nameVal.length >= 2 && phoneVal.length >= 7;
  }

  // Visibilidad condicional estricta: mostrar WhatsApp y pasarelas activas SOLO cuando el usuario
  // llene sus datos básicos Y marque las 4 casillas legales obligatorias.
  function syncLegalGate() {
    const legalOk = allLegalChecked();
    const dataAndLegalOk = legalOk && hasBasicFormFilled();

    const googleBtn = document.getElementById("btn-google-register");
    const nipInput = document.getElementById("input-nip-code");
    const submitBtn = document.getElementById("btn-submit-activation");
    const payGateBox = document.getElementById("conditional-payment-methods");
    const payButtons = document.getElementById("conditional-payment-buttons");

    // Mantener ambos botones siempre visibles y habilitarlos inmediatamente al marcar las 4 casillas legales
    googleBtn.hidden = false;
    submitBtn.hidden = false;

    if (legalOk) {
      googleBtn.removeAttribute("aria-disabled");
      nipInput.disabled = false;
      submitBtn.disabled = false;
    } else {
      googleBtn.setAttribute("aria-disabled", "true");
      nipInput.disabled = true;
      submitBtn.disabled = true;
    }

    if (!CFG) return;
    const am = CFG.active_methods || {};
    const anyMethodActive = am.whatsapp || am.paypal || am.mercadopago || am.stripe;

    if (dataAndLegalOk && anyMethodActive) {
      clearNode(payButtons);
      if (am.whatsapp && CFG.socials?.whatsapp) {
        const waNum = String(CFG.socials.whatsapp).replace(/\D/g, "");
        payButtons.appendChild(
          el("a", {
            className: "btn btn-ok",
            href: `https://wa.me/${waNum}?text=${encodeURIComponent("Hola DIGITAL CARD, deseo adquirir mi NIP de activación.")}`,
            target: "_blank",
            rel: "noopener noreferrer",
            text: "Solicitar NIP / Asistencia por WhatsApp",
          })
        );
      }
      if (am.paypal) {
        payButtons.appendChild(
          el("button", {
            className: "btn btn-gold",
            type: "button",
            text: "Pagar con PayPal (USD)",
            onClick: openPayPalModal,
          })
        );
      }
      if (am.mercadopago && CFG.gateways?.mercadopago_link) {
        payButtons.appendChild(
          el("a", {
            className: "btn",
            href: CFG.gateways.mercadopago_link,
            target: "_blank",
            rel: "noopener noreferrer",
            text: "Pagar con Mercado Pago (MXN)",
          })
        );
      }
      if (am.stripe && CFG.gateways?.stripe_link) {
        payButtons.appendChild(
          el("a", {
            className: "btn",
            href: CFG.gateways.stripe_link,
            target: "_blank",
            rel: "noopener noreferrer",
            text: "Pagar con Stripe (Tarjeta)",
          })
        );
      }
      payGateBox.hidden = false;
    } else {
      payGateBox.hidden = true;
    }
  }

  async function boot() {
    document.getElementById("modal-close").addEventListener("click", closeModal);

    const path = window.location.pathname;
    if (path.startsWith("/cortesia/")) {
      FLOW_MODE = "courtesy";
      FLOW_TOKEN = decodeURIComponent(path.slice("/cortesia/".length)).replace(/\/+$/, "");
    }

    document.getElementById("tab-btn-register").addEventListener("click", () => switchMainTab("register"));
    document.getElementById("tab-btn-login").addEventListener("click", () => switchMainTab("login"));

    ["chk-terms", "chk-retention", "chk-privacy", "chk-lawful"].forEach((id) => {
      document.getElementById(id).addEventListener("change", syncLegalGate);
    });
    document.getElementById("reg-legal-name").addEventListener("input", syncLegalGate);
    document.getElementById("reg-phone").addEventListener("input", syncLegalGate);

    CFG = await api("/api/welcome/config");
    renderWelcomeData();
    await initSpecialFlow();
    bindLegalModals();
    bindActivationForm();
    syncLegalGate();
  }

  function switchMainTab(tab) {
    const isReg = tab === "register";
    document.getElementById("tab-btn-register").classList.toggle("active", isReg);
    document.getElementById("tab-btn-login").classList.toggle("active", !isReg);
    document.getElementById("view-register").hidden = !isReg;
    document.getElementById("view-login").hidden = isReg;
  }

  function renderWelcomeData() {
    if (CFG.official_logo_url) {
      const logo = document.getElementById("official-logo");
      logo.src = CFG.official_logo_url;
      logo.hidden = false;
    }
    document.getElementById("link-directory").href = `${CFG.public_site_url}/directorio`;
    if (CFG.authenticated) {
      document.getElementById("btn-go-panel").hidden = false;
    }

    renderBannerSlot(document.getElementById("banner-home-header"), CFG.banners?.home_header);
    renderBannerSlot(document.getElementById("banner-home-footer"), CFG.banners?.home_footer);

    const returnTo = FLOW_MODE === "courtesy" ? `/cortesia/${FLOW_TOKEN}` : "/?tab=register";
    document.getElementById("btn-google-register").href = `/auth/google/start?return_to=${encodeURIComponent(returnTo)}`;

    if (CFG.pending_google || CFG.authenticated) {
      const email = CFG.pending_google ? CFG.pending_google.email : CFG.user.email;
      const pill = document.getElementById("google-linked-pill");
      pill.textContent = `Cuenta Gmail vinculada (inmutable): ${email}. Marca las 4 casillas legales y pulsa "Aceptar y Activar".`;
      pill.hidden = false;
      const nameInput = document.getElementById("reg-legal-name");
      if (nameInput && !nameInput.value) {
        nameInput.value = CFG.pending_google?.name || CFG.user?.legal_full_name || "";
      }
    }

    // Tarifas administrables en MXN (solo Tarjeta Digital, Página Web y Paquete 2x1 — sin NFC)
    const p = CFG.prices;
    const grid = document.getElementById("prices-grid");
    clearNode(grid);
    const cards = [
      { id: "plan-virtual", title: "Tarjeta Digital", mxn: p.virtual_mxn, desc: "Credencial digital móvil 365 días, enlace permanente, código QR descargable, hasta 5 fotos y vCard." },
      { id: "plan-web", title: "Página Web / Mini Sitio", mxn: p.web_mxn, desc: "Sitio web completo 365 días, portada Hero, hasta 15 fotos, instalaciones, FAQ y enlace/QR permanente." },
    ];
    if (p.promo_2x1_active) {
      cards.push({
        id: "plan-2x1",
        title: p.promo_2x1_exclusive ? "Paquete Integral 2x1 (Exclusivo)" : "Paquete Integral 2x1",
        mxn: p.bundle_2x1_mxn,
        desc: `Página Web (365 días) + Tarjeta Digital (395 días = 365 + 30 extra gratis). Prueba gratuita de 40 días disponible.`,
      });
    }
    cards.forEach((c) => {
      grid.appendChild(
        el("article", { id: c.id, className: "price-card" }, [
          el("h3", { style: "color:#d4af37;", text: c.title }),
          el("div", { className: "price-amount", text: `$${c.mxn} MXN` }),
          el("p", { style: "font-size:0.86rem; color:#d4d4d8;", text: c.desc }),
        ])
      );
    });

    if (Array.isArray(CFG.demos) && CFG.demos.length > 0) {
      document.getElementById("demos-section").hidden = false;
      const dList = document.getElementById("demos-list");
      clearNode(dList);
      CFG.demos.forEach((d) => {
        dList.appendChild(el("a", { className: "btn btn-sm", href: d.url, target: "_blank", rel: "noopener", text: `${d.title} (${d.type})` }));
      });
    }

    const faqBox = document.getElementById("faq-list");
    clearNode(faqBox);
    (CFG.faq || []).forEach((item) => {
      faqBox.appendChild(
        el("details", { className: "card", style: "background:#0b0b0f; padding:0.75rem;" }, [
          el("summary", { style: "cursor:pointer; font-weight:700; color:#f8e28c;", text: item.q }),
          el("p", { style: "margin-top:0.5rem; color:#d4d4d8; font-size:0.9rem;", text: item.a }),
        ])
      );
    });

    // Redes sociales globales (ocultando WhatsApp en portada si no está activo y cualquier red vacía)
    const socialEntries = Object.entries(CFG.socials || {}).filter(([net, val]) => {
      if (net === "whatsapp") return false; // WhatsApp solo aparece en el flujo de registro tras llenar datos y 4 casillas
      return Boolean(val && String(val).trim());
    });
    if (socialEntries.length > 0) {
      document.getElementById("platform-socials-box").hidden = false;
      const box = document.getElementById("platform-socials-links");
      clearNode(box);
      socialEntries.forEach(([net, val]) => {
        box.appendChild(el("a", { className: "btn btn-sm", href: String(val), target: "_blank", rel: "noopener", text: net.toUpperCase() }));
      });
    }
  }

  async function initSpecialFlow() {
    const banner = document.getElementById("special-flow-banner");
    if (FLOW_MODE === "courtesy") {
      try {
        const res = await api(`/api/welcome/courtesy/${encodeURIComponent(FLOW_TOKEN)}`);
        const days = Number(res.invite.days_valid || 40);
        banner.textContent = `Prueba gratuita sin costo (${days} días — Tarjeta Virtual, Página Web o Paquete Integral 2x1, incluyendo visibilidad en /directorio). Llena tus datos, marca las 4 casillas, vincula Gmail y pulsa "Aceptar y Activar".`;
        banner.hidden = false;
        document.getElementById("field-nip").hidden = true;
        document.getElementById("btn-submit-activation").textContent = `2. Aceptar y Activar Prueba Gratuita (${days} días)`;
      } catch (e) {
        toast(e.message);
        FLOW_MODE = "regular";
      }
    }
  }

  function bindLegalModals() {
    const lt = CFG.legal_texts || {};
    document.getElementById("btn-read-terms").addEventListener("click", () =>
      openModal("Términos de Servicio y Condiciones de Suscripción", el("p", { text: lt.terms_service || "" }))
    );
    document.getElementById("btn-read-retention").addEventListener("click", () =>
      openModal("Política de Retención y Respaldo", el("p", { text: lt.retention_backup || "" }))
    );
    document.getElementById("btn-read-privacy").addEventListener("click", () =>
      openModal("Aviso de Privacidad (LFPDPPP)", el("p", { text: lt.privacy_lfpdppp || "" }))
    );
    document.getElementById("btn-read-lawful").addEventListener("click", () =>
      openModal("Uso Lícito y Deslinde Total de Responsabilidad", el("p", { text: lt.lawful_use_disclaimer || "" }))
    );
  }

  function openPayPalModal() {
    const p = CFG.prices;
    const gw = CFG.gateways;
    const modSelect = el("select", {}, [
      el("option", { value: "virtual", text: `Tarjeta Virtual — $${p.virtual_usd} USD` }),
      el("option", { value: "web", text: `Página Web / Mini Sitio — $${p.web_usd} USD` }),
      el("option", { value: "bundle_2x1_virtual", text: `Paquete Integral 2x1 — $${p.bundle_2x1_usd} USD` }),
    ]);
    const emailInput = el("input", { type: "email", placeholder: "tu-correo@gmail.com", required: true });
    const resultBox = el("div");

    const genBtn = el("button", {
      className: "btn btn-gold",
      type: "button",
      text: "Generar Enlace de Cobro PayPal",
      onClick: async () => {
        if (!allLegalChecked()) {
          return toast("Primero marca las 4 casillas legales obligatorias.");
        }
        try {
          const res = await api("/api/welcome/paypal-link", {
            method: "POST",
            json: { modality: modSelect.value, email: emailInput.value, legal: getLegalChecks() },
          });
          clearNode(resultBox);
          resultBox.appendChild(
            el("div", { className: "notice-bar", style: "margin-top:0.6rem;" }, [
              el("div", { text: `Monto vigente D1: $${res.amount_usd} USD ($${res.amount_mxn} MXN).` }),
              el("a", { className: "btn btn-gold btn-sm", style: "margin-top:0.5rem;", href: res.payment_url, target: "_blank", rel: "noopener noreferrer", text: "Abrir Enlace de Pago PayPal" }),
            ])
          );
          toast("Enlace dinámico de PayPal generado.");
        } catch (e) {
          toast(e.message);
        }
      },
    });

    openModal("Precios Internacionales (PayPal)", [
      el("p", { style: "font-size:0.88rem; color:#d4d4d8;", text: gw.paypal_currency_note }),
      el("label", { className: "field", text: "Modalidad" }, [modSelect]),
      el("label", { className: "field", text: "Correo para envío del enlace de cobro" }, [emailInput]),
      el("div", { className: "row-wrap" }, [genBtn]),
      resultBox,
    ]);
  }

  function bindActivationForm() {
    const form = document.getElementById("form-activation");
    // Guardar borrador temporal en sessionStorage al ir a Google OAuth para no perder los datos escritos
    document.getElementById("btn-google-register")?.addEventListener("click", () => {
      try {
        const fd = new FormData(form);
        sessionStorage.setItem("dc_reg_draft", JSON.stringify(Object.fromEntries(fd.entries())));
      } catch {}
    });
    // Restaurar borrador temporal al regresar de Google OAuth
    try {
      const saved = JSON.parse(sessionStorage.getItem("dc_reg_draft") || "null");
      if (saved && typeof saved === "object") {
        for (const [k, v] of Object.entries(saved)) {
          if (form.elements[k] && v) form.elements[k].value = String(v);
        }
      }
    } catch {}

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!allLegalChecked()) return toast("Debes marcar las 4 casillas legales obligatorias.");
      const googleLinked = Boolean(CFG && (CFG.pending_google || CFG.authenticated));
      if (!googleLinked) {
        try {
          const fdDraft = new FormData(form);
          sessionStorage.setItem("dc_reg_draft", JSON.stringify(Object.fromEntries(fdDraft.entries())));
        } catch {}
        const oauthHref = document.getElementById("btn-google-register")?.href || "/auth/google/start?return_to=/?tab=register";
        window.location.href = oauthHref;
        return;
      }
      const fd = new FormData(form);
      const payload = Object.fromEntries(fd.entries());
      payload.legal = getLegalChecks();

      try {
        try { sessionStorage.removeItem("dc_reg_draft"); } catch {}
        if (FLOW_MODE === "courtesy") {
          payload.invite_code = FLOW_TOKEN;
          const res = await api("/api/client/activate-courtesy", { method: "POST", json: payload });
          window.location.href = res.redirect || "/panel";
        } else {
          const res = await api("/api/client/register", { method: "POST", json: payload });
          window.location.href = res.redirect || "/panel";
        }
      } catch (e) {
        toast(e.message);
      }
    });
  }

  boot().catch((e) => toast(e.message));
})();
