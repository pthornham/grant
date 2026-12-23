// Reads .vcf (vCard) files, such as an iPhone or iCloud contacts export,
// into plain contact objects. Runs entirely in the browser.
(function (root) {
  "use strict";

  function unfold(text) {
    const out = [];
    for (const raw of text.replace(/\r\n|\r/g, "\n").split("\n")) {
      if (/^[ \t]/.test(raw) && out.length) out[out.length - 1] += raw.slice(1);
      else out.push(raw);
    }
    return out;
  }

  // Split on ; or , that isn't escaped with a backslash.
  function splitUnescaped(value, sep) {
    const parts = [];
    let cur = "";
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (ch === "\\" && i + 1 < value.length) { cur += ch + value[i + 1]; i++; continue; }
      if (ch === sep) { parts.push(cur); cur = ""; continue; }
      cur += ch;
    }
    parts.push(cur);
    return parts;
  }

  function unescapeValue(v) {
    return v.replace(/\\(n|N|,|;|\\)/g, (m, c) => (c === "n" || c === "N" ? "\n" : c)).trim();
  }

  function decodeQuotedPrintable(v) {
    const bytes = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(v.substr(i + 1, 2))) {
        bytes.push(parseInt(v.substr(i + 1, 2), 16));
        i += 2;
      } else {
        bytes.push(v.charCodeAt(i) & 0xff);
      }
    }
    try { return new TextDecoder("utf-8").decode(new Uint8Array(bytes)); }
    catch (e) { return v; }
  }

  // Returns "YYYY-MM-DD", "MM-DD" (no year), or "".
  function normalizeBirthday(v) {
    v = (v || "").trim().split("T")[0];
    let m;
    if ((m = v.match(/^(\d{4})-?(\d{2})-?(\d{2})$/))) {
      // Apple uses the year 1604 to mean "no year".
      return m[1] === "1604" ? `${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
    }
    if ((m = v.match(/^--(\d{2})-?(\d{2})$/))) return `${m[1]}-${m[2]}`;
    return "";
  }

  function pick(list) {
    if (!list.length) return "";
    const preferred = list.find((x) => x.pref) || list.find((x) => x.mobile) || list[0];
    return preferred.value;
  }

  function parse(text) {
    const lines = unfold(text || "");
    const cards = [];
    let cur = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      if (/^BEGIN:VCARD/i.test(line)) { cur = { tels: [], emails: [] }; continue; }
      if (/^END:VCARD/i.test(line)) { if (cur) cards.push(cur); cur = null; continue; }
      if (!cur) continue;

      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const left = line.slice(0, colon);
      let value = line.slice(colon + 1);
      const segs = left.split(";");
      const name = segs[0].replace(/^item\d+\./i, "").toUpperCase();
      const params = segs.slice(1).join(";").toUpperCase();

      if (params.includes("QUOTED-PRINTABLE")) {
        while (value.endsWith("=") && i + 1 < lines.length) value = value.slice(0, -1) + lines[++i];
        value = decodeQuotedPrintable(value);
      }

      switch (name) {
        case "FN": cur.fn = unescapeValue(value); break;
        case "N": cur.n = splitUnescaped(value, ";").map(unescapeValue); break;
        case "ORG": cur.org = unescapeValue(splitUnescaped(value, ";")[0] || ""); break;
        case "TITLE": cur.title = unescapeValue(value); break;
        case "TEL":
          cur.tels.push({
            value: unescapeValue(value).replace(/^tel:/i, ""),
            pref: /PREF/.test(params),
            mobile: /CELL|IPHONE|MOBILE/.test(params)
          });
          break;
        case "EMAIL":
          cur.emails.push({ value: unescapeValue(value).replace(/^mailto:/i, ""), pref: /PREF/.test(params) });
          break;
        case "BDAY": cur.bday = normalizeBirthday(value); break;
        case "NOTE": cur.note = unescapeValue(value); break;
        case "X-ABSHOWAS": if (/COMPANY/i.test(value)) cur.isCompany = true; break;
      }
    }

    return cards
      .map((c) => {
        const n = c.n || [];
        const fromN = [n[3], n[1], n[2], n[0], n[4]].filter(Boolean).join(" ").trim();
        const name = (c.isCompany ? c.org : "") || c.fn || fromN || c.org || pick(c.emails) || pick(c.tels);
        return {
          name: (name || "").trim(),
          company: c.isCompany ? "" : (c.org || ""),
          title: c.title || "",
          phone: pick(c.tels),
          email: pick(c.emails),
          birthday: c.bday || "",
          notes: c.note || ""
        };
      })
      .filter((c) => c.name);
  }

  root.VCard = { parse, normalizeBirthday };
  if (typeof module !== "undefined") module.exports = root.VCard;
})(typeof window !== "undefined" ? window : globalThis);
