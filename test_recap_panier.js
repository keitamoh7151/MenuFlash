// Test de comportement du récapitulatif de commande (jsdom) : vrai HTML rendu par Flask + vrais scripts
// du projet (Bootstrap, app.js, menu_public.js). Lancé par test_recap_panier.py, qui rend la page.
// Usage direct : node test_recap_panier.js <menu.html> <dossier du projet>
// jsdom n'est PAS une dépendance du projet : installez-le hors du projet (npm install jsdom@24 dans un
// dossier à part) puis indiquez ce dossier dans la variable MF_JSDOM_DIR.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { JSDOM } = require("jsdom");

const [htmlPath, root] = process.argv.slice(2);
const rawHtml = fs.readFileSync(htmlPath, "utf8").replace(/<script\b[^>]*\bsrc=[^>]*><\/script>/g, "");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const SCRIPTS = ["static/vendor/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js", "static/app.js", "static/menu_public.js"];

function boot(lang) {
  const dom = new JSDOM(rawHtml, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://test.local/m/chez-awa" });
  const w = dom.window;
  if (lang) w.localStorage.setItem("mf_lang", lang);
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.scrollTo = function () {};
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const sent = [];
  w.__pending = null;
  w.fetch = function (url, init) {
    if (init && init.body && init.body.get) {
      const rec = { url: String(url), token: init.body.get("client_token"), body: init.body };
      sent.push(rec);
      return new Promise((resolve) => { w.__pending = (json, ok) => resolve({ ok: ok !== false, json: () => Promise.resolve(json) }); });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, orders: [] }) });
  };
  const errors = [];
  w.addEventListener("error", (e) => errors.push(e.message));
  SCRIPTS.forEach((s) => { try { w.eval(read(s)); } catch (e) { errors.push(s + ": " + e.message); } });
  let inits = 0;
  w.document.addEventListener("DOMContentLoaded", () => { inits++; });
  return new Promise((resolve) => setTimeout(() => resolve({ w, d: w.document, sent, errors, inits }), 30));
}

const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const results = [];
async function test(name, fn) {
  try { await fn(); results.push(["ok", name]); }
  catch (e) { results.push(["ÉCHEC", name + " : " + e.message]); }
}

function groups(d) { return Array.from(d.querySelectorAll("#order-form .mf-qty-group")); }
function hidden(g) { return parseInt(g.querySelector("input[type=hidden]").value, 10); }
function recapBtn(d, action, id) { return d.querySelector(`#order-recap-body [data-recap-action="${action}"][data-item-id="${id}"]`); }

async function openRecapWith(env, plan) {
  const gs = groups(env.d);
  plan.forEach((n, i) => { for (let k = 0; k < n; k++) gs[i].querySelector(".mf-qty-plus").click(); });
  env.d.getElementById("cart-submit").click();
  await tick(10);
  return gs;
}

