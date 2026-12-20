(() => {
  const { el, clearNode, toast, api, renderBannerSlot } = window.DCPortal;

  let CFG = null;
  let FLOW_MODE = "regular"; // 'regular' | 'courtesy' | 'keychain'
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

  function syncLegalGate() {
    const ok = allLegalChecked();
    const googleBtn = document.getElementById("btn-google-register");
    const waBtn = document.getElementById("btn-wa-official");
    const ppBtn = document.getElementById("btn-paypal-from-reg");
    const nipInput = document.getElementById("input-nip-code");
    const submitBtn = document.getElementById("btn-submit-activation");

    if (ok) {
      googleBtn.removeAttribute("aria-disabled");
      waBtn.removeAttribute("aria-disabled");
      ppBtn.disabled = false;
      nipInput.disabled = false;
      submitBtn.disabled = !(CFG && (CFG.pending_google || CFG.authenticated));
    } else {
      googleBtn.setAttribute("aria-disabled", "true");
      waBtn.setAttribute("aria-disabled", "true");
      ppBtn.disabled = true;
      nipInput.disabled = true;
      submitBtn.disabled = true;
    }
  }

  async function boot() {
    document.getElementById("modal-close").addEventListener("click", closeModal);
    document.getElementById("btn-paypal-modal").addEventListener("click", openPayPalModal);
    document.getElementById("btn-paypal-from-reg").addEventListener("click", openPayPalModal);

    // Detectar flujo especial por ruta limpia: /cortesia/{code} o /activar-llavero/{token}
    const path = window.location.pathname;
    if (path.startsWith("/cortesia/")) {
      FLOW_MODE = "courtesy";
      FLOW_TOKEN = decodeURIComponent(path.slice("/cortesia/".length)).replace(/\/+$/, "");
    } else if (path.startsWith("/activar-llavero/")) {
      FLOW_MODE = "keychain";
      FLOW_TOKEN = decodeURIComponent(path.slice("/activar-llavero/".length)).replace(/\/+$/, "");
      // Limpieza automática de borradores locales al abandonar sin pulsar "Aceptar"
      window.addEventListener("beforeunload", () => {
        try { sessionStorage.removeItem("dc_keychain_draft"); } catch {}
      });
    }

    // Tabs Registro / Iniciar sesión
    document.getElementById("tab-btn-register").addEventListener("click", () => switchMainTab("register"));
    document.getElementById("tab-btn-login").addEventListener("click", () => switchMainTab("login"));

    ["chk-terms", "chk-retention", "chk-privacy", "chk-lawful"].forEach((id) => {
      document.getElementById(id).addEventListener("change", syncLegalGate);
    });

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

    // WhatsApp oficial
    const waNum = (CFG.socials?.whatsapp || "525500000000").replace(/\D/g, "");
    document.getElementById("btn-wa-official").href =
      `https://wa.me/${waNum}?text=${encodeURIComponent("Hola DIGITAL CARD, deseo adquirir un NIP de activación.")}`;

    // OAuth return_to acorde al flujo actual
    const returnTo =
      FLOW_MODE === "keychain"
        ? `/activar-llavero/${FLOW_TOKEN}`
        : FLOW_MODE === "courtesy"
        ? `/cortesia/${FLOW_TOKEN}`
        : "/?tab=register";
    document.getElementById("btn-google-register").href = `/auth/google/start?return_to=${encodeURIComponent(returnTo)}`;

    // Mostrar estado de cuenta Google vinculada
    if (CFG.pending_google || CFG.authenticated) {
      const email = CFG.pending_google ? CFG.pending_google.email : CFG.user.email;
      const pill = document.getElementById("google-linked-pill");
      pill.textContent = `Cuenta Gmail vinculada (inmutable): ${email}. Marca las 4 casillas legales y pulsa "Aceptar" para activar.`;
      pill.hidden = false;
      const nameInput = document.querySelector('#form-activation input[name="legal_full_name"]');
      if (nameInput && !nameInput.value) {
        nameInput.value = (CFG.pending_google?.name || CFG.user?.legal_full_name || "");
      }
    }

    // Tarifas administrables en MXN
    const p = CFG.prices;
    const grid = document.getElementById("prices-grid");
    clearNode(grid);
    const cards = [
      { title: "Tarjeta Virtual", mxn: p.virtual_mxn, desc: "Credencial digital móvil 365 días, QR permanente, hasta 5 fotos y vCard." },
      { title: "Tarjeta NFC Física + Digital", mxn: p.nfc_mxn, desc: "Chip NTAG213/215 con bloqueo físico Read-Only + hosting anual 365 días." },
      { title: "Página Web / Mini Sitio", mxn: p.web_mxn, desc: "Sitio web completo 365 días, Hero, hasta 15 fotos, instalaciones y FAQ." },
    ];
    if (p.promo_2x1_active) {
      cards.push({
        title: p.promo_2x1_exclusive ? "Paquete Integral 2x1 (Exclusivo)" : "Paquete Integral 2x1",
        mxn: p.bundle_2x1_mxn,
        desc: `Página Web (365 días) + Tarjeta Virtual o NFC (395 días = 365 + 30 extra gratis). Vigente hasta ${p.promo_2x1_valid_until}.`,
      });
    }
    cards.forEach((c) => {
      grid.appendChild(
        el("article", { className: "price-card" }, [
          el("h3", { style: "color:#d4af37;", text: c.title }),
          el("div", { className: "price-amount", text: `$${c.mxn} MXN` }),
          el("p", { style: "font-size:0.86rem; color:#d4d4d8;", text: c.desc }),
        ])
      );
    });

    // Demos
    if (Array.isArray(CFG.demos) && CFG.demos.length > 0) {
      document.getElementById("demos-section").hidden = false;
      const dList = document.getElementById("demos-list");
      clearNode(dList);
      CFG.demos.forEach((d) => {
        dList.appendChild(el("a", { className: "btn btn-sm", href: d.url, target: "_blank", rel: "noopener", text: `${d.title} (${d.type})` }));
      });
    }

    // FAQ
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

    // Redes globales (ocultando casillas vacías)
    const socialEntries = Object.entries(CFG.socials || {}).filter(([, val]) => Boolean(val && String(val).trim()));
    if (socialEntries.length > 0) {
      document.getElementById("platform-socials-box").hidden = false;
      const box = document.getElementById("platform-socials-links");
      clearNode(box);
      socialEntries.forEach(([net, val]) => {
        const href = net === "whatsapp" ? `https://wa.me/${String(val).replace(/\D/g, "")}` : String(val);
        box.appendChild(el("a", { className: "btn btn-sm", href, target: "_blank", rel: "noopener", text: net.toUpperCase() }));
      });
    }
  }

  async function initSpecialFlow() {
    const banner = document.getElementById("special-flow-banner");
    if (FLOW_MODE === "courtesy") {
      try {
        const res = await api(`/api/welcome/courtesy/${encodeURIComponent(FLOW_TOKEN)}`);
        banner.textContent = `Invitación Oficial de Cortesía Gratuita (${res.invite.days_valid} días — Paquete Integral 2x1 sin NIP). Vincula tu Gmail, acepta las 4 casillas y pulsa "Aceptar".`;
        banner.hidden = false;
        document.getElementById("field-modality").hidden = true;
        document.getElementById("field-nip").hidden = true;
        document.getElementById("btn-submit-activation").textContent = "Aceptar y Activar Cortesía 1 Mes (2x1)";
      } catch (e) {
        toast(e.message);
        FLOW_MODE = "regular";
      }
    } else if (FLOW_MODE === "keychain") {
      try {
        const res = await api(`/api/welcome/keychain/${encodeURIComponent(FLOW_TOKEN)}`);
        if (res.status !== "disponible") {
          window.location.href = res.public_url;
          return;
        }
        banner.textContent = `Activación Directa de Llavero NFC (${res.token}) — Sin NIP inicial (365 días de vigencia al pulsar "Aceptar"). Mientras no pulses "Aceptar", el llavero permanece disponible.`;
        banner.hidden = false;
        document.getElementById("field-modality").hidden = true;
        document.getElementById("field-nip").hidden = true;
        document.getElementById("field-kc-prof").hidden = false;
        document.getElementById("field-kc-theme").hidden = false;
        document.getElementById("field-kc-about").hidden = false;
        document.getElementById("btn-submit-activation").textContent = "Aceptar y Vincular Llavero NFC (365 días)";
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
    const waNum = (CFG.socials?.whatsapp || "525500000000").replace(/\D/g, "");

    const modSelect = el("select", {}, [
      el("option", { value: "virtual", text: `Tarjeta Virtual — $${p.virtual_usd} USD` }),
      el("option", { value: "nfc", text: `Tarjeta NFC — $${p.nfc_usd} USD` }),
      el("option", { value: "llavero", text: `Llavero NFC — $${p.llavero_usd} USD` }),
      el("option", { value: "web", text: `Página Web / Mini Sitio — $${p.web_usd} USD` }),
      el("option", { value: "bundle_2x1_virtual", text: `Paquete Integral 2x1 — $${p.bundle_2x1_usd} USD` }),
    ]);
    const emailInput = el("input", { type: "email", placeholder: "tu-correo@gmail.com", required: true });
    const resultBox = el("div");

    const genBtn = el("button", {
      className: "btn btn-gold",
      type: "button",
      text: "Generar y Enviar Enlace de Cobro PayPal",
      onClick: async () => {
        if (!allLegalChecked()) {
          return toast("Primero marca las 4 casillas legales obligatorias en el formulario de Registro.");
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
              el("a", { className: "btn btn-gold btn-sm", style: "margin-top:0.5rem;", href: res.payment_url, target: "_blank", rel: "noopener", text: "Abrir Enlace de Pago PayPal" }),
            ])
          );
          toast("Enlace dinámico de PayPal generado.");
        } catch (e) {
          toast(e.message);
        }
      },
    });

    openModal("Precios Internacionales (PayPal — Estándar Red Promotor)", [
      el("p", { style: "font-size:0.88rem; color:#d4d4d8;", text: gw.paypal_currency_note }),
      el("label", { className: "field", text: "Modalidad (tarifas leídas en tiempo real desde D1)" }, [modSelect]),
      el("label", { className: "field", text: "Correo para envío del enlace de cobro" }, [emailInput]),
      el("div", { className: "row-wrap" }, [
        genBtn,
        el("a", {
          className: "btn btn-ok",
          href: `https://wa.me/${waNum}?text=${encodeURIComponent("Hola, necesito asistencia con un pago internacional PayPal en DIGITAL CARD.")}`,
          target: "_blank",
          rel: "noopener",
          text: "Asistencia por WhatsApp",
        }),
      ]),
      resultBox,
      el("small", {
        style: "color:#a1a1aa;",
        text: "Pasarelas preparadas modularmente para integración futura: Mercado Pago (México) y Stripe (Tarjetas Internacionales).",
      }),
    ]);
  }

  function bindActivationForm() {
    const form = document.getElementById("form-activation");
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!allLegalChecked()) {
        return toast("Debes marcar las 4 casillas legales obligatorias.");
      }
      const fd = new FormData(form);
      const payload = Object.fromEntries(fd.entries());
      payload.legal = getLegalChecks();

      try {
        if (FLOW_MODE === "courtesy") {
          payload.invite_code = FLOW_TOKEN;
          const res = await api("/api/client/activate-courtesy", { method: "POST", json: payload });
          window.location.href = res.redirect || "/panel";
        } else if (FLOW_MODE === "keychain") {
          payload.token = FLOW_TOKEN;
          const res = await api("/api/client/claim-keychain", { method: "POST", json: payload });
          toast("Llavero NFC activado por 365 días. Abriendo tu vista pública...");
          window.location.href = res.redirect_public_url;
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
