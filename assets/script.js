/*
 * Tìm Phòng Trống HCMIU — frontend
 * Backend/dữ liệu giữ nguyên của bản gốc: assets/data.js (const csvData)
 * do crawler Edusoft sinh ra. File này chỉ chứa logic lọc + hiển thị.
 */
(function () {
  "use strict";

  var DAYS = ["Hai", "Ba", "Tư", "Năm", "Sáu", "Bảy"];
  // Khung giờ tiết học HCMIU (thông báo Phòng Đào tạo)
  var PERIOD_TIMES = {
    1: ["08:00", "08:50"], 2: ["08:50", "09:40"], 3: ["09:40", "10:30"],
    4: ["10:35", "11:25"], 5: ["11:25", "12:15"], 6: ["12:15", "13:05"],
    7: ["13:15", "14:05"], 8: ["14:05", "14:55"], 9: ["14:55", "15:45"],
    10: ["15:50", "16:40"]
  };
  var BUILDING_ORDER = { "A1": 1, "A2": 2, "C": 3, "LA1": 4, "LA2": 5, "L": 6 };

  /* ---------- CSV parsing (RFC 4180-ish, quoted fields supported) ---------- */
  function parseCSVLine(line) {
    var out = [], cur = "", inQuotes = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else inQuotes = false;
        } else cur += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ",") { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  }

  function parseCSV(csvText) {
    var lines = String(csvText || "").split(/\r?\n/).map(function (l) { return l.trim(); })
      .filter(function (l) { return l !== ""; });
    if (!lines.length) return [];
    var headers = parseCSVLine(lines[0]);
    while (headers.length && headers[headers.length - 1] === "") headers.pop();
    return lines.slice(1).map(function (line) {
      // Dữ liệu crawler có một cột mã môn trùng ở đầu dòng (dòng bắt đầu bằng ",")
      if (line.startsWith(",") && headers[0] !== "") line = line.substring(1);
      var values = parseCSVLine(line);
      var obj = {};
      headers.forEach(function (h, i) { obj[h] = values[i] !== undefined ? values[i] : ""; });
      return obj;
    });
  }

  function parseDateRange(text) {
    var m = String(text || "").match(/(\d{2})\/(\d{2})\/(\d{4})\s*--\s*(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) return null;
    return {
      from: m[3] + "-" + m[2] + "-" + m[1],
      to: m[6] + "-" + m[5] + "-" + m[4]
    };
  }

  function normalize(rows) {
    return rows.map(function (r) {
      var start = parseInt(r["Tiết BD"], 10);
      var dur = parseInt(r["ST"], 10);
      return {
        day: (r["Thứ"] || "").trim(),
        start: start,
        dur: dur,
        end: start + dur - 1,
        room: (r["Phòng"] || "").trim(),
        subject: (r["Tên môn học"] || "").trim(),
        code: (r["Mã MH"] || "").trim(),
        teacher: (r["Giảng viên"] || "").trim(),
        range: parseDateRange(r["TG học"])
      };
    }).filter(function (e) {
      return e.room && DAYS.indexOf(e.day) !== -1 &&
        !isNaN(e.start) && !isNaN(e.dur) && e.dur > 0;
    });
  }

  function buildingOf(room) {
    var m = String(room).match(/^([A-Za-z]+\d*)\./);
    return m ? m[1].toUpperCase() : "Khác";
  }
  function floorOf(room) {
    var m = String(room).match(/\.(\d)/);
    return m ? parseInt(m[1], 10) : null;
  }
  function roomCompare(a, b) {
    var ba = BUILDING_ORDER[buildingOf(a)] || 99;
    var bb = BUILDING_ORDER[buildingOf(b)] || 99;
    if (ba !== bb) return ba - bb;
    return String(a).localeCompare(String(b), "vi", { numeric: true });
  }

  /*
   * Tìm phòng trống.
   * schedule: mảng đã normalize. day: "Hai".."Bảy". periods: [1..10].
   * dateISO: "yyyy-mm-dd" để chỉ tính lớp diễn ra đúng ngày đó, hoặc null = toàn học kỳ.
   * Phòng ứng viên = phòng có lớp vào thứ đó trong học kỳ (như bản gốc);
   * trạng thái bận/lớp tiếp theo tính theo dateISO nếu có.
   */
  function findEmptyRooms(schedule, day, periods, dateISO) {
    periods = (periods || []).map(Number).filter(function (p) { return p >= 1 && p <= 10; });
    if (!periods.length) return [];
    var maxP = Math.max.apply(null, periods);

    var dayEntries = schedule.filter(function (e) { return e.day === day; });
    var active = dayEntries.filter(function (e) {
      if (!dateISO || !e.range) return true;
      return e.range.from <= dateISO && dateISO <= e.range.to;
    });

    var candidates = new Set(dayEntries.map(function (e) { return e.room; }));
    var byRoom = {};
    active.forEach(function (e) {
      (byRoom[e.room] = byRoom[e.room] || []).push(e);
    });

    var results = [];
    candidates.forEach(function (room) {
      var entries = (byRoom[room] || []).slice().sort(function (a, b) { return a.start - b.start; });
      var occupied = entries.some(function (e) {
        return periods.some(function (p) { return p >= e.start && p <= e.end; });
      });
      if (occupied) return;
      var next = entries.filter(function (e) { return e.start > maxP; })[0] || null;
      results.push({
        room: room,
        building: buildingOf(room),
        floor: floorOf(room),
        nextClass: next ? { start: next.start, end: next.end, subject: next.subject } : null,
        freeUntil: next ? next.start - 1 : 10,
        entries: entries
      });
    });

    results.sort(function (a, b) { return roomCompare(a.room, b.room); });
    return results;
  }

  var api = {
    DAYS: DAYS, PERIOD_TIMES: PERIOD_TIMES,
    parseCSV: parseCSV, parseDateRange: parseDateRange, normalize: normalize,
    buildingOf: buildingOf, floorOf: floorOf, findEmptyRooms: findEmptyRooms
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  /* ---------- UI ---------- */
  var schedule = normalize(parseCSV(typeof csvData !== "undefined" ? csvData : ""));
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    clock: $("clock"), themeBtn: $("themeBtn"), dateInput: $("dateInput"),
    dayPills: $("dayPills"), periodGrid: $("periodGrid"),
    search: $("searchInput"), buildingPills: $("buildingPills"),
    favOnly: $("favOnly"), dateFilter: $("dateFilter"),
    resultTitle: $("resultTitle"), resultSummary: $("resultSummary"),
    results: $("results"), empty: $("emptyState"),
    copyBtn: $("copyBtn"), shareBtn: $("shareBtn"),
    modalBackdrop: $("modalBackdrop"), modalBody: $("modalBody"), modalClose: $("modalClose"),
    toast: $("toast")
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  var toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, 2600);
  }

  /* Thời gian Việt Nam */
  function vnNow() {
    var parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short"
    }).formatToParts(new Date());
    var o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return {
      dateISO: o.year + "-" + o.month + "-" + o.day,
      minutes: parseInt(o.hour, 10) * 60 + parseInt(o.minute, 10),
      timeText: o.hour + ":" + o.minute
    };
  }
  function addDaysISO(iso, n) {
    var d = new Date(iso + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function weekdayOfISO(iso) { // 0=CN .. 6=T7
    return new Date(iso + "T12:00:00Z").getUTCDay();
  }
  function dayNameOfISO(iso) {
    var w = weekdayOfISO(iso);
    return w === 0 ? null : DAYS[w - 1];
  }
  function periodAt(minutes) {
    for (var p = 1; p <= 10; p++) {
      var t = PERIOD_TIMES[p];
      var s = +t[0].slice(0, 2) * 60 + +t[0].slice(3);
      var e = +t[1].slice(0, 2) * 60 + +t[1].slice(3);
      if (minutes >= s && minutes < e) return p;
    }
    return null;
  }
  function nextPeriodAt(minutes) {
    for (var p = 1; p <= 10; p++) {
      var t = PERIOD_TIMES[p];
      if (minutes < +t[0].slice(0, 2) * 60 + +t[0].slice(3)) return p;
    }
    return null;
  }

  /* State */
  var favs = new Set();
  try { favs = new Set(JSON.parse(localStorage.getItem("iu-room-favs") || "[]")); } catch (e) {}
  var state = {
    dateISO: vnNow().dateISO,
    day: null,
    periods: new Set(),
    building: "Tất cả",
    query: "",
    favOnly: false,
    dateFilter: true,
    lastClickedPeriod: null
  };

  function smartDefault() {
    var now = vnNow();
    var iso = now.dateISO;
    if (weekdayOfISO(iso) === 0) iso = addDaysISO(iso, 1);
    var cur = periodAt(now.minutes);
    var next = nextPeriodAt(now.minutes);
    if (iso === now.dateISO && !cur && !next) { // đã hết tiết hôm nay
      iso = addDaysISO(iso, weekdayOfISO(iso) === 6 ? 2 : 1);
      state.periods = new Set([1]);
    } else {
      state.periods = new Set([cur || next || 1]);
    }
    state.dateISO = iso;
    state.day = dayNameOfISO(iso);
  }

  function applyURL() {
    var q = new URLSearchParams(location.search);
    if (!q.toString()) return false;
    if (q.get("date") && dayNameOfISO(q.get("date"))) {
      state.dateISO = q.get("date");
      state.day = dayNameOfISO(state.dateISO);
    }
    if (q.get("p")) {
      state.periods = new Set(q.get("p").split(",").map(Number)
        .filter(function (p) { return p >= 1 && p <= 10; }));
    }
    if (q.get("b")) state.building = q.get("b");
    if (q.get("q")) state.query = q.get("q");
    state.dateFilter = q.get("df") !== "0";
    return true;
  }
  function syncURL() {
    var q = new URLSearchParams();
    q.set("date", state.dateISO);
    if (state.periods.size) q.set("p", Array.from(state.periods).sort(function (a, b) { return a - b; }).join(","));
    if (state.building !== "Tất cả") q.set("b", state.building);
    if (state.query) q.set("q", state.query);
    if (!state.dateFilter) q.set("df", "0");
    history.replaceState(null, "", location.pathname + "?" + q.toString());
  }

  /* Build controls */
  function buildDayPills() {
    var todayName = dayNameOfISO(vnNow().dateISO);
    els.dayPills.innerHTML = DAYS.map(function (d) {
      return '<button type="button" class="pill" data-day="' + d + '" aria-pressed="' +
        (state.day === d) + '">Thứ ' + d +
        (d === todayName ? '<span class="today-dot" title="Hôm nay"></span>' : "") + "</button>";
    }).join("");
  }
  function buildPeriods() {
    var now = vnNow();
    var cur = state.dateISO === now.dateISO ? periodAt(now.minutes) : null;
    var html = "";
    for (var p = 1; p <= 10; p++) {
      html += '<button type="button" class="period' + (p === cur ? " now" : "") +
        '" data-period="' + p + '" aria-pressed="' + state.periods.has(p) + '">' +
        '<span class="num">' + p + "</span>" +
        '<span class="time">' + PERIOD_TIMES[p][0] + "</span>" +
        (p === cur ? '<span class="now-tag">Đang học</span>' : "") +
        "</button>";
    }
    els.periodGrid.innerHTML = html;
  }
  function buildBuildingPills(rooms) {
    var buildings = ["Tất cả"].concat(
      Array.from(new Set(rooms.map(function (r) { return r.building; })))
        .sort(function (a, b) { return (BUILDING_ORDER[a] || 99) - (BUILDING_ORDER[b] || 99); })
    );
    if (buildings.indexOf(state.building) === -1) state.building = "Tất cả";
    els.buildingPills.innerHTML = buildings.map(function (b) {
      return '<button type="button" class="pill" data-building="' + esc(b) +
        '" aria-pressed="' + (state.building === b) + '">' + esc(b) + "</button>";
    }).join("");
  }

  function periodLabel() {
    var ps = Array.from(state.periods).sort(function (a, b) { return a - b; });
    if (!ps.length) return "";
    var contiguous = ps.every(function (p, i) { return i === 0 || p === ps[i - 1] + 1; });
    return contiguous && ps.length > 1
      ? "tiết " + ps[0] + "–" + ps[ps.length - 1]
      : "tiết " + ps.join(", ");
  }
  function dateLabel(iso) {
    var p = iso.split("-");
    return p[2] + "/" + p[1] + "/" + p[0];
  }

  var currentRooms = [];
  var lastCount = 0;
  function animateCount(target) {
    var el = document.getElementById("countNum");
    if (!el) { lastCount = target; return; }
    var from = lastCount; lastCount = target; if (from !== 0) from = target;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || from === target) {
      el.textContent = target; return;
    }
    var t0 = null;
    function step(ts) {
      if (!t0) t0 = ts;
      var k = Math.min((ts - t0) / 320, 1);
      el.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function render() {
    els.dateInput.value = state.dateISO;
    els.search.value = state.query;
    els.favOnly.checked = state.favOnly;
    els.dateFilter.checked = state.dateFilter;
    buildDayPills();
    buildPeriods();
    syncURL();

    var all = findEmptyRooms(schedule, state.day, Array.from(state.periods),
      state.dateFilter ? state.dateISO : null);
    buildBuildingPills(all);

    var rooms = all.filter(function (r) {
      if (state.building !== "Tất cả" && r.building !== state.building) return false;
      if (state.favOnly && !favs.has(r.room)) return false;
      if (state.query && r.room.toLowerCase().indexOf(state.query.toLowerCase()) === -1) return false;
      return true;
    });
    currentRooms = rooms;

    els.resultTitle.textContent = state.periods.size
      ? "Phòng trống thứ " + state.day + " · " + periodLabel()
      : "Chọn tiết để tìm phòng";
    els.resultSummary.innerHTML = state.periods.size
      ? '<b><span id="countNum">0</span> phòng</b> trống' +
        " · " + (state.dateFilter ? "ngày " + dateLabel(state.dateISO) : "toàn học kỳ") +
        " · bấm vào phòng để xem lịch cả tuần"
      : "Chọn ít nhất một tiết ở trên, kết quả hiện ngay không cần bấm tìm.";

    animateCount(rooms.length);
    if (!rooms.length) {
      var bestEl2 = document.getElementById("bestRoom");
      if (bestEl2) bestEl2.hidden = true;
      els.results.innerHTML = "";
      els.empty.hidden = false;
      els.empty.innerHTML = '<div class="big">' +
        (state.periods.size ? "Không còn phòng nào khớp điều kiện" : "Chưa chọn tiết nào") +
        "</div>" +
        (state.periods.size
          ? "Thử bỏ bớt tiết, bỏ bộ lọc tòa/yêu thích, hoặc xem tiết khác nhé."
          : "Ví dụ: bấm “Ngay bây giờ” để tìm phòng trống tiết hiện tại.") +
        '<div class="empty-actions">' +
        '<button type="button" data-empty-action="next">Tiết tiếp theo</button>' +
        '<button type="button" data-empty-action="building">Bỏ lọc tòa</button>' +
        '<button type="button" data-empty-action="reset">Xem tất cả</button></div>';
      return;
    }
    els.empty.hidden = true;
    var bestEl = document.getElementById("bestRoom");
    if (bestEl && rooms.length) {
      var best = rooms[0];
      bestEl.hidden = false;
      bestEl.innerHTML = '<button type="button" class="best-room" data-room="' + esc(best.room) + '">' +
        '<span class="best-label">' + (favs.has(best.room) ? "Yêu thích đang trống" : "Gợi ý nhanh · trống lâu nhất") + "</span>" +
        '<span class="best-name">' + esc(best.room) + "</span>" +
        '<span class="best-meta">Tòa ' + esc(best.building) +
        (best.nextClass ? " · trống tới hết tiết " + best.freeUntil : " · trống tới cuối ngày") +
        "</span></button>";
    } else if (bestEl) { bestEl.hidden = true; }

    rooms.sort(function (a, b) {
      var fa = favs.has(a.room) ? 1 : 0, fb = favs.has(b.room) ? 1 : 0;
      if (fb !== fa) return fb - fa;
      if (b.freeUntil !== a.freeUntil) return b.freeUntil - a.freeUntil;
      return roomCompare(a.room, b.room);
    });
    var groups = {};
    rooms.forEach(function (r) { (groups[r.building] = groups[r.building] || []).push(r); });
    var buildings = Object.keys(groups).sort(function (a, b) {
      return (BUILDING_ORDER[a] || 99) - (BUILDING_ORDER[b] || 99);
    });
    els.results.innerHTML = buildings.map(function (b) {
      var cards = groups[b].map(function (r, i) {
        var occ = {};
        (r.entries || []).forEach(function (e) {
          for (var q = e.start; q <= e.end; q++) occ[q] = true;
        });
        var timeline = '<span class="timeline" aria-hidden="true">' +
          [1,2,3,4,5,6,7,8,9,10].map(function (q) {
            return '<i class="' + (occ[q] ? "busy" : "free") +
              (state.periods.has(q) ? " sel" : "") + '"></i>';
          }).join("") + "</span>";
        var nextText = r.nextClass
          ? "Trống tới hết tiết <b>" + r.freeUntil + "</b> · lớp sau tiết " +
            r.nextClass.start + (r.nextClass.subject ? " (" + esc(r.nextClass.subject) + ")" : "")
          : "Trống tới <b>cuối ngày</b> · không còn lớp nào sau đó";
        return '<div class="room-card" role="button" tabindex="0" data-room="' + esc(r.room) +
          '" style="animation-delay:' + Math.min(i * 35, 350) + 'ms">' +
          '<button type="button" class="fav-btn" data-fav="' + esc(r.room) +
          '" aria-pressed="' + favs.has(r.room) + '" aria-label="Yêu thích phòng ' + esc(r.room) +
          '" title="Yêu thích">' + (favs.has(r.room) ? "★" : "☆") + "</button>" +
          '<div class="room-name">' + esc(r.room) + "</div>" +
          '<div class="room-meta">Tòa ' + esc(r.building) +
          (r.floor ? " · tầng " + r.floor : "") + "</div>" +
          '<div class="room-next">' + nextText + timeline + "</div></div>";
      }).join("");
      return '<h3 class="building-title">Tòa ' + esc(b) +
        ' <span class="count">' + groups[b].length + " phòng</span></h3>" +
        '<div class="room-grid">' + cards + "</div>";
    }).join("");
  }

  /* Room detail modal */
  function openRoom(room) {
    var entries = schedule.filter(function (e) { return e.room === room; });
    var cell = {};
    entries.forEach(function (e) {
      for (var p = e.start; p <= e.end; p++) {
        var k = e.day + "|" + p;
        cell[k] = cell[k] || [];
        var label = e.subject || e.code;
        if (label && cell[k].indexOf(label) === -1) cell[k].push(label);
      }
    });
    var head = "<tr><th>Tiết</th>" + DAYS.map(function (d) {
      return '<th class="' + (d === state.day ? "today" : "") + '">Thứ ' + d + "</th>";
    }).join("") + "</tr>";
    var rows = "";
    for (var p = 1; p <= 10; p++) {
      rows += "<tr><th>" + p + '<br><span style="font-weight:400;color:var(--muted)">' +
        PERIOD_TIMES[p][0] + "</span></th>" + DAYS.map(function (d) {
        var v = cell[d + "|" + p];
        var cls = (v ? "busy" : "free") + (d === state.day ? " today" : "");
        return '<td class="' + cls + '">' + (v ? esc(v.join(" · ")) : "—") + "</td>";
      }).join("") + "</tr>";
    }
    var dayEntries = entries.filter(function (e) { return e.day === state.day; })
      .sort(function (a, b) { return a.start - b.start; });
    var seen = new Set();
    var list = dayEntries.filter(function (e) {
      var k = e.start + "|" + e.end + "|" + e.subject;
      if (seen.has(k)) return false;
      seen.add(k); return true;
    }).map(function (e) {
      return '<li><span class="when">Tiết ' + e.start + "–" + e.end + "</span> · " +
        esc(e.subject || e.code || "Không rõ môn") +
        (e.teacher ? ' <span style="color:var(--muted)">· ' + esc(e.teacher) + "</span>" : "") +
        (e.range ? ' <span style="color:var(--muted)">· ' + dateLabel(e.range.from) +
          " – " + dateLabel(e.range.to) + "</span>" : "") + "</li>";
    }).join("");

    els.modalBody.innerHTML =
      "<h2>Phòng " + esc(room) + "</h2>" +
      '<p class="sub">Tòa ' + esc(buildingOf(room)) +
      (floorOf(room) ? " · tầng " + floorOf(room) : "") +
      " · lịch học cả tuần theo thời khóa biểu học kỳ</p>" +
      '<div class="week-wrap"><table class="week">' + head + rows + "</table></div>" +
      '<h3 style="margin:18px 0 4px">Lớp học thứ ' + state.day + " tại phòng này</h3>" +
      (list ? '<ul class="class-list">' + list + "</ul>"
            : '<p class="sub">Không có lớp nào vào thứ ' + state.day + ".</p>");
    els.modalBackdrop.hidden = false;
    els.modalClose.focus();
  }
  function closeModal() { els.modalBackdrop.hidden = true; }

  /* Events */
  els.dayPills.addEventListener("click", function (ev) {
    var btn = ev.target.closest("[data-day]");
    if (!btn) return;
    var target = DAYS.indexOf(btn.dataset.day) + 1; // 1..6
    var todayISO = vnNow().dateISO;
    var delta = (target - weekdayOfISO(todayISO) + 7) % 7;
    state.dateISO = addDaysISO(todayISO, delta);
    state.day = btn.dataset.day;
    render();
  });
  els.dateInput.addEventListener("change", function () {
    if (!els.dateInput.value) return;
    var iso = els.dateInput.value;
    if (weekdayOfISO(iso) === 0) {
      iso = addDaysISO(iso, 1);
      toast("Chủ nhật trường không có lịch học, mình chuyển sang thứ Hai nhé.");
    }
    state.dateISO = iso;
    state.day = dayNameOfISO(iso);
    render();
  });
  var dragStart = null, dragged = false;
  els.periodGrid.addEventListener("pointerdown", function (ev) {
    var btn = ev.target.closest("[data-period]");
    if (!btn || ev.shiftKey) return;
    dragStart = Number(btn.dataset.period); dragged = false;
  });
  els.periodGrid.addEventListener("pointerover", function (ev) {
    if (dragStart === null || !(ev.buttons & 1)) return;
    var btn = ev.target.closest("[data-period]");
    if (!btn) return;
    var p = Number(btn.dataset.period);
    if (p === dragStart && !dragged) return;
    dragged = true;
    var a = Math.min(dragStart, p), b = Math.max(dragStart, p);
    state.periods = new Set();
    for (var i = a; i <= b; i++) state.periods.add(i);
    state.lastClickedPeriod = p;
    render();
  });
  document.addEventListener("pointerup", function () {
    if (dragged) setTimeout(function () { dragged = false; }, 50);
    dragStart = null;
  });
  els.periodGrid.addEventListener("click", function (ev) {
    if (dragged) return;
    var btn = ev.target.closest("[data-period]");
    if (!btn) return;
    var p = Number(btn.dataset.period);
    if (ev.shiftKey && state.lastClickedPeriod) {
      var a = Math.min(state.lastClickedPeriod, p), b = Math.max(state.lastClickedPeriod, p);
      for (var i = a; i <= b; i++) state.periods.add(i);
    } else if (state.periods.has(p)) state.periods.delete(p);
    else state.periods.add(p);
    state.lastClickedPeriod = p;
    render();
  });
  document.querySelectorAll("[data-preset]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.periods = new Set(btn.dataset.preset.split(",").map(Number));
      render();
    });
  });
  $("nowBtn").addEventListener("click", function () {
    smartDefault();
    var now = vnNow();
    if (state.dateISO !== now.dateISO) toast("Hôm nay đã hết tiết, đang xem ngày học tiếp theo.");
    render();
  });
  $("nextBtn").addEventListener("click", function () {
    var now = vnNow();
    var next = nextPeriodAt(now.minutes);
    if (weekdayOfISO(now.dateISO) !== 0 && next) {
      state.dateISO = now.dateISO;
      state.day = dayNameOfISO(now.dateISO);
      state.periods = new Set([next]);
    } else {
      smartDefault();
      toast("Không còn tiết nào hôm nay, đang xem ngày học tiếp theo.");
    }
    render();
  });
  $("clearBtn").addEventListener("click", function () {
    state.periods = new Set();
    render();
  });
  els.search.addEventListener("input", function () {
    state.query = els.search.value.trim();
    render();
    els.search.focus();
    els.search.setSelectionRange(els.search.value.length, els.search.value.length);
  });
  els.buildingPills.addEventListener("click", function (ev) {
    var btn = ev.target.closest("[data-building]");
    if (!btn) return;
    state.building = btn.dataset.building;
    render();
  });
  els.favOnly.addEventListener("change", function () { state.favOnly = els.favOnly.checked; render(); });
  els.dateFilter.addEventListener("change", function () { state.dateFilter = els.dateFilter.checked; render(); });

  els.results.addEventListener("click", function (ev) {
    var fav = ev.target.closest("[data-fav]");
    if (fav) {
      var room = fav.dataset.fav;
      if (favs.has(room)) favs.delete(room); else favs.add(room);
      try { localStorage.setItem("iu-room-favs", JSON.stringify(Array.from(favs))); } catch (e) {}
      render();
      var nb = els.results.querySelector('[data-fav="' + room + '"]');
      if (nb) nb.classList.add("pop");
      return;
    }
    var card = ev.target.closest("[data-room]");
    if (card) openRoom(card.dataset.room);
  });
  els.results.addEventListener("keydown", function (ev) {
    if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches("[data-room]")) {
      ev.preventDefault();
      openRoom(ev.target.dataset.room);
    }
  });
  els.modalClose.addEventListener("click", closeModal);
  els.modalBackdrop.addEventListener("click", function (ev) {
    if (ev.target === els.modalBackdrop) closeModal();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") closeModal();
  });

  function copyText(text, okMsg) {
    function done() { toast(okMsg); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { toast("Không sao chép được, bạn copy thủ công nhé."); }
      ta.remove();
    }
  }
  els.copyBtn.addEventListener("click", function () {
    if (!currentRooms.length) { toast("Chưa có phòng nào để sao chép."); return; }
    var text = "Phòng trống thứ " + state.day + " " + periodLabel() +
      " (" + dateLabel(state.dateISO) + "): " +
      currentRooms.map(function (r) { return r.room; }).join(", ");
    copyText(text, "Đã sao chép " + currentRooms.length + " phòng.");
  });
  els.shareBtn.addEventListener("click", function () {
    syncURL();
    if (navigator.share) {
      navigator.share({ title: document.title, url: location.href }).catch(function () {});
    } else {
      copyText(location.href, "Đã sao chép link chia sẻ.");
    }
  });

  /* Theme + clock */
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("iu-room-theme", t); } catch (e) {}
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem("iu-room-theme"); } catch (e) {}
  setTheme(savedTheme || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  els.themeBtn.addEventListener("click", function () {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });
  function tickClock() {
    var now = vnNow();
    var day = dayNameOfISO(now.dateISO);
    els.clock.innerHTML = "<b>" + now.timeText + "</b> · " +
      (day ? "Thứ " + day : "Chủ nhật") + " " + dateLabel(now.dateISO);
    var bar = document.getElementById("dayProgress");
    if (bar) {
      var pct = Math.max(0, Math.min(100, (now.minutes - 480) / (1000 - 480) * 100));
      bar.style.width = pct + "%";
    }
  }
  tickClock();
  setInterval(function () { tickClock(); buildPeriods(); }, 30000);

  document.querySelectorAll("[data-proxy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = document.getElementById(btn.dataset.proxy);
      if (target) target.click();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });

  document.addEventListener("click", function (ev) {
    var act = ev.target.closest("[data-empty-action]");
    if (act) {
      var a = act.dataset.emptyAction;
      if (a === "next") { document.getElementById("nextBtn").click(); return; }
      if (a === "building") state.building = "Tất cả";
      if (a === "reset") { state.building = "Tất cả"; state.favOnly = false; state.query = ""; }
      render(); return;
    }
    var bestBtn = ev.target.closest(".best-room");
    if (bestBtn) openRoom(bestBtn.dataset.room);
  });
  document.addEventListener("keydown", function (ev) {
    var tag = (ev.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (ev.key === "/") { ev.preventDefault(); els.search.focus(); return; }
    if (/^[0-9]$/.test(ev.key)) {
      var p = ev.key === "0" ? 10 : Number(ev.key);
      if (state.periods.has(p)) state.periods.delete(p); else state.periods.add(p);
      state.lastClickedPeriod = p;
      render();
    }
  });
  document.addEventListener("visibilitychange", function () {
    document.documentElement.classList.toggle("tab-hidden", document.hidden);
  });

  /* Init */
  smartDefault();
  applyURL();
  if (!state.day) state.day = dayNameOfISO(state.dateISO) || "Hai";
  render();
})();
