/**
 * MedicaPharmacy - Comprehensive Full Release Test Suite
 * Covers:
 *   Suite A: Static HTML, DOM Wiring & Code Hygiene
 *   Suite B: Store Sync, PENDING_QUEUE, Shrink Guard & Cache
 *   Suite C: POS Fast Consecutive Checkout, Math, Unit Pricing & AudioContext
 *   Suite D: Orders, Partial/Full/Aggregate Returns & Cancellations
 *   Suite E: Inventory, Stock-In Edit, Purchase Returns (THN/PTH) & Disposal (PXH)
 *   Suite F: Reports (Monthly, Daily, Yearly, P&L), Vouchers & Customers
 *   Suite G: Security (XSS, Auth, CSV Formula Injection), VietQR UTF-8, Barcode Templates, SearchableSelect & Backup
 */

const assert = require('assert');
const { SCRIPT_ORDER, readProjectFile, createSandbox } = require('../lib/dom-harness');

function getReleaseFullSuites() {
    let activeSandboxes = [];

    function bootSandbox(opts = {}) {
        const sb = createSandbox(opts);
        activeSandboxes.push(sb);
        return sb;
    }

    function disposeSandboxes() {
        for (const sb of activeSandboxes) {
            try { sb.dispose(); } catch (_) {}
        }
        activeSandboxes = [];
    }

    function seedMedicines(sb, meds) {
        const { Store, localStorage } = sb.window;
        Store._cachedMedicines = meds;
        localStorage.setItem('medica_medicines_v1', JSON.stringify(meds));
        Store._rebuildMedicineMap(meds);
        Store.ready = true;
    }

    function makeBaseMed(overrides = {}) {
        return {
            id: 'SP_TEST_01',
            name: 'Panadol Test',
            barcode: '893000000001',
            activeIngredient: 'Paracetamol 500mg',
            category: 'Giảm đau',
            packUnit: 'Hộp',
            packRatio: 10,
            subUnit: 'Vỉ',
            subRatio: 5,
            baseUnit: 'Viên',
            costPrice: 100000,
            priceBox: 150000,
            priceSub: 80000,
            priceBase: 18000,
            stockUnits: 100,
            minStock: 10,
            batchNo: 'LOT01',
            expiryDate: '2028-12-31',
            ...overrides
        };
    }

    function makeServerDb(overrides = {}) {
        return {
            settings: {
                pharmacyName: 'Nhà Thuốc Test GPP',
                printFormat: 'k80',
                vouchersMigrated: true,
                customerStatsMigrated: true,
                ...(overrides.settings || {})
            },
            medicines: overrides.medicines || [makeBaseMed()],
            suppliers: overrides.suppliers || [{ id: 'NCC001', name: 'NCC Dược Test', phone: '0901112223' }],
            customers: overrides.customers || [{ id: 'KH0001', name: 'Nguyễn Văn Test', phone: '0909000111', points: 10, totalSpent: 500000, ordersCount: 1 }],
            settingsHistory: [],
            auditLog: [],
            orders: overrides.orders || [],
            stockInOrders: overrides.stockInOrders || [],
            vouchers: overrides.vouchers || [],
            purchaseReturns: overrides.purchaseReturns || [],
            version: overrides.version || 100,
            lastUpdated: new Date().toISOString()
        };
    }

    return {
        afterEach: disposeSandboxes,
        teardown: disposeSandboxes,
        suites: [
            // =========================================================================
            // SUITE A: STATIC HTML, DOM WIRING & CODE HYGIENE
            // =========================================================================
            {
                name: 'Suite A: Static HTML, DOM Wiring & Code Hygiene',
                tests: [
                    {
                        id: 'RT-01',
                        name: 'index.html nạp đúng thứ tự 15 file script theo dependency graph',
                        fn: () => {
                            const html = readProjectFile('index.html');
                            let lastIdx = -1;
                            for (const rel of SCRIPT_ORDER) {
                                const idx = html.indexOf(`src="${rel}`);
                                assert.ok(idx > lastIdx, `Script ${rel} bị thiếu hoặc sai thứ tự trong index.html`);
                                lastIdx = idx;
                            }
                        }
                    },
                    {
                        id: 'RT-02',
                        name: 'index.html chứa các phần tử quan trọng (#modal-receipt-preview, #receipt-sync-badge, #modal-auth-login)',
                        fn: () => {
                            const html = readProjectFile('index.html');
                            assert.ok(html.includes('id="modal-receipt-preview"'), 'Thiếu #modal-receipt-preview');
                            assert.ok(html.includes('id="receipt-sync-badge"'), 'Thiếu #receipt-sync-badge');
                            assert.ok(html.includes('id="modal-auth-login"'), 'Thiếu #modal-auth-login');
                        }
                    },
                    {
                        id: 'RT-02B',
                        name: 'bringModalToFront() không hạ z-index của #modal-auth-login xuống thấp hơn các modal z-[130]',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { document } = sb.window;
                            assert.strictEqual(typeof sb.window.bringModalToFront, 'function', 'Thiếu hàm bringModalToFront trên window');
                            const authModal = document.ensureElement('modal-auth-login', 'div');
                            authModal.className = 'hidden fixed inset-0 z-[9999]';
                            sb.window.bringModalToFront(authModal);
                            const z = parseInt(authModal.style.zIndex || '9999', 10);
                            assert.ok(z > 130, `#modal-auth-login bị hạ zIndex xuống ${z}, có thể bị modal z-[130] che mất`);
                        }
                    },
                    {
                        id: 'RT-03',
                        name: 'index.html #modal-disposal-detail số cột <th> khớp với số cột <td> trên từng <tr> (nhiều dòng & rỗng)',
                        fn: () => {
                            const html = readProjectFile('index.html');
                            const m = html.match(/id="modal-disposal-detail"[\s\S]*?<thead\b[^>]*>([\s\S]*?)<\/thead>/);
                            assert.ok(m, 'Không tìm thấy thead của #modal-disposal-detail');
                            const thCount = (m[1].match(/<th\b/g) || []).length;

                            const sb = bootSandbox({ serverMode: false });
                            const { Store, InventoryModule, document } = sb.window;
                            Store.ready = true;
                            const rec2 = {
                                id: 'PXH261125-001',
                                type: 'disposal',
                                createdAt: '2026-11-25T10:00:00+07:00',
                                items: [
                                    { medicineId: 'SP01', medicineName: 'Test 1', batchNo: 'B1', expiryDate: '2026-10-01', unit: 'Hộp', quantity: 1, costPrice: 10000, lineTotal: 10000 },
                                    { medicineId: 'SP02', medicineName: 'Test 2', batchNo: 'B2', expiryDate: '2026-11-01', unit: 'Hộp', quantity: 2, costPrice: 20000, lineTotal: 40000 }
                                ],
                                refundTotal: 50000,
                                reason: 'Hết hạn'
                            };
                            const recEmpty = {
                                id: 'PXH261125-002',
                                type: 'disposal',
                                createdAt: '2026-11-25T11:00:00+07:00',
                                items: [],
                                refundTotal: 0,
                                reason: 'Trống'
                            };
                            Store.savePurchaseReturns([rec2, recEmpty]);

                            InventoryModule.openDisposalDetailModal(rec2.id);
                            const tbody = document.getElementById('disposal-detail-items-tbody');
                            const trMatches = tbody.innerHTML.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
                            assert.strictEqual(trMatches.length, 2, `Phải render đúng 2 hàng <tr>, thực tế: ${trMatches.length}`);
                            trMatches.forEach((tr, idx) => {
                                const tdCount = (tr.match(/<td\b/gi) || []).length;
                                assert.strictEqual(tdCount, thCount, `Hàng ${idx + 1} có ${tdCount} <td> nhưng header có ${thCount} <th>`);
                            });

                            InventoryModule.openDisposalDetailModal(recEmpty.id);
                            assert.strictEqual(document.getElementById('disposal-detail-id').innerText, recEmpty.id, 'Phải cập nhật mã phiếu rỗng trên modal');
                            const emptyTrs = tbody.innerHTML.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
                            if (emptyTrs.length > 0) {
                                emptyTrs.forEach((tr, idx) => {
                                    const hasColspan = new RegExp(`colspan\\s*=\\s*["']?${thCount}["']?`, 'i').test(tr);
                                    const tdCount = (tr.match(/<td\b/gi) || []).length;
                                    assert.ok(hasColspan || tdCount === thCount, `Hàng rỗng ${idx + 1} sai cấu trúc cột (${tdCount} vs ${thCount})`);
                                });
                            } else {
                                assert.strictEqual(tbody.innerHTML.trim(), '', 'Phiếu rỗng không có <tr> thì innerHTML tbody phải rỗng');
                            }
                        }
                    },
                    {
                        id: 'RT-04',
                        name: 'audit-log.js nút phân trang không bị trùng 2 thuộc tính class="..." trên cùng <button>',
                        fn: () => {
                            const code = readProjectFile('js/audit-log.js');
                            const dupClassMatches = code.match(/<button[^>]*\bclass\s*=[^>]*\bclass\s*=/gi);
                            assert.strictEqual(dupClassMatches, null, 'Phát hiện button bị trùng 2 thuộc tính class');
                        }
                    },
                    {
                        id: 'RT-05',
                        name: 'barcode-printer.js iframe in tem không bị khóa style="display:none" khi in',
                        fn: () => {
                            const html = readProjectFile('index.html');
                            const m = html.match(/<iframe[^>]*id="barcode-print-iframe"[^>]*>/i);
                            assert.ok(m, 'Thiếu #barcode-print-iframe trong index.html');
                            const js = readProjectFile('js/barcode-printer.js');
                            const hasDisplayNone = /display\s*:\s*none/i.test(m[0]) && !/iframe\.style\.display\s*=/.test(js);
                            assert.strictEqual(hasDisplayNone, false, '#barcode-print-iframe đang có display:none và không được reset trước khi in');
                        }
                    }
                ]
            },

            // =========================================================================
            // SUITE B: STORE SYNC, PENDING_QUEUE, SHRINK GUARD & CACHE
            // =========================================================================
            {
                name: 'Suite B: Store Sync, PENDING_QUEUE, Shrink Guard & Cache',
                tests: [
                    {
                        id: 'RT-06',
                        name: 'getPurchaseReturns() bảo toàn toàn bộ dữ liệu khi vượt quá 100 bản ghi (không bị safeSet cắt mất)',
                        fn: async () => {
                            const returns150 = Array.from({ length: 150 }, (_, i) => ({
                                id: `PTH261125-${String(i + 1).padStart(3, '0')}`,
                                type: 'general_return',
                                createdAt: '2026-11-25T10:00:00+07:00',
                                items: [],
                                refundTotal: 1000
                            }));
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ purchaseReturns: returns150 }) });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            const loaded = Store.getPurchaseReturns();
                            assert.strictEqual(loaded.length, 150, `Kỳ vọng giữ đủ 150 bản ghi purchaseReturns nhưng chỉ còn ${loaded.length}`);
                            const fullDb = Store.getCurrentFullDatabase();
                            assert.strictEqual(fullDb.purchaseReturns.length, 150, 'getCurrentFullDatabase() phải giữ đủ 150 purchaseReturns');
                        }
                    },
                    {
                        id: 'RT-07',
                        name: 'returnOrderItems() dọn sạch order_return khỏi PENDING_QUEUE sau khi upload và KHÔNG cộng tồn 2 lần khi sync lại',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_RET_01', stockUnits: 50 });
                            const order = {
                                id: 'HD261125-001',
                                createdAt: '2026-11-25T09:00:00+07:00',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_RET_01', medicineName: 'Panadol Test', unit: 'Viên', quantity: 10, price: 2000, costPrice: 1000 }],
                                subTotal: 20000,
                                totalAmount: 20000,
                                returns: [],
                                totalRefunded: 0
                            };
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ medicines: [med], orders: [order] }) });
                            const { Store } = sb.window;
                            await Store.initPromise;

                            const retRes = Store.returnOrderItems(
                                'HD261125-001',
                                [{ medicineId: 'SP_RET_01', medicineName: 'Panadol Test', unit: 'Viên', quantity: 4, price: 2000 }],
                                'Đổi thuốc',
                                'cash'
                            );
                            assert.ok(retRes && retRes.returnRecord, 'returnOrderItems phải trả về kết quả hợp lệ');
                            assert.strictEqual(Store.getMedicineById('SP_RET_01').stockUnits, 54, 'Tồn kho sau khi trả 4 viên phải là 54');

                            const persisted = await Store.persistImmediately();
                            assert.strictEqual(persisted, true, 'persistImmediately phải thành công');
                            assert.strictEqual(
                                Store._getPendingQueue().filter(q => q.type === 'order_return').length,
                                0,
                                'PENDING_QUEUE phải xóa order_return sau khi đã upload lên server'
                            );

                            await Store.syncWithServer();
                            assert.strictEqual(
                                Store.getMedicineById('SP_RET_01').stockUnits,
                                54,
                                'Tồn kho sau syncWithServer không được cộng thêm lần 2 (vẫn phải là 54)'
                            );
                        }
                    },
                    {
                        id: 'RT-08A',
                        name: '_findAbnormalShrink() phát hiện sụt giảm bất thường ở purchaseReturns',
                        fn: async () => {
                            const prs = Array.from({ length: 40 }, (_, i) => ({ id: `PTH-${i}` }));
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ purchaseReturns: prs }) });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            const abnormal = Store._findAbnormalShrink({
                                medicines: sb.getServerState().medicines,
                                suppliers: sb.getServerState().suppliers,
                                orders: [],
                                vouchers: [],
                                customers: sb.getServerState().customers,
                                stockInOrders: [],
                                purchaseReturns: []
                            });
                            assert.ok(abnormal && abnormal.field === 'purchaseReturns' && abnormal.known === 40 && abnormal.incoming === 0, 'Phải trả về { field: "purchaseReturns", known: 40, incoming: 0 } khi purchaseReturns bị sụt từ 40 về 0');
                            const okSmallDrop = Store._findAbnormalShrink({
                                medicines: sb.getServerState().medicines,
                                suppliers: sb.getServerState().suppliers,
                                orders: [],
                                vouchers: [],
                                customers: sb.getServerState().customers,
                                stockInOrders: [],
                                purchaseReturns: prs.slice(0, 39)
                            });
                            assert.strictEqual(okSmallDrop, null, 'Giảm nhỏ 40 -> 39 không được kích hoạt shrink guard');
                        }
                    },
                    {
                        id: 'RT-08B',
                        name: '_findAbnormalShrink() phát hiện sụt giảm bất thường ở suppliers',
                        fn: async () => {
                            const sups = Array.from({ length: 40 }, (_, i) => ({ id: `NCC-${i}`, name: `NCC ${i}` }));
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ suppliers: sups }) });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            const abnormal = Store._findAbnormalShrink({
                                medicines: sb.getServerState().medicines,
                                suppliers: [],
                                orders: [],
                                vouchers: [],
                                customers: sb.getServerState().customers,
                                stockInOrders: [],
                                purchaseReturns: []
                            });
                            assert.ok(abnormal && abnormal.field === 'suppliers' && abnormal.known === 40 && abnormal.incoming === 0, 'Phải trả về { field: "suppliers", known: 40, incoming: 0 } khi suppliers bị sụt từ 40 về 0');
                            const okSmallDrop = Store._findAbnormalShrink({
                                medicines: sb.getServerState().medicines,
                                suppliers: sups.slice(0, 39),
                                orders: [],
                                vouchers: [],
                                customers: sb.getServerState().customers,
                                stockInOrders: [],
                                purchaseReturns: []
                            });
                            assert.strictEqual(okSmallDrop, null, 'Giảm nhỏ 40 -> 39 ở suppliers không được kích hoạt shrink guard');
                        }
                    },
                    {
                        id: 'RT-09',
                        name: 'Đơn đã hủy cục bộ (cancelOrder) không bị syncWithServer() hồi sinh thành chưa hủy khi gặp 409',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_CANC', stockUnits: 80 });
                            const ord = {
                                id: 'HD261125-005',
                                createdAt: '2026-11-25T10:00:00+07:00',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_CANC', medicineName: 'Panadol', unit: 'Viên', quantity: 10, price: 2000 }],
                                totalAmount: 20000,
                                isCancelled: false
                            };
                            const db = makeServerDb({ medicines: [med], orders: [ord] });
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: db,
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database' && init.method === 'POST') {
                                        return { ok: false, status: 409, async json() { return { error: 'version_conflict' }; } };
                                    }
                                    if (url === '/api/database') {
                                        return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                    }
                                    return { ok: true, status: 200, async json() { return { version: srv.version }; } };
                                }
                            });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            Store.cancelOrder('HD261125-005', 'Khách hủy');
                            await Store.persistImmediately();
                            const after = Store.getOrders().find(o => o.id === 'HD261125-005');
                            assert.strictEqual(after.isCancelled, true, 'Đơn đã hủy cục bộ không được tự động bỏ hủy khi gặp HTTP 409');
                        }
                    },
                    {
                        id: 'RT-10A',
                        name: 'backgroundCheckServerSync() từ chối ghi đè nếu server trả về medicines rỗng []',
                        fn: async () => {
                            let returnEmptyMeds = false;
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ version: 10 }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database/status') {
                                        return { ok: true, status: 200, async json() { return { version: srv.version + 1, lastUpdated: new Date().toISOString() }; } };
                                    }
                                    if (url === '/api/database') {
                                        const payload = JSON.parse(JSON.stringify(srv));
                                        if (returnEmptyMeds) payload.medicines = [];
                                        return { ok: true, status: 200, async json() { return payload; } };
                                    }
                                    return { ok: true, status: 200, async json() { return {}; } };
                                }
                            });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            returnEmptyMeds = true;
                            await Store.backgroundCheckServerSync();
                            assert.strictEqual(Store.getMedicines().length, 1, 'Không được chấp nhận payload medicines: [] từ server');
                        }
                    },
                    {
                        id: 'RT-10B',
                        name: 'backgroundCheckServerSync() chống chạy song song khi có 2 lệnh gọi đồng thời',
                        fn: async () => {
                            let releaseStatusFetch;
                            const statusGate = new Promise(r => { releaseStatusFetch = r; });
                            let dbGetCount = 0;
                            let trackAfterInit = false;
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ version: 10 }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database/status') {
                                        await statusGate;
                                        return { ok: true, status: 200, async json() { return { version: srv.version + 1, lastUpdated: new Date().toISOString() }; } };
                                    }
                                    if (url === '/api/database' && (!init.method || init.method === 'GET')) {
                                        if (trackAfterInit) dbGetCount++;
                                        return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                    }
                                    return { ok: true, status: 200, async json() { return {}; } };
                                }
                            });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            trackAfterInit = true;
                            const p1 = Store.backgroundCheckServerSync();
                            const p2 = Store.backgroundCheckServerSync();
                            releaseStatusFetch();
                            await Promise.all([p1, p2]);
                            assert.strictEqual(dbGetCount, 1, `2 lần gọi backgroundCheckServerSync() song song chỉ được tải /api/database 1 lần, thực tế: ${dbGetCount}`);
                        }
                    },
                    {
                        id: 'RT-11A',
                        name: 'clearAllData() xóa luôn in-memory _cached* (getMedicines/getOrders trả về [])',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            Store.loadInitialSampleData();
                            Store.ready = true;
                            assert.ok(Store.getMedicines().length > 0);
                            Store.clearAllData();
                            assert.strictEqual(Store.getMedicines().length, 0, 'Sau clearAllData(), getMedicines() phải trả về []');
                            assert.strictEqual(Store.getOrders().length, 0, 'Sau clearAllData(), getOrders() phải trả về []');
                        }
                    },
                    {
                        id: 'RT-11B',
                        name: 'resetToSampleData() cập nhật đồng bộ in-memory _cached* về đúng dữ liệu mẫu',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            Store.loadInitialSampleData();
                            Store.ready = true;
                            Store.saveMedicine(makeBaseMed({ id: 'SP_EXTRA_CUSTOM' }));
                            assert.ok(Store.getMedicineById('SP_EXTRA_CUSTOM'));
                            Store.resetToSampleData();
                            assert.strictEqual(Store.getMedicineById('SP_EXTRA_CUSTOM'), null, 'Sau resetToSampleData(), thuốc tự thêm trong _cachedMedicines phải bị xóa');
                        }
                    }
                ]
            },

            // =========================================================================
            // SUITE C: POS CHECKOUT, CONSECUTIVE FAST SALES & CART MATH
            // =========================================================================
            {
                name: 'Suite C: POS Checkout, Bán Nối Tiếp Nhanh & Tính Tiền',
                tests: [
                    {
                        id: 'RT-12',
                        name: 'Bán đơn A (lưu server chậm), quét ngay thuốc đơn B -> KHÔNG ĐƯỢC tự hủy đơn A',
                        fn: async () => {
                            let releaseOrderASave;
                            const saveOrderAPromise = new Promise(r => { releaseOrderASave = r; });
                            let postCount = 0;

                            const med1 = makeBaseMed({ id: 'SP_A', name: 'Thuốc A', stockUnits: 50, priceBox: 100000, priceBase: 10000 });
                            const med2 = makeBaseMed({ id: 'SP_B', name: 'Thuốc B', stockUnits: 50, priceBox: 50000, priceBase: 5000 });
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ medicines: [med1, med2] }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database' && init.method === 'POST') {
                                        postCount++;
                                        if (postCount === 1) await saveOrderAPromise;
                                        const body = JSON.parse(init.body);
                                        srv.orders = body.orders;
                                        srv.medicines = body.medicines;
                                        srv.vouchers = body.vouchers;
                                        srv.version++;
                                        return { ok: true, status: 200, async json() { return { ok: true, version: srv.version }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, POSModule } = sb.window;
                            await Store.initPromise;

                            POSModule.addToCart('SP_A', 'Hộp');
                            POSModule.selectPaymentMethod('transfer');
                            await POSModule.checkout(true);

                            const orderA = Store.getOrders()[0];
                            assert.ok(orderA && !orderA.isCancelled, 'Đơn A vừa tạo phải active');

                            POSModule.addToCart('SP_B', 'Hộp');
                            const orderAAfterScanB = Store.getOrders().find(o => o.id === orderA.id);
                            assert.strictEqual(
                                Boolean(orderAAfterScanB.isCancelled),
                                false,
                                'BUG NGHIÊM TRỌ: Quét thuốc cho khách B trong lúc đơn A đang lưu ngầm đã tự động hủy đơn A!'
                            );

                            POSModule.selectPaymentMethod('cash');
                            await POSModule.checkout(true);
                            releaseOrderASave();
                            await new Promise(r => setTimeout(r, 30));

                            const activeOrders = Store.getOrders().filter(o => !o.isCancelled);
                            assert.strictEqual(activeOrders.length, 2, 'Cả 2 đơn A và B đều phải còn nguyên và lưu thành công');
                        }
                    },
                    {
                        id: 'RT-13',
                        name: 'clearCart() xóa cả selectedCustomerId và pointsUsed (không dính khách cũ sang đơn sau)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, POSModule } = sb.window;
                            Store.loadInitialSampleData();
                            Store.ready = true;
                            const cust = Store.getCustomers()[0];
                            POSModule.applySelectedCustomer(cust);
                            POSModule.pointsUsed = 5;
                            POSModule.addToCart(Store.getMedicines()[0].id);
                            POSModule.clearCart();
                            assert.strictEqual(POSModule.selectedCustomerId, '', 'selectedCustomerId phải reset về rỗng sau clearCart()');
                            assert.strictEqual(POSModule.pointsUsed, 0, 'pointsUsed phải reset về 0 sau clearCart()');
                        }
                    },
                    {
                        id: 'RT-14A',
                        name: 'Input giảm giá (pos-discount-input) không vượt quá subTotal & tự kẹp pointsUsed để tổng tiền không âm',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_DISC', stockUnits: 100, priceBox: 100000 });
                            const cust = { id: 'KH001', name: 'Khách VIP', phone: '0901234567', points: 200 };
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ medicines: [med], customers: [cust] }) });
                            const { Store, POSModule, document } = sb.window;
                            await Store.initPromise;
                            const discInp = document.ensureElement('pos-discount-input', 'input');
                            POSModule.bindEvents();

                            POSModule.addToCart('SP_DISC', 'Hộp');
                            POSModule.applySelectedCustomer(cust);
                            document.getElementById('pos-customer-phone').value = cust.phone;
                            POSModule.handlePointsUsedChange(100);

                            discInp.value = '50000';
                            discInp.dispatchEvent('input');
                            assert.ok(POSModule.pointsUsed <= 50, `Khi nhập chiết khấu 50k trên đơn 100k, pointsUsed (${POSModule.pointsUsed}) không được vượt quá 50`);

                            discInp.value = '150000';
                            discInp.dispatchEvent('input');
                            assert.ok(POSModule.discount <= 100000, `Discount (${POSModule.discount}) không được vượt quá subTotal (100000)`);
                            assert.ok(POSModule.calculateTotalAmount() >= 0, 'Tổng thanh toán không được âm');
                        }
                    },
                    {
                        id: 'RT-14B',
                        name: 'Giảm số lượng giỏ hàng (changeItemQty) tự cắt lại pointsUsed hợp lý theo tổng mới',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_DISC_Q', stockUnits: 100, priceBox: 100000 });
                            const cust = { id: 'KH002', name: 'Khách VIP 2', phone: '0901234568', points: 200 };
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ medicines: [med], customers: [cust] }) });
                            const { Store, POSModule, document } = sb.window;
                            await Store.initPromise;

                            POSModule.addToCart('SP_DISC_Q', 'Hộp');
                            POSModule.setItemQty(0, 2); // 200.000đ
                            POSModule.applySelectedCustomer(cust);
                            document.getElementById('pos-customer-phone').value = cust.phone;
                            POSModule.handlePointsUsedChange(150);
                            assert.strictEqual(POSModule.pointsUsed, 150);

                            POSModule.changeItemQty(0, -1); // Còn 1 hộp = 100.000đ
                            assert.ok(POSModule.pointsUsed <= 100, `Khi giảm SL từ 2 -> 1 hộp (100k), pointsUsed (${POSModule.pointsUsed}) phải tự cắt về <= 100`);
                            assert.ok(POSModule.calculateTotalAmount() >= 0, 'Tổng thanh toán sau giảm SL không được âm');
                        }
                    },
                    {
                        id: 'RT-15',
                        name: 'addToCart() không bán Hộp (packRatio=100) với giá 1 Viên khi priceBox = 0',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_ZERO_BOX', packUnit: 'Hộp', packRatio: 100, baseUnit: 'Viên', priceBox: 0, priceSub: 0, priceBase: 2000, stockUnits: 100 });
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ medicines: [med] }) });
                            const { Store, POSModule } = sb.window;
                            await Store.initPromise;

                            POSModule.addToCart('SP_ZERO_BOX');
                            const item = POSModule.cart[0];
                            if (item.unit === 'Hộp') {
                                assert.notStrictEqual(item.price, 2000, 'Không được bán đơn vị Hộp (100 viên) bằng đúng giá lẻ 1 Viên (2.000đ) khi priceBox=0');
                            } else {
                                assert.strictEqual(item.unit, 'Viên');
                            }
                        }
                    },
                    {
                        id: 'RT-16',
                        name: 'AppUtils.playBeepSound() tái sử dụng AudioContext (chỉ giữ tối đa 1 context mở, không tạo mới lặp lại sau 15 lần quét)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { AppUtils } = sb.window;
                            for (let i = 0; i < 15; i++) AppUtils.playBeepSound('beep');
                            const openContexts = sb.spies.audioContextInstances.filter(c => c.state !== 'closed').length;
                            assert.ok(openContexts <= 1, `Rò rỉ ${openContexts} AudioContext đang mở`);
                            assert.strictEqual(sb.spies.audioContextsCreated, 1, `Phải tái sử dụng 1 AudioContext duy nhất sau 15 lần quét (đã tạo ${sb.spies.audioContextsCreated})`);
                        }
                    },
                    {
                        id: 'RT-17',
                        name: 'beforeunload cảnh báo khi đơn hàng chưa lưu xong hoặc bị lỗi lưu giữ lại pendingCheckoutOrder',
                        fn: async () => {
                            let markPostHandled;
                            const postHandledPromise = new Promise(r => { markPostHandled = r; });
                            const med = makeBaseMed({ id: 'SP_UNLOAD', stockUnits: 20 });
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ medicines: [med] }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database' && init.method === 'POST') {
                                        if (markPostHandled) markPostHandled();
                                        return { ok: false, status: 500, async json() { return { error: 'down' }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, POSModule } = sb.window;
                            await Store.initPromise;
                            POSModule.addToCart('SP_UNLOAD', 'Hộp');
                            await POSModule.checkout(true);
                            await Promise.race([postHandledPromise, Promise.resolve()]);
                            await Promise.resolve();
                            const evt = sb.window.dispatchEvent('beforeunload');
                            assert.ok(evt.defaultPrevented || evt.returnValue, 'beforeunload phải cảnh báo khi vẫn còn pendingCheckoutOrder chưa đồng bộ server');
                        }
                    }
                ]
            },

            // =========================================================================
            // SUITE D: ORDERS, RETURNS & CANCELLATIONS
            // =========================================================================
            {
                name: 'Suite D: Đơn Hàng, Trả Hàng Lẻ / Tổng Hợp & Hủy Đơn',
                tests: [
                    {
                        id: 'RT-18',
                        name: 'cancelOrder() sau khi đã trả một phần chỉ hoàn phần chưa trả (không cộng đôi tồn kho)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_PART', stockUnits: 100 })]);
                            const ord = Store.addOrder({
                                customerName: 'Khách A',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_PART', medicineName: 'Panadol', unit: 'Viên', quantity: 10, price: 2000, costPrice: 1000 }],
                                totalAmount: 20000
                            });
                            assert.strictEqual(Store.getMedicineById('SP_PART').stockUnits, 90);
                            Store.returnOrderItems(
                                ord.id,
                                [{ medicineId: 'SP_PART', medicineName: 'Panadol', unit: 'Viên', quantity: 4, price: 2000 }],
                                'Trả 4 viên',
                                'cash'
                            );
                            assert.strictEqual(Store.getMedicineById('SP_PART').stockUnits, 94);
                            Store.cancelOrder(ord.id, 'Hủy phần còn lại');
                            assert.strictEqual(Store.getMedicineById('SP_PART').stockUnits, 100, 'Tồn kho cuối phải quay đúng về 100');
                        }
                    },
                    {
                        id: 'RT-19',
                        name: 'cancelOrder() KHÔNG được cộng tồn kho thêm lần nữa khi gọi lên đơn trả hàng tổng hợp (TH... isReturn)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_TH', stockUnits: 100 })]);
                            const retRes = Store.createAggregateReturn({
                                items: [{ medicineId: 'SP_TH', medicineName: 'Panadol', unit: 'Viên', quantity: 5, price: 2000 }],
                                shouldRestock: true,
                                shouldCreateVoucher: true
                            });
                            assert.ok(retRes && retRes.success && (retRes.returnOrder || retRes.order), 'createAggregateReturn phải tạo đơn trả thành công');
                            const createdReturn = retRes.returnOrder || retRes.order;
                            assert.strictEqual(Store.getMedicineById('SP_TH').stockUnits, 105, 'Tồn kho sau khi trả tổng hợp 5 viên phải là 105');

                            Store.cancelOrder(createdReturn.id, 'Hủy phiếu trả');
                            assert.ok(Store.getMedicineById('SP_TH').stockUnits <= 100, `Hủy đơn trả TH không được cộng thêm tồn kho thành ${Store.getMedicineById('SP_TH').stockUnits} (phải <= 100)`);
                        }
                    },
                    {
                        id: 'RT-20A',
                        name: 'Cho phép trả hàng với đơn 0đ (thanh toán 100% bằng điểm) để hoàn kho & hoàn điểm khách đã dùng',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_0D', stockUnits: 20 })]);
                            Store.saveCustomers([{ id: 'KH_0D', name: 'Khách Điểm', phone: '0909888777', points: 50, totalSpent: 500000, ordersCount: 1 }]);
                            const ord = Store.addOrder({
                                customerPhone: '0909888777',
                                customerName: 'Khách Điểm',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_0D', medicineName: 'Panadol', unit: 'Viên', quantity: 5, price: 10000 }],
                                subTotal: 50000,
                                pointsUsed: 50,
                                pointsDiscount: 50000,
                                totalAmount: 0
                            });
                            const custBeforeReturn = Store.getCustomers()[0].points;
                            const res = Store.returnOrderItems(
                                ord.id,
                                [{ medicineId: 'SP_0D', medicineName: 'Panadol', unit: 'Viên', quantity: 5, price: 10000 }],
                                'Trả đơn 0đ',
                                'cash',
                                'RET-0D-01'
                            );
                            assert.ok(res && res.returnRecord, 'Phải cho phép trả đơn 0đ để hoàn kho/hoàn điểm');
                            assert.strictEqual(Store.getMedicineById('SP_0D').stockUnits, 20, 'Tồn kho sau trả đơn 0đ phải quay về 20');
                            assert.ok(Store.getCustomers()[0].points > custBeforeReturn, `Điểm khách đã dùng (${custBeforeReturn}) phải được hoàn lại khi trả hết đơn 0đ`);
                        }
                    },
                    {
                        id: 'RT-20B',
                        name: 'Chặn double-return cùng customReturnId ngay cả khi đơn vẫn còn số lượng có thể trả',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_IDEMP', stockUnits: 20 })]);
                            const ord = Store.addOrder({
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_IDEMP', medicineName: 'Panadol', unit: 'Viên', quantity: 5, price: 10000 }],
                                subTotal: 50000,
                                totalAmount: 50000
                            });
                            assert.strictEqual(Store.getMedicineById('SP_IDEMP').stockUnits, 15);
                            const r1 = Store.returnOrderItems(
                                ord.id,
                                [{ medicineId: 'SP_IDEMP', medicineName: 'Panadol', unit: 'Viên', quantity: 2, price: 10000 }],
                                'Trả 2 viên lần 1',
                                'cash',
                                'RET-IDEMP-01'
                            );
                            assert.ok(r1 && r1.returnRecord, 'Lần trả đầu tiên 2/5 viên phải thành công');
                            assert.strictEqual(Store.getMedicineById('SP_IDEMP').stockUnits, 17);

                            // Vẫn còn 3 viên chưa trả; nếu không chống trùng customReturnId thì gọi lần 2 sẽ cộng tồn lên 19!
                            Store.returnOrderItems(
                                ord.id,
                                [{ medicineId: 'SP_IDEMP', medicineName: 'Panadol', unit: 'Viên', quantity: 2, price: 10000 }],
                                'Trả lặp cùng ID',
                                'cash',
                                'RET-IDEMP-01'
                            );
                            assert.strictEqual(Store.getMedicineById('SP_IDEMP').stockUnits, 17, 'Không được cộng tồn kho thêm lần 2 lên 19 khi trùng customReturnId');
                            assert.strictEqual(Store.getOrders().find(o => o.id === ord.id).returns.length, 1, 'Không được ghi thêm returnRecord thứ 2 cùng customReturnId');
                        }
                    },
                    {
                        id: 'RT-21',
                        name: 'OrdersModule.updateTabSummaryCards() trừ hoàn tiền Chuyển khoản vào tổng Chuyển khoản (không trừ nhầm Tiền mặt)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, OrdersModule, document } = sb.window;
                            Store.ready = true;
                            const todayIso = Store.formatLocalISO();
                            Store.saveOrders([
                                { id: 'HD1', createdAt: todayIso, paymentMethod: 'cash', totalAmount: 200000, totalRefunded: 0, items: [] },
                                { id: 'HD2', createdAt: todayIso, paymentMethod: 'transfer', totalAmount: 500000, totalRefunded: 100000, returns: [{ refundMethod: 'transfer', refundTotal: 100000 }], items: [] }
                            ]);
                            OrdersModule.timeFilter = 'all';
                            OrdersModule.updateTabSummaryCards();
                            const cashTxt = document.getElementById('card-orders-total-cash').innerText;
                            const transferTxt = document.getElementById('card-orders-total-transfer').innerText;
                            assert.ok(cashTxt.includes('200.000'), `Tiền mặt phải giữ nguyên 200.000đ nhưng hiển thị: ${cashTxt}`);
                            assert.ok(transferTxt.includes('400.000'), `Chuyển khoản phải còn 400.000đ nhưng hiển thị: ${transferTxt}`);
                        }
                    },
                    {
                        id: 'RT-22',
                        name: 'Store.addOrder() từ chối item.quantity không hợp lệ (không tạo đơn lỗi, không thay đổi tồn kho)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_NAN', stockUnits: 50 })]);
                            Store.saveOrders([]);
                            let threw = false;
                            let added = null;
                            try {
                                added = Store.addOrder({
                                    paymentMethod: 'cash',
                                    items: [{ medicineId: 'SP_NAN', medicineName: 'Panadol', unit: 'Viên', quantity: undefined, price: 1000 }],
                                    totalAmount: 1000
                                });
                            } catch (_) {
                                threw = true;
                            }
                            const med = Store.getMedicineById('SP_NAN');
                            assert.strictEqual(med.stockUnits, 50, `Tồn kho phải giữ nguyên 50 (không thành ${med.stockUnits})`);
                            assert.ok(threw || !added, 'Store.addOrder() phải từ chối đơn có item.quantity không hợp lệ');
                            assert.strictEqual(Store.getOrders().length, 0, 'Không được lưu đơn hàng có item.quantity undefined vào danh sách đơn');
                        }
                    }
                ]
            },

            // =========================================================================
            // SUITE E: INVENTORY, STOCK-IN, PURCHASE RETURNS & DISPOSAL
            // =========================================================================
            {
                name: 'Suite E: Kho Thuốc, Nhập Kho, Trả NCC (THN/PTH) & Xuất Hủy (PXH)',
                tests: [
                    {
                        id: 'RT-23A',
                        name: 'InventoryModule.openEditModal() giữ nguyên minStock = 0 (không tự đổi thành 50)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { AuthModule, InventoryModule, document } = sb.window;
                            AuthModule.login('admin', 'admin123');
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_MIN0', stockUnits: 10, minStock: 0 })]);
                            const catSel = document.ensureElement('med-category', 'select');
                            const supSel = document.ensureElement('med-supplier', 'select');
                            if (!catSel.parentNode) document.body.appendChild(catSel);
                            if (!supSel.parentNode) document.body.appendChild(supSel);
                            InventoryModule.openEditModal('SP_MIN0');
                            assert.strictEqual(String(document.getElementById('med-min-stock').value), '0', 'minStock = 0 không được tự đổi thành 50 khi mở modal sửa');
                        }
                    },
                    {
                        id: 'RT-23B',
                        name: 'InventoryModule.openEditModal() + saveMedicineFromForm() giữ nguyên số lẻ tồn kho (12.5)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, AuthModule, InventoryModule, document } = sb.window;
                            AuthModule.login('admin', 'admin123');
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_FRAC', stockUnits: 12.5, minStock: 5 })]);
                            const catSel = document.ensureElement('med-category', 'select');
                            const supSel = document.ensureElement('med-supplier', 'select');
                            if (!catSel.parentNode) document.body.appendChild(catSel);
                            if (!supSel.parentNode) document.body.appendChild(supSel);
                            InventoryModule.openEditModal('SP_FRAC');
                            assert.strictEqual(String(document.getElementById('med-stock-units').value), '12.5', 'Form sửa phải nạp đúng tồn kho lẻ 12.5');
                            InventoryModule.saveMedicineFromForm({ preventDefault() {} });
                            assert.strictEqual(Store.getMedicineById('SP_FRAC').stockUnits, 12.5, 'Tồn kho lẻ 12.5 không được bị parseInt cắt thành 12');
                        }
                    },
                    {
                        id: 'RT-24A',
                        name: 'Store.updateStockInOrder() KHÔNG tạo tồn kho ảo khi hàng đã bán bớt (10 -> bán 4 -> sửa phiếu thành 8 = còn 4)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_SI', stockUnits: 0, costPrice: 0, packUnit: 'Hộp', packRatio: 1, baseUnit: 'Hộp' })]);

                            const pn = Store.addStockInOrder({
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_SI', medicineName: 'Panadol', unit: 'Hộp', quantity: 10, costPrice: 50000 }],
                                totalAmount: 500000
                            });
                            assert.strictEqual(Store.getMedicineById('SP_SI').stockUnits, 10);

                            Store.updateStockUnits('SP_SI', -4);
                            assert.strictEqual(Store.getMedicineById('SP_SI').stockUnits, 6);

                            const updated = Store.updateStockInOrder({
                                id: pn.id,
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_SI', medicineName: 'Panadol', unit: 'Hộp', quantity: 8, costPrice: 60000 }],
                                totalAmount: 480000
                            });
                            assert.ok(updated && updated.id === pn.id, 'updateStockInOrder phải tìm thấy và cập nhật phiếu nhập');
                            assert.strictEqual(Store.getMedicineById('SP_SI').stockUnits, 4, 'Sửa phiếu nhập từ 10->8 sau khi bán 4 phải còn 4 hộp, không được thành 8');
                        }
                    },
                    {
                        id: 'RT-24B',
                        name: 'Store.updateStockInOrder() hoàn nguyên prevCostPrice === 0 khi sửa/bỏ dòng nhập',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_SI0', stockUnits: 0, costPrice: 0, packUnit: 'Hộp', packRatio: 1, baseUnit: 'Hộp' })]);

                            const pn = Store.addStockInOrder({
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_SI0', medicineName: 'Panadol', unit: 'Hộp', quantity: 10, costPrice: 50000 }],
                                totalAmount: 500000
                            });
                            assert.strictEqual(Store.getMedicineById('SP_SI0').costPrice, 50000);

                            const updated = Store.updateStockInOrder({
                                id: pn.id,
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [],
                                totalAmount: 0
                            });
                            assert.ok(updated && updated.id === pn.id, 'updateStockInOrder phải cập nhật thành công');
                            assert.strictEqual(Store.getMedicineById('SP_SI0').costPrice, 0, 'Phải hoàn nguyên costPrice về 0 khi prevCostPrice === 0');
                        }
                    },
                    {
                        id: 'RT-25',
                        name: 'saveStockInOrder() retry sau lỗi mạng KHÔNG được gọi updateStockInOrder() lặp lại lần 2',
                        fn: async () => {
                            let failPost = false;
                            let postAttempts = 0;
                            let failedAttempts = 0;
                            const med = makeBaseMed({ id: 'SP_RETRY_SI', stockUnits: 0, packUnit: 'Hộp', packRatio: 1, baseUnit: 'Hộp' });
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ medicines: [med] }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database' && init.method === 'POST') {
                                        postAttempts++;
                                        if (failPost) {
                                            failedAttempts++;
                                            return { ok: false, status: 500, async json() { return { error: 'err' }; } };
                                        }
                                        const body = JSON.parse(init.body);
                                        srv.medicines = body.medicines;
                                        srv.stockInOrders = body.stockInOrders;
                                        srv.version++;
                                        return { ok: true, status: 200, async json() { return { ok: true, version: srv.version }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, InventoryModule } = sb.window;
                            await Store.initPromise;
                            const pn = Store.addStockInOrder({
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_RETRY_SI', medicineName: 'Panadol', unit: 'Hộp', quantity: 10, costPrice: 10000 }],
                                totalAmount: 100000
                            });
                            await Store.persistImmediately();
                            Store.updateStockUnits('SP_RETRY_SI', -3); // Còn 7 hộp trước khi sửa

                            InventoryModule.editingStockInId = pn.id;
                            InventoryModule.stockInDraft = {
                                supplierId: 'NCC001',
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                note: '',
                                items: [{ medicineId: 'SP_RETRY_SI', medicineName: 'Panadol', unit: 'Hộp', quantity: 15, costPrice: 10000 }]
                            };
                            const postsBeforeEdit = postAttempts;
                            failPost = true;
                            await InventoryModule.saveStockInOrder(false);
                            assert.strictEqual(failedAttempts, 1, 'Lần lưu đầu tiên phải thực sự gửi POST và nhận lỗi 500 từ server');
                            assert.strictEqual(Store.getMedicineById('SP_RETRY_SI').stockUnits, 12, 'Tồn kho ngay sau lần lưu đầu tiên phải là 12 (7 - 10 + 15)');

                            failPost = false;
                            await InventoryModule.saveStockInOrder(false);
                            assert.ok(postAttempts >= postsBeforeEdit + 2, 'Retry phải gửi POST lần 2 lên server thành công');
                            assert.strictEqual(Store.getMedicineById('SP_RETRY_SI').stockUnits, 12, 'Retry lưu sửa phiếu nhập chỉ được cập nhật kho 1 lần (7 - 10 + 15 = 12)');
                        }
                    },
                    {
                        id: 'RT-26A',
                        name: 'Store.returnStockInItems() (THN) hỗ trợ trả số lượng lẻ (0.5 hộp = 5 viên) và tính đúng tiền hoàn',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_THN_FRAC', stockUnits: 20, packUnit: 'Hộp', packRatio: 10, baseUnit: 'Viên', costPrice: 100000 })]);
                            const pn = Store.addStockInOrder({
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_THN_FRAC', medicineName: 'Panadol', unit: 'Hộp', quantity: 2, costPrice: 100000 }],
                                totalAmount: 200000
                            });
                            const res = Store.returnStockInItems(
                                pn.id,
                                [{ medicineId: 'SP_THN_FRAC', medicineName: 'Panadol', unit: 'Hộp', quantity: 0.5, costPrice: 100000 }],
                                'Trả hàng lẻ',
                                'cash',
                                'Trả 0.5 hộp'
                            );
                            assert.strictEqual(res.success, true, `Phải trả được số lượng lẻ 0.5 hộp (${res.message || ''})`);
                            assert.strictEqual(Store.getMedicineById('SP_THN_FRAC').stockUnits, 35, '40 - 5 viên = 35 viên');
                            assert.strictEqual(res.returnRecord.refundTotal, 50000, 'Tiền hoàn 0.5 hộp x 100.000đ phải là 50.000đ');
                        }
                    },
                    {
                        id: 'RT-26B',
                        name: 'Store.returnStockInItems() (THN) cho phép trả hàng giá vốn 0đ (hàng khuyến mãi) để giảm tồn kho',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_THN_0D', stockUnits: 0, packUnit: 'Hộp', packRatio: 10, baseUnit: 'Viên', costPrice: 0 })]);
                            const pn = Store.addStockInOrder({
                                supplierName: 'NCC 1',
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_THN_0D', medicineName: 'Hàng KM', unit: 'Hộp', quantity: 1, costPrice: 0 }],
                                totalAmount: 0
                            });
                            const res = Store.returnStockInItems(
                                pn.id,
                                [{ medicineId: 'SP_THN_0D', medicineName: 'Hàng KM', unit: 'Hộp', quantity: 1, costPrice: 0 }],
                                'Trả hàng KM 0đ',
                                'cash'
                            );
                            assert.strictEqual(res.success, true, `Phải cho phép trả hàng giá vốn 0đ (${res.message || ''})`);
                            assert.strictEqual(Store.getMedicineById('SP_THN_0D').stockUnits, 0, 'Tồn kho phải về 0 sau khi trả hàng 0đ');
                        }
                    },
                    {
                        id: 'RT-27',
                        name: 'confirmGeneralPurchaseReturn() phải từ chối khi chưa chọn Nhà Cung Cấp (-- Chọn Nhà Cung Cấp...)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, InventoryModule, document } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_NCC_CHK', stockUnits: 50 })]);
                            Store.savePurchaseReturns([]);
                            InventoryModule.generalReturnDraft = {
                                items: [{ medicineId: 'SP_NCC_CHK', medicineName: 'Panadol', unit: 'Viên', quantity: 1, costPrice: 1000 }],
                                paymentMethod: 'cash'
                            };
                            const supSel = document.ensureElement('general-return-supplier', 'select');
                            supSel.options = [{ value: '', text: '-- Chọn Nhà Cung Cấp nhận hàng --' }];
                            supSel.selectedIndex = 0;
                            supSel.value = '';
                            InventoryModule.confirmGeneralPurchaseReturn();
                            assert.strictEqual(Store.getPurchaseReturns().length, 0, 'Không được tạo phiếu PTH khi người dùng chưa chọn nhà cung cấp');
                        }
                    },
                    {
                        id: 'RT-28',
                        name: 'PXH tính maxInUnit (20 / 3) không vượt tồn kho thực tế (<= 20 viên) và không tự từ chối khi thêm vào nháp',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { InventoryModule, document } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_PXH_RND', packUnit: 'Hộp', packRatio: 3, baseUnit: 'Viên', stockUnits: 20, costPrice: 30000 })]);
                            InventoryModule.disposalDraft = { items: [], reason: '', note: '' };
                            document.ensureElement('disposal-medicine-select', 'select').value = 'SP_PXH_RND';
                            document.ensureElement('disposal-unit-select', 'select').value = 'Hộp';
                            const qtyInp = document.ensureElement('disposal-qty', 'input');
                            document.ensureElement('disposal-price', 'input');
                            InventoryModule.onDisposalUnitChange();
                            const maxFilled = parseFloat(qtyInp.max || 0);
                            assert.ok(maxFilled > 0, `maxInUnit (qtyInp.max) phải > 0, thực tế: ${qtyInp.max}`);
                            assert.ok(maxFilled * 3 <= 20, `qtyInp.max (${maxFilled} hộp = ${maxFilled * 3} viên) không được làm tròn lên vượt tồn kho 20 viên`);
                            qtyInp.value = String(maxFilled);
                            document.getElementById('disposal-price').value = '30000';
                            InventoryModule.addItemToDisposalDraft();
                            assert.strictEqual(InventoryModule.disposalDraft.items.length, 1, `Số lượng tối đa hợp lệ (${maxFilled} hộp) phải thêm được vào nháp nhưng bị từ chối`);
                        }
                    },
                    {
                        id: 'RT-29A',
                        name: 'getMedicineStockInHistory() bỏ qua phiếu nhập đã hủy (isCancelled)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_HIST_SI', stockUnits: 50 })]);
                            Store.saveStockInOrders([
                                { id: 'PN_CANC', isCancelled: true, createdAt: '2026-11-25T10:00:00+07:00', items: [{ medicineId: 'SP_HIST_SI', unit: 'Hộp', quantity: 10, costPrice: 100000 }] }
                            ]);
                            const siHist = Store.getMedicineStockInHistory('SP_HIST_SI');
                            assert.strictEqual(siHist.length, 0, 'Lịch sử nhập kho không được hiển thị phiếu PN đã hủy');
                        }
                    },
                    {
                        id: 'RT-29B',
                        name: 'getMedicineSalesHistory() không đếm đơn trả hàng tổng hợp (isReturn: true TH...) như doanh số bán ra',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_HIST_SL', stockUnits: 50 })]);
                            Store.saveOrders([
                                { id: 'TH261125-001', isReturn: true, isCancelled: false, createdAt: '2026-11-25T11:00:00+07:00', items: [{ medicineId: 'SP_HIST_SL', unit: 'Viên', quantity: 5, price: 2000 }] }
                            ]);
                            const saleHist = Store.getMedicineSalesHistory('SP_HIST_SL');
                            assert.strictEqual(saleHist.length, 0, 'Lịch sử bán hàng không được tính đơn trả hàng tổng hợp TH... như lượt bán');
                        }
                    },
                    {
                        id: 'RT-30',
                        name: 'AppUtils.checkExpiryStatus() đánh dấu thuốc hết hạn ngày hôm qua là expired (không lệch +1 ngày UTC)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { AppUtils } = sb.window;
                            const y = new Date();
                            y.setDate(y.getDate() - 1);
                            const yStr = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
                            const st = AppUtils.checkExpiryStatus(yStr);
                            assert.strictEqual(st.status, 'expired', `Thuốc hết hạn hôm qua (${yStr}) phải là expired, nhưng lại ra ${st.status} (daysLeft=${st.daysLeft})`);
                        }
                    }
                ]
            },

            // =========================================================================
            // SUITE F: REPORTS (MONTHLY, DAILY, YEARLY, P&L), VOUCHERS & CUSTOMERS
            // =========================================================================
            {
                name: 'Suite F: Báo Cáo Tài Chính, P&L, Sổ Quỹ & Khách Hàng',
                tests: [
                    {
                        id: 'RT-31',
                        name: 'Tiền hoàn trả từ NCC (PT... refId THN/PTH) KHÔNG được tính vào Thu Nhập Khác & Lãi Ròng',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, ReportsModule } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_NCC_REF', stockUnits: 50, costPrice: 100000, packUnit: 'Hộp', packRatio: 1, baseUnit: 'Hộp' })]);
                            Store.saveVouchers([]);
                            Store.returnGeneralPurchaseItems({
                                supplierId: 'NCC001',
                                supplierName: 'NCC Test',
                                returnedItems: [{ medicineId: 'SP_NCC_REF', medicineName: 'Panadol', unit: 'Hộp', quantity: 5, costPrice: 100000 }],
                                paymentMethod: 'cash'
                            });
                            const now = new Date();
                            const month = now.getMonth() + 1;
                            const year = now.getFullYear();
                            const monthly = ReportsModule.calculateMonthlyData(month, year);
                            const yStr = `${year}-${String(month).padStart(2, '0')}-01`;
                            const eStr = `${year}-${String(month).padStart(2, '0')}-31`;
                            const pnl = ReportsModule.calculatePnLData(yStr, eStr);

                            assert.strictEqual(monthly.otherIncome, 0, `Monthly otherIncome phải là 0đ (không tính 500k tiền trả hàng NCC), nhưng đang là ${monthly.otherIncome}`);
                            assert.strictEqual(pnl.totalOtherIncome, 0, `P&L totalOtherIncome phải là 0đ, nhưng đang là ${pnl.totalOtherIncome}`);
                        }
                    },
                    {
                        id: 'RT-32',
                        name: 'Tổng các ngày trong tháng khớp 100% với tổng tháng & Tiền mặt + CK = Tổng doanh thu (không bị Math.max(0) nuốt)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, ReportsModule } = sb.window;
                            Store.ready = true;
                            Store.saveOrders([
                                { id: 'HD_D10', createdAt: '2026-11-10T10:00:00+07:00', paymentMethod: 'transfer', totalAmount: 500000, subTotal: 500000, items: [{ medicineId: 'SP1', quantity: 1, price: 500000, costPrice: 300000 }] },
                                { id: 'HD_D11', createdAt: '2026-11-11T10:00:00+07:00', paymentMethod: 'cash', totalAmount: 100000, subTotal: 100000, items: [{ medicineId: 'SP1', quantity: 1, price: 100000, costPrice: 60000 }] }
                            ]);
                            Store.saveVouchers([
                                { id: 'PC_RET', type: 'payment', paymentMethod: 'cash', category: 'Chi tiền trả khách hàng', refId: 'HD_D10', amount: 300000, returnCost: 180000, createdAt: '2026-11-11T12:00:00+07:00' }
                            ]);
                            const r = ReportsModule.calculateMonthlyData(11, 2026);
                            const sumDailyRev = r.dailyBreakdown.reduce((s, d) => s + d.totalRevenue, 0);
                            const sumDailyCost = r.dailyBreakdown.reduce((s, d) => s + d.totalCost, 0);
                            assert.strictEqual(sumDailyRev, r.totalRevenue, `Tổng doanh thu các ngày (${sumDailyRev}) phải bằng doanh thu tháng (${r.totalRevenue})`);
                            assert.strictEqual(sumDailyCost, r.totalCost, `Tổng giá vốn các ngày (${sumDailyCost}) phải bằng giá vốn tháng (${r.totalCost})`);
                            assert.strictEqual(r.cashRevenue + r.transferRevenue, r.totalRevenue, `Tiền mặt (${r.cashRevenue}) + CK (${r.transferRevenue}) phải bằng Tổng doanh thu (${r.totalRevenue})`);
                        }
                    },
                    {
                        id: 'RT-33',
                        name: 'Đơn hàng timestamp UTC ...Z khung 00:00-06:59 (+07:00) phải được tính đúng ngày giờ Việt Nam trong Báo cáo',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, ReportsModule } = sb.window;
                            Store.ready = true;
                            Store.saveOrders([
                                { id: 'HD_UTC', createdAt: '2026-11-30T20:00:00.000Z', paymentMethod: 'cash', totalAmount: 200000, subTotal: 200000, items: [{ medicineId: 'SP1', quantity: 1, price: 200000, costPrice: 100000 }] }
                            ]);
                            Store.saveVouchers([]);
                            const dec = ReportsModule.calculateMonthlyData(12, 2026);
                            const nov = ReportsModule.calculateMonthlyData(11, 2026);
                            assert.strictEqual(dec.totalRevenue, 200000, 'Đơn 20:00 UTC ngày 30/11 (= 03:00 sáng 01/12 giờ VN) phải tính vào tháng 12');
                            assert.strictEqual(nov.totalRevenue, 0, 'Đơn sáng 01/12 giờ VN không được tính lộn vào tháng 11');
                        }
                    },
                    {
                        id: 'RT-34A',
                        name: '_collectRefundVouchers() không khấu trừ phiếu hoàn tiền có isAccounting: false',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, ReportsModule } = sb.window;
                            Store.ready = true;
                            Store.saveOrders([{ id: 'HD_A', createdAt: '2026-11-10T10:00:00+07:00', paymentMethod: 'cash', totalAmount: 300000, items: [] }]);
                            Store.saveVouchers([
                                { id: 'PC_NOACC', type: 'payment', isAccounting: false, category: 'Chi trả khách hàng', refId: 'HD_A', amount: 100000, createdAt: '2026-11-10T11:00:00+07:00' }
                            ]);
                            const r = ReportsModule.calculateMonthlyData(11, 2026);
                            assert.strictEqual(r.totalCustomerRefund, 0, `Phiếu hoàn tiền isAccounting:false không được khấu trừ vào doanh thu, thực tế: ${r.totalCustomerRefund}`);
                        }
                    },
                    {
                        id: 'RT-34B',
                        name: '_collectRefundVouchers() nhận diện category hoàn tiền không phân biệt chữ hoa/thường',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, ReportsModule } = sb.window;
                            Store.ready = true;
                            Store.saveOrders([{ id: 'HD_B', createdAt: '2026-11-10T10:00:00+07:00', paymentMethod: 'cash', totalAmount: 300000, items: [] }]);
                            Store.saveVouchers([
                                { id: 'PC_CASE', type: 'payment', isAccounting: true, category: 'Chi Trả Khách Hàng', refId: 'HD_B', amount: 50000, createdAt: '2026-11-10T12:00:00+07:00' }
                            ]);
                            const r = ReportsModule.calculateMonthlyData(11, 2026);
                            assert.strictEqual(r.totalCustomerRefund, 50000, `Category 'Chi Trả Khách Hàng' viết hoa phải được nhận diện trừ 50.000đ, thực tế: ${r.totalCustomerRefund}`);
                        }
                    },
                    {
                        id: 'RT-35',
                        name: 'VouchersModule.saveVoucher() KHÔNG làm mất dấu thập phân (10000.5 không biến thành 100005)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, VouchersModule, document } = sb.window;
                            Store.ready = true;
                            Store.saveVouchers([]);
                            VouchersModule.editingVoucherId = null;
                            VouchersModule.modalType = 'receipt';
                            VouchersModule.modalMethod = 'cash';
                            document.ensureElement('voucher-input-category', 'select').value = 'Thu nhập khác';
                            document.ensureElement('voucher-input-amount', 'input').value = '10000.5';
                            document.ensureElement('voucher-input-target-type', 'select').value = 'other';
                            document.ensureElement('voucher-input-target', 'input').value = 'Test';
                            document.ensureElement('voucher-input-time', 'input').value = '2026-11-25T10:00';
                            document.ensureElement('voucher-input-note', 'input').value = 'Test decimal';
                            document.ensureElement('voucher-input-accounting', 'input').checked = true;
                            VouchersModule.saveVoucher();
                            const saved = Store.getVouchers()[0];
                            assert.strictEqual(saved.amount, 10000.5, `Số tiền 10000.5 bị biến thành ${saved.amount}`);
                        }
                    },
                    {
                        id: 'RT-36A',
                        name: 'Xóa khách hàng với ID mơ hồ "Cá nhân" không được xóa nhầm nhiều bản ghi và không báo thành công giả',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, CustomersModule, document } = sb.window;
                            Store.saveCustomers([
                                { id: 'Cá nhân', name: 'Khách Cá Nhân 1', phone: '0901111111', points: 5, totalSpent: 100000, ordersCount: 1 },
                                { id: 'Cá nhân', name: 'Khách Cá Nhân 2', phone: '0902222222', points: 10, totalSpent: 200000, ordersCount: 2 }
                            ]);
                            Store.ready = true;
                            CustomersModule.deleteCustomerConfirm('Cá nhân');
                            const remaining = Store.getCustomers();
                            assert.strictEqual(remaining.length, 2, 'Từ chối xóa ID mơ hồ "Cá nhân" phải giữ nguyên cả 2 bản ghi');
                            assert.strictEqual(remaining[0].phone, '0901111111');
                            assert.strictEqual(remaining[1].phone, '0902222222');
                            const hasFakeSuccess = sb.spies.alerts.some(a => a.includes('Đã xóa')) || (document.getElementById('toast-container')?.innerHTML || '').includes('Đã xóa');
                            assert.strictEqual(hasFakeSuccess, false, 'Không xóa được bản ghi thì không được báo Đã xóa thành công');
                        }
                    },
                    {
                        id: 'RT-36C',
                        name: 'Store.saveCustomer() sửa khách trùng ID "Cá nhân" phải phân biệt theo SĐT (không ghi đè index 0)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            Store.saveCustomers([
                                { id: 'Cá nhân', name: 'Khách Cá Nhân 1', phone: '0901111111', points: 5 },
                                { id: 'Cá nhân', name: 'Khách Cá Nhân 2', phone: '0902222222', points: 10 }
                            ]);
                            Store.ready = true;
                            Store.saveCustomer({ id: 'Cá nhân', phone: '0902222222', name: 'Khách Cá Nhân 2 Đã Sửa' });
                            const list = Store.getCustomers();
                            assert.strictEqual(list[0].name, 'Khách Cá Nhân 1', 'Sửa khách hàng 2 có id="Cá nhân" đã ghi đè nhầm lên khách hàng đầu tiên (index 0)!');
                            assert.strictEqual(list[1].name, 'Khách Cá Nhân 2 Đã Sửa', 'Khách hàng 2 phải được cập nhật đúng tên mới');
                        }
                    },
                    {
                        id: 'RT-36B',
                        name: 'UI CustomersModule bảng danh sách khách hàng + openEditCustomerModal() mở & lưu đúng hàng khách 2 khi trùng ID "Cá nhân"',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, CustomersModule, document } = sb.window;
                            Store.saveCustomers([
                                { id: 'Cá nhân', name: 'Khách Cá Nhân 1', phone: '0901111111', points: 5 },
                                { id: 'Cá nhân', name: 'Khách Cá Nhân 2', phone: '0902222222', points: 10 }
                            ]);
                            Store.ready = true;
                            CustomersModule.pageSize = 50;
                            CustomersModule.currentPage = 1;
                            CustomersModule.renderCustomersTable();
                            const tbody = document.getElementById('customers-table-tbody');
                            const trMatches = tbody.innerHTML.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
                            const row2 = trMatches.find(tr => tr.includes('Khách Cá Nhân 2') && tr.includes('0902222222'));
                            assert.ok(row2, 'Bảng phải render hàng của Khách Cá Nhân 2 (0902222222)');
                            const editCallMatch = row2.match(/onclick="CustomersModule\.openEditCustomerModal\(([^"]*)\)"/);
                            assert.ok(editCallMatch, 'Hàng 2 phải có nút Chỉnh sửa gọi CustomersModule.openEditCustomerModal(...)');
                            const editArgs = [...editCallMatch[1].matchAll(/'([^']*)'/g)].map(m => m[1]);
                            CustomersModule.openEditCustomerModal(...editArgs);
                            assert.strictEqual(document.getElementById('cust-form-phone').value, '0902222222', 'Bấm sửa từ hàng Khách 2 phải nạp đúng SĐT 0902222222 chứ không lấy nhầm Khách 1');
                            document.getElementById('cust-form-name').value = 'Khách Cá Nhân 2 UI Sửa';
                            CustomersModule.saveCustomerForm();
                            assert.strictEqual(Store.getCustomers()[0].name, 'Khách Cá Nhân 1', 'Lưu từ UI hàng khách 2 không được ghi đè khách 1');
                            assert.strictEqual(Store.getCustomers()[1].name, 'Khách Cá Nhân 2 UI Sửa', 'Khách 2 phải được cập nhật tên mới');
                        }
                    },
                    {
                        id: 'RT-37',
                        name: 'syncOrdersAndStockInsToVouchers() không tạo phiếu chi active cho đơn đã hủy',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            Store.saveOrders([{
                                id: 'HD_CANC_RET',
                                isCancelled: true,
                                createdAt: '2026-11-25T10:00:00+07:00',
                                paymentMethod: 'cash',
                                totalAmount: 100000,
                                returns: [{ id: 'RET1', refundTotal: 50000, refundMethod: 'cash', createdAt: '2026-11-25T11:00:00+07:00' }],
                                items: []
                            }]);
                            Store.saveVouchers([]);
                            Store.syncOrdersAndStockInsToVouchers();
                            const activeOrderRefunds = Store.getVouchers().filter(v =>
                                !v.isCancelled &&
                                v.type === 'payment' &&
                                (v.refId === 'HD_CANC_RET' || v.refId === 'RETURN_RET1' || (v.note && v.note.includes('HD_CANC_RET')))
                            );
                            assert.strictEqual(activeOrderRefunds.length, 0, 'Đơn đã hủy HD_CANC_RET không được tự sinh phiếu chi hoàn tiền còn hiệu lực');
                        }
                    }
                ]
            },

            // =========================================================================
            // SUITE G: SECURITY, VIETQR, BARCODE, SEARCHABLE-SELECT & BACKUP
            // =========================================================================
            {
                name: 'Suite G: Bảo Mật (XSS, Auth, CSV), VietQR, Barcode & Backup',
                tests: [
                    {
                        id: 'RT-38',
                        name: 'XSS Defense: Tên thuốc / Tên khách / Query chứa <img src=x onerror=...> phải được escape HTML ở POS & Orders',
                        fn: () => {
                            const xssPayload = '<img src=x onerror=alert(1)>';
                            const sb = bootSandbox({ serverMode: false });
                            const { Store, POSModule, OrdersModule, document } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_XSS', name: xssPayload, stockUnits: 10 })]);
                            POSModule.handleSearch(xssPayload);
                            const searchHtml = document.getElementById('pos-search-results').innerHTML;
                            assert.strictEqual(searchHtml.includes('<img src=x'), false, 'pos.js handleSearch() dính XSS chưa escape query / tên thuốc');

                            POSModule.addToCart('SP_XSS', 'Hộp');
                            const cartHtml = document.getElementById('pos-cart-tbody').innerHTML;
                            assert.strictEqual(cartHtml.includes('<img src=x'), false, 'pos.js renderCart() dính XSS chưa escape tên thuốc');

                            Store.saveOrders([{
                                id: 'HD_XSS',
                                createdAt: Store.formatLocalISO(),
                                customerName: xssPayload,
                                pharmacist: xssPayload,
                                transferCode: xssPayload,
                                note: xssPayload,
                                items: [{ medicineId: 'SP_XSS', medicineName: xssPayload, unit: 'Hộp', quantity: 1, price: 10000 }],
                                totalAmount: 10000
                            }]);
                            OrdersModule.openOrderDetails('HD_XSS');
                            const detailHtml = document.getElementById('order-details-body').innerHTML;
                            assert.strictEqual(detailHtml.includes('<img src=x'), false, 'orders.js openOrderDetails() dính XSS chưa escape dữ liệu người dùng');
                        }
                    },
                    {
                        id: 'RT-39',
                        name: 'CSV Formula Injection Defense: ExportService.csvCell() chặn =, +, -, @ và biến thể khoảng trắng/tab đứng đầu',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { ExportService } = sb.window;
                            const dangerousInputs = [
                                '=cmd|"/C calc"!A0',
                                '+1+1',
                                '-1+1',
                                '@SUM(1,1)',
                                ' =1+1',
                                '\t=1+1'
                            ];
                            for (const raw of dangerousInputs) {
                                const out = ExportService.csvCell(raw);
                                const unquoted = out.replace(/^"/, '');
                                const unsafeStart = /^[\s\t\r\n]*[=+\-@]/.test(unquoted);
                                assert.strictEqual(unsafeStart, false, `csvCell không vô hiệu hóa formula payload ${JSON.stringify(raw)} -> ${out}`);
                            }
                        }
                    },
                    {
                        id: 'RT-40',
                        name: 'AuthModule.saveCurrentUser() không lưu mật khẩu plaintext vào Cookie / localStorage',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { AuthModule, localStorage, document } = sb.window;
                            AuthModule.login('admin', 'admin123');
                            const stored = localStorage.getItem(AuthModule.STORAGE_KEY) || '';
                            const cookie = document.cookie || '';
                            assert.strictEqual(stored.includes('admin123'), false, 'localStorage phiên đăng nhập không được chứa mật khẩu plaintext');
                            assert.strictEqual(cookie.includes('admin123'), false, 'Cookie phiên đăng nhập không được chứa mật khẩu plaintext');
                        }
                    },
                    {
                        id: 'RT-41',
                        name: 'VietQRService.generateEMVCoPayload() tính đúng độ dài TLV UTF-8 & CRC16 khi mô tả có dấu tiếng Việt',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { VietQRService } = sb.window;
                            const desc = 'Đơn ĐẶC BIỆT';
                            const payload = VietQRService.generateEMVCoPayload({
                                bankBin: '970436',
                                accountNo: '0123456789',
                                amount: 50000,
                                description: desc
                            });
                            const parseTopLevelTags = (str) => {
                                const out = [];
                                let i = 0;
                                while (i + 4 <= str.length) {
                                    const tag = str.slice(i, i + 2);
                                    const len = parseInt(str.slice(i + 2, i + 4), 10);
                                    const val = str.slice(i + 4, i + 4 + len);
                                    out.push({ tag, len, val });
                                    i += 4 + len;
                                }
                                return out;
                            };
                            const topTags = parseTopLevelTags(payload);
                            const tag62 = topTags.find(t => t.tag === '62');
                            assert.ok(tag62, 'Payload VietQR phải có tag 62 (Additional Data)');
                            const subTags = parseTopLevelTags(tag62.val);
                            const sub08 = subTags.find(t => t.tag === '08');
                            assert.ok(sub08, 'Tag 62 phải chứa subtag 08 (Purpose/Description)');
                            assert.strictEqual(sub08.len, Buffer.byteLength(desc, 'utf8'), `Độ dài TLV subtag 08 phải tính theo byte UTF-8 (${Buffer.byteLength(desc, 'utf8')}), thực tế: ${sub08.len}`);

                            const dataNoCrc = payload.slice(0, -4);
                            const utf8Bytes = Buffer.from(dataNoCrc, 'utf8');
                            let crc = 0xFFFF;
                            for (const b of utf8Bytes) {
                                crc ^= (b << 8);
                                for (let j = 0; j < 8; j++) {
                                    crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
                                }
                            }
                            const expectedCrc = (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
                            assert.strictEqual(payload.slice(-4), expectedCrc, `CRC16 với chuỗi tiếng Việt có dấu bị sai (${payload.slice(-4)} vs ${expectedCrc})`);
                        }
                    },
                    {
                        id: 'RT-42',
                        name: 'BarcodePrinterModule các mẫu tem khác (roll_1_50x30 / sheet_a4_65) dùng đúng kích thước trang & tem trong printQueue',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { BarcodePrinterModule } = sb.window;
                            BarcodePrinterModule.currentTemplate = 'roll_1_50x30';
                            BarcodePrinterModule.printQueue = [{
                                id: 'Q1',
                                medicineId: 'SP1',
                                name: 'Panadol Tem Test',
                                barcode: '893123456',
                                price: 10000,
                                unit: 'Hộp',
                                quantity: 1
                            }];
                            const docHtml = BarcodePrinterModule.generatePrintDocumentHTML();
                            assert.ok(docHtml.includes('Panadol Tem Test'), 'Tài liệu in phải render thực tế tem trong BarcodePrinterModule.printQueue');
                            assert.ok(/size\s*:\s*50mm\s+30mm/i.test(docHtml), 'Khổ @page phải dùng 50mm 30mm của mẫu roll_1_50x30');
                            assert.ok(docHtml.includes('48mm') && docHtml.includes('28mm'), 'Kích thước khung tem phải dùng 48mm x 28mm (đang bị hardcode 33x21mm / 104x22mm)');
                        }
                    },
                    {
                        id: 'RT-43',
                        name: 'SearchableSelect mở lại combobox thuốc đã chọn phải hiển thị danh sách khớp (không báo Không tìm thấy thuốc)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { SearchableSelect, document } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_CB', name: 'Amoxicillin 500mg', packUnit: 'Hộp' })]);
                            const sel = document.ensureElement('test-med-sel', 'select');
                            sel.innerHTML = '<option value="">-- Chọn --</option><option value="SP_CB">Amoxicillin 500mg</option>';
                            sel.value = 'SP_CB';
                            document.body.appendChild(sel);
                            const inst = SearchableSelect.init(sel, { richType: 'medicine' });
                            inst.syncFromSelect();
                            inst.open();
                            const collectHtml = (el) => (el.innerHTML || '') + (el.children || []).map(collectHtml).join('');
                            const dropdownHtml = collectHtml(inst.dropdown);
                            const emptyVisible = dropdownHtml.includes('Không tìm thấy');
                            assert.strictEqual(emptyVisible, false, 'Khi mở lại combobox thuốc đã chọn, dropdown không được báo Không tìm thấy thuốc');
                            assert.strictEqual(dropdownHtml.includes('Amoxicillin 500mg'), true, 'Dropdown phải hiển thị danh sách thuốc khớp thay vì rỗng');
                        }
                    },
                    {
                        id: 'RT-44A',
                        name: 'Store.importBackupJSON() (Offline > 5MB) không vỡ QuotaExceededError, giữ đủ 12.000 đơn & purchaseReturns trong RAM và đồng bộ cache',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false, quotaBytes: 5 * 1024 * 1024 });
                            const { Store, localStorage } = sb.window;
                            seedMedicines(sb, [makeBaseMed({ id: 'SP_BEFORE_IMPORT' })]);
                            Store.saveOrders([{ id: 'HD_BEFORE', createdAt: '2026-11-25T09:00:00+07:00', totalAmount: 10000, items: [] }]);
                            const bigOrders = Array.from({ length: 12000 }, (_, i) => ({
                                id: `HD261125-${i}`,
                                createdAt: '2026-11-25T10:00:00+07:00',
                                totalAmount: 50000,
                                note: 'Dữ liệu đơn hàng mẫu dài để vượt giới hạn 5MB khi lưu thô vào localStorage ' + i,
                                items: [{ medicineId: 'SP1', medicineName: 'Paracetamol 500mg Hộp 10 vỉ', quantity: 1, price: 50000 }]
                            }));
                            const backupJson = JSON.stringify({
                                settings: { pharmacyName: 'Restore Offline Test' },
                                medicines: [makeBaseMed({ id: 'SP_OFFLINE_RESTORED' })],
                                orders: bigOrders,
                                stockInOrders: [],
                                vouchers: [],
                                customers: [],
                                suppliers: [],
                                purchaseReturns: [{ id: 'PTH-RESTORE-1' }]
                            });
                            const res = Store.importBackupJSON(backupJson);
                            assert.ok(res && res.success === true, `importBackupJSON thất bại: ${res && res.message ? res.message : res}`);
                            assert.strictEqual(Store.getOrders().length, 12000, 'Phải giữ đủ 12.000 đơn trong RAM sau import');
                            assert.strictEqual(Store.getMedicineById('SP_OFFLINE_RESTORED')?.id, 'SP_OFFLINE_RESTORED', 'Phải nạp đúng thuốc mới vào RAM');
                            assert.strictEqual(Store.getPurchaseReturns().length, 1, 'importBackupJSON phải khôi phục cả purchaseReturns');
                            const storedMeds = JSON.parse(localStorage.getItem('medica_medicines_v1') || '[]');
                            assert.ok(storedMeds.some(m => m.id === 'SP_OFFLINE_RESTORED'), 'Dữ liệu lưu cục bộ không được dở dang giữa chừng');
                        }
                    },
                    {
                        id: 'RT-44B',
                        name: 'Store.importBackupJSON() (Server mode > 5MB) giữ đủ 12.000 đơn & sync đầy đủ lên server',
                        fn: async () => {
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ orders: [] }), quotaBytes: 5 * 1024 * 1024 });
                            const { Store } = sb.window;
                            await Store.initPromise;
                            const bigOrders = Array.from({ length: 12000 }, (_, i) => ({
                                id: `HD261125-${i}`,
                                createdAt: '2026-11-25T10:00:00+07:00',
                                totalAmount: 50000,
                                note: 'Dữ liệu đơn hàng mẫu dài để vượt giới hạn 5MB ở Server mode ' + i,
                                items: [{ medicineId: 'SP1', medicineName: 'Paracetamol 500mg Hộp 10 vỉ', quantity: 1, price: 50000 }]
                            }));
                            const backupJson = JSON.stringify({
                                settings: { pharmacyName: 'Restore Server Big Test' },
                                medicines: [makeBaseMed({ id: 'SP_SRV_BIG' })],
                                orders: bigOrders,
                                stockInOrders: [],
                                vouchers: [],
                                customers: [],
                                suppliers: [],
                                purchaseReturns: [{ id: 'PTH-RESTORE-BIG' }]
                            });
                            const res = Store.importBackupJSON(backupJson);
                            assert.ok(res && res.success === true, `importBackupJSON (Server mode) thất bại: ${res && res.message ? res.message : res}`);
                            assert.strictEqual(Store.getOrders().length, 12000, 'Server mode sau khôi phục phải giữ đủ 12.000 đơn trong RAM');
                            assert.strictEqual(Store.getPurchaseReturns().length, 1, 'Server mode phải khôi phục đủ purchaseReturns');
                            const okSync = await Store.persistImmediately();
                            assert.strictEqual(okSync, true, 'persistImmediately() sau import phải đồng bộ thành công lên server');
                            assert.strictEqual(sb.getServerState().orders.length, 12000, 'Server phải nhận đủ 12.000 đơn sau sync');
                            assert.strictEqual(sb.getServerState().purchaseReturns.length, 1, 'Server phải nhận đủ purchaseReturns sau sync');
                            assert.ok(sb.getServerState().medicines.some(m => m.id === 'SP_SRV_BIG'), 'Server phải nhận được danh mục thuốc mới sau sync');
                        }
                    },
                    {
                        id: 'RT-45',
                        name: 'App.importBackup() (Server mode) gửi xong POST /api/database lên server TRƯỚC KHI gọi location.reload()',
                        fn: async () => {
                            const sb = bootSandbox({ serverMode: true, initialServerDb: makeServerDb({ orders: [] }), quotaBytes: 5 * 1024 * 1024 });
                            const { Store, App } = sb.window;
                            await Store.initPromise;
                            sb.spies.timeline.length = 0;
                            const backupJson = JSON.stringify({
                                settings: { pharmacyName: 'Restored Pharmacy' },
                                medicines: [makeBaseMed({ id: 'SP_RESTORED' })],
                                orders: [{ id: 'HD_RESTORED', createdAt: '2026-11-25T10:00:00+07:00', totalAmount: 90000, items: [] }],
                                stockInOrders: [],
                                vouchers: [],
                                customers: [],
                                suppliers: [],
                                purchaseReturns: [{ id: 'PTH-RESTORED' }]
                            });
                            await App.importBackup({ target: { files: [{ name: 'backup.json', _content: backupJson }] } });
                            const postIdx = sb.spies.timeline.findIndex(e => e.type === 'fetch' && e.method === 'POST' && e.url === '/api/database');
                            const reloadIdx = sb.spies.timeline.findIndex(e => e.type === 'reload');
                            assert.ok(postIdx !== -1, 'App.importBackup() phải gửi POST /api/database đồng bộ dữ liệu khôi phục lên server');
                            assert.ok(reloadIdx !== -1, 'App.importBackup() phải gọi window.location.reload() sau khi phục hồi');
                            assert.ok(postIdx < reloadIdx, `App.importBackup() gọi reload (idx=${reloadIdx}) TRƯỚC KHI POST /api/database (idx=${postIdx})!`);
                            assert.ok(sb.getServerState().orders.some(o => o.id === 'HD_RESTORED'), 'Server state phải đã nhận được dữ liệu khôi phục');
                        }
                    },
                    {
                        id: 'RT-46A',
                        name: 'POSModule.checkout() dùng fast-path POST /api/orders 1 lần (gồm cả auditLogs, không gửi đúp /api/database)',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_FAST_01', stockUnits: 50, priceBox: 120000, priceBase: 12000 });
                            const cust = { id: 'KH_FAST_01', name: 'Khách Fast', phone: '0909888777', points: 10, totalSpent: 0, ordersCount: 0 };
                            let fastCalls = 0;
                            let fullCalls = 0;
                            let lastFastPayload = null;

                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ medicines: [med], customers: [cust], version: 55 }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/orders' && init.method === 'POST') {
                                        fastCalls++;
                                        lastFastPayload = JSON.parse(init.body);
                                        srv.version = (srv.version || 55) + 1;
                                        return {
                                            ok: true,
                                            status: 200,
                                            async json() {
                                                return { success: true, fastPath: true, version: srv.version, lastUpdated: new Date().toISOString() };
                                            }
                                        };
                                    }
                                    if (url === '/api/database' && init.method === 'POST') {
                                        fullCalls++;
                                        srv.version = (srv.version || 55) + 1;
                                        return { ok: true, status: 200, async json() { return { ok: true, version: srv.version }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, POSModule, document } = sb.window;
                            await Store.initPromise;

                            document.ensureElement('pos-customer-phone', 'input').value = '0909888777';
                            document.ensureElement('pos-customer-name', 'input').value = 'Khách Fast';
                            POSModule.addToCart('SP_FAST_01', 'Hộp');
                            POSModule.selectPaymentMethod('cash');
                            await POSModule.checkout(true);
                            await new Promise(r => setTimeout(r, 600));

                            assert.strictEqual(fastCalls, 1, `Kỳ vọng gọi đúng 1 lần POST /api/orders, thực tế: ${fastCalls}`);
                            assert.strictEqual(fullCalls, 0, `Không được gọi lại POST /api/database sau khi logAction (thực tế: ${fullCalls})`);
                            assert.ok(lastFastPayload && lastFastPayload.order && lastFastPayload.voucher, 'Payload fast-path phải kèm order và voucher');
                            assert.ok(Array.isArray(lastFastPayload.stockDeltas) && lastFastPayload.stockDeltas.length === 1 && lastFastPayload.stockDeltas[0].deltaUnits === -10, 'stockDeltas phải trừ đúng -10 viên');
                            assert.ok(Array.isArray(lastFastPayload.auditLogs) && lastFastPayload.auditLogs.length === 2, 'auditLogs phải đi kèm ngay trong POST /api/orders');
                            assert.strictEqual(Store.lastDatabaseVersion, 56, 'lastDatabaseVersion phải tăng từ 55 lên 56');
                            assert.strictEqual(Store._getPendingQueue().length, 0, 'PENDING_QUEUE phải sạch sau khi /api/orders thành công');
                        }
                    },
                    {
                        id: 'RT-46B',
                        name: 'Store.persistOrderFast() fallback an toàn sang POST /api/database khi server cũ trả 404 hoặc có thay đổi khác chưa lưu',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_FB_01', stockUnits: 40, priceBox: 100000 });
                            let fastCalls = 0;
                            let fullCalls = 0;

                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ medicines: [med], version: 10 }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/orders' && init.method === 'POST') {
                                        fastCalls++;
                                        return { ok: false, status: 404, async json() { return { error: 'not_found' }; } };
                                    }
                                    if (url === '/api/database' && init.method === 'POST') {
                                        fullCalls++;
                                        const body = JSON.parse(init.body);
                                        srv.orders = body.orders;
                                        srv.medicines = body.medicines;
                                        srv.version++;
                                        return { ok: true, status: 200, async json() { return { ok: true, version: srv.version }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, POSModule } = sb.window;
                            await Store.initPromise;

                            POSModule.addToCart('SP_FB_01', 'Hộp');
                            await POSModule.checkout(false);
                            await new Promise(r => setTimeout(r, 50));

                            assert.strictEqual(fastCalls, 1, 'Lần đầu thử /api/orders bị 404');
                            assert.strictEqual(fullCalls, 1, 'Phải fallback tự động sang POST /api/database');
                            assert.strictEqual(sb.getServerState().orders.length, 1, 'Đơn hàng phải được lưu qua fallback /api/database');
                            assert.strictEqual(Store._incrementalOrdersUnsupported, true, 'Sau 404 phải nhớ không thử lại /api/orders thừa');
                        }
                    },
                    {
                        id: 'RT-46C',
                        name: 'Khi Đơn 1 rớt mạng nằm chờ trong _pendingLocalOrderIds, Đơn 2 tự fallback /api/database để đồng bộ cả 2 đơn',
                        fn: async () => {
                            const med = makeBaseMed({ id: 'SP_MULTI_PEND', stockUnits: 50, priceBox: 100000 });
                            let orderCall = 0;
                            let fullCalls = 0;
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({ medicines: [med], version: 20 }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/orders' && init.method === 'POST') {
                                        orderCall++;
                                        if (orderCall === 1) throw new Error('Network down for order 1');
                                        srv.version++;
                                        return { ok: true, status: 200, async json() { return { success: true, fastPath: true, version: srv.version }; } };
                                    }
                                    if (url === '/api/database' && init.method === 'POST') {
                                        fullCalls++;
                                        const body = JSON.parse(init.body);
                                        srv.orders = body.orders;
                                        srv.medicines = body.medicines;
                                        srv.vouchers = body.vouchers;
                                        srv.version++;
                                        return { ok: true, status: 200, async json() { return { ok: true, version: srv.version }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, POSModule } = sb.window;
                            await Store.initPromise;

                            POSModule.addToCart('SP_MULTI_PEND', 'Hộp');
                            await POSModule.checkout(false); // Đơn 1 rớt mạng
                            await new Promise(r => setTimeout(r, 30));

                            POSModule.addToCart('SP_MULTI_PEND', 'Hộp');
                            await POSModule.checkout(false); // Đơn 2 có mạng lại -> phải thấy Đơn 1 còn chờ và fallback /api/database
                            await new Promise(r => setTimeout(r, 30));

                            assert.strictEqual(orderCall, 1, 'Đơn 2 không được chạy fast-path /api/orders bỏ lại Đơn 1');
                            assert.strictEqual(fullCalls, 1, 'Đơn 2 phải tự động fallback POST /api/database để đẩy đủ cả 2 đơn');
                            assert.strictEqual(sb.getServerState().orders.length, 2, 'Server phải nhận đủ cả Đơn 1 và Đơn 2');
                        }
                    },
                    {
                        id: 'RT-47A',
                        name: 'Store.exportBackupJSON() xuất đủ toàn bộ collections (kể cả purchaseReturns và auditLog)',
                        fn: () => {
                            const sb = bootSandbox({ serverMode: false });
                            const { Store } = sb.window;
                            Store.loadInitialSampleData();
                            Store.ready = true;
                            Store.savePurchaseReturns([{ id: 'PTH-EXPORT-01', reason: 'Hết hạn' }]);
                            Store.logAction('Kiểm kho', 'Test export audit log', 'ADMIN', 'create');

                            const parsed = JSON.parse(Store.exportBackupJSON());
                            assert.ok(Array.isArray(parsed.medicines) && parsed.medicines.length > 0, 'Phải có medicines');
                            assert.ok(Array.isArray(parsed.orders), 'Phải có orders');
                            assert.ok(Array.isArray(parsed.vouchers), 'Phải có vouchers');
                            assert.ok(Array.isArray(parsed.stockInOrders), 'Phải có stockInOrders');
                            assert.ok(Array.isArray(parsed.customers), 'Phải có customers');
                            assert.ok(Array.isArray(parsed.suppliers), 'Phải có suppliers');
                            assert.ok(Array.isArray(parsed.purchaseReturns) && parsed.purchaseReturns.some(r => r.id === 'PTH-EXPORT-01'), 'Phải xuất kèm purchaseReturns');
                            assert.ok(Array.isArray(parsed.auditLog) && parsed.auditLog.some(l => l.details === 'Test export audit log'), 'Phải xuất kèm auditLog');
                        }
                    },
                    {
                        id: 'RT-47B',
                        name: 'App.importBackup() cho phép phục hồi bản backup nhỏ hơn bản hiện tại (X-Force-Shrink), dọn queue cũ và không reload nếu server lỗi',
                        fn: async () => {
                            const bigOrders = Array.from({ length: 50 }, (_, i) => ({
                                id: 'HD_OLD_' + i,
                                createdAt: '2026-11-20T10:00:00+07:00',
                                totalAmount: 50000,
                                items: []
                            }));
                            let seenForceShrinkHeader = false;
                            let failSave = false;
                            const sb = bootSandbox({
                                serverMode: true,
                                initialServerDb: makeServerDb({
                                    medicines: [makeBaseMed({ id: 'SP_CUR', stockUnits: 99 })],
                                    orders: bigOrders,
                                    purchaseReturns: [{ id: 'PTH-STALE-OLD' }]
                                }),
                                fetchHandler: async (url, init, srv) => {
                                    if (url === '/api/database' && init.method === 'POST') {
                                        if (failSave) {
                                            return { ok: false, status: 500, async json() { return { error: 'disk_full' }; } };
                                        }
                                        seenForceShrinkHeader = (init.headers && init.headers['X-Force-Shrink'] === 'true');
                                        const body = JSON.parse(init.body);
                                        srv.medicines = body.medicines;
                                        srv.orders = body.orders;
                                        srv.vouchers = body.vouchers;
                                        srv.stockInOrders = body.stockInOrders;
                                        srv.purchaseReturns = body.purchaseReturns;
                                        srv.version++;
                                        return { ok: true, status: 200, async json() { return { ok: true, version: srv.version }; } };
                                    }
                                    return { ok: true, status: 200, async json() { return JSON.parse(JSON.stringify(srv)); } };
                                }
                            });
                            const { Store, App } = sb.window;
                            await Store.initPromise;
                            Store._addToPendingQueue({ type: 'order', id: 'HD_PENDING_STALE', data: { id: 'HD_PENDING_STALE' } });

                            const smallerBackup = JSON.stringify({
                                settings: { pharmacyName: 'Restored Smaller' },
                                medicines: [makeBaseMed({ id: 'SP_RESTORE_SMALL', stockUnits: 25 })],
                                orders: [{ id: 'HD_SMALL_1', createdAt: '2026-11-01T10:00:00+07:00', totalAmount: 100000, items: [] }],
                                stockInOrders: [{ id: 'PN_SMALL_1', createdAt: '2026-11-01T08:00:00+07:00', totalAmount: 80000, items: [] }],
                                vouchers: [{ id: 'PT_SMALL_1', type: 'receipt', amount: 100000, createdAt: '2026-11-01T10:00:00+07:00' }],
                                customers: [],
                                suppliers: []
                                // Cố ý không có purchaseReturns để kiểm tra dọn mảng cũ
                            });

                            // Case 1: Server lưu thất bại -> KHÔNG được reload
                            failSave = true;
                            const okFail = await App.importBackup({ target: { files: [{ name: 'small.json', _content: smallerBackup }] } });
                            assert.strictEqual(okFail, false, 'Khi server trả lỗi 500, App.importBackup phải trả false');
                            assert.strictEqual(sb.spies.reloaded, false, 'Khi server lỗi KHÔNG được gọi location.reload()');

                            // Case 2: Server lưu thành công -> phải gửi X-Force-Shrink: true, dọn stale queue/returns và reload
                            failSave = false;
                            const okPass = await App.importBackup({ target: { files: [{ name: 'small.json', _content: smallerBackup }] } });
                            assert.strictEqual(okPass, true);
                            assert.strictEqual(seenForceShrinkHeader, true, 'Phục hồi bản nhỏ hơn hiện tại phải gửi header X-Force-Shrink: true');
                            assert.strictEqual(sb.getServerState().orders.length, 1, 'Server phải nhận bản backup nhỏ hơn (1 đơn)');
                            assert.strictEqual(sb.getServerState().purchaseReturns.length, 0, 'Phải dọn sạch purchaseReturns cũ khi file backup không có');
                            assert.strictEqual(Store._getPendingQueue().length, 0, 'Phải xóa sạch PENDING_QUEUE cũ khi phục hồi');
                            assert.strictEqual(sb.spies.reloaded, true, 'Sau khi lưu server thành công mới gọi location.reload()');
                        }
                    }
                ]
            }
        ]
    };
}

module.exports = { getReleaseFullSuites };
