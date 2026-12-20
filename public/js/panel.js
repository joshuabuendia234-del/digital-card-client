(() => {
  const { MX_STATES, el, clearNode, toast, api, compressImageCanvas, clearableInput, downloadQrPng } = window.DCPortal;

  let DATA = null;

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

  function switchTopSection(which) {
    ["profiles", "renew", "ads"].forEach((k) => {
      document.getElementById(`nav-${k}`).classList.toggle("active", k === which);
      document.getElementById(`section-${k}`).hidden = k !== which;
    });
  }

  async function boot() {
    document.getElementById("modal-close").addEventListener("click", closeModal);
    document.getElementById("nav-profiles").addEventListener("click", () => switchTopSection("profiles"));
    document.getElementById("nav-renew").addEventListener("click", () => switchTopSection("renew"));
    document.getElementById("nav-ads").addEventListener("click", () => switchTopSection("ads"));

    bindRenewForm();
    bindAdsForm();

    await loadDashboard();
  }

  async function loadDashboard() {
    try {
      DATA = await api("/api/client/dashboard");
    } catch {
      window.location.href = "/";
      return;
    }

    if (DATA.official_logo_url) {
      const logo = document.getElementById("panel-logo");
      logo.src = DATA.official_logo_url;
      logo.hidden = false;
    }
    document.getElementById("client-email-label").textContent = `Cuenta Gmail (inmutable): ${DATA.user.email}`;
    document.getElementById("btn-my-campaigns").href = DATA.campaigns_sso_url;
    const waSupport = `https://wa.me/${DATA.official_whatsapp}?text=${encodeURIComponent("Hola soporte DIGITAL CARD, necesito ayuda con mi perfil.")}`;
    document.getElementById("btn-support-wa").href = waSupport;
    document.getElementById("btn-renew-wa").href = `https://wa.me/${DATA.official_whatsapp}?text=${encodeURIComponent("Hola DIGITAL CARD, deseo adquirir un NIP de renovación.")}`;
    document.getElementById("ads-terms-text").textContent = DATA.legal_texts?.ads_terms || "";

    renderProfiles();
  }

  function renderProfiles() {
    const container = document.getElementById("section-profiles");
    clearNode(container);

    if (!DATA.profiles || DATA.profiles.length === 0) {
      container.appendChild(
        el("div", { className: "card" }, [
          el("p", { text: "Aún no tienes servicios activos en tu cuenta. Regresa a la pantalla de inicio para activar con un NIP." }),
          el("a", { className: "btn btn-gold", style: "margin-top:0.75rem;", href: "/", text: "Ir a Activación" }),
        ])
      );
      return;
    }

    DATA.profiles.forEach((profile) => {
      container.appendChild(buildProfileCard(profile));
    });
  }

  function buildProfileCard(profile) {
    const isWeb = profile.profile_type === "web";
    const isPaused = profile.effective_status !== "active";
    const typeLabel =
      isWeb
        ? "Página Web / Mini Sitio Web"
        : profile.profile_type === "nfc"
        ? "Tarjeta NFC"
        : profile.profile_type === "llavero"
        ? "Llavero NFC"
        : "Tarjeta Virtual";

    const card = el("article", { className: "card" });

    // Cuenta regresiva diaria / alerta de pausa
    if (profile.countdown_banner) {
      card.appendChild(
        el("div", { className: "countdown-alert row-wrap", style: "justify-content:space-between;" }, [
          el("span", { text: profile.countdown_banner }),
          el("button", {
            className: "btn btn-gold btn-sm",
            type: "button",
            text: "Renovar ahora",
            onClick: () => switchTopSection("renew"),
          }),
        ])
      );
    }

    // Encabezado del servicio (incluyendo etiquetas dinámicas 2x1: "30 días extra gratis" / "El año gratuito ya terminó")
    const headerRow = el("div", { className: "row-wrap", style: "justify-content:space-between; margin-bottom:0.8rem;" }, [
      el("div", {}, [
        el("div", { className: "row-wrap" }, [
          el("h2", { className: "card-title", style: "margin:0;", text: `${typeLabel}: ${profile.public_alias || profile.slug}` }),
          el("span", { className: `badge ${isPaused ? "badge-paused" : "badge-ok"}`, text: isPaused ? "En Pausa" : "Activo" }),
          profile.bundle_badge ? el("span", { className: "badge badge-gold", text: profile.bundle_badge }) : null,
        ]),
        el("small", {
          style: "color:#a1a1aa;",
          text: `URL permanente: ${profile.public_url} | Vence: ${profile.expires_at ? new Date(profile.expires_at).toLocaleDateString("es-MX") : "—"}`,
        }),
      ]),
      el("div", { className: "row-wrap" }, [
        el("a", { className: "btn btn-sm", href: profile.public_url, target: "_blank", rel: "noopener", text: "Abrir Vista Pública" }),
        el("button", {
          className: "btn btn-sm",
          type: "button",
          text: "Vista Previa Móvil",
          onClick: () => openMobilePreview(profile),
        }),
        el("a", { className: "btn btn-sm", href: profile.qr_svg_url, download: `qr-${profile.slug}.svg`, text: "QR SVG" }),
        el("button", {
          className: "btn btn-sm",
          type: "button",
          text: "QR PNG",
          onClick: () => downloadQrPng(profile.qr_svg_url, `qr-${profile.slug}.png`),
        }),
      ]),
    ]);
    card.appendChild(headerRow);

    // Métricas anónimas (visitas enlace/QR, toques físicos NFC, descargas vCard)
    card.appendChild(
      el("div", { className: "row-wrap", style: "margin-bottom:0.9rem; font-size:0.85rem; color:#d4d4d8;" }, [
        el("span", { className: "badge", text: `Visitas Totales: ${Number(profile.visits_link_qr || 0) + Number(profile.nfc_taps || 0)}` }),
        el("span", { className: "badge badge-ok", text: `Lecturas NFC (?origen=nfc): ${profile.nfc_taps || 0}` }),
        el("span", { className: "badge", text: `Enlace / QR: ${profile.visits_link_qr || 0}` }),
        el("span", { className: "badge", text: `Descargas vCard: ${profile.vcard_downloads || 0}` }),
      ])
    );

    // Si está en pausa ("El año gratuito ya terminó" en 2x1), deshabilitar edición y ofrecer renovación individual por WhatsApp
    if (isPaused) {
      const waRenew = `https://wa.me/${DATA.official_whatsapp}?text=${encodeURIComponent(`Hola DIGITAL CARD, deseo renovar mi ${typeLabel} (${profile.slug}).`)}`;
      card.appendChild(
        el("div", { className: "notice-bar row-wrap", style: "justify-content:space-between;" }, [
          el("span", {
            text:
              profile.bundle_badge === "El año gratuito ya terminó"
                ? "El año gratuito ya terminó. Tus datos, fotos y URL siguen intactos en Cloudflare."
                : "Este servicio se encuentra En Pausa. Renueva con un NIP para volver a editar y publicar.",
          }),
          el("a", { className: "btn btn-ok btn-sm", href: waRenew, target: "_blank", rel: "noopener", text: "Renovar vía WhatsApp" }),
        ])
      );
      return card;
    }

    // Pestañas del editor del perfil
    const subTabs = [
      ["identidad", "Identidad y Contacto"],
      ["modulos", isWeb ? "Quiénes somos, Costos, Horario y FAQ" : "Quiénes somos, Costos y Horario"],
      ["multimedia", isWeb ? "Galería (15), Instalaciones (5), Certif. y Videos" : "Galería (5), Certificaciones y Videos"],
      ["reputacion", "Estrellas, Directorio y NIPs 2×"],
    ];

    const subNav = el("div", { className: "tabs-bar" });
    const panels = {};
    subTabs.forEach(([key, label], idx) => {
      const b = el("button", {
        type: "button",
        className: `tab-btn ${idx === 0 ? "active" : ""}`,
        text: label,
        onClick: () => {
          Array.from(subNav.children).forEach((c) => c.classList.remove("active"));
          b.classList.add("active");
          Object.entries(panels).forEach(([pk, node]) => { node.hidden = pk !== key; });
        },
      });
      subNav.appendChild(b);
      panels[key] = el("div", { hidden: idx !== 0 });
    });

    card.appendChild(subNav);

    // Parseo seguro de campos JSON existentes
    const socials = safeParse(profile.socials_json, {});
    const coverage = safeParse(profile.coverage_states_json, []);
    const costs = safeParse(profile.costs_json, []);
    const promos = safeParse(profile.promotions_json, []);
    const faqs = safeParse(profile.faq_json, []);
    const schedule = safeParse(profile.schedule_json, { summary: "", open_hour: "09:00", close_hour: "19:00" });

    // --- FORMULARIO PRINCIPAL (Identidad, Contacto, Módulos, Reputación) ---
    const form = el("form");

    // TAB 1: Identidad, Tema, Categoría, Ubicación, Cobertura, Google Maps, Redes
    const aliasInput = el("input", { name: "public_alias", type: "text", value: profile.public_alias || "", placeholder: "Ej. Dr. Carlos Méndez / Estudio Creativo" });
    const profInput = el("input", {
      name: "profession_or_category",
      type: "text",
      value: profile.profession_or_category || "",
      placeholder: isWeb ? "Ej. Grupo Musical / Show en Vivo / Restaurante" : "Ej. Licenciado, Abogado, Médico, Ingeniero...",
    });
    const taglineInput = el("input", { name: "tagline", type: "text", value: profile.tagline || "", placeholder: "Ej. Atención profesional en todo el país" });
    const addressInput = el("input", { name: "address_text", type: "text", value: profile.address_text || "", placeholder: "Ej. Av. Reforma 222, CDMX (opcional)" });
    const mapsInput = el("input", { name: "maps_url", type: "url", value: profile.maps_url || "", placeholder: "https://maps.app.goo.gl/... o https://www.google.com/maps/..." });

    const stateSelect = el("select", { name: "state_name" }, [
      el("option", { value: "", text: "-- Selecciona Estado --" }),
      ...MX_STATES.map((st) => el("option", { value: st, selected: profile.state_name === st, text: st })),
    ]);

    const coverageSelect = el("select", { name: "coverage_states", multiple: true, size: "4" },
      MX_STATES.map((st) => el("option", { value: st, selected: coverage.includes(st), text: st }))
    );

    panels.identidad.appendChild(
      el("div", { className: "form-grid" }, [
        el("label", { className: "field", text: "Tema Visual (5 estilos compartidos)" }, [
          el("select", { name: "theme" }, [
            ["corporativo", "Corporativo"],
            ["minimalista", "Minimalista"],
            ["creativo", "Creativo"],
            ["ejecutivo", "Ejecutivo"],
            ["industrial", "Industrial"],
          ].map(([v, t]) => el("option", { value: v, selected: profile.theme === v, text: t }))),
        ]),
        el("label", { className: "field", text: "Nombre público / Alias comercial" }, [clearableInput(aliasInput)]),
        el("label", { className: "field", text: isWeb ? "Categoría artística / espectáculo" : "Profesión o título" }, [clearableInput(profInput)]),
        el("label", { className: "field", text: "Eslogan / Subtítulo" }, [clearableInput(taglineInput)]),
        el("label", { className: "field", text: "Categoría en Directorio Público" }, [
          el("select", { name: "directory_category" }, [
            "Artístico y Eventos",
            "Profesionistas y Oficios",
            "Otro",
          ].map((c) => el("option", { value: c, selected: profile.directory_category === c, text: c }))),
        ]),
        el("label", { className: "field", text: "Estado (Ubicación principal)" }, [stateSelect]),
        el("label", { className: "field", text: "Municipio / Ciudad" }, [
          clearableInput(el("input", { name: "municipality_name", type: "text", value: profile.municipality_name || "", placeholder: "Ej. Guadalajara / Monterrey" })),
        ]),
        el("label", { className: "field", text: "Alcance de cobertura en otros estados (opcional)" }, [coverageSelect]),
        el("label", { className: "field", text: "Código país teléfono (E.164)" }, [
          el("input", { name: "phone_country_code", type: "text", value: profile.phone_country_code || "52" }),
        ]),
        el("label", { className: "field", text: "Teléfono principal" }, [
          clearableInput(el("input", { name: "phone_number", type: "tel", value: profile.phone_number || "", placeholder: "5512345678" })),
        ]),
        el("label", { className: "field", text: "WhatsApp (número sin código)" }, [
          clearableInput(el("input", { name: "whatsapp_number", type: "tel", value: profile.whatsapp_number || "", placeholder: "5512345678" })),
        ]),
        el("label", { className: "field", text: "Correo público (opcional)" }, [
          clearableInput(el("input", { name: "email_public", type: "email", value: profile.email_public || "", placeholder: "contacto@negocio.com" })),
        ]),
        el("label", { className: "field", text: "Domicilio físico (opcional)" }, [clearableInput(addressInput)]),
        el("label", { className: "field", text: "Enlace oficial Google Maps (opcional)" }, [clearableInput(mapsInput)]),
        isWeb
          ? el("label", { className: "field", text: "Texto Botón Hero (CTA)" }, [
              clearableInput(el("input", { name: "hero_cta_text", type: "text", value: profile.hero_cta_text || "", placeholder: "Ej. Cotizar por WhatsApp" })),
            ])
          : null,
        isWeb
          ? el("label", { className: "field", text: "Enlace Botón Hero (opcional)" }, [
              clearableInput(el("input", { name: "hero_cta_url", type: "url", value: profile.hero_cta_url || "", placeholder: "https://..." })),
            ])
          : null,
      ])
    );

    // Redes sociales
    panels.identidad.appendChild(el("h4", { className: "card-title", style: "margin-top:1rem;", text: "Redes Sociales (las vacías se ocultan)" }));
    panels.identidad.appendChild(
      el("div", { className: "form-grid" }, [
        ["facebook", "Facebook", "https://facebook.com/..."],
        ["tiktok", "TikTok", "https://tiktok.com/@..."],
        ["youtube", "YouTube", "https://youtube.com/@..."],
        ["instagram", "Instagram", "https://instagram.com/..."],
        ["x", "X (Twitter)", "https://x.com/..."],
        ["linkedin", "LinkedIn", "https://linkedin.com/in/..."],
      ].map(([k, lbl, ph]) =>
        el("label", { className: "field", text: lbl }, [
          clearableInput(el("input", { name: `social_${k}`, type: "url", value: socials[k] || "", placeholder: ph })),
        ])
      ))
    );

    // Interruptores de botón flotante WhatsApp y contador
    panels.identidad.appendChild(
      el("div", { className: "row-wrap", style: "margin-top:0.85rem;" }, [
        el("label", { className: "row-wrap" }, [
          el("input", { name: "show_floating_whatsapp", type: "checkbox", checked: Number(profile.show_floating_whatsapp) !== 0 }),
          el("span", { text: "Mostrar botón flotante de WhatsApp" }),
        ]),
        el("label", { className: "row-wrap" }, [
          el("input", { name: "show_visit_counter", type: "checkbox", checked: Number(profile.show_visit_counter) === 1 }),
          el("span", { text: "Mostrar contador público de visitas/toques" }),
        ]),
      ])
    );

    // TAB 2: Quiénes somos, Horario, Costos, Promociones y FAQ (solo Web)
    panels.modulos.appendChild(
      el("div", { className: "form-grid" }, [
        el("label", { className: "field", style: "grid-column:1/-1;", text: "Quiénes somos / Descripción profesional" }, [
          clearableInput(
            el("textarea", {
              name: "about_text",
              rows: "4",
              placeholder: "Ej. Más de 10 años ofreciendo asesoría profesional con atención personalizada...",
              text: profile.about_text || "",
            })
          ),
        ]),
        el("label", { className: "field", text: "Horario (texto resumen)" }, [
          clearableInput(el("input", { name: "schedule_summary", type: "text", value: schedule.summary || "", placeholder: "Lun a Sáb 09:00 - 19:00" })),
        ]),
        el("label", { className: "field", text: "Hora apertura (HH:MM)" }, [
          el("input", { name: "schedule_open", type: "text", value: schedule.open_hour || "09:00", placeholder: "09:00" }),
        ]),
        el("label", { className: "field", text: "Hora cierre (HH:MM)" }, [
          el("input", { name: "schedule_close", type: "text", value: schedule.close_hour || "19:00", placeholder: "19:00" }),
        ]),
        el("label", { className: "field", style: "grid-column:1/-1;", text: "Costos / Servicios (un servicio por línea: Nombre | Precio | Descripción)" }, [
          el("textarea", {
            name: "costs_lines",
            rows: "4",
            placeholder: "Ej. Consulta general | $500 MXN | Evaluación completa de 45 minutos",
            text: costs.map((c) => `${c.title || ""} | ${c.price || ""} | ${c.description || ""}`).join("\n"),
          }),
        ]),
        el("label", { className: "field", style: "grid-column:1/-1;", text: "Promociones vigentes (una por línea)" }, [
          el("textarea", {
            name: "promos_lines",
            rows: "3",
            placeholder: "Ej. 15% de descuento mencionando nuestra tarjeta digital",
            text: promos.map((p) => (typeof p === "string" ? p : p.title || "")).join("\n"),
          }),
        ]),
        isWeb
          ? el("label", { className: "field", style: "grid-column:1/-1;", text: "Preguntas Frecuentes — FAQ Web (una por línea: Pregunta | Respuesta)" }, [
              el("textarea", {
                name: "faq_lines",
                rows: "4",
                placeholder: "Ej. ¿Emiten factura? | Sí, emitimos CFDI 4.0 el mismo día.",
                text: faqs.map((f) => `${f.q || ""} | ${f.a || ""}`).join("\n"),
              }),
            ])
          : null,
      ])
    );

    // TAB 3: Multimedia R2 (<1MB Canvas), Logo con confirmación modal, Instalaciones (Web), Certificaciones y Videos externos
    panels.multimedia.appendChild(buildMediaManager(profile, isWeb));

    // TAB 4: Reputación, Directorio Público (LFPDPPP) y Generador de NIPs de Servicio Contratado (2×)
    const revToggle = el("input", { name: "reviews_enabled", type: "checkbox", checked: Number(profile.reviews_enabled) === 1 });
    const nipResultBox = el("div", { style: "margin-top:0.6rem;" });
    panels.reputacion.appendChild(
      el("div", { style: "display:flex; flex-direction:column; gap:0.85rem;" }, [
        el("label", { className: "legal-item" }, [
          revToggle,
          el("span", {
            text: "Activar calificación por estrellas (1 a 5). Leyenda LFPDPPP: Si activas la calificación por estrellas, autorizas que tu perfil público aparezca automáticamente en el Directorio Público de DIGITAL CARD.",
          }),
        ]),
        el("div", { className: "card", style: "background:#09090c;" }, [
          el("h4", { className: "card-title", text: "Generador de NIPs de Servicio Contratado (Voto 2× — Cliente con NIP)" }),
          el("p", {
            style: "font-size:0.84rem; color:#d4d4d8; margin-bottom:0.65rem;",
            text: "Genera un código de un solo uso para clientes que contrataron tu servicio. Su opinión llevará la etiqueta 'Cliente con NIP' y valdrá doble (2×). Advertencia: queda técnicamente bloqueada la autocalificación o fraude.",
          }),
          el("button", {
            className: "btn btn-gold btn-sm",
            type: "button",
            text: "+ Generar NIP de Servicio Contratado",
            onClick: async () => {
              try {
                const res = await api(`/api/client/profiles/${profile.id}/service-nip`, { method: "POST" });
                clearNode(nipResultBox);
                nipResultBox.appendChild(
                  el("div", { className: "row-wrap" }, [
                    el("code", { style: "font-size:1.05rem; color:#f8e28c;", text: res.code }),
                    el("a", {
                      className: "btn btn-ok btn-sm",
                      href: res.whatsapp_share_url,
                      target: "_blank",
                      rel: "noopener",
                      text: "Enviar NIP por WhatsApp",
                    }),
                  ])
                );
                toast(`NIP de servicio generado: ${res.code}`);
              } catch (e) {
                toast(e.message);
              }
            },
          }),
          nipResultBox,
        ]),
      ])
    );

    Object.values(panels).forEach((p) => form.appendChild(p));
    form.appendChild(
      el("div", { style: "margin-top:1rem;", className: "row-wrap" }, [
        el("button", { className: "btn btn-gold", type: "submit", text: "Guardar Cambios en Tiempo Real" }),
      ])
    );

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const selectedCoverage = Array.from(coverageSelect.selectedOptions).map((o) => o.value);
      const parseLines = (txt) =>
        String(txt || "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);

      const costsArr = parseLines(fd.get("costs_lines")).map((line) => {
        const [title, price, description] = line.split("|").map((s) => s.trim());
        return { title: title || "", price: price || "", description: description || "" };
      });
      const promosArr = parseLines(fd.get("promos_lines"));
      const faqArr = parseLines(fd.get("faq_lines")).map((line) => {
        const [q, a] = line.split("|").map((s) => s.trim());
        return { q: q || "", a: a || "" };
      });

      const payload = {
        theme: fd.get("theme"),
        public_alias: fd.get("public_alias"),
        profession_or_category: fd.get("profession_or_category"),
        tagline: fd.get("tagline"),
        directory_category: fd.get("directory_category"),
        state_name: fd.get("state_name"),
        municipality_name: fd.get("municipality_name"),
        coverage_states: selectedCoverage,
        phone_country_code: fd.get("phone_country_code"),
        phone_number: fd.get("phone_number"),
        whatsapp_country_code: fd.get("phone_country_code"),
        whatsapp_number: fd.get("whatsapp_number"),
        email_public: fd.get("email_public"),
        address_text: fd.get("address_text"),
        maps_url: fd.get("maps_url"),
        hero_cta_text: fd.get("hero_cta_text"),
        hero_cta_url: fd.get("hero_cta_url"),
        about_text: fd.get("about_text"),
        schedule: {
          summary: fd.get("schedule_summary"),
          open_hour: fd.get("schedule_open"),
          close_hour: fd.get("schedule_close"),
        },
        costs: costsArr,
        promotions: promosArr,
        faq: faqArr,
        socials: {
          facebook: fd.get("social_facebook"),
          tiktok: fd.get("social_tiktok"),
          youtube: fd.get("social_youtube"),
          instagram: fd.get("social_instagram"),
          x: fd.get("social_x"),
          linkedin: fd.get("social_linkedin"),
          whatsapp: fd.get("whatsapp_number"),
        },
        show_floating_whatsapp: form.elements.show_floating_whatsapp.checked,
        show_visit_counter: form.elements.show_visit_counter.checked,
        reviews_enabled: revToggle.checked,
      };

      try {
        const res = await api(`/api/client/profiles/${profile.id}`, { method: "PUT", json: payload });
        toast("Perfil actualizado y publicado al instante.");
        if (res.soft_delete_notice) {
          openModal("Respaldo Legal y Auditoría (Soft-Delete)", el("p", { text: res.soft_delete_notice }));
        }
        await loadDashboard();
      } catch (e) {
        toast(e.message);
      }
    });

    card.appendChild(form);
    return card;
  }

  function buildMediaManager(profile, isWeb) {
    const wrap = el("div", { style: "display:flex; flex-direction:column; gap:1rem;" });

    const uploadAction = async (slot, file, caption = "") => {
      try {
        const comp = await compressImageCanvas(file, 1200);
        const fd = new FormData();
        fd.append("slot", slot);
        fd.append("caption", caption);
        fd.append("file", comp);
        await api(`/api/client/profiles/${profile.id}/upload`, { method: "POST", formData: fd });
        toast("Imagen comprimida (<1 MB) y subida a Cloudflare R2.");
        await loadDashboard();
      } catch (e) {
        toast(e.message);
      }
    };

    const makeFileBtn = (label, slot) => {
      const inp = el("input", {
        type: "file",
        accept: "image/webp,image/jpeg,image/png",
        hidden: true,
        onChange: async (ev) => {
          const f = ev.target.files?.[0];
          if (f) await uploadAction(slot, f);
          ev.target.value = "";
        },
      });
      return el("label", { className: "btn btn-sm" }, [label, inp]);
    };

    // Foto de perfil, Logotipo (con confirmación modal al borrar) y Portada Hero (solo Web)
    wrap.appendChild(
      el("div", { className: "row-wrap" }, [
        makeFileBtn("Subir Foto de Perfil (<1 MB)", "profile_photo"),
        makeFileBtn("Subir Logotipo (<1 MB)", "logo"),
        profile.logo_key
          ? el("button", {
              className: "btn btn-danger btn-sm",
              type: "button",
              text: "Eliminar Logotipo",
              onClick: () =>
                openModal("Confirmar eliminación de logotipo", [
                  el("p", { text: "¿Estás seguro que desea eliminar su logotipo de su página web/tarjeta?" }),
                  el("div", { className: "row-wrap" }, [
                    el("button", {
                      className: "btn btn-danger",
                      type: "button",
                      text: "Sí, eliminar logotipo",
                      onClick: async () => {
                        await api(`/api/client/profiles/${profile.id}/logo`, { method: "DELETE" });
                        closeModal();
                        toast("Logotipo eliminado.");
                        await loadDashboard();
                      },
                    }),
                    el("button", { className: "btn", type: "button", text: "Cancelar", onClick: closeModal }),
                  ]),
                ]),
            })
          : null,
        isWeb ? makeFileBtn("Subir Portada Hero Panorámica (<1 MB)", "hero_image") : null,
      ])
    );

    // Galería, Instalaciones (Web) y Logros y Certificaciones
    const galleryMax = isWeb ? 15 : 5;
    const certPlaceholder =
      "Agrega aquí tus cédulas profesionales, diplomas, cursos, licencias o reconocimientos que respalden tu trabajo (opcional)";
    const certCaptionInput = el("input", { type: "text", placeholder: certPlaceholder, style: "max-width:460px;" });

    wrap.appendChild(
      el("div", { className: "row-wrap" }, [
        makeFileBtn(`+ Agregar Foto a Galería (máx ${galleryMax})`, "gallery"),
        isWeb ? makeFileBtn("+ Foto Nuestras Instalaciones (máx 5)", "facilities") : null,
      ])
    );

    const certFileInput = el("input", {
      type: "file",
      accept: "image/webp,image/jpeg,image/png",
      hidden: true,
      onChange: async (ev) => {
        const f = ev.target.files?.[0];
        if (f) await uploadAction("certifications", f, certCaptionInput.value);
        ev.target.value = "";
      },
    });
    wrap.appendChild(
      el("div", { className: "row-wrap" }, [
        clearableInput(certCaptionInput),
        el("label", { className: "btn btn-sm" }, ["+ Subir Logro / Certificación (<1 MB)", certFileInput]),
      ])
    );

    // Videos externos permitidos (YouTube, TikTok, Instagram, Facebook)
    const videoUrlInput = el("input", {
      type: "url",
      placeholder: "URL de video externo (YouTube, TikTok, Instagram o Facebook)",
      style: "max-width:380px;",
    });
    wrap.appendChild(
      el("div", { className: "row-wrap" }, [
        clearableInput(videoUrlInput),
        el("button", {
          className: "btn btn-gold btn-sm",
          type: "button",
          text: "+ Incrustar Video Externo",
          onClick: async () => {
            if (!videoUrlInput.value.trim()) return;
            try {
              await api(`/api/client/profiles/${profile.id}/video`, {
                method: "POST",
                json: { url: videoUrlInput.value },
              });
              videoUrlInput.value = "";
              toast("Video externo agregado en formato embed seguro.");
              await loadDashboard();
            } catch (e) {
              toast(e.message);
            }
          },
        }),
      ])
    );

    // Cuadrícula de elementos multimedia existentes (con soft-delete legal)
    const grid = el("div", { className: "media-grid" });
    (profile.media || []).forEach((m) => {
      grid.appendChild(
        el("div", { className: "media-item" }, [
          m.image_url
            ? el("img", { src: m.image_url, alt: m.caption || m.media_type })
            : el("div", { style: "padding:1.2rem 0.5rem; text-align:center; color:#f8e28c;", text: "Video Embed" }),
          el("small", { style: "color:#a1a1aa;", text: `${m.media_type}${m.caption ? ` — ${m.caption}` : ""}` }),
          el("button", {
            className: "btn btn-danger btn-sm",
            type: "button",
            text: "Quitar",
            onClick: async () => {
              const res = await api(`/api/client/profiles/${profile.id}/media/${m.id}`, { method: "DELETE" });
              if (res.soft_delete_notice) {
                openModal("Respaldo Legal y Auditoría (Soft-Delete)", el("p", { text: res.soft_delete_notice }));
              } else {
                toast("Elemento ocultado del perfil.");
              }
              await loadDashboard();
            },
          }),
        ])
      );
    });
    wrap.appendChild(grid);
    return wrap;
  }

  function openMobilePreview(profile) {
    openModal(`Vista Previa Móvil — ${profile.public_alias || profile.slug}`, [
      el("p", { style: "font-size:0.84rem; color:#a1a1aa;", text: `URL en vivo: ${profile.public_url}` }),
      el("a", { className: "btn btn-gold", href: profile.public_url, target: "_blank", rel: "noopener", text: "Abrir Vista Pública en Nueva Pestaña" }),
    ]);
  }

  function bindRenewForm() {
    document.getElementById("form-renew-nip").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const code = document.getElementById("input-renew-nip").value.trim();
      if (!code) return;
      try {
        await api("/api/client/renew", { method: "POST", json: { nip_code: code } });
        document.getElementById("input-renew-nip").value = "";
        toast("¡Renovación aplicada con éxito! Vigencia actualizada en Cloudflare D1.");
        await loadDashboard();
        switchTopSection("profiles");
      } catch (e) {
        toast(e.message);
      }
    });
  }

  function bindAdsForm() {
    document.getElementById("form-ad-request").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!document.getElementById("chk-ads-terms").checked) {
        return toast("Debes aceptar los Términos y Condiciones de Publicidad.");
      }
      const fd = new FormData(ev.target);
      fd.append("terms_accepted", "true");
      const fileInp = document.getElementById("input-ad-banner");
      if (fileInp.files?.[0]) {
        try {
          const comp = await compressImageCanvas(fileInp.files[0], 1200);
          fd.append("file", comp);
        } catch (e) {
          return toast(e.message);
        }
      }
      try {
        await api("/api/client/ads/request", { method: "POST", formData: fd });
        ev.target.reset();
        toast("Solicitud de anuncio enviada al Administrador Maestro.");
      } catch (e) {
        toast(e.message);
      }
    });
  }

  function safeParse(raw, fallback) {
    try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }

  boot().catch((e) => toast(e.message));
})();
