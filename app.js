/* Keep in Touch – a small personal contact tracker.
   Data lives in Supabase (or in memory in demo mode). */
(function () {
  "use strict";

  // ---------- Constants ----------
  const FREQUENCIES = [
    [7, "Weekly"], [14, "Every 2 weeks"], [30, "Monthly"], [42, "Every 6 weeks"],
    [91, "Quarterly"], [182, "Twice a year"], [365, "Yearly"], [0, "No reminder"]
  ];
  const RESPONSES = {
    none: { label: "Not set", cls: "gray" },
    waiting: { label: "Waiting on them", cls: "amber" },
    your_turn: { label: "Your turn", cls: "blue" },
    replied: { label: "Replied", cls: "green" }
  };
  const KINDS = { business: "Business", friend: "Friend", family: "Family" };
  const kindLabel = (k) => KINDS[k] || "Friend";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // ---------- Small helpers ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

  function h(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function freqLabel(days) {
    const f = FREQUENCIES.find(([d]) => d === Number(days));
    return f ? f[1] : (Number(days) ? `Every ${days} days` : "No reminder");
  }

  function initials(name) {
    const parts = String(name || "?").replace(/[^\p{L}\p{N}\s&]/gu, "").split(/\s+/).filter((p) => p && p !== "&");
    return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  // Dates are stored as "YYYY-MM-DD" strings and handled in local time.
  function todayStr() { return toDateStr(new Date()); }
  function toDateStr(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function parseDate(s) {
    if (!s) return null;
    const [y, m, d] = String(s).slice(0, 10).split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  }
  function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return toDateStr(d); }
  function daysBetween(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
  function fmtDate(s) {
    const d = parseDate(s);
    if (!d) return "";
    const label = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
    return d.getFullYear() === new Date().getFullYear() ? label : `${label}, ${d.getFullYear()}`;
  }
  function fmtBirthday(s) {
    if (!s) return "";
    const m = String(s).match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
    if (!m) return s;
    return `${MONTHS[Number(m[2]) - 1] || ""} ${Number(m[3])}${m[1] ? ", " + m[1] : ""}`;
  }

  // Next check-in and its status for a contact.
  function dueInfo(c) {
    const freq = Number(c.frequency_days) || 0;
    if (!freq) return { kind: "none", sort: 4, label: "No reminder", cls: "plain" };
    if (!c.last_contact) return { kind: "never", sort: 3, label: "Not logged yet", cls: "gray" };
    const due = addDays(c.last_contact, freq);
    const diff = daysBetween(todayStr(), due);
    if (diff < 0) return { kind: "overdue", sort: 0, days: -diff, due, label: `Overdue · ${-diff} day${diff === -1 ? "" : "s"}`, cls: "red", order: diff };
    if (diff === 0) return { kind: "soon", sort: 1, due, label: "Due today", cls: "amber", order: 0 };
    if (diff <= 7) return { kind: "soon", sort: 1, due, label: `Due ${fmtDate(due)}`, cls: "amber", order: diff };
    return { kind: "ok", sort: 2, due, label: fmtDate(due), cls: "plain", order: diff };
  }

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function showError(err) {
    console.error(err);
    toast("Something went wrong: " + (err && err.message ? err.message : err));
  }

  // ---------- Data stores ----------
  class SupabaseStore {
    constructor(client) { this.c = client; }
    async check(res) { if (res.error) throw res.error; return res.data; }
    async listContacts() { return this.check(await this.c.from("contacts").select("*").order("name")); }
    async listInteractions(contactId) {
      return this.check(await this.c.from("interactions").select("*").eq("contact_id", contactId)
        .order("date", { ascending: false }).order("created_at", { ascending: false }));
    }
    async allInteractions() { return this.check(await this.c.from("interactions").select("*").order("date", { ascending: false })); }
    async saveContact(fields, id) {
      const q = id ? this.c.from("contacts").update(fields).eq("id", id) : this.c.from("contacts").insert(fields);
      const rows = await this.check(await q.select());
      return rows[0];
    }
    async insertContacts(list) {
      const out = [];
      for (let i = 0; i < list.length; i += 200) {
        out.push(...await this.check(await this.c.from("contacts").insert(list.slice(i, i + 200)).select()));
      }
      return out;
    }
    async deleteContact(id) { await this.check(await this.c.from("contacts").delete().eq("id", id)); }
    async updateMany(ids, fields) {
      for (let i = 0; i < ids.length; i += 100) {
        await this.check(await this.c.from("contacts").update(fields).in("id", ids.slice(i, i + 100)));
      }
    }
    async addInteraction(fields) { return (await this.check(await this.c.from("interactions").insert(fields).select()))[0]; }
    async deleteInteraction(id) { await this.check(await this.c.from("interactions").delete().eq("id", id)); }
  }

  class MemoryStore {
    constructor() {
      const t = todayStr();
      const ago = (n) => addDays(t, -n);
      let n = 0;
      const id = () => "demo-" + (++n);
      const mk = (o) => Object.assign({ id: id(), company: "", title: "", phone: "", email: "", birthday: "", notes: "", response_status: "none", frequency_days: 30, last_contact: null }, o);
      this.contacts = [
        mk({ name: "Dana Whitfield", kind: "business", company: "Northline Partners", title: "VP Operations", email: "dana@example.com", phone: "(303) 555-0142", last_contact: ago(21), frequency_days: 14, response_status: "waiting", notes: "Exploring a Q1 project for their Denver office. Wants a proposal outline before the holidays. Her son just started at CU Boulder." }),
        mk({ name: "Jordan & Kim Alvarez", kind: "friend", title: "College friends", last_contact: ago(52), frequency_days: 42, response_status: "replied", notes: "Just got back from Portugal. Talking about a summer cabin trip." }),
        mk({ name: "Sarah Chen", kind: "friend", title: "Hiking group", last_contact: ago(100), frequency_days: 91, response_status: "your_turn", notes: "Sent photos from the fall hike. I owe her a reply about spring dates." }),
        mk({ name: "Tom Becker", kind: "business", company: "Becker Supply", title: "Owner", last_contact: ago(4), frequency_days: 7, response_status: "waiting", notes: "Waiting on revised pricing for the January order." }),
        mk({ name: "Aunt Linda Thornham", kind: "family", title: "Aunt", last_contact: ago(40), frequency_days: 30, response_status: "your_turn", notes: "Ask how the move into the new house went." }),
        mk({ name: "Marcus Lee", kind: "friend", title: "Neighbor", last_contact: ago(25), frequency_days: 30, response_status: "your_turn" }),
        mk({ name: "Priya Raman", kind: "business", company: "Cobalt Health", title: "Director of IT", last_contact: ago(8), frequency_days: 30, response_status: "replied" }),
        mk({ name: "Elena Ruiz", kind: "business", company: "Mesa Design Co.", title: "Founder", last_contact: ago(13), frequency_days: 91, response_status: "replied", notes: "Introduced me to Dana. Send a thank-you." })
      ];
      this.interactions = [
        { id: id(), contact_id: "demo-1", date: ago(21), channel: "Email", summary: "Sent proposal outline, asked for feedback within 10 days." },
        { id: id(), contact_id: "demo-1", date: ago(39), channel: "In person", summary: "Coffee – talked through Q1 scope and budget range." },
        { id: id(), contact_id: "demo-1", date: ago(64), channel: "Call", summary: "Intro call through Elena Ruiz." },
        { id: id(), contact_id: "demo-2", date: ago(52), channel: "Text", summary: "They sent Portugal photos. Floated a cabin trip." }
      ];
      this._id = id;
    }
    async listContacts() { return this.contacts.map((c) => ({ ...c })).sort((a, b) => a.name.localeCompare(b.name)); }
    async listInteractions(cid) { return this.interactions.filter((i) => i.contact_id === cid).sort((a, b) => b.date.localeCompare(a.date)).map((i) => ({ ...i })); }
    async allInteractions() { return this.interactions.map((i) => ({ ...i })); }
    async saveContact(fields, id) {
      if (id) { const c = this.contacts.find((x) => x.id === id); Object.assign(c, fields); return { ...c }; }
      const c = Object.assign({ id: this._id() }, fields); this.contacts.push(c); return { ...c };
    }
    async insertContacts(list) { return Promise.all(list.map((f) => this.saveContact(f))); }
    async updateMany(ids, fields) { this.contacts.forEach((c) => { if (ids.includes(c.id)) Object.assign(c, fields); }); }
    async deleteContact(id) { this.contacts = this.contacts.filter((c) => c.id !== id); this.interactions = this.interactions.filter((i) => i.contact_id !== id); }
    async addInteraction(fields) { const i = Object.assign({ id: this._id() }, fields); this.interactions.push(i); return { ...i }; }
    async deleteInteraction(id) { this.interactions = this.interactions.filter((i) => i.id !== id); }
  }

  // ---------- App state ----------
  const state = {
    store: null,
    client: null,
    demo: false,
    contacts: [],
    kind: "all",          // all | business | friend | family
    quick: null,          // overdue | soon | waiting | your_turn
    search: "",
    sort: "due",
    selectedId: null,
    interactions: [],
    editingId: null,
    importRows: [],
    selecting: false,     // multi-select mode in the list
    picked: new Set()     // ids ticked in multi-select mode
  };

  function selected() { return state.contacts.find((c) => c.id === state.selectedId) || null; }

  function visibleContacts() {
    const q = state.search.trim().toLowerCase();
    let list = state.contacts.filter((c) => {
      if (state.kind !== "all" && c.kind !== state.kind) return false;
      if (state.quick) {
        const d = dueInfo(c);
        if (state.quick === "overdue" && d.kind !== "overdue") return false;
        if (state.quick === "soon" && d.kind !== "soon") return false;
        if ((state.quick === "waiting" || state.quick === "your_turn") && c.response_status !== state.quick) return false;
      }
      if (q) {
        const hay = [c.name, c.company, c.title, c.notes, c.email, c.phone].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const byName = (a, b) => a.name.localeCompare(b.name);
    if (state.sort === "name") list.sort(byName);
    else if (state.sort === "recent") list.sort((a, b) => (b.last_contact || "").localeCompare(a.last_contact || "") || byName(a, b));
    else list.sort((a, b) => {
      const da = dueInfo(a), db = dueInfo(b);
      return da.sort - db.sort || (da.order || 0) - (db.order || 0) || byName(a, b);
    });
    return list;
  }

  // ---------- Rendering ----------
  function chip(label, cls) { return `<span class="chip ${cls}">${h(label)}</span>`; }
  function kindTag(kind) {
    const k = KINDS[kind] ? kind : "friend";
    return `<span class="kind ${k}"><span class="kind-mark"></span>${KINDS[k]}</span>`;
  }
  function responseChip(status) {
    const r = RESPONSES[status] || RESPONSES.none;
    return status && status !== "none" ? chip(r.label, r.cls) : `<span class="muted">—</span>`;
  }
  function dueCell(c) {
    const d = dueInfo(c);
    return d.cls === "plain" ? `<span class="muted-strong">${h(d.label)}</span>` : chip(d.label, d.cls);
  }

  function renderSummary() {
    const counts = { overdue: 0, soon: 0, waiting: 0, your_turn: 0 };
    for (const c of state.contacts) {
      const d = dueInfo(c);
      if (d.kind === "overdue") counts.overdue++;
      if (d.kind === "soon") counts.soon++;
      if (c.response_status === "waiting") counts.waiting++;
      if (c.response_status === "your_turn") counts.your_turn++;
    }
    const card = (key, label, cls) => `
      <button class="stat ${state.quick === key ? "active" : ""}" data-action="quick" data-key="${key}" aria-pressed="${state.quick === key}">
        <span class="stat-label">${label}</span>
        <span class="stat-value ${cls}">${counts[key]}</span>
      </button>`;
    $("#summary").innerHTML =
      card("overdue", "Overdue check-ins", "red-text") +
      card("soon", "Due in the next 7 days", "amber-text") +
      card("waiting", "Waiting on their reply", "") +
      card("your_turn", "Your turn to reply", "blue-text");
  }

  function renderTabs() {
    const n = (k) => state.contacts.filter((c) => k === "all" || c.kind === k).length;
    const tab = (k, label) => `<button class="${state.kind === k ? "on" : ""}" data-action="kind" data-kind="${k}" aria-pressed="${state.kind === k}">${label} · ${n(k)}</button>`;
    $("#kind-tabs").innerHTML = tab("all", "All") + tab("business", "Business") + tab("friend", "Friends") + tab("family", "Family");
  }

  function renderList() {
    const list = visibleContacts();
    const sel = state.selectedId;

    $("#contact-rows").innerHTML = list.map((c) => `
      <tr class="${c.id === sel && !state.selecting ? "selected" : ""} ${state.picked.has(c.id) ? "picked" : ""}" data-action="select" data-id="${h(c.id)}">
        <td class="pick-col"><input type="checkbox" data-pick="${h(c.id)}" ${state.picked.has(c.id) ? "checked" : ""} aria-label="Select ${h(c.name)}"></td>
        <th scope="row">
          <button class="row-link" data-action="select" data-id="${h(c.id)}">
            <span class="row-name">${h(c.name)}</span>
            <span class="row-sub">${h(c.company || c.title || "")}</span>
          </button>
        </th>
        <td>${kindTag(c.kind)}</td>
        <td>${c.last_contact ? h(fmtDate(c.last_contact)) : '<span class="muted">—</span>'}</td>
        <td>${responseChip(c.response_status)}</td>
        <td class="muted-strong">${h(freqLabel(c.frequency_days))}</td>
        <td>${dueCell(c)}</td>
      </tr>`).join("");

    $("#contact-cards").innerHTML = list.map((c) => {
      const d = dueInfo(c);
      const resp = RESPONSES[c.response_status];
      const bits = [kindLabel(c.kind), c.last_contact ? "Last " + fmtDate(c.last_contact) : "Not logged yet"];
      if (resp && c.response_status !== "none") bits.push(resp.label);
      return `
      <li>
        <button class="contact-card ${c.id === sel && !state.selecting ? "selected" : ""} ${state.picked.has(c.id) ? "picked" : ""}" data-action="select" data-id="${h(c.id)}" ${state.selecting ? `role="checkbox" aria-checked="${state.picked.has(c.id)}"` : ""}>
          <span class="card-check" aria-hidden="true">${state.picked.has(c.id) ? "✓" : ""}</span>
          <span class="avatar ${KINDS[c.kind] ? c.kind : "friend"}">${h(initials(c.name))}</span>
          <span class="card-main">
            <span class="card-top"><span class="card-name">${h(c.name)}</span><span class="card-due ${d.cls}-text">${h(d.kind === "overdue" ? d.days + "d overdue" : d.kind === "soon" || d.kind === "ok" ? fmtDate(d.due) : "")}</span></span>
            <span class="card-sub">${h(bits.join(" · "))}</span>
          </span>
        </button>
      </li>`;
    }).join("");

    const empty = $("#empty-list");
    if (!state.contacts.length) {
      empty.hidden = false;
      empty.innerHTML = `<p><b>No contacts yet.</b></p><p class="muted">Add someone, or import the contacts from your iPhone.</p>
        <div class="empty-actions"><button class="btn primary" data-action="new-contact">Add contact</button><button class="btn" data-action="open-import">Import from iPhone</button></div>`;
    } else if (!list.length) {
      empty.hidden = false;
      empty.innerHTML = `<p class="muted">No contacts match.</p>`;
    } else {
      empty.hidden = true;
    }

    const af = $("#active-filter");
    const quickLabels = { overdue: "Overdue", soon: "Due in the next 7 days", waiting: "Waiting on their reply", your_turn: "Your turn to reply" };
    if (state.quick) {
      af.hidden = false;
      af.innerHTML = `Showing: <b>${quickLabels[state.quick]}</b> <button class="link" data-action="quick" data-key="${state.quick}">Clear</button>`;
    } else af.hidden = true;
    renderBulkBar(list);
  }

  function renderBulkBar(list) {
    document.body.classList.toggle("selecting", state.selecting);
    const toggle = $("#select-toggle");
    toggle.textContent = state.selecting ? "Done" : "Select";
    toggle.setAttribute("aria-pressed", String(state.selecting));
    $("#bulk-bar").hidden = !state.selecting;
    if (!state.selecting) return;
    const n = state.picked.size;
    $("#bulk-count").textContent = `${n} selected`;
    const shown = (list || visibleContacts()).map((c) => c.id);
    const all = $("#pick-all");
    const pickedShown = shown.filter((id) => state.picked.has(id)).length;
    all.checked = shown.length > 0 && pickedShown === shown.length;
    all.indeterminate = pickedShown > 0 && pickedShown < shown.length;
    const freq = $("#bulk-freq");
    if (!freq.options.length) fillSelect(freq, [["", "Choose…"]].concat(FREQUENCIES));
    $("#bulk-kind").disabled = freq.disabled = n === 0;
  }

  function setSelecting(on, preselect) {
    state.selecting = on;
    state.picked = new Set(on && preselect ? preselect : []);
    if (on) state.selectedId = null;
    renderList();
    renderDetail();
  }

  function togglePick(id) {
    if (state.picked.has(id)) state.picked.delete(id); else state.picked.add(id);
    renderList();
  }

  async function applyBulk(fields, what) {
    const ids = Array.from(state.picked);
    if (!ids.length) return;
    try {
      await state.store.updateMany(ids, fields);
      state.contacts.forEach((c) => { if (state.picked.has(c.id)) Object.assign(c, fields); });
      renderSummary(); renderTabs(); renderList();
      toast(`Updated ${ids.length} contact${ids.length === 1 ? "" : "s"}: ${what}`);
    } catch (e) { showError(e); }
  }

  function renderDetail() {
    const el = $("#detail");
    const c = selected();
    document.body.classList.toggle("detail-open", !!c);
    if (!c) {
      el.innerHTML = `<div class="detail-empty"><p class="muted">Select a contact to see notes and conversation history.</p></div>`;
      return;
    }
    const d = dueInfo(c);
    const phoneDigits = (c.phone || "").replace(/[^\d+]/g, "");
    const quick = [
      phoneDigits ? `<a class="quick-action" href="tel:${h(phoneDigits)}">${icon("phone")}Call</a>` : "",
      phoneDigits ? `<a class="quick-action" href="sms:${h(phoneDigits)}">${icon("text")}Text</a>` : "",
      c.email ? `<a class="quick-action" href="mailto:${h(c.email)}">${icon("mail")}Email</a>` : ""
    ].join("");

    el.innerHTML = `
      <div class="detail-top">
        <button class="btn ghost back-btn" data-action="close-detail">${icon("back")}Contacts</button>
      </div>
      <div class="detail-head">
        <span class="avatar large ${KINDS[c.kind] ? c.kind : "friend"}">${h(initials(c.name))}</span>
        <div class="detail-title">
          <h2>${h(c.name)}</h2>
          <div class="muted">${h([c.title, c.company].filter(Boolean).join(" · "))}</div>
          <div class="detail-tags">${kindTag(c.kind)}${c.birthday ? `<span class="muted small">Birthday ${h(fmtBirthday(c.birthday))}</span>` : ""}</div>
        </div>
        <button class="btn icon" data-action="edit-contact" aria-label="Edit contact">${icon("edit")}</button>
      </div>
      ${quick ? `<div class="quick-actions">${quick}</div>` : ""}
      <div class="facts">
        <div class="fact"><span class="fact-label">Last contact</span><span class="fact-value">${c.last_contact ? h(fmtDate(c.last_contact)) : "Not logged yet"}</span></div>
        <div class="fact">
          <label class="fact-label" for="detail-response">Response</label>
          <select id="detail-response" class="fact-select ${RESPONSES[c.response_status] ? RESPONSES[c.response_status].cls : "gray"}-text" data-change="response">
            ${Object.entries(RESPONSES).map(([k, v]) => `<option value="${k}" ${c.response_status === k ? "selected" : ""}>${v.label}</option>`).join("")}
          </select>
        </div>
        <div class="fact">
          <label class="fact-label" for="detail-frequency">Frequency</label>
          <select id="detail-frequency" class="fact-select" data-change="frequency">
            ${FREQUENCIES.map(([v, l]) => `<option value="${v}" ${Number(c.frequency_days) === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>
        </div>
        <div class="fact"><span class="fact-label">Next check-in</span><span class="fact-value ${d.cls}-text">${h(d.kind === "overdue" ? fmtDate(d.due) + " · overdue" : d.due ? fmtDate(d.due) : d.label)}</span></div>
      </div>
      <div class="notes-block">
        <div class="notes-head"><label for="detail-notes">Notes – what you've been talking about</label><span class="muted small" id="notes-status"></span></div>
        <textarea id="detail-notes" rows="4" data-change="notes" placeholder="Kids' names, what they're working on, things to follow up on…">${h(c.notes || "")}</textarea>
      </div>
      <div class="log-block">
        <div class="log-head">Conversation log</div>
        <ul class="log-list" id="log-list">${renderLog()}</ul>
      </div>
      <div class="detail-actions">
        <button class="btn primary" data-action="log">Log a conversation</button>
        <button class="btn" data-action="mark-replied" ${c.response_status === "replied" ? "disabled" : ""}>Mark replied</button>
      </div>`;
  }

  function renderLog() {
    if (!state.interactions.length) return `<li class="muted small">Nothing logged yet. After you talk, tap “Log a conversation.”</li>`;
    return state.interactions.map((i) => `
      <li class="log-item">
        <span class="log-date">${h(fmtDate(i.date))}</span>
        <span class="log-text"><b>${h(i.channel || "Note")}</b>${i.summary ? " – " + h(i.summary) : ""}</span>
        <button class="btn icon ghost tiny" data-action="delete-log" data-id="${h(i.id)}" aria-label="Delete this entry">${icon("x")}</button>
      </li>`).join("");
  }

  function renderAll() { renderSummary(); renderTabs(); renderList(); renderDetail(); }

  function icon(name) {
    const p = {
      phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/>',
      text: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
      mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
      edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
      back: '<path d="m15 18-6-6 6-6"/>',
      x: '<path d="M18 6 6 18M6 6l12 12"/>'
    }[name];
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  }

  // ---------- Actions ----------
  async function reloadContacts() {
    state.contacts = await state.store.listContacts();
    if (state.selectedId && !selected()) state.selectedId = null;
  }

  async function selectContact(id) {
    state.selectedId = id;
    state.interactions = [];
    renderList();
    renderDetail();
    try {
      state.interactions = await state.store.listInteractions(id);
      if (state.selectedId === id) { const ll = $("#log-list"); if (ll) ll.innerHTML = renderLog(); }
    } catch (e) { showError(e); }
    if (window.matchMedia("(max-width: 899px)").matches) window.scrollTo(0, 0);
  }

  async function updateSelected(fields, quiet) {
    const c = selected();
    if (!c) return;
    try {
      const saved = await state.store.saveContact(fields, c.id);
      Object.assign(c, saved || fields);
      renderSummary(); renderTabs(); renderList();
      if (!quiet) renderDetail();
    } catch (e) { showError(e); }
  }

  function fillSelect(sel, pairs, value) {
    sel.innerHTML = pairs.map(([v, l]) => `<option value="${h(v)}">${h(l)}</option>`).join("");
    if (value !== undefined) sel.value = String(value);
  }

  function openContactDialog(c) {
    const f = $("#contact-form");
    f.reset();
    state.editingId = c ? c.id : null;
    $("#contact-dialog-title").textContent = c ? "Edit contact" : "Add contact";
    $("#delete-contact-btn").hidden = !c;
    $("#contact-form-message").textContent = "";
    fillSelect($("#freq-select"), FREQUENCIES, c ? Number(c.frequency_days) || 0 : 30);
    fillSelect($("#resp-select"), Object.entries(RESPONSES).map(([k, v]) => [k, v.label]), c ? c.response_status || "none" : "none");
    if (c) {
      for (const k of ["name", "company", "title", "phone", "email", "birthday", "notes"]) f.elements[k].value = c[k] || "";
      f.elements.last_contact.value = c.last_contact || "";
      f.querySelector(`input[name=kind][value=${KINDS[c.kind] ? c.kind : "friend"}]`).checked = true;
    }
    $("#contact-dialog").showModal();
    setTimeout(() => f.elements.name.focus(), 30);
  }

  async function saveContactForm(e) {
    e.preventDefault();
    const f = e.target;
    const fields = {
      name: f.elements.name.value.trim(),
      kind: f.elements.kind.value || "friend",
      company: f.elements.company.value.trim(),
      title: f.elements.title.value.trim(),
      phone: f.elements.phone.value.trim(),
      email: f.elements.email.value.trim(),
      birthday: f.elements.birthday.value.trim(),
      frequency_days: Number(f.elements.frequency_days.value) || 0,
      last_contact: f.elements.last_contact.value || null,
      response_status: f.elements.response_status.value || "none",
      notes: f.elements.notes.value
    };
    if (!fields.name) { $("#contact-form-message").textContent = "Please enter a name."; return; }
    try {
      const saved = await state.store.saveContact(fields, state.editingId);
      $("#contact-dialog").close();
      await reloadContacts();
      if (saved && saved.id) await selectContact(saved.id);
      renderAll();
      toast(state.editingId ? "Contact saved" : "Contact added");
    } catch (err) {
      $("#contact-form-message").textContent = err.message || String(err);
    }
  }

  async function deleteContact() {
    const c = state.contacts.find((x) => x.id === state.editingId);
    if (!c) return;
    if (!confirm(`Delete ${c.name} and their conversation log? This can't be undone.`)) return;
    try {
      await state.store.deleteContact(c.id);
      $("#contact-dialog").close();
      state.selectedId = null;
      await reloadContacts();
      renderAll();
      toast("Contact deleted");
    } catch (e) { showError(e); }
  }

  function openLogDialog() {
    const c = selected();
    if (!c) return;
    const f = $("#log-form");
    f.reset();
    f.elements.date.value = todayStr();
    $("#log-dialog-name").textContent = "· " + c.name;
    $("#log-form-message").textContent = "";
    $("#log-dialog").showModal();
  }

  async function saveLogForm(e) {
    e.preventDefault();
    const c = selected();
    if (!c) return;
    const f = e.target;
    const entry = { contact_id: c.id, date: f.elements.date.value || todayStr(), channel: f.elements.channel.value, summary: f.elements.summary.value.trim() };
    const status = f.elements.response_status.value;
    try {
      await state.store.addInteraction(entry);
      const fields = { response_status: status };
      if (!c.last_contact || entry.date > c.last_contact) fields.last_contact = entry.date;
      await updateSelected(fields, true);
      $("#log-dialog").close();
      state.interactions = await state.store.listInteractions(c.id);
      renderDetail();
      toast("Conversation logged");
    } catch (err) {
      $("#log-form-message").textContent = err.message || String(err);
    }
  }

  async function deleteLog(id) {
    if (!confirm("Delete this log entry?")) return;
    try {
      await state.store.deleteInteraction(id);
      state.interactions = state.interactions.filter((i) => i.id !== id);
      $("#log-list").innerHTML = renderLog();
    } catch (e) { showError(e); }
  }

  let notesTimer = null;
  function queueNotesSave(value) {
    const status = $("#notes-status");
    if (status) status.textContent = "Editing…";
    clearTimeout(notesTimer);
    notesTimer = setTimeout(async () => {
      await updateSelected({ notes: value }, true);
      const s = $("#notes-status");
      if (s) s.textContent = "Saved";
    }, 700);
  }

  // ---------- Import ----------
  const norm = {
    phone: (p) => (p || "").replace(/\D/g, "").slice(-10),
    email: (e) => (e || "").trim().toLowerCase(),
    name: (n) => (n || "").trim().toLowerCase().replace(/\s+/g, " ")
  };

  function findExisting(row) {
    return state.contacts.find((c) =>
      (row.email && norm.email(c.email) === norm.email(row.email)) ||
      (row.phone && norm.phone(row.phone).length >= 7 && norm.phone(c.phone) === norm.phone(row.phone)) ||
      norm.name(c.name) === norm.name(row.name));
  }

  function openImport() {
    $("#import-step-file").hidden = false;
    $("#import-step-review").hidden = true;
    $("#vcf-input").value = "";
    $("#vcf-name").textContent = "No file chosen";
    $("#import-message").textContent = "";
    $("#import-count").textContent = "";
    $("#import-save-btn").disabled = true;
    state.importRows = [];
    $("#import-dialog").showModal();
  }

  async function readVcf(file) {
    $("#vcf-name").textContent = file.name;
    try {
      const text = await file.text();
      const people = window.VCard.parse(text);
      if (!people.length) { $("#import-message").textContent = "No contacts were found in that file. Make sure it's a .vcf export."; return; }
      const seen = new Set();
      state.importRows = people.map((p, i) => {
        const existing = findExisting(p);
        const key = norm.name(p.name) + "|" + norm.phone(p.phone) + "|" + norm.email(p.email);
        const dupInFile = seen.has(key);
        seen.add(key);
        return Object.assign({}, p, {
          _i: i,
          _existing: existing ? existing.id : null,
          _dupInFile: dupInFile,
          _checked: false,
          kind: p.company ? "business" : "friend",
          frequency_days: 30
        });
      }).filter((r) => !r._dupInFile);
      $("#import-step-file").hidden = true;
      $("#import-step-review").hidden = false;
      $("#import-search").value = "";
      fillSelect($("#import-bulk-freq"), [["", "Frequency…"]].concat(FREQUENCIES));
      renderImportList();
    } catch (e) {
      $("#import-message").textContent = "Couldn't read that file: " + (e.message || e);
    }
  }

  function renderImportList() {
    const q = $("#import-search").value.trim().toLowerCase();
    const rows = state.importRows.filter((r) => !q || [r.name, r.company, r.email, r.phone].join(" ").toLowerCase().includes(q));
    $("#import-list").innerHTML = rows.map((r) => `
      <li class="import-row ${r._checked ? "on" : ""}">
        <label class="import-check">
          <input type="checkbox" data-import="check" data-i="${r._i}" ${r._checked ? "checked" : ""}>
          <span class="import-main">
            <span class="import-name">${h(r.name)} ${r._existing ? '<span class="chip gray">Already in tracker</span>' : ""}</span>
            <span class="import-sub">${h([r.company, r.phone, r.email].filter(Boolean).join(" · ") || "No details")}</span>
          </span>
        </label>
        <select data-import="kind" data-i="${r._i}" aria-label="Type for ${h(r.name)}">
          <option value="business" ${r.kind === "business" ? "selected" : ""}>Business</option>
          <option value="friend" ${r.kind === "friend" ? "selected" : ""}>Friend</option>
          <option value="family" ${r.kind === "family" ? "selected" : ""}>Family</option>
        </select>
        <select data-import="freq" data-i="${r._i}" aria-label="Frequency for ${h(r.name)}">
          ${FREQUENCIES.map(([v, l]) => `<option value="${v}" ${r.frequency_days === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </li>`).join("") || `<li class="muted">No matches.</li>`;
    updateImportCount();
  }

  function updateImportCount() {
    const chosen = state.importRows.filter((r) => r._checked);
    const updates = chosen.filter((r) => r._existing).length;
    $("#import-count").textContent = `${chosen.length} of ${state.importRows.length} selected${updates ? ` (${updates} will update existing)` : ""}`;
    const btn = $("#import-save-btn");
    btn.disabled = !chosen.length;
    btn.textContent = chosen.length ? `Import ${chosen.length}` : "Import";
  }

  async function saveImport() {
    const chosen = state.importRows.filter((r) => r._checked);
    if (!chosen.length) return;
    const btn = $("#import-save-btn");
    btn.disabled = true;
    btn.textContent = "Importing…";
    const clean = (r) => ({
      name: r.name, kind: r.kind, company: r.company || "", title: r.title || "", phone: r.phone || "",
      email: r.email || "", birthday: r.birthday || "", notes: r.notes || "",
      frequency_days: r.frequency_days, response_status: "none", last_contact: null
    });
    try {
      const fresh = chosen.filter((r) => !r._existing).map(clean);
      const inserted = fresh.length ? await state.store.insertContacts(fresh) : [];
      for (const r of chosen.filter((x) => x._existing)) {
        const c = state.contacts.find((x) => x.id === r._existing);
        if (!c) continue;
        const fill = {};
        for (const k of ["company", "title", "phone", "email", "birthday"]) if (!c[k] && r[k]) fill[k] = r[k];
        if (Object.keys(fill).length) await state.store.saveContact(fill, c.id);
      }
      $("#import-dialog").close();
      await reloadContacts();
      state.kind = "all"; state.quick = null; state.search = ""; $("#search").value = "";
      const newIds = (inserted || []).map((c) => c && c.id).filter(Boolean);
      renderAll();
      if (newIds.length > 1) {
        setSelecting(true, newIds);
        toast(`Imported ${chosen.length}. The new ones are selected, so you can set their type.`);
      } else {
        toast(`Imported ${chosen.length} contact${chosen.length === 1 ? "" : "s"}`);
      }
    } catch (e) {
      btn.disabled = false;
      updateImportCount();
      showError(e);
    }
  }

  // ---------- Export ----------
  function csv(rows) {
    return rows.map((r) => r.map((v) => {
      const s = String(v == null ? "" : v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(",")).join("\r\n");
  }
  function download(name, text) {
    const blob = new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportContacts() {
    const rows = [["Name", "Type", "Company", "Title", "Phone", "Email", "Birthday", "Last contact", "Response", "Frequency", "Next check-in", "Notes"]];
    for (const c of state.contacts) {
      const d = dueInfo(c);
      rows.push([c.name, kindLabel(c.kind), c.company, c.title, c.phone, c.email, c.birthday, c.last_contact || "", (RESPONSES[c.response_status] || RESPONSES.none).label, freqLabel(c.frequency_days), d.due || "", c.notes]);
    }
    download(`contacts-${todayStr()}.csv`, csv(rows));
  }
  async function exportLog() {
    try {
      const all = await state.store.allInteractions();
      const names = Object.fromEntries(state.contacts.map((c) => [c.id, c.name]));
      const rows = [["Date", "Contact", "How", "Summary"]].concat(all.map((i) => [i.date, names[i.contact_id] || "", i.channel, i.summary]));
      download(`conversations-${todayStr()}.csv`, csv(rows));
    } catch (e) { showError(e); }
  }

  // ---------- Events ----------
  function closeMenus() { $$("details.menu[open]").forEach((d) => d.removeAttribute("open")); }

  document.addEventListener("click", async (e) => {
    if (!e.target.closest("details.menu")) closeMenus();
    const closer = e.target.closest("[data-close]");
    if (closer) { closer.closest("dialog").close(); return; }
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const a = el.dataset.action;
    if (el.closest("details.menu")) closeMenus();
    switch (a) {
      case "start-demo": startDemo(); break;
      case "toggle-select": setSelecting(!state.selecting); break;
      case "bulk-all": visibleContacts().forEach((c) => state.picked.add(c.id)); renderList(); break;
      case "bulk-none": state.picked.clear(); renderList(); break;
      case "select":
        if (state.selecting) { togglePick(el.dataset.id); break; }
        if (el.dataset.id !== state.selectedId || !document.body.classList.contains("detail-open")) selectContact(el.dataset.id); break;
      case "close-detail": state.selectedId = null; renderList(); renderDetail(); break;
      case "kind": state.kind = el.dataset.kind; renderTabs(); renderList(); break;
      case "quick": state.quick = state.quick === el.dataset.key ? null : el.dataset.key; renderSummary(); renderList(); break;
      case "new-contact": openContactDialog(null); break;
      case "edit-contact": openContactDialog(selected()); break;
      case "log": openLogDialog(); break;
      case "mark-replied": updateSelected({ response_status: "replied" }); toast("Marked as replied"); break;
      case "delete-log": deleteLog(el.dataset.id); break;
      case "open-import": openImport(); break;
      case "import-select-all":
      case "import-select-none": {
        const on = a === "import-select-all";
        const q = $("#import-search").value.trim().toLowerCase();
        state.importRows.forEach((r) => { if (!q || [r.name, r.company, r.email, r.phone].join(" ").toLowerCase().includes(q)) r._checked = on; });
        renderImportList();
        break;
      }
      case "export-contacts": exportContacts(); break;
      case "export-log": exportLog(); break;
      case "sign-out": if (state.client) await state.client.auth.signOut(); location.reload(); break;
    }
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.change === "response") updateSelected({ response_status: t.value });
    if (t.dataset.change === "frequency") updateSelected({ frequency_days: Number(t.value) });
    if (t.id === "sort") { state.sort = t.value; renderList(); }
    if (t.id === "pick-all") {
      visibleContacts().forEach((c) => { if (t.checked) state.picked.add(c.id); else state.picked.delete(c.id); });
      renderList();
    }
    if (t.id === "bulk-kind" && t.value) {
      const k = t.value; t.value = "";
      applyBulk({ kind: k }, kindLabel(k));
    }
    if (t.id === "bulk-freq" && t.value !== "") {
      const f = Number(t.value); t.value = "";
      applyBulk({ frequency_days: f }, freqLabel(f));
    }
    if (t.id === "vcf-input" && t.files[0]) readVcf(t.files[0]);
    if (t.dataset.import) {
      const r = state.importRows.find((x) => x._i === Number(t.dataset.i));
      if (!r) return;
      if (t.dataset.import === "check") { r._checked = t.checked; t.closest(".import-row").classList.toggle("on", t.checked); updateImportCount(); }
      if (t.dataset.import === "kind") r.kind = t.value;
      if (t.dataset.import === "freq") r.frequency_days = Number(t.value);
    }
    if (t.id === "import-bulk-kind" || t.id === "import-bulk-freq") {
      if (!t.value) return;
      state.importRows.forEach((r) => {
        if (!r._checked) return;
        if (t.id === "import-bulk-kind") r.kind = t.value; else r.frequency_days = Number(t.value);
      });
      t.value = "";
      renderImportList();
    }
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "search") { state.search = t.value; renderList(); }
    if (t.id === "import-search") renderImportList();
    if (t.dataset.change === "notes") queueNotesSave(t.value);
  });

  // ---------- Startup ----------
  function show(id) {
    for (const s of ["loading", "setup-screen", "login-screen", "app"]) $("#" + s).hidden = s !== id;
  }

  async function startApp() {
    show("app");
    $("#demo-banner").hidden = !state.demo;
    $("#sign-out-btn").textContent = state.demo ? "Leave demo" : "Sign out";
    try { await reloadContacts(); } catch (e) { showError(e); }
    renderAll();
    if (!state.demo && !state.contacts.length) { /* first run: the empty state offers import */ }
  }

  function startDemo() {
    state.demo = true;
    state.store = new MemoryStore();
    startApp();
  }

  async function boot() {
    $("#contact-form").addEventListener("submit", saveContactForm);
    $("#log-form").addEventListener("submit", saveLogForm);
    $("#delete-contact-btn").addEventListener("click", deleteContact);
    $("#import-save-btn").addEventListener("click", saveImport);

    const cfg = window.APP_CONFIG || {};

    async function sendCode(email, msg) {
      msg.textContent = "Sending…";
      const { error } = await state.client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: cfg.ALLOW_NEW_ACCOUNTS !== false }
      });
      if (error) {
        msg.textContent = /signups not allowed|not found/i.test(error.message) ? "That email doesn't have an account."
          : /rate|seconds/i.test(error.message) ? "Please wait a minute before asking for another code." : error.message;
        return false;
      }
      msg.textContent = "";
      return true;
    }

    function showCodeStep(email) {
      $("#login-form").hidden = true;
      $("#code-form").hidden = false;
      $("#code-email").textContent = email;
      $("#code-message").textContent = "";
      const input = $("#code-form").elements.code;
      input.value = "";
      setTimeout(() => input.focus(), 30);
    }

    $("#login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = e.target.elements.email.value.trim();
      if (await sendCode(email, $("#login-message"))) {
        state.loginEmail = email;
        showCodeStep(email);
      }
    });

    $("#code-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const token = e.target.elements.code.value.replace(/\D/g, "");
      const msg = $("#code-message");
      msg.textContent = "Checking…";
      const { error } = await state.client.auth.verifyOtp({ email: state.loginEmail, token, type: "email" });
      msg.textContent = error
        ? (/expired|invalid/i.test(error.message) ? "That code didn't work or has expired. Check it, or send a new one." : error.message)
        : "";
      // On success, onAuthStateChange opens the app.
    });

    $("#code-form").addEventListener("click", async (e) => {
      const a = e.target.closest("[data-action]");
      if (!a) return;
      e.stopPropagation();
      if (a.dataset.action === "resend-code") {
        if (await sendCode(state.loginEmail, $("#code-message"))) $("#code-message").textContent = "New code sent.";
      }
      if (a.dataset.action === "change-email") {
        $("#code-form").hidden = true;
        $("#login-form").hidden = false;
        $("#login-message").textContent = "";
      }
    });
    const params = new URLSearchParams(location.search);
    const configured = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !/YOUR-/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY);

    if (params.has("demo")) return startDemo();
    if (!configured) return show("setup-screen");
    if (!window.supabase || !window.supabase.createClient) {
      show("setup-screen");
      $("#setup-screen h1").textContent = "Couldn't load the database library";
      $("#setup-screen p").textContent = "Check your internet connection and reload the page.";
      return;
    }

    state.client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    state.store = new SupabaseStore(state.client);
    let started = false;
    const go = (session) => {
      if (session && !started) { started = true; startApp(); }
      else if (!session) { started = false; show("login-screen"); }
    };
    state.client.auth.onAuthStateChange((_event, session) => go(session));
    const { data } = await state.client.auth.getSession();
    go(data.session);
  }

  // Expose a few pure helpers for testing.
  window.__KIT = { dueInfo, addDays, todayStr, fmtBirthday, initials };

  boot().catch(showError);
})();
