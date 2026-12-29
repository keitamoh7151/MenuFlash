/* ==========================================================================
   MenuFlash Mini — écran des commandes (cuisine) et historique.

   - Tableau en direct (mise à jour toutes les 4 s, et instantanément grâce
     au temps réel déjà présent dans app.js : son + notification).
   - Temps d'attente coloré, notes du client bien visibles, table en grand.
   - Annulation avec confirmation (plus d'annulation par erreur).
   - Bouton « Activer le son » : les navigateurs bloquent le son tant qu'on
     n'a pas touché la page.
   - Mode cuisine : plein écran, texte agrandi, écran toujours allumé.
   - Sur téléphone : onglets Nouvelles / En préparation / Prêtes.
   - Historique : plus récentes en premier, heure, filtres, pages de 30,
     « Remettre en Prête » pendant 30 min après un service par erreur.

   Tout le contenu est inséré par textContent (aucune injection HTML).
   ========================================================================== */
(function () {
  "use strict";

  var COLS = ["nouvelle", "en_preparation", "prete"];
  var NEXT_LABEL = { nouvelle: "Commencer la préparation", en_preparation: "Marquer prête", prete: "Marquer servie" };
  var NEXT_ICON = { nouvelle: "bi-fire", en_preparation: "bi-check2-circle", prete: "bi-hand-thumbs-up" };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function icon(name) { return el("i", "bi " + name); }
  function fmt(n) { return Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " "); }
  function toast(msg, isError) { if (window.MFShowToast) window.MFShowToast(msg, !!isError); }
  function url(tpl, id) { return tpl.replace("{id}", encodeURIComponent(id)); }
  // Référence « 7KM4XP92DT » : les 3 derniers caractères (code de retrait) en gras.
  function refEl(ref, cls) {
    var span = el("span", cls || "ob-ref");
    if (!ref) return span;
    span.appendChild(document.createTextNode(ref.slice(0, -3)));
    span.appendChild(el("b", null, ref.slice(-3)));
    span.title = "Code de retrait : " + ref.slice(-3);
    return span;
  }

  function minutes(n) { return n < 1 ? "à l'instant" : (n < 60 ? n + " min" : Math.floor(n / 60) + " h " + (n % 60 ? (n % 60) + " min" : "")); }

  document.addEventListener("DOMContentLoaded", function () {
    var root = document.getElementById("ob-root");
    if (!root) return;

    var currency = root.dataset.currency || "";
    var board = document.getElementById("ob-board");
    var summary = document.getElementById("ob-summary");
    var empty = document.getElementById("ob-empty");
    var known = null;                     // ids déjà vus (pour l'animation "nouvelle")
    var confirmCancel = {};               // id -> true pendant la confirmation
    var busy = {};                        // id -> action en cours
    var timer = null;
    var view = "board";

    /* =============================== Son =============================== */
    var soundBtn = document.getElementById("ob-sound");
    function soundAllowed() {
      return !!(navigator.userActivation && navigator.userActivation.hasBeenActive) || soundBtn.dataset.on === "1";
    }
    function renderSound() {
      var on = soundAllowed();
      soundBtn.classList.toggle("is-off", !on);
      soundBtn.classList.toggle("is-on", on);
      soundBtn.querySelector("i").className = "bi " + (on ? "bi-volume-up-fill" : "bi-volume-mute-fill");
      soundBtn.querySelector("span").textContent = on ? "Son activé" : "Activer le son";
      soundBtn.title = on ? "Cliquez pour tester le son" : "Le navigateur bloque le son tant que vous n'avez pas touché la page";
    }
    function beep(kind) {
      if (window.MFSound) window.MFSound.play(kind || "new_order");   // sons communs (sounds.js)
    }
    soundBtn.addEventListener("click", function () {
      soundBtn.dataset.on = "1";
      beep("new_order");
      renderSound();
      toast("Son activé : vous entendrez ce signal à chaque nouvelle commande.", false);
    });

    /* ---- Réglages du son (propres à cet appareil) : volume et rappel ---- */
    var REMIND_KEY = "mf_sound_reminder";
    var REMIND_EVERY_MS = 45000;          // rappel toutes les 45 s…
    var REMIND_AFTER_MIN = 1;             // …pour une commande « Nouvelle » depuis au moins 1 min
    var REMIND_MAX_MIN = 15;              // on arrête de rappeler une commande après 15 min
    var reminderOn = true;
    try { reminderOn = localStorage.getItem(REMIND_KEY) !== "0"; } catch (e) {}

    document.querySelectorAll('input[name="ob-volume"]').forEach(function (r) {
      var saved = "fort";                 // sounds.js est chargé après ce script : on lit le réglage directement
      try { saved = localStorage.getItem("mf_sound_volume") || "fort"; } catch (e) {}
      r.checked = r.value === saved;
      r.addEventListener("change", function () {
        if (!r.checked || !window.MFSound) return;
        window.MFSound.setLevel(r.value);
        soundBtn.dataset.on = "1"; renderSound();
        beep("new_order");                // aperçu immédiat du volume choisi
      });
    });
    var styleSelect = document.getElementById("ob-style");
    if (styleSelect) {
      try { styleSelect.value = localStorage.getItem("mf_sound_style") || "marimba"; } catch (e) {}
      if (!styleSelect.value) styleSelect.value = "marimba";
      var styleHint = document.getElementById("ob-style-hint");
      var renderStyleHint = function () {
        if (!styleHint) return;
        styleHint.textContent = styleSelect.value === "fichiers"
          ? "Utilise les fichiers MP3 déposés dans static/sounds/ (new_order.mp3…). S'ils manquent, le style « Livraison » est joué."
          : "Choisir un style le fait entendre aussitôt.";
      };
      renderStyleHint();
      styleSelect.addEventListener("change", function () {
        if (!window.MFSound) return;
        window.MFSound.setStyle(styleSelect.value);
        renderStyleHint();
        soundBtn.dataset.on = "1"; renderSound();
        window.MFSound.play("new_order", styleSelect.value);   // aperçu immédiat
      });
    }
    var remindSwitch = document.getElementById("ob-reminder");
    if (remindSwitch) {
      remindSwitch.checked = reminderOn;
      remindSwitch.addEventListener("change", function () {
        reminderOn = remindSwitch.checked;
        try { localStorage.setItem(REMIND_KEY, reminderOn ? "1" : "0"); } catch (e) {}
      });
    }
    document.querySelectorAll("[data-ob-sound-test]").forEach(function (b) {
      b.addEventListener("click", function () {
        soundBtn.dataset.on = "1"; renderSound();
        if (window.MFSound) window.MFSound.play(b.getAttribute("data-ob-sound-test"), window.MFSound.style());
      });
    });
    // Rappel sonore tant qu'une nouvelle commande n'est pas prise en charge.
    setInterval(function () {
      if (!reminderOn || !soundAllowed()) return;
      var waiting = ((lastData && lastData.orders) || []).some(function (o) {
        return o.status === "nouvelle" && o.elapsed >= REMIND_AFTER_MIN && o.elapsed <= REMIND_MAX_MIN;
      });
      if (waiting) beep("reminder");
    }, REMIND_EVERY_MS);
    document.addEventListener("pointerdown", function () { setTimeout(renderSound, 0); }, { passive: true });
    document.addEventListener("keydown", function () { setTimeout(renderSound, 0); });
    renderSound();
    setInterval(renderSound, 3000);

    /* =========================== Mode cuisine =========================== */
    var kitchenBtn = document.getElementById("ob-kitchen");
    var wakeLock = null;
    function requestWake() {
      if (!("wakeLock" in navigator) || !document.body.classList.contains("ob-kitchen")) return;
      navigator.wakeLock.request("screen").then(function (l) { wakeLock = l; }).catch(function () {});
    }
    function setKitchen(on) {
      document.body.classList.toggle("ob-kitchen", on);
      kitchenBtn.querySelector("span").textContent = on ? "Quitter le mode cuisine" : "Mode cuisine";
      kitchenBtn.querySelector("i").className = "bi " + (on ? "bi-fullscreen-exit" : "bi-arrows-fullscreen") + " me-1";
      try { localStorage.setItem("mf_kitchen_mode", on ? "1" : "0"); } catch (e) {}
      if (on) {
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(function () {});
        }
        requestWake();
      } else {
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
        if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
      }
    }
    kitchenBtn.addEventListener("click", function () {
      soundBtn.dataset.on = "1"; renderSound();
      setKitchen(!document.body.classList.contains("ob-kitchen"));
    });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) requestWake(); });
    try { if (localStorage.getItem("mf_kitchen_mode") === "1") setKitchen(true); } catch (e) {}

    // Thème sombre du mode cuisine : activé par défaut, réglage propre à cet appareil.
    // La classe « ob-dark » n'a d'effet visuel qu'avec « ob-kitchen » (voir orders_board.css).
    var themeBtn = document.getElementById("ob-theme");
    function applyDark(on) {
      document.body.classList.toggle("ob-dark", on);
      if (themeBtn) themeBtn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    var darkPref = true;
    try { darkPref = localStorage.getItem("mf_kitchen_dark") !== "0"; } catch (e) {}
    applyDark(darkPref);
    if (themeBtn) themeBtn.addEventListener("click", function () {
      var on = !document.body.classList.contains("ob-dark");
      applyDark(on);
      try { localStorage.setItem("mf_kitchen_dark", on ? "1" : "0"); } catch (e) {}
    });

    /* ======================= Onglets (téléphone) ======================= */
    document.querySelectorAll("[data-ob-col]").forEach(function (tab) {
      tab.addEventListener("click", function () {
        board.dataset.activeCol = tab.dataset.obCol;
        document.querySelectorAll("[data-ob-col]").forEach(function (t) {
          t.classList.toggle("is-active", t === tab);
        });
      });
    });

    /* ============================ Impression ============================ */
    // Réglages PROPRES À CET APPAREIL (mémorisés dans le navigateur) : seul le
    // PC ou la tablette relié(e) à l'imprimante imprime automatiquement, pas le
    // téléphone du gérant qui affiche aussi les commandes.
    var rid = root.dataset.restaurant || "0";
    var PRINT_KEY = "mf_print_" + rid;
    var printCfg = { auto: false, width: 80, printed: [] };
    try {
      var saved = JSON.parse(localStorage.getItem(PRINT_KEY) || "{}");
      printCfg.auto = saved.auto === true;
      printCfg.width = saved.width === 58 ? 58 : 80;
      printCfg.printed = Array.isArray(saved.printed) ? saved.printed.slice(-200) : [];
    } catch (e) {}
    function savePrintCfg() {
      try {
        localStorage.setItem(PRINT_KEY, JSON.stringify({ auto: printCfg.auto, width: printCfg.width,
                                                          printed: printCfg.printed.slice(-200) }));
      } catch (e) {}
    }
    function markPrinted(id) {
      if (printCfg.printed.indexOf(id) === -1) { printCfg.printed.push(id); savePrintCfg(); }
    }
    var coarse = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    var printQueue = [], printing = false;

    function ticketUrl(id, autoprint) {
      return url(root.dataset.ticketUrl, id) + "?w=" + printCfg.width + (autoprint ? "&print=1" : "");
    }
    function runQueue() {
      if (printing || !printQueue.length) return;
      printing = true;
      var id = printQueue.shift();
      var frame = document.createElement("iframe");
      frame.className = "ob-print-frame";
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.src = ticketUrl(id, true);        // le ticket lance lui-même l'impression
      document.body.appendChild(frame);
      // Laisse le temps à l'impression de partir, puis passe au ticket suivant.
      setTimeout(function () { frame.remove(); printing = false; runQueue(); }, 8000);
    }
    function printTicket(id, manual) {
      markPrinted(id);
      if (manual && coarse) {
        // Tablette / téléphone : l'impression d'un cadre est peu fiable, on ouvre un onglet.
        var w = window.open(ticketUrl(id, true), "_blank");
        if (!w) toast("Autorisez les fenêtres pop-up pour imprimer le ticket.", true);
        return;
      }
      if (printQueue.indexOf(id) === -1) printQueue.push(id);
      runQueue();
    }
    function autoPrint(list) {
      if (!printCfg.auto) return;
      list.forEach(function (o) {
        if (o.takeaway && o.status === "nouvelle" && o.elapsed <= 30 && printCfg.printed.indexOf(o.id) === -1) {
          printTicket(o.id, false);
        }
      });
    }

    function renderPrintLabel() {
      var lbl = document.getElementById("ob-print-state");
      if (lbl) lbl.textContent = printCfg.auto ? "Impression auto" : "Impression";
      var btn = document.getElementById("ob-print-menu");
      if (btn) btn.classList.toggle("is-auto", printCfg.auto);
    }
    var autoSwitch = document.getElementById("ob-autoprint");
    var widthSelect = document.getElementById("ob-paper");
    if (autoSwitch) {
      autoSwitch.checked = printCfg.auto;
      autoSwitch.addEventListener("change", function () {
        printCfg.auto = autoSwitch.checked;
        if (printCfg.auto) {
          // Les commandes déjà affichées ne sont pas réimprimées.
          (lastData.orders || []).forEach(function (o) { markPrinted(o.id); });
          toast("Impression automatique activée sur cet appareil pour les nouvelles commandes à emporter.", false);
        }
        savePrintCfg();
        renderPrintLabel();
      });
    }
    if (widthSelect) {
      widthSelect.value = String(printCfg.width);
      widthSelect.addEventListener("change", function () {
        printCfg.width = widthSelect.value === "58" ? 58 : 80;
        savePrintCfg();
      });
    }
    var testBtn = document.getElementById("ob-print-test");
    if (testBtn) testBtn.addEventListener("click", function () {
      var first = (lastData.orders || [])[0];
      if (!first) { toast("Aucune commande en cours à imprimer pour le test.", true); return; }
      printTicket(first.id, true);
    });
    renderPrintLabel();

    /* ============================ Cartes ============================ */
    function level(o) {
      if (o.status === "prete") return o.status_minutes <= 5 ? "ok" : (o.status_minutes <= 10 ? "warn" : "late");
      if (o.elapsed <= o.prep) return "ok";
      return o.elapsed <= o.prep + 10 ? "warn" : "late";
    }

    var NEXT_STATUS = { nouvelle: "en_preparation", en_preparation: "prete", prete: null };

    // Mise à jour optimiste : la carte change de colonne (ou sort du tableau) dès le clic, comme dans
    // une application ; si le serveur refuse, le rafraîchissement qui suit la remet à sa vraie place.
    function applyLocally(o, kind) {
      var orders = (lastData.orders || []).slice();
      var i = orders.findIndex ? orders.findIndex(function (x) { return x.id === o.id; }) : -1;
      if (i === -1) return;
      var next = kind === "cancel" ? null : NEXT_STATUS[o.status];
      if (next) {
        var moved = Object.assign({}, orders[i], { status: next });
        if (next === "prete") moved.status_minutes = 0;
        orders[i] = moved;
      } else {
        orders.splice(i, 1);
      }
      render(Object.assign({}, lastData, { orders: orders }));
    }

    function act(o, kind) {
      if (busy[o.id]) return;
      busy[o.id] = true;
      var expected = o.status;
      applyLocally(o, kind);
      var target = kind === "cancel" ? root.dataset.cancelUrl : root.dataset.advanceUrl;
      // REV-01 : le serveur n'agit que si la commande a encore le statut affiché sur CET écran.
      var body = new URLSearchParams();
      body.set("expected", expected);
      fetch(url(target, o.id), { method: "POST", headers: { "X-Requested-With": "fetch" }, body: body })
        .then(function (r) {
          if (r.status === 409) return r.json().then(function (d) { var e = new Error("stale"); e.message409 = d && d.error; throw e; });
          if (!r.ok) throw new Error(r.status);
          return r.json();
        })
        .then(function () {
          if (kind === "cancel") toast("Commande de " + o.table + " annulée.", false);
          else if (expected === "prete") toast(o.table + " : commande servie.", false);
        })
        .catch(function (e) {
          if (e && e.message === "stale") toast(e.message409 || "Commande déjà mise à jour depuis un autre écran.", true);
          else toast("Action impossible. Vérifiez votre connexion.", true);
        })
        .finally(function () { delete busy[o.id]; delete confirmCancel[o.id]; refresh(); });
    }

    function card(o, isNew) {
      var lv = level(o);
      var c = el("article", "ob-card ob-card--" + lv + (isNew ? " is-new" : ""));
      c.dataset.id = o.id;

      if (o.takeaway) c.classList.add("ob-card--takeaway");
      var head = el("div", "ob-card-head");
      if (o.takeaway) {
        var who = el("div", "ob-table");
        who.appendChild(el("span", "ob-tk-badge", "À emporter"));
        who.appendChild(el("span", "ob-tk-name", o.takeaway.name));
        head.appendChild(who);
      } else {
        head.appendChild(el("div", "ob-table", o.table));
      }
      var wait = el("div", "ob-wait ob-wait--" + lv);
      wait.appendChild(icon("bi-clock"));
      wait.appendChild(document.createTextNode(" " + minutes(o.status === "prete" ? o.status_minutes : o.elapsed)));
      wait.title = o.status === "prete" ? "Prête depuis" : "Commandée à " + o.time + " · préparation prévue ~" + o.prep + " min";
      head.appendChild(wait);
      c.appendChild(head);

      var meta = el("div", "ob-meta");
      if (o.reference) { meta.appendChild(refEl(o.reference)); meta.appendChild(document.createTextNode(" · ")); }
      else meta.appendChild(document.createTextNode("#" + o.id + " · "));
      meta.appendChild(document.createTextNode(o.time + (o.status === "prete"
        ? (o.takeaway ? " · prête, en attente du client" : " · prête, en attente de service")
        : " · prévu ~" + o.prep + " min")));
      c.appendChild(meta);

      if (o.takeaway) {
        var tk = el("div", "ob-tk");
        if (o.takeaway.pickup) {
          var pk = el("div", "ob-tk-line");
          pk.appendChild(icon("bi-bag-check"));
          pk.appendChild(document.createTextNode(" Retrait : " + o.takeaway.pickup));
          tk.appendChild(pk);
        }
        if (o.takeaway.phone) {
          var ph = el("div", "ob-tk-line ob-tk-phone");
          ph.appendChild(icon("bi-telephone"));
          ph.appendChild(document.createTextNode(" " + o.takeaway.phone));
          tk.appendChild(ph);
        }
        c.appendChild(tk);
      }

      var ul = el("ul", "ob-items");
      o.items.forEach(function (it) {
        var li = el("li");
        li.appendChild(el("b", "ob-qty", it.quantity + "×"));
        li.appendChild(el("span", "ob-item-name", it.name));
        ul.appendChild(li);
      });
      c.appendChild(ul);

      if (o.notes) {
        var note = el("div", "ob-note");
        note.appendChild(icon("bi-exclamation-triangle-fill"));
        note.appendChild(el("span", null, o.notes));
        c.appendChild(note);
      }

      var foot = el("div", "ob-foot");
      foot.appendChild(el("span", "ob-total", fmt(o.total) + " " + currency));

      if (confirmCancel[o.id]) {
        var box = el("div", "ob-confirm");
        box.appendChild(el("span", null, "Annuler cette commande ?"));
        var yes = el("button", "btn btn-sm btn-danger", "Oui, annuler");
        yes.type = "button";
        yes.addEventListener("click", function () { act(o, "cancel"); });
        var no = el("button", "btn btn-sm btn-light", "Non");
        no.type = "button";
        no.addEventListener("click", function () { delete confirmCancel[o.id]; render(lastData); });
        box.appendChild(yes); box.appendChild(no);
        c.appendChild(foot);
        c.appendChild(box);
        return c;
      }

      var actions = el("div", "ob-buttons");
      var next = el("button", "btn ob-next ob-next--" + o.status);
      next.type = "button";
      next.disabled = !!busy[o.id];
      next.appendChild(icon(NEXT_ICON[o.status]));
      next.appendChild(document.createTextNode(" " + NEXT_LABEL[o.status]));
      next.addEventListener("click", function () { act(o, "advance"); });
      var cancel = el("button", "btn ob-cancel");
      cancel.type = "button";
      cancel.title = "Annuler la commande";
      cancel.setAttribute("aria-label", "Annuler la commande de " + o.table);
      cancel.appendChild(icon("bi-x-lg"));
      cancel.addEventListener("click", function () {
        confirmCancel[o.id] = true;
        render(lastData);
        setTimeout(function () { if (confirmCancel[o.id]) { delete confirmCancel[o.id]; render(lastData); } }, 8000);
      });
      var printBtn = el("button", "btn ob-print");
      printBtn.type = "button";
      printBtn.title = "Imprimer le ticket";
      printBtn.setAttribute("aria-label", "Imprimer le ticket de " + (o.takeaway ? o.takeaway.name : o.table));
      printBtn.appendChild(icon("bi-printer"));
      printBtn.addEventListener("click", function () { printTicket(o.id, true); });
      actions.appendChild(next);
      actions.appendChild(printBtn);
      actions.appendChild(cancel);
      foot.appendChild(actions);
      c.appendChild(foot);
      return c;
    }

    /* ============================ Tableau ============================ */
    var lastData = { orders: [], summary: {} };

    /* Animations du tableau (technique « FLIP ») : on mesure les cartes avant de redessiner, puis
       chaque carte qui a bougé glisse de son ancienne place à la nouvelle ; les cartes retirées
       (servies, annulées) s'effacent sur place. Rien ne bouge si l'utilisateur limite les animations. */
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var ghostLayer = null;

    function measure() {
      var pos = {};
      if (reduceMotion || !board.animate) return pos;
      board.querySelectorAll(".ob-card[data-id]").forEach(function (c) {
        var r = c.getBoundingClientRect();
        if (r.width) pos[c.dataset.id] = { rect: r, node: c, edge: getComputedStyle(c).borderLeftColor };
      });
      return pos;
    }

    function animateFrom(before) {
      if (reduceMotion || !board.animate) return;
      var now = {};
      board.querySelectorAll(".ob-card[data-id]").forEach(function (c) {
        now[c.dataset.id] = true;
        var old = before[c.dataset.id];
        if (!old) return;
        var r = c.getBoundingClientRect();
        if (!r.width) return;
        var dx = old.rect.left - r.left, dy = old.rect.top - r.top;
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        var moved = Math.abs(dx) > 40;                          // changement de colonne
        c.animate([
          { transform: "translate(" + dx + "px," + dy + "px)" + (moved ? " scale(1.03)" : ""), boxShadow: moved ? "0 18px 40px rgba(43,30,21,.25)" : "none", zIndex: 5 },
          { transform: "none", boxShadow: "0 0 0 rgba(0,0,0,0)", zIndex: 5 }
        ], { duration: moved ? 460 : 300, easing: "cubic-bezier(.2,.8,.2,1)" });
      });
      Object.keys(before).forEach(function (id) {
        if (now[id]) return;
        var old = before[id];
        if (!ghostLayer) {
          ghostLayer = el("div", "ob-ghosts");
          ghostLayer.setAttribute("aria-hidden", "true");
          document.body.appendChild(ghostLayer);
        }
        var g = old.node;                                       // l'ancienne carte, détachée du tableau
        g.style.cssText = "position:fixed;margin:0;pointer-events:none;left:" + old.rect.left + "px;top:" +
          old.rect.top + "px;width:" + old.rect.width + "px;height:" + old.rect.height + "px;border-left-color:" + old.edge;
        ghostLayer.appendChild(g);
        g.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-10px) scale(.96)" }],
                  { duration: 320, easing: "ease-in", fill: "forwards" });
        setTimeout(function () { g.remove(); }, 340);           // minuterie : fiable même onglet caché
      });
    }

    function render(data) {
      var before = measure();
      lastData = data;
      var orders = data.orders || [];
      var seen = {};
      COLS.forEach(function (status) {
        var body = document.getElementById("ob-col-" + status);
        var list = orders.filter(function (o) { return o.status === status; });
        document.querySelectorAll('[data-ob-count="' + status + '"]').forEach(function (b) { b.textContent = list.length; });
        body.textContent = "";
        if (!list.length) {
          body.appendChild(el("p", "ob-col-empty", status === "nouvelle" ? "Aucune nouvelle commande." :
            status === "en_preparation" ? "Rien en préparation." : "Aucune commande en attente de service."));
          return;
        }
        list.forEach(function (o) {
          seen[o.id] = true;
          body.appendChild(card(o, known !== null && !known[o.id]));
        });
        autoPrint(list);
      });
      known = seen;
      board.classList.toggle("d-none", orders.length === 0);
      document.querySelector(".ob-coltabs").classList.toggle("d-none", orders.length === 0);
      empty.classList.toggle("d-none", orders.length !== 0);

      var s = data.summary || {};
      if (!s.active) {
        summary.textContent = "Aucune commande en cours";
      } else {
        var parts = [s.active + " en cours"];
        if (s.avg_wait) parts.push("attente moyenne " + s.avg_wait + " min");
        if (s.oldest_table) parts.push("plus ancienne : " + s.oldest_table + " (" + minutes(s.oldest_minutes) + ")");
        summary.textContent = parts.join(" · ");
      }
      animateFrom(before);
    }

    // Les commandes affichées ici sont « vues » : on le note pour le surveillant des autres pages
    // (app.js, initGlobalOrderWatcher), sinon il les annonce comme nouvelles au retour sur Menu.
    function markSeen(data) {
      var maxId = 0;
      ((data && data.orders) || []).forEach(function (o) { if (o.id > maxId) maxId = o.id; });
      if (!data || data.restaurant_id == null) return;
      var key = "mf_last_order_id:" + data.restaurant_id;      // même repère par restaurant que app.js
      try {
        var stored = parseInt(sessionStorage.getItem(key), 10);
        if (maxId && !(stored >= maxId)) sessionStorage.setItem(key, String(maxId));
      } catch (e) {}
    }

    function refresh() {
      // Une action est en cours sur une carte : on attend sa réponse (elle relance elle-même le
      // rafraîchissement), sinon l'ancien état du serveur ramènerait la carte en arrière.
      if (Object.keys(busy).length) return Promise.resolve();
      return fetch(root.dataset.feedUrl, { cache: "no-store", headers: { "X-Requested-With": "fetch" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (data) { markSeen(data); return render(data); })
        .catch(function () { summary.textContent = "Connexion perdue, nouvelle tentative…"; });
    }

    // Le temps réel de app.js (annulation par un client) rafraîchit aussi le tableau.
    window.MFKanbanRefreshWithCancelAnimation = function () { refresh(); };

    /* =========================== Historique =========================== */
    var hist = { filter: "today", page: 1 };
    var histList = document.getElementById("ob-history");
    var pager = document.getElementById("ob-pager");

    function statusBadge(o) {
      if (o.status === "servie") return el("span", "ob-badge ob-badge--ok", "Servie");
      return el("span", "ob-badge ob-badge--ko", o.cancelled_by === "client" ? "Annulée par le client" : "Annulée");
    }

    function renderHistory(data) {
      histList.textContent = "";
      document.getElementById("ob-history-count").textContent = data.total + " commande" + (data.total > 1 ? "s" : "");
      if (!data.orders.length) {
        histList.appendChild(el("p", "ob-col-empty text-center py-4",
          hist.filter === "today" ? "Aucune commande terminée aujourd'hui." : "Aucune commande dans ce filtre."));
      }
      data.orders.forEach(function (o) {
        var row = el("div", "ob-hrow");
        var left = el("div", "ob-hmain");
        var top = el("div", "ob-htop");
        top.appendChild(el("strong", null, o.takeaway ? "À emporter · " + o.takeaway.name : o.table));
        top.appendChild(statusBadge(o));
        if (o.reference) top.appendChild(refEl(o.reference, "ob-ref ob-ref--small"));
        left.appendChild(top);
        left.appendChild(el("div", "ob-hitems", o.items.map(function (it) { return it.quantity + "× " + it.name; }).join(", ")));
        if (o.notes) left.appendChild(el("div", "ob-hnote", "Note : " + o.notes));
        var right = el("div", "ob-hside");
        right.appendChild(el("div", "ob-htime", (o.today ? o.created_time : o.created) + " → " + o.finished_time));
        right.appendChild(el("div", "ob-total", fmt(o.total) + " " + currency));
        if (o.can_undo) {
          var undo = el("button", "btn btn-sm btn-outline-secondary mt-1");
          undo.type = "button";
          undo.appendChild(icon("bi-arrow-counterclockwise"));
          undo.appendChild(document.createTextNode(" Remettre en Prête"));
          undo.title = "Servie par erreur ? Possible pendant 30 minutes.";
          undo.addEventListener("click", function () {
            undo.disabled = true;
            fetch(url(root.dataset.undoUrl, o.id), { method: "POST", headers: { "X-Requested-With": "fetch" } })
              .then(function (r) { return r.json().then(function (d) { return { ok: r.ok && d.ok, d: d }; }); })
              .then(function (res) {
                if (res.ok) { toast(o.table + " : commande remise en « Prête ».", false); refresh(); }
                else toast(res.d.error || "Action impossible.", true);
                loadHistory();
              })
              .catch(function () { undo.disabled = false; toast("Action impossible. Vérifiez votre connexion.", true); });
          });
          right.appendChild(undo);
        }
        row.appendChild(left); row.appendChild(right);
        histList.appendChild(row);
      });
      pager.classList.toggle("d-none", data.pages <= 1);
      document.getElementById("ob-page").textContent = "Page " + data.page + " / " + data.pages;
      document.getElementById("ob-prev").disabled = data.page <= 1;
      document.getElementById("ob-next").disabled = data.page >= data.pages;
      hist.page = data.page;
    }

    function historySkeleton() {
      histList.textContent = "";
      var box = el("div", "ob-skel ob-skel--rows");
      box.setAttribute("aria-hidden", "true");
      for (var i = 0; i < 5; i++) {
        var row = el("div", "ob-hrow");
        var left = el("div", "ob-hmain");
        left.appendChild(el("div", "ob-skel-line ob-skel-line--meta"));
        left.appendChild(el("div", "ob-skel-line"));
        row.appendChild(left);
        row.appendChild(el("div", "ob-skel-line ob-skel-line--side"));
        box.appendChild(row);
      }
      histList.appendChild(box);
    }

    // withSkeleton : changement de filtre ou de page (pas pendant le rafraîchissement automatique).
    function loadHistory(withSkeleton) {
      if (withSkeleton === true) historySkeleton();
      var u = root.dataset.historyUrl + "?filtre=" + encodeURIComponent(hist.filter) + "&page=" + hist.page;
      return fetch(u, { cache: "no-store", headers: { "X-Requested-With": "fetch" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(renderHistory)
        .catch(function () { toast("Impossible de charger l'historique.", true); });
    }

    document.querySelectorAll("[data-ob-filter]").forEach(function (chip) {
      chip.addEventListener("click", function () {
        hist.filter = chip.dataset.obFilter; hist.page = 1;
        document.querySelectorAll("[data-ob-filter]").forEach(function (c) { c.classList.toggle("is-active", c === chip); });
        loadHistory(true);
      });
    });
    document.getElementById("ob-prev").addEventListener("click", function () { hist.page = Math.max(1, hist.page - 1); loadHistory(true); });
    document.getElementById("ob-next").addEventListener("click", function () { hist.page += 1; loadHistory(true); });

    /* ============================ Vues ============================ */
    function setView(v) {
      view = v;
      document.getElementById("ob-board-view").classList.toggle("d-none", v !== "board");
      document.getElementById("ob-history-view").classList.toggle("d-none", v !== "history");
      document.querySelectorAll("[data-ob-view]").forEach(function (b) {
        b.classList.toggle("is-active", b.dataset.obView === v);
        b.setAttribute("aria-selected", b.dataset.obView === v ? "true" : "false");
      });
      if (v === "history") loadHistory(true);
      schedule();
    }
    document.querySelectorAll("[data-ob-view]").forEach(function (b) {
      b.addEventListener("click", function () { setView(b.dataset.obView); });
    });

    function tick() {
      if (view === "board") refresh(); else loadHistory();
    }
    function schedule() {
      clearInterval(timer);
      timer = setInterval(tick, document.hidden ? 20000 : (view === "board" ? 4000 : 15000));
    }
    document.addEventListener("visibilitychange", function () { if (!document.hidden) tick(); schedule(); });

    refresh();
    setView(root.dataset.startView === "history" ? "history" : "board");
  });
})();




