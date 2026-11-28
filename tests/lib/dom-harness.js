/**
 * MedicaPharmacy - Lightweight Headless DOM & Browser Runtime Harness for Node.js
 * Loads real js/*.js modules in index.html dependency order with isolated storage,
 * fetch mock, virtual DOM, AudioContext spy, and timer cleanup.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

const SCRIPT_ORDER = [
    'js/vietqr.js',
    'js/sample-data.js',
    'js/store.js',
    'js/auth.js',
    'js/export-excel.js',
    'js/barcode-printer.js',
    'js/searchable-select.js',
    'js/vouchers.js',
    'js/inventory.js',
    'js/pos.js',
    'js/orders.js',
    'js/customers.js',
    'js/reports.js',
    'js/audit-log.js',
    'js/app.js'
];

// Cache file sources in memory for fast sandbox creation across 60+ tests
const _scriptCache = new Map();
function readProjectFile(relPath) {
    if (!_scriptCache.has(relPath)) {
        const abs = path.join(ROOT_DIR, relPath);
        _scriptCache.set(relPath, fs.readFileSync(abs, 'utf8'));
    }
    return _scriptCache.get(relPath);
}

function createStorageMock(quotaBytes = 5 * 1024 * 1024) {
    const store = new Map();
    const calcUsedBytes = () => {
        let bytes = 0;
        for (const [k, v] of store.entries()) {
            bytes += (k.length + v.length) * 2;
        }
        return bytes;
    };
    return {
        get length() { return store.size; },
        key(i) { return Array.from(store.keys())[i] ?? null; },
        getItem(k) { return store.has(String(k)) ? store.get(String(k)) : null; },
        setItem(k, v) {
            const ks = String(k);
            const vs = String(v);
            const prevLen = store.has(ks) ? (ks.length + store.get(ks).length) * 2 : 0;
            const nextTotal = calcUsedBytes() - prevLen + (ks.length + vs.length) * 2;
            if (quotaBytes && nextTotal > quotaBytes) {
                const err = new Error('QuotaExceededError: localStorage quota exceeded');
                err.name = 'QuotaExceededError';
                throw err;
            }
            store.set(ks, vs);
        },
        removeItem(k) { store.delete(String(k)); },
        clear() { store.clear(); },
        _raw: store
    };
}

class MockClassList {
    constructor(el) {
        this._el = el;
        this._set = new Set();
    }
    _syncFromString(str) {
        this._set = new Set(String(str || '').trim().split(/\s+/).filter(Boolean));
    }
    _toString() {
        return Array.from(this._set).join(' ');
    }
    add(...cls) { cls.forEach(c => c && this._set.add(String(c))); }
    remove(...cls) { cls.forEach(c => this._set.delete(String(c))); }
    contains(c) { return this._set.has(String(c)); }
    toggle(c, force) {
        if (force === true) { this._set.add(c); return true; }
        if (force === false) { this._set.delete(c); return false; }
        if (this._set.has(c)) { this._set.delete(c); return false; }
        this._set.add(c);
        return true;
    }
}

class MockElement {
    constructor(tagName = 'div', id = '', doc = null) {
        this.tagName = String(tagName || 'div').toUpperCase();
        this._id = id ? String(id) : '';
        this._doc = doc;
        this._innerHTML = '';
        this._textContent = '';
        this._value = '';
        this.checked = false;
        this.disabled = false;
        this.readOnly = false;
        this.hidden = false;
        this.selectedIndex = 0;
        this.options = [];
        this.children = [];
        this.childNodes = this.children;
        this.parentNode = null;
        this.parentElement = null;
        this.dataset = {};
        this.attributes = {};
        this.style = {};
        this.listeners = new Map();
        this.classList = new MockClassList(this);
        this.href = '';
        this.download = '';
        this.src = '';
        this.contentWindow = {
            document: {
                open() {},
                write() {},
                close() {}
            },
            focus() {},
            print() {}
        };
    }

    get id() { return this._id; }
    set id(val) {
        this._id = String(val || '');
        if (this._doc && this._id) this._doc._byId.set(this._id, this);
    }

    get className() { return this.classList._toString(); }
    set className(val) { this.classList._syncFromString(val); }

    get value() { return this._value; }
    set value(v) { this._value = v === undefined || v === null ? '' : String(v); }

    get innerHTML() { return this._innerHTML; }
    set innerHTML(val) {
        this._innerHTML = String(val ?? '');
        this._textContent = this._innerHTML.replace(/<[^>]+>/g, '');
        if (this.tagName === 'SELECT') {
            this.options = [];
            const re = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
            let m;
            while ((m = re.exec(this._innerHTML)) !== null) {
                const attrs = m[1] || '';
                const text = m[2] || '';
                const valMatch = attrs.match(/value\s*=\s*"([^"]*)"|value\s*=\s*'([^']*)'/i);
                const opt = new MockElement('option', '', this._doc);
                opt.value = valMatch ? (valMatch[1] ?? valMatch[2] ?? '') : text;
                opt.text = text.replace(/<[^>]+>/g, '');
                opt.textContent = opt.text;
                this.options.push(opt);
            }
        }
    }

    get textContent() { return this._textContent; }
    set textContent(val) {
        this._textContent = String(val ?? '');
        this._innerHTML = this._textContent
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }
    get innerText() { return this._textContent; }
    set innerText(val) { this.textContent = val; }
    get outerHTML() {
        const tag = this.tagName.toLowerCase();
        return `<${tag}>${this._innerHTML}</${tag}>`;
    }

    appendChild(child) {
        if (!child) return child;
        child.parentNode = this;
        child.parentElement = this;
        this.children.push(child);
        if (this._doc && child.id) this._doc._byId.set(child.id, child);
        return child;
    }

    insertBefore(newNode, refNode) {
        if (!newNode) return newNode;
        newNode.parentNode = this;
        newNode.parentElement = this;
        const idx = refNode ? this.children.indexOf(refNode) : -1;
        if (idx >= 0) this.children.splice(idx, 0, newNode);
        else this.children.push(newNode);
        if (this._doc && newNode.id) this._doc._byId.set(newNode.id, newNode);
        return newNode;
    }

    get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return (idx >= 0 && idx + 1 < this.parentNode.children.length) ? this.parentNode.children[idx + 1] : null;
    }

    get firstChild() { return this.children[0] || null; }

    contains(node) {
        if (node === this) return true;
        return this.children.some(c => c === node || (c.contains && c.contains(node)));
    }

    removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        return child;
    }

    remove() {
        if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
            this.parentNode.removeChild(this);
        }
    }

    insertAdjacentElement(pos, el) {
        if (this.parentNode) this.parentNode.appendChild(el);
        return el;
    }

    setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') this.id = v;
        if (k === 'class') this.className = v;
        if (k.startsWith('data-')) {
            const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
            this.dataset[camel] = String(v);
        }
    }
    getAttribute(k) { return this.attributes[k] ?? null; }
    removeAttribute(k) { delete this.attributes[k]; }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
        if (!this.listeners.has(type)) return;
        this.listeners.set(type, this.listeners.get(type).filter(f => f !== fn));
    }
    dispatchEvent(evt) {
        const type = typeof evt === 'string' ? evt : evt.type;
        const eObj = typeof evt === 'string' ? { type, target: this } : { target: this, ...evt };
        eObj.preventDefault = eObj.preventDefault || (() => {});
        eObj.stopPropagation = eObj.stopPropagation || (() => {});
        (this.listeners.get(type) || []).forEach(fn => fn.call(this, eObj));
        return true;
    }

    click() {
        if (typeof this.onclick === 'function') this.onclick({ target: this, preventDefault() {} });
        this.dispatchEvent('click');
    }
    focus() {}
    select() {}
    blur() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 30, right: 200, width: 200, height: 30 }; }
    closest(selector) {
        if (!selector) return null;
        const cls = selector.startsWith('.') ? selector.slice(1) : null;
        if (cls && this.classList.contains(cls)) return this;
        if (selector.startsWith('#') && this.id === selector.slice(1)) return this;
        return this.parentElement ? this.parentElement.closest(selector) : null;
    }
    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }
    querySelectorAll(selector) {
        const res = [];
        const walk = (node) => {
            for (const c of (node.children || [])) {
                if (matchesSimpleSelector(c, selector)) res.push(c);
                walk(c);
            }
        };
        walk(this);
        return res;
    }
}

function matchesSimpleSelector(el, selector) {
    if (!el || !selector) return false;
    const s = selector.trim();
    if (s.startsWith('#')) return el.id === s.slice(1);
    if (s.startsWith('.')) return el.classList && el.classList.contains(s.slice(1).split('.')[0]);
    if (s.includes('[data-')) return true;
    return el.tagName === s.toUpperCase();
}

function createDocumentMock(autoCreateOnGetById = true) {
    const byId = new Map();
    const docListeners = new Map();
    const doc = {
        readyState: 'complete',
        _byId: byId,
        _autoCreate: autoCreateOnGetById,
        _cookieStr: '',
        body: null,
        head: null,
        documentElement: null,
        get cookie() { return this._cookieStr; },
        set cookie(val) {
            const pair = String(val || '').split(';')[0];
            const eqIdx = pair.indexOf('=');
            if (eqIdx === -1) return;
            const name = pair.slice(0, eqIdx).trim();
            const v = pair.slice(eqIdx + 1);
            const parts = this._cookieStr ? this._cookieStr.split('; ').filter(Boolean) : [];
            const filtered = parts.filter(p => !p.startsWith(name + '='));
            if (!String(val).includes('1970')) {
                filtered.push(`${name}=${v}`);
            }
            this._cookieStr = filtered.join('; ');
        },
        createElement(tag) {
            return new MockElement(tag, '', doc);
        },
        createElementNS(ns, tag) {
            return new MockElement(tag, '', doc);
        },
        createTextNode(text) {
            const el = new MockElement('#text', '', doc);
            el.textContent = text;
            return el;
        },
        getElementById(id) {
            if (!id) return null;
            if (byId.has(id)) return byId.get(id);
            if (this._autoCreate) {
                const el = new MockElement('div', id, doc);
                if (id.startsWith('section-')) {
                    el.classList.add('app-tab-section');
                }
                byId.set(id, el);
                return el;
            }
            return null;
        },
        ensureElement(id, tag = 'div') {
            if (!byId.has(id)) {
                const el = new MockElement(tag, id, doc);
                byId.set(id, el);
            }
            return byId.get(id);
        },
        querySelector(sel) {
            if (sel && sel.startsWith('#') && !sel.includes(' ')) {
                return this.getElementById(sel.slice(1));
            }
            return null;
        },
        querySelectorAll(sel) {
            const res = [];
            if (!sel) return res;
            for (const el of byId.values()) {
                if (matchesSimpleSelector(el, sel)) res.push(el);
            }
            return res;
        },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            if (!docListeners.has(type)) return;
            docListeners.set(type, docListeners.get(type).filter(f => f !== fn));
        },
        dispatchEvent(evt) {
            const type = typeof evt === 'string' ? evt : evt.type;
            const eObj = typeof evt === 'string' ? { type } : evt;
            (docListeners.get(type) || []).forEach(fn => fn(eObj));
            return true;
        },
        execCommand() { return true; }
    };
    doc.body = new MockElement('body', '__body__', doc);
    doc.head = new MockElement('head', '__head__', doc);
    doc.documentElement = new MockElement('html', '__html__', doc);
    return doc;
}

/**
 * Create a completely isolated browser sandbox and load specified JS modules.
 */