(async () => {
  await test("chargement sans erreur JavaScript", async () => {
    const env = await boot();
    assert.deepStrictEqual(env.errors, []);
    assert.strictEqual(env.inits, 1, "initialisation unique");
    assert.ok(groups(env.d).length >= 2, "au moins deux plats dans la page");
  });

  await test("le récapitulatif affiche −, + et Retirer pour chaque plat, avec libellés accessibles", async () => {
    const env = await boot();
    const gs = await openRecapWith(env, [2, 1]);
    const lines = env.d.querySelectorAll("#order-recap-body .mf-recap-line");
    assert.strictEqual(lines.length, 2);
    const id = gs[0].dataset.itemId, name = gs[0].dataset.name;
    for (const a of ["minus", "plus", "remove"]) assert.ok(recapBtn(env.d, a, id), "bouton " + a);
    assert.strictEqual(recapBtn(env.d, "minus", id).getAttribute("aria-label"), `Retirer un « ${name} »`);
    assert.strictEqual(recapBtn(env.d, "plus", id).getAttribute("aria-label"), `Ajouter un « ${name} »`);
    assert.strictEqual(recapBtn(env.d, "remove", id).getAttribute("aria-label"), `Retirer « ${name} » du panier`);
    assert.ok(recapBtn(env.d, "remove", id).textContent.includes("Retirer"));
  });

  await test("+ dans le récapitulatif : quantité, articles, total, barre du bas et champ envoyé mis à jour", async () => {
    const env = await boot();
    const gs = await openRecapWith(env, [2, 1]);
    const p0 = parseInt(gs[0].dataset.price, 10), p1 = parseInt(gs[1].dataset.price, 10);
    recapBtn(env.d, "plus", gs[0].dataset.itemId).click();
    assert.strictEqual(hidden(gs[0]), 3);
    assert.strictEqual(gs[0].querySelector(".mf-qty-value").textContent, "3");
    const line = env.d.querySelector(`#order-recap-body .mf-recap-line[data-item-id="${gs[0].dataset.itemId}"]`);
    assert.strictEqual(line.querySelector(".mf-recap-qty-value").textContent, "3");
    assert.ok(env.d.getElementById("cart-count").textContent.startsWith("4 "), env.d.getElementById("cart-count").textContent);
    const totalDigits = (s) => s.replace(/\D/g, "");
    assert.strictEqual(totalDigits(env.d.getElementById("cart-total").textContent), String(3 * p0 + p1));
    assert.strictEqual(totalDigits(env.d.querySelector("#order-recap-body .mf-recap-total").textContent), String(3 * p0 + p1));
    assert.strictEqual(env.d.activeElement, recapBtn(env.d, "plus", gs[0].dataset.itemId), "focus gardé sur +");
    await tick(80);
    assert.ok(env.d.getElementById("order-recap-live").textContent.includes(gs[0].dataset.name + " : 3"));
  });

  await test("− jusqu'à 0 et Retirer suppriment la ligne ; total recalculé", async () => {
    const env = await boot();
    const gs = await openRecapWith(env, [2, 1]);
    const p0 = parseInt(gs[0].dataset.price, 10);
    recapBtn(env.d, "minus", gs[1].dataset.itemId).click();             // 1 -> 0
    assert.strictEqual(hidden(gs[1]), 0);
    assert.strictEqual(env.d.querySelectorAll("#order-recap-body .mf-recap-line").length, 1);
    assert.strictEqual(env.d.getElementById("cart-total").textContent.replace(/\D/g, ""), String(2 * p0));
    assert.ok(!gs[1].classList.contains("mf-has-qty"), "la carte du plat revient à « Ajouter »");
    assert.ok(env.d.activeElement && env.d.activeElement.dataset.recapAction, "le focus reste dans le récapitulatif");
  });

  await test("dernier plat retiré : message panier vide, Continuer désactivé, retour au menu, barre cachée", async () => {
    const env = await boot();
    const gs = await openRecapWith(env, [2]);
    recapBtn(env.d, "remove", gs[0].dataset.itemId).click();
    assert.strictEqual(hidden(gs[0]), 0);
    const body = env.d.getElementById("order-recap-body");
    assert.ok(body.textContent.includes("Votre panier est vide."));
    const back = body.querySelector(".mf-recap-back");
    assert.ok(back && back.getAttribute("data-bs-dismiss") === "modal" && back.textContent.includes("Retour au menu"));
    assert.strictEqual(env.d.getElementById("order-recap-confirm").disabled, true);
    assert.strictEqual(env.d.getElementById("cart-bar").classList.contains("is-visible"), false);
    assert.strictEqual(env.d.getElementById("cart-submit").disabled, true);
    assert.strictEqual(env.d.activeElement, back, "focus sur « Retour au menu »");
    env.d.getElementById("order-recap-confirm").click();
    await tick(10);
    assert.strictEqual(env.sent.length, 0, "aucune commande envoyée avec un panier vide");
  });

  await test("client_token : même panier = même jeton ; panier modifié = nouveau jeton", async () => {
    const env = await boot();
    const gs = await openRecapWith(env, [1, 1]);
    const confirm = env.d.getElementById("order-recap-confirm");
    confirm.click(); await tick(10);
    assert.strictEqual(env.sent.length, 1);
    const t1 = env.sent[0].token;
    assert.ok(/^[0-9a-f]{32}$/.test(t1), t1);
    // pendant l'envoi, le panier est figé
    assert.strictEqual(recapBtn(env.d, "plus", gs[0].dataset.itemId).disabled, true);
    recapBtn(env.d, "plus", gs[0].dataset.itemId).click();
    assert.strictEqual(hidden(gs[0]), 1, "aucune modification pendant l'envoi");
    env.w.__pending({ ok: false, error: "réseau" }, false); await tick(20);
    // nouvel essai, panier identique : même jeton (REV-02)
    confirm.click(); await tick(10);
    assert.strictEqual(env.sent[1].token, t1);
    assert.strictEqual(env.sent[1].body.get("qty_" + gs[0].dataset.itemId), "1");
    env.w.__pending({ ok: false, error: "réseau" }, false); await tick(20);
    // panier modifié depuis le récapitulatif : nouveau jeton, nouvelles quantités envoyées
    recapBtn(env.d, "plus", gs[0].dataset.itemId).click();
    confirm.click(); await tick(10);
    assert.notStrictEqual(env.sent[2].token, t1);
    assert.strictEqual(env.sent[2].body.get("qty_" + gs[0].dataset.itemId), "2");
    // retour au panier d'origine après une modification depuis le menu : jeton encore différent du précédent
    const t3 = env.sent[2].token;
    env.w.__pending({ ok: false, error: "réseau" }, false); await tick(20);
    gs[1].querySelector(".mf-qty-plus").click();
    confirm.click(); await tick(10);
    assert.notStrictEqual(env.sent[3].token, t3);
  });

  await test("anglais : libellés et panier vide traduits", async () => {
    const env = await boot("en");
    const gs = await openRecapWith(env, [1]);
    const name = gs[0].dataset.name, id = gs[0].dataset.itemId;
    assert.strictEqual(recapBtn(env.d, "minus", id).getAttribute("aria-label"), `Remove one “${name}”`);
    assert.strictEqual(recapBtn(env.d, "plus", id).getAttribute("aria-label"), `Add one “${name}”`);
    assert.strictEqual(recapBtn(env.d, "remove", id).getAttribute("aria-label"), `Remove “${name}” from the cart`);
    recapBtn(env.d, "remove", id).click();
    const body = env.d.getElementById("order-recap-body");
    assert.ok(body.textContent.includes("Your cart is empty."));
    assert.ok(body.textContent.includes("Back to menu"));
  });

  await test("noms de plats échappés (pas d'injection HTML dans le récapitulatif)", async () => {
    const env = await boot();
    const g = groups(env.d)[0];
    g.dataset.name = '<img src=x onerror="window.__xss=1">';
    g.querySelector(".mf-qty-plus").click();
    env.d.getElementById("cart-submit").click(); await tick(10);
    assert.strictEqual(env.d.querySelector("#order-recap-body img"), null);
    assert.strictEqual(env.w.__xss, undefined);
  });

  results.forEach(([s, n]) => console.log(`${s.padEnd(5)} ${n}`));
  const failed = results.filter((r) => r[0] !== "ok").length;
  console.log(`\n${results.length - failed}/${results.length} réussis`);
  process.exit(failed ? 1 : 0);
})();
