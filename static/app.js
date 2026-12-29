/* ==========================================================================
   MenuFlash Mini — interactivité JS (progressive enhancement)
   ========================================================================== */
(function () {
  "use strict";

  (function installCsrfFetchGuard() {
    var nativeFetch = window.fetch;
    if (!nativeFetch || nativeFetch.__mfCsrfWrapped) return;

    function getCsrfToken() {
      var meta = document.querySelector('meta[name="csrf-token"]');
      return meta ? meta.getAttribute("content") : "";
    }

    function wrappedFetch(input, init) {
      init = init || {};
      var method = (init.method || "GET").toUpperCase();
      if (method !== "GET" && method !== "HEAD") {
        var token = getCsrfToken();
        if (init.headers instanceof Headers) {
          if (!init.headers.has("X-CSRFToken")) init.headers.set("X-CSRFToken", token);
        } else {
          init.headers = init.headers || {};
          if (!("X-CSRFToken" in init.headers)) init.headers["X-CSRFToken"] = token;
        }
      }
      return nativeFetch(input, init);
    }
    wrappedFetch.__mfCsrfWrapped = true;
    window.fetch = wrappedFetch;
  })();

  function formatNumber(n) {
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }

  // link (facultatif) : { href: "/chemin/interne", label: "Voir" } — lien sûr, texte uniquement.
  function showToast(message, isError) {
  
  var container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container position-fixed bottom-0 end-0 p-3";
    container.style.zIndex = "1100";
    document.body.appendChild(container);
  }
  var icon = isError ? "bi-exclamation-circle-fill text-danger" : "bi-check-circle-fill text-success";

  var toastEl = document.createElement("div");
  toastEl.className = "toast align-items-center border-0 shadow mb-2";
  toastEl.setAttribute("role", isError ? "alert" : "status");
  toastEl.setAttribute("aria-live", isError ? "assertive" : "polite");
  toastEl.setAttribute("aria-atomic", "true");

  var row = document.createElement("div");
  row.className = "d-flex";
  var body = document.createElement("div");
  body.className = "toast-body d-flex align-items-center gap-2";
  var i = document.createElement("i");
  i.className = "bi " + icon;
  i.setAttribute("aria-hidden", "true");
  var span = document.createElement("span");
  span.textContent = message;            // plus d'innerHTML
  body.appendChild(i);
  body.appendChild(span);

  var closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn-close me-2 m-auto";
  closeBtn.setAttribute("data-bs-dismiss", "toast");
  closeBtn.setAttribute("aria-label", (document.documentElement.lang || "fr").indexOf("en") === 0 ? "Close" : "Fermer");

  row.appendChild(body);
  row.appendChild(closeBtn);
  toastEl.appendChild(row);
  container.appendChild(toastEl);

  var delay = isError ? 12000 : 6000;
  if (typeof bootstrap !== "undefined" && bootstrap.Toast) {
    toastEl.addEventListener("hidden.bs.toast", function () { toastEl.remove(); });
    new bootstrap.Toast(toastEl, { delay: delay }).show();
  } else {
    // Repli sans Bootstrap : le message s'affiche quand même
    console.warn("MenuFlash : Bootstrap indisponible. Message :", message);
    closeBtn.removeAttribute("data-bs-dismiss");
    closeBtn.addEventListener("click", function () { toastEl.remove(); });
    toastEl.classList.add("show");
    setTimeout(function () { toastEl.remove(); }, delay);
  }
}
  window.MFShowToast = showToast;

  // Sons de l'équipe : voir static/sounds.js (cloche forte et agréable, volume réglable).
  function playNotificationSound(kind) {
    if (window.MFSound) window.MFSound.play(kind || "new_order");
  }

  function applyThemeVars(colors) {
    if (!colors) return;
    var root = document.documentElement;
    if (colors.accent) root.style.setProperty("--mf-accent", colors.accent);
    if (colors.accent_dark) root.style.setProperty("--mf-accent-dark", colors.accent_dark);
    if (colors.accent_light) root.style.setProperty("--mf-accent-light", colors.accent_light);

    if (window.MFPeakHoursChart && colors.accent) {
      window.MFPeakHoursChart.data.datasets[0].backgroundColor = colors.accent;
      window.MFPeakHoursChart.update();
    }
  }
  window.MFApplyTheme = applyThemeVars;

  var MF_LANG_KEY = "mf_lang";

  function loadJsonScript(elementId) {
    var el = document.getElementById(elementId);
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  function getCurrentLang() {
    try { return localStorage.getItem(MF_LANG_KEY) || "fr"; } catch (e) { return "fr"; }
  }

  function translateKey(key) {
    var dict = window.MF_I18N_DICT;
    var lang = getCurrentLang();
    if (!dict || !dict[lang] || !dict[lang][key]) return null;
    return dict[lang][key];
  }
  window.MFTranslate = translateKey;

  // REV-28 : remplace {nom} par params.nom (texte brut, affiché ensuite via textContent).
  function fillParams(text, params) {
    Object.keys(params || {}).forEach(function (k) { text = text.split("{" + k + "}").join(String(params[k])); });
    return text;
  }

  // REV-28 : texte d'une erreur renvoyée par le serveur ({ error, error_key, error_params }).
  // En français, le texte du serveur fait foi (il peut contenir un détail, ex. l'heure de réouverture) ;
  // dans une autre langue, on traduit la clé avec TRANSLATIONS (i18n.py), sinon on garde le texte reçu.
  function errorText(data, fallbackKey, fallbackFr) {
    data = data || {};
    if (data.error_key && getCurrentLang() !== "fr") {
      var translated = translateKey(data.error_key);
      if (translated) return fillParams(translated, data.error_params);
    }
    if (data.error) return data.error;
    return (fallbackKey && translateKey(fallbackKey)) || fallbackFr || "";
  }
  window.MFErrorText = errorText;

  // Message fixe traduit : clé de TRANSLATIONS, avec repli français si le dictionnaire est absent.
  function tr(key, fallbackFr, params) {
    return fillParams(translateKey(key) || fallbackFr, params);
  }

  function applyLangToDom(lang) {
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      var dict = window.MF_I18N_DICT;
      if (dict && dict[lang] && dict[lang][key] != null) {
        el.textContent = dict[lang][key];
      }
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      var dict = window.MF_I18N_DICT;
      if (dict && dict[lang] && dict[lang][key] != null) {
        el.setAttribute("placeholder", dict[lang][key]);
      }
    });
    document.querySelectorAll("[data-i18n-label]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-label");
      var dict = window.MF_I18N_DICT;
      if (dict && dict[lang] && dict[lang][key] != null) {
        el.setAttribute("label", dict[lang][key]);
      }
    });
    document.querySelectorAll(".mf-lang-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.lang === lang);
    });
    document.documentElement.lang = lang;
        document.querySelectorAll(".btn-close").forEach(function (b) {
      var current = b.getAttribute("aria-label");
      if (!current || current === "Fermer" || current === "Close") {
        b.setAttribute("aria-label", lang === "en" ? "Close" : "Fermer");
      }
    });
    document.querySelectorAll(".mf-lang-btn").forEach(function (b) {
    b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
    });
  }

  function setLang(lang) {
    try { localStorage.setItem(MF_LANG_KEY, lang); } catch (e) {}
    applyLangToDom(lang);
  }
  window.MFSetLang = setLang;

  function initI18n() {
    var dict = loadJsonScript("mf-i18n-data");
    if (!dict) return;
    window.MF_I18N_DICT = dict;

    document.querySelectorAll(".mf-lang-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setLang(btn.dataset.lang);
      });
    });

    applyLangToDom(getCurrentLang());
  }

  function initToasts() {
    var dataEl = document.getElementById("flash-data");
    if (!dataEl) return;
    var messages;
    try { messages = JSON.parse(dataEl.textContent); } catch (e) { return; }
    if (!Array.isArray(messages)) return;
    messages.forEach(function (pair, index) {
      // REV-28 : catégorie « error|clé[|{params JSON}] » = message client traduisible.
      var category = String(pair[0] || ""), text = pair[1];
      var parts = category.split("|");
      if (parts.length > 1 && parts[1]) {
        var params = null;
        if (parts.length > 2) {
          try { params = JSON.parse(parts.slice(2).join("|")); } catch (e) { params = null; }
        }
        text = errorText({ error: text, error_key: parts[1], error_params: params });
      }
      setTimeout(function () { showToast(text, parts[0] === "error"); }, index * 150);
    });
  }

  function initConfirmModal() {
    var modalEl = document.getElementById("mf-confirm-modal");
    if (!modalEl || typeof bootstrap === "undefined") return;
    var modal = new bootstrap.Modal(modalEl);
    var messageEl = document.getElementById("mf-confirm-message");
    var confirmBtn = document.getElementById("mf-confirm-btn");
    var pendingForm = null;

    document.querySelectorAll("form.mf-confirm").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        pendingForm = form;
        messageEl.textContent = form.dataset.confirmMessage || "Confirmer cette action ?";
        modal.show();
      });
    });

    confirmBtn.addEventListener("click", function () {
      modal.hide();
      if (pendingForm) {
        // Formulaire géré en JavaScript (data-mf-async) : la page envoie elle-même la requête,
        // sans rechargement (voir menu_admin.js). Sinon : envoi classique.
        if (pendingForm.hasAttribute("data-mf-async")) {
          pendingForm.dispatchEvent(new CustomEvent("mf:confirmed"));
        } else {
          pendingForm.submit();
        }
        pendingForm = null;
      }
    });
  }

  function initCancelOrderModal() {
    var modalEl = document.getElementById("cancel-order-modal");
    if (!modalEl || typeof bootstrap === "undefined") return null;
    var modal = new bootstrap.Modal(modalEl);
    var confirmBtn = document.getElementById("cancel-order-confirm-btn");
    var pendingCallback = null;

    confirmBtn.addEventListener("click", function () {
      var labelEl = confirmBtn.querySelector(".confirm-label");
      var spinnerEl = confirmBtn.querySelector(".spinner-border");
      if (spinnerEl) spinnerEl.classList.remove("d-none");
      confirmBtn.disabled = true;

      var cb = pendingCallback;
      pendingCallback = null;

      var finish = function () {
        confirmBtn.disabled = false;
        if (spinnerEl) spinnerEl.classList.add("d-none");
        modal.hide();
      };

      if (cb) {
        cb(finish);
      } else {
        finish();
      }
    });

    return function requestCancelConfirmation(onConfirmed) {
      pendingCallback = onConfirmed;
      modal.show();
    };
  }

  /* ------------------------------------------------------------------
     SÉLECTEUR DE RESTAURANT — ouverture de la modale "Nouveau restaurant"
     depuis l'item "Nouveau restaurant" du dropdown. Ferme explicitement
     le dropdown AVANT d'ouvrir la modale (corrige un bug Bootstrap connu
     où les deux widgets se disputent focus/backdrop si ouverts en même
     temps depuis un data-bs-toggle imbriqué).
     ------------------------------------------------------------------ */
  function initRestaurantSwitcherModal() {
    var openBtn = document.getElementById("open-new-restaurant-modal-btn");
    var modalEl = document.getElementById("new-restaurant-modal");
    if (!openBtn || !modalEl || typeof bootstrap === "undefined") return;

    openBtn.addEventListener("click", function () {
      var toggleBtn = document.getElementById("mf-restaurant-switcher-toggle");
      var dropdownInstance = toggleBtn ? bootstrap.Dropdown.getInstance(toggleBtn) : null;
      var modalShown = false;

      function showModalOnce() {
        if (modalShown) return;
        modalShown = true;
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
      }

      if (dropdownInstance && toggleBtn.classList.contains("show")) {
        toggleBtn.addEventListener("hidden.bs.dropdown", showModalOnce, { once: true });
        dropdownInstance.hide();
        setTimeout(showModalOnce, 300);
      } else {
        showModalOnce();
      }
    });
  }

  function initOrderCartAndMyOrders(requestCancelConfirmation) {
    var form = document.getElementById("order-form");
    if (!form) return;

    var slug = form.dataset.slug;
    var currency = form.dataset.currency || "";
    var storageKey = "mf_orders_" + slug;

    var cartBar = document.getElementById("cart-bar");
    var countEl = document.getElementById("cart-count");
    var totalEl = document.getElementById("cart-total");
    var submitBtn = document.getElementById("cart-submit");
    var submitLabelEl = document.getElementById("cart-submit-label");

    var myOrdersList = document.getElementById("my-orders-list");
    var myOrdersEmpty = document.getElementById("my-orders-empty");
    var myOrdersBadge = document.getElementById("my-orders-badge");

    var addmodeBanner = document.getElementById("addmode-banner");
    var addmodeOrderRef = document.getElementById("addmode-order-ref");
    var addmodeCancelBtn = document.getElementById("addmode-cancel");

    var addModeOrderId = null;

    var suggestionsDict = loadJsonScript("mf-suggestions-data") || {};
    var nudgedItemIds = new Set();

    function getSuggestionsFor(itemId) {
      return suggestionsDict[String(itemId)] || [];
    }

    function computeUpsellSuggestions(cartItemIds) {
      var inCart = new Set(cartItemIds);
      var seen = new Set();
      var result = [];
      cartItemIds.forEach(function (id) {
        getSuggestionsFor(id).forEach(function (sug) {
          if (!inCart.has(sug.id) && !seen.has(sug.id)) {
            seen.add(sug.id);
            result.push(sug);
          }
        });
      });
      return result.slice(0, 4);
    }

    function getStoredIds() {
      try {
        var raw = localStorage.getItem(storageKey);
        var ids = raw ? JSON.parse(raw) : [];
        return Array.isArray(ids) ? ids : [];
      } catch (e) { return []; }
    }
    function addStoredId(id) {
      var ids = getStoredIds();
      if (ids.indexOf(id) === -1) {
        ids.push(id);
        try { localStorage.setItem(storageKey, JSON.stringify(ids)); } catch (e) {}
      }
    }

    function cartArticleLabel(count) {
      var key = count > 1 ? "cart_article_other" : "cart_article_one";
      return translateKey(key) || (count > 1 ? "articles" : "article");
    }

    var MAX_QTY = 50;

    function readCart() {
      var count = 0, total = 0, lines = [], ids = [], sig = [];
      form.querySelectorAll(".mf-qty-group").forEach(function (group) {
        var qty = parseInt(group.querySelector(".mf-qty-value").textContent, 10) || 0;
        var price = parseInt(group.dataset.price, 10) || 0;
        var name = group.dataset.name || "";
        var itemId = parseInt(group.dataset.itemId, 10);
        if (qty > 0) {
          count += qty;
          total += qty * price;
          lines.push({ id: itemId, name: name, qty: qty, price: price });
          if (!isNaN(itemId)) ids.push(itemId);
          sig.push(itemId + "x" + qty);
        }
      });
      // sig : contenu exact du panier (plats et quantités), pour savoir s'il a changé (jeton REV-02).
      return { count: count, total: total, lines: lines, ids: ids, sig: sig.sort().join(",") };
    }

    var lastCartCount = 0;

    function bump(el) {
      if (!el) return;
      el.classList.remove("mf-bump");
      void el.offsetWidth;            // relance l'animation même si la classe était déjà là
      el.classList.add("mf-bump");
    }

    function updateCartUI() {
      var cart = readCart();
      if (countEl) countEl.textContent = cart.count + " " + cartArticleLabel(cart.count);
      if (totalEl) totalEl.textContent = formatNumber(cart.total) + " " + currency;
      if (submitBtn) submitBtn.disabled = cart.count === 0;
      if (cartBar) cartBar.classList.toggle("is-visible", cart.count > 0);
      // Un plat à 0 n'affiche qu'un bouton « Ajouter » ; dès le premier ajout, le groupe − 1 + apparaît.
      form.querySelectorAll(".mf-qty-group").forEach(function (group) {
        var qty = parseInt(group.querySelector(".mf-qty-value").textContent, 10) || 0;
        group.classList.toggle("mf-has-qty", qty > 0);
      });
      // Retour visuel à chaque ajout : le total de la barre panier « rebondit ».
      if (cart.count > lastCartCount && lastCartCount > 0) bump(totalEl);
      lastCartCount = cart.count;
      return cart;
    }

    function resetCart() {
      form.querySelectorAll(".mf-qty-group").forEach(function (group) {
        group.querySelector(".mf-qty-value").textContent = "0";
        group.querySelector("input[type=hidden]").value = "0";
      });
      updateCartUI();
    }

    function incrementItemQty(itemId) {
      var group = form.querySelector('.mf-qty-group[data-item-id="' + itemId + '"]');
      if (!group) return;
      var valueEl = group.querySelector(".mf-qty-value");
      var hiddenInput = group.querySelector("input[type=hidden]");
      var newQty = Math.min((parseInt(hiddenInput.value, 10) || 0) + 1, MAX_QTY);
      hiddenInput.value = newQty;
      valueEl.textContent = newQty;
      valueEl.classList.remove("mf-pop");
      void valueEl.offsetWidth;
      valueEl.classList.add("mf-pop");
    }

    // Quantité d'un plat changée depuis le récapitulatif : même source que les boutons du menu
    // (champ caché envoyé au serveur + chiffre affiché), donc carte, tuile « populaire » et
    // barre du panier restent à jour.
    var qtySetters = {};
    function getItemQty(itemId) {
      var group = form.querySelector('.mf-qty-group[data-item-id="' + itemId + '"]');
      return group ? (parseInt(group.querySelector("input[type=hidden]").value, 10) || 0) : 0;
    }
    function setItemQty(itemId, q) {
      if (qtySetters[itemId]) qtySetters[itemId](q);
    }

    form.querySelectorAll(".mf-qty-group").forEach(function (group) {
      var valueEl = group.querySelector(".mf-qty-value");
      var hiddenInput = group.querySelector("input[type=hidden]");
      var minusBtn = group.querySelector(".mf-qty-minus");
      var plusBtn = group.querySelector(".mf-qty-plus");
      var itemId = parseInt(group.dataset.itemId, 10);

      function setQty(q) {
        var previous = parseInt(hiddenInput.value, 10) || 0;
        q = Math.max(0, Math.min(MAX_QTY, q));
        valueEl.textContent = q;
        hiddenInput.value = q;
        valueEl.classList.remove("mf-pop");
        void valueEl.offsetWidth;
        valueEl.classList.add("mf-pop");
        updateCartUI();
        // Le bouton « − » disparaît à 0 : on garde le focus clavier sur « Ajouter ».
        if (q === 0 && document.activeElement === minusBtn) plusBtn.focus();

        if (previous === 0 && q > 0 && !isNaN(itemId) && !nudgedItemIds.has(itemId)) {
          var cart = readCart();
          var sugg = computeUpsellSuggestions(cart.ids).filter(function (s) {
            return getSuggestionsFor(itemId).some(function (own) { return own.id === s.id; });
          });
          if (sugg.length > 0) {
            nudgedItemIds.add(itemId);
            var prefix = translateKey("upsell_nudge_prefix") || "💡 Nos clients ajoutent souvent :";
            var names = sugg.map(function (s) { return s.name; }).join(", ");
            showToast(prefix + " " + names, false);
          }
        }
      }

      if (!isNaN(itemId)) qtySetters[itemId] = setQty;

      minusBtn.addEventListener("click", function () {
        setQty((parseInt(hiddenInput.value, 10) || 0) - 1);
      });
      plusBtn.addEventListener("click", function () {
        setQty((parseInt(hiddenInput.value, 10) || 0) + 1);
      });
    });

    function enterAddMode(orderId, tableLabel) {
      addModeOrderId = orderId;
      resetCart();
      if (addmodeBanner) {
        addmodeBanner.classList.remove("d-none");
        if (addmodeOrderRef) {
          addmodeOrderRef.textContent = "#" + orderId + (tableLabel ? " · " + tableLabel : "");
        }
      }
      if (submitLabelEl) submitLabelEl.textContent = (translateKey("add_dishes_btn") || "Ajouter à la commande") + " #" + orderId;
      if (cartBar) cartBar.classList.add("mf-cart-addmode");

      var offcanvasEl = document.getElementById("my-orders-offcanvas");
      if (offcanvasEl && typeof bootstrap !== "undefined") {
        var instance = bootstrap.Offcanvas.getInstance(offcanvasEl);
        if (instance) instance.hide();
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function exitAddMode() {
      addModeOrderId = null;
      if (addmodeBanner) addmodeBanner.classList.add("d-none");
      if (submitLabelEl) submitLabelEl.textContent = translateKey("cart_submit_default") || "Voir ma commande";
      if (cartBar) cartBar.classList.remove("mf-cart-addmode");
      resetCart();
    }

    if (addmodeCancelBtn) {
      addmodeCancelBtn.addEventListener("click", exitAddMode);
    }

    var recapModalEl = document.getElementById("order-recap-modal");
    var recapBody = document.getElementById("order-recap-body");
    var recapTitle = document.getElementById("order-recap-title");
    var recapConfirmBtn = document.getElementById("order-recap-confirm");
    var recapModal = (recapModalEl && typeof bootstrap !== "undefined")
      ? new bootstrap.Modal(recapModalEl) : null;
    var recapLive = document.getElementById("order-recap-live");
    var recapBusy = false;            // envoi en cours : le panier ne doit plus changer

    function announceRecap(text) {
      if (!recapLive) return;
      recapLive.textContent = "";
      setTimeout(function () { recapLive.textContent = text; }, 50);   // relu même si le texte est identique
    }

    function renderRecap() {
      var cart = updateCartUI();

      if (recapTitle) {
        recapTitle.textContent = addModeOrderId
          ? "#" + addModeOrderId + " — " + (translateKey("recap_total_added") || "Total ajouté")
          : (translateKey("recap_title_default") || "Récapitulatif de votre commande");
      }

      var totalLabel = addModeOrderId
        ? (translateKey("recap_total_added") || "Total ajouté")
        : (translateKey("recap_total") || "Total");

      if (recapConfirmBtn) recapConfirmBtn.disabled = recapBusy || cart.count === 0;

      // Panier vidé depuis le récapitulatif : message, « Continuer » désactivé, retour au menu.
      if (cart.count === 0) {
        recapBody.innerHTML =
          '<div class="mf-recap-empty text-center py-4">' +
            '<i aria-hidden="true" class="bi bi-basket mf-recap-empty-icon"></i>' +
            '<p class="fw-semibold mb-3">' + escapeHtml(tr("recap_empty", "Votre panier est vide.")) + '</p>' +
            '<button type="button" class="btn btn-primary mf-recap-back" data-bs-dismiss="modal">' +
              '<i aria-hidden="true" class="bi bi-arrow-left me-1"></i>' +
              escapeHtml(tr("recap_back_to_menu", "Retour au menu")) + '</button>' +
          '</div>';
        return;
      }

      var html = '<ul class="list-group list-group-flush mb-3 mf-recap-list">';
      cart.lines.forEach(function (line) {
        var name = escapeHtml(line.name);
        var p = { name: line.name };
        var disabled = recapBusy ? " disabled" : "";
        html += '<li class="list-group-item px-0 mf-recap-line" data-item-id="' + escapeHtml(line.id) + '">' +
          '<div class="d-flex justify-content-between align-items-start gap-2">' +
            '<span class="mf-recap-name">' + name +
              '<span class="d-block small text-secondary">' +
                escapeHtml(tr("recap_unit_price", "{price} l'unité",
                              { price: formatNumber(line.price) + " " + currency })) + '</span></span>' +
            '<span class="fw-semibold text-nowrap mf-recap-line-total">' +
              formatNumber(line.qty * line.price) + ' ' + currency + '</span>' +
          '</div>' +
          '<div class="d-flex align-items-center justify-content-between gap-2 mt-2">' +
            '<div class="mf-recap-qty d-flex align-items-center" role="group" aria-label="' +
              escapeHtml(tr("recap_qty_label", "Quantité de « {name} »", p)) + '">' +
              '<button type="button" class="btn btn-outline-secondary mf-recap-btn" data-recap-action="minus"' +
                ' data-item-id="' + escapeHtml(line.id) + '" aria-label="' +
                escapeHtml(tr("recap_qty_minus", "Retirer un « {name} »", p)) + '"' + disabled + '>' +
                '<span aria-hidden="true">−</span></button>' +
              '<span class="mf-recap-qty-value" aria-hidden="true">' + escapeHtml(line.qty) + '</span>' +
              '<button type="button" class="btn btn-outline-secondary mf-recap-btn" data-recap-action="plus"' +
                ' data-item-id="' + escapeHtml(line.id) + '" aria-label="' +
                escapeHtml(tr("recap_qty_plus", "Ajouter un « {name} »", p)) + '"' +
                (recapBusy || line.qty >= MAX_QTY ? " disabled" : "") + '>' +
                '<i aria-hidden="true" class="bi bi-plus-lg"></i></button>' +
            '</div>' +
            '<button type="button" class="btn btn-outline-danger mf-recap-remove" data-recap-action="remove"' +
              ' data-item-id="' + escapeHtml(line.id) + '" aria-label="' +
              escapeHtml(tr("recap_remove_label", "Retirer « {name} » du panier", p)) + '"' + disabled + '>' +
              '<i aria-hidden="true" class="bi bi-trash3 me-1"></i>' +
              escapeHtml(tr("recap_remove", "Retirer")) + '</button>' +
          '</div>' +
          '</li>';
      });
      html += '</ul><div class="d-flex justify-content-between fw-bold fs-5">' +
        '<span>' + totalLabel + '</span>' +
        '<span class="mf-recap-total">' + formatNumber(cart.total) + ' ' + currency + '</span></div>';

      var upsell = computeUpsellSuggestions(cart.ids);
      if (upsell.length > 0) {
        var upsellTitle = translateKey("upsell_title") || "Vous pourriez aussi aimer";
        var addLabel = translateKey("upsell_add_btn") || "Ajouter";
        html += '<div class="mf-upsell-section">' +
          '<div class="mf-upsell-title"><i aria-hidden="true" class="bi bi-stars"></i>' + upsellTitle + '</div>';
        upsell.forEach(function (sug) {
          html += '<div class="mf-upsell-item">' +
            '<span><span class="mf-upsell-name">' + escapeHtml(sug.name) + '</span>' +
            '<span class="mf-upsell-price">' + formatNumber(sug.price) + ' ' + currency + '</span></span>' +
            '<button type="button" class="mf-upsell-add-btn" data-suggest-id="' + escapeHtml(sug.id) + '">' +
            '<i aria-hidden="true" class="bi bi-plus-lg me-1"></i>' + addLabel + '</button>' +
            '</div>';
        });
        html += '</div>';
      }

      recapBody.innerHTML = html;
    }

    // Après un nouveau rendu, le focus clavier revient sur le même bouton ; si le plat a disparu,
    // sur la ligne suivante (ou précédente), sinon sur « Retour au menu ».
    function restoreRecapFocus(action, itemId, index) {
      var same = recapBody.querySelector('[data-recap-action="' + action + '"][data-item-id="' + itemId + '"]');
      if (same && !same.disabled) { same.focus(); return; }
      var line = recapBody.querySelector('.mf-recap-line[data-item-id="' + itemId + '"]');
      if (line) {
        var other = line.querySelector('[data-recap-action="minus"]');
        if (other) { other.focus(); return; }
      }
      var lines = recapBody.querySelectorAll(".mf-recap-line");
      if (lines.length) {
        var next = lines[Math.max(0, Math.min(index, lines.length - 1))].querySelector('[data-recap-action="remove"]');
        if (next) { next.focus(); return; }
      }
      var back = recapBody.querySelector(".mf-recap-back");
      if (back) back.focus();
    }

    if (recapBody) {
      recapBody.addEventListener("click", function (e) {
        var actionBtn = e.target.closest("[data-recap-action]");
        if (actionBtn) {
          if (recapBusy) return;
          var itemId = parseInt(actionBtn.dataset.itemId, 10);
          if (isNaN(itemId)) return;
          var action = actionBtn.dataset.recapAction;
          var lineEls = Array.prototype.slice.call(recapBody.querySelectorAll(".mf-recap-line"));
          var index = lineEls.indexOf(actionBtn.closest(".mf-recap-line"));
          var line = readCart().lines.filter(function (l) { return l.id === itemId; })[0];
          var qty = getItemQty(itemId);
          if (action === "plus") setItemQty(itemId, qty + 1);
          else if (action === "minus") setItemQty(itemId, qty - 1);
          else if (action === "remove") setItemQty(itemId, 0);
          renderRecap();
          var cart = readCart();
          var newQty = getItemQty(itemId);
          var name = line ? line.name : "";
          var total = formatNumber(cart.total) + " " + currency;
          if (cart.count === 0) announceRecap(tr("recap_empty", "Votre panier est vide."));
          else if (newQty === 0) announceRecap(tr("recap_live_removed", "« {name} » retiré du panier. Total : {total}",
                                                  { name: name, total: total }));
          else announceRecap(tr("recap_live_qty", "{name} : {qty}. Total : {total}",
                                { name: name, qty: newQty, total: total }));
          restoreRecapFocus(action, itemId, index);
          return;
        }
        var btn = e.target.closest(".mf-upsell-add-btn");
        if (!btn) return;
        var suggestId = parseInt(btn.dataset.suggestId, 10);
        incrementItemQty(suggestId);
        renderRecap();
      });
    }

    /* --------------------------------------------------------------
       Envoi de la commande.
       - QR code d'une table : récapitulatif -> « Confirmer l'envoi ».
       - Lien général (à emporter) : récapitulatif -> « Continuer » ->
         fenêtre « À emporter » (takeaway.js) -> « Confirmer la commande ».
       - Ajout à une commande existante : toujours directement.
       -------------------------------------------------------------- */
    function isTakeawayFlow() {
      return !addModeOrderId && !!(window.MFTakeaway && window.MFTakeaway.active);
    }

    function recapConfirmText() {
      return isTakeawayFlow()
        ? (translateKey("cart_continue") || "Continuer")
        : (translateKey("cart_submit_confirm") || "Confirmer l'envoi");
    }

    function setRecapBusy(busy) {
      var labelEl = recapConfirmBtn.querySelector(".confirm-label");
      var spinnerEl = recapConfirmBtn.querySelector(".spinner-border");
      recapBusy = busy;
      recapConfirmBtn.disabled = busy || readCart().count === 0;
      if (recapBody) {
        recapBody.querySelectorAll("[data-recap-action]").forEach(function (b) {
          b.disabled = busy || (b.dataset.recapAction === "plus" &&
                                getItemQty(parseInt(b.dataset.itemId, 10)) >= MAX_QTY);
        });
      }
      if (labelEl) labelEl.textContent = busy ? (translateKey("cart_sending") || "Envoi…") : recapConfirmText();
      if (spinnerEl) spinnerEl.classList.toggle("d-none", !busy);
    }

    // REV-02 : jeton d'envoi du panier, gardé jusqu'au succès. Si la réponse se perd (réseau mobile)
    // et que le client renvoie LE MÊME panier, le serveur reconnaît le jeton et renvoie la commande
    // déjà créée. Si le panier a changé entre-temps (récapitulatif ou menu), c'est une autre
    // commande : nouveau jeton.
    var orderClientToken = null;
    var orderClientTokenSig = null;
    function newClientToken() {
      var bytes = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(bytes);
      return Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    }

    // Envoie la commande. Renvoie une promesse { ok, error, handled }.
    // Dans le parcours « à emporter », les erreurs sont affichées dans la fenêtre.
    function sendOrder() {
      var takeaway = isTakeawayFlow();
      var targetUrl = addModeOrderId
        ? "/m/" + slug + "/commande/" + addModeOrderId + "/ajouter"
        : form.action;
      var body = new FormData(form);
      if (!addModeOrderId) {
        var sig = readCart().sig;
        if (!orderClientToken || orderClientTokenSig !== sig) {
          orderClientToken = newClientToken();
          orderClientTokenSig = sig;
        }
        body.set("client_token", orderClientToken);
      }

      return fetch(targetUrl, {
        method: "POST",
        headers: { "X-Requested-With": "fetch" },
        body: body
      })
        .then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
        .then(function (res) {
          var data = res.data || {};
          if (!data.ok && window.turnstile) {            // audit MF-18 : nouveau jeton pour le prochain essai
            try { window.turnstile.reset(); } catch (e) {}
          }
          if (!data.ok) {
            if (data.locked) {
              showToast(errorText(data), true);
              exitAddMode();
              refreshMyOrders();
              return { ok: false, handled: true, error: errorText(data) };
            }
            var message = errorText(data, "err_generic", "Une erreur est survenue.");
            if (!takeaway) showToast(message, true);
            return { ok: false, error: message };
          }

          if (addModeOrderId) {
            showToast(tr("toast_items_added", "Plats ajoutés à la commande #{id}.", { id: data.id }), false);
            exitAddMode();
          } else {
            orderClientToken = null;                     // panier suivant = nouveau jeton
            orderClientTokenSig = null;
            addStoredId(data.id);
            resetCart();
            if (takeaway && data.detail_url) {
              window.location.href = data.detail_url;
              return { ok: true };
            }
            showToast(tr("toast_order_sent", "Commande envoyée ! Suivez-la dans « Mes commandes »."), false);
          }

          refreshMyOrders();
          var offcanvasEl = document.getElementById("my-orders-offcanvas");
          if (offcanvasEl && typeof bootstrap !== "undefined") {
            bootstrap.Offcanvas.getOrCreateInstance(offcanvasEl).show();
          }
          return { ok: true };
        })
        .catch(function () {
          var message = tr("err_network_order", "Impossible d'envoyer la commande. Vérifiez votre connexion.");
          if (!takeaway) showToast(message, true);
          return { ok: false, error: message };
        });
    }

    if (submitBtn && recapModal) {
      submitBtn.addEventListener("click", function (e) {
        e.preventDefault();
        var cart = updateCartUI();
        if (cart.count === 0) return;
        renderRecap();
        setRecapBusy(false);
        recapModal.show();
      });

      recapConfirmBtn.addEventListener("click", function () {
        if (readCart().count === 0) return;            // panier vidé depuis le récapitulatif
        if (isTakeawayFlow()) {
          var cart = readCart();
          var summary = cart.count + " " + cartArticleLabel(cart.count) + " · " +
                        formatNumber(cart.total) + " " + currency;
          recapModalEl.addEventListener("hidden.bs.modal", function () {
            window.MFTakeaway.open(sendOrder, summary);
          }, { once: true });
          recapModal.hide();
          return;
        }
        setRecapBusy(true);
        sendOrder().then(function (res) {
          setRecapBusy(false);
          if (res.ok || res.handled) recapModal.hide();
        });
      });
    }

    function statusLabel(status) {
      return translateKey("status_" + status) || status;
    }

    function cancelOrder(orderId, onDone) {
      fetch("/m/" + slug + "/commande/" + orderId + "/annuler-client", {
        method: "POST",
        headers: { "X-Requested-With": "fetch" }
      })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.ok) {
            showToast(translateKey("cancel_order_success") || "Commande annulée.", false);
          } else if (data.locked) {
            showToast(translateKey("cancel_order_locked") || "Trop tard : cette commande est déjà en préparation.", true);
          } else {
            showToast(errorText(data, "err_cancel_failed", "Impossible d'annuler cette commande."), true);
          }
          refreshMyOrders();
          if (onDone) onDone();
        })
        .catch(function () {
          showToast(tr("err_cancel_network", "Impossible d'annuler la commande. Vérifiez votre connexion."), true);
          if (onDone) onDone();
        });
    }

    function renderMyOrder(order) {
      var itemsHtml = order.items.map(function (it) {
        return "<li>" + escapeHtml(it.quantity) + " × " + escapeHtml(it.name) + "</li>";
      }).join("");
      var noteHtml = order.notes ? '<p class="text-secondary small mb-2">📝 ' + escapeHtml(order.notes) + "</p>" : "";
      var detailUrl = "/m/" + encodeURIComponent(slug) + "/commande/" + encodeURIComponent(order.id);

      var actionsHtml = "";
      if (order.editable) {
        actionsHtml =
          '<div class="mf-myorder-actions">' +
            '<button type="button" class="btn btn-outline-secondary btn-sm mf-myorder-addbtn mf-addto-btn" ' +
            'data-order-id="' + escapeHtml(order.id) + '" data-table-label="' + escapeHtml(order.table_label || "") + '">' +
            '<i aria-hidden="true" class="bi bi-plus-lg me-1"></i>' + (translateKey("add_dishes_btn") || "Ajouter des plats") + '</button>' +
            '<button type="button" class="btn btn-outline-danger btn-sm mf-myorder-cancelbtn mf-cancel-order-trigger" ' +
            'data-order-id="' + order.id + '">' +
            '<i aria-hidden="true" class="bi bi-x-circle me-1"></i>' + (translateKey("cancel_order_btn") || "Annuler la commande") + '</button>' +
          '</div>';
      }

      return (
        '<div class="card mf-myorder-card" data-order-id="' + order.id + '">' +
          '<div class="card-body">' +
            '<div class="d-flex justify-content-between align-items-start mb-2">' +
              '<span class="badge mf-status-badge mf-status-' + escapeHtml(order.status) + '">' + escapeHtml(statusLabel(order.status)) + '</span>' +
              (order.reference
                ? '<span class="small text-secondary mf-myorder-ref">' + escapeHtml(order.reference.slice(0, -3)) +
                  '<strong>' + escapeHtml(order.reference.slice(-3)) + '</strong></span>'
                : '<span class="small text-secondary">#' + order.id + '</span>') +
            '</div>' +
            '<ul class="mf-myorder-items">' + itemsHtml + '</ul>' +
            noteHtml +
            '<div class="d-flex justify-content-between align-items-center mb-2">' +
              '<span class="mf-myorder-total">' + formatNumber(order.total) + ' ' + currency + '</span>' +
              '<a href="' + detailUrl + '" class="small">' + (translateKey("order_detail_link") || "Détail complet →") + '</a>' +
            '</div>' +
            actionsHtml +
          '</div>' +
        '</div>'
      );
    }

    function updateBadge(activeCount) {
      if (!myOrdersBadge) return;
      if (activeCount > 0) {
        myOrdersBadge.textContent = activeCount;
        myOrdersBadge.classList.remove("d-none");
      } else {
        myOrdersBadge.classList.add("d-none");
      }
    }

    // ------------------------------------------------------------------------------------------------
    // Panneau « Mes commandes » : synchronisé carte par carte (audit « panneau instable »).
    // Avant : tout le panneau était reconstruit toutes les 6 s (innerHTML), même sans changement : les boutons
    // clignotaient et un appui en cours était perdu. Maintenant : une carte inchangée n'est jamais touchée.
    // ------------------------------------------------------------------------------------------------
    var renderedById = {};            // numéro de commande -> dernier HTML construit pour sa carte
    var refreshSeq = 0, appliedSeq = 0;

    function htmlToElement(html) {
      var tpl = document.createElement("template");
      tpl.innerHTML = html.trim();
      return tpl.content.firstElementChild;
    }

    // Garde le bouton « Modifier la commande » (ajouté par order_edit.js, avec son action) quand une carte est remplacée.
    function carryEditButton(oldCard, newCard) {
      var btn = oldCard.querySelector(".mf-myorder-editbtn");
      var actions = newCard.querySelector(".mf-myorder-actions");
      var cancel = newCard.querySelector(".mf-cancel-order-trigger");
      if (btn && actions && cancel && !newCard.querySelector(".mf-myorder-editbtn")) {
        actions.insertBefore(btn, cancel);
      }
    }

    function syncMyOrders(orders) {
      var wanted = orders.slice().reverse();            // même ordre qu'avant : la plus récente en haut
      var existing = {};
      Array.prototype.forEach.call(myOrdersList.children, function (card) {
        existing[card.getAttribute("data-order-id")] = card;
      });
      var seen = {};
      wanted.forEach(function (order, index) {
        var key = String(order.id);
        seen[key] = true;
        var html = renderMyOrder(order);
        var card = existing[key];
        if (!card || renderedById[key] !== html) {      // nouvelle carte, ou contenu réellement modifié
          var fresh = htmlToElement(html);
          if (card) {
            carryEditButton(card, fresh);
            myOrdersList.replaceChild(fresh, card);
          }
          renderedById[key] = html;
          card = fresh;
        }
        var current = myOrdersList.children[index];
        if (current !== card) myOrdersList.insertBefore(card, current || null);
      });
      Object.keys(existing).forEach(function (key) {   // commandes qui ne sont plus à afficher
        if (!seen[key]) {
          myOrdersList.removeChild(existing[key]);
          delete renderedById[key];
        }
      });
      // Le bouton « Modifier la commande » apparaît dans la même image que la carte (pas 50 ms plus tard).
      if (typeof window.MFOrderEditScan === "function") window.MFOrderEditScan();
    }

    function refreshMyOrders() {
      if (!myOrdersList) return;
      var ids = getStoredIds();
      if (ids.length === 0) {
        if (myOrdersEmpty) myOrdersEmpty.style.display = "";
        updateBadge(0);
        return;
      }
      // Premier chargement : forme grise au lieu du message « pas encore de commande » (faux pendant l'attente).
      // La carte squelette n'a pas de data-order-id : syncMyOrders la retire d'elle-même à la première réponse.
      if (appliedSeq === 0 && myOrdersList.children.length === 0) {
        if (myOrdersEmpty) myOrdersEmpty.style.display = "none";
        var skel = document.createElement("div");
        skel.className = "mf-skel-card";
        skel.setAttribute("aria-hidden", "true");
        skel.innerHTML = '<span class="mf-skel-line mf-skel-line--title"></span><span class="mf-skel-line"></span>' +
                         '<span class="mf-skel-line mf-skel-line--short"></span><span class="mf-skel-line mf-skel-line--btn"></span>';
        myOrdersList.appendChild(skel);
      }
      var mySeq = ++refreshSeq;
      fetch("/m/" + slug + "/commandes/etats.json?ids=" + ids.join(","), { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (mySeq < appliedSeq) return;               // réponse plus ancienne que celle déjà affichée : ignorée
          appliedSeq = mySeq;
          myOrdersList.querySelectorAll(".mf-skel-card").forEach(function (s) { s.remove(); });
          var orders = data.orders || [];
          if (orders.length === 0) {
            if (myOrdersEmpty) myOrdersEmpty.style.display = "";
            syncMyOrders([]);
            updateBadge(0);
            return;
          }
          if (myOrdersEmpty) myOrdersEmpty.style.display = "none";
          syncMyOrders(orders);

          var activeCount = orders.filter(function (o) {
            return o.status !== "servie" && o.status !== "annulee";
          }).length;
          updateBadge(activeCount);
        })
        .catch(function () {});
    }

    if (myOrdersList) {
      myOrdersList.addEventListener("click", function (e) {
        var addBtn = e.target.closest(".mf-addto-btn");
        if (addBtn) {
          enterAddMode(parseInt(addBtn.dataset.orderId, 10), addBtn.dataset.tableLabel);
          return;
        }
        var cancelBtn = e.target.closest(".mf-cancel-order-trigger");
        if (cancelBtn && requestCancelConfirmation) {
          var orderId = parseInt(cancelBtn.dataset.orderId, 10);
          requestCancelConfirmation(function (finish) {
            cancelOrder(orderId, finish);
          });
        }
      });
    }

    updateCartUI();
    refreshMyOrders();
    setInterval(function () { if (!document.hidden) refreshMyOrders(); }, 6000);      // rien à faire onglet caché
    document.addEventListener("visibilitychange", function () { if (!document.hidden) refreshMyOrders(); });
  }

  function initCategoryNav() {
    var navLinks = document.querySelectorAll(".mf-nav-pills .nav-link");
    if (!navLinks.length) return;
    var sections = Array.prototype.map.call(navLinks, function (link) {
      return document.querySelector(link.getAttribute("href"));
    });

    function onScroll() {
      var scrollPos = window.scrollY + 120;
      var activeIndex = 0;
      sections.forEach(function (sec, i) {
        if (sec && sec.offsetTop <= scrollPos) activeIndex = i;
      });
      navLinks.forEach(function (link, i) {
        link.classList.toggle("active", i === activeIndex);
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function initOrderStatusPolling(requestCancelConfirmation) {
    var root = document.getElementById("order-status-root");
    if (!root) return;
    var pollUrl = root.dataset.pollUrl;
    var cancelUrl = root.dataset.cancelUrl;
    var stepOrder = ["nouvelle", "en_preparation", "prete", "servie"];
    var badge = document.getElementById("status-badge");
    var steps = document.querySelectorAll("#status-steps .mf-step");
    var readyBanner = document.getElementById("ready-banner");
    var liveRegion = document.getElementById("status-live");
    var cancelBtn = document.getElementById("cancel-order-btn");
    var stepsList = document.getElementById("status-steps");
    var prepEstimate = document.getElementById("prep-estimate");
    var autoNote = document.getElementById("autoupdate-note");
    var reviewCard = document.getElementById("review-card");

    function hide(el) { if (el) el.classList.add("d-none"); }

    // La page suit la commande sans jamais se recharger : chaque statut montre ou cache ce qui le concerne.
    function applyStatus(status, label, changed) {
      var translated = (window.MFTranslate && window.MFTranslate("status_" + status)) || label;
      badge.textContent = translated;
      badge.setAttribute("data-i18n", "status_" + status);
      badge.className = "mf-status-badge badge mf-status-" + status;
      // Étapes : celles déjà franchies sont « faites », l'étape en cours est mise en avant.
      // « Servie » est la dernière : toutes les étapes sont alors faites.
      var idx = stepOrder.indexOf(status);
      var finished = idx === stepOrder.length - 1;
      steps.forEach(function (el, i) {
        var current = i === idx && !finished;
        el.classList.toggle("is-done", i < idx || (finished && i <= idx));
        el.classList.toggle("is-current", current);
        if (current) el.setAttribute("aria-current", "step"); else el.removeAttribute("aria-current");
      });
      if (readyBanner) readyBanner.classList.toggle("d-none", status !== "prete");
      if (status !== "nouvelle") hide(cancelBtn);              // annulation possible seulement avant la préparation
      if (status === "servie" || status === "annulee") { hide(prepEstimate); hide(autoNote); }
      if (status === "annulee") { hide(stepsList); hide(reviewCard); }
      if (status === "servie" && reviewCard && reviewCard.classList.contains("d-none")) {
        reviewCard.classList.remove("d-none");
        reviewCard.classList.add("mf-animate-in");
        if (changed) setTimeout(function () { reviewCard.scrollIntoView({ behavior: "smooth", block: "center" }); }, 400);
      }
      if (changed) {
        if (liveRegion) liveRegion.textContent = translated;
        if (status === "prete") {
          if (readyBanner) readyBanner.scrollIntoView({ behavior: "smooth", block: "center" });
          if (navigator.vibrate) { try { navigator.vibrate([120, 60, 120]); } catch (e) {} }
        }
      }
    }

    if (cancelBtn && cancelUrl && requestCancelConfirmation) {
      cancelBtn.addEventListener("click", function () {
        requestCancelConfirmation(function (finish) {
          fetch(cancelUrl, { method: "POST", headers: { "X-Requested-With": "fetch" } })
            .then(function (r) { return r.json(); })
            .then(function (data) {
              finish();
              if (data.ok) {
                showToast(translateKey("cancel_order_success") || "Commande annulée.", false);
                setStatus("annulee", "Annulée");
              } else if (data.locked) {
                showToast(translateKey("cancel_order_locked") || "Trop tard : cette commande est déjà en préparation.", true);
                poll();                                         // affiche aussitôt le vrai statut
              } else {
                showToast(errorText(data, "err_cancel_failed", "Impossible d'annuler cette commande."), true);
              }
            })
            .catch(function () {
              finish();
              showToast(tr("err_cancel_network", "Impossible d'annuler la commande. Vérifiez votre connexion."), true);
            });
        });
      });
    }

    var currentStatus = root.dataset.status;
    var interval = null;
    function isFinal(status) { return status === "servie" || status === "annulee"; }

    function setStatus(status, label) {
      if (status === currentStatus) return;
      currentStatus = status;
      applyStatus(status, label, true);
      badge.classList.remove("mf-pulse");
      void badge.offsetWidth;                                   // relance l'animation
      badge.classList.add("mf-pulse");
      if (isFinal(status) && interval) { clearInterval(interval); interval = null; }
    }

    function poll() {
      return fetch(pollUrl, { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (data) { if (data && data.status) setStatus(data.status, data.status_label); })
        .catch(function () {});
    }

    applyStatus(currentStatus, root.dataset.statusLabel);
    if (isFinal(currentStatus)) return;
    interval = setInterval(function () { if (!document.hidden) poll(); }, 5000);
    // Retour sur l'onglet (téléphone en veille, autre appli) : mise à jour immédiate.
    document.addEventListener("visibilitychange", function () { if (!document.hidden && !isFinal(currentStatus)) poll(); });
  }

  function initReviewForm() {
    var card = document.getElementById("review-card");
    if (!card) return;
    var submitUrl = card.dataset.submitUrl;
    var submitBtn = document.getElementById("review-submit-btn");
    var commentEl = document.getElementById("review-comment");

    card.querySelectorAll(".mf-star-picker").forEach(function (picker) {
      var hiddenInput = picker.querySelector("input[type=hidden]");
      var stars = Array.prototype.slice.call(picker.querySelectorAll(".mf-star"));

      function setRating(value) {
        hiddenInput.value = value;
        stars.forEach(function (star) {
          var starValue = parseInt(star.dataset.value, 10);
          star.classList.toggle("bi-star-fill", starValue <= value);
          star.classList.toggle("bi-star", starValue > value);
          star.classList.toggle("mf-star-filled", starValue <= value);
        });
      }

      stars.forEach(function (star) {
        star.addEventListener("click", function () {
          setRating(parseInt(star.dataset.value, 10));
        });
      });
    });

    if (submitBtn) {
      submitBtn.addEventListener("click", function () {
        var formData = new FormData();
        card.querySelectorAll(".mf-star-picker input[type=hidden]").forEach(function (input) {
          formData.append(input.name, input.value);
        });
        if (commentEl) formData.append("comment", commentEl.value);

        submitBtn.disabled = true;
        fetch(submitUrl, { method: "POST", body: formData })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (data.ok) {
              var thanksText = (window.MFTranslate && window.MFTranslate("review_thanks")) || "Merci pour votre avis !";
              card.innerHTML = '<div class="card-body p-4 text-center" style="color: var(--mf-accent-dark);">' +
                '<i aria-hidden="true" class="bi bi-check-circle-fill me-2"></i>' + thanksText + '</div>';
            } else {
              submitBtn.disabled = false;
              showToast(errorText(data, "err_review_failed", "Impossible d'enregistrer votre avis."), true);
            }
          })
          .catch(function () {
            submitBtn.disabled = false;
            showToast(tr("err_review_network", "Impossible d'enregistrer votre avis. Vérifiez votre connexion."), true);
          });
      });
    }
  }

  function initSortable() {
    if (typeof Sortable === "undefined") return;

    var catList = document.getElementById("categories-list");
    if (catList) {
      Sortable.create(catList, {
        handle: ".mf-drag-handle",
        animation: 180,
        onEnd: function () {
          var order = Array.prototype.map.call(
            catList.querySelectorAll(".mf-category-block"),
            function (el) { return el.dataset.id; }
          );
          fetch(catList.dataset.reorderUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ order: order })
          });
        }
      });
    }

    document.querySelectorAll(".mf-items-tbody").forEach(function (tbody) {
      Sortable.create(tbody, {
        handle: ".mf-drag-handle",
        animation: 180,
        onEnd: function () {
          var order = Array.prototype.map.call(
            tbody.querySelectorAll("tr"),
            function (el) { return el.dataset.id; }
          );
          fetch(tbody.dataset.reorderUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ order: order, category_id: tbody.dataset.categoryId })
          });
        }
      });
    });
  }

  var kanbanRefreshFn = null;

  function initKitchenPolling() {
    var root = document.getElementById("kanban-root");
    if (!root) return;
    var feedUrl = root.dataset.feedUrl;
    var currency = root.dataset.currency || "";
    var knownIds = new Set(
      Array.prototype.map.call(root.querySelectorAll("[data-order-id]"),
        function (el) { return el.dataset.orderId; })
    );

    var columnLabels = {
      nouvelle: { next: "Marquer en préparation" },
      en_preparation: { next: "Marquer prête" },
      prete: { next: "Marquer servie" }
    };

    function renderCard(order, nextLabel, isNew) {
      var itemsHtml = order.items.map(function (it) {
        return "<li>" + escapeHtml(it.quantity) + " × " + escapeHtml(it.name) + "</li>";
      }).join("");
      var noteHtml = order.notes ? '<p class="mf-order-note mb-2">📝 ' + escapeHtml(order.notes) + "</p>" : "";
      return (
        '<div class="card mf-order-card-k mb-2 ' + (isNew ? "mf-animate-in mf-pulse" : "") + '" data-order-id="' + order.id + '">' +
          '<div class="card-body p-3">' +
            '<div class="d-flex justify-content-between align-items-center mb-2">' +
              '<strong>' + escapeHtml(order.table_label) + '</strong>' +
              '<span class="mf-elapsed">' + order.elapsed_minutes + ' min</span>' +
            '</div>' +
            '<ul class="mb-2 ps-3 small">' + itemsHtml + '</ul>' +
            noteHtml +
            '<p class="fw-bold mb-2" style="color: var(--mf-accent-dark);">' +
              order.total.toLocaleString("fr-FR") + ' ' + currency +
            '</p>' +
            '<div class="d-flex gap-2">' +
              '<button class="btn btn-outline-secondary btn-sm flex-grow-1 mf-advance-btn" data-order-id="' + order.id + '">' + nextLabel + '</button>' +
              '<button class="btn btn-outline-danger btn-sm mf-cancel-btn" aria-label="Annuler la commande" data-order-id="' + order.id + '"><i aria-hidden="true" class="bi bi-x-lg"></i></button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    function attachActions(container) {
      container.querySelectorAll(".mf-advance-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          fetch("/admin/commandes/" + btn.dataset.orderId + "/avancer", {
            method: "POST", headers: { "X-Requested-With": "fetch" }
          }).then(refresh).catch(function () {
            showToast("Action impossible pour le moment. Vérifiez la connexion et réessayez.", true);
          });
        });
      });
      container.querySelectorAll(".mf-cancel-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          fetch("/admin/commandes/" + btn.dataset.orderId + "/annuler", {
            method: "POST", headers: { "X-Requested-With": "fetch" }
          }).then(refresh).catch(function () {
            showToast("Action impossible pour le moment. Vérifiez la connexion et réessayez.", true);
          });
        });
      });
    }

    function refresh() {
      fetch(feedUrl).then(function (r) { return r.json(); }).then(function (data) {
        ["nouvelle", "en_preparation", "prete"].forEach(function (status) {
          var col = document.getElementById("col-" + status);
          if (!col) return;
          var orders = data.orders.filter(function (o) { return o.status === status; });
          var countEl = document.getElementById("count-" + status);
          if (countEl) countEl.textContent = orders.length;

          if (orders.length === 0) {
            col.innerHTML = '<p class="text-muted small">Aucune commande.</p>';
            return;
          }
          col.innerHTML = orders.map(function (o) {
            var isNew = !knownIds.has(String(o.id));
            return renderCard(o, columnLabels[status].next, isNew);
          }).join("");
        });

        knownIds = new Set(data.orders.map(function (o) { return String(o.id); }));
        attachActions(root);
      }).catch(function () {});
    }

    function refreshWithCancelAnimation(orderId) {
      var card = root.querySelector('[data-order-id="' + orderId + '"]');
      if (card) {
        card.classList.add("mf-cancelling");
        setTimeout(refresh, 380);
      } else {
        refresh();
      }
    }

    attachActions(root);
    refresh();
    setInterval(refresh, 20000);

    kanbanRefreshFn = refresh;
    window.MFKanbanRefreshWithCancelAnimation = refreshWithCancelAnimation;
  }

  function initCopyButtons() {
    document.querySelectorAll(".mf-copy-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var text = btn.dataset.copyText;
        if (!text) return;
        navigator.clipboard.writeText(text).then(function () {
          var original = btn.innerHTML;
          var copiedLabel = (document.documentElement.lang === "en") ? "Copied" : "Copié";
          btn.setAttribute("aria-live", "polite");
          btn.innerHTML = '<i aria-hidden="true" class="bi bi-check-lg"></i> ' + copiedLabel;
          setTimeout(function () { btn.innerHTML = original; }, 1500);
        });
      });
    });
  }

  function initPaymentModal() {
    var modalEl = document.getElementById("payment-modal");
    if (!modalEl) return;
    var form = document.getElementById("payment-modal-form");
    var nameEl = document.getElementById("payment-modal-restaurant-name");

    modalEl.addEventListener("show.bs.modal", function (event) {
      var btn = event.relatedTarget;
      if (!btn) return;
      form.action = btn.dataset.actionUrl;
      nameEl.textContent = btn.dataset.restaurantName;
    });
  }

    /* ------------------------------------------------------------------
     SURVEILLANCE DES COMMANDES sur toutes les pages du back-office (hors
     page Commandes, qui a son propre temps réel SSE). Interroge un point
     de contrôle léger toutes les 8 s (30 s si l'onglet est en arrière-
     plan) et, à chaque nouvelle commande : son + notification + mise à
     jour du badge et du bandeau, sans recharger la page.
     ------------------------------------------------------------------ */
  function escapeHtml(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function initGlobalOrderWatcher() {
    var el = document.getElementById("mf-order-watcher");
    if (!el) return;

    var url = el.dataset.url;
    var badge = document.getElementById("nav-orders-badge");
    var banner = document.getElementById("mf-orders-banner");
    var bannerText = document.getElementById("mf-orders-banner-text");
    var timer = null;

    // Repère « dernière commande vue », UN PAR RESTAURANT : sinon, après un changement de
    // restaurant, le numéro retenu pour l'autre restaurant fait annoncer une fausse commande.
    function storageKey(restaurantId) { return "mf_last_order_id:" + restaurantId; }
    function readLast(restaurantId) {
      try {
        var v = parseInt(sessionStorage.getItem(storageKey(restaurantId)), 10);
        return isNaN(v) ? null : v;
      } catch (e) { return null; }
    }

    function render(count) {
      if (badge) {
        badge.textContent = count;
        badge.classList.toggle("d-none", count === 0);
      }
      if (banner && bannerText) {
        bannerText.textContent = "Vous avez " + count + " commande" + (count > 1 ? "s" : "") + " en cours.";
        banner.classList.toggle("d-none", count === 0);
      }
    }

    function poll() {
      fetch(url, { cache: "no-store", headers: { "X-Requested-With": "fetch" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data) return;
          render(data.count);

          var rid = data.restaurant_id;
          var lastId = readLast(rid);                // null = premier passage sur ce restaurant : on note sans annoncer
          if (lastId !== null && data.latest_id > lastId) {
            // Pas de son ici : la sonnerie ne joue que sur la page Commandes (orders_board.js / temps réel).
            showToast(
              "\uD83C\uDD95 Nouvelle commande · " + (data.latest_table || ""),
              false,
              { href: "/admin/commandes", label: "Voir" }
            );
            if (badge) {
              badge.classList.remove("mf-pop");
              void badge.offsetWidth;
              badge.classList.add("mf-pop");
            }
          }

          try { sessionStorage.setItem(storageKey(rid), String(data.latest_id)); } catch (e) {}
        })
        .catch(function () { /* réseau indisponible : on réessaiera */ });
    }

    function schedule() {
      clearInterval(timer);
      timer = setInterval(poll, document.hidden ? 30000 : 8000);
    }

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) poll();
      schedule();
    });

    poll();
    schedule();
  }

  function initThemeLiveSync() {
    /* Temps réel de la page Commandes (audit MF-02) : requêtes courtes toutes les
       4 s (10 s en arrière-plan) au lieu d'un flux SSE qui bloquait un thread du
       serveur. Mêmes sons, mêmes notifications, même indicateur « En direct ». */
    var el = document.getElementById("theme-sync-root");
    if (!el || !el.dataset.eventsUrl) return;

    var eventsUrl = el.dataset.eventsUrl;
    var liveIndicator = document.getElementById("live-indicator");
    var cursor = null;
    var busy = false;
    var timer = null;
    var failures = 0;

    function setLiveStatus(isLive) {
      if (!liveIndicator) return;
      liveIndicator.classList.toggle("mf-live-off", !isLive);
      liveIndicator.textContent = "";
      var dot = document.createElement("span");
      dot.className = "mf-live-dot";
      liveIndicator.appendChild(dot);
      liveIndicator.appendChild(document.createTextNode(isLive ? " En direct" : " Reconnexion…"));
    }

    function handle(payload) {
      if (!payload || typeof payload.type !== "string") return;
      if (payload.type === "theme_changed") {
        applyThemeVars(payload.data);
        showToast("\uD83C\uDFA8 Le thème a été mis à jour.", false);
        return;
      }
      var tableInfo = (payload.data && payload.data.table_label) ? " · " + payload.data.table_label : "";
      if (payload.type === "new_order") {
        playNotificationSound();
        showToast("\uD83C\uDD95 Nouvelle commande reçue" + tableInfo + " !", false);
        if (kanbanRefreshFn) kanbanRefreshFn();
      } else if (payload.type === "order_updated") {
        playNotificationSound("updated");
        showToast("✏️ Une commande a été mise à jour" + tableInfo + ".", false);
        if (kanbanRefreshFn) kanbanRefreshFn();
      } else if (payload.type === "order_cancelled") {
        playNotificationSound("cancelled");
        showToast("\uD83D\uDEAB Commande annulée par le client" + tableInfo + ".", false);
        var orderId = payload.data && payload.data.id;
        if (orderId && window.MFKanbanRefreshWithCancelAnimation) {
          window.MFKanbanRefreshWithCancelAnimation(orderId);
        } else if (kanbanRefreshFn) {
          kanbanRefreshFn();
        }
      } else if (kanbanRefreshFn) {
        kanbanRefreshFn();
      }
    }

    function poll() {
      if (busy) return;
      busy = true;
      var url = eventsUrl + (cursor === null ? "" : "?depuis=" + encodeURIComponent(cursor));
      fetch(url, { cache: "no-store", headers: { "X-Requested-With": "fetch" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (data) {
          failures = 0;
          setLiveStatus(true);
          var firstCall = cursor === null;
          if (!firstCall && Array.isArray(data.events)) data.events.forEach(handle);
          if (typeof data.cursor === "number") cursor = data.cursor;
        })
        .catch(function () {
          failures += 1;
          if (failures >= 2) setLiveStatus(false);
        })
        .then(function () { busy = false; });
    }

    function schedule() {
      clearInterval(timer);
      timer = setInterval(poll, document.hidden ? 10000 : 4000);
    }

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) poll();
      schedule();
    });

    poll();
    schedule();
  }

  document.addEventListener("DOMContentLoaded", function () {
    var requestCancelConfirmation = initCancelOrderModal();

    initI18n();
    initToasts();
    initConfirmModal();
    initRestaurantSwitcherModal();
    initOrderCartAndMyOrders(requestCancelConfirmation);
    initCategoryNav();
    initOrderStatusPolling(requestCancelConfirmation);
    initReviewForm();
    initSortable();
    initKitchenPolling();
    initCopyButtons();
    initPaymentModal();
    initGlobalOrderWatcher();
    initThemeLiveSync();
  });
})();