function createSandbox(options = {}) {
    const {
        serverMode = false,
        initialServerDb = null,
        fetchHandler = null,
        quotaBytes = 5 * 1024 * 1024,
        loadScripts = SCRIPT_ORDER,
        autoCreateDom = true
    } = options;

    const localStorage = createStorageMock(quotaBytes);
    const sessionStorage = createStorageMock(quotaBytes);
    const document = createDocumentMock(autoCreateDom);
    const windowListeners = new Map();
    const intervals = new Set();
    const timeouts = new Set();

    const spies = {
        alerts: [],
        confirms: [],
        confirmResult: true,
        prompts: [],
        promptResult: null,
        openedWindows: [],
        audioContextsCreated: 0,
        audioContextsClosed: 0,
        audioContextInstances: [],
        blobUrlsCreated: [],
        blobUrlsRevoked: [],
        fetchCalls: [],
        timeline: [],
        reloaded: false,
        printCount: 0
    };

    let serverState = initialServerDb ? JSON.parse(JSON.stringify(initialServerDb)) : {
        settings: { pharmacyName: 'Nhà Thuốc Test GPP', printFormat: 'k80' },
        medicines: [],
        suppliers: [],
        customers: [],
        settingsHistory: [],
        auditLog: [],
        orders: [],
        stockInOrders: [],
        vouchers: [],
        purchaseReturns: [],
        version: 1,
        lastUpdated: new Date().toISOString()
    };

    const defaultFetch = async (url, init = {}) => {
        spies.fetchCalls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
        spies.timeline.push({ type: 'fetch', method: init.method || 'GET', url });
        if (fetchHandler) {
            return fetchHandler(url, init, serverState);
        }
        if (url === '/api/database/status') {
            return {
                ok: true,
                status: 200,
                async json() {
                    return { status: 'online', version: serverState.version || 1, lastUpdated: serverState.lastUpdated };
                }
            };
        }
        if (url === '/api/database' && (!init.method || init.method === 'GET')) {
            return {
                ok: true,
                status: 200,
                async json() { return JSON.parse(JSON.stringify(serverState)); }
            };
        }
        if (url === '/api/database' && init.method === 'POST') {
            const parsed = JSON.parse(init.body || '{}');
            serverState = { ...parsed, version: (serverState.version || 1) + 1, lastUpdated: new Date().toISOString() };
            return {
                ok: true,
                status: 200,
                async json() { return { ok: true, version: serverState.version }; }
            };
        }
        return { ok: false, status: 404, async json() { return { error: 'not_found' }; } };
    };

    class MockAudioContext {
        constructor() {
            spies.audioContextsCreated++;
            spies.audioContextInstances.push(this);
            this.state = 'running';
            this.currentTime = 0;
        }
        createOscillator() {
            return { type: '', frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} };
        }
        createGain() {
            return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
        }
        close() {
            this.state = 'closed';
            spies.audioContextsClosed++;
        }
    }

    class MockBlob {
        constructor(parts = [], opts = {}) {
            this.parts = parts;
            this.type = opts.type || '';
            this.content = parts.map(p => String(p)).join('');
            this.size = Buffer.byteLength(this.content, 'utf8');
        }
    }

    let blobCounter = 0;
    const MockURL = {
        createObjectURL(blob) {
            const u = `blob:mock/${++blobCounter}`;
            spies.blobUrlsCreated.push({ url: u, blob });
            return u;
        },
        revokeObjectURL(u) {
            spies.blobUrlsRevoked.push(u);
        }
    };

    const sandbox = {
        console,
        Math, Date, JSON, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, RangeError,
        Set, Map, Promise, Uint8Array, TextEncoder, TextDecoder, parseInt, parseFloat, isNaN, isFinite,
        encodeURIComponent, decodeURIComponent, encodeURI, decodeURI,
        localStorage,
        sessionStorage,
        document,
        location: {
            protocol: serverMode ? 'http:' : 'file:',
            hostname: serverMode ? 'localhost' : '',
            href: serverMode ? 'http://localhost/' : 'file:///index.html',
            reload() { spies.reloaded = true; spies.timeline.push({ type: 'reload' }); }
        },
        FileReader: class {
            constructor() {
                this.result = null;
                this.onload = null;
                this.onerror = null;
            }
            readAsText(file) {
                const text = typeof file === 'string'
                    ? file
                    : (file && typeof file._content === 'string'
                        ? file._content
                        : (file && typeof file.content === 'string' ? file.content : ''));
                this.result = text;
                if (typeof this.onload === 'function') {
                    this.onload({ target: { result: text } });
                }
            }
        },
        navigator: {
            sendBeacon: null,
            userAgent: 'MedicaTestHarness/1.0'
        },
        performance: { now: () => Date.now() },
        MockElement,
        HTMLElement: MockElement,
        HTMLSelectElement: MockElement,
        HTMLInputElement: MockElement,
        Element: MockElement,
        Event: class { constructor(type) { this.type = type; } preventDefault() {} stopPropagation() {} },
        KeyboardEvent: class { constructor(type, opts = {}) { this.type = type; Object.assign(this, opts); } preventDefault() {} stopPropagation() {} },
        AudioContext: MockAudioContext,
        webkitAudioContext: MockAudioContext,
        Blob: MockBlob,
        URL: MockURL,
        MutationObserver: class { observe() {} disconnect() {} },
        Chart: class {
            constructor() {}
            destroy() {}
            update() {}
        },
        QRCode: function(el, opts) {
            this.el = el;
            this.opts = opts;
            if (el) el.innerHTML = `<canvas data-qr="${opts && opts.text ? opts.text : ''}"></canvas>`;
        },
        JsBarcode: function(el, text) {
            if (el) el.innerHTML = `<rect data-barcode="${text}"></rect>`;
        },
        lucide: { createIcons() {} },
        fetch: defaultFetch,
        alert: (msg) => { spies.alerts.push(String(msg)); },
        confirm: (msg) => { spies.confirms.push(String(msg)); return spies.confirmResult; },
        prompt: (msg, def) => { spies.prompts.push({ msg: String(msg), def }); return spies.promptResult; },
        open: (url = '') => {
            let written = '';
            const win = {
                url,
                closed: false,
                document: {
                    open() {},
                    write(html) { written += String(html); },
                    close() {},
                    get _written() { return written; }
                },
                focus() {},
                print() { spies.printCount++; },
                close() { this.closed = true; }
            };
            spies.openedWindows.push(win);
            return win;
        },
        print: () => { spies.printCount++; },
        addEventListener: (type, fn) => {
            if (!windowListeners.has(type)) windowListeners.set(type, []);
            windowListeners.get(type).push(fn);
        },
        removeEventListener: (type, fn) => {
            if (!windowListeners.has(type)) return;
            windowListeners.set(type, windowListeners.get(type).filter(f => f !== fn));
        },
        dispatchEvent: (evt) => {
            const type = typeof evt === 'string' ? evt : evt.type;
            const eObj = typeof evt === 'string' ? { type, returnValue: undefined, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } } : evt;
            (windowListeners.get(type) || []).forEach(fn => fn(eObj));
            return eObj;
        },
        setTimeout: (fn, ms, ...args) => {
            const id = setTimeout(() => { timeouts.delete(id); fn(...args); }, ms);
            timeouts.add(id);
            return id;
        },
        clearTimeout: (id) => { timeouts.delete(id); clearTimeout(id); },
        setInterval: (fn, ms, ...args) => {
            const id = setInterval(fn, ms, ...args);
            intervals.add(id);
            return id;
        },
        clearInterval: (id) => { intervals.delete(id); clearInterval(id); }
    };

    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;

    const ctx = vm.createContext(sandbox);

    for (const rel of loadScripts) {
        const code = readProjectFile(rel);
        vm.runInContext(code, ctx, { filename: rel });
    }

    return {
        window: ctx,
        document,
        localStorage,
        sessionStorage,
        spies,
        getServerState: () => serverState,
        setServerState: (next) => { serverState = next; },
        getListeners: (type) => windowListeners.get(type) || [],
        dispose: () => {
            for (const id of intervals) clearInterval(id);
            for (const id of timeouts) clearTimeout(id);
            intervals.clear();
            timeouts.clear();
        }
    };
}

module.exports = {
    ROOT_DIR,
    SCRIPT_ORDER,
    readProjectFile,
    createSandbox
};
