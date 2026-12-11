(() => {
  "use strict";

  const ID = "insta-cleaner-graphql-v4";
  const DOC_LIST = "40483612347953686";   // IGDMessageListOffMsysQuery
  const DOC_UNSEND = "26948700068153789"; // IGDMessageUnsendDialogOffMsysMutation
  const INITIAL_CONCURRENCY = 40;         // 40 workers simultanés HTTP/2
  const CONTROL = 'button,[role="button"],[role="menuitem"]';
  const PREFIXES = ["voir plus d'options pour le message de ", "see more options for message from "];
  const REMOVE = ["retirer", "annuler l'envoi", "annuler l'envoi du message", "unsend", "remove"];
  const CONFIRM_TITLES = ["retirer le message ?", "retirer le message?", "unsend message?", "remove message?"];
  const CANCEL = ["annuler", "cancel"];
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const cookie = name => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] || "";
  const thread = () => location.pathname.match(/^\/direct\/t\/([^/]+)\/?$/)?.[1] || "";
  const norm = value => (value || "").replaceAll("’", "'").replace(/\s+/g, " ").trim().toLowerCase();
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const s = n => (n === 1 ? "" : "s");

  if (location.origin !== "https://www.instagram.com") {
    return console.warn("[InstaCleaner] Open Instagram in this tab first.");
  }
  const ME = cookie("ds_user_id");
  if (!ME) return console.warn("[InstaCleaner] Log in to instagram.com first.");

  /* ---------- Spy: learns request parameters from the page's own traffic ---------- */

  const S = (window.__igc = window.__igc || { tpl: null, headers: {}, threads: {}, longIds: {}, hooked: false });

  function extractParams() {
    if (S.tpl) return true;
    const html = document.documentElement.innerHTML;
    const dtsgMatch = html.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/)
                   || html.match(/"dtsg":\{"token":"([^"]+)"/)
                   || html.match(/name="fb_dtsg"\s+value="([^"]+)"/);
    if (!dtsgMatch) return false;

    const appIdMatch = html.match(/"appId":"(\d+)"/) || html.match(/"X-IG-App-ID":"(\d+)"/);
    const lsdMatch = html.match(/"LSD",\[\],\{"token":"([^"]+)"/);

    const p = new URLSearchParams({
      av: ME,
      __user: "0",
      __a: "1",
      fb_dtsg: dtsgMatch[1],
      ...(lsdMatch ? { lsd: lsdMatch[1] } : {}),
    });

    S.tpl = p.toString();
    S.headers = {
      "x-ig-app-id": appIdMatch ? appIdMatch[1] : "936619743392459",
      "x-fb-lsd": lsdMatch ? lsdMatch[1] : "",
      "x-csrftoken": cookie("csrftoken"),
    };
    return true;
  }
  extractParams();

  function learn(body, headers) {
    const p = new URLSearchParams(body);
    if (!p.get("fb_dtsg")) return;
    S.tpl = p.toString();
    S.headers = { ...headers };
    let v = {};
    try { v = JSON.parse(p.get("variables") || "{}"); } catch {}
    const name = p.get("fb_api_req_friendly_name");
    const t = thread();
    if (!t) return;
    if (name === "IGDMessageListOffMsysQuery" && v.id) S.threads[t] = String(v.id);
    if (name === "IGDMessageUnsendDialogOffMsysMutation" && v.send_data?.thread_id) {
      S.longIds[t] = String(v.send_data.thread_id);
    }
  }

  if (!S.hooked) {
    S.hooked = true;
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    S.restoreXHR = () => {
      XMLHttpRequest.prototype.open = origOpen;
      XMLHttpRequest.prototype.send = origSend;
      XMLHttpRequest.prototype.setRequestHeader = origSetHeader;
    };
    XMLHttpRequest.prototype.open = function (method, url) {
      this._u = String(url);
      this._h = {};
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.setRequestHeader = function (key, value) {
      if (this._h) this._h[String(key).toLowerCase()] = value;
      return origSetHeader.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
      try {
        if (this._u?.includes("/api/graphql") && typeof body === "string") learn(body, this._h);
      } catch {}
      return origSend.apply(this, arguments);
    };
  }

  const previous = document.getElementById(ID);
  if (previous) {
    previous.dispatchEvent(new Event("expand"));
    return;
  }

  /* ---------- GraphQL ---------- */

  let reqCounter = 0;
  let totalHttpReqs = 0;

  async function gql(task, name, doc, variables) {
    check(task);
    totalHttpReqs++;
    const p = new URLSearchParams(S.tpl);
    p.set("fb_api_req_friendly_name", name);
    p.set("doc_id", doc);
    p.set("variables", JSON.stringify(variables));
    p.set("__req", (parseInt(p.get("__req") || "1", 36) + ++reqCounter).toString(36));

    let res;
    try {
      res = await fetch("/api/graphql", {
        method: "POST",
        credentials: "include",
        signal: task.abort.signal,
        headers: {
          ...S.headers,
          "content-type": "application/x-www-form-urlencoded",
          "x-fb-friendly-name": name,
        },
        body: p.toString(),
      });
    } catch (netErr) {
      if (netErr.name === "AbortError" || task.stopped) {
        throw Object.assign(new Error("Stopped."), { stop: true });
      }
      console.error("[InstaCleaner] Erreur réseau :", netErr);
      return null;
    }

    check(task);

    if (res.status === 429) {
      const elapsedSec = ((performance.now() - startTs) / 1000).toFixed(2);
      const rps = (totalHttpReqs / Math.max(0.05, elapsedSec)).toFixed(1);
      const err = new Error(`HTTP 429 atteint après ${removed} suppressions (${totalHttpReqs} req) en ${elapsedSec}s (${rps} req/s)`);
      err.is429 = true;
      throw err;
    }

    const text = await res.text();
    check(task);

    let json = null;
    try { json = JSON.parse(text.replace(/^for \(;;\);/, "").split("\n")[0]); } catch {}

    if (!res.ok || !json) {
      console.error(`[InstaCleaner] HTTP ${res.status} (${name})`, text.slice(0, 300));
      return null;
    }

    if (json.errors?.length && !json.data) {
      const msg = json.errors[0]?.message || "unknown error";
      if (/rate|limit|too many|temporar/i.test(JSON.stringify(json.errors))) {
        const elapsedSec = ((performance.now() - startTs) / 1000).toFixed(2);
        const rps = (totalHttpReqs / Math.max(0.05, elapsedSec)).toFixed(1);
        const err = new Error(`Rate Limit GraphQL (${msg}) après ${removed} suppressions (${totalHttpReqs} req) en ${elapsedSec}s (${rps} req/s)`);
        err.is429 = true;
        throw err;
      }
      console.error(`[InstaCleaner] GraphQL Error (${name}):`, json.errors);
      return null;
    }
    return json;
  }

  function parsePage(json) {
    const m = json?.data?.fetch__SlideThread?.as_ig_direct_thread?.slide_messages;
    if (!m) return null;
    return {
      nodes: (m.edges || []).map(e => e.node).filter(Boolean),
      next: m.page_info?.has_next_page ? m.page_info.end_cursor : null,
    };
  }

  const listVars = (id, after, first) => ({
    after, before: null, first, last: null,
    newer_than_message_id: null, older_than_message_id: null, id,
    __relay_internal__pv__IGDInitialMessagePageCountrelayprovider: 20,
    __relay_internal__pv__IGDStoryReplyGroupingEnabledrelayprovider: false,
  });

  async function scanAll(task, fbid, silent = false) {
    const mine = [];
    const seen = new Set();
    const others = new Set();
    let me = "";
    let cursor = null;
    let first = 100;

    while (true) {
      check(task);
      let page = null;
      try {
        const raw = await gql(task, "IGDMessageListOffMsysQuery", DOC_LIST, listVars(fbid, cursor, first));
        page = parsePage(raw);
      } catch (e) {
        if (e.stop || e.is429) throw e;
        console.error("[InstaCleaner] Erreur scan :", e);
      }
      check(task);
      if (!page && first > 20) {
        first = first === 100 ? 50 : 20;
        continue;
      }
      if (!page) {
        console.error("[InstaCleaner] Impossible de lire la page de conversation.");
        break;
      }

      for (const n of page.nodes) {
        const author = String(n.sender?.igid || "");
        const username = n.sender?.user_dict?.username;
        if (author !== ME) {
          if (username) others.add(username);
          continue;
        }
        if (username) me = username;
        if (n.tombstone_reason || seen.has(n.message_id)) continue;
        seen.add(n.message_id);
        mine.push({ id: n.message_id, text: n.text_body || `[${n.content_type}]` });
      }

      found = mine.length;
      if (!silent) {
        set("scanning", String(found), "messages found so far");
      }

      if (!page.next) break;
      cursor = page.next;
    }

    return { mine, others: [...others], me };
  }

  /* ---------- Automatic learning through the page UI ---------- */

  async function waitUntil(task, read, timeout = 6500) {
    const end = performance.now() + timeout;
    do {
      check(task);
      const result = read();
      if (result) return result;
      await sleep(40);
    } while (performance.now() < end);
  }

  function menus() {
    const result = new Map();
    for (const el of document.querySelectorAll("[aria-label]")) {
      const label = norm(el.getAttribute("aria-label"));
      const prefix = PREFIXES.find(p => label.startsWith(p));
      if (!prefix) continue;
      const button = el.closest(CONTROL);
      if (button) result.set(button, label.slice(prefix.length));
    }
    return result;
  }

  function paneFor(button) {
    let pane = button?.parentElement;
    while (pane && !/^(auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (!pane || pane === document.body || pane === document.documentElement) return null;
    return pane;
  }

  function action(zone, labels) {
    const matches = [...zone.querySelectorAll(CONTROL)].filter(el =>
      visible(el) && labels.includes(norm(el.innerText || el.getAttribute("aria-label"))));
    const controls = matches.filter(el => !matches.some(child => child !== el && el.contains(child)));
    return controls[0];
  }

  function confirmation() {
    for (const heading of document.querySelectorAll('h1,h2,h3,[role="heading"],span,div')) {
      if (heading.childElementCount > 2 ||
          !CONFIRM_TITLES.includes(norm(heading.textContent)) || !visible(heading)) continue;
      for (let box = heading.parentElement; box && box !== document.body; box = box.parentElement) {
        if (action(box, CANCEL)) return action(box, REMOVE);
      }
    }
  }

  async function autoFbid(task) {
    const any = await waitUntil(task, () => menus().keys().next().value, 3000);
    const pane = any && paneFor(any);
    if (!pane) return null;
    for (let i = 0; i < 14 && !S.threads[current]; i++) {
      pane.scrollBy({ top: -Math.max(200, Math.floor(pane.clientHeight * 0.9)), behavior: "instant" });
      await sleep(200);
      check(task);
    }
    return S.threads[current] || null;
  }

  async function learnLongId(task, username) {
    const wanted = norm(username);
    const own = () => [...menus()].filter(([b, a]) => a === wanted && visible(b)).map(([b]) => b);
    let button = await waitUntil(task, () => own().at(-1), 2500);
    if (!button) {
      const any = menus().keys().next().value;
      const pane = any && paneFor(any);
      for (let i = 0; pane && i < 40 && !button; i++) {
        pane.scrollBy({ top: -Math.max(200, Math.floor(pane.clientHeight * 0.9)), behavior: "instant" });
        await sleep(200);
        button = own().at(-1);
      }
    }
    if (!button) {
      console.error("[InstaCleaner] Impossible de trouver un de tes messages à l'écran pour capturer le thread_id.");
      return false;
    }
    button.click();
    const remove = await waitUntil(task, () => action(document, REMOVE));
    if (!remove) {
      console.error("[InstaCleaner] Bouton Retirer introuvable.");
      return false;
    }
    remove.click();
    const submit = await waitUntil(task, confirmation);
    if (!submit) {
      console.error("[InstaCleaner] Fenêtre de confirmation introuvable.");
      return false;
    }
    submit.click();
    if (!await waitUntil(task, () => S.longIds[current], 6000)) {
      console.error("[InstaCleaner] Échec de capture du thread_id.");
      return false;
    }
    return true;
  }

  /* ---------- UI ---------- */

  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647";
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });

  root.innerHTML = `
    <style>
      *{box-sizing:border-box;margin:0}
      [hidden]{display:none!important}
      section{font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef2f6;
        background:#0f1318;border:1px solid #2a323c;border-radius:20px;box-shadow:0 20px 60px #000a;
        width:300px;overflow:hidden;--accent:#7ee0b9}
      header{display:flex;align-items:center;gap:6px;padding:12px 12px 12px 16px;cursor:grab;
        user-select:none;touch-action:none}
      header:active{cursor:grabbing}
      .dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--accent);box-shadow:0 0 10px var(--accent)}
      strong{flex:none;font-size:13px;font-weight:650;letter-spacing:.3px;margin-left:2px}
      #who{margin-left:auto;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font-size:12px;color:#8f9baa;background:#181e26;border-radius:99px;padding:3px 9px}
      .hdr-btns{display:flex;align-items:center;gap:2px;margin-left:auto}
      #who:not([hidden]) + .hdr-btns{margin-left:4px}
      button{font:inherit;cursor:pointer;color:#eef2f6;background:transparent;border:0;border-radius:12px;
        transition:background .15s,transform .05s}
      button:focus-visible{outline:2px solid #9de7ff;outline-offset:2px}
      button:active:not(:disabled){transform:translateY(1px)}
      button:disabled{opacity:.4;cursor:default}
      .icon-btn{width:28px;height:28px;color:#8f9baa;display:grid;place-items:center;border-radius:10px}
      .icon-btn:hover{background:#1c232c;color:#eef2f6}
      #close:hover{background:#3a1d24;color:#ff8b8b}
      .chev{transition:transform .2s ease}
      section.minimized .chev{transform:rotate(180deg)}
      section.minimized main{display:none}
      main{padding:6px 18px 18px}
      .row{display:flex;align-items:center;gap:12px;min-height:50px}
      .spinner{flex:none;width:22px;height:22px;border-radius:50%;border:3px solid #2b3a44;
        border-top-color:var(--accent);animation:spin .8s linear infinite}
      @keyframes spin{to{transform:rotate(360deg)}}
      #big{font:700 38px/1.1 system-ui,sans-serif;font-variant-numeric:tabular-nums;color:var(--accent);
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #sub{margin-top:4px;color:#93a0af;overflow-wrap:anywhere}
      .actions{display:flex;gap:8px;margin-top:18px}
      .actions button{padding:11px 14px;font-weight:600}
      #primary{flex:1.5;color:#0c1f17;background:var(--accent)}
      #primary:hover:not(:disabled){filter:brightness(1.1)}
      #secondary{flex:1;background:#1a2028;color:#c9d2dc}
      #secondary:hover{background:#232b35}
      #primary.ghost{background:#1a2028;color:#eef2f6}
      #primary.ghost:hover:not(:disabled){background:#232b35;filter:none}
      [data-phase="confirm"],[data-phase="paused"],[data-phase="stopped"]{--accent:#ffbf69}
      [data-phase="error"]{--accent:#ff7b7b}
      [data-phase="scanning"],[data-phase="cleaning"]{--accent:#6fd3ee}
      [data-phase="idle"] #big{color:#eef2f6;font-size:26px}
    </style>
    <section id="card" data-phase="idle">
      <header id="drag">
        <span class="dot"></span><strong>Insta Cleaner</strong>
        <span id="who" hidden></span>
        <div class="hdr-btns">
          <button id="min" class="icon-btn" aria-label="Minimize" title="Réduire">
            <svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>
          <button id="close" class="icon-btn" aria-label="Close" title="Fermer et nettoyer">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </header>
      <main>
        <div class="row"><div class="spinner" id="spinner" hidden></div><div id="big"></div></div>
        <div id="sub"></div>
        <div class="actions">
          <button id="primary"></button><button id="secondary" hidden></button>
        </div>
      </main>
    </section>`;

  const $ = sel => root.querySelector(sel);
  const baseTitle = document.title;

  let current = null;
  let job = null;
  let lastRun = "scan";
  let phase = "idle";
  let vBig = "";
  let vSub = "";
  let found = null;
  let removed = 0;
  let failed = 0;
  let total = 0;
  let startTs = 0;
  let endTs = 0;
  let scanned = null;
  let remainingIds = null; // Liste des IDs restants en cas de Stop/Resume
  let destroyed = false;

  function set(nextPhase, big, sub) {
    if (destroyed) return;
    phase = nextPhase;
    vBig = big;
    vSub = sub;
    render();
  }

  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + i * 0.18;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.45);
      });
    } catch {}
  }

  function getActiveChatName() {
    if (!current) return "";
    const ignored = new Set(["direct", "explore", "reels", "accounts", "stories", "p", "reel"]);
    for (const a of document.querySelectorAll('a[href^="/"]')) {
      const rect = a.getBoundingClientRect();
      if (rect.top < 0 || rect.top > 110 || rect.left < innerWidth * 0.25) continue;
      const slug = a.getAttribute("href").split("/").filter(Boolean)[0];
      if (slug && !ignored.has(slug)) {
        const displayName = a.innerText?.trim().split("\n")[0];
        if (displayName && displayName.toLowerCase() !== slug.toLowerCase()) {
          return displayName;
        }
        return "@" + slug;
      }
    }
    const authors = [...new Set(menus().values())];
    if (authors.length === 1) return authors[0];
    if (scanned?.thread === current && scanned.others.length) {
      return scanned.others.map(u => "@" + u).join(", ");
    }
    return `#${current.slice(0, 8)}…`;
  }

  function render() {
    if (destroyed) return;
    const processed = removed + failed;
    const pct = total ? Math.min(100, Math.round(processed / total * 100)) : 0;
    const names = getActiveChatName();

    $("#card").dataset.phase = phase;
    $("#who").hidden = !names;
    $("#who").textContent = names;
    $("#who").title = names;
    $("#spinner").hidden = phase !== "scanning";
    $("#big").textContent = vBig;
    $("#sub").textContent = vSub;

    const primary = $("#primary");
    const secondary = $("#secondary");
    primary.className = "";
    secondary.hidden = true;
    primary.disabled = false;
    switch (phase) {
      case "idle":
        primary.textContent = "Scan chat";
        primary.disabled = !current;
        break;
      case "scanning":
      case "cleaning":
      case "paused":
        primary.textContent = "Stop";
        primary.className = "ghost";
        break;
      case "ready":
        primary.textContent = "Delete all";
        secondary.textContent = "Rescan";
        secondary.hidden = false;
        break;
      case "confirm":
        primary.textContent = "Yes, delete";
        secondary.textContent = "Cancel";
        secondary.hidden = false;
        break;
      case "done":
        primary.textContent = "Verify";
        primary.className = "ghost";
        secondary.textContent = "Close";
        secondary.hidden = false;
        break;
      case "stopped":
        primary.textContent = "Resume";
        secondary.textContent = "Rescan";
        secondary.hidden = false;
        break;
      case "error":
        primary.textContent = "Retry";
        break;
    }

    const tab = phase === "cleaning" || phase === "paused" ? `⏳ ${pct}% · ${baseTitle}`
      : phase === "scanning" ? `🔍 ${found ?? 0} · ${baseTitle}`
      : phase === "done" ? `✓ Done · ${baseTitle}` : baseTitle;
    if (document.title !== tab) document.title = tab;
  }

  function idleView() {
    if (!current) return set("idle", "No chat", "Open a conversation to begin.");
    set("idle", "Ready", "Scan this chat to count your messages.");
  }

  function abortCurrentJob() {
    if (!job) return;
    job.stopped = true;
    try { job.abort.abort(); } catch {}
    job = null;
  }

  function sync() {
    if (destroyed) return;
    const next = thread();
    if (next === current) {
      if (phase === "idle" && !job) idleView();
      else render();
      return;
    }
    abortCurrentJob();
    current = next;
    found = null;
    removed = failed = total = 0;
    startTs = endTs = 0;
    scanned = null;
    remainingIds = null;
    idleView();
  }

  function toggleMinimize(forceState) {
    const card = $("#card");
    const next = typeof forceState === "boolean" ? forceState : !card.classList.contains("minimized");
    card.classList.toggle("minimized", next);
    $("#min").setAttribute("aria-label", next ? "Expand" : "Minimize");
    $("#min").title = next ? "Agrandir" : "Réduire";
  }

  function destroy() {
    destroyed = true;
    abortCurrentJob();
    clearInterval(syncInterval);
    window.removeEventListener("popstate", sync);
    document.title = baseTitle;
    if (S.restoreXHR) S.restoreXHR();
    delete window.__igc;
    host.remove();
  }

  $("#min").onclick = () => toggleMinimize();
  $("#close").onclick = () => destroy();
  host.addEventListener("expand", () => toggleMinimize(false));

  function draggable(handle) {
    handle.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const rect = host.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      const startX = e.clientX;
      const startY = e.clientY;
      let moved = false;
      handle.setPointerCapture(e.pointerId);
      const move = ev => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
        moved = true;
        const w = host.offsetWidth;
        const h = host.offsetHeight;
        const x = Math.min(Math.max(0, ev.clientX - dx), innerWidth - w);
        const y = Math.min(Math.max(0, ev.clientY - dy), innerHeight - h);
        host.style.left = `${x}px`;
        host.style.top = `${y}px`;
        host.style.right = "auto";
        host.style.bottom = "auto";
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }
  draggable($("#drag"));

  const syncInterval = setInterval(sync, 400);
  window.addEventListener("popstate", sync);
  sync();

  function check(task) {
    if (destroyed || task.stopped || job !== task || thread() !== task.thread) {
      throw Object.assign(new Error("Stopped."), { stop: true });
    }
  }

  /* ---------- Work ---------- */

  async function findThread(task) {
    const fbid = S.threads[current] || await autoFbid(task);
    const candidates = [...new Set([fbid, current].filter(Boolean))];
    for (const id of candidates) {
      try {
        const result = await scanAll(task, id);
        if (result.mine.length > 0 || result.others.length > 0 || result.me) {
          S.threads[current] = id;
          return result;
        }
      } catch (e) {
        if (e.stop || e.is429) throw e;
        console.error(`[InstaCleaner] Échec sur candidate ID ${id}:`, e);
      }
    }
    console.error("[InstaCleaner] Impossible d'identifier le thread_id. Scrolle un peu vers le haut dans le chat.");
    return { mine: [], others: [], me: "" };
  }

  function progress() {
    if (destroyed || !job || job.stopped) return;
    const processed = removed + failed;
    const pct = total ? Math.min(100, Math.round(processed / total * 100)) : 0;
    const elapsedSec = Math.max(0.05, (performance.now() - startTs) / 1000);
    const rps = (totalHttpReqs / elapsedSec).toFixed(1);
    set("cleaning", `${pct}%`, `${processed} / ${total} · ${rps} req/s (${INITIAL_CONCURRENCY} workers)`);
  }

  async function run(type, isResume = false) {
    sync();
    if (destroyed || !current || job) return;
    if (!S.tpl && !extractParams()) {
      set("scanning", "…", "Initializing");
      const any = menus().keys().next().value;
      const pane = any && paneFor(any);
      if (pane) {
        pane.scrollBy({ top: -150, behavior: "instant" });
        await sleep(400);
      }
      if (!S.tpl) {
        console.error("[InstaCleaner] Impossible de récupérer fb_dtsg. Scrolle la conversation.");
        return idleView();
      }
    }

    lastRun = type;
    const task = { type, thread: current, stopped: false, abort: new AbortController() };
    job = task;

    if (!isResume) {
      removed = failed = total = totalHttpReqs = 0;
      remainingIds = null;
    } else {
      totalHttpReqs = 0;
    }
    startTs = performance.now();
    endTs = 0;
    if (type === "scan") found = 0;

    try {
      let result;
      let queue;

      if (type === "clean" && isResume && remainingIds?.length) {
        queue = [...remainingIds];
      } else if (type === "clean" && scanned?.thread === current && scanned.result) {
        result = scanned.result;
        queue = [...result.mine];
      } else {
        set("scanning", "0", "messages found so far");
        result = await findThread(task);
        scanned = { thread: current, others: result.others, result };
        queue = [...result.mine];
      }

      if (type === "scan") {
        found = result.mine.length;
        endTs = performance.now();
        const scanSec = ((endTs - startTs) / 1000).toFixed(2);
        if (!found) return set("done", "Clean", `0 message (${scanSec}s)`);
        return set("ready", String(found), `message${s(found)} trouvé${s(found)} en ${scanSec}s`);
      }

      scanned = { thread: current, others: scanned?.others || result?.others || [], result: null };
      startTs = performance.now();
      totalHttpReqs = 0;

      if (!S.longIds[current]) {
        set("cleaning", "…", "Preparing");
        if (!result?.me) {
          console.error("[InstaCleaner] Aucun de tes messages trouvé pour récupérer le longId.");
          return idleView();
        }
        const ok = await learnLongId(task, result.me);
        if (!ok) return idleView();
        removed = 1;
        result = await scanAll(task, S.threads[current], true);
        queue = [...result.mine];
      }

      if (!isResume) {
        total = removed + queue.length;
        found = total;
      }
      remainingIds = queue;
      const doneSet = new Set();
      progress();

      const worker = async () => {
        while (true) {
          check(task);
          const item = queue.shift();
          if (!item) break;

          const res = await gql(task, "IGDMessageUnsendDialogOffMsysMutation", DOC_UNSEND, {
            message_id: item.id,
            send_data: { thread_id: S.longIds[current] },
          });

          check(task);

          if (res?.data?.direct_unsend_message === true) {
            removed++;
            doneSet.add(item.id);
          } else {
            failed++;
            doneSet.add(item.id);
            console.error(`[InstaCleaner] Échec suppression msg ${item.id}`, res);
          }
          // Met à jour la liste restante en cas de Stop
          remainingIds = remainingIds.filter(m => !doneSet.has(m.id));
          progress();
        }
      };

      await Promise.all(Array.from({ length: INITIAL_CONCURRENCY }, () => worker()));

      check(task);
      remainingIds = null;
      endTs = performance.now();
      const totalSec = ((endTs - startTs) / 1000).toFixed(2);
      const rps = (totalHttpReqs / Math.max(0.05, totalSec)).toFixed(1);
      set("done", "Done", `${removed} deleted in ${totalSec}s (${rps} req/s)` + (failed ? ` · ${failed} failed (voir console)` : ""));
      chime();
    } catch (error) {
      if (!destroyed && job === task && !error.stop) {
        task.stopped = true;
        try { task.abort.abort(); } catch {}
        endTs = performance.now();
        if (error.is429) {
          set("error", "429 Rate Limit", error.message);
        } else {
          console.error("[InstaCleaner] Erreur fatale :", error);
          idleView();
        }
      }
    } finally {
      if (job === task) job = null;
      render();
    }
  }

  function stop() {
    if (!job) return;
    const cleaning = job.type === "clean";
    abortCurrentJob();
    endTs = performance.now();
    if (cleaning) {
      const left = remainingIds ? remainingIds.length : Math.max(0, total - removed - failed);
      set("stopped", "Stopped", `${removed} deleted · ${left} left`);
    } else {
      found = null;
      idleView();
    }
  }

  $("#primary").onclick = () => {
    sync();
    switch (phase) {
      case "idle": return void run("scan");
      case "scanning": case "cleaning": case "paused": return stop();
      case "ready": return set("confirm", "Delete?", `${found} message${s(found)}, for everyone. This can't be undone.`);
      case "confirm": return void run("clean", false);
      case "done": return void run("scan");
      case "stopped": return void run("clean", true);
      case "error": return void run(lastRun, lastRun === "clean" && !!remainingIds?.length);
    }
  };

  $("#secondary").onclick = () => {
    sync();
    switch (phase) {
      case "ready": case "stopped": return void run("scan");
      case "confirm": return set("ready", String(found), `message${s(found)} · prêt`);
      case "done": return destroy();
    }
  };
})();