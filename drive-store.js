/* Activité IP Box — stockage dans Google Drive (remplace la base partagée de la plateforme Claude).
   Fournit window.claude.use("db" | "user" | "downloads") avec la même interface que l'outil d'origine.
   Les données vivent dans UN fichier JSON de ton Drive, partagé avec tes collègues. */
(function () {
  "use strict";
  if (window.claude && window.claude.use) return;
  var CFG = window.IPBOX_CONFIG || {};
  var API = "https://www.googleapis.com/drive/v3/", UP = "https://www.googleapis.com/upload/drive/v3/";
  var SCOPE = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email";
  var COLS = ["missions", "staffing", "cf", "prospects", "log", "settings", "users"];
  var token = null, tokenExp = 0, tc = null, tcCb = null, me = null, fileId = null, canEdit = false, parents = [], fname = "";
  var cache = emptyData(), version = null, pending = [], busy = null, listeners = [], reauthP = null, readyP = null, lastSig = {};

  function emptyData() { var o = {}; COLS.forEach(function (c) { o[c] = {}; }); return o; }
  function norm(d) { var o = emptyData(); COLS.forEach(function (c) { if (d && d[c] && typeof d[c] === "object") o[c] = d[c]; }); return o; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function today() { return new Date().toISOString().slice(0, 10); }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  /* ---------- écran de connexion ---------- */
  var ov = null;
  function showOv(title, msg, btn, onClick, extra) {
    if (!ov) {
      ov = document.createElement("div");
      ov.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#0b0b0c;color:#f2f2f2;font:15px/1.5 system-ui,Segoe UI,Roboto,sans-serif;padding:24px";
      document.body.appendChild(ov);
    }
    ov.innerHTML = "";
    var box = document.createElement("div"); box.style.cssText = "max-width:460px;width:100%;text-align:center";
    var h = document.createElement("h1"); h.style.cssText = "font-size:22px;margin:0 0 10px"; h.textContent = title;
    var p = document.createElement("p"); p.style.cssText = "margin:0 0 18px;color:#b8b8bd;white-space:pre-line"; p.textContent = msg || "";
    box.appendChild(h); box.appendChild(p);
    if (extra) box.appendChild(extra);
    if (btn) {
      var b = document.createElement("button"); b.textContent = btn;
      b.style.cssText = "padding:11px 22px;border-radius:10px;border:0;background:#ff6f5f;color:#1a0a08;font:600 15px system-ui;cursor:pointer";
      b.onclick = function () { b.disabled = true; onClick(); };
      box.appendChild(b);
    }
    ov.appendChild(box);
  }
  function hideOv() { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); ov = null; }

  /* ---------- authentification Google ---------- */
  function loadGsi() {
    return new Promise(function (res, rej) {
      if (window.google && google.accounts && google.accounts.oauth2) return res();
      var s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { rej(new Error("gsi")); };
      document.head.appendChild(s);
    });
  }
  function requestToken(silent) {
    return new Promise(function (res, rej) {
      if (!tc) {
        tc = google.accounts.oauth2.initTokenClient({
          client_id: CFG.clientId, scope: SCOPE,
          callback: function (r) { var c = tcCb; tcCb = null; if (!c) return; if (r && r.access_token) { token = r.access_token; tokenExp = Date.now() + (+r.expires_in || 3600) * 1000; lsSet("ipbox.g", "1"); c.res(token); } else c.rej(r || new Error("auth")); },
          error_callback: function (e) { var c = tcCb; tcCb = null; if (c) c.rej(e || new Error("auth")); }
        });
      }
      tcCb = { res: res, rej: rej };
      var o = { prompt: silent ? "none" : "" };
      var hint = lsGet("ipbox.gmail"); if (hint) o.login_hint = hint;
      try { tc.requestAccessToken(o); } catch (e) { tcCb = null; rej(e); }
    });
  }
  function interactiveLogin(title, msg) {
    return new Promise(function (res) {
      function go() { requestToken(false).then(function () { hideOv(); res(token); }, function () { showOv(title, "La connexion n'a pas abouti. Réessaie.", "Se connecter avec Google", go); }); }
      showOv(title, msg, "Se connecter avec Google", go);
    });
  }
  function reauth() {
    if (reauthP) return reauthP;
    reauthP = loadGsi().then(function () {
      if (!CFG.clientId) { showOv("Configuration manquante", "Renseigne clientId dans config.js (voir le README)."); return new Promise(function () {}); }
      return (lsGet("ipbox.g") === "1" ? requestToken(true) : Promise.reject()).catch(function () {
        return interactiveLogin(token ? "Session expirée" : "Activité IP Box", token ? "Reconnecte-toi pour continuer. Tes modifications en attente seront enregistrées." : "Connecte-toi avec ton compte Google pour ouvrir les données partagées.");
      });
    }).then(function (t) { reauthP = null; return t; }, function (e) { reauthP = null; throw e; });
    return reauthP;
  }
  function ensureToken() { return token && Date.now() < tokenExp - 60000 ? Promise.resolve(token) : reauth(); }

  function gfetch(url, opt, retry) {
    return ensureToken().then(function (t) {
      opt = opt || {}; opt.headers = Object.assign({}, opt.headers, { Authorization: "Bearer " + t });
      return fetch(url, opt);
    }).then(function (r) {
      if (r.status === 401 && !retry) { token = null; return gfetch(url, opt, true); }
      if (!r.ok) return r.text().then(function (t) { var e = new Error("drive " + r.status); e.status = r.status; e.body = t; throw e; });
      return r;
    });
  }

  /* ---------- Drive : fichier de données ---------- */
  function meta() { return gfetch(API + "files/" + fileId + "?supportsAllDrives=true&fields=version,name,parents,capabilities(canEdit)").then(function (r) { return r.json(); }); }
  function readAll() { return gfetch(API + "files/" + fileId + "?alt=media&supportsAllDrives=true").then(function (r) { return r.text(); }).then(function (t) { try { return norm(JSON.parse(t)); } catch (e) { return emptyData(); } }); }
  function writeAll() {
    return gfetch(UP + "files/" + fileId + "?uploadType=media&supportsAllDrives=true&fields=version", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cache) }).then(function (r) { return r.json(); }).then(function (j) { version = j.version; });
  }
  function locate() {
    if (CFG.fileId) { fileId = CFG.fileId; return Promise.resolve(); }
    var name = CFG.fileName || "activite-ip-box-donnees.json";
    return gfetch(API + "files?q=" + encodeURIComponent("name='" + name.replace(/'/g, "\\'") + "' and trashed=false") + "&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true").then(function (r) { return r.json(); }).then(function (j) {
      if (j.files && j.files.length) { fileId = j.files[0].id; return; }
      var b = "ipb" + rid(), body = "--" + b + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify({ name: name, mimeType: "application/json" }) + "\r\n--" + b + "\r\nContent-Type: application/json\r\n\r\n" + JSON.stringify(emptyData()) + "\r\n--" + b + "--";
      return gfetch(UP + "files?uploadType=multipart&fields=id", { method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body: body }).then(function (r) { return r.json(); }).then(function (j) {
        fileId = j.id;
        return new Promise(function (res) {
          var inp = document.createElement("input"); inp.readOnly = true; inp.value = fileId; inp.style.cssText = "width:100%;padding:9px;margin:0 0 16px;border-radius:8px;border:1px solid #444;background:#151517;color:#fff;text-align:center";
          inp.onfocus = function () { inp.select(); };
          showOv("Fichier de données créé", "Le fichier « " + name + " » a été créé dans ton Drive.\nPour que tes collègues voient les mêmes données : partage-le avec eux en « Éditeur », puis recopie cet identifiant dans config.js (fileId) et republie le site.", "Continuer", function () { hideOv(); res(); }, inp);
        });
      });
    });
  }
  function backupDaily() {
    if (!canEdit || lsGet("ipbox.bk") === today()) return;
    var base = (fname || "activite-ip-box-donnees.json").replace(/\.json$/i, ""), name = base + "-sauvegarde-" + today() + ".json", par = parents && parents[0];
    var q = "name='" + name + "' and trashed=false" + (par ? " and '" + par + "' in parents" : "");
    gfetch(API + "files?q=" + encodeURIComponent(q) + "&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true").then(function (r) { return r.json(); }).then(function (j) {
      if (j.files && j.files.length) { lsSet("ipbox.bk", today()); return; }
      var m = { name: name }; if (par) m.parents = [par];
      return gfetch(API + "files/" + fileId + "/copy?supportsAllDrives=true", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) }).then(function () { lsSet("ipbox.bk", today()); });
    }).catch(function () {});
  }

  /* ---------- opérations locales + synchronisation ---------- */
  function split(path) { var i = path.indexOf("/"); return [path.slice(0, i), path.slice(i + 1)]; }
  function apply(d, op) {
    var p = split(op.path), c = p[0], id = p[1]; if (!d[c]) d[c] = {};
    if (op.t === "del") delete d[c][id];
    else if (op.t === "upd") d[c][id] = Object.assign({}, d[c][id] || {}, op.data);
    else d[c][id] = op.data;
    if (c === "log") { var ks = Object.keys(d.log); if (ks.length > 1500) ks.sort(function (a, b) { return String((d.log[a] || {}).at).localeCompare(String((d.log[b] || {}).at)); }).slice(0, ks.length - 1200).forEach(function (k) { delete d.log[k]; }); }
  }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function enqueue(op) {
    if (!canEdit) return Promise.reject(new Error("read-only"));
    apply(cache, op); notify();
    return new Promise(function (res, rej) { pending.push({ op: op, res: res, rej: rej }); flush(); });
  }
  function flush() {
    if (busy) return busy;
    busy = (function loop() {
      if (!pending.length) { busy = null; return Promise.resolve(); }
      var batch = pending.splice(0);
      return meta().then(function (m) {
        var chain = Promise.resolve();
        if (m.version !== version) chain = readAll().then(function (d) { cache = d; });
        return chain;
      }).then(function () {
        batch.forEach(function (b) { apply(cache, b.op); });
        pending.forEach(function (b) { apply(cache, b.op); });
        return writeAll();
      }).then(function () { batch.forEach(function (b) { b.res(); }); notify(); }, function (e) {
        batch.forEach(function (b) { b.rej(e); });
        return readAll().then(function (d) { cache = d; pending.forEach(function (b) { apply(cache, b.op); }); notify(); }, function () {});
      }).then(loop);
    })();
    return busy;
  }
  function poll() {
    if (document.hidden || busy || pending.length || !fileId) return;
    meta().then(function (m) { if (m.version !== version && !busy && !pending.length) return readAll().then(function (d) { cache = d; version = m.version; notify(); }); }).catch(function () {});
  }

  /* ---------- API db (compatible) ---------- */
  function colSnap(name, ord, lim) {
    var o = cache[name] || {}, a = Object.keys(o).map(function (k) { return { id: k, v: o[k] }; });
    if (ord) a.sort(function (x, y) { var p = x.v && x.v[ord.f], q = y.v && y.v[ord.f]; var r = p < q ? -1 : p > q ? 1 : 0; return ord.d === "desc" ? -r : r; });
    if (lim) a = a.slice(0, lim);
    return { size: a.length, empty: !a.length, docs: a.map(function (x) { return { id: x.id, exists: true, data: function () { return clone(x.v); } }; }), forEach: function (f) { this.docs.forEach(f); } };
  }
  function docSnap(path) { var p = split(path), v = (cache[p[0]] || {})[p[1]]; return { id: p[1], exists: v !== undefined, data: function () { return clone(v); } }; }
  function sig(l) { var p = l.path ? split(l.path) : null, v = l.path ? (cache[p[0]] || {})[p[1]] : cache[l.name]; return JSON.stringify([v, l.ord, l.lim]); }
  function notify() { listeners.forEach(function (l) { var s = sig(l); if (s === l.last) return; l.last = s; try { l.cb(l.path ? docSnap(l.path) : colSnap(l.name, l.ord, l.lim)); } catch (e) { try { console.error(e); } catch (x) {} } }); }
  function mkDoc(path) {
    return {
      id: split(path)[1],
      get: function () { return Promise.resolve(docSnap(path)); },
      set: function (d) { return enqueue({ t: "set", path: path, data: clone(d) }); },
      update: function (d) { return enqueue({ t: "upd", path: path, data: clone(d) }); },
      delete: function () { return enqueue({ t: "del", path: path }); },
      onSnapshot: function (cb) { var l = { path: path, cb: cb, last: null }; listeners.push(l); setTimeout(function () { if (listeners.indexOf(l) >= 0) { l.last = sig(l); cb(docSnap(path)); } }, 0); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; }
    };
  }
  function mkCol(name, ord, lim) {
    var q = {
      orderBy: function (f, d) { return mkCol(name, { f: f, d: d || "asc" }, lim); },
      limit: function (n) { return mkCol(name, ord, n); },
      get: function () { return Promise.resolve(colSnap(name, ord, lim)); },
      doc: function (id) { return mkDoc(name + "/" + id); },
      add: function (d) { var id = rid(); return enqueue({ t: "set", path: name + "/" + id, data: clone(d) }).then(function () { return mkDoc(name + "/" + id); }); },
      onSnapshot: function (cb) { var l = { name: name, ord: ord, lim: lim, cb: cb, last: null }; listeners.push(l); setTimeout(function () { if (listeners.indexOf(l) >= 0) { l.last = sig(l); cb(colSnap(name, ord, lim)); } }, 0); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; }
    };
    return q;
  }
  var DBAPI = { collection: function (n) { return mkCol(n); }, doc: function (p) { return mkDoc(p); } };
  var USERAPI = {
    me: function () { return Promise.resolve({ id: me.id, name: me.name, email: me.email }); },
    can: function () { return Promise.resolve(!!canEdit); },
    profiles: function (ids) { var o = {}; (ids || []).forEach(function (i) { var u = (cache.users || {})[i]; if (u) o[i] = { name: u.name || u.email || "" }; }); return Promise.resolve(o); }
  };
  var DLAPI = {
    save: function (o) {
      return new Promise(function (res) {
        var d = o.data, ext = (o.filename.split(".").pop() || "").toLowerCase(), mt = { json: "application/json", html: "text/html", csv: "text/csv", pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }[ext] || "application/octet-stream";
        var blob = d instanceof Blob ? d : new Blob([d], { type: mt });
        var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = o.filename; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); res(); }, 500);
      });
    }
  };

  /* ---------- démarrage ---------- */
  function ready() {
    if (readyP) return readyP;
    readyP = reauth().then(function () {
      return gfetch("https://www.googleapis.com/oauth2/v3/userinfo").then(function (r) { return r.json(); });
    }).then(function (u) {
      me = { id: "g" + u.sub, name: u.name || u.email || "", email: u.email || "" }; if (u.email) lsSet("ipbox.gmail", u.email);
      return locate();
    }).then(function () { return meta(); }).then(function (m) {
      canEdit = !!(m.capabilities && m.capabilities.canEdit); parents = m.parents || []; fname = m.name || ""; version = m.version;
      return readAll();
    }).then(function (d) {
      cache = d;
      if (canEdit && (!cache.users[me.id] || cache.users[me.id].name !== me.name)) enqueue({ t: "set", path: "users/" + me.id, data: { name: me.name, email: me.email, at: new Date().toISOString() } }).catch(function () {});
      backupDaily(); setInterval(poll, 20000); document.addEventListener("visibilitychange", poll);
      hideOv();
    }).catch(function (e) { readyP = null; try { console.error("drive-store", e); } catch (x) {} showOv("Connexion impossible", "Impossible d'ouvrir le fichier de données dans Google Drive" + (e && e.status === 404 ? " (fichier introuvable ou non partagé avec ce compte)" : "") + ".", "Réessayer", function () { location.reload(); }); return new Promise(function () {}); });
    return readyP;
  }
  window.claude = { use: function (n) {
    if (n === "downloads") return Promise.resolve(DLAPI);
    if (n === "db") return ready().then(function () { return DBAPI; });
    if (n === "user") return ready().then(function () { return USERAPI; });
    return Promise.resolve(null);
  } };
})();
