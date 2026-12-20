// ==========================================
// KEPLER INSIGHT PICKLEBALL RESERVATION SYSTEM
// ==========================================

(function () {
    'use strict';

    // --- Configuration ---
    const CONFIG = {
        courts: [
            { id: 1, name: 'Court 1', type: 'pickleball', label: 'Pickleball' },
            { id: 2, name: 'Court 2', type: 'pickleball', label: 'Pickleball' },
            { id: 3, name: 'Court 3', type: 'dual', label: 'Pickleball / Badminton', sports: ['pickleball', 'badminton'] }
        ],
        // Not bookable, but kept so historic bookings and blocked slots still
        // show a real name instead of falling back to "Court 4".
        retiredCourts: [
            { id: 4, name: 'Table 1', type: 'table-tennis', label: 'Table Tennis' },
            { id: 5, name: 'Table 2', type: 'table-tennis', label: 'Table Tennis' }
        ],
        schedule: {
            weekday: { start: 18, end: 24 },
            weekend: { start: 16, end: 24 }
        },
        // Specific dates that open outside their usual weekday/weekend hours.
        // Keyed YYYY-MM-DD; overrides the weekday/weekend schedule entirely.
        scheduleExceptions: {
            '2026-09-18': { start: 16, end: 24 },
            '2026-09-21': { start: 16, end: 24 }
        },
        // Limited-run offers. A promo both opens its hours on matching dates
        // and prices them, so the extra slots and their rate stay in step.
        // weekdays uses JS getDay(): 0 = Sunday ... 6 = Saturday.
        promos: [
            {
                label: 'Holiday Rate',
                from: '2026-12-16',
                to: '2027-01-01',
                weekdays: [0, 1, 2, 3, 4, 5, 6],
                hours: [16, 17],
                sports: ['pickleball', 'badminton'],
                rate: 200
            }
        ],
        rates: {
            pickleball: 300,
            badminton: 300,
            peakStart: 18,
            tableTennisPeak: 200,
            tableTennisOffPeak: 120
        },
        adminPassword: null
    };

    // --- State ---
    const State = {
        currentPlayer: JSON.parse(localStorage.getItem('pkl_currentPlayer') || 'null'),
        booking: { court: null, date: null, slots: [], sport: null },
        bookingContact: null,
        pendingLoginEmail: null,
        homeTab: 'book',
        bookingDate: todayStr(),
        weekOffset: 0,
        calendarMonth: new Date().getMonth(),
        calendarYear: new Date().getFullYear(),
        admin: {
            loggedIn: false,
            activeTab: 'bookings',
            scheduleDate: todayStr(),
            bookingFilter: { q: '', status: 'all', from: '', to: '' },
            editingOpenPlay: null,
            overrideDate: '',
            editingExpense: null,
            expenseFilter: { q: '', category: 'all', from: '', to: '' },
            refocusExpenseSearch: false,
            selectedPending: [],
            refocusSearch: false
        }
    };

    // --- Helpers ---
    function todayStr() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function genId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    function genConfirmation() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = 'PKL-';
        for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
        return code;
    }

    function formatDate(dateStr) {
        const d = new Date(dateStr + 'T00:00:00');
        return d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    }

    function formatDateShort(dateStr) {
        const d = new Date(dateStr + 'T00:00:00');
        return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    }

    function formatHour(h) {
        if (h === 0 || h === 24) return '12:00 AM';
        if (h === 12) return '12:00 PM';
        return h > 12 ? `${h - 12}:00 PM` : `${h}:00 AM`;
    }

    // "4-5 PM" / "11 PM-12 AM". The full form is too wide to fit three court
    // columns on a phone without horizontal scrolling.
    function formatHourRangeShort(h) {
        function part(x) {
            var n = x % 24;
            if (n === 0) return { n: 12, m: 'AM' };
            if (n === 12) return { n: 12, m: 'PM' };
            return n > 12 ? { n: n - 12, m: 'PM' } : { n: n, m: 'AM' };
        }
        var a = part(h);
        var b = part(h + 1);
        return a.m === b.m
            ? a.n + '-' + b.n + ' ' + a.m
            : a.n + ' ' + a.m + '-' + b.n + ' ' + b.m;
    }

    function formatCurrency(amount) {
        return '₱' + amount.toLocaleString('en-PH', { minimumFractionDigits: 2 });
    }

    function isWeekend(dateStr) {
        const d = new Date(dateStr + 'T00:00:00');
        return d.getDay() === 0 || d.getDay() === 6;
    }

    // Promos that cover a date, regardless of hour or sport.
    function promosForDate(dateStr) {
        if (!dateStr) return [];
        var dow = new Date(dateStr + 'T00:00:00').getDay();
        return (CONFIG.promos || []).filter(function (p) {
            return dateStr >= p.from && dateStr <= p.to && p.weekdays.indexOf(dow) >= 0;
        });
    }

    function promoFor(dateStr, hour, sport) {
        return promosForDate(dateStr).find(function (p) {
            return p.hours.indexOf(hour) >= 0
                && p.sports.indexOf(sport || 'pickleball') >= 0;
        }) || null;
    }

    function getSchedule(dateStr) {
        var sched = CONFIG.scheduleExceptions[dateStr]
            || (isWeekend(dateStr) ? CONFIG.schedule.weekend : CONFIG.schedule.weekday);

        // A promo opens its own hours, so pull the start earlier when needed
        // rather than requiring a matching scheduleExceptions entry per date.
        var promos = promosForDate(dateStr);
        if (promos.length === 0) return sched;

        var earliest = sched.start;
        promos.forEach(function (p) {
            p.hours.forEach(function (h) { if (h < earliest) earliest = h; });
        });
        return earliest < sched.start ? { start: earliest, end: sched.end } : sched;
    }

    function getAvailableHours(dateStr) {
        const sched = getSchedule(dateStr);
        const hours = [];
        for (let h = sched.start; h < sched.end; h++) hours.push(h);
        return hours;
    }

    function getCourtConfig(courtId) {
        return CONFIG.courts.find(function(c) { return c.id === courtId; })
            || (CONFIG.retiredCourts || []).find(function(c) { return c.id === courtId; });
    }

    function getCourtName(courtId) {
        var c = getCourtConfig(courtId);
        return c ? c.name : 'Court ' + courtId;
    }

    // Derived from the promo's own weekdays so the wording can never claim a
    // different set of days from the one actually priced.
    function promoDaysLabel(p) {
        var days = p.weekdays.slice().sort();
        var DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        if (days.length === 7) return 'Every day';
        if (String(days) === String([1, 2, 3, 4, 5])) return 'Weekdays';
        if (String(days) === String([0, 6])) return 'Weekends';
        return days.map(function (d) { return DAY[d]; }).join(', ');
    }

    // Banner for any promo that has not finished yet, so the rates card does
    // not quietly disagree with what the booking grid charges.
    function activePromoNote() {
        var today = todayStr();
        var live = (CONFIG.promos || []).filter(function (p) { return p.to >= today; });
        if (live.length === 0) return '';
        return live.map(function (p) {
            var hrs = p.hours.slice().sort(function (a, b) { return a - b; });
            var sports = p.sports.map(formatSport).join(' / ');
            return '<div class="promo-note">' +
                '<strong>' + escapeHtml(p.label) + '</strong> &mdash; ' +
                sports + ' at <strong>&#8369;' + p.rate + '/hr</strong>, ' +
                formatHour(hrs[0]) + ' to ' + formatHour(hrs[hrs.length - 1] + 1) +
                '<br><small>' + promoDaysLabel(p) + ', ' + formatDate(p.from) + ' to ' + formatDate(p.to) + '</small>' +
            '</div>';
        }).join('');
    }

    function formatSport(sport) {
        if (!sport) return '';
        if (sport === 'table-tennis') return 'Table Tennis';
        return sport.charAt(0).toUpperCase() + sport.slice(1);
    }

    // dateStr is required for promo pricing; without it the base rate applies.
    function getRate(hour, courtId, sport, dateStr) {
        var promo = promoFor(dateStr, hour, sport);
        if (promo) return promo.rate;

        var court = getCourtConfig(courtId);
        var isPeak = hour >= CONFIG.rates.peakStart;
        if (court) {
            if (court.type === 'table-tennis') return isPeak ? CONFIG.rates.tableTennisPeak : CONFIG.rates.tableTennisOffPeak;
            if (sport === 'badminton') return CONFIG.rates.badminton;
        }
        return CONFIG.rates.pickleball;
    }

    function getDiscount(slotCount) {
        return 0;
    }

    function getRateLabel(hour, courtId, sport) {
        var court = getCourtConfig(courtId);
        if (court && court.type === 'table-tennis') {
            return hour < CONFIG.rates.peakStart ? 'Off-Peak' : 'Peak';
        }
        return '';
    }

    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function readAsDataUrl(file) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onerror = function () { reject(new Error('Could not read file')); };
            reader.onload = function (e) { resolve(e.target.result); };
            reader.readAsDataURL(file);
        });
    }

    // Phone photos run 3-8MB, and base64 inflates them ~33% — past Vercel's
    // 4.5MB request cap. Downscaling to JPEG keeps a receipt legible at a
    // fraction of the size, so uploads succeed and rows stay small.
    function compressImage(file, maxDim, quality) {
        return new Promise(function (resolve, reject) {
            readAsDataUrl(file).then(function (dataUrl) {
                var img = new Image();
                img.onerror = function () { reject(new Error('Could not decode image')); };
                img.onload = function () {
                    var w = img.width;
                    var h = img.height;
                    if (!w || !h) { reject(new Error('Empty image')); return; }
                    if (w > maxDim || h > maxDim) {
                        if (w >= h) { h = Math.round(h * maxDim / w); w = maxDim; }
                        else { w = Math.round(w * maxDim / h); h = maxDim; }
                    }
                    try {
                        var canvas = document.createElement('canvas');
                        canvas.width = w;
                        canvas.height = h;
                        var ctx = canvas.getContext('2d');
                        // JPEG has no alpha; without this, transparent PNGs go black.
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, w, h);
                        ctx.drawImage(img, 0, 0, w, h);
                        resolve(canvas.toDataURL('image/jpeg', quality));
                    } catch (err) {
                        reject(err);
                    }
                };
                img.src = dataUrl;
            }).catch(reject);
        });
    }

    function dataUrlToBlob(dataUrl) {
        var parts = String(dataUrl).split(',');
        var mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
        var bin = atob(parts[1]);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type: mime });
    }

    // Uploads the receipt straight to Supabase Storage and returns a
    // "storage:<path>" reference. Returns null if anything goes wrong so the
    // caller can fall back to storing the image inline — a storage outage
    // should never block a booking.
    async function uploadReceipt(dataUrl) {
        try {
            var signed = await fetch('/api/receipt-upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            });
            if (!signed.ok) return null;
            var info = await signed.json();
            if (!info || !info.uploadUrl || !info.path) return null;

            var put = await fetch(info.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'image/jpeg' },
                body: dataUrlToBlob(dataUrl)
            });
            if (!put.ok) return null;
            return 'storage:' + info.path;
        } catch (err) {
            console.warn('Receipt storage upload failed, storing inline:', err);
            return null;
        }
    }

    // escapeHtml leaves quotes intact, which breaks out of an attribute value.
    function escapeAttr(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    // Shared by single and bulk approve. Throws if the status write fails so
    // bulk approve can count failures; the email is fire-and-forget.
    async function approveOne(id) {
        await Data.updateReservationStatus(id, 'paid');
        var res = Data.getReservations().find(function(r) { return r.id === id; });
        if (res) {
            var player = Data.getPlayer(res.playerId);
            if (player) sendBookingEmail('confirmed', res, player.fullName, player.email);
        }
    }

    // Awaitable counterpart to sendBookingEmail, for flows that need to report
    // success or failure per booking. The server reads the recipient and all
    // content from the database, so only the code and type are sent.
    async function sendBookingEmailAsync(type, reservation) {
        var headers = { 'Content-Type': 'application/json' };
        var token = sessionStorage.getItem('pkl_adminToken');
        if (token) headers['Authorization'] = 'Bearer ' + token;

        var resp = await fetch('/api/send-email', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify({
                type: type,
                data: { confirmationCode: reservation.confirmationCode }
            })
        });
        if (!resp.ok) {
            var body = await resp.json().catch(function () { return {}; });
            throw new Error(body.error || ('HTTP ' + resp.status));
        }
        return resp.json().catch(function () { return {}; });
    }

    // The paid subset of whatever the Bookings filters currently show.
    function currentFilteredPaidBookings() {
        var f = State.admin.bookingFilter;
        return Data.getReservations().filter(function (r) {
            if (r.paymentStatus !== 'paid') return false;
            if (f.status !== 'all' && r.paymentStatus !== f.status) return false;
            if (f.from && r.date < f.from) return false;
            if (f.to && r.date > f.to) return false;
            if (f.q) {
                var player = Data.getPlayer(r.playerId);
                var hay = [
                    r.confirmationCode,
                    player ? player.fullName : '',
                    getCourtName(r.courtId),
                    r.date,
                    r.paymentMethod
                ].join(' ').toLowerCase();
                if (hay.indexOf(f.q.toLowerCase()) < 0) return false;
            }
            return true;
        }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    }

    function sendBookingEmail(type, reservation, playerName, playerEmail) {
        var courtConfig = getCourtConfig(reservation.courtId);
        var payload = {
            type: type,
            data: {
                confirmationCode: reservation.confirmationCode,
                playerName: playerName,
                playerEmail: playerEmail,
                courtName: courtConfig ? courtConfig.name : 'Court ' + reservation.courtId,
                sport: reservation.sport || 'pickleball',
                date: reservation.date,
                slots: reservation.slots,
                totalAmount: reservation.totalAmount,
                paymentMethod: reservation.paymentMethod
            }
        };
        // Confirmed and rejected notices are admin-only server-side, so the
        // session token has to ride along. This is a raw fetch rather than
        // Data._api because it is fire-and-forget and must not throw.
        var headers = { 'Content-Type': 'application/json' };
        var token = sessionStorage.getItem('pkl_adminToken');
        if (token) headers['Authorization'] = 'Bearer ' + token;

        fetch('/api/send-email', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(payload)
        }).then(function(resp) {
            if (!resp.ok) {
                console.error('Email API error:', resp.status);
                // Surface it: a silently failing email looks identical to a
                // working one, which is how this went unnoticed.
                UI.toast('Booking saved, but the email could not be sent', 'warning');
            }
        }).catch(function(err) {
            console.error('Email send failed:', err);
            UI.toast('Booking saved, but the email could not be sent', 'warning');
        });
    }

    // --- Data Layer (API-backed with in-memory cache) ---
    const Data = {
        _players: [],
        _reservations: [],
        _overrides: [],
        _openPlay: [],
        _ready: false,
        _writing: false,

        async _api(endpoint, method, body) {
            var opts = { method: method || 'GET', headers: { 'Content-Type': 'application/json' } };
            var token = sessionStorage.getItem('pkl_adminToken') || localStorage.getItem('pkl_playerToken');
            if (token) opts.headers['Authorization'] = 'Bearer ' + token;
            if (body) opts.body = JSON.stringify(body);
            var resp = await fetch('/api/' + endpoint, opts);
            if (resp.status === 401 && sessionStorage.getItem('pkl_adminToken')) {
                // Admin session expired (12h) — send them back to the login
                // rather than surfacing a generic failure on every action.
                sessionStorage.removeItem('pkl_adminToken');
                State.admin.loggedIn = false;
                UI.toast('Admin session expired. Please log in again.', 'warning');
                handleRoute();
            }
            if (!resp.ok) throw new Error('API error: ' + resp.status);
            return resp.json();
        },

        async init() {
            try {
                var results = await Promise.all([
                    this._api('players'),
                    this._api('reservations'),
                    this._api('overrides'),
                    // Open play is non-essential, so a failure here must not
                    // take down the booking grid with it.
                    this._api('open-play').catch(function () { return []; })
                ]);
                this._players = (results[0] || []).map(function(p) {
                    return { id: p.id, fullName: p.full_name || p.fullName, email: p.email, contactNumber: p.contact_number || p.contactNumber || '', emergencyContact: p.emergency_contact || p.emergencyContact || '', createdAt: p.created_at || p.createdAt };
                });
                this._reservations = (results[1] || []).map(function(r) {
                    if (typeof r.slots === 'string') r.slots = JSON.parse(r.slots);
                    if (!Array.isArray(r.slots)) r.slots = [];
                    return r;
                });
                this._overrides = results[2] || [];
                this._openPlay = results[3] || [];
                this._ready = true;
            } catch (e) {
                console.error('Data init failed:', e);
                this._players = [];
                this._reservations = [];
                this._overrides = [];
                this._openPlay = [];
                this._ready = true;
            }
        },

        async refresh() {
            if (this._writing) return;
            await this.init();
        },

        getPlayers() { return this._players; },
        // POST upserts on email, so the row that comes back may be an existing
        // player with a different id than the one generated here. Always trust
        // the server's id or reservations end up pointing at a nonexistent player.
        async addPlayer(p) {
            p.id = genId();
            p.createdAt = new Date().toISOString();
            var saved = await this._api('players', 'POST', p);
            var player = {
                id: (saved && saved.id) || p.id,
                fullName: (saved && saved.full_name) || p.fullName,
                email: (saved && saved.email) || p.email,
                contactNumber: (saved && saved.contact_number) || p.contactNumber || '',
                createdAt: (saved && saved.created_at) || p.createdAt
            };
            var idx = this._players.findIndex(function(x) { return x.id === player.id; });
            if (idx >= 0) this._players[idx] = player;
            else this._players.push(player);
            return player;
        },
        getPlayer(id) { return this._players.find(function(p) { return p.id === id; }); },

        getReservations() { return this._reservations; },
        async addReservation(r) {
            r.id = genId();
            r.confirmationCode = genConfirmation();
            r.createdAt = new Date().toISOString();
            await this._api('reservations', 'POST', r);
            this._reservations.push(r);
            return r;
        },
        getReservationsByPlayer(playerId) {
            return this._reservations.filter(function(r) { return r.playerId === playerId; }).sort(function(a, b) { return (b.createdAt || '').localeCompare(a.createdAt || ''); });
        },
        getReservationsByDate(date) {
            return this._reservations.filter(function(r) { return r.date === date && r.paymentStatus !== 'cancelled'; });
        },
        getReservationsByCourtAndDate(courtId, date) {
            return this._reservations.filter(function(r) { return r.courtId === courtId && r.date === date && r.paymentStatus !== 'cancelled' && r.paymentStatus !== 'rejected'; });
        },
        async cancelReservation(id) {
            var idx = this._reservations.findIndex(function(r) { return r.id === id; });
            if (idx < 0) return;
            var previous = this._reservations[idx].paymentStatus;
            this._writing = true;
            this._reservations[idx].paymentStatus = 'cancelled';
            try {
                await this._api('reservations', 'PATCH', { id: id, paymentStatus: 'cancelled' });
            } catch (e) {
                this._reservations[idx].paymentStatus = previous;
                throw e;
            } finally {
                this._writing = false;
            }
        },
        isSlotBooked(courtId, date, hour) {
            return this.getReservationsByCourtAndDate(courtId, date)
                .some(function(r) { return r.slots.some(function(s) { return s.hour === hour; }); });
        },

        getOverrides() { return this._overrides; },
        async addOverride(o) {
            o.id = genId();
            await this._api('overrides', 'POST', o);
            this._overrides.push(o);
            return o;
        },
        async removeOverride(id) {
            this._writing = true;
            this._overrides = this._overrides.filter(function(o) { return o.id !== id; });
            await this._api('overrides', 'DELETE', { id: id });
            this._writing = false;
        },
        isSlotBlocked(courtId, date, hour) {
            return this._overrides.find(function(o) { return o.courtId === courtId && o.date === date && o.hour === hour; }) || false;
        },

        // Admin-only, so loaded on demand rather than in init() — a visitor
        // must never fire a request that just 401s.
        _expenses: [],
        _expensesLoaded: false,
        async ensureExpenses(force) {
            if (this._expensesLoaded && !force) return this._expenses;
            this._expenses = await this._api('expenses');
            this._expensesLoaded = true;
            return this._expenses;
        },
        getExpenses() { return this._expenses; },
        async addExpense(x) {
            x.id = genId();
            var saved = await this._api('expenses', 'POST', x);
            this._expenses.unshift(saved);
            return saved;
        },
        async updateExpense(id, updates) {
            var saved = await this._api('expenses', 'PATCH', Object.assign({ id: id }, updates));
            var idx = this._expenses.findIndex(function (x) { return x.id === id; });
            if (idx >= 0) this._expenses[idx] = saved;
            return saved;
        },
        async deleteExpense(id) {
            await this._api('expenses', 'DELETE', { id: id });
            this._expenses = this._expenses.filter(function (x) { return x.id !== id; });
        },

        getOpenPlay() { return this._openPlay; },
        // Upcoming and active only — what a visitor should actually see.
        getUpcomingOpenPlay() {
            var today = todayStr();
            return this._openPlay
                .filter(function(e) { return e.active && e.eventDate >= today; })
                .sort(function(a, b) { return a.eventDate.localeCompare(b.eventDate); });
        },
        async addOpenPlay(e) {
            e.id = genId();
            var saved = await this._api('open-play', 'POST', e);
            this._openPlay.push(saved);
            return saved;
        },
        async updateOpenPlay(id, updates) {
            var saved = await this._api('open-play', 'PATCH', Object.assign({ id: id }, updates));
            var idx = this._openPlay.findIndex(function(e) { return e.id === id; });
            if (idx >= 0) this._openPlay[idx] = saved;
            return saved;
        },
        async deleteOpenPlay(id) {
            await this._api('open-play', 'DELETE', { id: id });
            this._openPlay = this._openPlay.filter(function(e) { return e.id !== id; });
        },

        isSlotAvailable(courtId, date, hour) {
            return !this.isSlotBooked(courtId, date, hour) && !this.isSlotBlocked(courtId, date, hour);
        },

        getAllReservationsInRange(startDate, endDate) {
            return this._reservations.filter(function(r) {
                return r.date >= startDate && r.date <= endDate && r.paymentStatus !== 'cancelled';
            });
        },

        async updateReservationStatus(id, status) {
            var idx = this._reservations.findIndex(function(r) { return r.id === id; });
            if (idx < 0) return;
            var previous = this._reservations[idx].paymentStatus;
            this._writing = true;
            this._reservations[idx].paymentStatus = status;
            try {
                await this._api('reservations', 'PATCH', { id: id, paymentStatus: status });
            } catch (e) {
                this._reservations[idx].paymentStatus = previous;
                throw e;
            } finally {
                this._writing = false;
            }
        },

        async updateReservation(id, updates) {
            var idx = this._reservations.findIndex(function(r) { return r.id === id; });
            if (idx < 0) return;
            var previous = Object.assign({}, this._reservations[idx]);
            this._writing = true;
            Object.assign(this._reservations[idx], updates);
            try {
                await this._api('reservations', 'PATCH', Object.assign({ id: id }, updates));
            } catch (e) {
                this._reservations[idx] = previous;
                throw e;
            } finally {
                this._writing = false;
            }
        },

        async deleteReservation(id) {
            var previous = this._reservations;
            this._writing = true;
            this._reservations = this._reservations.filter(function(r) { return r.id !== id; });
            try {
                await this._api('reservations', 'DELETE', { id: id });
            } catch (e) {
                this._reservations = previous;
                throw e;
            } finally {
                this._writing = false;
            }
        }
    };

    // --- UI Utilities ---
    const UI = {
        toast(message, type = 'info') {
            const container = document.getElementById('toast-container');
            const toast = document.createElement('div');
            toast.className = `toast ${type}`;
            const icons = { success: '✓', error: '✗', info: 'ℹ', warning: '⚠' };
            toast.innerHTML = `<span style="font-size:18px">${icons[type] || ''}</span> <span>${escapeHtml(message)}</span>`;
            container.appendChild(toast);
            setTimeout(() => {
                toast.style.animation = 'toastOut 0.3s ease forwards';
                setTimeout(() => toast.remove(), 300);
            }, 3500);
        },

        showModal(title, bodyHtml, footerHtml) {
            const overlay = document.getElementById('modal-overlay');
            const content = document.getElementById('modal-content');
            content.innerHTML = `
                <div class="modal-header">
                    <h3>${escapeHtml(title)}</h3>
                    <button class="modal-close" onclick="document.getElementById('modal-overlay').classList.add('hidden')">&times;</button>
                </div>
                <div class="modal-body">${bodyHtml}</div>
                ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
            `;
            overlay.classList.remove('hidden');
            overlay.onclick = (e) => { if (e.target === overlay) overlay.classList.add('hidden'); };
        },

        closeModal() {
            document.getElementById('modal-overlay').classList.add('hidden');
        },

        // Reuses the existing overlay so repeated calls update the message
        // instead of stacking. Stacked overlays compounded to near-opaque
        // black, and hideProcessing only ever removed one of them.
        showProcessing(message) {
            let el = document.getElementById('processing');
            if (!el) {
                el = document.createElement('div');
                el.id = 'processing';
                el.className = 'processing-overlay';
                document.body.appendChild(el);
            }
            el.innerHTML = `<div class="spinner"></div><p>${escapeHtml(message)}</p>`;
        },

        hideProcessing() {
            // Query by class, not id: duplicate ids only ever return the first.
            document.querySelectorAll('.processing-overlay').forEach(function (el) {
                el.remove();
            });
        }
    };

    // --- Router ---
    function handleRoute() {
        const hash = location.hash.slice(1) || 'home';
        const [page] = hash.split('/');

        document.querySelectorAll('.nav-link').forEach(link => {
            link.classList.toggle('active', link.dataset.page === page);
        });

        const navLinks = document.getElementById('navLinks');
        if (navLinks.classList.contains('open')) navLinks.classList.remove('open');

        const app = document.getElementById('app');
        const renderers = {
            home: renderHome,
            book: renderHome,
            dashboard: renderDashboard,
            checkout: renderCheckout,
            faq: renderFAQ,
            contact: renderContact,
            admin: renderAdmin,
            confirmation: renderConfirmation
        };

        const renderer = renderers[page] || renderHome;
        app.innerHTML = '';
        renderer(app);
        window.scrollTo(0, 0);
    }

    // --- HOME / VENUE PAGE ---
    function renderHome(container) {
        var schedNow = getSchedule(todayStr());
        var tab = State.homeTab || 'book';

        // Kept deliberately short: visitors arrive here to book, so the grid
        // should reach the first screen on a phone rather than sit below a
        // full page of decoration.
        var html = '<div class="hero">' +
            '<h1>Ready to <span>Serve, Smash, or Rally?</span></h1>' +
            '<p>Book a court at <strong>Kepler Insight School</strong> &mdash; open today ' +
                formatHour(schedNow.start) + '&ndash;' + formatHour(schedNow.end) + '</p>' +
        '</div>';

        html += '<div class="venue-tabs">' +
            '<button class="venue-tab ' + (tab === 'book' ? 'active' : '') + '" onclick="window.PKL.homeTab(\'book\')">Book</button>' +
            '<button class="venue-tab ' + (tab === 'about' ? 'active' : '') + '" onclick="window.PKL.homeTab(\'about\')">About</button>' +
            '<button class="venue-tab ' + (tab === 'photos' ? 'active' : '') + '" onclick="window.PKL.homeTab(\'photos\')">Photos</button>' +
        '</div>' +
        '<div id="homeTabContent"></div>';

        container.innerHTML = html;

        var content = document.getElementById('homeTabContent');
        if (tab === 'book') renderBookTab(content);
        else if (tab === 'about') renderAboutTab(content);
        else if (tab === 'photos') renderPhotosTab(content);
    }

    // A dual column has no single sport, so its two sports can price
    // differently once a promo covers only one of them. Show the span rather
    // than a figure that checkout would then contradict.
    function gridCellRate(hour, col, dateStr) {
        var court = getCourtConfig(col.courtId);
        var sports = (court && court.sports) ? court.sports : [col.sport];
        var rates = sports.map(function (s) { return getRate(hour, col.courtId, s, dateStr); });
        var lo = Math.min.apply(null, rates);
        var hi = Math.max.apply(null, rates);
        return lo === hi ? '&#8369;' + lo : '&#8369;' + lo + '-' + hi;
    }

    function renderBookTab(content) {
        var dateStr = State.bookingDate || todayStr();
        var hours = getAvailableHours(dateStr);
        var booking = State.booking;
        var html = '';

        var isToday = dateStr === todayStr();
        var dateLabel = isToday ? 'Today, ' + formatDate(dateStr) : formatDate(dateStr);
        var dateLabelShort = isToday ? 'Today, ' + formatDateShort(dateStr) : formatDateShort(dateStr);
        html += '<div class="book-date-nav">';
        html += '<button class="btn btn-outline btn-sm" onclick="window.PKL.bookingDateNav(-1)">Previous</button>';
        html += '<div class="book-date-label"><span class="date-full">' + dateLabel + '</span><span class="date-short">' + dateLabelShort + '</span></div>';
        html += '<button class="btn btn-outline btn-sm" onclick="window.PKL.bookingDateNav(1)">Next</button>';
        html += '<button class="btn btn-outline btn-sm" onclick="window.PKL.bookingDateReset()" title="Go to today">Today</button>';
        html += '</div>';

        html += '<p class="book-instruction">Tap a slot to select it, or drag down the column to take several hours in a row.</p>';

        html += '<div class="grid-legend">';
        html += '<span><span class="gl-dot gl-free"></span> Free</span>';
        html += '<span><span class="gl-dot gl-selected"></span> Your Selection</span>';
        html += '<span><span class="gl-dot gl-taken"></span> Taken</span>';
        html += '<span><span class="gl-dot gl-pending"></span> Reserved</span>';
        html += '<span><span class="gl-dot gl-blocked"></span> Reserved by Venue</span>';
        html += '</div>';

        var gridCols = [];
        CONFIG.courts.forEach(function(c) {
            if (c.type === 'dual') {
                gridCols.push({ courtId: c.id, name: c.name, sport: 'dual', label: 'Pickleball / Badminton', rate: '&#8369;300/hr' });
            } else if (c.type === 'table-tennis') {
                gridCols.push({ courtId: c.id, name: c.name, sport: 'table-tennis', label: c.label, rate: '&#8369;120-200/hr' });
            } else if (c.type === 'badminton') {
                gridCols.push({ courtId: c.id, name: c.name, sport: 'badminton', label: c.label, rate: '&#8369;300/hr' });
            } else {
                gridCols.push({ courtId: c.id, name: c.name, sport: 'pickleball', label: c.label, rate: '&#8369;300/hr' });
            }
        });

        html += '<div class="book-grid-wrapper"><table class="book-grid">';
        html += '<thead><tr><th class="bg-time-header">Time</th>';
        gridCols.forEach(function(col) {
            html += '<th class="bg-court-header"><strong>' + col.name + '</strong><small>' + col.label + '</small><small class="bg-rate">' + col.rate + '</small></th>';
        });
        html += '</tr></thead><tbody>';

        if (hours.length === 0) {
            html += '<tr><td colspan="' + (gridCols.length + 1) + '" class="bg-empty">No operating hours for this date</td></tr>';
        }

        var nowHour = new Date().getHours();
        var isToday = dateStr === todayStr();
        hours.forEach(function(h) {
            html += '<tr><td class="bg-time-cell">' +
                '<span class="time-full">' + formatHour(h) + '-' + formatHour(h + 1) + '</span>' +
                '<span class="time-short">' + formatHourRangeShort(h) + '</span>' +
            '</td>';
            gridCols.forEach(function(col) {
                var isPast = isToday && h < nowHour;
                var booked = Data.isSlotBooked(col.courtId, dateStr, h);
                var blocked = Data.isSlotBlocked(col.courtId, dateStr, h);
                var sportMatch = booking.sport === col.sport || (col.sport === 'dual' && (booking.sport === 'pickleball' || booking.sport === 'badminton'));
                var isSelected = booking.court === col.courtId && sportMatch && booking.date === dateStr && booking.slots.indexOf(h) >= 0;
                var isPending = false;
                if (booked) {
                    var res = Data.getReservationsByCourtAndDate(col.courtId, dateStr).find(function(r) {
                        return r.slots.some(function(s) { return s.hour === h; });
                    });
                    if (res && res.paymentStatus === 'pending') isPending = true;
                }
                var cls = 'bg-cell';
                var cellContent = '';
                var clickable = false;
                if (isPast) {
                    cls += ' bg-past';
                    cellContent = '-';
                } else if (blocked) {
                    cls += ' bg-blocked';
                    cellContent = escapeHtml(blocked.reason || 'Blocked');
                } else if (booked) {
                    cls += isPending ? ' bg-pending' : ' bg-taken';
                    cellContent = isPending ? 'Reserved' : 'Booked';
                } else if (isSelected) {
                    cls += ' bg-selected';
                    cellContent = gridCellRate(h, col, dateStr);
                    clickable = true;
                } else {
                    cls += ' bg-free';
                    cellContent = gridCellRate(h, col, dateStr);
                    clickable = true;
                }
                html += '<td class="' + cls + '"' + (clickable ? ' onclick="window.PKL.gridSelectSlot(' + col.courtId + ',' + h + ',\'' + col.sport + '\')"' : '') + '>' + cellContent + '</td>';
            });
            html += '</tr>';
        });

        html += '</tbody></table></div>';

        if (booking.court && booking.date === dateStr && booking.slots.length > 0) {
            var sortedSlots = booking.slots.slice().sort(function(a, b) { return a - b; });
            var subtotal = 0;
            sortedSlots.forEach(function(h) { subtotal += getRate(h, booking.court, booking.sport, dateStr); });
            var disc = getDiscount(sortedSlots.length);
            var discAmt = Math.round(subtotal * disc);
            var total = subtotal - discAmt;
            var courtName = getCourtName(booking.court);
            var sportName = booking.sport ? formatSport(booking.sport) : '';

            html += '<div class="book-summary-bar">';
            html += '<div class="book-summary-info">';
            html += '<strong>' + courtName + (sportName ? ' (' + sportName + ')' : '') + '</strong>';
            html += '<span>' + sortedSlots.length + ' hr' + (sortedSlots.length > 1 ? 's' : '') + ' &bull; ' + formatHour(sortedSlots[0]) + ' - ' + formatHour(sortedSlots[sortedSlots.length - 1] + 1) + '</span>';
            html += '</div>';
            html += '<div class="book-summary-action">';
            html += '<span class="book-total">' + formatCurrency(total) + '</span>';
            html += '<button class="btn btn-primary" onclick="window.PKL.proceedToCheckout()">Book Now</button>';
            html += '<button class="btn btn-outline btn-sm" onclick="window.PKL.resetBooking();window.PKL.homeTab(\'book\')">Clear</button>';
            html += '</div></div>';
        }

        html += renderOpenPlaySection();

        content.innerHTML = html;
    }

    // --- OPEN PLAY ---
    function openPlayDateBadge(dateStr) {
        var d = new Date(dateStr + 'T00:00:00');
        return '<div class="op-date">' +
            '<span class="op-dow">' + d.toLocaleDateString('en-US', { weekday: 'short' }) + '</span>' +
            '<span class="op-day">' + d.getDate() + '</span>' +
            '<span class="op-mon">' + d.toLocaleDateString('en-US', { month: 'short' }) + '</span>' +
        '</div>';
    }

    function openPlayFacts(e) {
        var facts = [];
        if (e.startTime || e.endTime) {
            // Literal en-dash, not an entity: the text is escaped below.
            facts.push({ icon: '&#128336;', text: [e.startTime, e.endTime].filter(Boolean).join(' – ') });
        }
        if (e.venue) facts.push({ icon: '&#128205;', text: e.venue });
        if (e.courts) facts.push({ icon: '&#127934;', text: e.courts + ' court' + (e.courts > 1 ? 's' : '') });
        if (e.maxPlayers) facts.push({ icon: '&#128101;', text: e.maxPlayers + ' players only' });
        return facts.map(function (f) {
            return '<div class="op-fact"><span class="op-fact-icon">' + f.icon + '</span>' +
                '<span>' + escapeHtml(f.text) + '</span></div>';
        }).join('');
    }

    // `compact` is the popup: headline facts only, no long body text.
    function openPlayCard(e, compact) {
        var html = '<div class="op-card">';
        html += '<div class="op-head">';
        html += openPlayDateBadge(e.eventDate);
        html += '<div class="op-headings">';
        html += '<h3>' + escapeHtml(e.title) + '</h3>';
        html += '<div class="op-facts">' + openPlayFacts(e) + '</div>';
        html += '</div></div>';

        if (!compact && e.address) {
            html += '<p class="op-address"><span class="op-fact-icon">&#127968;</span>' +
                '<span>' + escapeHtml(e.address) + '</span></p>';
        }

        if (!compact && e.details) {
            html += '<div class="op-details">' + escapeHtml(e.details).replace(/\n/g, '<br>') + '</div>';
        }

        if (!compact && (e.paymentNumber || e.paymentName)) {
            html += '<div class="op-pay">' +
                '<span class="op-pay-label">GCash</span>' +
                // Read the value from the DOM rather than inlining it into the
                // handler: a quote in the field would otherwise break out of
                // the JS string literal.
                (e.paymentNumber
                    ? '<span class="op-pay-number" id="opPay-' + escapeAttr(e.id) + '">' + escapeHtml(e.paymentNumber) + '</span>' +
                      '<button class="btn btn-outline btn-sm" onclick="window.PKL.copyPlain(' +
                      'document.getElementById(\'opPay-' + escapeAttr(e.id) + '\').textContent,' +
                      '\'GCash number copied!\')">Copy</button>'
                    : '') +
                (e.paymentName ? '<span class="op-pay-name">' + escapeHtml(e.paymentName) + '</span>' : '') +
            '</div>';
        }

        html += '<div class="op-foot">';
        html += '<span class="op-price">' + (e.price !== null && e.price !== undefined ? formatCurrency(e.price) + ' <small>/player</small>' : 'Free') + '</span>';
        if (e.joinUrl) {
            html += '<a href="' + escapeAttr(e.joinUrl) + '" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Request to Join</a>';
        }
        html += '</div></div>';
        return html;
    }

    function renderOpenPlaySection() {
        var events = Data.getUpcomingOpenPlay();
        if (events.length === 0) return '';

        var html = '<div class="op-section">';
        html += '<div class="op-section-head">' +
            '<h3>Open Play</h3>' +
            '<p>Organized sessions &mdash; separate from booking a court above.</p>' +
        '</div>';
        html += events.map(function (e) { return openPlayCard(e, false); }).join('');
        html += '</div>';
        return html;
    }

    // Once per browser session, so navigating the site does not re-trigger it.
    function maybeShowOpenPlayPopup() {
        if (sessionStorage.getItem('pkl_openPlaySeen')) return;
        var events = Data.getUpcomingOpenPlay().filter(function (e) { return e.showPopup; });
        if (events.length === 0) return;

        sessionStorage.setItem('pkl_openPlaySeen', '1');
        UI.showModal(
            'Open Play',
            '<p class="text-muted" style="font-size:13px;margin-bottom:12px;">Upcoming session at Kepler Insight</p>' +
                openPlayCard(events[0], true),
            '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Maybe later</button>' +
            '<button class="btn btn-primary" onclick="window.PKL.closeModal();window.PKL.homeTab(\'book\');">See details</button>'
        );
    }

    function renderAboutTab(content) {
        var html = '<div class="about-layout">' +
            '<div class="about-col">' +
                '<div class="about-card"><h3>&#128176; Rates</h3>' +
                    '<h4 style="font-size:11px;letter-spacing:1px;color:var(--gray-400);margin:0 0 10px;">RATE BY FACILITY</h4>' +
                    '<div class="rate-list">' +
                        '<div class="rate-row"><span>Court 1 <small>Pickleball</small></span><span><strong>&#8369;300</strong>/hr</span></div>' +
                        '<div class="rate-row"><span>Court 2 <small>Pickleball</small></span><span><strong>&#8369;300</strong>/hr</span></div>' +
                        '<div class="rate-row"><span>Court 3 <small>Pickleball / Badminton</small></span><span><strong>&#8369;300</strong>/hr</span></div>' +
                    '</div>' +
                    activePromoNote() +
                                    '</div>' +
                '<div class="about-card"><h3>&#128347; Hours of Operation</h3>' +
                    '<div class="hours-list">' +
                        '<div class="hour-row"><span>Monday - Friday</span><span>6:00 PM - 12:00 AM</span></div>' +
                        '<div class="hour-row"><span>Saturday - Sunday</span><span>4:00 PM - 12:00 AM</span></div>' +
                    '</div>' +
                '</div>' +
            '</div>' +
            '<div class="about-col">' +
                '<div class="about-card reclub-card">' +
                    '<div class="reclub-head">' +
                        '<img src="img/reclub-logo.png" alt="Reclub" class="reclub-logo">' +
                        '<div>' +
                            '<h3 style="margin:0;">Join Our Club</h3>' +
                            '<p class="reclub-sub">Open play &amp; club activities on Reclub</p>' +
                        '</div>' +
                    '</div>' +
                    '<p style="font-size:14px; color:var(--gray-600); margin:12px 0;">Kepler Insight Pickleball Club is using Reclub to organize activities. Join to see open play sessions and sign up.</p>' +
                    '<div class="reclub-code">' +
                        '<span class="reclub-code-label">Club code</span>' +
                        '<span class="reclub-code-value" id="reclubCode">O737V</span>' +
                        '<button class="btn btn-outline btn-sm" onclick="window.PKL.copyPlain(\'O737V\',\'Club code copied!\')">Copy</button>' +
                    '</div>' +
                    '<a href="https://reclub.co/clubs/@kepler-insight-pickleball-club" target="_blank" rel="noopener" class="btn btn-primary btn-block mt-2">Join on Reclub</a>' +
                '</div>' +
                '<div class="about-card"><h3>&#128205; Find Us</h3>' +
                    '<div class="map-container"><iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3925.0!2d124.023671!3d10.519099!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x0%3A0x0!2zMTDCsDMxJzA4LjgiTiAxMjTCsDAxJzI1LjIiRQ!5e0!3m2!1sen!2sph!4v1" width="100%" height="200" style="border:0;border-radius:8px;" allowfullscreen="" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></div>' +
                    '<div class="contact-info"><p>&#128205; Kepler Insight School of Science and Arts, Danao City, Cebu</p>' +
                    '<a href="https://maps.app.goo.gl/S8fPwLjrYJn6UCsZA" target="_blank" rel="noopener" class="btn btn-outline btn-sm mt-1">&#128204; Directions</a></div>' +
                '</div>' +
                '<div class="about-card"><h3>&#127970; Facilities</h3>' +
                    '<div class="facilities-tags"><span>&#127934; 3 Courts</span><span>&#127952; Pickleball</span><span>&#127992; Badminton</span></div>' +
                '</div>' +
                '<div class="about-card"><h3>&#128222; Contact Us</h3>' +
                    '<p style="font-size:14px; color:var(--gray-600); margin-bottom:12px;">For inquiries, reservations, or assistance:</p>' +
                    '<div style="display:flex; flex-direction:column; gap:8px;">' +
                        '<div style="display:flex; align-items:center; gap:8px;"><span>&#128222;</span><a href="tel:09312032087" style="color:var(--crimson); font-weight:600;">0931 203 2087</a></div>' +
                        '<div style="display:flex; align-items:center; gap:8px;"><span>&#9993;</span><a href="mailto:booking@keplerinsightschool.com" style="color:var(--crimson); font-weight:600;">booking@keplerinsightschool.com</a></div>' +
                        '<div style="display:flex; align-items:center; gap:8px;"><span>&#9993;</span><a href="mailto:docamaongay9@gmail.com" style="color:var(--crimson); font-weight:600;">docamaongay9@gmail.com</a></div>' +
                    '</div>' +
                '</div>' +
            '</div>' +
        '</div>';

        html += '<div class="about-card mt-3"><h3>&#10067; Frequently Asked Questions</h3>' +
            '<div class="faq-list" style="max-width:100%;">' +
                '<div class="faq-item" onclick="this.classList.toggle(\'open\')"><div class="faq-question"><span>How do I book a court or table?</span><span class="faq-toggle">+</span></div><div class="faq-answer"><p>Select your preferred facility from the Book tab, pick a date, choose your time slots, then proceed to checkout. Enter your details, select a payment method, and confirm your booking.</p></div></div>' +
                '<div class="faq-item" onclick="this.classList.toggle(\'open\')"><div class="faq-question"><span>How much does it cost to play?</span><span class="faq-toggle">+</span></div><div class="faq-answer"><p>Pickleball: &#8369;300/hr. Badminton: &#8369;300/hr. From 16 December to 1 January, all courts are &#8369;200/hr for the 4:00 PM to 6:00 PM slots, every day.</p></div></div>' +
                '<div class="faq-item" onclick="this.classList.toggle(\'open\')"><div class="faq-question"><span>What payment methods are accepted?</span><span class="faq-toggle">+</span></div><div class="faq-answer"><p>We accept GCash, MariBank and Cash. For GCash or MariBank, send payment to the account shown at checkout and upload your receipt. For Cash, pay at the venue and upload any valid ID to hold your slot.</p></div></div>' +
                '<div class="faq-item" onclick="this.classList.toggle(\'open\')"><div class="faq-question"><span>How do I join open play?</span><span class="faq-toggle">+</span></div><div class="faq-answer"><p>Kepler Insight Pickleball Club organizes open play and other activities through Reclub. Join with club code <strong>O737V</strong>, or <a href="https://reclub.co/clubs/@kepler-insight-pickleball-club" target="_blank" rel="noopener">open the club on Reclub</a>. Open play is separate from booking a court here &mdash; use Reclub to see sessions and sign up.</p></div></div>' +
                '<div class="faq-item" onclick="this.classList.toggle(\'open\')"><div class="faq-question"><span>Can I cancel or reschedule my booking?</span><span class="faq-toggle">+</span></div><div class="faq-answer"><p>Please contact us at 0931 203 2087 or email booking@keplerinsightschool.com. Booking modifications are subject to availability. Payments are non-refundable.</p></div></div>' +
                '<div class="faq-item" onclick="this.classList.toggle(\'open\')"><div class="faq-question"><span>What happens if I arrive late?</span><span class="faq-toggle">+</span></div><div class="faq-answer"><p>Please arrive at least 5 minutes before your booked time slot. Late arrivals will not receive extended playing time.</p></div></div>' +
            '</div>' +
        '</div>';

        html += '<div class="about-card mt-3"><h3>&#9888;&#65039; Court Rules &amp; Guidelines</h3>' +
            '<div class="rules-grid">' +
                '<div class="rule-item"><span class="rule-icon">&#128685;</span><div><strong>No Smoking</strong><p>Smoking and vaping are strictly prohibited in all court areas and facilities.</p></div></div>' +
                '<div class="rule-item"><span class="rule-icon">&#127864;</span><div><strong>No Alcoholic Beverages</strong><p>Alcohol is not allowed on the premises.</p></div></div>' +
                '<div class="rule-item"><span class="rule-icon">&#128095;</span><div><strong>Proper Footwear Required</strong><p>Players must wear non-marking court shoes. No sandals, slippers, or bare feet.</p></div></div>' +
                '<div class="rule-item"><span class="rule-icon">&#9200;</span><div><strong>Be On Time</strong><p>Please arrive 5 minutes before your slot. Late arrivals will not extend your booking.</p></div></div>' +
                '<div class="rule-item"><span class="rule-icon">&#129520;</span><div><strong>Handle Equipment with Care</strong><p>Return all borrowed equipment in good condition. Damages may incur fees.</p></div></div>' +
                '<div class="rule-item"><span class="rule-icon">&#128686;</span><div><strong>Keep the Courts Clean</strong><p>Dispose of trash properly. Leave the court area clean for the next players.</p></div></div>' +
            '</div>' +
        '</div>';

        content.innerHTML = html;
    }

    function renderPhotosTab(content) {
        var photos = [
            { src: 'img/court (2).jpg', caption: 'Court' },
            { src: 'img/court (3).jpg', caption: 'Court' },
            { src: 'img/court (1).jpg', caption: 'Court' },
            { src: 'img/silica sand (1).jpg', caption: 'Court' },
            { src: 'img/silica sand (2).jpg', caption: 'Court' }
        ];
        content.innerHTML = '<h3 style="font-size:20px;font-weight:700;margin-bottom:16px;">Photos</h3>' +
            '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;margin-bottom:24px;">' +
            photos.map(function(p) {
                return '<div style="border-radius:12px;overflow:hidden;cursor:pointer;" onclick="window.PKL.viewPhoto(this.querySelector(\'img\').src)">' +
                    '<img src="' + p.src + '" alt="' + p.caption + '" loading="lazy" style="width:100%;height:220px;object-fit:cover;display:block;">' +
                    '<div style="padding:8px 12px;background:var(--gray-50);font-size:13px;font-weight:500;color:var(--gray-600);">' + p.caption + '</div>' +
                '</div>';
            }).join('') +
            '</div>' +
            '<div class="about-card mt-3"><h3>&#9888;&#65039; Court Rules &amp; Guidelines</h3>' +
                '<div class="rules-grid">' +
                    '<div class="rule-item"><span class="rule-icon">&#128685;</span><div><strong>No Smoking</strong><p>Smoking and vaping are strictly prohibited in all court areas and facilities.</p></div></div>' +
                    '<div class="rule-item"><span class="rule-icon">&#127864;</span><div><strong>No Alcoholic Beverages</strong><p>Alcohol is not allowed on the premises.</p></div></div>' +
                    '<div class="rule-item"><span class="rule-icon">&#128095;</span><div><strong>Proper Footwear Required</strong><p>Players must wear non-marking court shoes. No sandals, slippers, or bare feet.</p></div></div>' +
                    '<div class="rule-item"><span class="rule-icon">&#9200;</span><div><strong>Be On Time</strong><p>Please arrive 5 minutes before your slot. Late arrivals will not extend your booking.</p></div></div>' +
                    '<div class="rule-item"><span class="rule-icon">&#129520;</span><div><strong>Handle Equipment with Care</strong><p>Return all borrowed equipment in good condition. Damages may incur fees.</p></div></div>' +
                    '<div class="rule-item"><span class="rule-icon">&#128686;</span><div><strong>Keep the Courts Clean</strong><p>Dispose of trash properly. Leave the court area clean for the next players.</p></div></div>' +
                '</div>' +
            '</div>';
    }

    // --- BOOKING PAGE ---
    function renderBooking(container) {
        const booking = State.booking;
        let step = 1;
        if (booking.court) step = 2;
        if (booking.court && booking.date) step = 3;

        container.innerHTML = `
            <div class="page-header">
                <h1>Book a Court</h1>
                <p>Select your court, date, and time slots</p>
                <div class="accent-line"></div>
            </div>

            <div class="booking-steps">
                <div class="step ${step >= 1 ? (step > 1 ? 'completed' : 'active') : ''}">
                    <span class="step-number">1</span> Court
                </div>
                <div class="step-connector"></div>
                <div class="step ${step >= 2 ? (step > 2 ? 'completed' : 'active') : ''}">
                    <span class="step-number">2</span> Date
                </div>
                <div class="step-connector"></div>
                <div class="step ${step >= 3 ? 'active' : ''}">
                    <span class="step-number">3</span> Time
                </div>
            </div>

            <div class="booking-layout">
                <div class="booking-main" id="bookingMain"></div>
                <div class="booking-sidebar" id="bookingSidebar"></div>
            </div>
        `;

        renderBookingMain();
        renderBookingSidebar();
    }

    function renderBookingMain() {
        const main = document.getElementById('bookingMain');
        if (!main) return;
        const booking = State.booking;

        let html = '';

        // Step 1: Facility Selection
        html += `<div class="card mb-3">
            <div class="card-header">Select Facility</div>
            <div class="court-picker">`;
        CONFIG.courts.forEach(c => {
            const isSelected = booking.court === c.id;
            var icon = c.type === 'table-tennis' ? '&#127955;' : '&#127934;';
            html += `
                <div class="court-card ${isSelected ? 'selected' : ''}" onclick="window.PKL.selectCourt(${c.id})">
                    <div class="court-icon">${icon}</div>
                    <div class="court-name">${c.name}</div>
                    <div class="court-type-label">${c.label}</div>
                    <div class="court-status available">Available</div>
                </div>`;
        });
        html += `</div>`;

        if (booking.court) {
            var selCourt = getCourtConfig(booking.court);
            if (selCourt && selCourt.type === 'dual') {
                var curSport = booking.sport || 'pickleball';
                html += `<div class="sport-selector">
                    <label style="font-weight:600; font-size:14px; margin-bottom:8px; display:block;">Select Sport for ${selCourt.name}:</label>
                    <div class="sport-toggle">
                        <button class="btn ${curSport === 'pickleball' ? 'btn-primary' : 'btn-outline'} btn-sm" onclick="window.PKL.selectSport('pickleball')">&#127934; Pickleball</button>
                        <button class="btn ${curSport === 'badminton' ? 'btn-primary' : 'btn-outline'} btn-sm" onclick="window.PKL.selectSport('badminton')">&#127992; Badminton</button>
                    </div>
                </div>`;
            }
        }

        html += `</div>`;

        // Step 2: Calendar
        if (booking.court) {
            html += renderCalendar();
        }

        // Step 3: Time Slots
        if (booking.court && booking.date) {
            html += renderTimeSlots();
        }

        main.innerHTML = html;
    }

    function renderCalendar() {
        const year = State.calendarYear;
        const month = State.calendarMonth;
        const firstDay = new Date(year, month, 1).getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'];
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let html = `<div class="card mb-3">
            <div class="card-header">Select Date</div>
            <div class="calendar">
                <div class="calendar-header">
                    <button class="calendar-nav" onclick="window.PKL.calNav(-1)">&#9664;</button>
                    <h3>${monthNames[month]} ${year}</h3>
                    <button class="calendar-nav" onclick="window.PKL.calNav(1)">&#9654;</button>
                </div>
                <div class="calendar-days">
                    ${dayNames.map(d => `<div>${d}</div>`).join('')}
                </div>
                <div class="calendar-grid">`;

        for (let i = 0; i < firstDay; i++) {
            html += `<div class="calendar-date empty"></div>`;
        }

        for (let d = 1; d <= daysInMonth; d++) {
            const dateObj = new Date(year, month, d);
            const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            const isPast = dateObj < today;
            const isToday = dateObj.getTime() === today.getTime();
            const isSelected = State.booking.date === dateStr;

            let classes = 'calendar-date';
            if (isPast) classes += ' disabled';
            if (isToday) classes += ' today';
            if (isSelected) classes += ' selected';

            if (isPast) {
                html += `<div class="${classes}">${d}</div>`;
            } else {
                html += `<button class="${classes}" onclick="window.PKL.selectDate('${dateStr}')">${d}</button>`;
            }
        }

        html += `</div></div>`;

        if (State.booking.date) {
            const sched = getSchedule(State.booking.date);
            var selCourtCfg = getCourtConfig(State.booking.court);
            var rateNote = '';
            if (selCourtCfg && (selCourtCfg.type === 'table-tennis' || State.booking.sport === 'badminton')) {
                rateNote = ' (Flat rate)';
            } else {
                // Keyed off the day's actual opening hour, not weekend/weekday,
                // so early-opening exception dates read correctly.
                rateNote = sched.start < CONFIG.rates.peakStart
                    ? ' (Off-Peak & Peak rates)'
                    : ' (Peak rate only)';
            }
            html += `<div class="date-info">
                <strong>${formatDate(State.booking.date)}</strong><br>
                Hours: ${formatHour(sched.start)} – ${formatHour(sched.end)}${rateNote}
            </div>`;
        }

        html += `</div>`;
        return html;
    }

    function renderTimeSlots() {
        const { court, date, slots } = State.booking;
        const hours = getAvailableHours(date);

        let html = `<div class="card">
            <div class="card-header">Select Time Slots</div>
            <div class="timeslot-grid">`;

        hours.forEach(h => {
            const booked = Data.isSlotBooked(court, date, h);
            const blocked = Data.isSlotBlocked(court, date, h);
            const selected = slots.includes(h);
            const rate = getRate(h, court, State.booking.sport, date);
            const label = getRateLabel(h, court, State.booking.sport);

            let cls = 'timeslot';
            let status = '';
            if (blocked) { cls += ' blocked'; status = 'Blocked'; }
            else if (booked) { cls += ' booked'; status = 'Booked'; }
            else if (selected) { cls += ' selected'; status = 'Selected'; }

            const clickable = !booked && !blocked;
            html += `<div class="${cls}" ${clickable ? `onclick="window.PKL.toggleSlot(${h})"` : ''}>
                <div class="slot-time">${formatHour(h)} – ${formatHour(h + 1)}</div>
                <div class="slot-rate"><span class="rate-amount">${formatCurrency(rate)}</span> / ${label}</div>
                ${status ? `<div class="slot-status">${status}</div>` : ''}
            </div>`;
        });

        html += `</div>
            <div class="timeslot-legend">
                <span><div class="legend-dot available"></div> Available</span>
                <span><div class="legend-dot selected-legend"></div> Selected</span>
                <span><div class="legend-dot booked-legend"></div> Booked</span>
                <span><div class="legend-dot blocked-legend"></div> Blocked</span>
            </div>
        </div>`;

        return html;
    }

    function renderBookingSidebar() {
        const sidebar = document.getElementById('bookingSidebar');
        if (!sidebar) return;
        const { court, date, slots } = State.booking;

        let html = `<div class="booking-summary">
            <div class="summary-header"><h3>Booking Summary</h3></div>
            <div class="summary-body">`;

        if (court) {
            var courtCfg = getCourtConfig(court);
            var courtLabel = getCourtName(court);
            if (State.booking.sport) courtLabel += ' (' + formatSport(State.booking.sport) + ')';
            html += `<div class="summary-row"><span class="label">Facility</span><span class="value">${courtLabel}</span></div>`;
        }
        if (date) {
            html += `<div class="summary-row"><span class="label">Date</span><span class="value">${formatDate(date)}</span></div>`;
        }
        if (slots.length > 0) {
            const sortedSlots = [...slots].sort((a, b) => a - b);
            html += `<div class="summary-row"><span class="label">Time</span><span class="value">${formatHour(sortedSlots[0])} – ${formatHour(sortedSlots[sortedSlots.length - 1] + 1)}</span></div>`;
            html += `<div class="summary-row"><span class="label">Duration</span><span class="value">${slots.length} hour${slots.length > 1 ? 's' : ''}</span></div>`;

            html += `<div class="price-breakdown">`;
            let subtotal = 0;
            sortedSlots.forEach(h => {
                const rate = getRate(h, court, State.booking.sport, date);
                subtotal += rate;
                html += `<div class="breakdown-item">
                    <span>${formatHour(h)} – ${formatHour(h + 1)} (${getRateLabel(h, court, State.booking.sport)})</span>
                    <span>${formatCurrency(rate)}</span>
                </div>`;
            });
            const disc = getDiscount(slots.length);
            if (disc > 0) {
                const discAmt = Math.round(subtotal * disc);
                const total = subtotal - discAmt;
                html += `<div class="breakdown-item" style="color:var(--success)">
                    <span>Discount (${Math.round(disc * 100)}% — ${slots.length} hrs)</span>
                    <span>-${formatCurrency(discAmt)}</span>
                </div>`;
                html += `<div class="breakdown-total">
                    <span>Total</span>
                    <span class="total-amount">${formatCurrency(total)}</span>
                </div>`;
            } else {
                html += `<div class="breakdown-total">
                    <span>Total</span>
                    <span class="total-amount">${formatCurrency(subtotal)}</span>
                </div>`;
            }
            html += `</div>`;
        }

        if (!court) {
            html += `<div class="empty-state" style="padding:30px 10px"><div class="empty-icon">&#127934;</div><p>Select a court to begin</p></div>`;
        } else if (!date) {
            html += `<div class="empty-state" style="padding:30px 10px"><div class="empty-icon">&#128197;</div><p>Select a date</p></div>`;
        } else if (slots.length === 0) {
            html += `<div class="empty-state" style="padding:30px 10px"><div class="empty-icon">&#128337;</div><p>Select time slots</p></div>`;
        }

        html += `</div></div>`;

        if (slots.length > 0) {
            html += `<button class="btn btn-primary btn-block btn-lg mt-2" onclick="window.PKL.proceedToCheckout()">Proceed to Checkout</button>`;
            html += `<button class="btn btn-outline btn-block btn-sm mt-1" onclick="window.PKL.resetBooking()">Reset Selection</button>`;
        }

        sidebar.innerHTML = html;
    }

    // --- CHECKOUT PAGE ---
    function renderCheckout(container) {
        const { court, date, slots } = State.booking;
        if (!court || !date || slots.length === 0) {
            location.hash = '#book';
            return;
        }

        const sortedSlots = [...slots].sort((a, b) => a - b);
        let subtotal = 0;
        sortedSlots.forEach(h => subtotal += getRate(h, court, State.booking.sport, date));
        const disc = getDiscount(slots.length);
        const discAmt = Math.round(subtotal * disc);
        const total = subtotal - discAmt;
        const courtDisplayName = getCourtName(court);
        const sportLabel = State.booking.sport ? ' (' + formatSport(State.booking.sport) + ')' : '';

        container.innerHTML = `
            <div class="checkout-page">
                <h1 class="checkout-title">Complete Your Booking</h1>
                <p class="checkout-subtitle">Review your booking details and enter your information</p>

                <div class="checkout-layout">
                    <div class="checkout-summary">
                        <div class="co-summary-card">
                            <h3>Booking Summary</h3>
                            <p class="co-venue-name">Kepler Insight School</p>
                            <p class="co-date">${formatDate(date)}</p>
                            <div class="co-slot-row">
                                <div>
                                    <div class="co-time">${formatHour(sortedSlots[0])} &ndash; ${formatHour(sortedSlots[sortedSlots.length - 1] + 1)}</div>
                                    <div class="co-court">${courtDisplayName}${sportLabel}</div>
                                </div>
                                <div class="co-amount">${formatCurrency(subtotal)}</div>
                            </div>
                            ${disc > 0 ? `<div class="co-fee-row"><span>Discount (${Math.round(disc * 100)}% &mdash; ${slots.length} hrs)</span><span style="color:var(--success)">-${formatCurrency(discAmt)}</span></div>` : ''}
                            <div class="co-total-row"><span>Total</span><span class="co-total-amount">${formatCurrency(total)}</span></div>
                        </div>
                    </div>

                    <div class="checkout-form">
                        <div class="co-form-card">
                            <h3>Your Information</h3>
                            <div class="form-group">
                                <label class="required">Full Name</label>
                                <input type="text" class="form-control" id="coName" placeholder="Juan Dela Cruz" value="${State.bookingContact ? escapeHtml(State.bookingContact.name) : ''}">
                            </div>
                            <div class="form-group">
                                <label class="required">Email Address</label>
                                <input type="email" class="form-control" id="coEmail" placeholder="juan@example.com" value="${State.bookingContact ? escapeHtml(State.bookingContact.email) : ''}">
                            </div>
                            <div class="form-group">
                                <label class="required">Phone Number</label>
                                <input type="tel" class="form-control" id="coPhone" placeholder="+63 912 345 6789" value="${State.bookingContact ? escapeHtml(State.bookingContact.phone) : ''}">
                            </div>
                        </div>

                        <div class="co-form-card">
                            <h3>Payment Method</h3>
                            <div class="payment-methods" id="paymentMethods">
                                <div class="payment-method selected" onclick="window.PKL.selectPayment('gcash', this)">
                                    <div class="pm-icon">&#128241;</div>
                                    <div class="pm-name">GCash</div>
                                </div>
                                <div class="payment-method" onclick="window.PKL.selectPayment('maribank', this)">
                                    <div class="pm-icon">&#127974;</div>
                                    <div class="pm-name">Maribank</div>
                                </div>
                                <div class="payment-method" onclick="window.PKL.selectPayment('cash', this)">
                                    <div class="pm-icon">&#128181;</div>
                                    <div class="pm-name">Cash</div>
                                </div>
                            </div>
                            <input type="hidden" id="selectedPayment" value="gcash">

                            <div class="pay-info-box mt-2" id="payInfoBox">
                                <p><strong>Send ${formatCurrency(total)} to:</strong></p>
                                <div class="pay-detail" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                    <span class="pay-number" id="payNumber">0931 203 2087</span>
                                    <button class="btn btn-outline btn-sm" onclick="window.PKL.copyText(document.getElementById('payNumber').textContent,'Account number copied!')" style="font-size:11px;padding:3px 10px;">Copy Number</button>
                                </div>
                                <div style="margin-top:4px;">
                                    <span class="pay-name" id="payName">Don Melton C. (GCash)</span>
                                </div>
                                <p class="pay-note" id="payNote">Send payment to the number above, then upload your receipt screenshot below.</p>
                            </div>

                            <div class="pay-info-box mt-2 hidden" id="cashInfoBox">
                                <p><strong>Pay ${formatCurrency(total)} at the venue</strong></p>
                                <p class="pay-note">Settle in cash when you arrive. Upload any valid ID below so we can hold your slot &mdash; bring the same ID with you.</p>
                            </div>

                            <div class="form-group mt-2">
                                <label class="required" id="uploadLabel">Upload Payment Receipt</label>
                                <input type="file" class="form-control" id="receiptUpload" accept="image/*" style="padding:8px;">
                                <small class="text-muted" id="uploadHint" style="font-size:12px;">A clear screenshot of your MariBank payment.</small>
                                <div id="receiptPreview" style="margin-top:8px;"></div>
                            </div>
                        </div>

                        <div class="checkout-actions">
                            <button class="btn btn-outline btn-lg" onclick="location.hash='#home'">&#8592; Back to Venue</button>
                            <button class="btn btn-primary btn-lg" onclick="window.PKL.processPayment()">Confirm &amp; Pay</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    // --- CONFIRMATION PAGE ---
    function renderConfirmation(container) {
        const data = State.lastConfirmation;
        if (!data) {
            location.hash = '#home';
            return;
        }
        const sortedSlots = [...data.slots].sort((a, b) => a.hour - b.hour);
        const playerEmail = data._playerEmail || '';
        const playerName = data._playerName || '';

        const statusBadge = data.paymentStatus === 'paid'
            ? '<span class="badge badge-success">Approved</span>'
            : '<span class="badge badge-warning">Pending Verification</span>';

        container.innerHTML = `
            <div class="confirmation-container">
                <div class="confirmation-icon">${data.paymentStatus === 'paid' ? '&#9989;' : '&#9203;'}</div>
                <h1 style="font-size:26px; margin-bottom:8px;">${data.paymentStatus === 'paid' ? 'Booking Confirmed!' : 'Booking Submitted!'}</h1>
                <p class="text-muted">${data.paymentStatus === 'paid' ? 'Your court reservation has been approved.' : 'Your booking is pending admin verification. You will be notified once approved.'}</p>
                <div class="confirmation-code">${data.confirmationCode}</div>
                ${playerEmail ? `<p style="font-size:13px; color:var(--gray-500); margin-bottom:24px;">Booked under <strong>${escapeHtml(playerEmail)}</strong></p>` : ''}

                <div class="card" style="text-align:left">
                    <div class="card-header">Reservation Details</div>
                    ${playerName ? `<div class="summary-row"><span class="label">Booked By</span><span class="value">${escapeHtml(playerName)}</span></div>` : ''}
                    <div class="summary-row"><span class="label">Facility</span><span class="value">${getCourtName(data.courtId)}${data.sport && data.sport !== 'pickleball' ? ' (' + formatSport(data.sport) + ')' : ''}</span></div>
                    <div class="summary-row"><span class="label">Date</span><span class="value">${formatDate(data.date)}</span></div>
                    <div class="summary-row"><span class="label">Time</span><span class="value">${formatHour(sortedSlots[0].hour)} – ${formatHour(sortedSlots[sortedSlots.length - 1].hour + 1)}</span></div>
                    <div class="summary-row"><span class="label">Duration</span><span class="value">${data.slots.length} hour${data.slots.length > 1 ? 's' : ''}</span></div>
                    <div class="summary-row"><span class="label">Amount</span><span class="value text-crimson fw-bold">${formatCurrency(data.totalAmount)}</span></div>
                    <div class="summary-row"><span class="label">Payment</span><span class="value">${data.paymentMethod.toUpperCase()}</span></div>
                    <div class="summary-row"><span class="label">Status</span><span class="value">${statusBadge}</span></div>
                </div>

                <div style="margin-top:24px; display:flex; gap:12px; justify-content:center; flex-wrap:wrap;">
                    <a href="#book" class="btn btn-primary" onclick="window.PKL.resetBooking()">Book Another Court</a>
                    <a href="#dashboard" class="btn btn-outline">View My Bookings</a>
                </div>
            </div>
        `;
    }

    // --- DASHBOARD PAGE ---
    function renderDashboard(container) {
        if (!State.currentPlayer) {
            const step = State.pendingLoginEmail
                ? `
                    <div class="card">
                        <div class="card-header">Enter Your Code</div>
                        <p class="text-muted" style="font-size:13px; margin-bottom:12px;">
                            We sent a 6-digit code to <strong>${escapeHtml(State.pendingLoginEmail)}</strong>.
                            It expires in 15 minutes.
                        </p>
                        <div class="form-group">
                            <label>6-Digit Code</label>
                            <input type="text" class="form-control" id="dashLoginCode" inputmode="numeric"
                                   autocomplete="one-time-code" maxlength="6" placeholder="000000"
                                   style="text-align:center; letter-spacing:8px; font-size:20px;">
                        </div>
                        <button class="btn btn-primary btn-block" onclick="window.PKL.verifyLoginCode()">Verify &amp; Continue</button>
                        <button class="btn btn-outline btn-block mt-1" onclick="window.PKL.cancelLogin()">Use a different email</button>
                    </div>
                `
                : `
                    <div class="card">
                        <div class="card-header">Player Login</div>
                        <p class="text-muted" style="font-size:13px; margin-bottom:12px;">
                            Enter your email and we'll send you a code to verify it's you.
                        </p>
                        <div class="form-group">
                            <label>Email Address</label>
                            <input type="email" class="form-control" id="dashLoginEmail" placeholder="Enter your registered email">
                        </div>
                        <button class="btn btn-primary btn-block" onclick="window.PKL.requestLoginCode('dashLoginEmail')">Send Me a Code</button>
                        <p class="text-center mt-2" style="font-size:13px;"><a href="#register">Register as new player</a></p>
                    </div>
                `;

            container.innerHTML = `
                <div class="page-header">
                    <h1>My Bookings</h1>
                    <p>Log in to view your booking history</p>
                    <div class="accent-line"></div>
                </div>
                <div style="max-width:400px; margin:40px auto;">${step}</div>
            `;

            const codeInput = document.getElementById('dashLoginCode');
            if (codeInput) {
                codeInput.focus();
                codeInput.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter') window.PKL.verifyLoginCode();
                });
            }
            return;
        }

        const player = State.currentPlayer;
        const reservations = Data.getReservationsByPlayer(player.id);
        const active = reservations.filter(r => r.date >= todayStr() && r.paymentStatus !== 'cancelled' && r.paymentStatus !== 'rejected');
        const past = reservations.filter(r => r.date < todayStr() || r.paymentStatus === 'cancelled' || r.paymentStatus === 'rejected');

        container.innerHTML = `
            <div class="page-header">
                <h1>My Bookings</h1>
                <p>Welcome back, ${escapeHtml(player.fullName)}</p>
                <div class="accent-line"></div>
            </div>

            <div class="card mb-3">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                    <div>
                        <h3 style="font-size:18px; margin-bottom:4px;">${escapeHtml(player.fullName)}</h3>
                        <p class="text-muted" style="font-size:13px;">${escapeHtml(player.email)} &bull; ${escapeHtml(player.contactNumber)}</p>
                    </div>
                    <div style="display:flex; gap:8px;">
                        <a href="#book" class="btn btn-primary btn-sm">Book a Court</a>
                        <button class="btn btn-outline btn-sm" onclick="window.PKL.logout()">Logout</button>
                    </div>
                </div>
            </div>

            <div class="stats-row" style="margin-bottom:24px;">
                <div class="stat-card">
                    <div class="stat-value">${active.length}</div>
                    <div class="stat-label">Active Bookings</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value">${reservations.filter(r => r.paymentStatus === 'paid').length}</div>
                    <div class="stat-label">Total Bookings</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value">${formatCurrency(reservations.filter(r => r.paymentStatus === 'paid').reduce((s, r) => s + r.totalAmount, 0))}</div>
                    <div class="stat-label">Total Spent</div>
                </div>
            </div>

            ${active.length > 0 ? `
                <h3 style="font-size:17px; margin-bottom:12px;">Active Reservations</h3>
                <div class="table-container card mb-3">
                    <table>
                        <thead><tr><th>Code</th><th>Facility</th><th>Date</th><th>Time</th><th>Amount</th><th>Status</th><th></th></tr></thead>
                        <tbody>
                            ${active.map(r => {
            const ss = [...r.slots].sort((a, b) => a.hour - b.hour);
            return `<tr>
                                    <td><code>${r.confirmationCode}</code></td>
                                    <td>${getCourtName(r.courtId)}</td>
                                    <td>${formatDate(r.date)}</td>
                                    <td>${formatHour(ss[0].hour)} - ${formatHour(ss[ss.length - 1].hour + 1)}</td>
                                    <td>${formatCurrency(r.totalAmount)}</td>
                                    <td><span class="badge ${r.paymentStatus === 'paid' ? 'badge-success' : 'badge-warning'}">${r.paymentStatus === 'paid' ? 'Approved' : 'Pending'}</span></td>
                                    <td><button class="btn btn-danger btn-sm" onclick="window.PKL.cancelBooking('${r.id}')">Cancel</button></td>
                                </tr>`;
        }).join('')}
                        </tbody>
                    </table>
                </div>
            ` : ''}

            ${past.length > 0 ? `
                <h3 style="font-size:17px; margin-bottom:12px;">Past / Cancelled</h3>
                <div class="table-container card">
                    <table>
                        <thead><tr><th>Code</th><th>Facility</th><th>Date</th><th>Time</th><th>Amount</th><th>Status</th></tr></thead>
                        <tbody>
                            ${past.map(r => {
            const ss = [...r.slots].sort((a, b) => a.hour - b.hour);
            const badge = r.paymentStatus === 'cancelled' ? 'badge-danger' : 'badge-info';
            const label = r.paymentStatus === 'cancelled' ? 'Cancelled' : 'Completed';
            return `<tr>
                                    <td><code>${r.confirmationCode}</code></td>
                                    <td>${getCourtName(r.courtId)}</td>
                                    <td>${formatDate(r.date)}</td>
                                    <td>${formatHour(ss[0].hour)} - ${formatHour(ss[ss.length - 1].hour + 1)}</td>
                                    <td>${formatCurrency(r.totalAmount)}</td>
                                    <td><span class="badge ${badge}">${label}</span></td>
                                </tr>`;
        }).join('')}
                        </tbody>
                    </table>
                </div>
            ` : ''}

            ${reservations.length === 0 ? `
                <div class="empty-state card">
                    <div class="empty-icon">&#128197;</div>
                    <h3>No Bookings Yet</h3>
                    <p>You haven't made any reservations. <a href="#book">Book your first court</a>!</p>
                </div>
            ` : ''}
        `;
    }

    // --- FAQ PAGE ---
    function renderFAQ(container) {
        const faqs = [
            {
                q: 'How do I book a court or table?',
                a: 'From the Home page, use the Book tab. Pick a date, then tap the time slots you want on your preferred facility (pickleball court, badminton court, or table tennis table). Proceed to checkout, enter your name, contact number, and email, choose a payment method, upload your payment receipt, and confirm.'
            },
            {
                q: 'What are the operating hours?',
                a: 'Monday to Friday: 6:00 PM - 12:00 AM. Saturday and Sunday: 4:00 PM - 12:00 AM. The courts are closed outside these hours.'
            },
            {
                q: 'How much does it cost to play?',
                a: 'Pickleball: ₱300/hr. Badminton: ₱300/hr. From 16 December to 1 January, all courts are ₱200/hr for the 4:00 PM to 6:00 PM slots, every day including weekends. Table tennis is unavailable at the moment.'
            },
            {
                q: 'How do I join open play?',
                a: 'Kepler Insight Pickleball Club organizes open play and other club activities through Reclub. Join using club code <strong>O737V</strong>, or open the club directly at <a href="https://reclub.co/clubs/@kepler-insight-pickleball-club" target="_blank" rel="noopener">reclub.co/clubs/@kepler-insight-pickleball-club</a>. Open play is organized separately from court bookings on this site — use Reclub to see upcoming sessions and sign up.'
            },
            {
                q: 'Can I book multiple time slots at once?',
                a: 'Yes! You can select multiple consecutive or non-consecutive time slots in a single booking. The total will be calculated based on the rate for each individual slot.'
            },
            {
                q: 'What payment methods are accepted?',
                a: 'We accept GCash, MariBank and Cash. For GCash or MariBank, send payment to the account number shown at checkout and upload a screenshot of your receipt. For Cash, pay at the venue on the day and upload any valid ID so we can hold your slot. Your booking is confirmed once an admin verifies it.'
            },
            {
                q: 'Can I cancel or reschedule my booking?',
                a: 'Please contact the school administration directly for cancellations or rescheduling. Booking modifications are subject to availability and may incur fees depending on the notice given.'
            },
            {
                q: 'Is there a dress code?',
                a: 'Players must wear proper athletic attire and non-marking court shoes. Sandals, slippers, and bare feet are not allowed on the courts for safety reasons.'
            },
            {
                q: 'How do I find the facilities?',
                a: 'The sports facilities are located at Kepler Insight School of Science and Arts. You can find directions on the map displayed on our home page, or open it directly in Google Maps.'
            },
            {
                q: 'What happens if I arrive late?',
                a: 'Please arrive at least 5 minutes before your booked time slot. Late arrivals will not receive extended playing time, and your booking will end at the originally scheduled time.'
            },
            {
                q: 'How many players can use one court?',
                a: 'Each court supports up to 4 players for doubles or 2 players for singles. One booking reserves the entire court for your group.'
            }
        ];

        container.innerHTML = `
            <div class="page-header">
                <h1>Frequently Asked Questions</h1>
                <p>Everything you need to know about booking and playing at our courts</p>
                <div class="accent-line"></div>
            </div>

            <div class="faq-list">
                ${faqs.map((item, i) => `
                    <div class="faq-item" onclick="this.classList.toggle('open')">
                        <div class="faq-question">
                            <span>${item.q}</span>
                            <span class="faq-toggle">+</span>
                        </div>
                        <div class="faq-answer">
                            <p>${item.a}</p>
                        </div>
                    </div>
                `).join('')}
            </div>

            <div class="faq-cta">
                <p>Still have questions? Contact the school administration or visit us during operating hours.</p>
                <a href="#contact" class="btn btn-primary">Contact Us</a>
            </div>
        `;
    }

    // --- CONTACT PAGE ---
    function renderContact(container) {
        var sched = getSchedule(todayStr());
        container.innerHTML = `
            <div class="page-header">
                <h1>Contact Us</h1>
                <p>For inquiries, reservations, or assistance</p>
                <div class="accent-line"></div>
            </div>

            <div class="about-layout">
                <div class="about-card">
                    <h3>&#128222; Get in Touch</h3>
                    <div style="display:flex; flex-direction:column; gap:14px; margin-top:14px;">
                        <div style="display:flex; align-items:center; gap:10px;">
                            <span style="font-size:18px;">&#128222;</span>
                            <div>
                                <div style="font-size:12px; color:var(--gray-500);">Phone</div>
                                <a href="tel:09312032087" style="font-weight:600;">0931 203 2087</a>
                            </div>
                        </div>
                        <div style="display:flex; align-items:center; gap:10px;">
                            <span style="font-size:18px;">&#9993;</span>
                            <div>
                                <div style="font-size:12px; color:var(--gray-500);">Bookings</div>
                                <a href="mailto:booking@keplerinsightschool.com" style="font-weight:600; word-break:break-all;">booking@keplerinsightschool.com</a>
                            </div>
                        </div>
                        <div style="display:flex; align-items:center; gap:10px;">
                            <span style="font-size:18px;">&#9993;</span>
                            <div>
                                <div style="font-size:12px; color:var(--gray-500);">General enquiries</div>
                                <a href="mailto:docamaongay9@gmail.com" style="font-weight:600; word-break:break-all;">docamaongay9@gmail.com</a>
                            </div>
                        </div>
                    </div>

                    <h3 style="margin-top:24px;">&#128347; Opening Hours</h3>
                    <div class="hour-row"><span>Monday &ndash; Friday</span><strong>6:00 PM &ndash; 12:00 AM</strong></div>
                    <div class="hour-row"><span>Saturday &ndash; Sunday</span><strong>4:00 PM &ndash; 12:00 AM</strong></div>
                    <p class="text-muted" style="font-size:13px; margin-top:10px;">
                        Today we are open ${formatHour(sched.start)} &ndash; ${formatHour(sched.end)}.
                    </p>
                </div>

                <div class="about-card">
                    <h3>&#128205; Find Us</h3>
                    <div class="map-container"><iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3925.0!2d124.023671!3d10.519099!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x0%3A0x0!2zMTDCsDMxJzA4LjgiTiAxMjTCsDAxJzI1LjIiRQ!5e0!3m2!1sen!2sph!4v1" width="100%" height="220" style="border:0;border-radius:8px;" allowfullscreen="" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Map showing the location of Kepler Insight School"></iframe></div>

                    <figure class="street-view">
                        <div class="map-container"><iframe src="https://www.google.com/maps/embed?pb=!4v1789529942714!6m8!1m7!1sTe7PzupviKy3vAlazn2L1Q!2m2!1d10.51922265992452!2d124.0241411830555!3f248.0186!4f0!5f0.7820865974627469" width="100%" height="240" style="border:0;border-radius:8px;" allowfullscreen="" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" title="Street view of the venue entrance"></iframe></div>
                        <figcaption>Street view &mdash; look for the red-roofed building. Drag to look around.</figcaption>
                    </figure>
                    <div class="contact-info" style="margin-top:12px;">
                        <p>Kepler Insight School of Science and Arts<br>Danao City, Cebu, Philippines</p>
                        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                            <a href="https://maps.app.goo.gl/S8fPwLjrYJn6UCsZA" target="_blank" rel="noopener" class="btn btn-outline btn-sm">&#128204; Get Directions</a>
                            <a href="https://www.google.com/maps/@?api=1&amp;map_action=pano&amp;viewpoint=10.519099,124.023671" target="_blank" rel="noopener" class="btn btn-outline btn-sm">&#128065; Street View</a>
                        </div>
                    </div>
                </div>
            </div>

            <div class="faq-cta">
                <p>Looking for something specific? Our FAQ covers booking, rates, and court rules.</p>
                <a href="#faq" class="btn btn-outline">Read the FAQ</a>
            </div>
        `;
    }

    // --- ADMIN PAGE ---
    function renderAdmin(container) {
        if (!State.admin.loggedIn) {
            renderAdminLogin(container);
            return;
        }
        renderAdminPanel(container);
    }

    function renderAdminLogin(container) {
        container.innerHTML = `
            <div class="admin-login">
                <div class="card text-center">
                    <img src="img/logo.png" alt="Kepler Insight" class="logo-large">
                    <h2 style="margin-bottom:4px;">Admin Panel</h2>
                    <p class="text-muted mb-3" style="font-size:14px;">Enter your admin credentials</p>
                    <form id="adminLoginForm">
                        <div class="form-group">
                            <input type="password" class="form-control" id="adminPass" placeholder="Enter admin password" style="text-align:center;">
                        </div>
                        <button type="submit" class="btn btn-primary btn-block">Login</button>
                    </form>
                    <p class="text-muted mt-2" style="font-size:12px;">Contact administrator for access</p>
                </div>
            </div>
        `;

        document.getElementById('adminLoginForm').addEventListener('submit', async function (e) {
            e.preventDefault();
            const pass = document.getElementById('adminPass').value;
            try {
                var resp = await fetch('/api/admin-auth', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: pass })
                });
                var result = await resp.json();
                if (resp.status === 429) {
                    UI.toast(result.error || 'Too many attempts. Try again later.', 'error');
                    return;
                }
                if (result.valid && result.token) {
                    // Store the session token, never the password itself.
                    sessionStorage.setItem('pkl_adminToken', result.token);
                    State.admin.loggedIn = true;
                    // Data was fetched before login, so players are missing contact
                    // details. Re-fetch now that requests carry the admin token.
                    await Data.init();
                    UI.toast('Admin access granted', 'success');
                    renderAdmin(container);
                } else {
                    var left = typeof result.remaining === 'number' ? result.remaining : null;
                    UI.toast(
                        left !== null && left <= 2
                            ? 'Incorrect password — ' + left + ' attempt(s) left before lockout'
                            : 'Incorrect password',
                        'error'
                    );
                }
            } catch (err) {
                UI.toast('Authentication failed', 'error');
            }
        });
    }

    function renderAdminPanel(container) {
        const tab = State.admin.activeTab;
        const pendingCount = Data.getReservations().filter(r => r.paymentStatus === 'pending').length;
        const pendingBadge = pendingCount > 0 ? ' <span class="tab-badge">' + pendingCount + '</span>' : '';
        container.innerHTML = `
            <div class="admin-topbar">
                <div>
                    <h2>Admin Panel</h2>
                    <p class="text-muted" style="font-size:13px;">Kepler Insight Sports Facility Management</p>
                </div>
                <button class="btn btn-outline btn-sm" onclick="window.PKL.adminLogout()">Logout</button>
            </div>

            <div class="tabs">
                <button class="tab ${tab === 'bookings' ? 'active' : ''}" onclick="window.PKL.adminTab('bookings')">Bookings${pendingBadge}</button>
                <button class="tab ${tab === 'schedule' ? 'active' : ''}" onclick="window.PKL.adminTab('schedule')">Schedule</button>
                <button class="tab ${tab === 'overrides' ? 'active' : ''}" onclick="window.PKL.adminTab('overrides')">Overrides</button>
                <button class="tab ${tab === 'openplay' ? 'active' : ''}" onclick="window.PKL.adminTab('openplay')">Open Play</button>
                <button class="tab ${tab === 'expenses' ? 'active' : ''}" onclick="window.PKL.adminTab('expenses')">Expenses</button>
                <button class="tab ${tab === 'players' ? 'active' : ''}" onclick="window.PKL.adminTab('players')">Players</button>
                <button class="tab ${tab === 'reports' ? 'active' : ''}" onclick="window.PKL.adminTab('reports')">Reports</button>
            </div>

            <div id="adminTabContent"></div>
        `;

        const content = document.getElementById('adminTabContent');
        if (tab === 'bookings') renderAdminBookings(content);
        else if (tab === 'schedule') renderAdminSchedule(content);
        else if (tab === 'overrides') renderAdminOverrides(content);
        else if (tab === 'openplay') renderAdminOpenPlay(content);
        else if (tab === 'expenses') renderAdminExpenses(content);
        else if (tab === 'players') renderAdminPlayers(content);
        else if (tab === 'reports') renderAdminReports(content);
    }

    function renderAdminBookings(content) {
        const allRes = Data.getReservations();
        const pending = allRes.filter(r => r.paymentStatus === 'pending');
        const today = todayStr();
        const todayRes = allRes
            .filter(r => r.date === today && r.paymentStatus !== 'cancelled' && r.paymentStatus !== 'rejected')
            .sort((a, b) => firstHour(a) - firstHour(b));

        const f = State.admin.bookingFilter;
        const selected = State.admin.selectedPending;

        function firstHour(r) {
            return r.slots.reduce((m, s) => Math.min(m, s.hour), 99);
        }

        function statusBadge(s) {
            if (s === 'paid') return '<span class="badge badge-success">Approved</span>';
            if (s === 'pending') return '<span class="badge badge-warning">Pending</span>';
            if (s === 'rejected') return '<span class="badge badge-danger">Rejected</span>';
            if (s === 'cancelled') return '<span class="badge badge-danger">Cancelled</span>';
            return '<span class="badge badge-info">' + s + '</span>';
        }

        function matchesFilter(r) {
            if (f.status !== 'all' && r.paymentStatus !== f.status) return false;
            if (f.from && r.date < f.from) return false;
            if (f.to && r.date > f.to) return false;
            if (f.q) {
                const player = Data.getPlayer(r.playerId);
                const hay = [
                    r.confirmationCode,
                    player ? player.fullName : '',
                    getCourtName(r.courtId),
                    r.date,
                    r.paymentMethod
                ].join(' ').toLowerCase();
                if (hay.indexOf(f.q.toLowerCase()) < 0) return false;
            }
            return true;
        }

        const filtered = allRes.filter(matchesFilter)
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const filtersActive = f.q || f.status !== 'all' || f.from || f.to;

        function timeRange(r) {
            const ss = [...r.slots].sort((a, b) => a.hour - b.hour);
            return formatHour(ss[0].hour) + ' - ' + formatHour(ss[ss.length - 1].hour + 1);
        }

        function bookingRow(r, showActions, selectable) {
            const player = Data.getPlayer(r.playerId);
            const isChecked = selected.indexOf(r.id) >= 0;
            return '<tr>' +
                (selectable
                    ? '<td><input type="checkbox" aria-label="Select booking" ' + (isChecked ? 'checked' : '') +
                      ' onchange="window.PKL.togglePendingSelect(\'' + r.id + '\', this.checked)"></td>'
                    : '') +
                '<td><code>' + r.confirmationCode + '</code></td>' +
                '<td>' + (player ? escapeHtml(player.fullName) : 'Unknown') + '</td>' +
                '<td>' + getCourtName(r.courtId) + '</td>' +
                '<td>' + formatDate(r.date) + '</td>' +
                '<td>' + timeRange(r) + '</td>' +
                '<td>' + formatCurrency(r.totalAmount) + '</td>' +
                '<td>' + r.paymentMethod.toUpperCase() + '</td>' +
                '<td>' + statusBadge(r.paymentStatus) + '</td>' +
                '<td>' + (showActions
                    ? '<button class="btn btn-success btn-sm" onclick="window.PKL.approveBooking(\'' + r.id + '\')">Approve</button> '
                      + '<button class="btn btn-danger btn-sm" onclick="window.PKL.rejectBooking(\'' + r.id + '\')" style="margin-left:4px;">Reject</button> '
                      + '<button class="btn btn-outline btn-sm" onclick="window.PKL.viewReceipt(\'' + r.id + '\')" style="margin-left:4px;">Receipt</button>'
                    : '<button class="btn btn-outline btn-sm" onclick="window.PKL.viewReceipt(\'' + r.id + '\')">View</button>'
                ) +
                (r.paymentStatus === 'paid'
                    ? ' <button class="btn btn-outline btn-sm" onclick="window.PKL.resendConfirmation(\'' + r.id + '\')" style="margin-left:4px;">Resend Email</button>'
                    : '') +
                ' <button class="btn btn-outline btn-sm" onclick="window.PKL.deleteBooking(\'' + r.id + '\')" style="margin-left:4px;color:var(--gray-400);">Delete</button></td>' +
            '</tr>';
        }

        const allSelected = pending.length > 0 && selected.length === pending.length;

        content.innerHTML = `
            <div class="card mb-3">
                <div class="card-header">&#128197; Today &mdash; ${formatDate(today)} (${todayRes.length})</div>
                ${todayRes.length > 0 ? `
                    <div class="table-container">
                        <table>
                            <thead><tr><th>Time</th><th>Player</th><th>Facility</th><th>Status</th></tr></thead>
                            <tbody>${todayRes.map(r => {
                                const player = Data.getPlayer(r.playerId);
                                return '<tr>' +
                                    '<td><strong>' + timeRange(r) + '</strong></td>' +
                                    '<td>' + (player ? escapeHtml(player.fullName) : 'Unknown') + '</td>' +
                                    '<td>' + getCourtName(r.courtId) + '</td>' +
                                    '<td>' + statusBadge(r.paymentStatus) + '</td>' +
                                '</tr>';
                            }).join('')}</tbody>
                        </table>
                    </div>
                ` : '<p class="text-muted text-center" style="padding:24px; font-size:14px;">Nothing booked for today</p>'}
            </div>

            <div class="card mb-3">
                <div class="card-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <span>&#9203; Pending Verification (${pending.length})</span>
                    ${selected.length > 0 ? `
                        <button class="btn btn-success btn-sm" onclick="window.PKL.bulkApprove()">
                            Approve Selected (${selected.length})
                        </button>
                    ` : ''}
                </div>
                ${pending.length > 0 ? `
                    <div class="table-container">
                        <table>
                            <thead><tr>
                                <th><input type="checkbox" aria-label="Select all pending" ${allSelected ? 'checked' : ''}
                                     onchange="window.PKL.toggleAllPending(this.checked)"></th>
                                <th>Code</th><th>Player</th><th>Facility</th><th>Date</th><th>Time</th><th>Amount</th><th>Via</th><th>Status</th><th>Actions</th>
                            </tr></thead>
                            <tbody>${pending.map(r => bookingRow(r, true, true)).join('')}</tbody>
                        </table>
                    </div>
                ` : '<p class="text-muted text-center" style="padding:24px; font-size:14px;">No pending bookings</p>'}
            </div>

            <div class="card">
                <div class="card-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <span>All Bookings (${filtered.length}${filtersActive ? ' of ' + allRes.length : ''})</span>
                    ${filtersActive && filtered.filter(r => r.paymentStatus === 'paid').length > 0
                        ? `<button class="btn btn-outline btn-sm" onclick="window.PKL.bulkResendConfirmations()">Resend Confirmation to ${filtered.filter(r => r.paymentStatus === 'paid').length} shown</button>`
                        : ''}
                </div>

                <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end; margin-bottom:16px;">
                    <div style="flex:1; min-width:180px;">
                        <label style="font-size:12px; color:var(--gray-500);">Search</label>
                        <input type="text" class="form-control" id="bookingSearch" value="${escapeAttr(f.q)}"
                               placeholder="Code, player, court..."
                               oninput="window.PKL.adminBookingSearch(this.value)">
                    </div>
                    <div style="min-width:130px;">
                        <label style="font-size:12px; color:var(--gray-500);">Status</label>
                        <select class="form-control" onchange="window.PKL.adminBookingStatus(this.value)">
                            <option value="all" ${f.status === 'all' ? 'selected' : ''}>All</option>
                            <option value="pending" ${f.status === 'pending' ? 'selected' : ''}>Pending</option>
                            <option value="paid" ${f.status === 'paid' ? 'selected' : ''}>Approved</option>
                            <option value="rejected" ${f.status === 'rejected' ? 'selected' : ''}>Rejected</option>
                            <option value="cancelled" ${f.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
                        </select>
                    </div>
                    <div style="min-width:130px;">
                        <label style="font-size:12px; color:var(--gray-500);">From</label>
                        <input type="date" class="form-control" value="${f.from}"
                               onchange="window.PKL.adminBookingDate('from', this.value)">
                    </div>
                    <div style="min-width:130px;">
                        <label style="font-size:12px; color:var(--gray-500);">To</label>
                        <input type="date" class="form-control" value="${f.to}"
                               onchange="window.PKL.adminBookingDate('to', this.value)">
                    </div>
                    ${filtersActive ? `<button class="btn btn-outline btn-sm" onclick="window.PKL.adminClearFilters()">Clear</button>` : ''}
                </div>

                ${filtered.length > 0 ? `
                    <div class="table-container">
                        <table>
                            <thead><tr><th>Code</th><th>Player</th><th>Facility</th><th>Date</th><th>Time</th><th>Amount</th><th>Via</th><th>Status</th><th></th></tr></thead>
                            <tbody>${filtered.map(r => bookingRow(r, r.paymentStatus === 'pending', false)).join('')}</tbody>
                        </table>
                    </div>
                ` : `<p class="text-muted text-center" style="padding:24px;">${filtersActive ? 'No bookings match these filters' : 'No bookings yet'}</p>`}
            </div>
        `;

        // Re-rendering on each keystroke drops focus; put it back where it was.
        if (State.admin.refocusSearch) {
            const searchEl = document.getElementById('bookingSearch');
            if (searchEl) {
                searchEl.focus();
                searchEl.setSelectionRange(searchEl.value.length, searchEl.value.length);
            }
            State.admin.refocusSearch = false;
        }
    }

    function renderAdminSchedule(content) {
        const date = State.admin.scheduleDate;
        const hours = getAvailableHours(date);

        let html = `
            <div class="card mb-3">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                    <h3 style="font-size:16px;">${formatDate(date)}</h3>
                    <input type="date" class="form-control" style="width:auto;" value="${date}" onchange="window.PKL.adminSetDate(this.value)">
                </div>
            </div>

            <div class="card">
                <div class="schedule-scroll">
                <div class="schedule-grid" style="grid-template-columns:80px repeat(${CONFIG.courts.length},1fr); min-width:${120 + CONFIG.courts.length * 110}px;">
                    <div class="schedule-header">Time</div>
                    ${CONFIG.courts.map(c => `<div class="schedule-header">${c.name}</div>`).join('')}
                    ${hours.map(h => {
            let row = `<div class="schedule-time">${formatHour(h)}</div>`;
            CONFIG.courts.forEach(c => {
                const booked = Data.isSlotBooked(c.id, date, h);
                const blocked = Data.isSlotBlocked(c.id, date, h);
                if (blocked) {
                    row += `<div class="schedule-cell blocked">Blocked</div>`;
                } else if (booked) {
                    const res = Data.getReservationsByCourtAndDate(c.id, date).find(r => r.slots.some(s => s.hour === h));
                    const player = res ? Data.getPlayer(res.playerId) : null;
                    const name = player ? player.fullName : 'Unknown';
                    row += `<div class="schedule-cell booked" onclick="window.PKL.adminViewBooking('${res ? res.id : ''}')">${escapeHtml(name)}</div>`;
                } else {
                    row += `<div class="schedule-cell available">Available</div>`;
                }
            });
            return row;
        }).join('')}
                </div>
                </div>
            </div>
        `;

        if (hours.length === 0) {
            html += `<div class="empty-state card mt-2"><div class="empty-icon">&#128197;</div><h3>No Operating Hours</h3><p>This day has no scheduled operating hours.</p></div>`;
        }

        content.innerHTML = html;
    }

    var EXPENSE_CATEGORIES = [
        { value: 'maintenance', label: 'Maintenance' },
        { value: 'salary', label: 'Salary' },
        { value: 'equipment', label: 'Equipment' },
        { value: 'utilities', label: 'Utilities' },
        { value: 'supplies', label: 'Supplies' },
        { value: 'other', label: 'Other' }
    ];

    function expenseCategoryLabel(v) {
        var c = EXPENSE_CATEGORIES.find(function (x) { return x.value === v; });
        return c ? c.label : 'Other';
    }

    function renderAdminExpenses(content) {
        // Expenses load on demand, so show a placeholder on first open.
        if (!Data._expensesLoaded) {
            content.innerHTML = '<div class="card"><p class="text-muted text-center" style="padding:24px;">Loading expenses&hellip;</p></div>';
            Data.ensureExpenses().then(function () {
                if (State.admin.activeTab === 'expenses') renderAdminExpenses(content);
            }).catch(function () {
                content.innerHTML = '<div class="card"><p class="text-muted text-center" style="padding:24px;">Could not load expenses.</p></div>';
            });
            return;
        }

        var all = Data.getExpenses();
        var f = State.admin.expenseFilter;
        var editing = State.admin.editingExpense;
        var e = editing || {};
        var today = todayStr();
        var thisMonth = today.slice(0, 7);

        function val(v) { return v === null || v === undefined ? '' : escapeAttr(v); }

        var filtered = all.filter(function (x) {
            if (f.category !== 'all' && x.category !== f.category) return false;
            if (f.from && x.date < f.from) return false;
            if (f.to && x.date > f.to) return false;
            if (f.q) {
                var hay = (x.item + ' ' + x.note + ' ' + expenseCategoryLabel(x.category)).toLowerCase();
                if (hay.indexOf(f.q.toLowerCase()) < 0) return false;
            }
            return true;
        });

        var sum = function (list) {
            return list.reduce(function (s, x) { return s + x.amount; }, 0);
        };
        var totalAll = sum(all);
        var totalMonth = sum(all.filter(function (x) { return x.date.slice(0, 7) === thisMonth; }));
        var totalFiltered = sum(filtered);
        var filtersActive = f.q || f.category !== 'all' || f.from || f.to;

        // Revenue on the same basis as the Reports tab, so Net matches:
        // approved bookings plus cash taken on blocked slots.
        var paidRes = Data.getReservations().filter(function (r) {
            return r.paymentStatus === 'paid' || r.paymentStatus === 'confirmed';
        });
        var cashOv = Data.getOverrides().filter(function (o) { return (o.cashAmount || 0) > 0; });
        var revenueAll = paidRes.reduce(function (s, r) { return s + r.totalAmount; }, 0)
            + cashOv.reduce(function (s, o) { return s + o.cashAmount; }, 0);
        var revenueMonth = paidRes
                .filter(function (r) { return r.date.slice(0, 7) === thisMonth; })
                .reduce(function (s, r) { return s + r.totalAmount; }, 0)
            + cashOv
                .filter(function (o) { return o.date.slice(0, 7) === thisMonth; })
                .reduce(function (s, o) { return s + o.cashAmount; }, 0);

        var byCategory = EXPENSE_CATEGORIES.map(function (c) {
            var list = all.filter(function (x) { return x.category === c.value; });
            return { label: c.label, total: sum(list), count: list.length };
        }).filter(function (c) { return c.count > 0; })
          .sort(function (a, b) { return b.total - a.total; });

        var html = '<div class="report-grid">' +
            '<div class="report-card"><h4>All-Time Revenue</h4>' +
                '<div class="report-value">' + formatCurrency(revenueAll) + '</div>' +
                '<div class="report-sub">Approved bookings</div></div>' +
            '<div class="report-card"><h4>All-Time Expenses</h4>' +
                '<div class="report-value" style="color:var(--danger);">-' + formatCurrency(totalAll) + '</div>' +
                '<div class="report-sub">' + all.length + ' entr' + (all.length === 1 ? 'y' : 'ies') + '</div></div>' +
            '<div class="report-card"><h4>Net Profit</h4>' +
                '<div class="report-value" style="color:' + (revenueAll - totalAll >= 0 ? 'var(--success)' : 'var(--danger)') + ';">' +
                formatCurrency(revenueAll - totalAll) + '</div>' +
                '<div class="report-sub">All time, after expenses</div></div>' +
            '<div class="report-card"><h4>Net This Month</h4>' +
                '<div class="report-value" style="color:' + (revenueMonth - totalMonth >= 0 ? 'var(--success)' : 'var(--danger)') + ';">' +
                formatCurrency(revenueMonth - totalMonth) + '</div>' +
                '<div class="report-sub">' + formatCurrency(revenueMonth) + ' in, ' + formatCurrency(totalMonth) + ' out</div></div>' +
        '</div>';

        html += '<div class="card mb-3">' +
            '<div class="card-header">' + (editing ? 'Edit Expense' : 'Record an Expense') + '</div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label class="required">Date</label>' +
                    '<input type="date" class="form-control" id="exDate" value="' + (editing ? val(e.date) : today) + '"></div>' +
                '<div class="form-group"><label class="required">Category</label>' +
                    '<select class="form-control" id="exCategory">' +
                        EXPENSE_CATEGORIES.map(function (c) {
                            return '<option value="' + c.value + '"' +
                                (e.category === c.value ? ' selected' : '') + '>' + c.label + '</option>';
                        }).join('') +
                    '</select></div>' +
            '</div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label class="required">Item / Description</label>' +
                    '<input type="text" class="form-control" id="exItem" value="' + val(e.item) + '" placeholder="Net replacement, coach salary, electricity..."></div>' +
                '<div class="form-group"><label class="required">Amount</label>' +
                    '<input type="number" class="form-control" id="exAmount" value="' + val(e.amount) + '" placeholder="0" min="0" step="0.01"></div>' +
            '</div>' +
            '<div class="form-group"><label>Note</label>' +
                '<input type="text" class="form-control" id="exNote" value="' + val(e.note) + '" placeholder="Optional detail, supplier, receipt no."></div>' +
            '<div style="display:flex; gap:8px; flex-wrap:wrap;">' +
                '<button class="btn btn-primary" onclick="window.PKL.saveExpense()">' + (editing ? 'Save Changes' : 'Add Expense') + '</button>' +
                (editing ? '<button class="btn btn-outline" onclick="window.PKL.cancelEditExpense()">Cancel</button>' : '') +
            '</div>' +
        '</div>';

        if (byCategory.length > 0) {
            html += '<div class="card mb-3"><div class="card-header">Spending by Category</div>' +
                '<div class="table-container"><table>' +
                '<thead><tr><th>Category</th><th>Entries</th><th>Total</th><th>Share</th></tr></thead><tbody>' +
                byCategory.map(function (c) {
                    var pct = totalAll > 0 ? Math.round(c.total / totalAll * 100) : 0;
                    return '<tr>' +
                        '<td><strong>' + c.label + '</strong></td>' +
                        '<td>' + c.count + '</td>' +
                        '<td>' + formatCurrency(c.total) + '</td>' +
                        '<td>' + pct + '%</td>' +
                    '</tr>';
                }).join('') +
                '</tbody></table></div></div>';
        }

        html += '<div class="card">' +
            '<div class="card-header">Expenses (' + filtered.length + (filtersActive ? ' of ' + all.length : '') +
                ') &mdash; ' + formatCurrency(totalFiltered) + '</div>' +
            '<div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end; margin-bottom:16px;">' +
                '<div style="flex:1; min-width:170px;">' +
                    '<label style="font-size:12px; color:var(--gray-500);">Search</label>' +
                    '<input type="text" class="form-control" id="expenseSearch" value="' + escapeAttr(f.q) + '" placeholder="Item or note..." oninput="window.PKL.expenseSearch(this.value)"></div>' +
                '<div style="min-width:140px;"><label style="font-size:12px; color:var(--gray-500);">Category</label>' +
                    '<select class="form-control" onchange="window.PKL.expenseFilterCategory(this.value)">' +
                        '<option value="all"' + (f.category === 'all' ? ' selected' : '') + '>All</option>' +
                        EXPENSE_CATEGORIES.map(function (c) {
                            return '<option value="' + c.value + '"' + (f.category === c.value ? ' selected' : '') + '>' + c.label + '</option>';
                        }).join('') +
                    '</select></div>' +
                '<div style="min-width:130px;"><label style="font-size:12px; color:var(--gray-500);">From</label>' +
                    '<input type="date" class="form-control" value="' + f.from + '" onchange="window.PKL.expenseFilterDate(\'from\', this.value)"></div>' +
                '<div style="min-width:130px;"><label style="font-size:12px; color:var(--gray-500);">To</label>' +
                    '<input type="date" class="form-control" value="' + f.to + '" onchange="window.PKL.expenseFilterDate(\'to\', this.value)"></div>' +
                (filtersActive ? '<button class="btn btn-outline btn-sm" onclick="window.PKL.clearExpenseFilters()">Clear</button>' : '') +
            '</div>';

        if (filtered.length === 0) {
            html += '<p class="text-muted text-center" style="padding:24px;">' +
                (filtersActive ? 'No expenses match these filters' : 'No expenses recorded yet') + '</p>';
        } else {
            html += '<div class="table-container"><table>' +
                '<thead><tr><th>Date</th><th>Category</th><th>Item</th><th>Note</th><th>Amount</th><th></th></tr></thead><tbody>' +
                filtered.map(function (x) {
                    return '<tr>' +
                        '<td>' + formatDate(x.date) + '</td>' +
                        '<td><span class="badge badge-info">' + expenseCategoryLabel(x.category) + '</span></td>' +
                        '<td><strong>' + escapeHtml(x.item) + '</strong></td>' +
                        '<td class="text-muted">' + escapeHtml(x.note || '') + '</td>' +
                        '<td><strong>' + formatCurrency(x.amount) + '</strong></td>' +
                        '<td>' +
                            '<button class="btn btn-outline btn-sm" onclick="window.PKL.editExpense(\'' + x.id + '\')">Edit</button> ' +
                            '<button class="btn btn-danger btn-sm" onclick="window.PKL.deleteExpense(\'' + x.id + '\')" style="margin-left:4px;">Delete</button>' +
                        '</td>' +
                    '</tr>';
                }).join('') +
                '</tbody></table></div>';
        }
        html += '</div>';

        content.innerHTML = html;

        if (State.admin.refocusExpenseSearch) {
            var el = document.getElementById('expenseSearch');
            if (el) {
                el.focus();
                el.setSelectionRange(el.value.length, el.value.length);
            }
            State.admin.refocusExpenseSearch = false;
        }
    }

    function renderAdminOpenPlay(content) {
        var events = Data.getOpenPlay().slice().sort(function (a, b) {
            return b.eventDate.localeCompare(a.eventDate);
        });
        var editing = State.admin.editingOpenPlay;
        var e = editing || {};
        var today = todayStr();

        function val(v) { return v === null || v === undefined ? '' : escapeAttr(v); }

        var html = '<div class="card mb-3">' +
            '<div class="card-header">' + (editing && editing.id ? 'Edit Open Play' : 'New Open Play') + '</div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label class="required">Title</label>' +
                    '<input type="text" class="form-control" id="opTitle" value="' + val(e.title) + '" placeholder="All Levels - Curated Open Play"></div>' +
                '<div class="form-group"><label class="required">Date</label>' +
                    '<input type="date" class="form-control" id="opDate" value="' + val(e.eventDate) + '" min="' + today + '"></div>' +
            '</div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label>Start time</label>' +
                    '<input type="text" class="form-control" id="opStart" value="' + val(e.startTime) + '" placeholder="6:00 PM"></div>' +
                '<div class="form-group"><label>End time</label>' +
                    '<input type="text" class="form-control" id="opEnd" value="' + val(e.endTime) + '" placeholder="10:00 PM"></div>' +
            '</div>' +
            '<div class="form-group"><label>Venue</label>' +
                '<input type="text" class="form-control" id="opVenue" value="' + val(e.venue) + '" placeholder="Kepler Insight School (Ma\'am Songcal\'s Court)"></div>' +
            '<div class="form-group"><label>Address</label>' +
                '<input type="text" class="form-control" id="opAddress" value="' + val(e.address) + '" placeholder="295 Beatriz Village, Danao, 6004 Cebu"></div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label>Max players</label>' +
                    '<input type="number" class="form-control" id="opPlayers" value="' + val(e.maxPlayers) + '" placeholder="12" min="1"></div>' +
                '<div class="form-group"><label>Courts</label>' +
                    '<input type="number" class="form-control" id="opCourts" value="' + val(e.courts) + '" placeholder="1" min="1"></div>' +
            '</div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label>Price per player</label>' +
                    '<input type="number" class="form-control" id="opPrice" value="' + val(e.price) + '" placeholder="140" min="0"></div>' +
                '<div class="form-group"><label>Join link</label>' +
                    '<input type="url" class="form-control" id="opJoinUrl" value="' + val(e.joinUrl) + '" placeholder="https://reclub.co/..."></div>' +
            '</div>' +
            '<div class="form-row">' +
                '<div class="form-group"><label>GCash number</label>' +
                    '<input type="text" class="form-control" id="opPayNumber" value="' + val(e.paymentNumber) + '" placeholder="09323054022"></div>' +
                '<div class="form-group"><label>GCash name</label>' +
                    '<input type="text" class="form-control" id="opPayName" value="' + val(e.paymentName) + '" placeholder="PR••Z CH••••V C."></div>' +
            '</div>' +
            '<div class="form-group"><label>Details</label>' +
                '<textarea class="form-control" id="opDetails" rows="8" placeholder="Game details, rules, how to join, cancellation policy...">' + escapeHtml(e.details || '') + '</textarea>' +
                '<small class="text-muted" style="font-size:12px;">Line breaks are preserved. Shown on the home page under the booking grid.</small></div>' +
            '<div style="display:flex; gap:18px; flex-wrap:wrap; margin-bottom:16px;">' +
                '<label style="display:flex; align-items:center; gap:8px; font-size:14px;">' +
                    '<input type="checkbox" id="opActive"' + (editing && e.active === false ? '' : ' checked') + '> Visible on site</label>' +
                '<label style="display:flex; align-items:center; gap:8px; font-size:14px;">' +
                    '<input type="checkbox" id="opPopup"' + (editing && e.showPopup === false ? '' : ' checked') + '> Show as popup</label>' +
            '</div>' +
            '<div style="display:flex; gap:8px; flex-wrap:wrap;">' +
                '<button class="btn btn-primary" onclick="window.PKL.saveOpenPlay()">' + (editing && editing.id ? 'Save Changes' : 'Create Open Play') + '</button>' +
                (editing && editing.id ? '<button class="btn btn-outline" onclick="window.PKL.cancelEditOpenPlay()">Cancel</button>' : '') +
            '</div>' +
        '</div>';

        html += '<div class="card"><div class="card-header">Open Play Events (' + events.length + ')</div>';
        if (events.length === 0) {
            html += '<p class="text-muted text-center" style="padding:24px;">None yet. Create one above.</p>';
        } else {
            html += '<div class="table-container"><table>' +
                '<thead><tr><th>Date</th><th>Title</th><th>Time</th><th>Players</th><th>Price</th><th>Status</th><th></th></tr></thead><tbody>';
            events.forEach(function (ev) {
                var past = ev.eventDate < today;
                html += '<tr>' +
                    '<td>' + formatDate(ev.eventDate) + (past ? ' <span class="badge badge-info">Past</span>' : '') + '</td>' +
                    '<td><strong>' + escapeHtml(ev.title) + '</strong></td>' +
                    '<td>' + escapeHtml([ev.startTime, ev.endTime].filter(Boolean).join(' - ')) + '</td>' +
                    '<td>' + (ev.maxPlayers || '-') + '</td>' +
                    '<td>' + (ev.price !== null && ev.price !== undefined ? formatCurrency(ev.price) : '-') + '</td>' +
                    '<td>' + (ev.active
                        ? '<span class="badge badge-success">Visible</span>'
                        : '<span class="badge badge-danger">Hidden</span>') +
                        (ev.showPopup ? ' <span class="badge badge-warning">Popup</span>' : '') + '</td>' +
                    '<td>' +
                        '<button class="btn btn-outline btn-sm" onclick="window.PKL.editOpenPlay(\'' + ev.id + '\')">Edit</button> ' +
                        '<button class="btn btn-outline btn-sm" onclick="window.PKL.toggleOpenPlayActive(\'' + ev.id + '\')" style="margin-left:4px;">' +
                            (ev.active ? 'Hide' : 'Show') + '</button> ' +
                        '<button class="btn btn-danger btn-sm" onclick="window.PKL.deleteOpenPlay(\'' + ev.id + '\')" style="margin-left:4px;">Delete</button>' +
                    '</td>' +
                '</tr>';
            });
            html += '</tbody></table></div>';
        }
        html += '</div>';

        content.innerHTML = html;
    }

    function renderAdminOverrides(content) {
        const allOverrides = Data.getOverrides();
        const searchDate = State.admin.overrideDate || '';
        const overrides = searchDate
            ? allOverrides.filter(o => o.date === searchDate)
            : allOverrides;
        const cashTotal = overrides.reduce((s, o) => s + (o.cashAmount || 0), 0);

        content.innerHTML = `
            <div class="card mb-3">
                <div class="card-header">Block Time Slots</div>
                <p style="font-size:13px; color:var(--gray-500); margin-bottom:16px;">Block slots for maintenance, school events, or other reasons. Select multiple courts, dates, and hours at once.</p>
                <div class="form-row">
                    <div class="form-group">
                        <label class="required">Courts</label>
                        <div id="overrideCourts" style="display:flex; flex-direction:column; gap:6px;">
                            ${CONFIG.courts.map(c => `<label style="display:flex; align-items:center; gap:6px; font-weight:400; cursor:pointer;"><input type="checkbox" value="${c.id}" style="width:16px; height:16px;"> ${c.name}</label>`).join('')}
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="required">Date Range</label>
                        <div style="display:flex; gap:8px; align-items:center;">
                            <input type="date" class="form-control" id="overrideDateStart" value="${todayStr()}" style="flex:1;">
                            <span style="color:var(--gray-500);">to</span>
                            <input type="date" class="form-control" id="overrideDateEnd" value="${todayStr()}" style="flex:1;">
                        </div>
                        <p style="font-size:11px; color:var(--gray-400); margin-top:4px;">Set both to the same date for a single day.</p>
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label class="required">Hours</label>
                        <div id="overrideHours" style="display:flex; flex-wrap:wrap; gap:6px;">
                            ${Array.from({ length: 8 }, (_, i) => i + 16).map(h => `<label style="display:flex; align-items:center; gap:4px; font-weight:400; cursor:pointer; min-width:140px;"><input type="checkbox" value="${h}" style="width:16px; height:16px;"> ${formatHour(h)} – ${formatHour(h + 1)}</label>`).join('')}
                        </div>
                        <div style="margin-top:6px;"><button type="button" class="btn btn-outline btn-sm" onclick="document.querySelectorAll('#overrideHours input').forEach(function(c){c.checked=true})">Select All</button> <button type="button" class="btn btn-outline btn-sm" onclick="document.querySelectorAll('#overrideHours input').forEach(function(c){c.checked=false})">Clear</button></div>
                    </div>
                    <div class="form-group">
                        <label class="required">Reason</label>
                        <input type="text" class="form-control" id="overrideReason" placeholder="e.g. Maintenance, Walk-in">
                        <label style="margin-top:12px;">Cash collected <small class="text-muted">(per blocked slot)</small></label>
                        <input type="number" class="form-control" id="overrideCash" placeholder="0" min="0" step="0.01"
                               oninput="window.PKL.updateOverrideCashPreview()">
                        <small class="text-muted" id="overrideCashPreview" style="font-size:12px;">
                            Leave blank for a plain block. Any amount entered counts as revenue in Reports.
                        </small>
                    </div>
                </div>
                <button class="btn btn-danger" onclick="window.PKL.addOverride()">Block Slots</button>
            </div>

            <div class="card">
                <div class="card-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <span>Current Overrides (${overrides.length}${searchDate ? ' of ' + allOverrides.length : ''})${cashTotal > 0 ? ' &mdash; ' + formatCurrency(cashTotal) + ' cash' : ''}</span>
                    ${overrides.length > 0 ? '<button class="btn btn-danger btn-sm" onclick="window.PKL.deleteSelectedOverrides()">Delete Selected</button>' : ''}
                </div>

                <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end; margin-bottom:16px;">
                    <div style="min-width:170px;">
                        <label style="font-size:12px; color:var(--gray-500);">Search by date</label>
                        <input type="date" class="form-control" value="${searchDate}" onchange="window.PKL.overrideSearchDate(this.value)">
                    </div>
                    ${searchDate ? '<button class="btn btn-outline btn-sm" onclick="window.PKL.overrideSearchDate(\'\')">Clear</button>' : ''}
                </div>

                ${overrides.length > 0 ? `
                    <div class="table-container">
                        <table>
                            <thead><tr><th style="width:40px;"><input type="checkbox" id="overrideSelectAll" onclick="document.querySelectorAll('.override-check').forEach(function(c){c.checked=this.checked}.bind(this))" style="width:16px;height:16px;"></th><th>Court</th><th>Date</th><th>Time</th><th>Reason</th><th>Cash</th><th></th></tr></thead>
                            <tbody>
                                ${overrides.map(o => `<tr>
                                    <td><input type="checkbox" class="override-check" value="${o.id}" style="width:16px;height:16px;"></td>
                                    <td>${getCourtName(o.courtId)}</td>
                                    <td>${formatDate(o.date)}</td>
                                    <td>${formatHour(o.hour)} – ${formatHour(o.hour + 1)}</td>
                                    <td>${escapeHtml(o.reason)}</td>
                                    <td>${o.cashAmount > 0 ? '<strong>' + formatCurrency(o.cashAmount) + '</strong>' : '<span class="text-muted">—</span>'}</td>
                                    <td><button class="btn btn-outline btn-sm" onclick="window.PKL.editOverride('${o.id}')" style="margin-right:4px;">Edit</button><button class="btn btn-outline btn-sm" onclick="window.PKL.removeOverride('${o.id}')">Remove</button></td>
                                </tr>`).join('')}
                            </tbody>
                        </table>
                    </div>
                ` : `<div class="empty-state"><div class="empty-icon">&#9989;</div><p>${searchDate ? 'No overrides on ' + formatDate(searchDate) : 'No active overrides'}</p></div>`}
            </div>
        `;
    }

    function renderAdminPlayers(content) {
        const players = Data.getPlayers();

        content.innerHTML = `
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; flex-wrap:wrap; gap:12px;">
                    <div class="card-header" style="margin-bottom:0; padding-bottom:0; border:none;">Player Registry (${players.length})</div>
                    <input type="text" class="form-control" style="width:250px;" placeholder="Search players..." oninput="window.PKL.filterPlayers(this.value)">
                </div>
                ${players.length > 0 ? `
                    <div class="table-container">
                        <table id="playersTable">
                            <thead><tr><th>Name</th><th>Email</th><th>Contact</th><th>Emergency Contact</th><th>Bookings</th><th>Registered</th></tr></thead>
                            <tbody>
                                ${players.map(p => {
            const bookingCount = Data.getReservationsByPlayer(p.id).filter(r => r.paymentStatus === 'paid').length;
            return `<tr>
                                        <td><strong>${escapeHtml(p.fullName)}</strong></td>
                                        <td>${escapeHtml(p.email)}</td>
                                        <td>${escapeHtml(p.contactNumber)}</td>
                                        <td>${escapeHtml(p.emergencyContact)}</td>
                                        <td>${bookingCount}</td>
                                        <td>${new Date(p.createdAt).toLocaleDateString()}</td>
                                    </tr>`;
        }).join('')}
                            </tbody>
                        </table>
                    </div>
                ` : '<div class="empty-state"><div class="empty-icon">&#128101;</div><h3>No Players</h3><p>No players have registered yet.</p></div>'}
            </div>
        `;
    }

    function renderAdminReports(content) {
        // Net figures need expenses; fetch once then re-render in place.
        if (!Data._expensesLoaded) {
            Data.ensureExpenses().then(function () {
                if (State.admin.activeTab === 'reports') renderAdminReports(content);
            }).catch(function () { /* reports still render gross-only */ });
        }

        const allRes = Data.getReservations().filter(r => r.paymentStatus === 'paid' || r.paymentStatus === 'confirmed');
        const today = todayStr();

        // Cash taken on blocked slots is income for the date it was blocked,
        // so it joins every period figure below, not just the all-time total.
        const cashOv = Data.getOverrides().filter(o => (o.cashAmount || 0) > 0);
        const ovCash = pred => cashOv.filter(pred).reduce((s, o) => s + o.cashAmount, 0);

        const todayRes = allRes.filter(r => r.date === today);
        const todayRevenue = todayRes.reduce((s, r) => s + r.totalAmount, 0)
            + ovCash(o => o.date === today);

        const now = new Date();
        const weekStart = new Date(now);
        weekStart.setDate(now.getDate() - now.getDay());
        const weekStartStr = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, '0')}-${String(weekStart.getDate()).padStart(2, '0')}`;
        const weekRes = allRes.filter(r => r.date >= weekStartStr && r.date <= today);
        const weekRevenue = weekRes.reduce((s, r) => s + r.totalAmount, 0)
            + ovCash(o => o.date >= weekStartStr && o.date <= today);

        const monthStr = today.slice(0, 7);
        const monthRes = allRes.filter(r => r.date.startsWith(monthStr));
        const monthRevenue = monthRes.reduce((s, r) => s + r.totalAmount, 0)
            + ovCash(o => o.date.startsWith(monthStr));

        const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const lastMonthStr = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`;
        const lastMonthName = lastMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const lastMonthRes = allRes.filter(r => r.date.startsWith(lastMonthStr));
        const lastMonthRevenue = lastMonthRes.reduce((s, r) => s + r.totalAmount, 0)
            + ovCash(o => o.date.startsWith(lastMonthStr));

        // Bookings only — average booking value must not be skewed by cash
        // that never belonged to a booking.
        const bookingRevenue = allRes.reduce((s, r) => s + r.totalAmount, 0);
        const avgBooking = allRes.length > 0 ? Math.round(bookingRevenue / allRes.length) : 0;
        const totalRevenue = bookingRevenue + ovCash(() => true);
        const totalSlots = allRes.reduce((s, r) => s + (r.slots ? r.slots.length : 0), 0);

        const gcashRes = allRes.filter(r => r.paymentMethod === 'gcash');
        const gcashRevenue = gcashRes.reduce((s, r) => s + r.totalAmount, 0);
        const maribankRes = allRes.filter(r => r.paymentMethod === 'maribank');
        const maribankRevenue = maribankRes.reduce((s, r) => s + r.totalAmount, 0);
        const cashRes = allRes.filter(r => r.paymentMethod === 'cash');
        const cashRevenue = cashRes.reduce((s, r) => s + r.totalAmount, 0);
        // Anything with a blank or unrecognised method still needs a home in
        // the breakdown, or the percentages stop adding up.
        const legacyRes = allRes.filter(r => !['gcash', 'maribank', 'cash'].includes(r.paymentMethod));
        const legacyRevenue = legacyRes.reduce((s, r) => s + r.totalAmount, 0);

        // Blocked-slot cash belongs to a court, so it is attributed here too —
        // otherwise facility shares cannot add up to total revenue.
        const courtStats = CONFIG.courts.map(c => {
            const cRes = allRes.filter(r => r.courtId === c.id);
            const cCash = ovCash(o => o.courtId === c.id);
            return {
                name: c.name,
                bookings: cRes.length,
                revenue: cRes.reduce((s, r) => s + r.totalAmount, 0) + cCash,
                cash: cCash
            };
        });

        var hourCounts = {};
        allRes.forEach(r => { if (r.slots) r.slots.forEach(s => { hourCounts[s.hour] = (hourCounts[s.hour] || 0) + 1; }); });
        var peakHour = Object.keys(hourCounts).sort((a, b) => hourCounts[b] - hourCounts[a])[0];
        var peakHourLabel = peakHour ? formatHour(Number(peakHour)) + ' - ' + formatHour(Number(peakHour) + 1) : 'N/A';

        var dailyMap = {};
        monthRes.forEach(r => { dailyMap[r.date] = (dailyMap[r.date] || 0) + r.totalAmount; });
        cashOv.filter(o => o.date.startsWith(monthStr))
            .forEach(o => { dailyMap[o.date] = (dailyMap[o.date] || 0) + o.cashAmount; });
        var dailyEntries = Object.keys(dailyMap).sort();

        var monthlyData = [];
        var monthlyMap = {};
        allRes.forEach(r => {
            var m = r.date.slice(0, 7);
            monthlyMap[m] = (monthlyMap[m] || 0) + r.totalAmount;
        });
        cashOv.forEach(o => {
            var m = o.date.slice(0, 7);
            monthlyMap[m] = (monthlyMap[m] || 0) + o.cashAmount;
        });
        var allMonths = Object.keys(monthlyMap).sort();
        if (allMonths.length > 0) {
            var first = new Date(allMonths[0] + '-01');
            var last = new Date(allMonths[allMonths.length - 1] + '-01');
            var cur = new Date(first);
            while (cur <= last) {
                var key = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0');
                monthlyData.push({ month: key, label: cur.toLocaleDateString('en-US', { month: 'short' }), revenue: monthlyMap[key] || 0 });
                cur.setMonth(cur.getMonth() + 1);
            }
        }
        var maxMonthly = Math.max.apply(null, monthlyData.map(m => m.revenue).concat([1]));

        var weeklyData = [];
        var weeklyMap = {};
        var wkDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        weekRes.forEach(r => {
            var dayIdx = new Date(r.date + 'T00:00:00').getDay();
            weeklyMap[dayIdx] = (weeklyMap[dayIdx] || 0) + r.totalAmount;
        });
        cashOv.filter(o => o.date >= weekStartStr && o.date <= today).forEach(o => {
            var di = new Date(o.date + "T00:00:00").getDay();
            weeklyMap[di] = (weeklyMap[di] || 0) + o.cashAmount;
        });
        for (var di = 0; di < 7; di++) {
            weeklyData.push({ label: wkDays[di], revenue: weeklyMap[di] || 0 });
        }
        var maxWeekly = Math.max.apply(null, weeklyData.map(d => d.revenue).concat([1]));

        var expenses = Data.getExpenses();
        var expTotal = expenses.reduce(function (s, x) { return s + x.amount; }, 0);
        var expMonth = expenses
            .filter(function (x) { return x.date.slice(0, 7) === today.slice(0, 7); })
            .reduce(function (s, x) { return s + x.amount; }, 0);

        // Cash taken on blocked slots (walk-ins and the like) is real income
        // that never becomes a booking, so it has to join revenue here.
        // totalRevenue and monthRevenue already include blocked-slot cash, so
        // these are for display only — adding them again would double-count.
        var cashOverrides = cashOv;
        var overrideCashTotal = ovCash(function () { return true; });
        var overrideCashMonth = ovCash(function (o) { return o.date.slice(0, 7) === today.slice(0, 7); });
        var overrideCashLastMonth = ovCash(function (o) { return o.date.startsWith(lastMonthStr); });

        var netTotal = totalRevenue - expTotal;
        var netMonth = monthRevenue - expMonth;
        var netClass = function (v) { return v >= 0 ? 'var(--success)' : 'var(--danger)'; };

        content.innerHTML = `
            <div class="report-grid">
                <div class="report-card">
                    <h4>Today's Revenue</h4>
                    <div class="report-value crimson">${formatCurrency(todayRevenue)}</div>
                    <div class="report-sub">${todayRes.length} booking${todayRes.length !== 1 ? 's' : ''}</div>
                </div>
                <div class="report-card">
                    <h4>This Week</h4>
                    <div class="report-value">${formatCurrency(weekRevenue)}</div>
                    <div class="report-sub">${weekRes.length} booking${weekRes.length !== 1 ? 's' : ''}</div>
                </div>
                <div class="report-card">
                    <h4>This Month</h4>
                    <div class="report-value">${formatCurrency(monthRevenue)}</div>
                    <div class="report-sub">${monthRes.length} booking${monthRes.length !== 1 ? 's' : ''}</div>
                </div>
                <div class="report-card">
                    <h4>${lastMonthName}</h4>
                    <div class="report-value">${formatCurrency(lastMonthRevenue)}</div>
                    <div class="report-sub">${lastMonthRes.length} booking${lastMonthRes.length !== 1 ? 's' : ''}</div>
                </div>
            </div>

            <div class="report-grid" style="margin-top:12px;">
                <div class="report-card">
                    <h4>Cash on Blocked Slots</h4>
                    <div class="report-value">${formatCurrency(overrideCashTotal)}</div>
                    <div class="report-sub">${cashOverrides.length} slot${cashOverrides.length !== 1 ? 's' : ''} &bull; ${formatCurrency(overrideCashMonth)} this month, ${formatCurrency(overrideCashLastMonth)} in ${lastMonthName.split(' ')[0]}</div>
                </div>
                <div class="report-card">
                    <h4>Revenue This Month</h4>
                    <div class="report-value crimson">${formatCurrency(monthRevenue)}</div>
                    <div class="report-sub">Bookings + blocked-slot cash</div>
                </div>
                <div class="report-card">
                    <h4>Expenses This Month</h4>
                    <div class="report-value" style="color:var(--danger);">-${formatCurrency(expMonth)}</div>
                    <div class="report-sub">${formatCurrency(monthRevenue)} revenue in</div>
                </div>
                <div class="report-card">
                    <h4>Net This Month</h4>
                    <div class="report-value" style="color:${netClass(netMonth)};">${formatCurrency(netMonth)}</div>
                    <div class="report-sub">After expenses</div>
                </div>
                <div class="report-card">
                    <h4>All-Time Expenses</h4>
                    <div class="report-value" style="color:var(--danger);">-${formatCurrency(expTotal)}</div>
                    <div class="report-sub">${expenses.length} entr${expenses.length === 1 ? 'y' : 'ies'}</div>
                </div>
                <div class="report-card">
                    <h4>Net Profit</h4>
                    <div class="report-value" style="color:${netClass(netTotal)};">${formatCurrency(netTotal)}</div>
                    <div class="report-sub">All time, after expenses</div>
                </div>
            </div>

            <div class="report-grid" style="margin-top:12px;">
                <div class="report-card">
                    <h4>All Time Revenue</h4>
                    <div class="report-value crimson">${formatCurrency(totalRevenue)}</div>
                    <div class="report-sub">${allRes.length} bookings${overrideCashTotal > 0 ? ' + ' + formatCurrency(overrideCashTotal) + ' cash' : ''}</div>
                </div>
                <div class="report-card">
                    <h4>Avg. Booking Value</h4>
                    <div class="report-value">${formatCurrency(avgBooking)}</div>
                    <div class="report-sub">${totalSlots} total hours played</div>
                </div>
                <div class="report-card">
                    <h4>Peak Hour</h4>
                    <div class="report-value" style="font-size:22px;">${peakHourLabel}</div>
                    <div class="report-sub">${peakHour ? hourCounts[peakHour] + ' bookings' : ''}</div>
                </div>
                <div class="report-card">
                    <h4>Total Players</h4>
                    <div class="report-value">${Data.getPlayers().length}</div>
                    <div class="report-sub">registered users</div>
                </div>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:20px;">
                <div class="card" style="margin:0;">
                    <div class="card-header">Monthly Revenue</div>
                    <div style="display:flex;align-items:flex-end;gap:4px;height:180px;padding:16px 8px 0;">
                        ${monthlyData.map(m => {
                            var pct = maxMonthly > 0 ? Math.round(m.revenue / maxMonthly * 100) : 0;
                            var isCurrentMonth = m.month === monthStr;
                            return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;">' +
                                '<span style="font-size:10px;font-weight:600;color:var(--gray-600);">' + (m.revenue > 0 ? '₱' + (m.revenue / 1000).toFixed(1) + 'k' : '') + '</span>' +
                                '<div style="width:100%;max-width:48px;height:' + Math.max(pct, 4) + '%;background:' + (isCurrentMonth ? 'var(--crimson)' : 'rgba(204,34,41,0.25)') + ';border-radius:6px 6px 0 0;min-height:4px;"></div>' +
                                '<span style="font-size:11px;color:var(--gray-500);font-weight:' + (isCurrentMonth ? '700' : '400') + ';">' + m.label + '</span>' +
                            '</div>';
                        }).join('')}
                    </div>
                </div>
                <div class="card" style="margin:0;">
                    <div class="card-header">This Week</div>
                    <div style="display:flex;align-items:flex-end;gap:4px;height:180px;padding:16px 8px 0;">
                        ${weeklyData.map((d, i) => {
                            var pct = maxWeekly > 0 ? Math.round(d.revenue / maxWeekly * 100) : 0;
                            var isToday = new Date().getDay() === i;
                            return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;">' +
                                '<span style="font-size:10px;font-weight:600;color:var(--gray-600);">' + (d.revenue > 0 ? '₱' + (d.revenue >= 1000 ? (d.revenue / 1000).toFixed(1) + 'k' : d.revenue) : '') + '</span>' +
                                '<div style="width:100%;max-width:48px;height:' + Math.max(pct, 4) + '%;background:' + (isToday ? 'var(--crimson)' : 'rgba(204,34,41,0.25)') + ';border-radius:6px 6px 0 0;min-height:4px;"></div>' +
                                '<span style="font-size:11px;color:var(--gray-500);font-weight:' + (isToday ? '700' : '400') + ';">' + d.label + '</span>' +
                            '</div>';
                        }).join('')}
                    </div>
                </div>
            </div>

            <div class="card mb-3" style="margin-top:16px;">
                <div class="card-header">Revenue by Payment Method</div>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Method</th><th>Bookings</th><th>Revenue</th><th>Share</th></tr></thead>
                        <tbody>
                            <tr>
                                <td><strong>GCash</strong></td>
                                <td>${gcashRes.length}</td>
                                <td>${formatCurrency(gcashRevenue)}</td>
                                <td>${totalRevenue > 0 ? Math.round(gcashRevenue / totalRevenue * 100) : 0}%</td>
                            </tr>
                            <tr>
                                <td><strong>MariBank</strong></td>
                                <td>${maribankRes.length}</td>
                                <td>${formatCurrency(maribankRevenue)}</td>
                                <td>${totalRevenue > 0 ? Math.round(maribankRevenue / totalRevenue * 100) : 0}%</td>
                            </tr>
                            <tr>
                                <td><strong>Cash</strong></td>
                                <td>${cashRes.length}</td>
                                <td>${formatCurrency(cashRevenue)}</td>
                                <td>${totalRevenue > 0 ? Math.round(cashRevenue / totalRevenue * 100) : 0}%</td>
                            </tr>
                            ${legacyRes.length > 0 ? `<tr>
                                <td><strong>Other</strong> <small class="text-muted">(retired methods)</small></td>
                                <td>${legacyRes.length}</td>
                                <td>${formatCurrency(legacyRevenue)}</td>
                                <td>${totalRevenue > 0 ? Math.round(legacyRevenue / totalRevenue * 100) : 0}%</td>
                            </tr>` : ''}
                            ${overrideCashTotal > 0 ? `<tr>
                                <td><strong>Cash</strong> <small class="text-muted">(blocked slots)</small></td>
                                <td>${cashOverrides.length}</td>
                                <td>${formatCurrency(overrideCashTotal)}</td>
                                <td>${totalRevenue > 0 ? Math.round(overrideCashTotal / totalRevenue * 100) : 0}%</td>
                            </tr>` : ''}
                            <tr style="border-top:2px solid var(--gray-200);">
                                <td><strong>Total</strong></td>
                                <td>${allRes.length + cashOverrides.length}</td>
                                <td><strong>${formatCurrency(totalRevenue)}</strong></td>
                                <td>100%</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <div class="card mb-3">
                <div class="card-header">Revenue by Facility</div>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Facility</th><th>Bookings</th><th>Revenue</th><th>Share</th></tr></thead>
                        <tbody>
                            ${courtStats.map(c => `<tr>
                                <td><strong>${c.name}</strong>${c.cash > 0 ? ` <small class="text-muted">incl. ${formatCurrency(c.cash)} cash</small>` : ''}</td>
                                <td>${c.bookings}</td>
                                <td>${formatCurrency(c.revenue)}</td>
                                <td>${totalRevenue > 0 ? Math.round(c.revenue / totalRevenue * 100) : 0}%</td>
                            </tr>`).join('')}
                            <tr style="border-top:2px solid var(--gray-200);">
                                <td><strong>Total</strong></td>
                                <td>${allRes.length}</td>
                                <td><strong>${formatCurrency(totalRevenue)}</strong></td>
                                <td>100%</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            ${dailyEntries.length > 0 ? `
            <div class="card mb-3">
                <div class="card-header">Daily Revenue - ${now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</div>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Date</th><th>Revenue</th></tr></thead>
                        <tbody>
                            ${dailyEntries.map(d => `<tr>
                                <td>${formatDate(d)}</td>
                                <td>${formatCurrency(dailyMap[d])}</td>
                            </tr>`).join('')}
                            <tr style="font-weight:700;border-top:2px solid var(--gray-300);">
                                <td>Total</td>
                                <td>${formatCurrency(monthRevenue)}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
            ` : ''}

            <div class="card">
                <div class="card-header">Recent Transactions</div>
                ${allRes.length > 0 ? `
                    <div class="table-container">
                        <table>
                            <thead><tr><th>Code</th><th>Player</th><th>Facility</th><th>Date</th><th>Amount</th><th>Payment</th></tr></thead>
                            <tbody>
                                ${allRes.slice(0, 20).map(r => {
            const player = Data.getPlayer(r.playerId);
            return `<tr>
                                        <td><code>${r.confirmationCode}</code></td>
                                        <td>${player ? escapeHtml(player.fullName) : 'Unknown'}</td>
                                        <td>${getCourtName(r.courtId)}</td>
                                        <td>${formatDate(r.date)}</td>
                                        <td>${formatCurrency(r.totalAmount)}</td>
                                        <td><span class="badge badge-gold">${r.paymentMethod.toUpperCase()}</span></td>
                                    </tr>`;
        }).join('')}
                            </tbody>
                        </table>
                    </div>
                ` : '<div class="empty-state"><div class="empty-icon">&#128200;</div><p>No transactions yet</p></div>'}
            </div>
        `;
    }

    // --- Global Actions (exposed to onclick handlers) ---
    window.PKL = {
        selectCourt(id) {
            State.booking.court = id;
            State.booking.date = null;
            State.booking.slots = [];
            var courtCfg = getCourtConfig(id);
            if (courtCfg && courtCfg.type === 'dual') {
                State.booking.sport = State.booking.sport || 'pickleball';
            } else if (courtCfg && courtCfg.type === 'table-tennis') {
                State.booking.sport = 'table-tennis';
            } else {
                State.booking.sport = 'pickleball';
            }
            renderBookingMain();
            renderBookingSidebar();
        },

        calNav(dir) {
            State.calendarMonth += dir;
            if (State.calendarMonth > 11) { State.calendarMonth = 0; State.calendarYear++; }
            if (State.calendarMonth < 0) { State.calendarMonth = 11; State.calendarYear--; }
            renderBookingMain();
        },

        selectDate(dateStr) {
            State.booking.date = dateStr;
            State.booking.slots = [];
            renderBookingMain();
            renderBookingSidebar();
        },

        toggleSlot(hour) {
            const idx = State.booking.slots.indexOf(hour);
            if (idx >= 0) State.booking.slots.splice(idx, 1);
            else State.booking.slots.push(hour);
            renderBookingMain();
            renderBookingSidebar();
        },

        resetBooking() {
            State.booking = { court: null, date: null, slots: [], sport: null };
        },

        proceedToCheckout() {
            if (!State.currentPlayer) {
                UI.toast('Please register or log in first', 'warning');
            }
            UI.showModal('Facility Risk Management and Liability',
                '<div style="max-height:60vh;overflow-y:auto;font-size:13px;line-height:1.6;color:var(--gray-700);">' +
                    '<h4 style="font-size:14px;font-weight:700;margin-bottom:12px;text-transform:uppercase;letter-spacing:0.5px;">Pickleball Court Rental Liability Waiver and Release of Claims</h4>' +
                    '<p style="margin-bottom:12px;">By completing your booking, submitting payment, or entering the court premises, you agree to the following terms:</p>' +
                    '<p style="margin-bottom:10px;"><strong>1. Facility Rental Only:</strong> You acknowledge that Kepler Insight School (“Management”) is strictly providing access to the court facilities on a venue-rental basis. Management does not provide supervision, instruction, or medical personnel on site.</p>' +
                    '<p style="margin-bottom:10px;"><strong>2. Assumption of Risk:</strong> Playing pickleball involves inherent risks, including but not limited to slip and falls, collisions, muscle strains, eye injuries, fractures, and other personal injuries. You voluntarily assume all risks, hazards, and dangers arising from or related to your use of the court and surrounding facilities.</p>' +
                    '<p style="margin-bottom:10px;"><strong>3. Release &amp; Hold Harmless:</strong> You agree that Kepler Insight School, its owners, staff, and representatives shall not be held liable for any personal injury, illness, loss, or property damage sustained while on the premises, regardless of how it occurs.</p>' +
                    '<p style="margin-bottom:10px;"><strong>4. Player Responsibility:</strong> Players are responsible for ensuring they are physically fit to play, wearing proper footwear, inspecting the court area before play, and bringing their own protective gear (e.g., eye protection).</p>' +
                    '<p style="margin-top:14px;font-style:italic;color:var(--gray-500);">By proceeding with your reservation, you acknowledge that you have read, understood, and voluntarily agreed to this waiver.</p>' +
                '</div>',
                '<button class="btn btn-primary" onclick="window.PKL.closeModal();location.hash=\'#checkout\';">I Agree &amp; Proceed</button>' +
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>'
            );
        },

        selectPayment(method, el) {
            document.querySelectorAll('.payment-method').forEach(m => m.classList.remove('selected'));
            el.classList.add('selected');
            document.getElementById('selectedPayment').value = method;

            // Cash is settled at the venue, so there is no receipt to send —
            // an ID stands in as proof so the slot can be held.
            var isCash = method === 'cash';
            var payBox = document.getElementById('payInfoBox');
            var cashBox = document.getElementById('cashInfoBox');
            var label = document.getElementById('uploadLabel');
            var hint = document.getElementById('uploadHint');

            if (payBox) payBox.classList.toggle('hidden', isCash);
            if (cashBox) cashBox.classList.toggle('hidden', !isCash);
            if (label) label.textContent = isCash ? 'Upload a Valid ID' : 'Upload Payment Receipt';
            if (hint) {
                hint.textContent = isCash
                    ? 'Any valid ID (school, company, government). Bring the same one to the venue.'
                    : 'A clear screenshot of your ' + (method === 'gcash' ? 'GCash' : 'MariBank') + ' payment.';
            }

            var payNumber = document.getElementById('payNumber');
            var payName = document.getElementById('payName');
            if (payNumber && payName && !isCash) {
                if (method === 'gcash') {
                    payNumber.textContent = '0931 203 2087';
                    payName.textContent = 'Don Melton C. (GCash)';
                } else {
                    payNumber.textContent = '10730210780';
                    payName.textContent = 'Don Melton Camaongay (MariBank)';
                }
            }
        },

        processPayment() {
            const name = document.getElementById('coName').value.trim();
            const phone = document.getElementById('coPhone').value.trim();
            const email = document.getElementById('coEmail').value.trim();

            if (!name || !phone || !email) {
                UI.toast('Please fill in your name, contact number, and email', 'error');
                return;
            }
            if (!/\S+@\S+\.\S+/.test(email)) {
                UI.toast('Please enter a valid email address', 'error');
                return;
            }

            State.bookingContact = { name, phone, email };

            const { court, date, slots } = State.booking;
            if (!court || !date || slots.length === 0) {
                UI.toast('Invalid booking', 'error');
                return;
            }

            if (date === todayStr()) {
                var currentHour = new Date().getHours();
                for (const h of slots) {
                    if (h < currentHour) {
                        UI.toast('One or more selected time slots have already passed', 'error');
                        return;
                    }
                }
            }

            for (const h of slots) {
                if (!Data.isSlotAvailable(court, date, h)) {
                    UI.toast(`Slot ${formatHour(h)} is no longer available`, 'error');
                    return;
                }
            }

            const paymentMethod = document.getElementById('selectedPayment').value;
            const receiptInput = document.getElementById('receiptUpload');
            if (!receiptInput || !receiptInput.files || receiptInput.files.length === 0) {
                UI.toast('Please upload your payment receipt', 'error');
                return;
            }
            var receiptFile = receiptInput.files[0];
            if (receiptFile.size > 10 * 1024 * 1024) {
                UI.toast('Receipt image must be under 10MB', 'error');
                return;
            }
            if (!receiptFile.type.startsWith('image/')) {
                UI.toast('Please upload an image file', 'error');
                return;
            }

            const slotData = slots.map(h => ({ hour: h, rate: getRate(h, court, State.booking.sport, date) }));
            const subtotal = slotData.reduce((s, sl) => s + sl.rate, 0);
            const disc = getDiscount(slots.length);
            const discAmt = Math.round(subtotal * disc);
            const total = subtotal - discAmt;

            UI.showProcessing('Preparing your receipt...');

            (async function () {
                try {
                    let receiptData;
                    try {
                        receiptData = await compressImage(receiptFile, 1400, 0.7);
                    } catch (compressErr) {
                        // Formats the browser cannot decode (some HEIC) fall back to
                        // the original, which only fits if it was small to begin with.
                        console.warn('Receipt compression failed, using original:', compressErr);
                        if (receiptFile.size > 3 * 1024 * 1024) {
                            UI.toast('Could not process that image. Try a screenshot or a smaller photo.', 'error');
                            return;
                        }
                        receiptData = await readAsDataUrl(receiptFile);
                    }

                    UI.showProcessing('Uploading receipt...');

                    // Prefer object storage; fall back to inline base64 so a
                    // storage outage cannot block a booking.
                    const receiptRef = (await uploadReceipt(receiptData)) || receiptData;

                    UI.showProcessing('Submitting booking...');

                    // Upserts on email: creates a new player or returns the existing one.
                    var player = await Data.addPlayer({
                        fullName: name, contactNumber: phone, email: email, emergencyContact: ''
                    });

                    const reservation = await Data.addReservation({
                        playerId: player.id,
                        courtId: court,
                        sport: State.booking.sport || 'pickleball',
                        date: date,
                        slots: slotData,
                        totalAmount: total,
                        paymentStatus: 'pending',
                        paymentMethod: paymentMethod,
                        receiptImage: receiptRef
                    });

                    sendBookingEmail('pending', reservation, name, email);

                    State.lastConfirmation = reservation;
                    State.lastConfirmation._playerName = name;
                    State.lastConfirmation._playerEmail = email;
                    State.booking = { court: null, date: null, slots: [], sport: null };
                    UI.toast('Booking submitted! Awaiting admin verification.', 'success');
                    location.hash = '#confirmation';
                } catch (err) {
                    UI.toast(
                        String(err && err.message).indexOf('429') >= 0
                            ? 'Too many bookings from this network. Please try again later.'
                            : 'Failed to submit booking. Please try again.',
                        'error'
                    );
                    console.error('Booking error:', err);
                } finally {
                    // Every exit path clears the overlay, including the early
                    // return when an image cannot be processed.
                    UI.hideProcessing();
                }
            })();
        },

        async requestLoginCode(inputId) {
            const emailEl = document.getElementById(inputId || 'dashLoginEmail');
            if (!emailEl) return;
            const email = emailEl.value.trim();
            if (!email || email.indexOf('@') < 0) {
                UI.toast('Please enter a valid email', 'error');
                return;
            }

            UI.showProcessing('Sending your code...');
            try {
                const resp = await fetch('/api/player-auth', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: email })
                });
                UI.hideProcessing();
                if (resp.status === 429) {
                    const body = await resp.json().catch(function() { return {}; });
                    UI.toast(body.error || 'Too many code requests. Please wait a few minutes.', 'error');
                    return;
                }
                if (!resp.ok) { UI.toast('Could not send code. Try again.', 'error'); return; }
                State.pendingLoginEmail = email;
                UI.toast('If that email has bookings, a code is on its way.', 'success');
                handleRoute();
            } catch (err) {
                UI.hideProcessing();
                UI.toast('Could not send code. Try again.', 'error');
            }
        },

        async verifyLoginCode() {
            const codeEl = document.getElementById('dashLoginCode');
            if (!codeEl) return;
            const code = codeEl.value.trim();
            if (!code) { UI.toast('Please enter the code', 'error'); return; }

            UI.showProcessing('Verifying...');
            try {
                const resp = await fetch('/api/player-auth', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: State.pendingLoginEmail, code: code })
                });
                const result = await resp.json();
                UI.hideProcessing();

                if (!resp.ok) {
                    UI.toast(result.error || 'Incorrect code', 'error');
                    return;
                }

                localStorage.setItem('pkl_playerToken', result.token);
                localStorage.setItem('pkl_currentPlayer', JSON.stringify(result.player));
                State.currentPlayer = result.player;
                State.pendingLoginEmail = null;
                UI.toast('Welcome back, ' + result.player.fullName, 'success');
                handleRoute();
            } catch (err) {
                UI.hideProcessing();
                UI.toast('Could not verify code. Try again.', 'error');
            }
        },

        cancelLogin() {
            State.pendingLoginEmail = null;
            handleRoute();
        },

        logout() {
            State.currentPlayer = null;
            State.pendingLoginEmail = null;
            localStorage.removeItem('pkl_currentPlayer');
            localStorage.removeItem('pkl_playerToken');
            UI.toast('Logged out successfully', 'info');
            handleRoute();
        },

        cancelBooking(id) {
            UI.showModal('Cancel Booking', '<p>Are you sure you want to cancel this reservation? This action cannot be undone.</p>',
                `<button class="btn btn-outline" onclick="window.PKL.closeModal()">Keep Booking</button>
                 <button class="btn btn-danger" onclick="window.PKL.confirmCancel('${id}')">Cancel Booking</button>`
            );
        },

        async confirmCancel(id) {
            try {
                await Data.cancelReservation(id);
                UI.closeModal();
                UI.toast('Booking cancelled', 'info');
                handleRoute();
            } catch (err) {
                UI.toast('Failed to cancel booking', 'error');
            }
        },

        closeModal() { UI.closeModal(); },

        // Strips to digits — for phone/account numbers only.
        copyText(text, msg) {
            navigator.clipboard.writeText(text.replace(/[^\d]/g, '')).then(function() {
                UI.toast(msg || 'Copied!', 'success');
            }).catch(function() {
                UI.toast('Could not copy', 'error');
            });
        },

        // Resending confirmations (admin). Sends outbound mail to real
        // customers, so both paths confirm first and report per-booking
        // failures rather than a blanket success.
        resendConfirmation(id) {
            var res = Data.getReservations().find(function (r) { return r.id === id; });
            if (!res) return;
            var player = Data.getPlayer(res.playerId);
            UI.showModal('Resend Confirmation?',
                '<p>Send the confirmation email for <strong>' + escapeHtml(res.confirmationCode) + '</strong>' +
                (player ? ' to <strong>' + escapeHtml(player.fullName) + '</strong>' : '') + '?</p>' +
                '<p class="text-muted" style="font-size:13px;">They will receive it again if they already have it.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-primary" onclick="window.PKL.confirmResend(\'' + id + '\')">Send</button>'
            );
        },

        async confirmResend(id) {
            UI.closeModal();
            var res = Data.getReservations().find(function (r) { return r.id === id; });
            if (!res) return;
            UI.showProcessing('Sending...');
            try {
                await sendBookingEmailAsync('confirmed', res);
                UI.toast('Confirmation sent', 'success');
            } catch (err) {
                UI.toast('Could not send: ' + (err && err.message ? err.message : 'unknown error'), 'error');
            } finally {
                UI.hideProcessing();
            }
        },

        bulkResendConfirmations() {
            var list = State.admin._resendQueue = currentFilteredPaidBookings();
            if (list.length === 0) return;
            var names = {};
            list.forEach(function (r) {
                var p = Data.getPlayer(r.playerId);
                if (p) names[p.id] = p.fullName;
            });
            var people = Object.keys(names).length;
            UI.showModal('Resend ' + list.length + ' Confirmation' + (list.length > 1 ? 's' : '') + '?',
                '<p>This emails <strong>' + list.length + ' booking' + (list.length > 1 ? 's' : '') +
                '</strong> across <strong>' + people + ' player' + (people > 1 ? 's' : '') + '</strong>.</p>' +
                '<p class="text-muted" style="font-size:13px;">Anyone who already received theirs will get a duplicate. This cannot be undone.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-primary" onclick="window.PKL.confirmBulkResend()">Send All</button>'
            );
        },

        async confirmBulkResend() {
            var list = (State.admin._resendQueue || []).slice();
            UI.closeModal();
            if (list.length === 0) return;
            var ok = 0, failed = 0;
            for (var i = 0; i < list.length; i++) {
                UI.showProcessing('Sending ' + (i + 1) + ' of ' + list.length + '...');
                try {
                    await sendBookingEmailAsync('confirmed', list[i]);
                    ok++;
                } catch (err) {
                    failed++;
                    console.error('Resend failed for', list[i].confirmationCode, err);
                }
            }
            UI.hideProcessing();
            State.admin._resendQueue = null;
            UI.toast(
                failed === 0
                    ? 'Sent ' + ok + ' confirmation' + (ok > 1 ? 's' : '')
                    : 'Sent ' + ok + ', failed ' + failed + ' (see console)',
                failed === 0 ? 'success' : 'warning'
            );
        },

        // Expenses (admin)
        async saveExpense() {
            function v(id) {
                var el = document.getElementById(id);
                return el ? el.value.trim() : '';
            }
            var data = {
                date: v('exDate'),
                category: v('exCategory'),
                item: v('exItem'),
                amount: v('exAmount'),
                note: v('exNote')
            };
            if (!data.date || !data.item) {
                UI.toast('Date and item are required', 'error');
                return;
            }
            if (data.amount === '' || Number(data.amount) < 0 || !isFinite(Number(data.amount))) {
                UI.toast('Enter a valid amount', 'error');
                return;
            }
            var editing = State.admin.editingExpense;
            try {
                if (editing) {
                    await Data.updateExpense(editing.id, data);
                    UI.toast('Expense updated', 'success');
                } else {
                    await Data.addExpense(data);
                    UI.toast('Expense recorded', 'success');
                }
                State.admin.editingExpense = null;
                var content = document.getElementById('adminTabContent');
                if (content) renderAdminExpenses(content);
            } catch (err) {
                UI.toast('Could not save expense', 'error');
                console.error('Expense save error:', err);
            }
        },

        editExpense(id) {
            State.admin.editingExpense = Data.getExpenses().find(function (x) { return x.id === id; }) || null;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
            window.scrollTo(0, 0);
        },

        cancelEditExpense() {
            State.admin.editingExpense = null;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
        },

        deleteExpense(id) {
            var x = Data.getExpenses().find(function (ex) { return ex.id === id; });
            UI.showModal('Delete Expense?',
                '<p>Delete <strong>' + escapeHtml(x ? x.item : '') + '</strong>' +
                (x ? ' (' + formatCurrency(x.amount) + ')' : '') + '? This cannot be undone.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-danger" onclick="window.PKL.confirmDeleteExpense(\'' + id + '\')">Delete</button>'
            );
        },

        async confirmDeleteExpense(id) {
            UI.closeModal();
            try {
                await Data.deleteExpense(id);
                UI.toast('Expense deleted', 'info');
            } catch (err) {
                UI.toast('Could not delete expense', 'error');
            }
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
        },

        expenseSearch(v) {
            State.admin.expenseFilter.q = v;
            State.admin.refocusExpenseSearch = true;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
        },

        expenseFilterCategory(v) {
            State.admin.expenseFilter.category = v;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
        },

        expenseFilterDate(which, v) {
            State.admin.expenseFilter[which] = v;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
        },

        clearExpenseFilters() {
            State.admin.expenseFilter = { q: '', category: 'all', from: '', to: '' };
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminExpenses(content);
        },

        // Open play (admin)
        _readOpenPlayForm() {
            function v(id) {
                var el = document.getElementById(id);
                return el ? el.value.trim() : '';
            }
            function chk(id) {
                var el = document.getElementById(id);
                return el ? el.checked : true;
            }
            return {
                title: v('opTitle'),
                eventDate: v('opDate'),
                startTime: v('opStart'),
                endTime: v('opEnd'),
                venue: v('opVenue'),
                address: v('opAddress'),
                maxPlayers: v('opPlayers'),
                courts: v('opCourts'),
                price: v('opPrice'),
                joinUrl: v('opJoinUrl'),
                paymentNumber: v('opPayNumber'),
                paymentName: v('opPayName'),
                details: v('opDetails'),
                active: chk('opActive'),
                showPopup: chk('opPopup')
            };
        },

        async saveOpenPlay() {
            var data = this._readOpenPlayForm();
            if (!data.title || !data.eventDate) {
                UI.toast('Title and date are required', 'error');
                return;
            }
            var editing = State.admin.editingOpenPlay;
            try {
                if (editing && editing.id) {
                    await Data.updateOpenPlay(editing.id, data);
                    UI.toast('Open play updated', 'success');
                } else {
                    await Data.addOpenPlay(data);
                    UI.toast('Open play created', 'success');
                }
                State.admin.editingOpenPlay = null;
                var content = document.getElementById('adminTabContent');
                if (content) renderAdminOpenPlay(content);
            } catch (err) {
                UI.toast('Could not save open play', 'error');
                console.error('Open play save error:', err);
            }
        },

        editOpenPlay(id) {
            State.admin.editingOpenPlay = Data.getOpenPlay().find(function (e) { return e.id === id; }) || null;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminOpenPlay(content);
            window.scrollTo(0, 0);
        },

        cancelEditOpenPlay() {
            State.admin.editingOpenPlay = null;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminOpenPlay(content);
        },

        async toggleOpenPlayActive(id) {
            var ev = Data.getOpenPlay().find(function (e) { return e.id === id; });
            if (!ev) return;
            try {
                await Data.updateOpenPlay(id, { active: !ev.active });
                var content = document.getElementById('adminTabContent');
                if (content) renderAdminOpenPlay(content);
            } catch (err) {
                UI.toast('Could not update', 'error');
            }
        },

        deleteOpenPlay(id) {
            var ev = Data.getOpenPlay().find(function (e) { return e.id === id; });
            UI.showModal('Delete Open Play?',
                '<p>Delete <strong>' + escapeHtml(ev ? ev.title : '') + '</strong>? This cannot be undone.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-danger" onclick="window.PKL.confirmDeleteOpenPlay(\'' + id + '\')">Delete</button>'
            );
        },

        async confirmDeleteOpenPlay(id) {
            UI.closeModal();
            try {
                await Data.deleteOpenPlay(id);
                UI.toast('Open play deleted', 'info');
            } catch (err) {
                UI.toast('Could not delete', 'error');
            }
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminOpenPlay(content);
        },

        // Copies verbatim. Codes like O737V would lose their letters above.
        copyPlain(text, msg) {
            navigator.clipboard.writeText(text).then(function() {
                UI.toast(msg || 'Copied!', 'success');
            }).catch(function() {
                UI.toast('Could not copy', 'error');
            });
        },

        // Admin
        adminLogout() {
            State.admin.loggedIn = false;
            sessionStorage.removeItem('pkl_adminToken');
            handleRoute();
        },

        adminTab(tab) {
            State.admin.activeTab = tab;
            const content = document.getElementById('adminTabContent');
            if (!content) return;
            document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.textContent.toLowerCase() === tab));
            if (tab === 'bookings') renderAdminBookings(content);
            else if (tab === 'schedule') renderAdminSchedule(content);
            else if (tab === 'overrides') renderAdminOverrides(content);
        else if (tab === 'openplay') renderAdminOpenPlay(content);
        else if (tab === 'expenses') renderAdminExpenses(content);
            else if (tab === 'players') renderAdminPlayers(content);
            else if (tab === 'reports') renderAdminReports(content);
        },

        adminSetDate(date) {
            State.admin.scheduleDate = date;
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminSchedule(content);
        },

        adminBookingSearch(v) {
            State.admin.bookingFilter.q = v;
            State.admin.refocusSearch = true;
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        adminBookingStatus(v) {
            State.admin.bookingFilter.status = v;
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        adminBookingDate(which, v) {
            State.admin.bookingFilter[which] = v;
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        adminClearFilters() {
            State.admin.bookingFilter = { q: '', status: 'all', from: '', to: '' };
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        togglePendingSelect(id, checked) {
            const sel = State.admin.selectedPending;
            const i = sel.indexOf(id);
            if (checked && i < 0) sel.push(id);
            else if (!checked && i >= 0) sel.splice(i, 1);
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        toggleAllPending(checked) {
            State.admin.selectedPending = checked
                ? Data.getReservations().filter(r => r.paymentStatus === 'pending').map(r => r.id)
                : [];
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        bulkApprove() {
            const ids = State.admin.selectedPending.slice();
            if (ids.length === 0) return;
            UI.showModal('Approve ' + ids.length + ' Booking' + (ids.length > 1 ? 's' : '') + '?',
                '<p>This marks ' + ids.length + ' booking' + (ids.length > 1 ? 's' : '') +
                ' as paid and emails a confirmation to each player. This cannot be undone.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-success" onclick="window.PKL.confirmBulkApprove()">Approve All</button>'
            );
        },

        async confirmBulkApprove() {
            const ids = State.admin.selectedPending.slice();
            UI.closeModal();
            UI.showProcessing('Approving ' + ids.length + ' booking(s)...');
            let ok = 0, failed = 0;
            for (const id of ids) {
                try {
                    await approveOne(id);
                    ok++;
                } catch (err) {
                    failed++;
                }
            }
            State.admin.selectedPending = [];
            UI.hideProcessing();
            if (failed === 0) {
                UI.toast('Approved ' + ok + ' booking(s)', 'success');
            } else {
                UI.toast('Approved ' + ok + ', failed ' + failed, 'warning');
            }
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        approveBooking(id) {
            const res = Data.getReservations().find(r => r.id === id);
            const player = res ? Data.getPlayer(res.playerId) : null;
            const who = player ? escapeHtml(player.fullName) : 'this player';
            UI.showModal('Approve Booking?',
                '<p>Approve <strong>' + (res ? res.confirmationCode : '') + '</strong> for <strong>' + who + '</strong>?</p>' +
                '<p class="text-muted" style="font-size:13px;">A confirmation email will be sent immediately. This cannot be undone.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-success" onclick="window.PKL.confirmApprove(\'' + id + '\')">Approve</button>'
            );
        },

        async confirmApprove(id) {
            UI.closeModal();
            try {
                await approveOne(id);
                UI.toast('Booking approved!', 'success');
            } catch (err) {
                UI.toast('Failed to approve booking', 'error');
            }
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        rejectBooking(id) {
            const res = Data.getReservations().find(r => r.id === id);
            const player = res ? Data.getPlayer(res.playerId) : null;
            const who = player ? escapeHtml(player.fullName) : 'this player';
            UI.showModal('Reject Booking?',
                '<p>Reject <strong>' + (res ? res.confirmationCode : '') + '</strong> for <strong>' + who + '</strong>?</p>' +
                '<p class="text-muted" style="font-size:13px;">A rejection email will be sent immediately. This cannot be undone.</p>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-danger" onclick="window.PKL.confirmReject(\'' + id + '\')">Reject</button>'
            );
        },

        async confirmReject(id) {
            UI.closeModal();
            try {
                await Data.updateReservationStatus(id, 'rejected');
                var res = Data.getReservations().find(function(r) { return r.id === id; });
                if (res) {
                    var player = Data.getPlayer(res.playerId);
                    if (player) {
                        sendBookingEmail('rejected', res, player.fullName, player.email);
                    }
                }
                UI.toast('Booking rejected', 'info');
            } catch (err) {
                UI.toast('Failed to reject booking', 'error');
            }
            const content = document.getElementById('adminTabContent');
            if (content) renderAdminBookings(content);
        },

        async deleteBooking(id) {
            if (!confirm('Are you sure you want to delete this booking? This cannot be undone.')) return;
            try {
                await Data.deleteReservation(id);
                UI.toast('Booking deleted', 'info');
                var content = document.getElementById('adminTabContent');
                if (content) renderAdminBookings(content);
            } catch (err) {
                UI.toast('Failed to delete booking', 'error');
            }
        },

        async viewReceipt(id) {
            const res = Data.getReservations().find(r => r.id === id);
            if (!res) return;
            const player = Data.getPlayer(res.playerId);
            const ss = [...res.slots].sort((a, b) => a.hour - b.hour);
            const statusBadge = res.paymentStatus === 'paid' ? '<span class="badge badge-success">Approved</span>'
                : res.paymentStatus === 'pending' ? '<span class="badge badge-warning">Pending</span>'
                : '<span class="badge badge-danger">Rejected</span>';
            var receiptHtml = '<p class="text-muted text-center" style="margin-top:12px;">Loading receipt...</p>';
            UI.showModal('Booking Details', `
                <div class="summary-row"><span class="label">Confirmation</span><span class="value"><code>${res.confirmationCode}</code></span></div>
                <div class="summary-row"><span class="label">Player</span><span class="value">${player ? escapeHtml(player.fullName) : 'Unknown'}</span></div>
                <div class="summary-row"><span class="label">Email</span><span class="value">${player ? escapeHtml(player.email) : 'N/A'}</span></div>
                <div class="summary-row"><span class="label">Facility</span><span class="value">${getCourtName(res.courtId)}${res.sport && res.sport !== 'pickleball' ? ' (' + formatSport(res.sport) + ')' : ''}</span></div>
                <div class="summary-row"><span class="label">Date</span><span class="value">${formatDate(res.date)}</span></div>
                <div class="summary-row"><span class="label">Time</span><span class="value">${formatHour(ss[0].hour)} – ${formatHour(ss[ss.length - 1].hour + 1)}</span></div>
                <div class="summary-row"><span class="label">Amount</span><span class="value">${formatCurrency(res.totalAmount)}</span></div>
                <div class="summary-row"><span class="label">Payment</span><span class="value">${res.paymentMethod.toUpperCase()}</span></div>
                <div class="summary-row"><span class="label">Status</span><span class="value">${statusBadge}</span></div>
                <h4 style="margin-top:16px; font-size:14px; font-weight:700;">Payment Receipt</h4>
                <div id="receiptContainer">${receiptHtml}</div>
            `, res.paymentStatus === 'pending'
                ? `<button class="btn btn-success" onclick="window.PKL.approveBooking('${res.id}'); window.PKL.closeModal();">Approve</button>
                   <button class="btn btn-danger" onclick="window.PKL.rejectBooking('${res.id}'); window.PKL.closeModal();">Reject</button>
                   <button class="btn btn-primary" onclick="window.PKL.closeModal();window.PKL.adminEditBooking('${res.id}')">Edit</button>
                   <button class="btn btn-outline" onclick="window.PKL.closeModal()">Close</button>`
                : `<button class="btn btn-primary" onclick="window.PKL.closeModal();window.PKL.adminEditBooking('${res.id}')">Edit</button>
                   <button class="btn btn-outline" onclick="window.PKL.closeModal()">Close</button>`
            );
            try {
                var full = await Data._api('reservations?id=' + id);
                var container = document.getElementById('receiptContainer');
                var ref = full && full.receiptImage;
                var src = null;

                if (ref && ref.indexOf('storage:') === 0) {
                    // Private bucket: exchange the path for a short-lived signed URL.
                    var signed = await Data._api('receipt-view', 'POST', { path: ref.slice(8) });
                    src = signed && signed.url;
                } else if (ref && ref.indexOf('data:image/') === 0) {
                    src = ref; // legacy inline receipts
                }

                if (container && src) {
                    container.innerHTML = '<div style="margin-top:12px; text-align:center;"><img src="' + escapeAttr(src) + '" style="max-width:100%; max-height:400px; border-radius:8px; border:1px solid var(--gray-200);" alt="Payment Receipt"></div>';
                } else if (container) {
                    container.innerHTML = '<p class="text-muted text-center" style="margin-top:12px;">No receipt uploaded</p>';
                }
            } catch (err) {
                var container = document.getElementById('receiptContainer');
                if (container) container.innerHTML = '<p class="text-muted text-center" style="margin-top:12px;">Could not load receipt</p>';
            }
        },

        adminViewBooking(id) {
            const res = Data.getReservations().find(r => r.id === id);
            if (!res) return;
            const player = Data.getPlayer(res.playerId);
            const ss = [...res.slots].sort((a, b) => a.hour - b.hour);
            UI.showModal('Booking Details', `
                <div class="summary-row"><span class="label">Confirmation</span><span class="value"><code>${res.confirmationCode}</code></span></div>
                <div class="summary-row"><span class="label">Player</span><span class="value">${player ? escapeHtml(player.fullName) : 'Unknown'}</span></div>
                <div class="summary-row"><span class="label">Facility</span><span class="value">${getCourtName(res.courtId)}${res.sport && res.sport !== 'pickleball' ? ' (' + formatSport(res.sport) + ')' : ''}</span></div>
                <div class="summary-row"><span class="label">Date</span><span class="value">${formatDate(res.date)}</span></div>
                <div class="summary-row"><span class="label">Time</span><span class="value">${formatHour(ss[0].hour)} – ${formatHour(ss[ss.length - 1].hour + 1)}</span></div>
                <div class="summary-row"><span class="label">Amount</span><span class="value">${formatCurrency(res.totalAmount)}</span></div>
                <div class="summary-row"><span class="label">Payment</span><span class="value">${res.paymentMethod.toUpperCase()}</span></div>
                <div class="summary-row"><span class="label">Status</span><span class="value"><span class="badge ${res.paymentStatus === 'paid' ? 'badge-success' : res.paymentStatus === 'pending' ? 'badge-warning' : 'badge-danger'}">${res.paymentStatus === 'paid' ? 'Approved' : res.paymentStatus === 'pending' ? 'Pending' : res.paymentStatus}</span></span></div>
            `, `<button class="btn btn-primary" onclick="window.PKL.closeModal();window.PKL.adminEditBooking('${res.id}')">Edit</button>
                <button class="btn btn-outline" onclick="window.PKL.closeModal()">Close</button>`);
        },

        adminEditBooking(id) {
            var res = Data.getReservations().find(function(r) { return r.id === id; });
            if (!res) return;
            var player = Data.getPlayer(res.playerId);
            var editDate = res.date;
            var editCourtId = res.courtId;
            var editSport = res.sport || 'pickleball';
            var editSlots = res.slots.map(function(s) { return s.hour; });

            function renderEditModal() {
                var hours = getAvailableHours(editDate);
                var courtOptions = CONFIG.courts.map(function(c) {
                    var sel = c.id === editCourtId ? ' selected' : '';
                    return '<option value="' + c.id + '"' + sel + '>' + c.name + ' (' + c.label + ')</option>';
                }).join('');
                var courtCfg = getCourtConfig(editCourtId);
                var sportHtml = '';
                if (courtCfg && courtCfg.type === 'dual') {
                    sportHtml = '<div class="summary-row"><span class="label">Sport</span><span class="value">' +
                        '<select id="editSport" class="form-control" style="width:auto;display:inline-block;" onchange="window.PKL._editSport=this.value">' +
                            '<option value="pickleball"' + (editSport === 'pickleball' ? ' selected' : '') + '>Pickleball</option>' +
                            '<option value="badminton"' + (editSport === 'badminton' ? ' selected' : '') + '>Badminton</option>' +
                        '</select></span></div>';
                }
                var slotsHtml = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px;margin-top:8px;">';
                hours.forEach(function(h) {
                    var otherBooked = Data.getReservationsByCourtAndDate(editCourtId, editDate).some(function(r) {
                        return r.id !== id && r.slots.some(function(s) { return s.hour === h; });
                    });
                    var blocked = Data.isSlotBlocked(editCourtId, editDate, h);
                    var selected = editSlots.indexOf(h) >= 0;
                    if (blocked || otherBooked) {
                        slotsHtml += '<div style="padding:8px;border-radius:8px;text-align:center;font-size:13px;background:var(--gray-100);color:var(--gray-400);">' + formatHour(h) + ' ' + (blocked ? 'Blocked' : 'Taken') + '</div>';
                    } else {
                        var bg = selected ? 'var(--crimson)' : 'var(--gray-50)';
                        var color = selected ? '#fff' : 'var(--gray-700)';
                        slotsHtml += '<div style="padding:8px;border-radius:8px;text-align:center;font-size:13px;cursor:pointer;font-weight:' + (selected ? '600' : '400') + ';background:' + bg + ';color:' + color + ';border:1px solid ' + (selected ? 'var(--crimson)' : 'var(--gray-200)') + ';" onclick="window.PKL._toggleEditSlot(' + h + ')">' + formatHour(h) + '</div>';
                    }
                });
                slotsHtml += '</div>';

                var total = editSlots.length * getRate(editSlots[0] || hours[0], editCourtId, editSport, editDate);
                UI.showModal('Edit Booking', `
                    <div class="summary-row"><span class="label">Player</span><span class="value">${player ? escapeHtml(player.fullName) : 'Unknown'}</span></div>
                    <div class="summary-row"><span class="label">Date</span><span class="value">
                        <input type="date" id="editDate" class="form-control" style="width:auto;display:inline-block;" value="${editDate}" onchange="window.PKL._editDateChange(this.value)">
                    </span></div>
                    <div class="summary-row"><span class="label">Court</span><span class="value">
                        <select id="editCourt" class="form-control" style="width:auto;display:inline-block;" onchange="window.PKL._editCourtChange(parseInt(this.value))">
                            ${courtOptions}
                        </select>
                    </span></div>
                    ${sportHtml}
                    <h4 style="margin-top:16px;font-size:14px;font-weight:700;">Time Slots</h4>
                    <p style="font-size:12px;color:var(--gray-500);margin-bottom:8px;">Tap to select/deselect slots</p>
                    ${slotsHtml}
                    <div style="margin-top:16px;padding:12px;background:var(--gray-50);border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
                        <span style="font-weight:600;">Total: ${formatCurrency(total)}</span>
                        <span style="font-size:13px;color:var(--gray-500);">${editSlots.length} slot${editSlots.length !== 1 ? 's' : ''}</span>
                    </div>
                `, `<button class="btn btn-primary" onclick="window.PKL._saveEditBooking('${id}')">Save Changes</button>
                    <button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>`);
            }

            window.PKL._editDate = editDate;
            window.PKL._editCourtId = editCourtId;
            window.PKL._editSport = editSport;
            window.PKL._editSlots = editSlots;
            window.PKL._editResId = id;

            window.PKL._toggleEditSlot = function(h) {
                var idx = editSlots.indexOf(h);
                if (idx >= 0) editSlots.splice(idx, 1);
                else editSlots.push(h);
                window.PKL._editSlots = editSlots;
                renderEditModal();
            };
            window.PKL._editDateChange = function(val) {
                editDate = val;
                editSlots = [];
                window.PKL._editDate = val;
                window.PKL._editSlots = editSlots;
                renderEditModal();
            };
            window.PKL._editCourtChange = function(val) {
                editCourtId = val;
                editSlots = [];
                var cfg = getCourtConfig(val);
                if (cfg && cfg.type === 'dual') editSport = 'pickleball';
                else if (cfg && cfg.type === 'table-tennis') editSport = 'table-tennis';
                else editSport = 'pickleball';
                window.PKL._editCourtId = val;
                window.PKL._editSport = editSport;
                window.PKL._editSlots = editSlots;
                renderEditModal();
            };

            renderEditModal();
        },

        async _saveEditBooking(id) {
            var slots = (window.PKL._editSlots || []);
            if (slots.length === 0) {
                UI.toast('Please select at least one time slot', 'error');
                return;
            }
            var date = window.PKL._editDate;
            var courtId = window.PKL._editCourtId;
            var sport = window.PKL._editSport;
            var formattedSlots = slots.map(function(h) { return { hour: h, rate: getRate(h, courtId, sport, date) }; });
            var totalAmount = 0;
            formattedSlots.forEach(function(s) { totalAmount += s.rate; });
            try {
                await Data.updateReservation(id, {
                    date: date,
                    courtId: courtId,
                    sport: sport,
                    slots: formattedSlots,
                    totalAmount: totalAmount
                });
                UI.closeModal();
                UI.toast('Booking updated successfully', 'success');
                var content = document.getElementById('adminTabContent');
                if (content) {
                    if (State.admin.activeTab === 'schedule') renderAdminSchedule(content);
                    else renderAdminBookings(content);
                }
            } catch (err) {
                UI.toast('Failed to update booking: ' + err.message, 'error');
            }
        },

        async addOverride() {
            var courtCheckboxes = document.querySelectorAll('#overrideCourts input:checked');
            var courtIds = Array.from(courtCheckboxes).map(function(c) { return parseInt(c.value); });
            var dateStart = document.getElementById('overrideDateStart').value;
            var dateEnd = document.getElementById('overrideDateEnd').value;
            var hourCheckboxes = document.querySelectorAll('#overrideHours input:checked');
            var hours = Array.from(hourCheckboxes).map(function(c) { return parseInt(c.value); });
            var reason = document.getElementById('overrideReason').value.trim();
            var cashEl = document.getElementById('overrideCash');
            var cashAmount = cashEl && cashEl.value.trim() !== '' ? Number(cashEl.value) : 0;

            if (courtIds.length === 0) { UI.toast('Please select at least one court', 'error'); return; }
            if (!dateStart || !dateEnd) { UI.toast('Please select a date range', 'error'); return; }
            if (dateEnd < dateStart) { UI.toast('End date must be on or after start date', 'error'); return; }
            if (hours.length === 0) { UI.toast('Please select at least one hour', 'error'); return; }
            if (!reason) { UI.toast('Please enter a reason', 'error'); return; }
            if (!isFinite(cashAmount) || cashAmount < 0) { UI.toast('Enter a valid cash amount', 'error'); return; }

            var dates = [];
            var d = new Date(dateStart + 'T00:00:00');
            var end = new Date(dateEnd + 'T00:00:00');
            while (d <= end) {
                dates.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
                d.setDate(d.getDate() + 1);
            }

            var count = 0;
            var skipped = 0;
            try {
                for (var ci = 0; ci < courtIds.length; ci++) {
                    for (var di = 0; di < dates.length; di++) {
                        for (var hi = 0; hi < hours.length; hi++) {
                            if (Data.isSlotBlocked(courtIds[ci], dates[di], hours[hi])) {
                                skipped++;
                                continue;
                            }
                            await Data.addOverride({ courtId: courtIds[ci], date: dates[di], hour: hours[hi], reason: reason, cashAmount: cashAmount });
                            count++;
                        }
                    }
                }
                var msg = count + ' slot' + (count !== 1 ? 's' : '') + ' blocked';
                if (cashAmount > 0) msg += ' — ' + formatCurrency(cashAmount * count) + ' cash recorded';
                if (skipped > 0) msg += ' (' + skipped + ' already blocked, skipped)';
                UI.toast(msg, 'success');
                const content = document.getElementById('adminTabContent');
                if (content) renderAdminOverrides(content);
            } catch (err) {
                UI.toast('Failed to block slots', 'error');
            }
        },

        async removeOverride(id) {
            try {
                await Data.removeOverride(id);
                UI.toast('Override removed', 'info');
                const content = document.getElementById('adminTabContent');
                if (content) renderAdminOverrides(content);
            } catch (err) {
                UI.toast('Failed to remove override', 'error');
            }
        },

        async deleteSelectedOverrides() {
            var checked = document.querySelectorAll('.override-check:checked');
            if (checked.length === 0) { UI.toast('No overrides selected', 'warning'); return; }
            if (!confirm('Delete ' + checked.length + ' selected override(s)?')) return;
            try {
                for (var i = 0; i < checked.length; i++) {
                    await Data.removeOverride(checked[i].value);
                }
                UI.toast(checked.length + ' override(s) deleted', 'info');
                var content = document.getElementById('adminTabContent');
                if (content) renderAdminOverrides(content);
            } catch (err) {
                UI.toast('Failed to delete overrides', 'error');
            }
        },

        editOverride(id) {
            var o = Data.getOverrides().find(function(ov) { return ov.id === id; });
            if (!o) return;
            UI.showModal('Edit Override',
                '<p class="text-muted" style="font-size:13px;">' + getCourtName(o.courtId) + ' &bull; ' +
                    formatDate(o.date) + ' &bull; ' + formatHour(o.hour) + ' – ' + formatHour(o.hour + 1) + '</p>' +
                '<div class="form-group mt-2"><label class="required">Reason</label>' +
                    '<input type="text" class="form-control" id="editOverrideReason" value="' + escapeAttr(o.reason) + '"></div>' +
                '<div class="form-group"><label>Cash collected</label>' +
                    '<input type="number" class="form-control" id="editOverrideCash" value="' + (o.cashAmount || 0) + '" min="0" step="0.01">' +
                    '<small class="text-muted" style="font-size:12px;">Counts as revenue in Reports.</small></div>',
                '<button class="btn btn-outline" onclick="window.PKL.closeModal()">Cancel</button>' +
                '<button class="btn btn-primary" onclick="window.PKL.saveOverrideEdit(\'' + id + '\')">Save</button>'
            );
        },

        async saveOverrideEdit(id) {
            var o = Data.getOverrides().find(function(ov) { return ov.id === id; });
            if (!o) return;
            var reasonEl = document.getElementById('editOverrideReason');
            var cashEl = document.getElementById('editOverrideCash');
            var reason = reasonEl ? reasonEl.value.trim() : '';
            var cash = cashEl && cashEl.value.trim() !== '' ? Number(cashEl.value) : 0;
            if (!reason) { UI.toast('Reason is required', 'error'); return; }
            if (!isFinite(cash) || cash < 0) { UI.toast('Enter a valid cash amount', 'error'); return; }
            UI.closeModal();
            try {
                await Data._api('overrides', 'PATCH', { id: id, reason: reason, cashAmount: cash });
                o.reason = reason;
                o.cashAmount = cash;
                UI.toast('Override updated', 'success');
            } catch (err) {
                UI.toast('Failed to update override', 'error');
            }
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminOverrides(content);
        },

        overrideSearchDate(v) {
            State.admin.overrideDate = v;
            var content = document.getElementById('adminTabContent');
            if (content) renderAdminOverrides(content);
        },

        updateOverrideCashPreview() {
            var el = document.getElementById('overrideCash');
            var preview = document.getElementById('overrideCashPreview');
            if (!el || !preview) return;
            var amount = el.value.trim() === '' ? 0 : Number(el.value);
            var courts = document.querySelectorAll('#overrideCourts input:checked').length;
            var hours = document.querySelectorAll('#overrideHours input:checked').length;
            var start = document.getElementById('overrideDateStart');
            var end = document.getElementById('overrideDateEnd');
            var days = 1;
            if (start && end && start.value && end.value && end.value >= start.value) {
                days = Math.round((new Date(end.value + 'T00:00:00') - new Date(start.value + 'T00:00:00')) / 86400000) + 1;
            }
            var slots = courts * hours * days;
            if (!amount || amount <= 0 || slots === 0) {
                preview.textContent = 'Leave blank for a plain block. Any amount entered counts as revenue in Reports.';
                return;
            }
            preview.textContent = formatCurrency(amount) + ' x ' + slots + ' slot' + (slots !== 1 ? 's' : '') +
                ' = ' + formatCurrency(amount * slots) + ' total';
        },

        filterPlayers(query) {
            const rows = document.querySelectorAll('#playersTable tbody tr');
            const q = query.toLowerCase();
            rows.forEach(row => {
                const text = row.textContent.toLowerCase();
                row.style.display = text.includes(q) ? '' : 'none';
            });
        },

        weekNav(dir) {
            State.weekOffset += dir;
            if (State.weekOffset < 0) State.weekOffset = 0;
            handleRoute();
        },

        selectSport(sport) {
            State.booking.sport = sport;
            State.booking.slots = [];
            var content = document.getElementById('homeTabContent');
            if (content) renderBookTab(content);
        },

        viewPhoto(src) {
            UI.showModal('Photo', '<div style="text-align:center;"><img src="' + src + '" style="max-width:100%;max-height:80vh;border-radius:8px;" alt="Court photo"></div>');
        },

        homeTab(tab) {
            State.homeTab = tab;
            if (tab === 'book') State.bookingDate = State.bookingDate || todayStr();
            handleRoute();
        },

        gridSelectSlot(courtId, hour, sport) {
            var dateStr = State.bookingDate || todayStr();
            if (dateStr === todayStr() && hour < new Date().getHours()) {
                UI.toast('This time slot has already passed', 'error');
                return;
            }
            var courtCfg = getCourtConfig(courtId);
            if (sport === 'dual' && courtCfg && courtCfg.type === 'dual') {
                if (State.booking.court === courtId && State.booking.date === dateStr && State.booking.sport) {
                    sport = State.booking.sport;
                } else {
                    UI.showModal('Select Sport',
                        '<div style="display:flex;gap:12px;">' +
                            '<button class="btn btn-primary" style="flex:1;" onclick="window.PKL.closeModal();window.PKL.gridSelectSlot(' + courtId + ',' + hour + ',\'pickleball\')">Pickleball</button>' +
                            '<button class="btn btn-primary" style="flex:1;" onclick="window.PKL.closeModal();window.PKL.gridSelectSlot(' + courtId + ',' + hour + ',\'badminton\')">Badminton</button>' +
                        '</div>'
                    );
                    return;
                }
            }
            if (State.booking.court !== courtId || State.booking.date !== dateStr || State.booking.sport !== sport) {
                State.booking.court = courtId;
                State.booking.date = dateStr;
                State.booking.slots = [hour];
                State.booking.sport = sport;
            } else {
                var idx = State.booking.slots.indexOf(hour);
                if (idx >= 0) {
                    State.booking.slots.splice(idx, 1);
                    if (State.booking.slots.length === 0) {
                        State.booking.court = null;
                        State.booking.date = null;
                        State.booking.sport = null;
                    }
                } else {
                    State.booking.slots.push(hour);
                }
            }
            var content = document.getElementById('homeTabContent');
            if (content) renderBookTab(content);
        },

        bookingDateNav(dir) {
            var d = new Date(State.bookingDate + 'T00:00:00');
            d.setDate(d.getDate() + dir);
            var today = new Date();
            today.setHours(0, 0, 0, 0);
            if (d < today) return;
            State.bookingDate = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            State.booking.slots = [];
            State.booking.court = null;
            State.booking.date = null;
            State.booking.sport = null;
            var content = document.getElementById('homeTabContent');
            if (content) renderBookTab(content);
        },

        bookingDateReset() {
            State.bookingDate = todayStr();
            State.booking.slots = [];
            State.booking.court = null;
            State.booking.date = null;
            State.booking.sport = null;
            var content = document.getElementById('homeTabContent');
            if (content) renderBookTab(content);
        }
    };

    // --- Initialize ---
    document.addEventListener('DOMContentLoaded', async function () {
        // Mobile nav toggle
        var navToggle = document.getElementById('navToggle');
        function toggleNav(e) {
            e.preventDefault();
            document.getElementById('navLinks').classList.toggle('open');
        }
        navToggle.addEventListener('click', toggleNav);
        navToggle.addEventListener('touchend', toggleNav);

        // Load data from database
        await Data.init();

        // Route handling
        window.addEventListener('hashchange', handleRoute);
        handleRoute();

        // After the first render so it overlays a drawn page, and only on the
        // home page — it should not interrupt checkout or the admin panel.
        var landing = (location.hash.slice(1) || 'home').split('/')[0];
        if (landing === 'home' || landing === 'book') {
            maybeShowOpenPlayPopup();
        }

        // Auto-refresh every 30 seconds for multi-device sync (data only, no re-render)
        setInterval(function() {
            Data.refresh();
        }, 30000);
    });
})();
