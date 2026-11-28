/**
 * 38 Baseline Quick Test Cases (TC-01 .. TC-38)
 * Runs per-test isolated sandboxes via beforeEach/afterEach and tests real Store/module APIs
 * so state never leaks between tests and no tautological inline assertions remain.
 */

const assert = require('assert');
const { createSandbox, readProjectFile } = require('../lib/dom-harness');

function getQuick38Suites() {
    let sb = null;
    let Store, AppUtils, InventoryModule, POSModule, OrdersModule, CustomersModule, VouchersModule, ReportsModule;

    const assertHelper = {
        equal(actual, expected, msg) {
            assert.strictEqual(actual, expected, msg || `Expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
        },
        true(value, msg) {
            assert.strictEqual(value, true, msg || `Expected true but got ${value}`);
        },
        false(value, msg) {
            assert.strictEqual(value, false, msg || `Expected false but got ${value}`);
        },
        greaterThan(actual, expected, msg) {
            if (!(actual > expected)) {
                throw new Error(msg || `Expected ${actual} > ${expected}`);
            }
        },
        isNotNull(value, msg) {
            if (value === null || value === undefined) {
                throw new Error(msg || 'Expected non-null value');
            }
        }
    };

    const bootQuickSandbox = () => {
        sb = createSandbox({
            serverMode: false,
            loadScripts: [
                'js/vietqr.js',
                'js/sample-data.js',
                'js/store.js',
                'js/auth.js',
                'js/inventory.js',
                'js/pos.js',
                'js/orders.js',
                'js/customers.js',
                'js/vouchers.js',
                'js/reports.js'
            ]
        });
        ({ Store, AppUtils, InventoryModule, POSModule, OrdersModule, CustomersModule, VouchersModule, ReportsModule } = sb.window);
        Store.loadInitialSampleData();
        Store._cachedMedicines = null;
        Store._cachedOrders = null;
        Store._cachedStockIns = null;
        Store._cachedCustomers = null;
        Store._cachedVouchers = null;
        Store.ready = true;
        Store.schedulePersistToServer = () => {};
        Store.uploadDatabaseToServer = () => Promise.resolve();
    };

    const seedQuickMedicines = (meds) => {
        Store._cachedMedicines = meds;
        sb.localStorage.setItem('medica_medicines_v1', JSON.stringify(meds));
        Store._rebuildMedicineMap(meds);
    };

    const disposeQuickSandbox = () => {
        if (sb) sb.dispose();
        sb = null;
    };

    const medPanadol = {
        id: 'MED001',
        name: 'Panadol Extra Đỏ',
        packUnit: 'Hộp',
        subUnit: 'Vỉ',
        baseUnit: 'Viên',
        packRatio: 120,
        subRatio: 12,
        costPrice: 150000
    };
    const medAugmentin = {
        id: 'MED003',
        name: 'Augmentin 1g',
        packUnit: 'Hộp',
        subUnit: 'Vỉ',
        baseUnit: 'Viên',
        packRatio: 14,
        subRatio: 7,
        costPrice: 215000
    };
    const medBottle = {
        id: 'MED_BOT',
        name: 'Nước muối sinh lý 500ml',
        packUnit: 'Thùng',
        subUnit: 'Chai',
        baseUnit: 'Chai',
        packRatio: 20,
        subRatio: 1,
        costPrice: 100000
    };

    return {
        beforeEach: bootQuickSandbox,
        afterEach: disposeQuickSandbox,
        teardown: disposeQuickSandbox,
        suites: [
            {
                name: 'Suite 1: Tính Chuẩn Giá Vốn Theo Đơn Vị Lẻ (Store.getMedicineUnitCost)',
                tests: [
                    {
                        id: 'TC-01',
                        name: 'Giá vốn Hộp (packUnit) phải bằng đúng med.costPrice',
                        fn: () => assertHelper.equal(Store.getMedicineUnitCost(medPanadol, 'Hộp'), 150000)
                    },
                    {
                        id: 'TC-02',
                        name: 'Giá vốn Viên (baseUnit) phải bằng costPrice / packRatio',
                        fn: () => assertHelper.equal(Store.getMedicineUnitCost(medPanadol, 'Viên'), 1250)
                    },
                    {
                        id: 'TC-03',
                        name: 'Giá vốn Vỉ (subUnit) phải bằng (costPrice / packRatio) * subRatio',
                        fn: () => assertHelper.equal(Store.getMedicineUnitCost(medPanadol, 'Vỉ'), 15000)
                    },
                    {
                        id: 'TC-04',
                        name: 'Thuốc không có vỉ (Thùng -> Chai) tính đúng giá vốn Chai lẻ',
                        fn: () => assertHelper.equal(Store.getMedicineUnitCost(medBottle, 'Chai'), 5000)
                    },
                    {
                        id: 'TC-05',
                        name: 'Thuốc số lẻ (Augmentin 215.000đ / 14 viên = 15.357đ/viên)',
                        fn: () => {
                            assertHelper.equal(Store.getMedicineUnitCost(medAugmentin, 'Viên'), 15357);
                            assertHelper.equal(Store.getMedicineUnitCost(medAugmentin, 'Vỉ'), 107500);
                        }
                    },
                    {
                        id: 'TC-06',
                        name: 'Fallback an toàn khi thuốc thiếu packRatio hoặc costPrice = 0',
                        fn: () => {
                            const invalidMed = { costPrice: 50000, packRatio: 0, packUnit: 'Hộp', baseUnit: 'Viên' };
                            assertHelper.equal(Store.getMedicineUnitCost(invalidMed, 'Viên'), 50000);
                            assertHelper.equal(Store.getMedicineUnitCost(null, 'Viên'), 0);
                        }
                    }
                ]
            },
            {
                name: 'Suite 2: Trừ Kho Theo Đơn Vị & Cảnh Báo Hạn Dùng (Store + AppUtils)',
                tests: [
                    {
                        id: 'TC-07',
                        name: 'Bán hàng qua Store.addOrder() trừ đúng tồn kho đơn vị quy đổi',
                        fn: () => {
                            seedQuickMedicines([
                                { id: 'SP_ORD_07', name: 'Panadol Quy Đổi', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 100000, priceBox: 150000, priceBase: 18000, stockUnits: 50 }
                            ]);
                            Store.addOrder({
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_ORD_07', medicineName: 'Panadol Quy Đổi', unit: 'Hộp', quantity: 2, price: 150000 }],
                                totalAmount: 300000
                            });
                            assertHelper.equal(Store.getMedicineById('SP_ORD_07').stockUnits, 30);
                        }
                    },
                    {
                        id: 'TC-08',
                        name: 'Store.updateStockUnits() cộng/trừ tồn kho chuẩn xác tới 3 chữ số thập phân',
                        fn: () => {
                            const med = Store.getMedicines()[0];
                            const start = med.stockUnits;
                            Store.updateStockUnits(med.id, -2.5);
                            assertHelper.equal(Store.getMedicineById(med.id).stockUnits, Math.round((start - 2.5) * 1000) / 1000);
                            Store.updateStockUnits(med.id, 1.25);
                            assertHelper.equal(Store.getMedicineById(med.id).stockUnits, Math.round((start - 1.25) * 1000) / 1000);
                        }
                    },
                    {
                        id: 'TC-09',
                        name: 'AppUtils.checkExpiryStatus() phân loại đúng expired (<0d) / warning (<=90d) / ok (>90d)',
                        fn: () => {
                            const fmt = (offsetDays) => {
                                const d = new Date();
                                d.setDate(d.getDate() + offsetDays);
                                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                            };
                            assertHelper.equal(AppUtils.checkExpiryStatus(fmt(-5)).status, 'expired');
                            assertHelper.equal(AppUtils.checkExpiryStatus(fmt(30)).status, 'warning');
                            assertHelper.equal(AppUtils.checkExpiryStatus(fmt(150)).status, 'ok');
                            assertHelper.equal(AppUtils.checkExpiryStatus('').status, 'ok');
                        }
                    }
                ]
            },
            {
                name: 'Suite 3: Quản Lý Khách Hàng CRM & Lịch Sử Mua Hàng',
                tests: [
                    {
                        id: 'TC-10',
                        name: 'Phân hạng thành viên theo điểm tích lũy',
                        fn: () => {
                            assertHelper.equal(Store.getCustomerTier(0).name, 'Thành Viên');
                            assertHelper.equal(Store.getCustomerTier(4).name, 'Thành Viên');
                            assertHelper.equal(Store.getCustomerTier(5).name, 'Bạc');
                            assertHelper.equal(Store.getCustomerTier(19).name, 'Bạc');
                            assertHelper.equal(Store.getCustomerTier(20).name, 'Vàng');
                            assertHelper.equal(Store.getCustomerTier(49).name, 'Vàng');
                            assertHelper.equal(Store.getCustomerTier(50).name, 'Kim Cương');
                            assertHelper.equal(Store.getCustomerTier(120).name, 'Kim Cương');
                        }
                    },
                    {
                        id: 'TC-11',
                        name: 'Chuẩn hóa số điện thoại khách hàng (normalizePhone)',
                        fn: () => {
                            assertHelper.equal(Store.normalizePhone('0987.654.321'), '0987654321');
                            assertHelper.equal(Store.normalizePhone('+84 987 654 321'), '0987654321');
                            assertHelper.equal(Store.normalizePhone('0987-654-321'), '0987654321');
                            assertHelper.equal(Store.normalizePhone(''), '');
                        }
                    },
                    {
                        id: 'TC-12',
                        name: 'getOrdersByCustomer tra cứu chuẩn xác theo Số điện thoại',
                        fn: () => {
                            Store.saveOrders([
                                { id: 'HD01', customerPhone: '0912345678', customerName: 'Nguyen Van A', createdAt: '2026-10-20' },
                                { id: 'HD02', customerPhone: '0988888888', customerName: 'Tran Thi B', createdAt: '2026-10-21' },
                                { id: 'HD03', customerPhone: '0912 345 678', customerName: 'Nguyen Van A', createdAt: '2026-10-22' },
                                { id: 'HD04', customerPhone: '', customerName: 'Khách vãng lai', createdAt: '2026-10-23' }
                            ]);
                            const ordersA = Store.getOrdersByCustomer('0912345678', 'Nguyen Van A');
                            assertHelper.equal(ordersA.length, 2);
                            assertHelper.equal(ordersA[0].id, 'HD03');
                        }
                    },
                    {
                        id: 'TC-13',
                        name: 'Khách vãng lai không bị gom chung lịch sử của nhau',
                        fn: () => {
                            Store.saveOrders([
                                { id: 'HD01', customerPhone: '', customerName: 'Khách vãng lai', createdAt: '2026-10-20' },
                                { id: 'HD02', customerPhone: '', customerName: 'Khách lẻ', createdAt: '2026-10-21' }
                            ]);
                            const ordersGuest = Store.getOrdersByCustomer('', 'Khách vãng lai');
                            assertHelper.equal(ordersGuest.length, 0);
                        }
                    }
                ]
            },
            {
                name: 'Suite 4: Nghiệp Vụ Giỏ Hàng POS & Áp Mã Giảm Giá / Điểm',
                tests: [
                    {
                        id: 'TC-14',
                        name: 'POSModule.changeItemUnit() cập nhật đúng Đơn giá & Thành tiền theo Hộp/Vỉ/Viên',
                        fn: () => {
                            const med = Store.getMedicines().find(m => m.subUnit && m.packRatio > 1 && m.subRatio > 1 && m.priceBox > 0 && m.priceSub > 0 && m.priceBase > 0);
                            assertHelper.isNotNull(med, 'Cần ít nhất 1 thuốc mẫu đủ 3 đơn vị');
                            POSModule.addToCart(med.id, med.packUnit);
                            assertHelper.equal(POSModule.cart[0].unit, med.packUnit);
                            assertHelper.equal(POSModule.cart[0].price, med.priceBox);
                            POSModule.changeItemUnit(0, med.subUnit);
                            assertHelper.equal(POSModule.cart[0].unit, med.subUnit);
                            assertHelper.equal(POSModule.cart[0].price, med.priceSub);
                            POSModule.changeItemUnit(0, med.baseUnit);
                            assertHelper.equal(POSModule.cart[0].unit, med.baseUnit);
                            assertHelper.equal(POSModule.cart[0].price, med.priceBase);
                        }
                    },
                    {
                        id: 'TC-15',
                        name: 'POSModule tính đúng Tổng tiền sau giảm giá cố định',
                        fn: () => {
                            const med = Store.getMedicines().find(m => (m.priceBox || 0) >= 50000);
                            POSModule.addToCart(med.id, med.packUnit);
                            const sub = POSModule.calculateSubTotal();
                            POSModule.discount = 20000;
                            assertHelper.equal(POSModule.calculateTotalAmount(), Math.max(0, sub - 20000));
                        }
                    },
                    {
                        id: 'TC-16',
                        name: 'POSModule.handlePointsUsedChange() giới hạn điểm không vượt quá số tiền đơn & điểm khách có',
                        fn: () => {
                            const med = Store.getMedicines().find(m => (m.priceBase || 0) > 0 && (m.priceBase || 0) < 30000);
                            const cust = { id: 'KH_PT', name: 'Khách Điểm', phone: '0901119999', points: 500 };
                            Store.saveCustomers([cust]);
                            POSModule.addToCart(med.id, med.baseUnit);
                            POSModule.applySelectedCustomer(cust);
                            sb.document.getElementById('pos-customer-phone').value = cust.phone;
                            POSModule.handlePointsUsedChange(500);
                            const maxPts = Math.floor(POSModule.calculateSubTotal() / 1000);
                            assertHelper.equal(POSModule.pointsUsed, Math.min(500, maxPts));
                            assertHelper.equal(POSModule.calculateTotalAmount() >= 0, true);
                        }
                    }
                ]
            },
            {
                name: 'Suite 5: Tính Toán Báo Cáo Tài Chính & Lợi Nhuận Gộp',
                tests: [
                    {
                        id: 'TC-17',
                        name: 'Store.addOrder() tính giá vốn đơn vị lẻ chính xác giúp đơn bán lẻ không bị lỗ vốn do nhầm đơn vị',
                        fn: () => {
                            seedQuickMedicines([
                                { id: 'SP_UNIT_COST', name: 'Augmentin Lẻ', baseUnit: 'Viên', subUnit: 'Vỉ', subRatio: 5, packUnit: 'Hộp', packRatio: 10, costPrice: 100000, priceBox: 150000, priceSub: 80000, priceBase: 18000, stockUnits: 50 }
                            ]);
                            const ord = Store.addOrder({
                                paymentMethod: 'cash',
                                items: [{ medicineId: 'SP_UNIT_COST', medicineName: 'Augmentin Lẻ', unit: 'Vỉ', quantity: 2, price: 80000 }],
                                totalAmount: 160000
                            });
                            const unitCost = Store.getMedicineUnitCost(Store.getMedicineById('SP_UNIT_COST'), 'Vỉ');
                            assertHelper.equal(unitCost, 50000);
                            assertHelper.equal(ord.totalAmount - unitCost * 2, 60000);
                        }
                    },
                    {
                        id: 'TC-18',
                        name: 'ReportsModule.calculateMonthlyData() tính đúng doanh thu, giá vốn và lợi nhuận gộp dương',
                        fn: () => {
                            Store.saveVouchers([]);
                            Store.saveOrders([{
                                id: 'HD_RPT_18',
                                createdAt: '2026-11-25T10:00:00+07:00',
                                paymentMethod: 'cash',
                                totalAmount: 150000,
                                isCancelled: false,
                                items: [{ medicineId: 'SP_RPT', medicineName: 'Panadol Test', unit: 'Hộp', quantity: 1, price: 150000, costPrice: 100000 }]
                            }]);
                            const rpt = ReportsModule.calculateMonthlyData(11, 2026);
                            assertHelper.equal(rpt.totalRevenue, 150000);
                            assertHelper.equal(rpt.totalCost, 100000);
                            assertHelper.equal(rpt.grossProfit, 50000);
                        }
                    }
                ]
            },
            {
                name: 'Suite 6: Tương Tác Xem Chi Tiết Mã Phiếu / Mã Đơn & Z-Index Thật Từ index.html',
                tests: [
                    { id: 'TC-19', name: 'Hàm InventoryModule.openStockInDetailModal tồn tại', fn: () => assertHelper.isNotNull(InventoryModule.openStockInDetailModal) },
                    { id: 'TC-20', name: 'Hàm OrdersModule.openOrderDetails tồn tại', fn: () => assertHelper.isNotNull(OrdersModule.openOrderDetails) },
                    {
                        id: 'TC-21',
                        name: 'Các modal chi tiết (order-details, stockin-detail, medicine-history) tồn tại trong index.html với tầng z-index >= 100',
                        fn: () => {
                            const html = readProjectFile('index.html');
                            const getZ = (id) => {
                                const m = html.match(new RegExp(`id="${id}"[^>]*class="[^"]*z-\\[(\\d+)\\]`));
                                assertHelper.isNotNull(m, `Không tìm thấy class z-[...] trên #${id}`);
                                return parseInt(m[1], 10);
                            };
                            assertHelper.equal(getZ('modal-medicine-history') >= 100, true);
                            assertHelper.equal(getZ('modal-order-details') >= 100, true);
                            assertHelper.equal(getZ('modal-stockin-detail') >= 100, true);
                        }
                    }
                ]
            },
            {
                name: 'Suite 7: Tìm Kiếm Dược Phẩm, Khách Hàng, Hoàn Trả & Lịch Sử Nhập',
                tests: [
                    {
                        id: 'TC-22',
                        name: 'POSModule.handleSearch() tìm đúng thuốc theo tên hoạt chất (Paracetamol -> Panadol Extra)',
                        fn: () => {
                            seedQuickMedicines([
                                { id: 'SP_PARA', name: 'Panadol Extra', activeIngredient: 'Paracetamol 500mg', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 12, costPrice: 10000, priceBox: 25000, priceBase: 2500, stockUnits: 24 },
                                { id: 'SP_OTHER', name: 'Vitamin C', activeIngredient: 'Acid Ascorbic', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 5000, priceBox: 15000, priceBase: 1500, stockUnits: 10 }
                            ]);
                            POSModule.handleSearch('Paracetamol');
                            assertHelper.equal(POSModule.medicineSearchResultsList.some(m => m.id === 'SP_PARA'), true);
                            const html = sb.document.getElementById('pos-search-results').innerHTML;
                            assertHelper.equal(html.includes('Panadol Extra'), true);
                            assertHelper.equal(html.includes('Vitamin C'), false);
                        }
                    },
                    {
                        id: 'TC-23',
                        name: 'Lưu khách hàng mới tự động sinh mã KHxxxx và xóa sạch theo id',
                        fn: () => {
                            const custCountBefore = Store.getCustomers().length;
                            const saved = Store.saveCustomer({ name: 'Khách Kiểm Thử Tự Động', phone: '0999888777', address: 'Hà Nội' });
                            assertHelper.isNotNull(saved);
                            assertHelper.true(saved.id.startsWith('KH'));
                            Store.deleteCustomer(saved.id, saved.phone);
                            assertHelper.equal(Store.getCustomers().length, custCountBefore);
                        }
                    },
                    {
                        id: 'TC-24',
                        name: 'Store.returnOrderItems() tính toán totalRefunded và trạng thái trả hàng chuẩn xác',
                        fn: () => {
                            const med = Store.getMedicines().find(m => (m.priceBox || 0) >= 50000);
                            const unitPrice = 50000;
                            const ord = Store.addOrder({
                                paymentMethod: 'cash',
                                items: [{ medicineId: med.id, medicineName: med.name, unit: med.packUnit, quantity: 5, price: unitPrice }],
                                totalAmount: 250000
                            });
                            const res = Store.returnOrderItems(ord.id, [{ medicineId: med.id, medicineName: med.name, unit: med.packUnit, quantity: 1, price: unitPrice }], 'Trả 1 hộp', 'cash');
                            assertHelper.isNotNull(res && res.returnRecord);
                            assertHelper.equal(res.order.totalRefunded, 50000);
                            assertHelper.equal(res.order.returnStatus, 'partially_returned');
                            assertHelper.equal(res.order.totalAmount - res.order.totalRefunded, 200000);
                        }
                    },
                    {
                        id: 'TC-25',
                        name: 'Kiểm tra cấu trúc lịch sử nhập kho (StockIn History) & Mã Lô/Hạn Dùng',
                        fn: () => {
                            const sampleMed = Store.getMedicines()[0];
                            Store.saveStockInOrders([{
                                id: 'PN-TEST-01', createdAt: '2026-11-07 10:00:00', supplierName: 'NCC DHG',
                                items: [{ medicineId: sampleMed.id, batchNo: 'LOT-9988', expiryDate: '2028-12-31', unit: sampleMed.packUnit || sampleMed.baseUnit, quantity: 10, costPrice: 50000 }]
                            }]);
                            const history = Store.getMedicineStockInHistory(sampleMed.id);
                            assertHelper.greaterThan(history.length, 0);
                            assertHelper.equal(history[0].orderId, 'PN-TEST-01');
                            assertHelper.equal(history[0].batchNo, 'LOT-9988');
                        }
                    }
                ]
            },
            {
                name: 'Suite 8: Phân Trang Bảng Dữ Liệu (Pagination)',
                tests: [
                    {
                        id: 'TC-26',
                        name: 'Phân trang Khách Hàng (CustomersModule) render đúng từng trang, boundary & chế độ all',
                        fn: () => {
                            const custs = Array.from({ length: 12 }, (_, i) => ({ id: `KH_P_${i + 1}`, name: `Khách Trang ${i + 1}`, phone: `09010000${String(i + 1).padStart(2, '0')}`, points: 0 }));
                            Store.saveCustomers(custs);
                            sb.document.ensureElement('customers-table-tbody', 'tbody');
                            CustomersModule.searchQuery = '';
                            CustomersModule.sortBy = 'default';
                            CustomersModule.changePageSize('5');
                            let html = sb.document.getElementById('customers-table-tbody').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 5);
                            assertHelper.equal(html.includes('Khách Trang 1') && !html.includes('Khách Trang 6'), true);
                            CustomersModule.goToPage(2);
                            html = sb.document.getElementById('customers-table-tbody').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 5);
                            assertHelper.equal(html.includes('Khách Trang 6') && !html.includes('Khách Trang 11'), true);
                            CustomersModule.goToPage(3);
                            html = sb.document.getElementById('customers-table-tbody').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 2);
                            assertHelper.equal(html.includes('Khách Trang 12'), true);
                            CustomersModule.goToPage(1);
                            assertHelper.equal(sb.document.getElementById('customers-table-tbody').innerHTML.includes('Khách Trang 1'), true);
                            CustomersModule.changePageSize('all');
                            assertHelper.equal((sb.document.getElementById('customers-table-tbody').innerHTML.match(/<tr\b/gi) || []).length, 12);
                        }
                    },
                    {
                        id: 'TC-27',
                        name: 'Phân trang Hóa Đơn (OrdersModule) render đúng từng trang, boundary & chế độ all',
                        fn: () => {
                            const ords = Array.from({ length: 12 }, (_, i) => ({ id: `HD_P_${i + 1}`, createdAt: `2026-11-25T${String(23 - i).padStart(2, '0')}:00:00+07:00`, paymentMethod: 'cash', totalAmount: 50000, items: [] }));
                            Store.saveOrders(ords);
                            sb.document.ensureElement('orders-table-tbody', 'tbody');
                            OrdersModule.timeFilter = 'all';
                            OrdersModule.paymentFilter = 'all';
                            OrdersModule.searchKeyword = '';
                            OrdersModule.changePageSize('5');
                            let html = sb.document.getElementById('orders-table-tbody').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 5);
                            OrdersModule.goToPage(3);
                            assertHelper.equal((sb.document.getElementById('orders-table-tbody').innerHTML.match(/<tr\b/gi) || []).length, 2);
                            OrdersModule.goToPage(2);
                            assertHelper.equal((sb.document.getElementById('orders-table-tbody').innerHTML.match(/<tr\b/gi) || []).length, 5);
                            OrdersModule.changePageSize('all');
                            assertHelper.equal((sb.document.getElementById('orders-table-tbody').innerHTML.match(/<tr\b/gi) || []).length, 12);
                        }
                    },
                    {
                        id: 'TC-28',
                        name: 'Phân trang Kho Thuốc (InventoryModule) render đúng từng trang, boundary & chế độ all',
                        fn: () => {
                            const meds = Array.from({ length: 12 }, (_, i) => ({ id: `SP_P_${i + 1}`, name: `Thuốc Trang ${i + 1}`, baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 10000, priceBox: 15000, priceBase: 1500, stockUnits: 20, minStock: 5 }));
                            seedQuickMedicines(meds);
                            sb.document.ensureElement('medicine-table-body', 'tbody');
                            InventoryModule.currentFilterCategory = 'all';
                            InventoryModule.currentFilterStatus = 'all';
                            InventoryModule.searchKeyword = '';
                            InventoryModule.changePageSize('5');
                            let html = sb.document.getElementById('medicine-table-body').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 5);
                            assertHelper.equal(html.includes('SP_P_1') && !html.includes('SP_P_6'), true);
                            InventoryModule.goToPage(3);
                            html = sb.document.getElementById('medicine-table-body').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 2);
                            assertHelper.equal(html.includes('SP_P_12'), true);
                            InventoryModule.changePageSize('all');
                            assertHelper.equal((sb.document.getElementById('medicine-table-body').innerHTML.match(/<tr\b/gi) || []).length, 12);
                        }
                    },
                    {
                        id: 'TC-29',
                        name: 'Phân trang Nhập Kho (InventoryModule Stock-In) render đúng từng trang, boundary & chế độ all',
                        fn: () => {
                            const ins = Array.from({ length: 12 }, (_, i) => ({ id: `PN_P_${i + 1}`, createdAt: `2026-11-25T${String(23 - i).padStart(2, '0')}:00:00+07:00`, supplierName: `NCC ${i + 1}`, paymentMethod: 'cash', totalAmount: 100000, items: [] }));
                            Store.saveStockInOrders(ins);
                            sb.document.ensureElement('stockin-history-tbody', 'tbody');
                            InventoryModule.stockInTimeFilter = 'all';
                            InventoryModule.stockInSearchKeyword = '';
                            InventoryModule.changeStockInPageSize('5');
                            let html = sb.document.getElementById('stockin-history-tbody').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 5);
                            InventoryModule.goToStockInPage(3);
                            assertHelper.equal((sb.document.getElementById('stockin-history-tbody').innerHTML.match(/<tr\b/gi) || []).length, 2);
                            InventoryModule.changeStockInPageSize('all');
                            assertHelper.equal((sb.document.getElementById('stockin-history-tbody').innerHTML.match(/<tr\b/gi) || []).length, 12);
                        }
                    },
                    {
                        id: 'TC-30',
                        name: 'Phân trang Sổ Thu Chi (VouchersModule) render đúng từng trang, boundary & chế độ all',
                        fn: () => {
                            const vs = Array.from({ length: 12 }, (_, i) => ({ id: `PT_P_${i + 1}`, type: 'receipt', paymentMethod: 'cash', category: 'Thu khác', amount: 10000, createdAt: `2026-11-25T${String(23 - i).padStart(2, '0')}:00:00+07:00` }));
                            Store.saveVouchers(vs);
                            sb.document.ensureElement('vouchers-table-tbody', 'tbody');
                            VouchersModule.timeFilter = 'all';
                            VouchersModule.typeFilter = 'all';
                            VouchersModule.searchKeyword = '';
                            VouchersModule.changePageSize('5');
                            let html = sb.document.getElementById('vouchers-table-tbody').innerHTML;
                            assertHelper.equal((html.match(/<tr\b/gi) || []).length, 5);
                            VouchersModule.goToPage(3);
                            assertHelper.equal((sb.document.getElementById('vouchers-table-tbody').innerHTML.match(/<tr\b/gi) || []).length, 2);
                            VouchersModule.changePageSize('all');
                            assertHelper.equal((sb.document.getElementById('vouchers-table-tbody').innerHTML.match(/<tr\b/gi) || []).length, 12);
                        }
                    }
                ]
            },
            {
                name: 'Suite 9: Chỉnh Sửa Hóa Đơn & Liên Kết Khách Hàng',
                tests: [
                    {
                        id: 'TC-31',
                        name: 'Store.updateOrder tồn tại và cập nhật được phương thức thanh toán',
                        fn: () => {
                            Store.addOrder({
                                id: 'HD-TEST-EDIT-01', createdAt: Store.formatLocalISO(),
                                totalAmount: 150000, paymentMethod: 'transfer', transferCode: 'TEST_TRANSFER_123',
                                customerName: 'Khách test chuyển khoản', customerPhone: '0911222333', items: []
                            });
                            const updated = Store.updateOrder('HD-TEST-EDIT-01', {
                                paymentMethod: 'cash', transferCode: '', cashGiven: 200000, changeAmount: 50000
                            });
                            assertHelper.isNotNull(updated);
                            assertHelper.equal(updated.paymentMethod, 'cash');
                            assertHelper.equal(updated.cashGiven, 200000);
                        }
                    },
                    {
                        id: 'TC-32',
                        name: 'OrdersModule có đầy đủ hàm xử lý chỉnh sửa hóa đơn',
                        fn: () => {
                            assertHelper.isNotNull(OrdersModule.openEditOrderModal);
                            assertHelper.isNotNull(OrdersModule.saveOrderEdit);
                        }
                    },
                    {
                        id: 'TC-33',
                        name: 'Khách hàng có thể được tra cứu từ hóa đơn để mở modal hồ sơ',
                        fn: () => assertHelper.isNotNull(CustomersModule.openCustomerOrdersModal)
                    }
                ]
            },
            {
                name: 'Suite 10: Nghiệp Vụ Xuất Trả Hàng NCC Tổng Hợp & Quản Lý Trả Hàng',
                tests: [
                    {
                        id: 'TC-34',
                        name: 'Xuất trả hàng tổng hợp (PTH) trừ tồn kho và sinh Phiếu Thu tiền hoàn trong Sổ Quỹ',
                        fn: () => {
                            seedQuickMedicines([
                                { id: 'SP_PTH_34', name: 'Thuốc Trả NCC', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 50000, stockUnits: 25 }
                            ]);
                            const res = Store.returnGeneralPurchaseItems({
                                supplierId: 'NCC001',
                                supplierName: 'Công ty Cổ phần Dược Hậu Giang',
                                returnedItems: [{
                                    medicineId: 'SP_PTH_34', medicineName: 'Thuốc Trả NCC', unit: 'Viên',
                                    quantity: 5, costPrice: 5000, batchNo: 'TEST_LOT', expiryDate: '2027-12-31'
                                }],
                                returnReason: 'Test xuất trả hàng cận date',
                                paymentMethod: 'cash',
                                note: 'Biên bản kiểm kho'
                            });
                            assertHelper.true(res.success);
                            assertHelper.true(res.returnRecord.id.startsWith('PTH'));
                            assertHelper.equal(res.returnRecord.refundTotal, 25000);
                            assertHelper.equal(Store.getMedicineById('SP_PTH_34').stockUnits, 20);
                            const matchedVoucher = Store.getVouchers().find(v => v.refId === res.returnRecord.id);
                            assertHelper.isNotNull(matchedVoucher);
                            assertHelper.equal(matchedVoucher.type, 'receipt');
                        }
                    },
                    {
                        id: 'TC-35',
                        name: 'Chặn xuất trả hàng khi số lượng yêu cầu vượt quá tồn kho khả dụng',
                        fn: () => {
                            seedQuickMedicines([
                                { id: 'SP_PTH_35', name: 'Thuốc Thiếu Tồn', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 50000, stockUnits: 5 }
                            ]);
                            const res = Store.returnGeneralPurchaseItems({
                                supplierId: 'NCC001', supplierName: 'NCC Test',
                                returnedItems: [{
                                    medicineId: 'SP_PTH_35', medicineName: 'Thuốc Thiếu Tồn', unit: 'Viên',
                                    quantity: 100, costPrice: 10000
                                }],
                                returnReason: 'Test quá tồn kho', paymentMethod: 'cash'
                            });
                            assertHelper.false(res.success);
                        }
                    },
                    {
                        id: 'TC-36',
                        name: 'Store.getAllPurchaseReturns tập hợp đầy đủ cả phiếu trả theo đơn nhập (THN) và trả tổng hợp (PTH)',
                        fn: () => {
                            Store.saveStockInOrders([{
                                id: 'PN_36',
                                createdAt: '2026-11-25T09:00:00+07:00',
                                supplierName: 'NCC 36',
                                items: [],
                                returns: [{ id: 'THN_SAMPLE_1', createdAt: '2026-11-25T10:00:00+07:00', refundTotal: 10000, items: [] }]
                            }]);
                            Store.savePurchaseReturns([
                                { id: 'PTH_SAMPLE_1', type: 'general_return', createdAt: '2026-11-25T11:00:00+07:00', refundTotal: 20000, items: [] }
                            ]);
                            const all = Store.getAllPurchaseReturns();
                            assertHelper.equal(all.some(r => r.id === 'THN_SAMPLE_1'), true);
                            assertHelper.equal(all.some(r => r.id === 'PTH_SAMPLE_1'), true);
                        }
                    },
                    {
                        id: 'TC-37',
                        name: 'InventoryModule hỗ trợ đầy đủ các hàm giao diện Sub-Tab Quản Lý Trả Hàng',
                        fn: () => {
                            assertHelper.isNotNull(InventoryModule.switchStockInSubTab);
                            assertHelper.isNotNull(InventoryModule.openGeneralPurchaseReturnModal);
                            assertHelper.isNotNull(InventoryModule.printPurchaseReturn);
                        }
                    },
                    {
                        id: 'TC-38',
                        name: 'InventoryModule.renderMedicineTable() lọc đúng thuốc theo Mã Thuốc',
                        fn: () => {
                            seedQuickMedicines([
                                { id: 'SP_SEARCH_99', name: 'Thuốc Khớp Mã', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 10000, priceBox: 15000, priceBase: 1500, stockUnits: 20, minStock: 5 },
                                { id: 'SP_OTHER_01', name: 'Thuốc Khác', baseUnit: 'Viên', packUnit: 'Hộp', packRatio: 10, costPrice: 10000, priceBox: 15000, priceBase: 1500, stockUnits: 20, minStock: 5 }
                            ]);
                            sb.document.ensureElement('medicine-table-body', 'tbody');
                            InventoryModule.currentFilterCategory = 'all';
                            InventoryModule.currentFilterStatus = 'all';
                            InventoryModule.pageSize = 50;
                            InventoryModule.currentPage = 1;
                            InventoryModule.searchKeyword = 'sp_search_99';
                            InventoryModule.renderMedicineTable();
                            const tbodyHtml = sb.document.getElementById('medicine-table-body').innerHTML;
                            assertHelper.equal(tbodyHtml.includes('SP_SEARCH_99'), true);
                            assertHelper.equal(tbodyHtml.includes('SP_OTHER_01'), false);
                        }
                    }
                ]
            }
        ]
    };
}

module.exports = { getQuick38Suites };
