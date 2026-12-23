(() => {
  "use strict";

  const ID = "insta-cleaner-graphql-v4";
  const DOC_LIST = "40498074069838002";   // IGDMessageListOffMsysQuery
  const DOC_UNSEND = "26948700068153789"; // IGDMessageUnsendDialogOffMsysMutation
  const INITIAL_CONCURRENCY = 40;
  const MIN_CONCURRENCY = 2;
  const RATE_LIMIT_PAUSE_MS = [30000, 60000, 120000, 300000]; // pause croissante à chaque 429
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

  /* ---------- Passive request observation & Relay Jump Interceptor ---------- */

  const S = (window.__igc = window.__igc || {
    tpl: null,
    headers: {},
    threads: {},
    longIds: {},
    pageThreadIds: {},
    jumpHijack: null,
    hooked: false,
  });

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
    if (typeof body !== "string") return;
    const p = new URLSearchParams(body);
    if (!p.get("fb_dtsg")) return;
    S.tpl = p.toString();
    if (headers && Object.keys(headers).length) {
      S.headers = { ...S.headers, ...headers };
    }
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

  function isSlideMessagePagination(body) {
    if (typeof body !== "string") return false;
    const p = new URLSearchParams(body);
    const name = p.get("fb_api_req_friendly_name") || "";
    const vars = p.get("variables") || "";
    return (name.includes("IGDMessageList") || name.includes("SlideThread")) &&
           (vars.includes('"after"') || vars.includes('"before"') || vars.includes('"id"'));
  }

  if (!S.hooked) {
    S.hooked = true;
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    const origFetch = window.fetch;

    // The script's own requests skip the hook: it must only learn ids from Instagram's requests, never from its own guesses.
    S.fetch = (...args) => origFetch.apply(window, args);
    S.restoreNetwork = () => {
      XMLHttpRequest.prototype.open = origOpen;
      XMLHttpRequest.prototype.send = origSend;
      XMLHttpRequest.prototype.setRequestHeader = origSetHeader;
      window.fetch = origFetch;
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
        if (this._u?.includes("/api/graphql") && typeof body === "string") {
          learn(body, this._h);
          if (S.jumpHijack && isSlideMessagePagination(body)) {
            const hijack = S.jumpHijack;
            S.jumpHijack = null;
            hijack.getPayload().then(payload => {
              if (!payload) return origSend.call(this, body);
              hijack.consumed = true;
              Object.defineProperty(this, "readyState", { get: () => 4 });
              Object.defineProperty(this, "status", { get: () => 200 });
              Object.defineProperty(this, "statusText", { get: () => "OK" });
              Object.defineProperty(this, "responseText", { get: () => payload });
              Object.defineProperty(this, "response", { get: () => payload });
              setTimeout(() => {
                this.dispatchEvent(new Event("readystatechange"));
                this.dispatchEvent(new Event("load"));
                this.dispatchEvent(new Event("loadend"));
              }, 10);
            }).catch(() => origSend.call(this, body));
            return;
          }
        }
      } catch {}
      return origSend.apply(this, arguments);
    };

    window.fetch = async function (input, init) {
      const url = typeof input === "string" ? input : input?.url || "";
      let body = typeof init?.body === "string" ? init.body : "";
      if (!body && input instanceof Request && url.includes("/api/graphql")) {
        try { body = await input.clone().text(); } catch {}
      }

      if (url.includes("/api/graphql") && body) {
        try {
          const hdrs = {};
          const rawHeaders = init?.headers || (input instanceof Request ? input.headers : null);
          if (rawHeaders) {
            if (rawHeaders instanceof Headers) {
              rawHeaders.forEach((v, k) => { hdrs[k.toLowerCase()] = v; });
            } else {
              for (const [k, v] of Object.entries(rawHeaders)) hdrs[k.toLowerCase()] = v;
            }
          }
          learn(body, hdrs);

          if (S.jumpHijack && isSlideMessagePagination(body)) {
            const hijack = S.jumpHijack;
            S.jumpHijack = null;
            const payload = await hijack.getPayload();
            if (payload) {
              hijack.consumed = true;
              return new Response(payload, {
                status: 200,
                headers: { "content-type": "application/json; charset=utf-8" },
              });
            }
          }
        } catch {}
      }

      return origFetch.apply(this, arguments);
    };
  }

  function harvestThreadCandidatesFromFiber() {
    const prioritized = new Set();
    const secondary = new Set();
    const roots = [
      document.querySelector('[role="main"]'),
      document.querySelector('[role="grid"]'),
      document.body,
    ].filter(Boolean);

    const seenObjs = new WeakSet();

    function scanObj(obj, depth = 0) {
      if (!obj || typeof obj !== "object" || depth > 5 || seenObjs.has(obj)) return;
      seenObjs.add(obj);
      for (const [k, v] of Object.entries(obj)) {
        const strVal = (typeof v === "string" && /^\d{10,25}$/.test(v))
          ? v
          : (typeof v === "number" && Number.isSafeInteger(v) && v > 1e11)
            ? String(v)
            : null;

        if (strVal && strVal !== ME) {
          if (/thread|fbid|msys|chat|conversation/i.test(k)) {
            prioritized.add(strVal);
          } else if (/id|pk|key|target/i.test(k)) {
            secondary.add(strVal);
          }
        } else if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Element)) {
          scanObj(v, depth + 1);
        }
      }
    }

    for (const rootEl of roots) {
      const elements = [rootEl, ...rootEl.querySelectorAll("*")].slice(0, 140);
      for (const el of elements) {
        const fk = Object.keys(el).find(k => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
        if (!fk) continue;
        let fiber = el[fk];
        for (let d = 0; fiber && d < 22; d++, fiber = fiber.return) {
          if (fiber.memoizedProps) scanObj(fiber.memoizedProps);
          if (fiber.memoizedState) scanObj(fiber.memoizedState);
        }
      }
    }

    return [...prioritized, ...secondary];
  }

  const previous = document.getElementById(ID);
  if (previous) {
    previous.dispatchEvent(new Event("expand"));
    return;
  }

  /* ---------- GraphQL ---------- */

  // #region core (loaded as is by test/core.test.mjs)
  const fail = (message, flags) => Object.assign(new Error(message), flags);
  let cooldownUntil = 0;
  let lastStatus = 0;
  let ratePauseUntil = 0;
  let reqCounter = 0;
  let totalHttpReqs = 0;

  async function gql(task, name, doc, variables) {
    if (task) check(task);
    totalHttpReqs++;
    const p = new URLSearchParams(S.tpl);
    p.set("fb_api_req_friendly_name", name);
    p.set("doc_id", doc);
    p.set("variables", JSON.stringify(variables));
    p.set("__req", (parseInt(p.get("__req") || "1", 36) + ++reqCounter).toString(36));

    let res;
    let text;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await S.fetch("/api/graphql", {
          method: "POST",
          credentials: "include",
          signal: task?.abort?.signal,
          headers: {
            ...S.headers,
            "content-type": "application/x-www-form-urlencoded",
            "x-fb-friendly-name": name,
          },
          body: p.toString(),
        });
        text = await res.text();
        break;
      } catch (netErr) {
        if (netErr.name === "AbortError" || task?.stopped) throw fail("Stopped.", { stop: true });
        if (attempt >= 2) throw fail("Instagram can't be reached.", { isNet: true });
        await sleep(600 * (attempt + 1));
        if (task) check(task);
      }
    }

    if (task) check(task);
    lastStatus = res.status;

    if (res.status === 401) throw fail("Instagram refused the session. Reload the page, log in, then paste the script again.", { isAuth: true });

    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after"));
      if (retryAfter > 0) cooldownUntil = Date.now() + retryAfter * 1000;
      const elapsedSec = ((performance.now() - startTs) / 1000).toFixed(2);
      const rps = (totalHttpReqs / Math.max(0.05, elapsedSec)).toFixed(1);
      const err = new Error(`HTTP 429 after ${removed} deletions (${totalHttpReqs} requests) in ${elapsedSec}s (${rps} req/s)`);
      err.is429 = true;
      throw err;
    }

    let json = null;
    try { json = JSON.parse(text.replace(/^for \(;;\);/, "").split("\n")[0]); } catch {}

    if (!res.ok || !json) {
      return null;
    }

    if (json.errors?.length && !json.data) {
      const msg = json.errors[0]?.message || "unknown error";
      if (/rate|limit|too many|temporar/i.test(JSON.stringify(json.errors))) {
        const elapsedSec = ((performance.now() - startTs) / 1000).toFixed(2);
        const rps = (totalHttpReqs / Math.max(0.05, elapsedSec)).toFixed(1);
        const err = new Error(`GraphQL rate limit (${msg}) after ${removed} deletions (${totalHttpReqs} requests) in ${elapsedSec}s (${rps} req/s)`);
        err.is429 = true;
        throw err;
      }
      return json;
    }
    return json;
  }

  function parsePage(json) {
    const threadObj = json?.data?.fetch__SlideThread?.as_ig_direct_thread;
    const m = threadObj?.slide_messages;
    if (!m) return null;
    return {
      title: threadObj?.thread_title || threadObj?.title || "",
      threadId: threadObj?.thread_id || threadObj?.id || "",
      edges: m.edges || [],
      nodes: (m.edges || []).map(e => e.node).filter(Boolean),
      next: m.page_info?.has_next_page ? m.page_info.end_cursor : null,
      prev: m.page_info?.has_previous_page ? m.page_info.start_cursor : null,
      ids: Object.values(threadObj).filter(v => typeof v === "string" || typeof v === "number").map(String),
    };
  }

  const listVars = (id, after, first) => ({
    after, before: null, first, last: null,
    newer_than_message_id: null, older_than_message_id: null, id,
    __relay_internal__pv__IGDInitialMessagePageCountrelayprovider: 20,
    __relay_internal__pv__IGDStoryReplyGroupingEnabledrelayprovider: false,
  });

  function formatMsgDate(ts) {
    if (!ts) return "";
    const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const d = new Date(ms);
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" }) + " " +
           d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  async function scanAll(task, fbid, accept = () => true) {
    const rawMine = [];
    const seenMine = new Set();
    const seenAll = new Set();
    const others = new Set();
    let me = "";
    let threadTitle = "";
    let cursor = null;
    let first = 100;
    let validThread = false;
    let incomplete = false; // older messages exist but could not be read
    const ids = new Set();

    while (true) {
      check(task);
      const pageCursor = cursor;
      let page = null;
      try {
        const raw = await gql(task, "IGDMessageListOffMsysQuery", DOC_LIST, listVars(fbid, cursor, first));
        page = parsePage(raw);
      } catch (e) {
        if (e.stop || e.is429 || e.isAuth || !validThread) throw e;
        incomplete = true;
        break;
      }
      check(task);
      if (!page && first > 20) {
        first = first === 100 ? 50 : 20;
        continue;
      }
      if (!page) {
        incomplete = validThread;
        break;
      }

      const firstPage = !validThread;
      validThread = true;
      page.ids.forEach(id => ids.add(id));
      if (page.title && !threadTitle) threadTitle = page.title;
      if (page.threadId && /^\d{10,}$/.test(String(page.threadId))) {
        S.pageThreadIds[current] = String(page.threadId);
      }

      for (const n of page.nodes) {
        if (!n.tombstone_reason && n.message_id) {
          seenAll.add(n.message_id);
        }
        const author = String(n.sender?.igid || "");
        const username = n.sender?.user_dict?.username;
        if (author !== ME) {
          if (username) others.add(username);
          continue;
        }
        if (username) me = username;
        if (n.tombstone_reason || seenMine.has(n.message_id)) continue;
        seenMine.add(n.message_id);
        const ts = n.timestamp_ms || n.created_at || n.timestamp || null;
        rawMine.push({
          id: n.message_id,
          text: n.text_body || `[${n.content_type || "media"}]`,
          ts: ts ? Number(ts) : null,
          dateStr: formatMsgDate(ts),
          pageCursor,
        });
      }

      if (firstPage && !accept({ ids, seenAll, others })) return { valid: false };

      found = rawMine.length;
      scannedTotal = seenAll.size;
      set("scanning", String(found), "messages found so far", `/ ${scannedTotal}`);

      if (!page.next) break;
      if (page.next === cursor) {
        incomplete = true;
        break;
      }
      cursor = page.next;
    }

    const mine = rawMine.reverse().map((item, idx) => ({ ...item, index: idx }));
    return { valid: validThread, incomplete, fbid, mine, totalScanned: seenAll.size, others: [...others], me, title: threadTitle, ids, seenAll };
  }

  // Deletes every message of `queue`. `pending` always holds what is left, including requests cut off mid-flight.
  async function unsendAll(task, queue, threadId) {
    let badStreak = 0;

    // Sur 429 : tout le monde se met en pause (compte à rebours), la concurrence est divisée par deux,
    // puis les messages restants reprennent. Au moins le Retry-After demandé, même s'il dépasse le palier.
    let concurrency = INITIAL_CONCURRENCY;
    let active = 0;
    let pauses = 0;
    ratePauseUntil = 0;
    const onRateLimit = error => {
      if (Date.now() >= ratePauseUntil) {
        if (pauses >= RATE_LIMIT_PAUSE_MS.length) throw error;
        concurrency = Math.max(MIN_CONCURRENCY, Math.floor(concurrency / 2));
        ratePauseUntil = Date.now() + RATE_LIMIT_PAUSE_MS[pauses++];
        console.warn(`[InstaCleaner] ${error.message} · pause ${pauses}/${RATE_LIMIT_PAUSE_MS.length}, ${concurrency} parallel`);
      }
      // Kept in cooldownUntil too, so that Stop then Resume can't skip the wait.
      ratePauseUntil = cooldownUntil = Math.max(ratePauseUntil, cooldownUntil);
    };
    const waitPause = async () => {
      while (Date.now() < ratePauseUntil) {
        check(task);
        const left = Math.ceil((ratePauseUntil - Date.now()) / 1000);
        set("paused", `${removed}/${total}`, `Rate limited · resuming in ${left}s (${concurrency} parallel) · pause ${pauses}/${RATE_LIMIT_PAUSE_MS.length}`);
        await sleep(Math.min(500, ratePauseUntil - Date.now()));
      }
      check(task);
    };

    const worker = async () => {
      while (true) {
        check(task);
        await waitPause();
        if (active >= concurrency) {
          if (!queue.length) break; // whoever still holds a message puts it back and retries it itself
          await sleep(150);
          continue;
        }
        const item = queue.shift();
        if (!item) break;

        const sentBefore = item.sent;
        item.sent = true;
        let res;
        active++;
        try {
          res = await gql(task, "IGDMessageUnsendDialogOffMsysMutation", DOC_UNSEND, {
            message_id: item.id,
            send_data: { thread_id: threadId },
          });
        } catch (error) {
          if (!error.is429) throw error;
          item.sent = sentBefore; // turned away, not processed
          queue.unshift(item);
          onRateLimit(error);
          continue;
        } finally {
          active--;
        }
        check(task);

        if (!res) {
          // No usable answer (server error, HTML page): the message was not refused, so it stays pending.
          if (++badStreak >= 10) throw fail("Instagram keeps returning errors.", { isNet: true });
          if (!item.retried) {
            item.retried = true;
            await sleep(500);
            queue.push(item);
            continue;
          }
        } else {
          badStreak = 0;
        }

        if (res?.data?.direct_unsend_message === true) {
          removed++;
        } else if (res && sentBefore) {
          unsure++;
        } else {
          failed++;
          console.error(`[InstaCleaner] Failed to delete message ${item.id}`, res);
        }
        pending.delete(item.id);
        progress();
      }
    };
    await Promise.all(Array.from({ length: INITIAL_CONCURRENCY }, () => worker()));
  }
  // #endregion core

  /* ---------- Helpers ---------- */

  async function waitUntil(task, read, timeout = 3500) {
    const end = performance.now() + timeout;
    do {
      check(task);
      const result = read();
      if (result) return result;
      await sleep(30);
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

  function action(zone, labels, ignore) {
    const matches = [...zone.querySelectorAll(CONTROL)].filter(el =>
      !ignore?.has(el) && visible(el) && labels.includes(norm(el.innerText || el.getAttribute("aria-label"))));
    const controls = matches.filter(el => !matches.some(child => child !== el && el.contains(child)));
    return controls[0];
  }

  function confirmationBox() {
    for (const heading of document.querySelectorAll('h1,h2,h3,[role="heading"],span,div')) {
      if (heading.childElementCount > 2 ||
          !CONFIRM_TITLES.includes(norm(heading.textContent)) || !visible(heading)) continue;
      for (let box = heading.parentElement; box && box !== document.body; box = box.parentElement) {
        const cancelBtn = action(box, CANCEL);
        if (cancelBtn) return { box, removeBtn: action(box, REMOVE), cancelBtn };
      }
    }
    return null;
  }

  function extractMessageIdFromDom(el) {
    let cur = el;
    for (let depth = 0; cur && depth < 14; depth++, cur = cur.parentElement) {
      const fk = Object.keys(cur).find(k => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (!fk) continue;
      let fiber = cur[fk];
      for (let fDepth = 0; fiber && fDepth < 20; fDepth++, fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (!props || typeof props !== "object") continue;
        const candidates = [
          props.messageId,
          props.message_id,
          props.mid,
          props.id,
          props.itemKey,
          props.message?.message_id,
          props.message?.id,
          props.message?.mid,
          props.item?.message_id,
          props.item?.id,
          props.node?.message_id,
        ];
        for (const c of candidates) {
          if (typeof c === "string" && c.length > 8) return c;
        }
      }
    }
    return null;
  }

  async function resolveLongIdVerified(task, username, targetQueue) {
    if (S.longIds[current]) return "__NO_MSG_REMOVED__";

    const firstTarget = targetQueue[0];
    if (!firstTarget) return null;

    const fiberIds = harvestThreadCandidatesFromFiber();
    const idCandidates = [...new Set([
      S.pageThreadIds[current],
      S.threads[current],
      current,
      ...fiberIds,
    ].filter(id => id && /^\d{10,}$/.test(id) && id !== ME))];

    // S.longIds may also be filled here by the page itself, when the user unsends a message by hand.
    for (const candId of idCandidates) {
      const testRes = await gql(task, "IGDMessageUnsendDialogOffMsysMutation", DOC_UNSEND, {
        message_id: firstTarget.id,
        send_data: { thread_id: candId },
      });
      if (testRes?.data?.direct_unsend_message === true) {
        S.longIds[current] = candId;
        return firstTarget.id;
      }
    }

    const wanted = norm(username);
    const targetIds = new Set(targetQueue.map(m => m.id));
    const own = () => [...menus()].filter(([b, a]) => (!wanted || a === wanted) && visible(b)).map(([b]) => b);

    const inRangeBtn = own().find(btn => {
      const mid = extractMessageIdFromDom(btn);
      return mid && targetIds.has(mid);
    });
    if (!inRangeBtn) return null;

    const domMsgId = extractMessageIdFromDom(inRangeBtn);
    const cloak = document.createElement("style");
    cloak.textContent = `[role="dialog"],[role="menu"]{opacity:0!important;pointer-events:auto!important;transition:none!important}`;
    document.head.append(cloak);

    try {
      // Ignore "Remove" buttons that were already on the page: only the one opened by this message counts.
      const already = new Set([...document.querySelectorAll(CONTROL)].filter(visible));
      inRangeBtn.click();
      const remove = await waitUntil(task, () => action(document, REMOVE, already), 2000);
      if (!remove) return null;
      remove.click();

      const modal = await waitUntil(task, confirmationBox, 2000);
      if (!modal || !modal.removeBtn) return null;

      modal.removeBtn.click();
      if (await waitUntil(task, () => S.longIds[current], 4000)) {
        return domMsgId;
      }
    } finally {
      cloak.remove();
    }

    return null;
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
      section{position:relative;font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef2f6;
        background:#0f1318;border:1px solid #2a323c;border-radius:20px;box-shadow:0 20px 60px #000a;
        width:324px;max-width:calc(100vw - 40px);overflow:visible;--accent:#7ee0b9}
      header{display:flex;align-items:center;gap:6px;padding:12px 12px 12px 16px;cursor:grab;
        user-select:none;touch-action:none}
      header:active{cursor:grabbing}
      .dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--accent);box-shadow:0 0 10px var(--accent)}
      strong{flex:none;font-size:13px;font-weight:650;letter-spacing:.3px;margin-left:2px}
      #who{margin-left:auto;max-width:115px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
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
      main{padding:6px 18px 18px;max-height:calc(100vh - 80px);overflow-y:auto}
      .row{display:flex;align-items:center;gap:12px;min-height:46px}
      .spinner{flex:none;width:22px;height:22px;border-radius:50%;border:3px solid #2b3a44;
        border-top-color:var(--accent);animation:spin .8s linear infinite}
      @keyframes spin{to{transform:rotate(360deg)}}
      .big-wrap{display:flex;align-items:baseline;gap:6px;min-width:0}
      #big{font:700 36px/1.1 system-ui,sans-serif;font-variant-numeric:tabular-nums;color:var(--accent);
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #big-extra{font:600 15px/1.1 system-ui,sans-serif;font-variant-numeric:tabular-nums;color:#6c7a89;
        white-space:nowrap;flex:none}
      #sub{margin-top:4px;color:#93a0af;font-size:13px;overflow-wrap:anywhere}

      /* Range selection */
      .mode-tabs{display:flex;gap:4px;padding:4px;margin-top:14px;background:#1a2028;border-radius:12px}
      .mode-tabs button{flex:1;padding:8px 0;font-size:12px;font-weight:600;border-radius:9px;color:#aab5c2}
      .mode-tabs button:hover{color:#fff;background:#232c36}
      .mode-tabs .active,.mode-tabs .active:hover{background:#203c35;color:var(--accent);box-shadow:inset 0 0 0 1px #36594e}
      .range-box{margin-top:12px;font-size:12px}
      .endpoint{position:relative;padding-left:19px}
      .endpoint:first-child{padding-bottom:10px}
      .endpoint:first-child::before{content:"";position:absolute;left:4px;top:14px;bottom:-13px;width:1px;background:#3c6559}
      .endpoint::after{content:"";position:absolute;left:0;top:9px;width:5px;height:5px;border:2px solid var(--accent);border-radius:50%;background:#0f1318}
      .endpoint:nth-child(2)::after{background:var(--accent)}
      .endpoint-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:4px}
      .endpoint-head label{font-size:13px;font-weight:600}
      .pick-btn{display:flex;align-items:center;gap:5px;color:var(--accent);font-size:11.5px;font-weight:550;padding:5px 7px;border-radius:7px}
      .pick-btn:hover{background:#1b332f}
      .pick-btn.picking{color:#0f1318;background:var(--accent)}

      /* Custom themed dropdown trigger */
      .message-field{position:relative;display:block;width:100%;border:1px solid #303b48;border-radius:10px;
        background:#1a2028;padding:8px 32px 9px 11px;text-align:left;transition:border-color .15s,box-shadow .15s,background .15s}
      .message-field:hover{border-color:#5a6c7f;background:#1e252f}
      .message-field.open,.endpoint:has(.picking) .message-field{border-color:var(--accent);box-shadow:0 0 0 2px #7ee0b91a}
      .message-field::after{content:"";position:absolute;right:14px;top:43%;width:6px;height:6px;
        border:solid #aab5c2;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);pointer-events:none;transition:transform .18s ease,border-color .15s}
      .message-field.open::after{transform:rotate(-135deg);top:48%;border-color:var(--accent)}
      .meta,.preview{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .meta{font-size:11px;color:#aab5c2;font-variant-numeric:tabular-nums}
      .preview{font-size:13px;margin-top:2px;text-align:left;min-height:18px;color:#eef2f6}
      .preview.empty{color:#6f7d8d;font-style:italic}

      /* Custom themed dropdown popover */
      #custom-dropdown{position:fixed;z-index:2147483647;background:#131820;border:1px solid #303b48;
        border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.78),0 0 0 1px rgba(126,224,185,.08);
        display:flex;flex-direction:column;overflow:hidden;animation:ddPop .12s ease-out}
      @keyframes ddPop{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:none}}
      .dd-search-wrap{padding:8px;border-bottom:1px solid #222a34;background:#0f1318}
      #dd-search{width:100%;background:#1a2028;border:1px solid #2c3643;border-radius:8px;padding:7px 10px;
        color:#eef2f6;font:12.5px system-ui,sans-serif;outline:none;transition:border-color .15s}
      #dd-search::placeholder{color:#6c7a89}
      #dd-search:focus{border-color:var(--accent)}
      #dd-list{overflow-y:auto;max-height:240px;padding:5px;scrollbar-width:thin;scrollbar-color:#34404e transparent}
      #dd-list::-webkit-scrollbar{width:6px}
      #dd-list::-webkit-scrollbar-track{background:transparent}
      #dd-list::-webkit-scrollbar-thumb{background:#34404e;border-radius:99px}
      #dd-list::-webkit-scrollbar-thumb:hover{background:#485769}
      .dd-row{display:flex;align-items:stretch;gap:4px;border-radius:9px;transition:background .1s}
      .dd-row:hover{background:#1d2530}
      .dd-row.selected{background:#1b352f;box-shadow:inset 0 0 0 1px #36594e}
      .dd-item{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px;
        padding:7px 6px 7px 10px;border-radius:9px;text-align:left;color:#dce4ed}
      .dd-item.clear-item{width:100%;flex-direction:row;align-items:center;justify-content:space-between;color:#8f9baa;font-size:12px;padding:7px 10px}
      .dd-item.clear-item:hover{background:#1d2530}
      .dd-item.clear-item.selected{background:#1b352f;box-shadow:inset 0 0 0 1px #36594e}
      .dd-item-top{width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#8f9baa;font-variant-numeric:tabular-nums}
      .dd-row.selected .dd-item-top{color:var(--accent)}
      .dd-item-idx{font-weight:650;color:var(--accent)}
      .dd-item-text{width:100%;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#eef2f6}
      .dd-jump{flex:none;width:28px;margin:5px 5px 5px 0;border-radius:7px;display:grid;place-items:center;
        color:#7f8d9d;transition:background .12s,color .12s}
      .dd-jump:hover{background:#253538;color:var(--accent)}
      .dd-jump svg{display:block}
      .dd-empty{padding:18px 12px;text-align:center;color:#788696;font-size:12px}

      .span-track{height:4px;background:#27313d;border-radius:4px;margin:15px 0 8px;position:relative;overflow:hidden}
      #span-fill{position:absolute;height:100%;background:var(--accent);border-radius:inherit}
      #range-info{text-align:center;color:var(--accent);font-variant-numeric:tabular-nums;font-weight:600}
      #range-info.empty{color:#8f9baa;font-weight:500}
      #pick-note:not(:empty){margin-top:7px;color:#c5cfda;text-align:center}

      .actions{display:flex;gap:8px;margin-top:14px}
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
      [data-phase="error"] #big{font-size:26px}
    </style>
    <section lang="en" id="card" data-phase="idle">
      <header id="drag">
        <span class="dot"></span><strong>Insta Cleaner</strong>
        <span id="who" hidden></span>
        <div class="hdr-btns">
          <button id="min" class="icon-btn" aria-label="Minimize" title="Minimize">
            <svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>
          <button id="close" class="icon-btn" aria-label="Close" title="Close and clean up">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </header>
      <main>
        <div class="row">
          <div class="spinner" id="spinner" hidden></div>
          <div class="big-wrap"><div id="big"></div><span id="big-extra" hidden></span></div>
        </div>
        <div id="sub" role="status"></div>

        <div id="mode-tabs" class="mode-tabs" role="group" aria-label="Messages to delete" hidden>
          <button id="tab-all" class="active" type="button">All messages</button>
          <button id="tab-range" type="button">Custom range</button>
        </div>

        <div id="range-box" class="range-box" hidden>
          <div class="endpoint">
            <div class="endpoint-head">
              <label for="btn-start">From</label>
              <button id="pick-start" class="pick-btn" type="button" aria-label="Pick start message in chat"><svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="7.5"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>Pick in chat</button>
            </div>
            <button id="btn-start" type="button" class="message-field" aria-haspopup="dialog" aria-expanded="false">
              <span class="meta" id="meta-start"></span>
              <span class="preview empty" dir="auto" id="preview-start"></span>
            </button>
          </div>
          <div class="endpoint">
            <div class="endpoint-head">
              <label for="btn-end">To</label>
              <button id="pick-end" class="pick-btn" type="button" aria-label="Pick end message in chat"><svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="7.5"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>Pick in chat</button>
            </div>
            <button id="btn-end" type="button" class="message-field" aria-haspopup="dialog" aria-expanded="false">
              <span class="meta" id="meta-end"></span>
              <span class="preview empty" dir="auto" id="preview-end"></span>
            </button>
          </div>
          <div class="span-track" aria-hidden="true"><div id="span-fill"></div></div>
          <div id="range-info" aria-live="polite"></div>
          <div id="pick-note" role="status"></div>
        </div>

        <div id="custom-dropdown" role="dialog" aria-label="Choose a message" hidden>
          <div class="dd-search-wrap">
            <input id="dd-search" type="text" placeholder="Search by #, text or date…" aria-label="Search messages" autocomplete="off" spellcheck="false" />
          </div>
          <div id="dd-list"></div>
        </div>

        <div class="actions">
          <button id="primary"></button><button id="secondary" hidden></button>
        </div>
      </main>
    </section>`;

  const $ = sel => root.querySelector(sel);
  const listeners = new AbortController(); // every document / window listener goes away with the panel

  let current = null;
  let job = null;
  let lastRun = "scan";
  let phase = "idle";
  let vBig = "";
  let vBigExtra = "";
  let vSub = "";
  let found = null;
  let scannedTotal = 0;
  let removed = 0;
  let failed = 0;
  let unsure = 0; // refused, but already sent once in a request that was cut off: probably gone
  let total = 0;
  let startTs = 0;
  let endTs = 0;
  let scanned = null;
  let pending = null; // Map id -> message still to delete in the current run
  let confirmAt = 0;
  let lastPaint = 0;
  let destroyed = false;

  let cleanMode = "all";
  let rangeStartIdx = -1;
  let rangeEndIdx = -1;
  let openDropdownSide = null;
  let pickingTarget = null;
  let hoveredDomEl = null;
  let pickerStyleEl = null;
  let highlightBoxEl = null;
  let jumpToken = 0;
  let jumpOverlayEl = null;
  let jumpFrame = 0;

  function removeJumpOverlay() {
    if (jumpFrame) cancelAnimationFrame(jumpFrame);
    jumpFrame = 0;
    jumpOverlayEl?.remove();
    jumpOverlayEl = null;
  }

  function showJumpOverlay(pane, msgIndex) {
    removeJumpOverlay();
    const cover = document.createElement("div");
    cover.style.cssText = "position:fixed;z-index:2147483645;background:#0f1318;display:grid;place-items:center;overflow:hidden;overscroll-behavior:contain;touch-action:none;cursor:default";
    cover.setAttribute("role", "status");
    const status = document.createElement("div");
    status.style.cssText = "display:flex;align-items:center;gap:12px;padding:12px 18px;border-radius:20px;background:#1a2028;color:#eef2f6;font:600 14px/1.4 system-ui,sans-serif;cursor:default";
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "display:block;width:22px;height:22px;flex:none";
    const track = document.createElementNS(svgNS, "circle");
    track.setAttribute("cx", "12");
    track.setAttribute("cy", "12");
    track.setAttribute("r", "9");
    track.setAttribute("fill", "none");
    track.setAttribute("stroke", "#354751");
    track.setAttribute("stroke-width", "2.5");
    const arc = track.cloneNode(false);
    arc.setAttribute("stroke", "#7ee0b9");
    arc.setAttribute("stroke-linecap", "round");
    arc.setAttribute("stroke-dasharray", "16 41");
    svg.append(track, arc);
    status.append(svg, document.createTextNode("Jumping to message #" + (msgIndex + 1) + "…"));
    const hint = document.createElement("small");
    hint.style.cssText = "color:#acb9c9;font:12px system-ui";
    hint.textContent = "Esc to cancel";
    status.append(hint);
    cover.append(status);
    const followPane = (time = performance.now()) => {
      if (jumpOverlayEl !== cover) return;
      if (!pane.isConnected) return removeJumpOverlay();
      arc.setAttribute("transform", "rotate(" + ((time % 800) * 0.45) + " 12 12)");
      const r = pane.getBoundingClientRect();
      Object.assign(cover.style, {
        left: Math.floor(r.left) + "px", top: Math.floor(r.top) + "px",
        width: Math.ceil(r.right) - Math.floor(r.left) + "px",
        height: Math.ceil(r.bottom) - Math.floor(r.top) + "px",
      });
      jumpFrame = requestAnimationFrame(followPane);
    };
    document.body.append(cover);
    jumpOverlayEl = cover;
    followPane();
    return hint;
  }

  function set(nextPhase, big, sub, bigExtra = "") {
    if (destroyed) return;
    if (nextPhase !== "ready") {
      if (pickingTarget) stopDomPicker();
      if (openDropdownSide) closeDropdown();
    }
    phase = nextPhase;
    vBig = big;
    vBigExtra = bigExtra;
    vSub = sub;
    render();
  }

  function getSelectedMessages() {
    const list = scanned?.result?.mine || [];
    if (!list.length) return [];
    if (cleanMode === "all") return [...list];
    if (rangeStartIdx < 0 || rangeEndIdx < 0) return [];
    const minIdx = Math.max(0, Math.min(rangeStartIdx, rangeEndIdx));
    const maxIdx = Math.min(list.length - 1, Math.max(rangeStartIdx, rangeEndIdx));
    return list.slice(minIdx, maxIdx + 1);
  }

  /* ---------- Jump within the active conversation ---------- */

  function jumpPane() {
    const groups = new Set();
    for (const [button] of menus()) {
      const group = button.closest('[role="group"][tabindex="-1"],[role="row"]');
      if (group) groups.add(group);
    }
    const anchors = groups.size ? groups : document.querySelectorAll('[role="article"][aria-roledescription="message"]');
    const scores = new Map();
    let fallback;
    for (const anchor of anchors) {
      if (!visible(anchor)) continue;
      for (let p = anchor.parentElement; p && p !== document.body; p = p.parentElement) {
        if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(p).overflowY) || !p.clientHeight) continue;
        fallback ||= p;
        if (p.scrollHeight <= p.clientHeight + 1) continue;
        scores.set(p, (scores.get(p) || 0) + 1);
        break;
      }
    }
    return [...scores].sort((a, b) => b[1] - a[1])[0]?.[0] || fallback;
  }

  const jumpScans = new WeakMap();

  function jumpIndex(list) {
    if (jumpScans.has(list)) return jumpScans.get(list);
    const ids = new Map(), texts = new Map();
    for (const m of list) {
      ids.set(String(m.id), m);
      const text = norm(m.text);
      if (text && !text.startsWith("[")) texts.set(text, texts.has(text) ? null : m);
    }
    const index = { list, ids, texts, positions: new Map(), last: null };
    jumpScans.set(list, index);
    return index;
  }

  function jumpMessage(row, index, me) {
    const group = row.closest('[role="group"][tabindex="-1"],[role="row"]') || row;
    let own = false;
    for (const control of group.querySelectorAll("[aria-label]")) {
      const label = norm(control.getAttribute("aria-label"));
      const prefix = PREFIXES.find(p => label.startsWith(p));
      if (!prefix) continue;
      if (!me || label.slice(prefix.length).trim() !== me) return null;
      own = true;
    }

    const probes = new Set([row, group, row.firstElementChild,
      ...row.querySelectorAll('[data-message-id],[data-message_id],[dir="auto"],[role="presentation"]')]);
    for (const el of probes) {
      if (!el) continue;
      const attr = el.getAttribute("data-message-id") || el.getAttribute("data-message_id");
      if (attr && index.ids.has(attr)) return index.ids.get(attr);
      const key = Object.keys(el).find(k => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      let fiber = key && el[key];
      for (let i = 0; fiber && i < 22; i++, fiber = fiber.return) {
        const p = fiber.memoizedProps;
        if (!p) continue;
        for (const id of [p.message_id, p.messageId, p.mid, p.message?.message_id,
          p.message?.messageId, p.item?.messageId, p.node?.messageId, p.message?.item_id,
          p.message?.itemId, p.data?.message_id, p.message?.message?.message_id,
          p.message?.id, p.message?.mid, p.item?.message_id, p.node?.message_id,
          p.item?.id, p.itemKey, p.id]) {
          if (id != null && index.ids.has(String(id))) return index.ids.get(String(id));
        }
        if (fiber.stateNode === group) break;
      }
    }
    if (!own) return null;
    const plain = index.texts.get(norm(row.innerText || row.textContent));
    if (plain) return plain;
    const bodies = row.querySelectorAll('[role="presentation"]');
    if (bodies.length !== 1) return null;
    const body = bodies[0];
    const full = index.texts.get(norm(body.innerText || body.textContent));
    if (full) return full;
    const parts = body.querySelectorAll('div[dir="auto"]');
    return parts.length === 1 ? index.texts.get(norm(parts[0].innerText || parts[0].textContent)) || null : null;
  }

  function jumpRows(pane, index, me) {
    let rows = pane.querySelectorAll('[role="article"]');
    if (!rows.length) rows = pane.querySelectorAll('[role="gridcell"]');
    if (!rows.length) rows = pane.querySelectorAll('[role="row"]');
    const hits = [];
    const ownRows = [];
    for (const row of rows) {
      if (row.getClientRects().length === 0) continue;
      const m = jumpMessage(row, index, me);
      if (m) {
        const hit = { row, m };
        hits.push(hit);
        ownRows.push(hit);
      } else if (me) {
        const group = row.closest('[role="group"][tabindex="-1"],[role="row"]') || row;
        const controls = [...group.querySelectorAll("[aria-label]")];
        if (controls.some(el => {
          const label = norm(el.getAttribute("aria-label"));
          return PREFIXES.some(prefix => label === prefix + me);
        })) ownRows.push({ row, m: null });
      }
    }

    let left = -1;
    for (let right = 0; right < ownRows.length; right++) {
      if (!ownRows[right].m) continue;
      if (left >= 0 && right > left + 1) {
        const first = ownRows[left].m.index;
        const delta = ownRows[right].m.index - first;
        if (Math.abs(delta) === right - left) {
          const matched = [];
          for (let k = left + 1; k < right; k++) {
            const row = ownRows[k].row;
            const m = index.list[first + Math.sign(delta) * (k - left)];
            const text = norm(row.innerText || row.textContent);
            if (!text || text.startsWith("[") || text !== norm(m?.text)) break;
            matched.push({ row, m });
          }
          if (matched.length === right - left - 1) hits.push(...matched);
        }
      }
      left = right;
    }
    return hits;
  }

  function jumpGeometry(pane, bubble) {
    const box = pane.getBoundingClientRect();
    const rect = bubble.getBoundingClientRect();
    const top = Math.max(0, box.top);
    const bottom = Math.min(globalThis.innerHeight || Infinity, box.top + pane.clientHeight);
    const offset = rect.top + rect.height / 2 - (top + bottom) / 2;
    const overlap = Math.min(bottom, rect.bottom) - Math.max(top, rect.top);
    const shown = bottom > top && rect.height > 0 && overlap >= Math.min(rect.height, bottom - top) * 0.9;
    const max = Math.max(0, pane.scrollHeight - pane.clientHeight);
    const reversed = getComputedStyle(pane).flexDirection === "column-reverse";
    const position = pane.scrollTop + (reversed ? max : 0);
    const clamped = Math.max(0, Math.min(max, position + offset));
    return { offset, shown, aligned: shown && (Math.abs(offset) < 4 || Math.abs(clamped - position) < 3) };
  }

  function centerJump(pane, bubble) {
    const { offset, aligned } = jumpGeometry(pane, bubble);
    if (!aligned) pane.scrollBy({ top: offset, behavior: "instant" });
  }

  function flashBubble(el) {
    if (!el || !document.contains(el)) return;

    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const badge = document.createElement("div");
    badge.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "z-index:2147483646",
      "box-sizing:border-box",
      "border:2px solid #7ee0b9",
      "background:rgba(126,224,185,0.16)",
      "box-shadow:0 0 20px rgba(126,224,185,0.35)",
      "transition:opacity .35s ease",
      `left:${rect.left - 4}px`,
      `top:${rect.top - 4}px`,
      `width:${rect.width + 8}px`,
      `height:${rect.height + 8}px`,
      `border-radius:${(parseFloat(cs.borderTopLeftRadius) || 14) + 4}px`,
    ].join(";");
    document.body.append(badge);

    let rafId;
    const syncRect = () => {
      if (!document.contains(el) || !document.contains(badge)) return;
      const r = el.getBoundingClientRect();
      badge.style.left = `${r.left - 4}px`;
      badge.style.top = `${r.top - 4}px`;
      badge.style.width = `${r.width + 8}px`;
      badge.style.height = `${r.height + 8}px`;
      rafId = requestAnimationFrame(syncRect);
    };
    rafId = requestAnimationFrame(syncRect);

    setTimeout(() => { badge.style.opacity = "0"; }, 1350);
    setTimeout(() => {
      cancelAnimationFrame(rafId);
      badge.remove();
    }, 1750);
  }

  async function buildMergedJumpPayload(fbid, pageCursor) {
    const p1 = await gql(null, "IGDMessageListOffMsysQuery", DOC_LIST, listVars(fbid, pageCursor, 50));
    const parsed1 = parsePage(p1);
    if (!parsed1 || !parsed1.edges.length) return null;

    let mergedEdges = [...parsed1.edges];
    let endCursor = parsed1.next;
    let hasNext = Boolean(parsed1.next);

    if (parsed1.next) {
      try {
        const p2 = await gql(null, "IGDMessageListOffMsysQuery", DOC_LIST, listVars(fbid, parsed1.next, 30));
        const parsed2 = parsePage(p2);
        if (parsed2?.edges?.length) {
          const seen = new Set(mergedEdges.map(e => e.node?.message_id).filter(Boolean));
          for (const e of parsed2.edges) {
            if (!seen.has(e.node?.message_id)) mergedEdges.push(e);
          }
          endCursor = parsed2.next;
          hasNext = Boolean(parsed2.next);
        }
      } catch {}
    }

    const threadObj = p1.data.fetch__SlideThread.as_ig_direct_thread;
    threadObj.slide_messages.edges = mergedEdges;
    threadObj.slide_messages.page_info = {
      ...threadObj.slide_messages.page_info,
      start_cursor: mergedEdges[0]?.cursor || threadObj.slide_messages.page_info.start_cursor,
      end_cursor: endCursor || mergedEdges[mergedEdges.length - 1]?.cursor || null,
      has_next_page: hasNext,
      has_previous_page: pageCursor !== null,
    };
    return JSON.stringify(p1);
  }

  async function jumpToMessage(msg) {
    const token = ++jumpToken;
    const chat = thread();
    closeDropdown();
    removeJumpOverlay();
    S.jumpHijack = null;

    const note = $("#pick-note");
    if (!chat || scanned?.thread !== chat || !scanned.result) return;
    const pane = jumpPane();
    if (!pane) {
      note.textContent = "Couldn’t locate the conversation. Open the chat and try again.";
      return;
    }

    const index = jumpIndex(scanned.result.mine);
    const me = norm(scanned.result.me);
    const active = () => !destroyed && token === jumpToken && thread() === chat &&
      phase === "ready" && pane.isConnected;
    const origin = pane.scrollTop;
    const height = pane.scrollHeight;
    const reverse = getComputedStyle(pane).flexDirection === "column-reverse";
    const read = () => jumpRows(pane, index, me);
    const top = () => pane.getBoundingClientRect().top;
    const initial = read();
    const matches = h => h.m === msg || String(h.m.id) === String(msg.id);
    const mounted = initial.find(matches);
    note.textContent = "";

    const anchor = initial.find(({ row }) => {
      const r = row.getBoundingClientRect();
      return r.bottom > top() && r.top < top() + pane.clientHeight;
    });
    const anchorY = anchor && anchor.row.getBoundingClientRect().top - top();
    const cache = index.positions;
    const saved = cache.get(String(msg.id));
    const previousIndex = index.last;
    const atTop = (reverse ? pane.scrollHeight - pane.clientHeight + pane.scrollTop : pane.scrollTop) <= 2;
    let direction = previousIndex != null ? Math.sign(msg.index - previousIndex) || 1 : atTop ? 1 : -1;
    let stalled = 0, stable = 0, passes = 0;
    let cancelled = false;

    const cancel = e => {
      if (e.key !== "Escape" || token !== jumpToken) return;
      e.preventDefault();
      cancelled = true;
    };
    const remember = hits => {
      for (const { row, m } of hits) {
        const rect = row.getBoundingClientRect();
        cache.set(String(m.id), {
          y: pane.scrollTop + rect.top + rect.height / 2 - top() - pane.clientHeight / 2,
          height: pane.scrollHeight, width: pane.clientWidth,
        });
      }
    };
    const finish = (hit, bubble) => {
      remember([hit]);
      index.last = msg.index;
      note.textContent = "Showing message #" + (msg.index + 1) + ".";
      flashBubble(bubble);
    };

    remember(initial);
    let nearest = null, corrections = 0, lastOffset = Infinity;
    const idleLimit = 18000;
    let lastProgress = Date.now();
    let timedOut = false;
    let progressHint;
    let edgeRetry = false;
    let attemptedCache = false;

    // Arm direct Relay GraphQL injection if target is off-screen and has a pageCursor
    const fbid = scanned?.result?.fbid || S.threads[current] || current;
    const canHijack = !mounted && typeof msg.pageCursor !== "undefined" && S.tpl;
    const hijackState = canHijack ? {
      consumed: false,
      getPayload: (() => {
        const p = buildMergedJumpPayload(fbid, msg.pageCursor);
        p.catch(() => {}); // may never be awaited
        return () => p;
      })(),
    } : null;
    if (hijackState) S.jumpHijack = hijackState;

    try {
      if (!mounted || !jumpGeometry(pane, mounted.row).shown) progressHint = showJumpOverlay(pane, msg.index);
      document.addEventListener("keydown", cancel, true);

      if (!mounted && saved && saved.width === pane.clientWidth && saved.height === height) {
        attemptedCache = true;
        pane.scrollTo({ top: saved.y, behavior: "instant" });
        await sleep(80);
      }

      for (let step = 0; active() && !cancelled; step++) {
        const hits = step || attemptedCache ? read() : initial;
        const hit = hits.find(matches);
        let closest = null;
        for (const h of hits) {
          const distance = Math.abs(h.m.index - msg.index);
          if (!closest || distance < closest.distance) closest = { ...h, distance };
        }
        if (closest && (!nearest || closest.distance < nearest.distance)) {
          nearest = { m: closest.m, distance: closest.distance };
          lastProgress = Date.now();
          edgeRetry = false;
          passes = stalled = 0;
        } else if (Date.now() - lastProgress >= idleLimit) {
          timedOut = true;
          break;
        }

        if (hit) {
          const bubble = getExactBubbleElement(hit.row, null, true);
          const geometry = jumpGeometry(pane, bubble);
          if (geometry.aligned && Math.abs(geometry.offset - lastOffset) < 3) stable++;
          else stable = 0;
          lastOffset = geometry.offset;
          if (stable >= 4) {
            finish(hit, bubble);
            return;
          }
          if (!geometry.aligned) {
            centerJump(pane, bubble);
            if (++corrections >= 2 && (corrections === 2 || !jumpGeometry(pane, bubble).aligned)) {
              bubble.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" });
            }
            if (corrections >= 10) break;
          }
          await sleep(95);
          continue;
        }

        stable = 0;
        remember(hits);
        if (hits.length) {
          const before = hits.every(h => h.m.index < msg.index);
          const after = hits.every(h => h.m.index > msg.index);
          if (!before && !after) {
            if (++passes >= 10) break;
            await sleep(150);
            continue;
          }
          direction = before ? 1 : -1;
        }

        const previous = pane.scrollTop;
        const oldHeight = pane.scrollHeight;
        const stride = Math.max(1, pane.clientHeight * 0.85);
        const edge = closest?.row.getBoundingClientRect();
        const distanceToEdge = edge ? (direction < 0 ? top() - edge.top :
          edge.bottom - top() - pane.clientHeight) : 0;

        if (stalled >= 4) {
          // Force Instagram's top/bottom sentinel to fire network pagination
          const targetTop = direction < 0
            ? (reverse ? -(pane.scrollHeight - pane.clientHeight) : 0)
            : (reverse ? 0 : pane.scrollHeight);
          pane.scrollTop = targetTop;
          pane.dispatchEvent(new Event("scroll", { bubbles: true }));
          pane.dispatchEvent(new WheelEvent("wheel", { deltaY: direction * 400, bubbles: true }));
          if (!edgeRetry && stalled >= 8) {
            edgeRetry = true;
            pane.scrollBy({ top: -direction * 140, behavior: "instant" });
            await sleep(90);
            pane.scrollTop = targetTop;
            pane.dispatchEvent(new Event("scroll", { bubbles: true }));
          }
        } else {
          pane.scrollBy({ top: direction * Math.max(stride, distanceToEdge), behavior: "instant" });
          pane.dispatchEvent(new Event("scroll", { bubbles: true }));
        }

        await sleep(hijackState?.consumed ? 110 : stalled ? 240 : 80);
        if (!active()) return;
        if (Math.abs(pane.scrollTop - previous) < 1 && pane.scrollHeight === oldHeight) {
          stalled++;
        } else {
          stalled = 0;
        }
      }

      if (!active()) return;
      cache.delete(String(msg.id));
      if (cancelled) {
        const offset = direction < 0 && !reverse ? pane.scrollHeight - height
          : direction > 0 && reverse ? height - pane.scrollHeight : 0;
        pane.scrollTo({ top: origin + offset, behavior: "instant" });
        await sleep(80);
        if (!active()) return;
        const old = anchor && read().find(h => h.m === anchor.m);
        if (old) pane.scrollBy({ top: old.row.getBoundingClientRect().top - top() - anchorY, behavior: "instant" });
        note.textContent = "Jump cancelled.";
        return;
      }

      const currentHits = read();
      const near = currentHits.filter(h => !matches(h)).sort((a, b) =>
        Math.abs(a.m.index - msg.index) - Math.abs(b.m.index - msg.index))[0];
      if (near && !currentHits.some(matches)) {
        centerJump(pane, near.row);
        await sleep(140);
        if (!active()) return;
      }
      removeJumpOverlay();
      await sleep(180);
      if (!active()) return;
      const shown = read().filter(h => jumpGeometry(pane, h.row).shown)
        .sort((a, b) => Math.abs(a.m.index - msg.index) - Math.abs(b.m.index - msg.index))[0];
      const reason = corrections ? "Chat position did not settle." :
        timedOut ? "No closer message for 18 seconds." : nearest ? "No exact match." : "No messages recognized.";
      note.textContent = `Jump to #${msg.index + 1} failed. ${reason}` +
        (shown ? ` Visible message: #${shown.m.index + 1}.` : "");
    } catch (error) {
      console.warn("[InstaCleaner] Jump failed", error);
      if (active()) note.textContent = "Jump failed. The chat layout changed.";
    } finally {
      S.jumpHijack = null;
      if (token === jumpToken && !destroyed && chat === thread() && !pane.isConnected) {
        note.textContent = "Instagram replaced the conversation panel. Try again.";
      }
      document.removeEventListener("keydown", cancel, true);
      if (token === jumpToken) removeJumpOverlay();
    }
  }

  /* ---------- Custom Dropdown ---------- */

  function positionDropdown() {
    if (!openDropdownSide) return;
    const trigger = $(openDropdownSide === "start" ? "#btn-start" : "#btn-end");
    const dd = $("#custom-dropdown");
    const rect = trigger.getBoundingClientRect();
    const ddWidth = rect.width;
    const estHeight = 290;
    const spaceAbove = rect.top - 12;
    const spaceBelow = innerHeight - rect.bottom - 12;

    dd.style.left = `${rect.left}px`;
    dd.style.width = `${ddWidth}px`;

    if (spaceAbove >= estHeight || spaceAbove > spaceBelow) {
      const maxH = Math.max(140, Math.min(290, spaceAbove));
      $("#dd-list").style.maxHeight = `${maxH - 48}px`;
      dd.style.top = "auto";
      dd.style.bottom = `${innerHeight - rect.top + 6}px`;
    } else {
      const maxH = Math.max(140, Math.min(290, spaceBelow));
      $("#dd-list").style.maxHeight = `${maxH - 48}px`;
      dd.style.bottom = "auto";
      dd.style.top = `${rect.bottom + 6}px`;
    }
  }

  function renderDropdownItems(filterText = "") {
    const list = scanned?.result?.mine || [];
    const ddList = $("#dd-list");
    ddList.innerHTML = "";
    const selectedIdx = openDropdownSide === "start" ? rangeStartIdx : rangeEndIdx;
    const q = norm(filterText);

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "dd-item clear-item" + (selectedIdx === -1 ? " selected" : "");
    clearBtn.innerHTML = `<span>— Clear selection —</span>${selectedIdx === -1 ? '<span style="color:var(--accent)">✓</span>' : ""}`;
    clearBtn.onclick = () => selectDropdownValue(-1);
    ddList.append(clearBtn);

    const matches = [];
    list.forEach((m, idx) => {
      if (!q || norm(m.text).includes(q) || `#${idx + 1}`.includes(q) || norm(m.dateStr).includes(q)) matches.push(idx);
    });

    const addRow = idx => {
      const m = list[idx];
      const idxLabel = `#${idx + 1}`;
      const row = document.createElement("div");
      row.className = "dd-row" + (idx === selectedIdx ? " selected" : "");

      const item = document.createElement("button");
      item.type = "button";
      item.className = "dd-item";

      const top = document.createElement("div");
      top.className = "dd-item-top";
      const idxSpan = document.createElement("span");
      idxSpan.className = "dd-item-idx";
      idxSpan.textContent = idxLabel;
      const dateSpan = document.createElement("span");
      dateSpan.textContent = m.dateStr || "";
      top.append(idxSpan, dateSpan);

      const txt = document.createElement("div");
      txt.className = "dd-item-text";
      txt.dir = "auto";
      txt.textContent = m.text.replace(/\s+/g, " ").trim();

      item.append(top, txt);
      item.onclick = () => selectDropdownValue(idx);

      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "dd-jump";
      jumpBtn.title = "Jump to message in chat";
      jumpBtn.setAttribute("aria-label", `Jump to message ${idxLabel} in chat`);
      jumpBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><polyline points="7 7 17 7 17 17"/></svg>`;
      jumpBtn.onclick = e => {
        e.stopPropagation();
        jumpToMessage(m);
      };

      row.append(item, jumpBtn);
      ddList.append(row);
    };

    // Rows are added as the list scrolls: a chat can hold tens of thousands of messages.
    let shown = 0;
    const more = upTo => {
      while (shown < matches.length && shown < upTo) addRow(matches[shown++]);
    };
    more(Math.max(200, matches.indexOf(selectedIdx) + 50));
    ddList.onscroll = () => {
      if (ddList.scrollTop + ddList.clientHeight > ddList.scrollHeight - 400) more(shown + 200);
    };

    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "dd-empty";
      empty.textContent = "No matching messages";
      ddList.append(empty);
    }
  }

  function openDropdown(side) {
    if (openDropdownSide === side) {
      closeDropdown();
      return;
    }
    stopDomPicker();
    openDropdownSide = side;
    $("#btn-start").classList.toggle("open", side === "start");
    $("#btn-end").classList.toggle("open", side === "end");
    $("#btn-start").setAttribute("aria-expanded", String(side === "start"));
    $("#btn-end").setAttribute("aria-expanded", String(side === "end"));

    const dd = $("#custom-dropdown");
    const search = $("#dd-search");
    search.value = "";
    renderDropdownItems("");
    dd.hidden = false;
    positionDropdown();

    requestAnimationFrame(() => {
      const selEl = $("#dd-list .selected");
      if (selEl) selEl.scrollIntoView({ block: "nearest" });
      search.focus();
    });
  }

  function closeDropdown() {
    if (!openDropdownSide) return;
    openDropdownSide = null;
    $("#custom-dropdown").hidden = true;
    $("#btn-start").classList.remove("open");
    $("#btn-end").classList.remove("open");
    $("#btn-start").setAttribute("aria-expanded", "false");
    $("#btn-end").setAttribute("aria-expanded", "false");
  }

  function selectDropdownValue(idx) {
    if (openDropdownSide === "start") {
      rangeStartIdx = idx;
    } else if (openDropdownSide === "end") {
      rangeEndIdx = idx;
    }
    closeDropdown();
    updateRangeInfo();
  }

  function resetRangeSelection() {
    rangeStartIdx = -1;
    rangeEndIdx = -1;
    closeDropdown();
    updateRangeInfo();
  }

  function updateRangeInfo() {
    const list = scanned?.result?.mine || [];
    if (!list.length) return;

    for (const [side, index, placeholder] of [
      ["start", rangeStartIdx, "Select start message…"],
      ["end", rangeEndIdx, "Select end message…"],
    ]) {
      const preview = $("#preview-" + side);
      const meta = $("#meta-" + side);
      if (index >= 0 && list[index]) {
        const item = list[index];
        preview.classList.remove("empty");
        preview.textContent = item.text;
        preview.title = item.text;
        meta.textContent = "#" + (index + 1) + (item.dateStr ? " · " + item.dateStr : "");
      } else {
        preview.classList.add("empty");
        preview.textContent = placeholder;
        preview.removeAttribute("title");
        meta.textContent = "Not selected";
      }
    }

    const bar = $("#span-fill");
    const info = $("#range-info");

    if (rangeStartIdx < 0 || rangeEndIdx < 0) {
      bar.style.left = "0%";
      bar.style.width = "0%";
      info.classList.add("empty");
      info.textContent = "0 messages selected";
    } else {
      const minIdx = Math.min(rangeStartIdx, rangeEndIdx);
      const maxIdx = Math.max(rangeStartIdx, rangeEndIdx);
      const count = maxIdx - minIdx + 1;
      const swappedNote = rangeStartIdx > rangeEndIdx ? " · Reversed" : "";
      info.classList.remove("empty");
      info.textContent = `${count} message${s(count)} selected · #${minIdx + 1}–#${maxIdx + 1}${swappedNote}`;
      bar.style.left = (100 * minIdx / list.length) + "%";
      bar.style.width = Math.max(1, 100 * count / list.length) + "%";
    }

    if (!pickingTarget) $("#pick-note").textContent = "";
    if (phase === "ready") render();
  }

  $("#btn-start").onclick = () => openDropdown("start");
  $("#btn-end").onclick = () => openDropdown("end");
  $("#dd-search").oninput = e => renderDropdownItems(e.target.value);
  $("#dd-search").onkeydown = e => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      const trigger = $(openDropdownSide === "start" ? "#btn-start" : "#btn-end");
      closeDropdown();
      trigger.focus();
    }
  };

  document.addEventListener("pointerdown", e => {
    if (!openDropdownSide) return;
    const path = e.composedPath();
    if (!path.includes($("#custom-dropdown")) && !path.includes($("#btn-start")) && !path.includes($("#btn-end"))) {
      closeDropdown();
    }
  }, { capture: true, signal: listeners.signal });

  // Holding Enter must not run through "Delete all" and "Yes, delete" in one go.
  root.addEventListener("keydown", e => {
    if (e.repeat && (e.key === "Enter" || e.key === " ") && e.target.closest?.("button")) e.preventDefault();
  });

  // Keep the panel on screen when the window shrinks after it was dragged.
  window.addEventListener("resize", () => {
    closeDropdown();
    if (!host.style.left) return;
    host.style.left = `${Math.max(0, Math.min(parseFloat(host.style.left), innerWidth - host.offsetWidth))}px`;
    host.style.top = `${Math.max(0, Math.min(parseFloat(host.style.top), innerHeight - host.offsetHeight))}px`;
  }, { signal: listeners.signal });

  /* ---------- DOM Picker ---------- */

  function updateHighlightBoxPosition() {
    if (!hoveredDomEl || !highlightBoxEl || !document.contains(hoveredDomEl)) {
      if (highlightBoxEl) highlightBoxEl.style.display = "none";
      return;
    }
    const rect = hoveredDomEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      highlightBoxEl.style.display = "none";
      return;
    }
    const cs = getComputedStyle(hoveredDomEl);
    const tl = parseFloat(cs.borderTopLeftRadius) || 0;
    const tr = parseFloat(cs.borderTopRightRadius) || 0;
    const br = parseFloat(cs.borderBottomRightRadius) || 0;
    const bl = parseFloat(cs.borderBottomLeftRadius) || 0;
    const pad = 3;

    highlightBoxEl.style.display = "block";
    highlightBoxEl.style.left = `${rect.left - pad}px`;
    highlightBoxEl.style.top = `${rect.top - pad}px`;
    highlightBoxEl.style.width = `${rect.width + pad * 2}px`;
    highlightBoxEl.style.height = `${rect.height + pad * 2}px`;
    highlightBoxEl.style.borderRadius = (tl || tr || br || bl)
      ? `${tl + pad}px ${tr + pad}px ${br + pad}px ${bl + pad}px`
      : "18px";
  }

  function clearHoverHighlight() {
    hoveredDomEl = null;
    if (highlightBoxEl) {
      highlightBoxEl.style.display = "none";
    }
  }

  function stopDomPicker() {
    pickingTarget = null;
    $("#pick-note").textContent = "";
    clearHoverHighlight();
    if (highlightBoxEl) {
      highlightBoxEl.remove();
      highlightBoxEl = null;
    }
    if (pickerStyleEl) {
      pickerStyleEl.remove();
      pickerStyleEl = null;
    }
    $("#pick-start").classList.remove("picking");
    $("#pick-end").classList.remove("picking");
    document.removeEventListener("mouseover", onPickerHover, true);
    document.removeEventListener("scroll", updateHighlightBoxPosition, true);
    document.removeEventListener("click", onPickerClick, true);
    document.removeEventListener("keydown", onPickerKey, true);
  }

  function isTransparentBg(bg) {
    return !bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)";
  }

  function getExactBubbleElement(container, target, ignoreVisibility = false) {
    const candidates = [container, ...container.querySelectorAll("div, a, img, video, audio")];
    let best = null;
    let bestScore = -1;

    for (const el of candidates) {
      if (!ignoreVisibility && !visible(el)) continue;
      if (el.closest(CONTROL) && el.getAttribute("role") !== "button") continue;
      const aria = norm(el.getAttribute("aria-label"));
      if (PREFIXES.some(p => aria.startsWith(p))) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 22 || rect.height < 22) continue;

      const cs = getComputedStyle(el);
      const hasBg = !isTransparentBg(cs.backgroundColor);
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;
      const isMedia = el.tagName === "IMG" || el.tagName === "VIDEO" || el.querySelector("audio, svg[aria-label]");

      if (!hasBg && radius < 10 && !isMedia) continue;

      let score = 0;
      if (hasBg) score += 10;
      if (radius >= 12) score += 8;
      if (isMedia) score += 5;
      if (target && (el === target || el.contains(target))) score += 6;
      score -= rect.width / 1000;

      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best || container;
  }

  function findMessageRowFromEventTarget(target) {
    const result = scanned?.result;
    if (!result || scanned.thread !== thread() || !target?.closest || host.contains(target)) return null;

    const ctrl = target.closest(CONTROL);
    if (ctrl && ctrl.getBoundingClientRect().width < 44 && ctrl.getBoundingClientRect().height < 44) {
      return null;
    }

    const container = target.closest('[role="article"],[role="gridcell"],[role="row"]');
    if (!container) return null;
    const group = container.closest('[role="group"][tabindex="-1"],[role="row"]') || container;
    const authors = new Set();
    for (const control of group.querySelectorAll("[aria-label]")) {
      const label = norm(control.getAttribute("aria-label"));
      const prefix = PREFIXES.find(p => label.startsWith(p));
      if (prefix) authors.add(label.slice(prefix.length).trim());
    }
    const me = norm(result.me);
    if (authors.size) {
      if (!me || authors.size !== 1 || !authors.has(me)) return null;
      return getExactBubbleElement(container, target);
    }

    const id = extractMessageIdFromDom(target) || extractMessageIdFromDom(container);
    return id && result.mine.some(m => String(m.id) === id) ? getExactBubbleElement(container, target) : null;
  }

  function onPickerHover(e) {
    if (!pickingTarget) return;
    const bubble = findMessageRowFromEventTarget(e.target);
    if (bubble === hoveredDomEl) return;
    hoveredDomEl = bubble;
    updateHighlightBoxPosition();
  }

  function onPickerKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      stopDomPicker();
      render();
    }
  }

  function onPickerClick(e) {
    if (!pickingTarget) return;
    if (host.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();

    const list = scanned?.result?.mine || [];
    const bubble = findMessageRowFromEventTarget(e.target);
    if (!bubble) {
      clearHoverHighlight();
      return;
    }
    let matchedIdx = -1;

    const domId = extractMessageIdFromDom(e.target) || extractMessageIdFromDom(bubble);
    if (domId) {
      matchedIdx = list.findIndex(m => String(m.id) === domId);
    }

    if (matchedIdx === -1) {
      const clickedText = norm(bubble.innerText || e.target.innerText);
      if (clickedText) {
        // Without an id, only an unambiguous text counts: a wrong endpoint would delete the wrong messages.
        const texts = list.map((m, idx) => ({ idx, t: norm(m.text) })).filter(x => x.t && !x.t.startsWith("["));
        const exact = texts.filter(x => x.t === clickedText);
        const candidates = exact.length ? exact : texts.filter(x => clickedText.includes(x.t) || x.t.includes(clickedText));
        if (candidates.length === 1) matchedIdx = candidates[0].idx;
      }
    }

    const targetSide = pickingTarget;
    stopDomPicker();

    if (matchedIdx !== -1) {
      if (targetSide === "start") {
        rangeStartIdx = matchedIdx;
      } else {
        rangeEndIdx = matchedIdx;
      }
      updateRangeInfo();
    } else {
      $("#pick-note").textContent = "Couldn’t match that message. Choose one from the list.";
    }
  }

  function startDomPicker(side) {
    closeDropdown();
    if (pickingTarget === side) {
      stopDomPicker();
      return;
    }
    stopDomPicker();
    pickingTarget = side;

    pickerStyleEl = document.createElement("style");
    pickerStyleEl.id = "igc-picker-cursor";
    pickerStyleEl.textContent = `
      [role="main"] *, [role="grid"] *, [role="row"] * {
        cursor: pointer !important;
        user-select: none !important;
      }
    `;
    document.head.append(pickerStyleEl);

    highlightBoxEl = document.createElement("div");
    highlightBoxEl.style.cssText = [
      "position:fixed",
      "display:none",
      "pointer-events:none",
      "z-index:2147483646",
      "box-sizing:border-box",
      "border:2px dashed #7ee0b9",
      "background:rgba(126,224,185,0.08)",
      "transition:all 60ms ease-out",
    ].join(";");
    document.body.append(highlightBoxEl);

    $(side === "start" ? "#pick-start" : "#pick-end").classList.add("picking");
    $("#pick-note").textContent = `Click your ${side === "start" ? "first" : "last"} message in the chat. Press Esc to cancel.`;
    document.addEventListener("mouseover", onPickerHover, true);
    document.addEventListener("scroll", updateHighlightBoxPosition, true);
    document.addEventListener("click", onPickerClick, true);
    document.addEventListener("keydown", onPickerKey, true);
  }

  $("#tab-all").onclick = () => {
    stopDomPicker();
    closeDropdown();
    cleanMode = "all";
    $("#tab-all").classList.add("active");
    $("#tab-range").classList.remove("active");
    $("#range-box").hidden = true;
    render();
  };

  $("#tab-range").onclick = () => {
    cleanMode = "range";
    $("#tab-range").classList.add("active");
    $("#tab-all").classList.remove("active");
    $("#range-box").hidden = false;
    updateRangeInfo();
    render();
  };

  $("#pick-start").onclick = () => startDomPicker("start");
  $("#pick-end").onclick = () => startDomPicker("end");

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
        if (i === 1) osc.onended = () => ctx.close();
      });
    } catch {}
  }

  // Profile linked in the chat header, "" for groups or when the layout is not recognized.
  function headerProfile() {
    const ignored = new Set(["direct", "explore", "reels", "accounts", "stories", "p", "reel"]);
    for (const a of document.querySelectorAll('a[href^="/"]')) {
      const rect = a.getBoundingClientRect();
      if (rect.width === 0 || rect.top < 0 || rect.top > 110 || rect.left < innerWidth * 0.25) continue;
      const parts = a.getAttribute("href").split("/").filter(Boolean);
      if (parts.length === 1 && !ignored.has(parts[0])) return parts[0].toLowerCase();
    }
    return "";
  }

  // Is this scanned thread the conversation on screen? true / false, or null when nothing allows to tell.
  function threadProof({ ids, seenAll, others }, complete) {
    if (ids.has(current)) return true;
    const onScreen = [...document.querySelectorAll('[role="article"],[role="gridcell"],[role="row"]')].filter(visible).slice(-40)
      .map(extractMessageIdFromDom).filter(id => id?.startsWith("mid."));
    if (onScreen.some(id => seenAll.has(id))) return true;
    const profile = headerProfile();
    const people = [...others].map(u => u.toLowerCase());
    if (profile && people.includes(profile)) return true;
    if (profile && people.length === 1) return false;
    if (complete && onScreen.length >= 3) return false;
    return null;
  }

  // Who the scanned messages were sent to, taken from the scan itself and not from the page.
  function scannedChatName() {
    const names = (scanned?.others || []).map(u => "@" + u);
    if (names.length === 1) return names[0];
    if (scanned?.title) return scanned.title;
    return names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
  }

  function getActiveChatName() {
    if (!current) return "";

    const activeThreadBtn = document.querySelector('[role="button"][aria-pressed="true"]');
    if (activeThreadBtn && visible(activeThreadBtn)) {
      const titleSpan = activeThreadBtn.querySelector("span[title]");
      const title = titleSpan?.getAttribute("title")?.trim();
      if (title) return title;
    }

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

    for (const el of document.querySelectorAll("h1, h2, h3, span[title]")) {
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.top > 90 || rect.left < innerWidth * 0.28 || rect.width === 0) continue;
      const txt = (el.getAttribute("title") || el.innerText || "").trim().split("\n")[0];
      if (txt && txt.length <= 50 && !/^(messages|notes|demandes|requests|en ligne|active)/i.test(txt)) {
        return txt;
      }
    }

    if (scanned?.thread === current && scanned.title) {
      return scanned.title;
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
    const processed = removed + failed + unsure;
    const pct = total ? Math.min(100, Math.round(processed / total * 100)) : 0;
    const names = getActiveChatName();

    $("#card").dataset.phase = phase;
    $("#who").hidden = !names;
    $("#who").textContent = names;
    $("#who").title = names;
    $("#spinner").hidden = phase !== "scanning";
    $("#big").textContent = vBig;
    $("#big-extra").hidden = !vBigExtra;
    $("#big-extra").textContent = vBigExtra;
    $("#sub").textContent = vSub;

    const showRangeControls = phase === "ready" && (found || 0) > 0;
    $("#mode-tabs").hidden = !showRangeControls;
    $("#range-box").hidden = !(showRangeControls && cleanMode === "range");

    const primary = $("#primary");
    const secondary = $("#secondary");
    primary.className = "";
    secondary.hidden = true;
    primary.disabled = false;

    const selectedCount = phase === "ready" ? getSelectedMessages().length : 0;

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
        primary.textContent = cleanMode === "range"
          ? `Delete ${selectedCount}`
          : "Delete all";
        primary.disabled = selectedCount === 0;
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
        {
          const wait = Math.ceil((cooldownUntil - Date.now()) / 1000);
          primary.textContent = wait > 0 ? `Retry in ${wait}s` : "Retry";
          primary.disabled = wait > 0;
        }
        if (pending?.size) {
          secondary.textContent = "Rescan";
          secondary.hidden = cooldownUntil > Date.now();
        }
        break;
    }

    setTitle(phase === "cleaning" || phase === "paused" ? `⏳ ${pct}%`
      : phase === "scanning" ? `🔍 ${found ?? 0}/${scannedTotal}`
      : phase === "done" ? "✓ Done" : "");
  }

  // Instagram changes the title too (unread count): prefix it, never freeze it.
  let pageTitle = document.title;
  let ownTitle = null;
  function setTitle(prefix) {
    if (document.title !== ownTitle) pageTitle = document.title;
    const next = prefix ? `${prefix} · ${pageTitle}` : pageTitle;
    if (document.title !== next) document.title = next;
    ownTitle = prefix ? next : null;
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
    jumpToken++;
    S.jumpHijack = null;
    removeJumpOverlay();
    stopDomPicker();
    closeDropdown();
    abortCurrentJob();
    current = next;
    found = null;
    scannedTotal = 0;
    removed = failed = unsure = total = 0;
    startTs = endTs = 0;
    scanned = null;
    pending = null;
    rangeStartIdx = -1;
    rangeEndIdx = -1;
    cleanMode = "all";
    $("#tab-all").classList.add("active");
    $("#tab-range").classList.remove("active");
    idleView();
  }

  function toggleMinimize(forceState) {
    closeDropdown();
    const card = $("#card");
    const next = typeof forceState === "boolean" ? forceState : !card.classList.contains("minimized");
    card.classList.toggle("minimized", next);
    $("#min").setAttribute("aria-label", next ? "Expand" : "Minimize");
    $("#min").title = next ? "Expand" : "Minimize";
  }

  function destroy() {
    destroyed = true;
    jumpToken++;
    S.jumpHijack = null;
    removeJumpOverlay();
    stopDomPicker();
    closeDropdown();
    abortCurrentJob();
    clearInterval(syncInterval);
    window.removeEventListener("popstate", sync);
    setTitle("");
    listeners.abort();
    if (S.restoreNetwork) S.restoreNetwork();
    delete window.__igc;
    host.remove();
  }

  $("#min").onclick = () => toggleMinimize();
  $("#close").onclick = () => destroy();
  host.addEventListener("expand", () => toggleMinimize(false));

  function draggable(handle) {
    handle.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest("button")) return;
      closeDropdown();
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
        const x = Math.max(0, Math.min(ev.clientX - dx, innerWidth - w));
        const y = Math.max(0, Math.min(ev.clientY - dy, innerHeight - h));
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

  /* ---------- Work (100% Background, Zero Scroll) ---------- */

  async function findThreadSilently(task) {
    const learned = S.threads[current];
    const candidates = [...new Set([current, learned, ...harvestThreadCandidatesFromFiber()].filter(id => id && id !== ME))];

    for (const id of candidates) {
      // The id in the URL is the open chat. Ids found elsewhere may belong to another conversation of the inbox:
      // one seen in Instagram's own request must not contradict the screen, a guessed one must be proven.
      const accepted = (scan, complete) => {
        if (id === current) return true;
        const proof = threadProof(scan, complete);
        return id === learned && complete ? proof !== false : complete ? proof === true : proof !== false;
      };
      const result = await scanAll(task, id, scan => accepted(scan, false));
      if (result.valid && accepted({ ...result, others: new Set(result.others) }, true)) {
        S.threads[current] = id;
        return result;
      }
    }

    if (lastStatus >= 400) throw fail(`Instagram answered HTTP ${lastStatus}. Try again later, or reload the page.`, {});
    throw fail("Scroll up a little in the chat so Instagram loads older messages, then retry.", { title: "Chat not found" });
  }

  function progress() {
    if (destroyed || !job || job.stopped) return;
    if (Date.now() < ratePauseUntil) return; // the countdown is on screen
    if (phase === "cleaning" && performance.now() - lastPaint < 100) return;
    lastPaint = performance.now();
    const processed = removed + failed + unsure;
    const pct = total ? Math.min(100, Math.round(processed / total * 100)) : 0;
    const elapsedSec = Math.max(0.05, (performance.now() - startTs) / 1000);
    const rps = (totalHttpReqs / elapsedSec).toFixed(1);
    set("cleaning", `${pct}%`, `${processed} / ${total} · ${rps} req/s (${INITIAL_CONCURRENCY} workers)`);
  }

  async function run(type, isResume = false) {
    sync();
    if (destroyed || !current || job) return;
    jumpToken++;
    S.jumpHijack = null;
    removeJumpOverlay();
    stopDomPicker();
    closeDropdown();

    if (Date.now() < cooldownUntil) return set("error", "429 Rate Limit", "Rate limited, wait for the countdown before the next request." + (pending?.size ? ` · ${removed} deleted · ${pending.size} left` : ""));
    if (!S.tpl && !extractParams()) {
      return set("error", "Not ready", "Could not read the session from the page. Reload Instagram and paste the script again.");
    }

    // Only delete what was scanned, shown and confirmed. Without that exact list, scan again instead.
    if (type === "clean" && !(isResume ? pending?.size : scanned?.thread === current && scanned.result)) type = "scan";

    lastRun = type;
    const task = { type, thread: current, stopped: false, abort: new AbortController() };
    job = task;

    totalHttpReqs = 0;
    if (type === "scan" || !isResume) {
      removed = failed = unsure = total = 0;
      pending = null;
    }
    startTs = performance.now();
    endTs = 0;
    if (type === "scan") {
      found = 0;
      scannedTotal = 0;
    }

    try {
      if (type === "scan") {
        set("scanning", "0", "messages found so far", "/ 0");
        const result = await findThreadSilently(task);
        scanned = { thread: current, others: result.others, title: result.title, me: result.me, result };
        found = result.mine.length;
        scannedTotal = result.totalScanned;
        endTs = performance.now();
        const scanSec = ((endTs - startTs) / 1000).toFixed(2);
        const note = result.incomplete ? " · older messages could not be read, rescan to get them" : "";
        if (!found) return result.incomplete ? set("error", "Incomplete", `0 messages (${scanSec}s)${note}`) : set("done", "Clean", `0 messages (${scanSec}s)`);
        resetRangeSelection();
        return set("ready", String(found), `message${s(found)} found in ${scanSec}s${note}`, `/ ${scannedTotal}`);
      }

      let queue;
      if (isResume) {
        queue = [...pending.values()];
      } else {
        queue = getSelectedMessages();
        pending = new Map(queue.map(m => [m.id, m]));
        found = total = queue.length;
      }
      const incomplete = scanned.incomplete || scanned.result?.incomplete;
      scanned = { ...scanned, incomplete, result: null };

      if (!S.longIds[current]) {
        set("cleaning", "…", "Preparing");
        const resolved = await resolveLongIdVerified(task, scanned.me, queue);
        if (!resolved || !S.longIds[current]) {
          throw fail("Unsend one message by hand in this chat, then retry.", { title: "Can't delete yet" });
        }
        if (resolved !== "__NO_MSG_REMOVED__") {
          removed++;
          pending.delete(resolved);
          queue = queue.filter(m => m.id !== resolved);
        }
      }

      ratePauseUntil = 0;
      progress();
      await unsendAll(task, queue, S.longIds[current]);

      check(task);
      pending = null;
      endTs = performance.now();
      const totalSec = ((endTs - startTs) / 1000).toFixed(2);
      const rps = (totalHttpReqs / Math.max(0.05, totalSec)).toFixed(1);
      set("done", "Done", `${removed} deleted in ${totalSec}s (${rps} req/s)` + (failed ? ` · ${failed} failed (see console)` : "") + (unsure ? ` · ${unsure} cut off by the interruption, click Verify to check them` : "") + (incomplete ? " · older messages were not scanned" : ""));
      chime();
    } catch (error) {
      if (!destroyed && job === task && !error.stop) {
        task.stopped = true;
        try { task.abort.abort(); } catch {}
        endTs = performance.now();
        const left = pending?.size ? ` · ${removed} deleted · ${pending.size} left` : "";
        if (error.is429) {
          set("error", "429 Rate Limit", error.message + left);
        } else {
          console.error("[InstaCleaner]", error);
          set("error", error.title || (error.isNet ? "Connection lost" : error.isAuth ? "Logged out" : "Error"), error.message + left);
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
      set("stopped", "Stopped", `${removed} deleted · ${pending?.size ?? 0} left`);
    } else {
      found = null;
      scannedTotal = 0;
      idleView();
    }
  }

  $("#primary").onclick = () => {
    sync();
    switch (phase) {
      case "idle": return void run("scan");
      case "scanning": case "cleaning": case "paused": return stop();
      case "ready": {
        const count = getSelectedMessages().length;
        const label = cleanMode === "range" ? `${count} message${s(count)} in this range` : `${count} message${s(count)}`;
        const name = scannedChatName();
        confirmAt = performance.now();
        return set("confirm", "Delete?", `${label}${name ? ` in the chat with ${name}` : ""}, for everyone. This can't be undone.`);
      }
      case "confirm":
        // Same button as "Delete all": a double click must not confirm.
        if (performance.now() - confirmAt < 600) return;
        return void run("clean", false);
      case "done": return void run("scan");
      case "stopped": return void run("clean", true);
      case "error": return void run(lastRun, lastRun === "clean");
    }
  };

  $("#secondary").onclick = () => {
    sync();
    switch (phase) {
      case "ready": case "stopped": case "error": return void run("scan");
      case "confirm": return set("ready", String(found), `message${s(found)} · ready${scanned?.result?.incomplete ? " · older messages could not be read" : ""}`, `/ ${scannedTotal}`);
      case "done": return destroy();
    }
  };
})();