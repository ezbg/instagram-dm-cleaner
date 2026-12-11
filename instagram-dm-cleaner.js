(() => {
  "use strict";

  const ACCOUNT = "ar.nkn";
  const ID = "insta-cleaner-live";
  const CONTROL = 'button,[role="button"],[role="menuitem"]';
  const PREFIX = "voir plus d'options pour le message de ";
  const REMOVE = ["retirer", "annuler l'envoi", "annuler l'envoi du message", "unsend"];
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const norm = value => (value || "").replaceAll("’", "'")
    .replace(/\s+/g, " ").trim().toLowerCase();

  if (location.origin !== "https://www.instagram.com") {
    return console.warn("Ouvre Instagram dans cet onglet.");
  }

  const previous = document.getElementById(ID);
  if (previous) {
    previous.dispatchEvent(new Event("expand"));
    return;
  }

  const thread = () => location.pathname.match(/^\/direct\/t\/([^/]+)\/?$/)?.[1] || "";
  const visible = el => el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden";

  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText =
    "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647";
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });

  root.innerHTML = `
    <style>
      *{box-sizing:border-box} [hidden]{display:none!important}
      section,.chip{font:14px/1.45 system-ui,sans-serif;color:#f2f5f8;
        background:#171b21;border:1px solid #444d58;border-radius:16px;
        box-shadow:0 12px 40px #0006}
      section{width:min(345px,calc(100vw - 32px));max-height:80vh;overflow:auto}
      header,main{padding:14px 17px} header{display:flex;align-items:center;
        justify-content:space-between;border-bottom:1px solid #353d47}
      strong{font-size:16px} button,input{font:inherit} button{cursor:pointer;
        background:#29313b;color:#f2f5f8;border:1px solid #48525e;border-radius:9px;
        padding:8px 11px} button:disabled{opacity:.42;cursor:default}
      button:focus-visible,input:focus-visible{outline:3px solid #9de7ff;outline-offset:2px}
      #scan{background:#a2e8cc;color:#10271e;border-color:transparent;font-weight:650}
      #clean[data-confirm="yes"]{background:#ffd1b8;color:#431f0b}
      small,label,#detail{color:#bdc7d2} small{display:block;overflow-wrap:anywhere}
      h3{margin:12px 0 2px;font:650 18px/1.3 system-ui}
      #detail{min-height:40px;margin:4px 0 12px}
      .metrics,.buttons,label{display:flex;gap:8px}.metrics>div{flex:1;
        background:#222932;border-radius:10px;padding:8px 10px}
      b{display:block;font-size:23px;font-variant-numeric:tabular-nums}
      label{justify-content:space-between;margin-top:12px}
      input{width:100%;accent-color:#9ee5ca}.buttons{margin-top:12px;flex-wrap:wrap}
      .buttons button{flex:1}.chip{padding:9px 14px}
    </style>
    <section aria-label="Insta Cleaner">
      <header><strong>Insta Cleaner</strong>
        <button id="min" aria-label="Réduire le panneau">−</button></header>
      <main>
        <small id="context"></small>
        <div role="status"><h3 id="title"></h3><div id="detail"></div></div>
        <div class="metrics">
          <div><b id="found">—</b><small>Messages repérés · estim.</small></div>
          <div><b id="removed">0</b><small>Retraits vérifiés</small></div>
        </div>
        <label for="pace">Délai entre retraits <output id="delay">4 s</output></label>
        <input id="pace" type="range" min="2" max="15" value="4">
        <div class="buttons">
          <button id="scan">Scanner</button><button id="clean">Nettoyer</button>
          <button id="stop" hidden>Arrêter</button>
        </div>
      </main>
    </section>
    <button class="chip" hidden aria-label="Afficher Insta Cleaner"></button>`;

  const $ = sel => root.querySelector(sel);
  let current = null;
  let revision = 0;
  let job = null;
  let armed = false;
  let estimate = null;
  let removed = 0;
  let title = "";
  let detail = "";

  function render() {
    $("#context").textContent = current ? `@${ACCOUNT} · Fil ${current}` : `@${ACCOUNT}`;
    $("#title").textContent = title;
    $("#detail").textContent = detail;
    $("#found").textContent = estimate === null ? "—" : `≈ ${estimate}`;
    $("#removed").textContent = removed;
    $("#scan").disabled = !current || !!job;
    $("#scan").textContent = armed ? "Annuler" : "Scanner";
    $("#clean").disabled = !current || !!job;
    $("#clean").textContent = armed ? "Confirmer le retrait" : "Nettoyer";
    $("#clean").dataset.confirm = armed ? "yes" : "no";
    $("#stop").hidden = !job;
    $(".chip").textContent = job ? `${title} · ${job.type === "scan" ? estimate : removed}` : "Insta Cleaner";
  }

  function status(next, message) {
    title = next;
    detail = message;
    render();
  }

  function sync() {
    const next = thread();
    if (next === current) return;
    revision++;
    current = next;
    job = null;
    armed = false;
    estimate = null;
    removed = 0;
    status(next ? "Conversation prête" : "Ouvre une conversation",
      next ? "Scanne tes messages ou lance directement le nettoyage de ce fil."
           : "Le panneau s’activera quand tu ouvriras un fil Instagram.");
  }

  function compact(value) {
    $("section").hidden = value;
    $(".chip").hidden = !value;
  }
  $("#min").onclick = () => compact(true);
  $(".chip").onclick = () => compact(false);
  host.addEventListener("expand", () => compact(false));
  $("#pace").oninput = () => { $("#delay").textContent = `${$("#pace").value} s`; };
  setInterval(sync, 200);
  window.addEventListener("popstate", sync);
  sync();

  function check(task) {
    sync();
    if (job !== task || task.rev !== revision || thread() !== task.thread) {
      throw new Error("Conversation changée ou opération arrêtée.");
    }
  }

  async function waitFor(task, read, timeout = 6500) {
    const end = performance.now() + timeout;
    do {
      check(task);
      const result = read();
      if (result) return result;
      await sleep(140);
    } while (performance.now() < end);
  }

  function menus() {
    const result = new Map();
    for (const el of document.querySelectorAll("[aria-label]")) {
      const label = norm(el.getAttribute("aria-label"));
      if (!label.startsWith(PREFIX)) continue;
      const button = el.closest(CONTROL);
      if (button) result.set(button, label.slice(PREFIX.length));
    }
    return result;
  }

  function paneFor(button) {
    let pane = button?.parentElement;
    while (pane && !/^(auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY)) {
      pane = pane.parentElement;
    }
    if (!pane || pane === document.body || pane === document.documentElement) {
      throw new Error("Zone des messages introuvable. Attends que le fil soit chargé.");
    }
    return pane;
  }

  function action(zone, labels) {
    const matches = [...zone.querySelectorAll(CONTROL)].filter(el =>
      visible(el) && labels.includes(norm(el.innerText || el.getAttribute("aria-label")))
    );
    const controls = matches.filter(el => !matches.some(child => child !== el && el.contains(child)));
    if (controls.length > 1) throw new Error("Plusieurs actions correspondent au même bouton.");
    return controls[0];
  }

  function confirmation() {
    for (const heading of document.querySelectorAll('h1,h2,h3,[role="heading"],span,div')) {
      if (heading.childElementCount > 2 ||
          norm(heading.textContent) !== "retirer le message ?" || !visible(heading)) continue;
      for (let box = heading.parentElement; box && box !== document.body; box = box.parentElement) {
        if (action(box, ["annuler"])) return action(box, ["retirer"]);
      }
    }
  }

  async function withdraw(task, button) {
    check(task);
    button.click();
    const remove = await waitFor(task, () => action(document, REMOVE));
    if (!remove) throw new Error("Option de retrait introuvable sur ce message.");
    check(task);
    remove.click();

    const submit = await waitFor(task, confirmation);
    if (!submit) throw new Error("Fenêtre de confirmation Instagram introuvable.");
    check(task);
    submit.click();

    if (!await waitFor(task, () => !button.isConnected && !confirmation())) {
      throw new Error("Le dernier retrait reste incertain. Vérifie le fil.");
    }
    removed++;
    render();
  }

  async function run(type) {
    sync();
    if (!current || job) return;
    const task = { type, rev: revision, thread: current };
    job = task;
    armed = false;
    if (type === "scan") estimate = 0;
    else removed = 0;
    const seen = new WeakSet();
    let topAttempts = 0;
    const scanning = type === "scan";
    const activeTitle = scanning ? "Scan en cours" : "Nettoyage en cours";
    status(activeTitle, "Recherche des messages récents…");

    try {
      if (confirmation() || action(document, REMOVE)) {
        throw new Error("Ferme le menu Instagram déjà ouvert, puis réessaie.");
      }
      const firstButton = await waitFor(task, () => menus().keys().next().value, 4000);
      if (!firstButton) throw new Error("Aucun menu de message détecté dans le fil chargé.");
      const pane = paneFor(firstButton);
      pane.scrollTop = getComputedStyle(pane).flexDirection === "column-reverse" ? 0 : pane.scrollHeight;
      await sleep(850);

      while (true) {
        check(task);
        if (!pane.isConnected) throw new Error("Instagram a remplacé le fil. Relance le passage.");
        const frame = pane.getBoundingClientRect();
        const all = menus();
        const own = [...all].filter(([button, author]) => {
          if (author !== ACCOUNT || !pane.contains(button)) return false;
          const rect = button.getBoundingClientRect();
          return rect.height > 0 && rect.bottom > frame.top && rect.top < frame.bottom;
        });

        if (scanning) {
          for (const [button] of own) {
            if (seen.has(button)) continue;
            seen.add(button);
            estimate++;
          }
          render();
        } else if (own.length) {
          topAttempts = 0;
          status(activeTitle, "Retrait du prochain message et vérification dans le fil…");
          await withdraw(task, own.at(-1)[0]);
          const since = performance.now();
          while (performance.now() - since < Number($("#pace").value) * 1000) {
            check(task);
            const left = Math.ceil(Number($("#pace").value) - (performance.now() - since) / 1000);
            status(activeTitle, `Prochain retrait dans ${Math.max(1, left)} s.`);
            await sleep(200);
          }
          continue;
        }

        status(activeTitle, "Parcours de l’historique, du plus récent au plus ancien…");
        const before = pane.scrollTop;
        const height = pane.scrollHeight;
        const first = all.keys().next().value;
        const step = Math.max(1, Math.floor(pane.clientHeight * 0.6));
        pane.scrollBy({ top: -step, behavior: "instant" });
        await sleep(500);
        check(task);

        const changed = () => Math.abs(pane.scrollTop - before) > 1 ||
          pane.scrollHeight !== height || menus().keys().next().value !== first;
        if (changed()) {
          topAttempts = 0;
          continue;
        }

        status(activeTitle, `Chargement de l’historique ancien · essai ${topAttempts + 1}/4.`);
        if (await waitFor(task, changed, 3000)) {
          topAttempts = 0;
          continue;
        }
        if (++topAttempts >= 4) break;
        pane.scrollBy({ top: Math.min(120, step), behavior: "instant" });
        await sleep(180);
        check(task);
        pane.scrollTop = before;
        await sleep(300);
      }

      check(task);
      status(scanning ? "Scan terminé" : "Passage terminé",
        scanning
          ? `Environ ${estimate} message(s) de @${ACCOUNT} repéré(s) dans l’historique chargé.`
          : `${removed} retrait(s) vérifié(s). Instagram n’a chargé aucune portion plus ancienne.`);
    } catch (error) {
      if (job === task) status("Interrompu", error.message);
    } finally {
      if (job === task) {
        job = null;
        render();
      }
    }
  }

  $("#scan").onclick = () => {
    sync();
    if (armed) {
      armed = false;
      status("Conversation prête", "Tu peux scanner ce fil ou lancer le nettoyage.");
    } else {
      void run("scan");
    }
  };

  $("#clean").onclick = () => {
    sync();
    if (!current || job) return;
    if (armed) return void run("clean");
    armed = true;
    status("Confirmer cette conversation",
      `Retirer définitivement les messages de @${ACCOUNT} dans le fil ${current}, pour tous les participants ?`);
  };

  $("#stop").onclick = () => {
    if (!job) return;
    const cleaning = job.type === "clean";
    job = null;
    revision++;
    status("Arrêté", cleaning
      ? "Le parcours est arrêté. Si une confirmation Instagram est ouverte, clique sur Annuler. Un retrait déjà envoyé peut encore se terminer."
      : "Le compteur affiche l’estimation partielle du scan.");
  };
})();
