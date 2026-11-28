/**
 * MedicaPharmacy - Orders Management Module
 * Quản lý lịch sử hóa đơn bán thuốc
 * Tách biệt rõ ràng ĐƠN TIỀN MẶT và ĐƠN CHUYỂN KHOẢN
 */

const OrdersModule = {
    currentTab: 'all', // 'all', 'cash', 'transfer', 'returns'
    timeFilter: 'this_month', // 'today', 'yesterday', 'last_7_days', 'this_month', 'all', 'custom'
    dateFrom: '',
    dateTo: '',
    searchKeyword: '',
    currentPage: 1,
    pageSize: 25,
    selectedOrder: null,
    pendingCancelOrderId: null,
    pendingReturnOrderId: null,
    aggregateReturnCart: [],
    searchMedicineTimeout: null,

    init() {
        this.bindEvents();
        this.setTab('all');
        this.updateTabSummaryCards();

        Store.on('orders:changed', () => {
            const sec = document.getElementById('section-orders');
            if (sec && !sec.classList.contains('hidden')) {
                this.renderOrdersTable();
                this.updateTabSummaryCards();
            }
        });
    },

    bindEvents() {
        // Tìm kiếm đơn hàng (có debounce 150ms chống lag trên 15.000+ đơn)
        const searchInput = document.getElementById('orders-search-input');
        if (searchInput) {
            let searchTimer = null;
            searchInput.addEventListener('input', (e) => {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(() => {
                    this.searchKeyword = e.target.value.trim().toLowerCase();
                    this.currentPage = 1;
                    this.renderOrdersTable();
                    this.updateTabSummaryCards();
                }, 150);
            });
        }

        // Lọc theo mốc thời gian
        const timeSelect = document.getElementById('orders-time-filter');
        if (timeSelect) {
            timeSelect.addEventListener('change', (e) => {
                this.timeFilter = e.target.value;
                this.currentPage = 1;
                const customDiv = document.getElementById('orders-custom-dates');
                if (customDiv) {
                    if (e.target.value === 'custom') {
                        customDiv.classList.remove('hidden');
                        const dateFromInput = document.getElementById('orders-date-from');
                        const dateToInput = document.getElementById('orders-date-to');
                        if (dateFromInput && !dateFromInput.value) {
                            const now = new Date();
                            const todayStr = AppUtils.getLocalDateStr(now);
                            const firstDayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
                            dateFromInput.value = firstDayStr;
                            this.dateFrom = firstDayStr;
                        } else if (dateFromInput) {
                            this.dateFrom = dateFromInput.value;
                        }
                        if (dateToInput && !dateToInput.value) {
                            const now = new Date();
                            const todayStr = AppUtils.getLocalDateStr(now);
                            dateToInput.value = todayStr;
                            this.dateTo = todayStr;
                        } else if (dateToInput) {
                            this.dateTo = dateToInput.value;
                        }
                    } else {
                        customDiv.classList.add('hidden');
                    }
                }
                this.renderOrdersTable();
                this.updateTabSummaryCards();
            });
        }

        const dateFromInput = document.getElementById('orders-date-from');
        if (dateFromInput) {
            dateFromInput.addEventListener('change', (e) => {
                this.dateFrom = e.target.value;
                this.currentPage = 1;
                this.renderOrdersTable();
                this.updateTabSummaryCards();
            });
        }

        const dateToInput = document.getElementById('orders-date-to');
        if (dateToInput) {
            dateToInput.addEventListener('change', (e) => {
                this.dateTo = e.target.value;
                this.currentPage = 1;
                this.renderOrdersTable();
                this.updateTabSummaryCards();
            });
        }
    },

    setTab(tab) {
        this.currentTab = tab;
        this.currentPage = 1;

        // Cập nhật giao diện tab buttons với highlight & gạch chân rõ nét
        const tabAll = document.getElementById('tab-btn-orders-all');
        const tabCash = document.getElementById('tab-btn-orders-cash');
        const tabTransfer = document.getElementById('tab-btn-orders-transfer');
        const tabReturns = document.getElementById('tab-btn-orders-returns');

        if (tabAll) tabAll.className = 'tab-filter-btn' + (tab === 'all' ? ' active-emerald' : '');
        if (tabCash) tabCash.className = 'tab-filter-btn' + (tab === 'cash' ? ' active-amber' : '');
        if (tabTransfer) tabTransfer.className = 'tab-filter-btn' + (tab === 'transfer' ? ' active-blue' : '');
        if (tabReturns) tabReturns.className = 'tab-filter-btn' + (tab === 'returns' ? ' active-amber' : '');

        this.renderOrdersTable();
    },

    getFilteredOrders() {
        let orders = Store.getOrders();

        // 1. Lọc theo Tab (Tất cả / Tiền mặt / Chuyển khoản / Đơn trả hàng)
        if (this.currentTab === 'cash') {
            orders = orders.filter(o => o.paymentMethod === 'cash');
        } else if (this.currentTab === 'transfer') {
            orders = orders.filter(o => o.paymentMethod === 'transfer');
        } else if (this.currentTab === 'returns') {
            orders = orders.filter(o => o.isReturn || o.orderType === 'return' || (o.returns && o.returns.length > 0) || o.returnStatus === 'fully_returned' || o.returnStatus === 'partially_returned');
        }

        // 2. Lọc theo Thời gian
        orders = orders.filter(o => AppUtils.matchesTimeFilter(o.createdAt, this.timeFilter, this.dateFrom, this.dateTo));

        // 3. Lọc theo từ khóa tìm kiếm
        if (this.searchKeyword) {
            const q = this.searchKeyword;
            orders = orders.filter(o => 
                (o.id && o.id.toLowerCase().includes(q)) ||
                (o.customerName && o.customerName.toLowerCase().includes(q)) ||
                (o.customerPhone && o.customerPhone.includes(q)) ||
                (o.transferCode && o.transferCode.toLowerCase().includes(q)) ||
                (o.items && o.items.some(i => i.medicineName && i.medicineName.toLowerCase().includes(q)))
            );
        }

        return orders;
    },

    updateTabSummaryCards() {
        const allOrders = Store.getOrders();
        
        // 1. Chỉ tính các đơn không bị hủy
        let validOrders = allOrders.filter(o => !o.isCancelled);

        // 2. Lọc theo mốc thời gian đang chọn
        validOrders = validOrders.filter(o => AppUtils.matchesTimeFilter(o.createdAt, this.timeFilter, this.dateFrom, this.dateTo));

        // 3. Lọc theo từ khóa tìm kiếm (nếu có)
        if (this.searchKeyword) {
            const q = this.searchKeyword;
            validOrders = validOrders.filter(o => 
                (o.id && o.id.toLowerCase().includes(q)) ||
                (o.customerName && o.customerName.toLowerCase().includes(q)) ||
                (o.customerPhone && o.customerPhone.includes(q)) ||
                (o.transferCode && o.transferCode.toLowerCase().includes(q)) ||
                (o.items && o.items.some(i => i.medicineName && i.medicineName.toLowerCase().includes(q)))
            );
        }

        const cashOrders = validOrders.filter(o => o.paymentMethod === 'cash');
        const transferOrders = validOrders.filter(o => o.paymentMethod === 'transfer');
        const returnOrders = validOrders.filter(o => o.isReturn || o.orderType === 'return' || (o.returns && o.returns.length > 0) || o.returnStatus === 'fully_returned' || o.returnStatus === 'partially_returned');

        let totalCashAmount = 0;
        let totalTransferAmount = 0;

        validOrders.forEach(o => {
            const isCash = o.paymentMethod === 'cash';
            if (o.isReturn || o.orderType === 'return') {
                const refund = o.totalRefund || o.totalAmount || 0;
                if (isCash) totalCashAmount -= refund;
                else totalTransferAmount -= refund;
            } else {
                const rawAmount = o.totalAmount || 0;
                const refundAmount = o.totalRefunded || 0;
                if (isCash) {
                    totalCashAmount += rawAmount;
                } else {
                    totalTransferAmount += rawAmount;
                }
                if (refundAmount > 0) {
                    if (Array.isArray(o.returns) && o.returns.length > 0) {
                        let attributed = 0;
                        o.returns.forEach(ret => {
                            const rAmt = ret ? (ret.refundTotal || 0) : 0;
                            if (rAmt <= 0) return;
                            attributed += rAmt;
                            if (ret.refundMethod === 'transfer') {
                                totalTransferAmount -= rAmt;
                            } else {
                                totalCashAmount -= rAmt;
                            }
                        });
                        const remainder = refundAmount - attributed;
                        if (remainder > 0) {
                            if (isCash) totalCashAmount -= remainder;
                            else totalTransferAmount -= remainder;
                        }
                    } else {
                        if (isCash) totalCashAmount -= refundAmount;
                        else totalTransferAmount -= refundAmount;
                    }
                }
            }
        });
        const totalAllAmount = totalCashAmount + totalTransferAmount;

        // Update badge counts trên tabs tương ứng theo bộ lọc
        const badgeAll = document.getElementById('badge-count-all');
        const badgeCash = document.getElementById('badge-count-cash');
        const badgeTransfer = document.getElementById('badge-count-transfer');
        const badgeReturns = document.getElementById('badge-count-returns');

        if (badgeAll) badgeAll.innerText = validOrders.length;
        if (badgeCash) badgeCash.innerText = cashOrders.length;
        if (badgeTransfer) badgeTransfer.innerText = transferOrders.length;
        if (badgeReturns) badgeReturns.innerText = returnOrders.length;

        // Update thẻ thống kê trên cùng trang Đơn Hàng tương ứng theo bộ lọc
        const cardTotalAll = document.getElementById('card-orders-total-all');
        const cardTotalCash = document.getElementById('card-orders-total-cash');
        const cardTotalTransfer = document.getElementById('card-orders-total-transfer');

        if (cardTotalAll) cardTotalAll.innerText = AppUtils.formatVND(totalAllAmount);
        if (cardTotalCash) cardTotalCash.innerText = AppUtils.formatVND(totalCashAmount);
        if (cardTotalTransfer) cardTotalTransfer.innerText = AppUtils.formatVND(totalTransferAmount);
    },

    // --- PHÂN TRANG HÓA ĐƠN ---
    changePageSize(newSize) {
        this.pageSize = (newSize === 'all') ? 'all' : parseInt(newSize, 10);
        this.currentPage = 1;
        this.renderOrdersTable();
    },

    goToPage(page) {
        this.currentPage = page;
        this.renderOrdersTable();
    },

    renderPaginationControls(total, totalPages, startIdx, count) {
        const pageInfoEl = document.getElementById('orders-page-info');
        const badgeTotal = document.getElementById('orders-count-badge');
        const btnsEl = document.getElementById('orders-pagination-buttons');
        
        if (badgeTotal) badgeTotal.innerText = total;

        if (pageInfoEl) {
            if (total === 0) {
                pageInfoEl.innerText = "0";
            } else {
                pageInfoEl.innerText = `${startIdx + 1} - ${startIdx + count}`;
            }
        }

        if (!btnsEl) return;

        if (this.pageSize === 'all' || totalPages <= 1) {
            btnsEl.innerHTML = '';
            return;
        }

        const cur = this.currentPage;
        let html = '';

        html += `
            <button onclick="OrdersModule.goToPage(1)" ${cur <= 1 ? 'disabled' : ''} 
                    class="p-1 px-2 rounded border border-slate-200 text-xs font-bold ${cur <= 1 ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-50' : 'bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 cursor-pointer'} transition" 
                    title="Về trang đầu">
                «
            </button>
        `;

        html += `
            <button onclick="OrdersModule.goToPage(${cur - 1})" ${cur <= 1 ? 'disabled' : ''} 
                    class="p-1 px-2.5 rounded border border-slate-200 text-xs font-bold ${cur <= 1 ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-50' : 'bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 cursor-pointer'} transition" 
                    title="Trang trước">
                ‹
            </button>
        `;

        let startPage = Math.max(1, cur - 2);
        let endPage = Math.min(totalPages, startPage + 4);
        if (endPage - startPage < 4) {
            startPage = Math.max(1, endPage - 4);
        }

        for (let p = startPage; p <= endPage; p++) {
            if (p === cur) {
                html += `
                    <button class="p-1 px-2.5 rounded bg-emerald-600 text-white text-xs font-black shadow-xs cursor-default">
                        ${p}
                    </button>
                `;
            } else {
                html += `
                    <button onclick="OrdersModule.goToPage(${p})" 
                            class="p-1 px-2.5 rounded bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-slate-200 text-xs font-bold transition cursor-pointer">
                        ${p}
                    </button>
                `;
            }
        }

        html += `
            <button onclick="OrdersModule.goToPage(${cur + 1})" ${cur >= totalPages ? 'disabled' : ''} 
                    class="p-1 px-2.5 rounded border border-slate-200 text-xs font-bold ${cur >= totalPages ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-50' : 'bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 cursor-pointer'} transition" 
                    title="Trang sau">
                ›
            </button>
        `;

        html += `
            <button onclick="OrdersModule.goToPage(${totalPages})" ${cur >= totalPages ? 'disabled' : ''} 
                    class="p-1 px-2 rounded border border-slate-200 text-xs font-bold ${cur >= totalPages ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-50' : 'bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 cursor-pointer'} transition" 
                    title="Đến trang cuối">
                »
            </button>
        `;

        btnsEl.innerHTML = html;
    },

    calculateOrderCost(order) {
        if (!order || order.isCancelled) return 0;
        if (order.isReturn || order.orderType === 'return') {
            return Math.round(order.totalCost || 0);
        }

        const lineReturnedMap = {};
        const legacyReturnedTracker = {};
        (order.returns || []).forEach(r => {
            (r.items || []).forEach(ri => {
                if (typeof ri.lineIndex === 'number' && ri.lineIndex >= 0) {
                    lineReturnedMap[ri.lineIndex] = (lineReturnedMap[ri.lineIndex] || 0) + (parseFloat(ri.quantity) || 0);
                } else {
                    const key = `${ri.medicineId || ri.medicineCode}_${ri.unit}`;
                    legacyReturnedTracker[key] = (legacyReturnedTracker[key] || 0) + (parseFloat(ri.quantity) || 0);
                }
            });
        });

        let totalCost = 0;
        (order.items || []).forEach((item, idx) => {
            let rawQty = (typeof item.quantity === 'number') ? item.quantity : Number(item.quantity);
            const lineVal = (typeof item.total === 'number') ? item.total : (item.lineTotal || 0);
            if (isNaN(rawQty) || (rawQty <= 0 && lineVal > 0 && item.price > 0)) {
                rawQty = item.price > 0 ? (lineVal / item.price) : 0;
            }

            let returnedQty = lineReturnedMap[idx] || 0;
            const key = `${item.medicineId || item.medicineCode}_${item.unit}`;
            const legacyAvail = legacyReturnedTracker[key] || 0;
            if (legacyAvail > 0 && returnedQty < rawQty) {
                const need = Math.max(0, rawQty - returnedQty);
                const take = Math.min(need, legacyAvail);
                returnedQty += take;
                legacyReturnedTracker[key] = Math.max(0, legacyAvail - take);
            }

            const netQty = Math.max(0, rawQty - returnedQty);

            // Ưu tiên giá vốn chốt tại thời điểm bán (order.items[].costPrice, bao gồm cả giá vốn 0đ hợp lệ)
            let unitCost = null;
            if (typeof item.costPrice === 'number' && !isNaN(item.costPrice)) {
                unitCost = item.costPrice;
            } else {
                const med = Store.getMedicineById(item.medicineId) || (Store._medicineMap ? (Store._medicineMap[item.medicineCode] || Store._medicineMap[item.medicineId]) : null);
                unitCost = med ? Store.getMedicineUnitCost(med, item.unit) : 0;
            }
            totalCost += unitCost * netQty;
        });
        return Math.round(totalCost);
    },

    renderOrdersTable() {
        const tbody = document.getElementById('orders-table-tbody');
        if (!tbody) return;

        const isAdmin = !window.AuthModule || AuthModule.isAdmin();
        const thCost = document.getElementById('th-orders-cost');
        const thProfit = document.getElementById('th-orders-profit');
        if (thCost) thCost.classList.toggle('hidden', !isAdmin);
        if (thProfit) thProfit.classList.toggle('hidden', !isAdmin);

        const orders = this.getFilteredOrders();
        const total = orders.length;

        if (total === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="${isAdmin ? 10 : 8}" class="text-center py-12 text-slate-400">
                        <i data-lucide="receipt-text" class="w-10 h-10 mx-auto mb-2 opacity-50"></i>
                        Không có hóa đơn nào thỏa mãn điều kiện lọc.
                    </td>
                </tr>
            `;
            this.renderPaginationControls(0, 1, 0, 0);
            if (window.lucide) lucide.createIcons();
            return;
        }

        const totalPages = (this.pageSize === 'all') ? 1 : Math.max(1, Math.ceil(total / this.pageSize));
        if (this.currentPage > totalPages) this.currentPage = totalPages;
        if (this.currentPage < 1) this.currentPage = 1;

        let displayedOrders = orders;
        let startIdx = 0;
        if (this.pageSize !== 'all') {
            startIdx = (this.currentPage - 1) * this.pageSize;
            displayedOrders = orders.slice(startIdx, startIdx + this.pageSize);
        }

        this.renderPaginationControls(total, totalPages, startIdx, displayedOrders.length);

        const canCancelOrReturn = !window.AuthModule || AuthModule.canCancelOrReturnOrder();
        let html = '';
        displayedOrders.forEach((o, idx) => {
            const isCash = o.paymentMethod === 'cash';
            const isCancelled = o.isCancelled;

            // Xử lý riêng giao diện cho Phiếu Trả Hàng Tổng Hợp
            const isReturnOrder = !!(o.isReturn || o.orderType === 'return');
            if (isReturnOrder) {
                const totalRefund = o.totalRefund || o.totalAmount || 0;
                const returnCost = o.totalCost || 0;

                let methodBadge = '';
                if (isCash) {
                    methodBadge = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        <i data-lucide="banknote" class="w-3.5 h-3.5"></i> Hoàn tiền mặt
                    </span>`;
                } else {
                    methodBadge = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-300">
                        <i data-lucide="qr-code" class="w-3.5 h-3.5"></i> Hoàn chuyển khoản
                    </span>`;
                }

                const statusBadge = `<span class="px-2 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">ĐÃ HOÀN TRẢ</span>`;
                const itemsSummary = (o.items || []).map(i => `${i.medicineName} (${i.quantity} ${i.unit})`).join(', ');

                // Customer info
                const custPhone = (o.customerPhone || '').trim();
                const custName = (o.customerName || '').trim();
                const isRetail = !custPhone && (!custName || custName.toLowerCase() === 'khách vãng lai' || custName.toLowerCase() === 'khách lẻ');

                let customerCellHtml = '';
                if (!isRetail) {
                    const safeCustLookup = (custPhone || o.customerId || custName).replace(/'/g, "\\'");
                    customerCellHtml = `
                        <button type="button" 
                                onclick="CustomersModule.openCustomerOrdersModal('${safeCustLookup}')"
                                class="font-semibold text-slate-800 hover:text-emerald-700 hover:underline cursor-pointer text-left transition flex items-center gap-1 group"
                                title="Bấm để xem hồ sơ và lịch sử đơn hàng của khách">
                            <span>${AppUtils.escapeHtml(custName || 'Khách hàng')}</span>
                            <i data-lucide="user-check" class="w-3.5 h-3.5 text-emerald-600 opacity-60 group-hover:opacity-100"></i>
                        </button>
                        ${custPhone ? `<div class="text-xs text-slate-500 font-mono mt-0.5">${AppUtils.escapeHtml(custPhone)}</div>` : ''}
                    `;
                } else {
                    customerCellHtml = `<div class="font-semibold text-slate-500">Khách lẻ</div>`;
                }

                html += `
                    <tr class="border-b border-amber-100 hover:bg-amber-50/40 transition text-sm bg-amber-50/20">
                        <td class="py-3 px-3 text-center text-slate-400 font-mono text-xs">${startIdx + idx + 1}</td>
                        <td class="py-3 px-3">
                            <div class="font-mono font-bold text-amber-700 text-sm hover:text-amber-900 cursor-pointer flex items-center gap-1" onclick="OrdersModule.openReturnOrderDetails('${o.id}')" title="Bấm để xem chi tiết phiếu trả hàng">
                                <span>${o.id}</span>
                                <i data-lucide="external-link" class="w-3.5 h-3.5 opacity-60"></i>
                            </div>
                            <div class="text-[11px] text-slate-400">${AppUtils.formatDateTime(o.createdAt)}</div>
                            <div class="inline-flex items-center gap-0.5 text-[10px] text-amber-700 font-bold bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200 mt-0.5">
                                <i data-lucide="rotate-ccw" class="w-3 h-3"></i> Trả hàng tổng hợp
                            </div>
                        </td>
                        <td class="py-3 px-3">
                            ${methodBadge}
                        </td>
                        <td class="py-3 px-3">
                            ${customerCellHtml}
                        </td>
                        <td class="py-3 px-3">
                            <div class="text-xs text-slate-600 line-clamp-1 max-w-xs" title="${AppUtils.escapeHtml(itemsSummary)}">${AppUtils.escapeHtml(itemsSummary)}</div>
                            <div class="text-[11px] text-slate-400 mt-0.5">Dược sĩ: ${AppUtils.escapeHtml(o.pharmacist || 'admin')} • Lý do: ${AppUtils.escapeHtml(o.reason || 'Trả hàng')}</div>
                        </td>
                        <td class="py-3 px-3 text-right">
                            <div class="font-bold text-rose-600 text-sm font-mono">-${AppUtils.formatVND(totalRefund)}</div>
                            <div class="text-[10px] text-rose-500 font-medium">Hoàn khách</div>
                        </td>
                        ${isAdmin ? `
                        <td class="py-3 px-3 text-right font-mono text-xs">
                            <div class="font-medium text-slate-500 font-mono">-${AppUtils.formatVND(returnCost)}</div>
                            <div class="text-[10px] text-slate-400 font-sans">Giảm vốn kho</div>
                        </td>
                        <td class="py-3 px-3 text-right font-mono text-xs">
                            <div class="font-bold text-rose-700">-${AppUtils.formatVND(totalRefund - returnCost)}</div>
                            <div class="text-[10px] text-slate-400 font-sans">Giảm lợi nhuận</div>
                        </td>` : ''}
                        <td class="py-3 px-3 text-center">
                            ${statusBadge}
                        </td>
                        <td class="py-3 px-3 text-center">
                            <div class="flex items-center justify-center gap-1">
                                <button onclick="OrdersModule.openReturnOrderDetails('${o.id}')" title="Xem chi tiết phiếu trả hàng" class="p-1.5 text-amber-600 hover:text-amber-800 hover:bg-amber-50 rounded transition cursor-pointer">
                                    <i data-lucide="eye" class="w-4 h-4"></i>
                                </button>
                                <button onclick="OrdersModule.printReturnOrder('${o.id}')" title="In phiếu trả hàng" class="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded transition cursor-pointer">
                                    <i data-lucide="printer" class="w-4 h-4"></i>
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
                return;
            }

            const hasReturn = o.returns && o.returns.length > 0;
            const isFullyReturned = o.returnStatus === 'fully_returned';

            const orderCost = isAdmin ? this.calculateOrderCost(o) : 0;
            const netRevenue = isCancelled ? 0 : Math.max(0, (o.totalAmount || 0) - (o.totalRefunded || 0));
            const profit = isCancelled ? 0 : (netRevenue - orderCost);
            const profitMargin = (netRevenue > 0 && !isCancelled) ? ((profit / netRevenue) * 100).toFixed(1) : 0;

            let methodBadge = '';
            if (isCash) {
                methodBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-amber-800 bg-amber-50/70 border border-amber-200/60">
                    <i data-lucide="banknote" class="w-3 h-3 text-amber-600"></i> Tiền mặt
                </span>`;
            } else {
                methodBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-sky-800 bg-sky-50/70 border border-sky-200/60">
                    <i data-lucide="qr-code" class="w-3 h-3 text-sky-600"></i> Chuyển khoản
                </span>`;
            }

            let statusBadge = '';
            if (isCancelled) {
                statusBadge = '<span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-500">Đã hủy</span>';
            } else if (isFullyReturned) {
                statusBadge = `<span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-purple-50 text-purple-700 border border-purple-200/60" title="Đã hoàn trả toàn bộ ${AppUtils.formatVND(o.totalRefunded || 0)}">Đã trả hết</span>`;
            } else if (o.returnStatus === 'partially_returned') {
                statusBadge = `<span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/60" title="Đã hoàn trả ${AppUtils.formatVND(o.totalRefunded || 0)}">Trả 1 phần</span>`;
            } else {
                statusBadge = '<span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/60">Hoàn tất</span>';
            }

            const itemsSummary = (o.items || []).map(i => `${i.medicineName} (${i.quantity} ${i.unit})`).join(', ');

            // Cột Khách Hàng: click vào tên để xem thông tin & lịch sử khách hàng
            const custPhone = (o.customerPhone || '').trim();
            const custName = (o.customerName || '').trim();
            const isRetail = !custPhone && (!custName || custName.toLowerCase() === 'khách vãng lai' || custName.toLowerCase() === 'khách lẻ');

            let customerCellHtml = '';
            if (!isRetail) {
                const safeCustLookup = (custPhone || o.customerId || custName).replace(/'/g, "\\'");
                customerCellHtml = `
                    <button type="button" 
                            onclick="CustomersModule.openCustomerOrdersModal('${safeCustLookup}')"
                            class="font-medium text-slate-900 hover:text-emerald-700 hover:underline cursor-pointer text-left transition flex items-center gap-1 group text-[13px]"
                            title="Bấm để xem hồ sơ và lịch sử đơn hàng của khách">
                        <span>${AppUtils.escapeHtml(custName || 'Khách hàng')}</span>
                        <i data-lucide="user-check" class="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-600 opacity-60 group-hover:opacity-100 transition"></i>
                    </button>
                    ${custPhone ? `<div class="text-xs text-slate-600 mt-0.5">${AppUtils.escapeHtml(custPhone)}</div>` : ''}
                    ${o.pointsEarned ? `<div class="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200/70 px-1.5 py-0.2 rounded-md mt-0.5">⭐ +${o.pointsEarned}đ</div>` : ''}
                `;
            } else {
                customerCellHtml = `
                    <div class="text-slate-900 text-[13px] font-normal">Khách lẻ</div>
                `;
            }

            html += `
                <tr class="border-b border-slate-100 hover:bg-slate-50/80 transition-colors text-[13px] ${isCancelled ? 'opacity-50 bg-slate-50/80 line-through' : ''}">
                    <td class="py-3.5 px-3 text-center text-slate-500 text-[13px] tabular-nums">${startIdx + idx + 1}</td>
                    <td class="py-3.5 px-3">
                        <div class="font-medium text-slate-900 text-[13px] hover:text-emerald-700 cursor-pointer" onclick="OrdersModule.openOrderDetails('${o.id}')" title="Bấm để xem chi tiết hóa đơn">${o.id}</div>
                        <div class="text-xs text-slate-600 mt-0.5">${AppUtils.formatDateTime(o.createdAt)}</div>
                    </td>
                    <td class="py-3.5 px-3">
                        ${methodBadge}
                        ${o.transferCode ? `<div class="text-xs text-slate-600 mt-1">Mã GD: ${AppUtils.escapeHtml(o.transferCode)}</div>` : ''}
                    </td>
                    <td class="py-3.5 px-3">
                        ${customerCellHtml}
                    </td>
                    <td class="py-3.5 px-3">
                        <div class="text-[13px] text-slate-900 line-clamp-1 max-w-xs" title="${AppUtils.escapeHtml(itemsSummary)}">${AppUtils.escapeHtml(itemsSummary)}</div>
                        <div class="text-xs text-slate-600 mt-0.5">Dược sĩ: ${AppUtils.escapeHtml(o.pharmacist || '---')}</div>
                    </td>
                    <td class="py-3.5 px-3 text-right">
                        <div class="font-semibold text-slate-900 text-[13px] tabular-nums">${AppUtils.formatVND(o.totalAmount)}</div>
                        ${hasReturn ? `<div class="text-xs text-rose-600 font-medium">Đã hoàn: -${AppUtils.formatVND(o.totalRefunded)}</div>` : ''}
                        ${isCash && o.changeAmount > 0 && !hasReturn ? `<div class="text-xs text-slate-600">Thối: ${AppUtils.formatVND(o.changeAmount)}</div>` : ''}
                    </td>
                    ${isAdmin ? `
                    <td class="py-3.5 px-3 text-right text-slate-800 text-[13px] tabular-nums">
                        ${isCancelled ? '<span class="text-slate-400">0 đ</span>' : AppUtils.formatVND(orderCost)}
                    </td>
                    <td class="py-3.5 px-3 text-right text-[13px] tabular-nums">
                        ${isCancelled ? '<span class="text-slate-400">0 đ</span>' : `
                            <div class="font-semibold ${profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}">
                                ${AppUtils.formatVND(profit)}
                            </div>
                            <div class="text-xs text-slate-600 font-medium">${profitMargin}%</div>
                        `}
                    </td>` : ''}
                    <td class="py-3.5 px-3 text-center">
                        ${statusBadge}
                    </td>
                    <td class="py-3.5 px-3 text-center">
                        <div class="flex items-center justify-center gap-1">
                            <button onclick="OrdersModule.reprintOrder('${o.id}')" title="In lại hóa đơn" class="p-1.5 text-slate-700 hover:text-sky-600 hover:bg-sky-50 rounded-lg transition ghost-btn cursor-pointer">
                                <i data-lucide="printer" class="w-4 h-4"></i>
                            </button>
                            ${!isCancelled ? `
                            <button onclick="OrdersModule.openEditOrderModal('${o.id}')" title="Chỉnh sửa hóa đơn" class="p-1.5 text-slate-700 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition ghost-btn cursor-pointer">
                                <i data-lucide="edit-3" class="w-4 h-4"></i>
                            </button>` : ''}
                            ${canCancelOrReturn && !isCancelled && !isFullyReturned ? `
                            <button onclick="OrdersModule.openReturnModal('${o.id}')" title="Khách trả thuốc & trừ quỹ tiền mặt" class="p-1.5 text-slate-700 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition ghost-btn cursor-pointer">
                                <i data-lucide="corner-down-left" class="w-4 h-4"></i>
                            </button>` : ''}
                            ${canCancelOrReturn && !isCancelled ? `
                            <button onclick="OrdersModule.openCancelModal('${o.id}')" title="Hủy hóa đơn & hoàn kho" class="p-1.5 text-slate-700 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition ghost-btn cursor-pointer">
                                <i data-lucide="x-circle" class="w-4 h-4"></i>
                            </button>` : ''}
                        </div>
                    </td>
                </tr>
            `;
        });

        tbody.innerHTML = html;
        if (window.lucide) lucide.createIcons();
    },

    openOrderDetailsModal(orderId) {
        this.openOrderDetails(orderId);
    },

    openOrderDetails(orderId) {
        const order = Store.getOrderById(orderId);
        if (!order) return;

        this.selectedOrder = order;
        const modal = document.getElementById('modal-order-details');
        const body = document.getElementById('order-details-body');
        if (!modal || !body) return;

        // Luôn nâng z-index lên cao nhất để nổi lên trên bất kỳ cửa sổ nào mở nó
        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        } else {
            window._modalTopZIndex = Math.max(window._modalTopZIndex || 110, 110) + 10;
            modal.style.zIndex = window._modalTopZIndex;
        }

        const isCash = order.paymentMethod === 'cash';
        const hasReturns = order.returns && order.returns.length > 0;
        const isFullyReturned = order.returnStatus === 'fully_returned';
        const canCancelOrReturn = !window.AuthModule || AuthModule.canCancelOrReturnOrder();
        const isAdmin = !window.AuthModule || AuthModule.isAdmin();
        const netTotal = Math.max(0, (order.totalAmount || 0) - (order.totalRefunded || 0));

        const orderCost = isAdmin ? this.calculateOrderCost(order) : 0;
        const netRevenue = order.isCancelled ? 0 : netTotal;
        const profit = order.isCancelled ? 0 : (netRevenue - orderCost);
        const profitMargin = (netRevenue > 0 && !order.isCancelled) ? ((profit / netRevenue) * 100).toFixed(1) : 0;

        let itemsHtml = '';
        const lineReturnedMap = {};
        const legacyReturnedTracker = {};
        (order.returns || []).forEach(r => {
            (r.items || []).forEach(ri => {
                if (typeof ri.lineIndex === 'number' && ri.lineIndex >= 0) {
                    lineReturnedMap[ri.lineIndex] = (lineReturnedMap[ri.lineIndex] || 0) + (parseFloat(ri.quantity) || 0);
                } else {
                    const key = `${ri.medicineId || ri.medicineCode}_${ri.unit}`;
                    legacyReturnedTracker[key] = (legacyReturnedTracker[key] || 0) + (parseFloat(ri.quantity) || 0);
                }
            });
        });

        (order.items || []).forEach((item, i) => {
            const rawQty = (typeof item.quantity === 'number') ? item.quantity : (parseFloat(item.quantity) || 0);
            let returnedQty = lineReturnedMap[i] || 0;
            const key = `${item.medicineId || item.medicineCode}_${item.unit}`;
            const legacyAvail = legacyReturnedTracker[key] || 0;
            if (legacyAvail > 0 && returnedQty < rawQty) {
                const need = Math.max(0, rawQty - returnedQty);
                const take = Math.min(need, legacyAvail);
                returnedQty += take;
                legacyReturnedTracker[key] = Math.max(0, legacyAvail - take);
            }

            const med = Store.getMedicineById(item.medicineId) || Store.getMedicines().find(m => m.name === item.medicineName);
            const medId = med ? med.id : item.medicineId;
            const stockDisplay = med ? AppUtils.formatStockUnitsDisplay(med) : 'Chưa rõ';

            const itemLineTotal = (item.total !== undefined) ? item.total : 
                ((item.lineTotal !== undefined) ? item.lineTotal : ((item.price || item.unitPrice || 0) * (item.quantity ?? 1)));

            const safeMedId = AppUtils.escapeHtml(item.medicineId || medId || '');
            const safeMedName = AppUtils.escapeHtml(item.medicineName || '');
            const safeUsage = AppUtils.escapeHtml(item.usage || '');
            const safeUnit = AppUtils.escapeHtml(item.unit || '');

            itemsHtml += `
                <tr class="border-b border-slate-100 text-xs hover:bg-slate-50/70 transition">
                    <td class="py-2.5 px-2 text-center text-slate-400 font-mono">${i + 1}</td>
                    <td class="py-2.5 px-2">
                        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                            <button type="button" onclick="OrdersModule.viewMedicineWarehouseDetails('${safeMedId}')" 
                                class="text-left font-bold text-emerald-700 hover:text-emerald-900 hover:underline inline-flex items-center gap-1.5 group cursor-pointer flex-wrap" 
                                title="Nhấn để xem số lượng tồn kho & toàn bộ lịch sử xuất/nhập/bán của thuốc này">
                                <span class="font-mono text-[11px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">${safeMedId}</span>
                                <span class="text-xs sm:text-sm font-bold">${safeMedName}</span>
                                <i data-lucide="external-link" class="w-3.5 h-3.5 opacity-70 group-hover:opacity-100 text-emerald-600 shrink-0"></i>
                            </button>
                            <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 w-fit cursor-pointer hover:bg-emerald-100 transition" onclick="OrdersModule.viewMedicineWarehouseDetails('${safeMedId}')" title="Tồn kho thực tế trong hệ thống">
                                <i data-lucide="boxes" class="w-3 h-3 text-emerald-600"></i>
                                <span>Tồn: ${stockDisplay}</span>
                            </span>
                        </div>
                        ${item.usage ? `<div class="italic text-[11px] text-slate-500 mt-0.5">${safeUsage}</div>` : ''}
                    </td>
                    <td class="py-2.5 px-2 text-center font-semibold text-slate-700">
                        ${item.quantity} ${safeUnit}
                        ${returnedQty > 0 ? `<div class="text-[10px] text-rose-600 font-bold">(Đã trả: ${returnedQty} ${safeUnit})</div>` : ''}
                    </td>
                    <td class="py-2.5 px-2 text-right">${AppUtils.formatVND(item.price || item.unitPrice || 0)}</td>
                    <td class="py-2.5 px-2 text-right font-bold text-emerald-700">${AppUtils.formatVND(itemLineTotal)}</td>
                </tr>
            `;
        });

        // Bảng lịch sử trả hàng nếu có
        let returnsHtml = '';
        if (hasReturns) {
            returnsHtml = `
                <div class="bg-amber-50/80 border border-amber-200 rounded-xl p-3 space-y-2">
                    <div class="flex items-center justify-between text-xs font-bold text-amber-900 border-b border-amber-200 pb-1.5">
                        <span class="flex items-center gap-1.5">
                            <i data-lucide="corner-down-left" class="w-4 h-4 text-amber-600"></i>
                            LỊCH SỬ TRẢ HÀNG & HOÀN TIỀN MẶT
                        </span>
                        <span class="text-rose-700 font-black">Tổng hoàn: -${AppUtils.formatVND(order.totalRefunded)}</span>
                    </div>
                    <div class="space-y-1.5 divide-y divide-amber-100 text-xs">
                        ${order.returns.map((ret, rIdx) => {
                            const rItems = (ret.items || []).map(ri => `${ri.medicineName} (${ri.quantity} ${ri.unit})`).join(', ');
                            return `
                                <div class="pt-1.5 text-slate-700">
                                    <div class="flex justify-between font-semibold">
                                        <span>#${rIdx + 1} • ${AppUtils.formatDateTime(ret.createdAt)}</span>
                                        <span class="text-rose-700 font-bold">-${AppUtils.formatVND(ret.refundTotal)} (Trừ quỹ tiền mặt)</span>
                                    </div>
                                    <div class="text-[11px] text-slate-600 mt-0.5">Thuốc trả: ${AppUtils.escapeHtml(rItems)}</div>
                                    <div class="text-[11px] text-slate-500 italic">Lý do: ${AppUtils.escapeHtml(ret.reason || 'Khách trả hàng')} • Dược sĩ: ${AppUtils.escapeHtml(ret.pharmacist || '---')}</div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            `;
        }

        body.innerHTML = `
            <div class="space-y-4 text-sm">
                <div class="flex justify-between items-start pb-3 border-b border-slate-200">
                    <div>
                        <div class="text-lg font-bold text-slate-800">Hóa đơn: <span class="font-mono text-emerald-700">${order.id}</span></div>
                        <div class="text-xs text-slate-500">Thời gian tạo: ${AppUtils.formatDateTime(order.createdAt)}</div>
                    </div>
                    <div class="text-right">
                        ${order.isCancelled ? 
                            '<span class="bg-rose-100 text-rose-800 font-bold px-3 py-1 rounded-full text-xs">ĐÃ HỦY ĐƠN</span>' : 
                            (isFullyReturned ? 
                                '<span class="bg-purple-100 text-purple-800 font-bold px-3 py-1 rounded-full text-xs">ĐÃ TRẢ HẾT</span>' :
                                (order.returnStatus === 'partially_returned' ?
                                    '<span class="bg-amber-100 text-amber-800 font-bold px-3 py-1 rounded-full text-xs">TRẢ 1 PHẦN</span>' :
                                    '<span class="bg-emerald-100 text-emerald-800 font-bold px-3 py-1 rounded-full text-xs">HOÀN TẤT</span>'))}
                    </div>
                </div>

                <div class="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg text-xs">
                    <div>
                        <p class="text-slate-500">Khách hàng:</p>
                        ${order.customerPhone || (order.customerName && order.customerName !== 'Khách vãng lai') ? `
                            <button type="button" 
                                    onclick="CustomersModule.openCustomerOrdersModal('${AppUtils.escapeHtml((order.customerPhone || order.customerId || order.customerName).replace(/'/g, "\\'"))}');" 
                                    class="font-bold text-slate-800 hover:text-emerald-700 hover:underline cursor-pointer text-left flex items-center gap-1 mt-0.5" 
                                    title="Bấm để xem hồ sơ và lịch sử đơn hàng của khách">
                                <span>${AppUtils.escapeHtml(order.customerName || 'Khách hàng')}</span>
                                <i data-lucide="user-check" class="w-3.5 h-3.5 text-emerald-600"></i>
                            </button>
                        ` : `<p class="font-bold text-slate-800 mt-0.5">${AppUtils.escapeHtml(order.customerName || 'Khách vãng lai')}</p>`}
                        <p class="text-slate-500 mt-1">Số điện thoại: <span class="font-mono text-slate-700">${AppUtils.escapeHtml(order.customerPhone || '---')}</span></p>
                        ${order.pointsEarned ? `<p class="mt-1"><span class="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full">⭐ Tích lũy đơn: +${order.pointsEarned} điểm</span></p>` : ''}
                        ${order.pointsUsed ? `<p class="mt-0.5"><span class="inline-flex items-center gap-1 text-[11px] font-bold text-rose-800 bg-rose-100 border border-rose-300 px-2 py-0.5 rounded-full">⭐ Đã dùng: -${order.pointsUsed} điểm (-${AppUtils.formatVND(order.pointsDiscount || order.pointsUsed * 1000)})</span></p>` : ''}
                    </div>
                    <div>
                        <p class="text-slate-500">Phương thức thanh toán:</p>
                        <p class="font-bold ${isCash ? 'text-amber-700' : 'text-blue-700'}">
                            ${isCash ? 'TIỀN MẶT' : 'CHUYỂN KHOẢN (VietQR)'}
                        </p>
                        ${isCash && ((typeof order.customerCash === 'number' && order.customerCash > 0) || order.cashGiven) ? `
                            <p class="text-slate-500 mt-1">Khách đưa: <span class="font-mono font-bold text-slate-700">${AppUtils.formatVND(order.customerCash || order.cashGiven)}</span>${order.changeAmount > 0 ? ` (Thối: <span class="font-mono text-emerald-700 font-bold">${AppUtils.formatVND(order.changeAmount)}</span>)` : ''}</p>
                        ` : ''}
                        ${order.transferCode ? `<p class="text-slate-500 mt-1">Mã GD: <span class="font-mono font-bold">${AppUtils.escapeHtml(order.transferCode)}</span></p>` : ''}
                        <p class="text-slate-500 mt-1">Dược sĩ: <span class="text-slate-700">${AppUtils.escapeHtml(order.pharmacist || '---')}</span></p>
                    </div>
                </div>

                <div>
                    <h4 class="font-bold text-slate-700 mb-1 text-xs uppercase tracking-wider">Danh sách thuốc trong đơn:</h4>
                    <table class="w-full text-left border border-slate-200 rounded overflow-hidden">
                        <thead class="bg-slate-100 text-[11px] text-slate-600 font-semibold">
                            <tr>
                                <th class="p-2 text-center w-8">#</th>
                                <th class="p-2">Tên Thuốc / Liều dùng</th>
                                <th class="p-2 text-center">Số lượng</th>
                                <th class="p-2 text-right">Đơn giá</th>
                                <th class="p-2 text-right">Thành tiền</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${itemsHtml}
                        </tbody>
                    </table>
                </div>

                ${returnsHtml}

                <div class="border-t border-slate-200 pt-3 space-y-1.5 text-xs">
                    <div class="flex justify-between">
                        <span class="text-slate-600">Tiền hàng gốc:</span>
                        <span class="font-medium">${AppUtils.formatVND(order.subTotal || order.totalAmount || 0)}</span>
                    </div>
                    ${order.discount > 0 ? `
                    <div class="flex justify-between text-rose-600">
                        <span>Chiết khấu / Giảm giá:</span>
                        <span>-${AppUtils.formatVND(order.discount)}</span>
                    </div>` : ''}
                    ${order.pointsUsed > 0 ? `
                    <div class="flex justify-between text-amber-800 font-bold">
                        <span>⭐ Dùng điểm tích lũy (-${order.pointsUsed} điểm):</span>
                        <span>-${AppUtils.formatVND(order.pointsDiscount || order.pointsUsed * 1000)}</span>
                    </div>` : ''}
                    <div class="flex justify-between text-sm font-extrabold text-slate-900 border-t border-slate-200 pt-1.5">
                        <span>TỔNG THANH TOÁN BAN ĐẦU:</span>
                        <span class="text-emerald-700">${AppUtils.formatVND(order.totalAmount)}</span>
                    </div>
                    ${hasReturns ? `
                    <div class="flex justify-between text-rose-700 font-bold">
                        <span>Đã hoàn tiền mặt khách trả thuốc:</span>
                        <span>-${AppUtils.formatVND(order.totalRefunded)}</span>
                    </div>
                    <div class="flex justify-between text-base font-black text-slate-900 border-t border-slate-200 pt-1">
                        <span>THỰC THU SAU TRẢ HÀNG:</span>
                        <span class="text-emerald-800">${AppUtils.formatVND(netTotal)}</span>
                    </div>` : ''}
                    ${isAdmin && !order.isCancelled ? `
                    <div class="mt-3 pt-2.5 border-t border-dashed border-slate-200 bg-emerald-50/60 p-2.5 rounded-xl space-y-1 text-xs">
                        <div class="flex justify-between text-slate-600 font-medium">
                            <span class="flex items-center gap-1">
                                <i data-lucide="shield-check" class="w-3.5 h-3.5 text-emerald-600"></i>
                                <span>Tiền vốn ước tính (Admin):</span>
                            </span>
                            <span class="font-mono font-bold text-slate-700">${AppUtils.formatVND(orderCost)}</span>
                        </div>
                        <div class="flex justify-between font-bold ${profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}">
                            <span>Lợi nhuận đơn hàng:</span>
                            <span class="font-mono text-sm">${AppUtils.formatVND(profit)} <span class="text-[11px] font-semibold text-slate-500 font-sans">(${profitMargin}%)</span></span>
                        </div>
                    </div>` : ''}
                </div>

                ${order.note ? `
                <div class="bg-amber-50 p-2.5 rounded border border-amber-200 text-xs text-amber-900">
                    <span class="font-bold">Ghi chú bệnh nhân:</span> ${AppUtils.escapeHtml(order.note)}
                </div>` : ''}

                ${order.isCancelled && order.cancelReason ? `
                <div class="bg-rose-50 p-2.5 rounded border border-rose-200 text-xs text-rose-900">
                    <span class="font-bold">Lý do hủy đơn:</span> ${AppUtils.escapeHtml(order.cancelReason)} (${AppUtils.formatDateTime(order.cancelledAt)})
                </div>` : ''}

                <!-- Các nút hành động nghiệp vụ -->
                <div class="pt-3 border-t border-slate-200 flex flex-wrap justify-end gap-2">
                    ${canCancelOrReturn && !order.isCancelled && !order.isReturn && !isFullyReturned ? `
                    <button onclick="OrdersModule.openReturnModal('${order.id}')" class="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold rounded-lg transition flex items-center gap-1.5 cursor-pointer">
                        <i data-lucide="corner-down-left" class="w-4 h-4"></i>
                        <span>Trả Hàng & Hoàn Tiền</span>
                    </button>` : ''}

                    ${canCancelOrReturn && !order.isCancelled && !order.isReturn ? `
                    <button onclick="OrdersModule.openCancelModal('${order.id}')" class="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-lg transition flex items-center gap-1.5 cursor-pointer">
                        <i data-lucide="x-circle" class="w-4 h-4"></i>
                        <span>Hủy Đơn Hàng</span>
                    </button>` : ''}
                </div>
            </div>
        `;

        const btnEditFromDetails = document.getElementById('btn-edit-from-order-details');
        if (btnEditFromDetails) {
            if (order.isCancelled || order.isReturn) {
                btnEditFromDetails.classList.add('hidden');
            } else {
                btnEditFromDetails.classList.remove('hidden');
            }
        }

        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    closeOrderDetailsModal() {
        document.getElementById('modal-order-details')?.classList.add('hidden');
    },

    // Mở xem thông tin tồn kho & lịch sử xuất nhập bên kho thuốc
    viewMedicineWarehouseDetails(medicineId) {
        if (!medicineId) {
            AppUtils.showToast('Không tìm thấy thông tin thuốc trong hệ thống kho', 'error');
            return;
        }
        if (window.InventoryModule && InventoryModule.openMedicineHistoryModal) {
            InventoryModule.openMedicineHistoryModal(medicineId);
        } else {
            AppUtils.showToast('Chức năng kho thuốc chưa sẵn sàng', 'error');
        }
    },

    reprintOrder(orderId) {
        const order = Store.getOrderById(orderId);
        if (!order) return;
        POSModule.showReceiptPreview(order);
    },

    // --- HỦY ĐƠN HÀNG (CANCEL ORDER MODAL) ---
    openCancelModal(orderId) {
        if (window.AuthModule && !AuthModule.canCancelOrReturnOrder()) {
            if (window.AppUtils && AppUtils.showToast) {
                AppUtils.showToast('Bạn không có quyền hủy đơn hàng. Chỉ Quản trị viên (Admin) mới có quyền này!', 'warning');
            } else {
                alert('Chỉ Admin mới có quyền hủy đơn hàng!');
            }
            return;
        }

        const order = Store.getOrderById(orderId);
        if (!order || order.isCancelled) return;

        this.pendingCancelOrderId = orderId;
        const modal = document.getElementById('modal-cancel-order');
        if (!modal) return;

        document.getElementById('cancel-order-id').innerText = order.id;
        document.getElementById('cancel-order-customer').innerText = `${order.customerName || 'Khách vãng lai'} ${order.customerPhone ? `(${order.customerPhone})` : ''}`;
        document.getElementById('cancel-order-amount').innerText = AppUtils.formatVND(order.totalAmount);

        const pointsWarn = document.getElementById('cancel-order-points-warning');
        if (order.pointsEarned && order.pointsEarned > 0) {
            pointsWarn.innerText = `⚠️ Lưu ý: Thu hồi lại ${order.pointsEarned} điểm tích lũy của khách từ đơn này.`;
            if (order.pointsUsed && order.pointsUsed > 0) {
                pointsWarn.innerText += ` Đồng thời hoàn trả lại ${order.pointsUsed} điểm khách đã sử dụng.`;
            }
            pointsWarn.classList.remove('hidden');
        } else if (order.pointsUsed && order.pointsUsed > 0) {
            pointsWarn.innerText = `⚠️ Lưu ý: Hoàn trả lại ${order.pointsUsed} điểm khách đã sử dụng cho đơn này.`;
            pointsWarn.classList.remove('hidden');
        } else {
            pointsWarn.classList.add('hidden');
        }

        const reasonSelect = document.getElementById('cancel-order-reason-select');
        if (reasonSelect) reasonSelect.value = 'Khách đổi ý không mua';
        const reasonCustom = document.getElementById('cancel-order-reason-custom');
        if (reasonCustom) {
            reasonCustom.value = '';
            reasonCustom.classList.add('hidden');
        }

        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    closeCancelModal() {
        document.getElementById('modal-cancel-order')?.classList.add('hidden');
        this.pendingCancelOrderId = null;
    },

    handleCancelReasonChange() {
        const sel = document.getElementById('cancel-order-reason-select');
        const custom = document.getElementById('cancel-order-reason-custom');
        if (!sel || !custom) return;

        if (sel.value === 'other') {
            custom.classList.remove('hidden');
            custom.focus();
        } else {
            custom.classList.add('hidden');
        }
    },

    async confirmCancelOrder() {
        if (!this.pendingCancelOrderId) return;
        if (this.isProcessingCancel) return;
        const orderId = this.pendingCancelOrderId;
        const order = Store.getOrderById(orderId);
        if (!order) return;

        this.isProcessingCancel = true;
        const confirmBtn = document.getElementById('btn-confirm-cancel-order') || document.querySelector('#modal-cancel-order button[onclick*="confirmCancelOrder"]');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.innerText = 'Đang lưu máy chủ...';
        }

        try {
            if (!this.pendingCancelPayload || this.pendingCancelPayload.orderId !== orderId) {
                const sel = document.getElementById('cancel-order-reason-select');
                const custom = document.getElementById('cancel-order-reason-custom');
                let reason = sel ? sel.value : 'Khách hủy đơn';
                if (reason === 'other' && custom && custom.value.trim()) {
                    reason = custom.value.trim();
                }
                this.pendingCancelPayload = { orderId, reason };
            }

            // Kiểm tra xem đơn trong Store hiện tại đã bị hủy chưa (nếu vừa bị 409 re-sync thì isCancelled trở lại false)
            const currentOrder = Store.getOrderById(orderId);
            if (!currentOrder) {
                alert('Không tìm thấy đơn hàng cần hủy trong cơ sở dữ liệu!');
                this.pendingCancelPayload = null;
                return;
            }

            if (!currentOrder.isCancelled) {
                const res = Store.cancelOrder(orderId, this.pendingCancelPayload.reason);
                if (!res) {
                    alert('Không thể hủy đơn hàng này!');
                    return;
                }
            }

            // Đợi lưu lên máy chủ và xác nhận
            let saveSuccess = true;
            if (window.Store && typeof Store.persistImmediately === 'function') {
                saveSuccess = await Store.persistImmediately();
            }

            if (saveSuccess === false) {
                alert(`⚠️ CẢNH BÁO: Hủy đơn [${orderId}] chưa được lưu lên máy chủ!\n\nVui lòng bấm [Thử lưu lại] sau khi kiểm tra kết nối mạng.`);
                if (window.App && typeof App.showToast === 'function') {
                    App.showToast(`Lỗi lưu máy chủ khi hủy đơn ${orderId}!`, 'error');
                }
                if (confirmBtn) {
                    confirmBtn.disabled = false;
                    confirmBtn.innerText = 'Thử lưu lại máy chủ';
                }
                return;
            }

            // Xác minh chắc chắn đơn hàng đã ở trạng thái isCancelled sau khi lưu
            const verifiedOrder = Store.getOrderById(orderId);
            if (!verifiedOrder || !verifiedOrder.isCancelled) {
                alert(`⚠️ Lỗi xung đột: Đơn hàng [${orderId}] chưa được ghi nhận hủy sau khi đồng bộ máy chủ. Vui lòng bấm [Thử lưu lại] để hệ thống áp dụng lại.`);
                if (confirmBtn) {
                    confirmBtn.disabled = false;
                    confirmBtn.innerText = 'Thử lưu lại máy chủ';
                }
                return;
            }

            this.pendingCancelPayload = null;
            this.closeCancelModal();

            // Nếu đang mở xem chi tiết đơn này thì đóng lại
            this.closeOrderDetailsModal();

            App.showToast(`Đã hủy đơn ${orderId}, hoàn trả thuốc vào kho thành công!`, 'success');
            AppUtils.playBeepSound('success');
        } finally {
            this.isProcessingCancel = false;
            if (confirmBtn && (!this.pendingCancelPayload || this.pendingCancelPayload.orderId !== orderId)) {
                confirmBtn.disabled = false;
                confirmBtn.innerText = 'Xác nhận hủy đơn';
            }
        }
    },

    // --- TRẢ HÀNG & HOÀN TIỀN MẶT (RETURN ITEMS MODAL) ---
    openReturnModal(orderId) {
        if (window.AuthModule && !AuthModule.canCancelOrReturnOrder()) {
            if (window.AppUtils && AppUtils.showToast) {
                AppUtils.showToast('Bạn không có quyền thực hiện trả hàng / hoàn tiền. Chỉ Quản trị viên (Admin) mới có quyền này!', 'warning');
            } else {
                alert('Chỉ Admin mới có quyền thực hiện trả hàng / hoàn tiền!');
            }
            return;
        }

        const order = Store.getOrderById(orderId);
        if (!order || order.isCancelled || order.returnStatus === 'fully_returned') {
            alert('Đơn hàng này không thể trả hàng (đã hủy hoặc đã trả hết).');
            return;
        }

        this.pendingReturnOrderId = orderId;
        const modal = document.getElementById('modal-return-order');
        const tbody = document.getElementById('return-items-tbody');
        if (!modal || !tbody) return;

        document.getElementById('return-modal-order-id').innerText = order.id;
        document.getElementById('return-modal-customer').innerText = order.customerName || 'Khách vãng lai';
        document.getElementById('return-modal-time').innerText = AppUtils.formatDateTime(order.createdAt);
        document.getElementById('return-modal-original-total').innerText = AppUtils.formatVND(order.totalAmount);

        // Reset lý do trả
        const selReason = document.getElementById('return-reason-select');
        if (selReason) selReason.value = 'Khách dùng không hết / dư thuốc';
        const customReason = document.getElementById('return-reason-custom');
        if (customReason) {
            customReason.value = '';
            customReason.classList.add('hidden');
        }

        // Xây dựng bảng theo dõi số lượng đã trả trước đó theo lineIndex và legacy key
        const lineReturnedMap = {};
        const legacyReturnedTracker = {};

        (order.returns || []).forEach(r => {
            (r.items || []).forEach(ri => {
                if (typeof ri.lineIndex === 'number' && ri.lineIndex >= 0) {
                    lineReturnedMap[ri.lineIndex] = (lineReturnedMap[ri.lineIndex] || 0) + (parseFloat(ri.quantity) || 0);
                } else {
                    const key = `${ri.medicineId}_${ri.unit}`;
                    legacyReturnedTracker[key] = (legacyReturnedTracker[key] || 0) + (parseFloat(ri.quantity) || 0);
                }
            });
        });

        // Render từng loại thuốc trong đơn để người dùng nhập số lượng trả
        let rowsHtml = '';
        (order.items || []).forEach((item, idx) => {
            const itemQty = parseFloat(item.quantity) || 0;
            let alreadyReturned = lineReturnedMap[idx] || 0;

            const key = `${item.medicineId}_${item.unit}`;
            const legacyAvail = legacyReturnedTracker[key] || 0;
            if (legacyAvail > 0 && alreadyReturned < itemQty) {
                const need = Math.max(0, itemQty - alreadyReturned);
                const take = Math.min(need, legacyAvail);
                alreadyReturned += take;
                legacyReturnedTracker[key] = Math.max(0, legacyAvail - take);
            }

            const remainingQty = Math.max(0, Math.round((itemQty - alreadyReturned) * 1000) / 1000);

            if (remainingQty > 0) {
                const med = Store.getMedicineById(item.medicineId) || Store.getMedicines().find(m => m.name === item.medicineName);
                const medId = med ? med.id : item.medicineId;
                const stockDisplay = med ? AppUtils.formatStockUnitsDisplay(med) : '---';

                rowsHtml += `
                    <tr class="border-b border-slate-100 hover:bg-slate-50 text-xs">
                        <td class="p-2.5">
                            <div>
                                <button type="button" onclick="OrdersModule.viewMedicineWarehouseDetails('${medId}')" 
                                    class="text-left font-bold text-emerald-700 hover:text-emerald-900 hover:underline inline-flex items-center gap-1 group cursor-pointer"
                                    title="Xem tồn kho & lịch sử xuất nhập">
                                    <span>${item.medicineName}</span>
                                    <i data-lucide="external-link" class="w-3.5 h-3.5 opacity-70 group-hover:opacity-100 text-emerald-600 shrink-0"></i>
                                </button>
                            </div>
                            <div class="text-[11px] text-slate-400 font-mono flex items-center gap-2 mt-0.5">
                                <span>Mã: ${item.medicineId}</span>
                                <span class="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Tồn: ${stockDisplay}</span>
                            </div>
                        </td>
                        <td class="p-2.5 text-center font-semibold text-slate-600">${item.unit}</td>
                        <td class="p-2.5 text-right font-medium text-slate-700">${AppUtils.formatVND(item.price)}</td>
                        <td class="p-2.5 text-center text-slate-500">${item.quantity}</td>
                        <td class="p-2.5 text-center font-bold text-emerald-700">${remainingQty}</td>
                        <td class="p-2.5 text-center">
                            <div class="flex items-center justify-center gap-1">
                                <input type="number" id="return-qty-${idx}" min="0" max="${remainingQty}" step="any" value="0"
                                       data-idx="${idx}" data-medid="${item.medicineId}" data-medname="${item.medicineName}" data-unit="${item.unit}" data-price="${item.price}" data-cost="${(typeof item.costPrice === 'number' && !isNaN(item.costPrice)) ? item.costPrice : ''}" data-max="${remainingQty}"
                                       oninput="OrdersModule.updateReturnCalculations()"
                                       class="w-16 px-2 py-1 text-center font-bold text-rose-700 bg-white border border-slate-300 rounded focus:ring-1 focus:ring-amber-500 outline-none" />
                                <button type="button" onclick="OrdersModule.setReturnQtyMax(${idx}, ${remainingQty})" class="text-[10px] bg-slate-100 hover:bg-amber-100 text-slate-700 px-1.5 py-1 rounded border border-slate-200 transition" title="Trả hết số lượng">Hết</button>
                            </div>
                        </td>
                        <td class="p-2.5 text-right font-bold text-rose-700 font-mono" id="return-line-total-${idx}">0 đ</td>
                    </tr>
                `;
            }
        });

        if (!rowsHtml) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-6 text-slate-400">Tất cả thuốc trong đơn này đã được hoàn trả hết.</td></tr>';
        } else {
            tbody.innerHTML = rowsHtml;
        }

        this.updateReturnCalculations();
        const methodSelect = document.getElementById('return-payment-method');
        if (methodSelect) {
            methodSelect.value = order.paymentMethod || 'cash';
        }
        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    setReturnQtyMax(idx, max) {
        const inp = document.getElementById(`return-qty-${idx}`);
        if (inp) {
            inp.value = max;
            this.updateReturnCalculations();
        }
    },

    closeReturnModal() {
        document.getElementById('modal-return-order')?.classList.add('hidden');
        this.pendingReturnOrderId = null;
    },

    handleReturnReasonChange() {
        const sel = document.getElementById('return-reason-select');
        const custom = document.getElementById('return-reason-custom');
        if (!sel || !custom) return;

        if (sel.value === 'other') {
            custom.classList.remove('hidden');
            custom.focus();
        } else {
            custom.classList.add('hidden');
        }
    },

    updateReturnCalculations() {
        const orderId = this.pendingReturnOrderId;
        const order = orderId ? Store.getOrderById(orderId) : null;
        const orderSubTotal = order ? (order.subTotal || (order.items || []).reduce((sum, it) => sum + ((it.quantity || 0) * (it.price || 0)), 0)) : 0;
        const orderDiscount = order ? ((order.discount || 0) + (order.pointsDiscount || 0)) : 0;
        const discountRatio = (orderSubTotal > 0 && orderDiscount > 0) ? Math.min(1, orderDiscount / orderSubTotal) : 0;

        const inputs = document.querySelectorAll('input[id^="return-qty-"]');
        let totalRefund = 0;

        inputs.forEach(inp => {
            const idx = inp.dataset.idx;
            const max = parseFloat(inp.dataset.max) || 0;
            let val = parseFloat(inp.value) || 0;

            if (val < 0) val = 0;
            if (val > max) val = max;
            inp.value = val;

            const price = parseFloat(inp.dataset.price) || 0;
            const listTotal = val * price;
            const lineTotal = Math.round(listTotal * (1 - discountRatio));
            totalRefund += lineTotal;

            const lineEl = document.getElementById(`return-line-total-${idx}`);
            if (lineEl) lineEl.innerText = AppUtils.formatVND(lineTotal);
        });

        // Không hoàn vượt quá số tiền thực thu còn lại của đơn hàng
        const maxRefundAllowed = order ? Math.max(0, (order.totalAmount || 0) - (order.totalRefunded || 0)) : totalRefund;
        if (totalRefund > maxRefundAllowed) {
            totalRefund = maxRefundAllowed;
        }

        const totalEl = document.getElementById('return-calc-total-refund');
        if (totalEl) totalEl.innerText = AppUtils.formatVND(totalRefund);

        // Điểm tích lũy bị trừ tương ứng
        const pointsDeduct = Math.floor(totalRefund / 100000);
        const ptsEl = document.getElementById('return-calc-points-deduct');
        if (ptsEl) {
            ptsEl.innerText = `⭐ Điểm tích lũy trừ lại: -${pointsDeduct} điểm (Quy đổi 100k = 1đ)`;
        }

        const confirmBtn = document.getElementById('btn-confirm-return');
        if (confirmBtn) {
            confirmBtn.disabled = (totalRefund <= 0);
        }
    },

    async confirmReturnOrder() {
        if (!this.pendingReturnOrderId) return;
        if (this.isProcessingReturn) return;
        const orderId = this.pendingReturnOrderId;

        this.isProcessingReturn = true;
        const confirmBtn = document.getElementById('btn-confirm-return');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.innerText = 'Đang lưu máy chủ...';
        }

        try {
            if (!this.pendingReturnPayload || this.pendingReturnPayload.orderId !== orderId) {
                const inputs = document.querySelectorAll('input[id^="return-qty-"]');
                const returnedItems = [];

                inputs.forEach(inp => {
                    const qty = parseFloat(inp.value) || 0;
                    if (qty > 0) {
                        const rawCost = inp.dataset.cost;
                        const costPrice = (rawCost !== undefined && rawCost !== '' && !isNaN(parseFloat(rawCost))) ? parseFloat(rawCost) : undefined;
                        returnedItems.push({
                            lineIndex: parseInt(inp.dataset.idx),
                            medicineId: inp.dataset.medid,
                            medicineName: inp.dataset.medname,
                            unit: inp.dataset.unit,
                            quantity: qty,
                            price: parseFloat(inp.dataset.price) || 0,
                            costPrice: costPrice
                        });
                    }
                });

                if (returnedItems.length === 0) {
                    alert('Vui lòng nhập số lượng thuốc khách muốn trả lại!');
                    return;
                }

                const sel = document.getElementById('return-reason-select');
                const custom = document.getElementById('return-reason-custom');
                let reason = sel ? sel.value : 'Khách trả hàng';
                if (reason === 'other' && custom && custom.value.trim()) {
                    reason = custom.value.trim();
                }

                const methodSelect = document.getElementById('return-payment-method');
                const refundMethod = methodSelect ? methodSelect.value : 'cash';

                // Sinh returnId duy nhất toàn hệ thống để đảm bảo idempotent khi thử lại và tuyệt đối không trùng với lần trả trước
                const dateStr = (Store && typeof Store.formatLocalISO === 'function') ? Store.formatLocalISO().slice(2, 10).replace(/-/g, '') : new Date().toISOString().slice(2, 10).replace(/-/g, '');
                const existingReturnIds = new Set();
                (Store.getOrders() || []).forEach(o => (o.returns || []).forEach(r => { if (r && r.id) existingReturnIds.add(r.id); }));
                let retSuffix = 1;
                let returnId = `TH${dateStr}-${String(retSuffix).padStart(3, '0')}_${Date.now().toString(36).slice(-4)}`;
                while (existingReturnIds.has(returnId)) {
                    retSuffix++;
                    returnId = `TH${dateStr}-${String(retSuffix).padStart(3, '0')}_${Date.now().toString(36).slice(-4)}`;
                }

                this.pendingReturnPayload = { orderId, returnedItems, reason, refundMethod, returnId, res: null };
            }

            const payload = this.pendingReturnPayload;
            const currentOrder = Store.getOrderById(orderId);
            if (!currentOrder) {
                alert('Không tìm thấy đơn hàng trong cơ sở dữ liệu!');
                this.pendingReturnPayload = null;
                return;
            }

            // Kiểm tra xem returnId này đã tồn tại trong order.returns chưa (nếu vừa bị 409 re-sync thì cần áp dụng lại)
            const alreadyApplied = (currentOrder.returns || []).some(r => r.id === payload.returnId);
            let res = payload.res;
            if (!alreadyApplied) {
                res = Store.returnOrderItems(orderId, payload.returnedItems, payload.reason, payload.refundMethod, payload.returnId);
                if (!res) {
                    alert('Có lỗi xảy ra khi thực hiện trả hàng.');
                    return;
                }
                payload.res = res;
            }

            // Đợi lưu lên máy chủ và xác nhận
            let saveSuccess = true;
            if (window.Store && typeof Store.persistImmediately === 'function') {
                saveSuccess = await Store.persistImmediately();
            }

            if (saveSuccess === false) {
                alert(`⚠️ CẢNH BÁO: Phiếu trả hàng cho đơn [${orderId}] chưa được lưu lên máy chủ!\n\nVui lòng bấm [Thử lưu lại] sau khi kiểm tra kết nối mạng.`);
                if (window.App && typeof App.showToast === 'function') {
                    App.showToast(`Lỗi lưu máy chủ khi trả hàng đơn ${orderId}!`, 'error');
                }
                if (confirmBtn) {
                    confirmBtn.disabled = false;
                    confirmBtn.innerText = 'Thử lưu lại máy chủ';
                }
                return;
            }

            // Xác minh chắc chắn phiếu trả hàng đã tồn tại trong Store sau khi lưu
            const verifiedOrder = Store.getOrderById(orderId);
            const returnVerified = (verifiedOrder?.returns || []).some(r => r.id === payload.returnId);
            if (!returnVerified) {
                alert(`⚠️ Lỗi xung đột: Phiếu trả hàng cho đơn [${orderId}] chưa được ghi nhận sau khi đồng bộ máy chủ. Vui lòng bấm [Thử lưu lại] để hệ thống áp dụng lại.`);
                if (confirmBtn) {
                    confirmBtn.disabled = false;
                    confirmBtn.innerText = 'Thử lưu lại máy chủ';
                }
                return;
            }

            const refundTotal = (res && res.returnRecord) ? res.returnRecord.refundTotal : (verifiedOrder.returns.find(r => r.id === payload.returnId)?.refundTotal || 0);
            this.pendingReturnPayload = null;
            this.closeReturnModal();
            // Cập nhật lại modal chi tiết nếu đang mở
            this.openOrderDetails(orderId);

            const methodLabel = payload.refundMethod === 'transfer' ? 'tài khoản ngân hàng' : 'quỹ tiền mặt';
            App.showToast(`Đã trả hàng thành công! Đã trừ ${AppUtils.formatVND(refundTotal)} (${methodLabel}) và hoàn kho thuốc.`, 'success');
            AppUtils.playBeepSound('success');
        } finally {
            this.isProcessingReturn = false;
            if (confirmBtn && (!this.pendingReturnPayload || this.pendingReturnPayload.orderId !== orderId)) {
                confirmBtn.disabled = false;
                confirmBtn.innerText = 'Xác nhận trả hàng';
            }
        }
    },

    // ========================================================
    // MODAL: CHỈNH SỬA HÓA ĐƠN
    // ========================================================
    openEditOrderModal(orderId) {
        const order = Store.getOrderById(orderId);
        if (!order) {
            App.showToast('Không tìm thấy hóa đơn cần chỉnh sửa.', 'error');
            return;
        }

        if (order.isCancelled) {
            App.showToast('Không thể chỉnh sửa hóa đơn đã bị hủy.', 'warning');
            return;
        }

        const modal = document.getElementById('modal-edit-order');
        if (!modal) return;

        // Điền dữ liệu tóm tắt
        const elId = document.getElementById('edit-order-id');
        const elDispId = document.getElementById('edit-order-display-id');
        const elDispTime = document.getElementById('edit-order-display-time');
        const elDispAmount = document.getElementById('edit-order-display-amount');

        if (elId) elId.value = order.id;
        if (elDispId) elDispId.innerText = order.id;
        if (elDispTime) elDispTime.innerText = `Tạo lúc: ${AppUtils.formatDateTime(order.createdAt)}`;
        if (elDispAmount) elDispAmount.innerText = AppUtils.formatVND(order.totalAmount);

        // Hình thức thanh toán
        const isTransfer = order.paymentMethod === 'transfer';
        const radioTransfer = document.getElementById('edit-method-transfer');
        const radioCash = document.getElementById('edit-method-cash');
        if (isTransfer) {
            if (radioTransfer) radioTransfer.checked = true;
            this.onEditPaymentMethodChange('transfer');
        } else {
            if (radioCash) radioCash.checked = true;
            this.onEditPaymentMethodChange('cash');
        }

        const elTransferCode = document.getElementById('edit-transfer-code');
        const elCashGiven = document.getElementById('edit-cash-given');
        if (elTransferCode) elTransferCode.value = order.transferCode || '';
        if (elCashGiven) elCashGiven.value = (typeof order.customerCash === 'number' && order.customerCash > 0) ? order.customerCash : (order.cashGiven || order.totalAmount || 0);
        this.calculateEditChangeDue();

        // Khách hàng & ghi chú
        const elCustName = document.getElementById('edit-customer-name');
        const elCustPhone = document.getElementById('edit-customer-phone');
        const elNote = document.getElementById('edit-order-note');

        if (elCustName) elCustName.value = order.customerName || '';
        if (elCustPhone) elCustPhone.value = order.customerPhone || '';
        if (elNote) elNote.value = order.note || '';

        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    onEditPaymentMethodChange(method) {
        const labelCash = document.getElementById('label-method-cash');
        const labelTransfer = document.getElementById('label-method-transfer');
        const groupTransfer = document.getElementById('edit-transfer-code-group');
        const groupCash = document.getElementById('edit-cash-group');

        const activeCashClass = ['border-emerald-500', 'bg-emerald-50/50'];
        const activeTransferClass = ['border-blue-500', 'bg-blue-50/50'];
        const inactiveClass = ['border-slate-200', 'bg-white'];

        if (method === 'cash') {
            labelCash?.classList.remove(...inactiveClass);
            labelCash?.classList.add(...activeCashClass);
            labelTransfer?.classList.remove(...activeTransferClass);
            labelTransfer?.classList.add(...inactiveClass);

            groupCash?.classList.remove('hidden');
            groupTransfer?.classList.add('hidden');
            this.calculateEditChangeDue();
        } else {
            labelTransfer?.classList.remove(...inactiveClass);
            labelTransfer?.classList.add(...activeTransferClass);
            labelCash?.classList.remove(...activeCashClass);
            labelCash?.classList.add(...inactiveClass);

            groupCash?.classList.add('hidden');
            groupTransfer?.classList.remove('hidden');
        }
    },

    calculateEditChangeDue() {
        const orderId = document.getElementById('edit-order-id')?.value;
        const order = Store.getOrderById(orderId);
        if (!order) return;

        const given = parseFloat(document.getElementById('edit-cash-given')?.value) || 0;
        const changeDue = Math.max(0, given - (order.totalAmount || 0));
        const elChange = document.getElementById('edit-change-due');
        if (elChange) {
            elChange.value = AppUtils.formatVND(changeDue);
        }
    },

    closeEditOrderModal() {
        document.getElementById('modal-edit-order')?.classList.add('hidden');
    },

    saveOrderEdit() {
        const orderId = document.getElementById('edit-order-id')?.value;
        const order = Store.getOrderById(orderId);
        if (!order) {
            App.showToast('Không tìm thấy hóa đơn cần cập nhật.', 'error');
            return;
        }

        const radioTransfer = document.getElementById('edit-method-transfer');
        const newMethod = (radioTransfer && radioTransfer.checked) ? 'transfer' : 'cash';
        const transferCode = document.getElementById('edit-transfer-code')?.value.trim() || '';
        const cashGiven = parseFloat(document.getElementById('edit-cash-given')?.value) || order.totalAmount;
        const customerCash = (newMethod === 'cash') ? cashGiven : 0;
        const customerName = document.getElementById('edit-customer-name')?.value.trim() || 'Khách vãng lai';
        const customerPhone = document.getElementById('edit-customer-phone')?.value.trim() || '';
        const note = document.getElementById('edit-order-note')?.value.trim() || '';

        const changeAmount = (newMethod === 'cash') ? Math.max(0, cashGiven - order.totalAmount) : 0;

        const updateData = {
            paymentMethod: newMethod,
            transferCode: (newMethod === 'transfer') ? transferCode : '',
            customerCash: customerCash,
            cashGiven: customerCash,
            changeAmount: changeAmount,
            customerName: customerName,
            customerPhone: customerPhone,
            note: note
        };

        const updated = Store.updateOrder(orderId, updateData);
        if (updated) {
            this.closeEditOrderModal();
            App.showToast(`Đã cập nhật hóa đơn ${orderId} thành công (Phương thức: ${newMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'})`, 'success');
            AppUtils.playBeepSound('success');
            
            // Cập nhật lại giao diện và modal chi tiết nếu đang mở
            this.renderOrdersTable();
            this.updateTabSummaryCards();
            if (this.selectedOrder && this.selectedOrder.id === orderId) {
                this.openOrderDetails(orderId);
            }
        } else {
            App.showToast('Không thể cập nhật hóa đơn.', 'error');
        }
    },

    exportCurrentTabOrders() {
        const orders = this.getFilteredOrders();
        if (orders.length === 0) {
            alert('Không có hóa đơn nào để xuất file!');
            return;
        }
        ExportService.exportOrders(orders, this.currentTab);
    },

    // ========================================================
    // TÍNH NĂNG: TRẢ HÀNG TỔNG HỢP (AGGREGATE CUSTOMER RETURN)
    // ========================================================
    openAggregateReturnModal() {
        if (window.AuthModule && !AuthModule.canCancelOrReturnOrder()) {
            if (window.App && App.showToast) {
                App.showToast('Bạn không có quyền thực hiện trả hàng. Chỉ Quản trị viên (Admin) mới có quyền này!', 'warning');
            } else if (window.AppUtils && AppUtils.showToast) {
                AppUtils.showToast('Bạn không có quyền thực hiện trả hàng. Chỉ Quản trị viên (Admin) mới có quyền này!', 'warning');
            }
            return;
        }

        const modal = document.getElementById('modal-aggregate-return');
        if (!modal) return;

        // Reset inputs
        const nameInp = document.getElementById('agg-return-customer-name');
        const phoneInp = document.getElementById('agg-return-customer-phone');
        const methodSel = document.getElementById('agg-return-payment-method');
        const dtInp = document.getElementById('agg-return-datetime');
        const searchInp = document.getElementById('agg-return-med-search');
        const reasonSel = document.getElementById('agg-return-reason-select');
        const reasonCustom = document.getElementById('agg-return-reason-custom');
        const noteInp = document.getElementById('agg-return-note');
        const chkRestock = document.getElementById('agg-return-opt-restock');
        const chkVoucher = document.getElementById('agg-return-opt-voucher');
        const btnNormal = document.getElementById('btn-confirm-agg-return');
        const btnPrint = document.getElementById('btn-confirm-agg-return-print');

        // Nếu có đơn trả chờ lưu lại từ trước: Khôi phục lại giao dịch này để người dùng thử lưu tiếp (Issue 5)
        if (this.pendingAggregateReturnPayload && this.pendingAggregateReturnPayload.returnData) {
            const retData = this.pendingAggregateReturnPayload.returnData;
            if (nameInp) nameInp.value = retData.customerName || 'Khách lẻ';
            if (phoneInp) phoneInp.value = retData.customerPhone || '';
            if (methodSel) methodSel.value = retData.paymentMethod || 'cash';
            if (noteInp) noteInp.value = retData.note || '';
            if (chkRestock) chkRestock.checked = retData.shouldRestock !== false;
            if (chkVoucher) chkVoucher.checked = retData.shouldCreateVoucher !== false;
            this.aggregateReturnCart = (retData.items || []).map(it => ({ ...it }));
            if (btnNormal) btnNormal.innerText = 'Thử lưu lại máy chủ';
        } else {
            this.aggregateReturnCart = [];
            if (nameInp) nameInp.value = 'Khách lẻ';
            if (phoneInp) phoneInp.value = '';
            if (methodSel) methodSel.value = 'cash';
            if (searchInp) searchInp.value = '';
            if (reasonSel) reasonSel.value = 'Khách dùng không hết / dư thuốc';
            if (reasonCustom) { reasonCustom.value = ''; reasonCustom.classList.add('hidden'); }
            if (noteInp) noteInp.value = '';
            if (chkRestock) chkRestock.checked = true;
            if (chkVoucher) chkVoucher.checked = true;

            const now = new Date();
            const year = now.getFullYear();
            const month = String(now.getMonth() + 1).padStart(2, '0');
            const day = String(now.getDate()).padStart(2, '0');
            const hours = String(now.getHours()).padStart(2, '0');
            const minutes = String(now.getMinutes()).padStart(2, '0');
            if (dtInp) dtInp.value = `${year}-${month}-${day}T${hours}:${minutes}`;

            if (btnNormal && btnNormal.dataset.origText) btnNormal.innerText = btnNormal.dataset.origText;
        }

        document.getElementById('agg-return-search-results')?.classList.add('hidden');
        document.getElementById('agg-return-customer-dropdown')?.classList.add('hidden');
        document.getElementById('agg-return-order-lookup-box')?.classList.add('hidden');

        // Toggle Admin cost visibility
        const isAdmin = !window.AuthModule || AuthModule.canViewCostPrice();
        const costRow = document.getElementById('agg-return-summary-cost-row');
        if (costRow) {
            if (isAdmin) costRow.classList.remove('hidden');
            else costRow.classList.add('hidden');
        }
        document.querySelectorAll('.th-cost-col').forEach(el => {
            if (isAdmin) el.classList.remove('hidden');
            else el.classList.add('hidden');
        });

        this.renderReturnCart();
        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    async closeAggregateReturnModal(force = false) {
        if (!force && this.isProcessingAggregateReturn) {
            alert('Hệ thống đang lưu giao dịch trả hàng lên máy chủ, vui lòng đợi...');
            return;
        }

        // Nếu giao dịch trả hàng đã được tạo tạm trong Store nhưng chưa lưu thành công máy chủ (Issue 5)
        if (!force && this.pendingAggregateReturnPayload && this.pendingAggregateReturnPayload.returnData) {
            const retData = this.pendingAggregateReturnPayload.returnData;
            const confirmRollback = confirm(
                `Giao dịch trả hàng [${retData.id}] đã được tạo tạm trên máy nhưng chưa lưu thành công lên máy chủ.\n\n` +
                `Bạn có muốn HỦY BỎ HOÀN TOÀN giao dịch này không?\n` +
                `- Bấm [OK]: Hệ thống sẽ hoàn nguyên kho và hủy bỏ giao dịch trả hàng này.\n` +
                `- Bấm [Cancel]: Giữ lại giao dịch để bạn tiếp tục kiểm tra và thử lưu lại.`
            );
            if (!confirmRollback) {
                return;
            }
            // Người dùng đồng ý hủy bỏ: Hoàn nguyên an toàn kho, phiếu chi và đơn hàng (Batch 8: Issue 2)
            if (window.Store && typeof Store.rollbackPendingReturnOrder === 'function') {
                const res = await Store.rollbackPendingReturnOrder(retData);
                if (!res || res.success === false) {
                    alert(`⚠️ Không thể lưu trạng thái hủy bỏ cho giao dịch trả hàng [${retData.id}] lên máy chủ!\n\nLý do: Mất kết nối mạng hoặc máy chủ từ chối. Giao dịch vẫn được giữ lại để bạn thử lại.`);
                    return;
                }
            }
        }

        document.getElementById('modal-aggregate-return')?.classList.add('hidden');
        this.aggregateReturnCart = [];
        this.pendingAggregateReturnPayload = null;
        this.isProcessingAggregateReturn = false;
        const btnNormal = document.getElementById('btn-confirm-agg-return');
        const btnPrint = document.getElementById('btn-confirm-agg-return-print');
        if (btnNormal) {
            btnNormal.disabled = false;
            if (btnNormal.dataset.origText) {
                btnNormal.innerText = btnNormal.dataset.origText;
            }
        }
        if (btnPrint) {
            btnPrint.disabled = false;
        }
    },

    handleCustomerInput(val) {
        const dd = document.getElementById('agg-return-customer-dropdown');
        if (!dd) return;
        const q = (val || '').trim().toLowerCase();
        if (!q || q.length < 1) {
            dd.classList.add('hidden');
            return;
        }

        const customers = (Store.getCustomers && Store.getCustomers()) || [];
        const matches = customers.filter(c => 
            (c.name && c.name.toLowerCase().includes(q)) || 
            (c.phone && c.phone.includes(q))
        ).slice(0, 8);

        if (matches.length === 0) {
            dd.classList.add('hidden');
            return;
        }

        dd.innerHTML = matches.map(c => `
            <div class="px-3 py-2 hover:bg-amber-50 cursor-pointer flex justify-between items-center text-xs"
                 onclick="OrdersModule.selectCustomer('${AppUtils.escapeHtml(c.name || '')}', '${AppUtils.escapeHtml(c.phone || '')}')">
                <div>
                    <span class="font-bold text-slate-800">${c.name}</span>
                    ${c.phone ? `<span class="text-slate-500 font-mono text-[11px] ml-2">(${c.phone})</span>` : ''}
                </div>
                ${c.points ? `<span class="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-bold">${c.points} điểm</span>` : ''}
            </div>
        `).join('');
        dd.classList.remove('hidden');
    },

    selectCustomer(name, phone) {
        const nameInp = document.getElementById('agg-return-customer-name');
        const phoneInp = document.getElementById('agg-return-customer-phone');
        if (nameInp) nameInp.value = name;
        if (phoneInp) phoneInp.value = phone || '';
        document.getElementById('agg-return-customer-dropdown')?.classList.add('hidden');
    },

    setCustomerRetail() {
        this.selectCustomer('Khách lẻ', '');
    },

    handleMedicineSearch(kw) {
        clearTimeout(this.searchMedicineTimeout);
        const dd = document.getElementById('agg-return-search-results');
        if (!dd) return;

        const q = (kw || '').trim().toLowerCase();
        if (!q || q.length < 1) {
            dd.classList.add('hidden');
            return;
        }

        this.searchMedicineTimeout = setTimeout(() => {
            const medicines = Store.getMedicines() || [];
            const matches = medicines.filter(m => 
                (m.name && m.name.toLowerCase().includes(q)) ||
                (m.id && m.id.toLowerCase().includes(q)) ||
                (m.code && m.code.toLowerCase().includes(q)) ||
                (m.barcode && m.barcode.toLowerCase().includes(q)) ||
                (m.activeIngredient && m.activeIngredient.toLowerCase().includes(q))
            ).slice(0, 10);

            if (matches.length === 0) {
                dd.innerHTML = `<div class="p-3 text-center text-slate-400 text-xs">Không tìm thấy thuốc khớp với "${AppUtils.escapeHtml(kw)}"</div>`;
                dd.classList.remove('hidden');
                return;
            }

            const isAdmin = !window.AuthModule || AuthModule.canViewCostPrice();

            dd.innerHTML = matches.map(m => {
                const stockText = AppUtils.formatStockUnitsDisplay(m);
                const defaultUnit = (m.packUnit && m.priceBox > 0) ? m.packUnit : m.baseUnit;
                const defaultPrice = (m.packUnit && m.priceBox > 0) ? m.priceBox : (m.priceBase || 0);
                const unitCost = Store.getMedicineUnitCost(m, defaultUnit);

                return `
                    <div class="p-2.5 hover:bg-amber-50 cursor-pointer flex items-center justify-between gap-3 text-xs"
                         onclick="OrdersModule.addMedicineToReturnCart('${m.id}')">
                        <div class="flex-1 min-w-0">
                            <div class="font-bold text-slate-800 truncate">${m.name}</div>
                            <div class="text-[11px] text-slate-400 font-mono flex items-center gap-2 mt-0.5">
                                <span>Mã: ${m.barcode || m.id}</span>
                                <span class="text-emerald-700 font-semibold bg-emerald-50 px-1 rounded border border-emerald-200">Tồn: ${stockText}</span>
                            </div>
                        </div>
                        <div class="text-right shrink-0">
                            <div class="font-bold text-slate-800">${AppUtils.formatVND(defaultPrice)} / ${defaultUnit}</div>
                            ${isAdmin ? `<div class="text-[10px] text-slate-400">Vốn: ${AppUtils.formatVND(unitCost)}</div>` : ''}
                        </div>
                    </div>
                `;
            }).join('');

            dd.classList.remove('hidden');
        }, 120);
    },

    addMedicineToReturnCart(medId, forcedUnit = null, forcedPrice = null, orderId = '') {
        const med = Store.getMedicineById(medId) || (Store.getMedicines() || []).find(m => m.id === medId || m.barcode === medId);
        if (!med) {
            App.showToast('Không tìm thấy thuốc!', 'error');
            return;
        }

        const unit = forcedUnit || (med.packUnit && med.priceBox > 0 ? med.packUnit : med.baseUnit);
        let price = (forcedPrice !== null && forcedPrice !== undefined) ? forcedPrice : 0;
        if (price <= 0) {
            if (unit === med.packUnit && med.priceBox > 0) price = med.priceBox;
            else if (unit === med.subUnit && med.priceSub > 0) price = med.priceSub;
            else price = med.priceBase || 0;
        }

        const costPrice = Store.getMedicineUnitCost(med, unit);

        // Check if item already exists in cart with same unit
        const existing = this.aggregateReturnCart.find(it => it.medicineId === med.id && it.unit === unit);
        if (existing) {
            existing.quantity += 1;
            existing.lineTotal = Math.round(existing.quantity * existing.price);
            existing.totalCost = Math.round(existing.quantity * (existing.costPrice || 0));
        } else {
            this.aggregateReturnCart.push({
                medicineId: med.id,
                medicineCode: med.barcode || med.id,
                medicineName: med.name,
                unit: unit,
                quantity: 1,
                price: price,
                costPrice: costPrice,
                lineTotal: price,
                totalCost: costPrice,
                orderId: orderId,
                medRef: med
            });
        }

        // Clear search input and dropdown
        const sInp = document.getElementById('agg-return-med-search');
        if (sInp) sInp.value = '';
        document.getElementById('agg-return-search-results')?.classList.add('hidden');

        this.renderReturnCart();
        AppUtils.playBeepSound('success');
    },

    removeReturnCartItem(idx) {
        if (idx >= 0 && idx < this.aggregateReturnCart.length) {
            this.aggregateReturnCart.splice(idx, 1);
            this.renderReturnCart();
        }
    },

    updateReturnCartItem(idx, field, val) {
        const item = this.aggregateReturnCart[idx];
        if (!item) return;

        const med = item.medRef || Store.getMedicineById(item.medicineId) || (Store.getMedicines() || []).find(m => m.id === item.medicineId);

        if (field === 'unit') {
            item.unit = val;
            if (med) {
                if (val === med.packUnit && med.priceBox > 0) item.price = med.priceBox;
                else if (val === med.subUnit && med.priceSub > 0) item.price = med.priceSub;
                else item.price = med.priceBase || 0;
                item.costPrice = Store.getMedicineUnitCost(med, val);
            }
        } else if (field === 'quantity') {
            item.quantity = Math.max(0.01, parseFloat(val) || 1);
        } else if (field === 'price') {
            item.price = Math.max(0, parseFloat(val) || 0);
        }

        item.lineTotal = Math.round(item.quantity * item.price);
        item.totalCost = Math.round(item.quantity * (item.costPrice || 0));

        this.renderReturnCart();
    },

    toggleOrderLookup() {
        const box = document.getElementById('agg-return-order-lookup-box');
        if (!box) return;
        box.classList.toggle('hidden');
        if (!box.classList.contains('hidden')) {
            document.getElementById('agg-return-order-id-input')?.focus();
        }
    },

    lookupOrderItems() {
        const inp = document.getElementById('agg-return-order-id-input');
        const preview = document.getElementById('agg-return-order-items-preview');
        if (!inp || !preview) return;

        const orderId = inp.value.trim().toUpperCase();
        if (!orderId) {
            App.showToast('Vui lòng nhập mã hóa đơn!', 'warning');
            return;
        }

        const order = Store.getOrderById(orderId);
        if (!order) {
            preview.innerHTML = `<div class="p-3 text-center text-rose-600">Không tìm thấy hóa đơn <b>${orderId}</b></div>`;
            preview.classList.remove('hidden');
            return;
        }

        if (order.isCancelled) {
            preview.innerHTML = `<div class="p-3 text-center text-rose-600">Hóa đơn <b>${orderId}</b> đã bị hủy!</div>`;
            preview.classList.remove('hidden');
            return;
        }

        // Fill customer name & phone if currently default
        const nameInp = document.getElementById('agg-return-customer-name');
        const phoneInp = document.getElementById('agg-return-customer-phone');
        if (nameInp && (nameInp.value === 'Khách lẻ' || !nameInp.value) && order.customerName) {
            nameInp.value = order.customerName;
        }
        if (phoneInp && !phoneInp.value && order.customerPhone) {
            phoneInp.value = order.customerPhone;
        }

        let html = `
            <div class="p-2 bg-slate-50 font-bold text-slate-700 flex justify-between items-center text-[11px]">
                <span>Thuốc trong đơn ${order.id} (${AppUtils.formatDateTime(order.createdAt)}):</span>
                <span class="text-emerald-700 font-mono">${AppUtils.formatVND(order.totalAmount)}</span>
            </div>
        `;

        (order.items || []).forEach(it => {
            const safeName = AppUtils.escapeHtml(it.medicineName || '');
            const safeUnit = AppUtils.escapeHtml(it.unit || '');
            html += `
                <div class="p-2 flex items-center justify-between gap-2 hover:bg-blue-50 text-xs">
                    <div class="flex-1 min-w-0">
                        <span class="font-bold text-slate-800">${safeName}</span>
                        <span class="text-slate-500 font-mono ml-1">(${it.quantity} ${safeUnit} x ${AppUtils.formatVND(it.price)})</span>
                    </div>
                    <button type="button" onclick="OrdersModule.addMedicineToReturnCart('${it.medicineId}', '${safeUnit}', ${it.price}, '${order.id}')"
                            class="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-[11px] font-bold transition flex items-center gap-1 cursor-pointer">
                        <i data-lucide="plus" class="w-3 h-3"></i>
                        <span>Thêm</span>
                    </button>
                </div>
            `;
        });

        preview.innerHTML = html;
        preview.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    renderReturnCart() {
        const tbody = document.getElementById('agg-return-cart-tbody');
        const countEl = document.getElementById('agg-return-item-count');
        const sumItemsEl = document.getElementById('agg-return-summary-items');
        const sumTotalEl = document.getElementById('agg-return-summary-total');
        const sumCostEl = document.getElementById('agg-return-summary-cost');
        const btnConfirm = document.getElementById('btn-confirm-agg-return');
        const btnConfirmPrint = document.getElementById('btn-confirm-agg-return-print');

        const isAdmin = !window.AuthModule || AuthModule.canViewCostPrice();

        if (!tbody) return;

        let totalRefund = 0;
        let totalReturnCost = 0;
        let totalQuantity = 0;

        if (this.aggregateReturnCart.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="text-center py-8 text-slate-400">
                        <i data-lucide="package-search" class="w-8 h-8 mx-auto mb-2 opacity-40"></i>
                        <p class="font-medium">Chưa có mặt hàng nào trong phiếu trả.</p>
                        <p class="text-[11px] text-slate-400 mt-1">Vui lòng gõ tên thuốc vào ô tìm kiếm bên trên hoặc bấm "Gom từ Hóa Đơn cũ".</p>
                    </td>
                </tr>
            `;
        } else {
            let html = '';
            this.aggregateReturnCart.forEach((item, idx) => {
                totalRefund += item.lineTotal;
                totalReturnCost += (item.totalCost || 0);
                totalQuantity += item.quantity;

                const med = item.medRef || Store.getMedicineById(item.medicineId) || (Store.getMedicines() || []).find(m => m.id === item.medicineId);

                // Tạo danh sách đơn vị có thể chọn (Hộp, Vỉ, Viên, Gói)
                let units = [item.unit];
                if (med) {
                    const candidateUnits = [med.packUnit, med.subUnit, med.baseUnit].filter(u => u && u.trim().length > 0);
                    candidateUnits.forEach(u => {
                        if (!units.includes(u)) units.push(u);
                    });
                }

                const unitOptionsHtml = units.map(u => `<option value="${u}" ${u === item.unit ? 'selected' : ''}>${u}</option>`).join('');

                html += `
                    <tr class="hover:bg-slate-50 transition border-b border-slate-100 text-xs">
                        <td class="p-2.5 text-center text-slate-400 font-mono">${idx + 1}</td>
                        <td class="p-2.5">
                            <div class="font-bold text-slate-800">${item.medicineName}</div>
                            <div class="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-2">
                                <span>Mã: ${item.medicineCode}</span>
                                ${item.orderId ? `<span class="text-blue-600 bg-blue-50 px-1 rounded font-semibold border border-blue-200">Đơn: ${item.orderId}</span>` : ''}
                            </div>
                        </td>
                        <td class="p-2.5 text-center">
                            <select onchange="OrdersModule.updateReturnCartItem(${idx}, 'unit', this.value)"
                                    class="px-2 py-1 bg-white border border-slate-200 rounded text-xs font-semibold focus:ring-1 focus:ring-amber-500 outline-none">
                                ${unitOptionsHtml}
                            </select>
                        </td>
                        <td class="p-2.5 text-center">
                            <input type="number" min="0.01" step="any" value="${item.quantity}"
                                   onchange="OrdersModule.updateReturnCartItem(${idx}, 'quantity', this.value)"
                                   class="w-18 px-2 py-1 text-center font-bold text-rose-700 bg-white border border-slate-300 rounded focus:ring-1 focus:ring-amber-500 outline-none" />
                        </td>
                        <td class="p-2.5 text-right">
                            <input type="number" min="0" step="500" value="${item.price}"
                                   onchange="OrdersModule.updateReturnCartItem(${idx}, 'price', this.value)"
                                   class="w-24 px-2 py-1 text-right font-bold text-slate-800 bg-white border border-slate-300 rounded focus:ring-1 focus:ring-amber-500 outline-none" />
                        </td>
                        <td class="p-2.5 text-right font-mono text-slate-500 ${isAdmin ? '' : 'hidden'} th-cost-col">
                            <div>${AppUtils.formatVND(item.totalCost || 0)}</div>
                            <div class="text-[10px] text-slate-400">@${AppUtils.formatVND(item.costPrice || 0)}</div>
                        </td>
                        <td class="p-2.5 text-right font-mono font-bold text-rose-700">
                            ${AppUtils.formatVND(item.lineTotal)}
                        </td>
                        <td class="p-2.5 text-center">
                            <button type="button" onclick="OrdersModule.removeReturnCartItem(${idx})" title="Xóa dòng"
                                    class="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition cursor-pointer">
                                <i data-lucide="trash-2" class="w-4 h-4"></i>
                            </button>
                        </td>
                    </tr>
                `;
            });
            tbody.innerHTML = html;
        }

        if (countEl) countEl.innerText = this.aggregateReturnCart.length;
        if (sumItemsEl) sumItemsEl.innerText = `${this.aggregateReturnCart.length} loại thuốc (tổng ${totalQuantity} SP)`;
        if (sumTotalEl) sumTotalEl.innerText = AppUtils.formatVND(totalRefund);
        if (sumCostEl) sumCostEl.innerText = AppUtils.formatVND(totalReturnCost);

        const hasItems = this.aggregateReturnCart.length > 0 && totalRefund > 0;
        if (btnConfirm) btnConfirm.disabled = !hasItems;
        if (btnConfirmPrint) btnConfirmPrint.disabled = !hasItems;

        if (window.lucide) lucide.createIcons();
    },

    handleAggReasonChange() {
        const sel = document.getElementById('agg-return-reason-select');
        const custom = document.getElementById('agg-return-reason-custom');
        if (!sel || !custom) return;
        if (sel.value === 'other') {
            custom.classList.remove('hidden');
            custom.focus();
        } else {
            custom.classList.add('hidden');
        }
    },

    async confirmAggregateReturn(andPrint = false) {
        if (this.isProcessingAggregateReturn) return;

        const btnNormal = document.getElementById('btn-confirm-agg-return');
        const btnPrint = document.getElementById('btn-confirm-agg-return-print');

        // 1. Chuẩn bị dữ liệu nếu chưa có payload chờ thử lại
        if (!this.pendingAggregateReturnPayload) {
            if (this.aggregateReturnCart.length === 0) {
                App.showToast('Vui lòng thêm ít nhất một mặt hàng khách trả lại!', 'warning');
                return;
            }

            const nameInp = document.getElementById('agg-return-customer-name');
            const phoneInp = document.getElementById('agg-return-customer-phone');
            const methodSel = document.getElementById('agg-return-payment-method');
            const dtInp = document.getElementById('agg-return-datetime');
            const reasonSel = document.getElementById('agg-return-reason-select');
            const reasonCustom = document.getElementById('agg-return-reason-custom');
            const noteInp = document.getElementById('agg-return-note');
            const chkRestock = document.getElementById('agg-return-opt-restock');
            const chkVoucher = document.getElementById('agg-return-opt-voucher');

            let reason = reasonSel ? reasonSel.value : 'Khách trả hàng';
            if (reason === 'other' && reasonCustom && reasonCustom.value.trim()) {
                reason = reasonCustom.value.trim();
            }

            const clientTxId = 'tx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
            const dateStr = (Store && typeof Store.formatLocalISO === 'function') ? Store.formatLocalISO().slice(2, 10).replace(/-/g, '') : new Date().toISOString().slice(2, 10).replace(/-/g, '');
            const existingOrderIds = new Set((Store.getOrders() || []).map(o => o.id));
            let retSeq = 1;
            let returnId = `TH${dateStr}-${String(retSeq).padStart(3, '0')}_${Date.now().toString(36).slice(-4)}`;
            while (existingOrderIds.has(returnId)) {
                retSeq++;
                returnId = `TH${dateStr}-${String(retSeq).padStart(3, '0')}_${Date.now().toString(36).slice(-4)}`;
            }

            const returnData = {
                id: returnId,
                clientTxId: clientTxId,
                customerName: (nameInp && nameInp.value.trim()) || 'Khách lẻ',
                customerPhone: (phoneInp && phoneInp.value.trim()) || '',
                paymentMethod: methodSel ? methodSel.value : 'cash',
                createdAt: (dtInp && dtInp.value) ? new Date(dtInp.value).toISOString() : ((Store && typeof Store.formatLocalISO === 'function') ? Store.formatLocalISO() : new Date().toISOString()),
                reason: reason,
                note: (noteInp && noteInp.value.trim()) || '',
                shouldRestock: chkRestock ? chkRestock.checked : true,
                shouldCreateVoucher: chkVoucher ? chkVoucher.checked : true,
                items: this.aggregateReturnCart.map(it => ({
                    medicineId: it.medicineId,
                    medicineCode: it.medicineCode,
                    medicineName: it.medicineName,
                    unit: it.unit,
                    quantity: it.quantity,
                    price: it.price,
                    costPrice: it.costPrice,
                    lineTotal: it.lineTotal,
                    totalCost: it.totalCost,
                    orderId: it.orderId || ''
                }))
            };

            this.pendingAggregateReturnPayload = { returnData, res: null };
        }

        const payload = this.pendingAggregateReturnPayload;
        this.isProcessingAggregateReturn = true;

        if (btnNormal) {
            btnNormal.disabled = true;
            if (!btnNormal.dataset.origText) btnNormal.dataset.origText = btnNormal.innerText;
            btnNormal.innerText = 'Đang lưu máy chủ...';
        }
        if (btnPrint) {
            btnPrint.disabled = true;
        }

        try {
            // Kiểm tra xem đơn trả tổng hợp đã được tạo trong Store chưa (tránh tạo 2 lần và trừ/cộng kho 2 lần khi thử lại)
            const currentOrders = (Store && typeof Store.getOrders === 'function') ? Store.getOrders() : [];
            const existingReturn = currentOrders.find(o => 
                (payload.returnData.clientTxId && o.clientTxId === payload.returnData.clientTxId) || 
                o.id === payload.returnData.id
            );

            let res = payload.res;
            if (!existingReturn) {
                res = Store.createAggregateReturn(payload.returnData);
                if (!res || !res.success) {
                    alert(res ? res.message : 'Có lỗi xảy ra khi tạo phiếu trả hàng!');
                    this.pendingAggregateReturnPayload = null;
                    return;
                }
                payload.res = res;
            }

            // Chờ lưu lên máy chủ và xác nhận kết quả
            let saveSuccess = true;
            if (window.Store && typeof Store.persistImmediately === 'function') {
                saveSuccess = await Store.persistImmediately();
            }

            if (saveSuccess === false) {
                alert(`⚠️ CẢNH BÁO: Phiếu trả hàng tổng hợp [${payload.returnData.id}] chưa được lưu lên máy chủ!\n\nLý do: Máy chủ từ chối hoặc mất kết nối mạng. Giao dịch đã được lưu tạm trên máy này.\nVui lòng kiểm tra kết nối mạng và bấm [Thử lưu lại máy chủ].`);
                if (window.App && typeof App.showToast === 'function') {
                    App.showToast(`Lỗi lưu máy chủ khi tạo phiếu trả hàng ${payload.returnData.id}!`, 'error');
                }
                if (btnNormal) {
                    btnNormal.innerText = 'Thử lưu lại máy chủ';
                }
                return;
            }

            // Xác minh chắc chắn phiếu trả hàng tổng hợp đã tồn tại trong Store sau khi lưu máy chủ
            const verifiedOrders = (Store && typeof Store.getOrders === 'function') ? Store.getOrders() : [];
            const verifiedReturn = verifiedOrders.find(o => 
                (payload.returnData.clientTxId && o.clientTxId === payload.returnData.clientTxId) || 
                o.id === payload.returnData.id
            );
            if (!verifiedReturn) {
                alert(`⚠️ Lỗi xung đột: Phiếu trả hàng [${payload.returnData.id}] chưa được ghi nhận sau khi đồng bộ máy chủ. Vui lòng bấm [Thử lưu lại máy chủ] để áp dụng lại.`);
                if (btnNormal) {
                    btnNormal.innerText = 'Thử lưu lại máy chủ';
                }
                return;
            }

            const returnOrderId = verifiedReturn.id;
            this.pendingAggregateReturnPayload = null;
            this.isProcessingAggregateReturn = false;
            this.closeAggregateReturnModal(true);
            this.renderOrdersTable();
            this.updateTabSummaryCards();

            App.showToast(`Đã tạo thành công Phiếu trả hàng tổng hợp ${returnOrderId}!`, 'success');
            AppUtils.playBeepSound('success');

            if (andPrint) {
                this.printReturnOrder(returnOrderId);
            }
        } finally {
            this.isProcessingAggregateReturn = false;
            if (btnNormal) {
                btnNormal.disabled = false;
                if (!this.pendingAggregateReturnPayload && btnNormal.dataset.origText) {
                    btnNormal.innerText = btnNormal.dataset.origText;
                }
            }
            if (btnPrint) {
                btnPrint.disabled = false;
            }
        }
    },

    openReturnOrderDetails(orderId) {
        const order = Store.getOrderById(orderId);
        if (!order) {
            App.showToast('Không tìm thấy thông tin phiếu trả hàng!', 'error');
            return;
        }

        const modal = document.getElementById('modal-return-details');
        const body = document.getElementById('return-detail-body');
        const idText = document.getElementById('return-detail-id-text');
        const vLink = document.getElementById('return-detail-voucher-link');
        const btnPrint = document.getElementById('btn-print-from-return-detail');

        if (!modal || !body) return;

        if (idText) idText.innerText = `Mã phiếu: ${order.id} • ${AppUtils.formatDateTime(order.createdAt)}`;
        if (vLink) {
            if (order.voucherId) {
                vLink.innerHTML = `Phiếu chi Sổ Quỹ: <b>${order.voucherId}</b> (${order.paymentMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'})`;
            } else {
                vLink.innerText = '';
            }
        }

        if (btnPrint) {
            btnPrint.onclick = () => this.printReturnOrder(order.id);
        }

        const isAdmin = !window.AuthModule || AuthModule.canViewCostPrice();
        const totalRefund = order.totalRefund || order.totalAmount || 0;
        const totalCost = order.totalCost || 0;

        let rowsHtml = '';
        (order.items || []).forEach((it, idx) => {
            const lineTotal = it.lineTotal || (it.quantity * it.price);
            const lineCost = it.totalCost || (it.quantity * (it.costPrice || 0));

            rowsHtml += `
                <tr class="border-b border-slate-100 text-xs hover:bg-slate-50">
                    <td class="p-2 text-center text-slate-400 font-mono">${idx + 1}</td>
                    <td class="p-2">
                        <div class="font-bold text-slate-800">${it.medicineName}</div>
                        <div class="text-[11px] text-slate-400 font-mono">Mã: ${it.medicineCode || it.medicineId}</div>
                    </td>
                    <td class="p-2 text-center font-semibold text-slate-600">${it.unit}</td>
                    <td class="p-2 text-center font-bold text-rose-700 font-mono">${it.quantity}</td>
                    <td class="p-2 text-right font-medium text-slate-800 font-mono">${AppUtils.formatVND(it.price)}</td>
                    ${isAdmin ? `
                    <td class="p-2 text-right text-slate-500 font-mono">
                        <div>${AppUtils.formatVND(lineCost)}</div>
                        <div class="text-[10px] text-slate-400">@${AppUtils.formatVND(it.costPrice || 0)}</div>
                    </td>` : ''}
                    <td class="p-2 text-right font-bold text-rose-700 font-mono">${AppUtils.formatVND(lineTotal)}</td>
                </tr>
            `;
        });

        body.innerHTML = `
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
                <div>
                    <span class="text-slate-400 block text-[11px]">Khách Hàng:</span>
                    <span class="font-bold text-slate-800">${AppUtils.escapeHtml(order.customerName || 'Khách lẻ')}</span>
                    ${order.customerPhone ? `<div class="text-slate-500 font-mono text-[11px]">${AppUtils.escapeHtml(order.customerPhone)}</div>` : ''}
                </div>
                <div>
                    <span class="text-slate-400 block text-[11px]">Hình Thức Hoàn:</span>
                    <span class="font-bold ${order.paymentMethod === 'cash' ? 'text-amber-700' : 'text-blue-700'}">
                        ${order.paymentMethod === 'cash' ? '💵 Tiền mặt' : '🏦 Chuyển khoản'}
                    </span>
                </div>
                <div>
                    <span class="text-slate-400 block text-[11px]">Lý Do Trả:</span>
                    <span class="font-medium text-slate-800">${AppUtils.escapeHtml(order.reason || 'Khách trả hàng')}</span>
                </div>
                <div>
                    <span class="text-slate-400 block text-[11px]">Dược Sĩ Lập:</span>
                    <span class="font-medium text-slate-800">${AppUtils.escapeHtml(order.pharmacist || 'admin')}</span>
                </div>
            </div>

            <div class="border border-slate-200 rounded-xl overflow-hidden">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-slate-100 text-[11px] font-bold text-slate-600 uppercase border-b border-slate-200">
                        <tr>
                            <th class="p-2 text-center w-10">#</th>
                            <th class="p-2">Tên Thuốc</th>
                            <th class="p-2 text-center w-20">ĐVT</th>
                            <th class="p-2 text-center w-20">SL Trả</th>
                            <th class="p-2 text-right w-24">Đơn Giá</th>
                            ${isAdmin ? '<th class="p-2 text-right w-24">Giá Vốn</th>' : ''}
                            <th class="p-2 text-right w-28">Thành Tiền</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>

            <div class="bg-amber-50 border border-amber-200 rounded-xl p-3 flex justify-between items-center text-xs">
                <div>
                    <div class="font-bold text-slate-700">Tổng mặt hàng trả: <span class="font-mono">${(order.items || []).length} loại</span></div>
                    ${isAdmin ? `<div class="text-[11px] text-slate-500 mt-0.5">Tổng vốn giảm kho: <b class="font-mono">${AppUtils.formatVND(totalCost)}</b></div>` : ''}
                </div>
                <div class="text-right">
                    <div class="text-[11px] font-bold uppercase text-amber-900">Tổng Tiền Hoàn Khách</div>
                    <div class="text-xl font-black text-rose-700 font-mono">${AppUtils.formatVND(totalRefund)}</div>
                </div>
            </div>
        `;

        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    closeReturnDetailsModal() {
        document.getElementById('modal-return-details')?.classList.add('hidden');
    },

    printReturnOrder(orderId) {
        const order = Store.getOrderById(orderId);
        if (!order) return;

        const modal = document.getElementById('modal-return-print');
        const container = document.getElementById('return-print-content');
        if (!modal || !container) return;

        const settings = Store.getSettings() || {};
        const totalRefund = order.totalRefund || order.totalAmount || 0;

        let rowsHtml = '';
        (order.items || []).forEach((it, idx) => {
            const lineTotal = it.lineTotal || (it.quantity * it.price);
            rowsHtml += `
                <tr class="border-b border-dashed border-slate-200 text-xs">
                    <td class="py-1.5 text-center">${idx + 1}</td>
                    <td class="py-1.5">
                        <div class="font-bold">${it.medicineName}</div>
                    </td>
                    <td class="py-1.5 text-center">${it.unit}</td>
                    <td class="py-1.5 text-center font-bold">${it.quantity}</td>
                    <td class="py-1.5 text-right">${AppUtils.formatVND(it.price)}</td>
                    <td class="py-1.5 text-right font-bold">${AppUtils.formatVND(lineTotal)}</td>
                </tr>
            `;
        });

        container.innerHTML = `
            <div class="receipt-paper k80-width bg-white text-slate-900 mx-auto p-4 shadow-sm font-sans text-xs">
                <div class="text-center pb-2 border-b border-dashed border-slate-300">
                    <div class="font-extrabold text-sm uppercase">${settings.pharmacyName || 'MEDICA PHARMACY'}</div>
                    <div class="text-[10px] text-slate-500">${settings.address || ''}</div>
                    <div class="text-[10px] text-slate-500">Hotline: ${settings.phone || ''}</div>
                </div>

                <div class="text-center my-3">
                    <div class="font-black text-base uppercase text-slate-800">PHIẾU TRẢ HÀNG & HOÀN TIỀN</div>
                    <div class="text-[11px] font-mono font-bold text-slate-600">Số: ${order.id}</div>
                    <div class="text-[10px] text-slate-400">${AppUtils.formatDateTime(order.createdAt)}</div>
                </div>

                <div class="space-y-1 border-t border-b border-dashed border-slate-300 py-2 text-xs">
                    <div class="flex justify-between">
                        <span class="text-slate-500">Khách hàng:</span>
                        <span class="font-bold text-slate-800">${AppUtils.escapeHtml(order.customerName || 'Khách lẻ')}</span>
                    </div>
                    ${order.customerPhone ? `
                    <div class="flex justify-between">
                        <span class="text-slate-500">Số điện thoại:</span>
                        <span class="font-mono">${AppUtils.escapeHtml(order.customerPhone)}</span>
                    </div>` : ''}
                    <div class="flex justify-between">
                        <span class="text-slate-500">Hình thức hoàn:</span>
                        <span class="font-semibold">${order.paymentMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}</span>
                    </div>
                    <div class="flex justify-between">
                        <span class="text-slate-500">Lý do trả:</span>
                        <span class="font-medium text-slate-700">${AppUtils.escapeHtml(order.reason || 'Khách trả hàng')}</span>
                    </div>
                </div>

                <div class="my-3">
                    <table class="w-full text-left text-xs border-collapse">
                        <thead>
                            <tr class="border-b border-slate-300 text-[10px] font-bold uppercase text-slate-500">
                                <th class="py-1 text-center w-6">#</th>
                                <th class="py-1">Thuốc</th>
                                <th class="py-1 text-center w-10">ĐVT</th>
                                <th class="py-1 text-center w-8">SL</th>
                                <th class="py-1 text-right w-16">Đơn giá</th>
                                <th class="py-1 text-right w-18">T.Tiền</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${rowsHtml}
                        </tbody>
                    </table>
                </div>

                <div class="border-t border-b border-dashed border-slate-300 py-2 space-y-1">
                    <div class="flex justify-between items-baseline">
                        <span class="font-extrabold text-sm uppercase text-slate-800">TỔNG TIỀN HOÀN:</span>
                        <span class="font-black text-base text-rose-700 font-mono">${AppUtils.formatVND(totalRefund)}</span>
                    </div>
                </div>

                <div class="grid grid-cols-2 text-center text-[10px] text-slate-600 pt-3">
                    <div>
                        <p class="font-bold uppercase">Người trả hàng</p>
                        <p class="italic text-[9px] text-slate-400">(Ký, họ tên)</p>
                        <div class="h-10"></div>
                        <p class="font-semibold">${AppUtils.escapeHtml(order.customerName || '')}</p>
                    </div>
                    <div>
                        <p class="font-bold uppercase">Người lập phiếu</p>
                        <p class="italic text-[9px] text-slate-400">(Ký, họ tên)</p>
                        <div class="h-10"></div>
                        <p class="font-semibold">${AppUtils.escapeHtml(order.pharmacist || '')}</p>
                    </div>
                </div>
            </div>
        `;

        if (typeof window.bringModalToFront === 'function') {
            window.bringModalToFront(modal);
        }
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    },

    executePrintReturn() {
        window.print();
    },

    closeReturnPrintModal() {
        document.getElementById('modal-return-print')?.classList.add('hidden');
    }
};

window.OrdersModule = OrdersModule;

