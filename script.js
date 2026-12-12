'use strict';

/* ============================================================
   EXPENSE TRACKER - FRONTEND APPLICATION
   Uses Flask/SQLite API when served by app.py.
   Falls back to local browser storage if the API is unavailable.
   ============================================================ */

const API_BASE = '/api';
const AUTH_KEY = 'tracker_auth';
const SALARY_KEY = 'tracker_salary';
const EXPENSES_KEY = 'tracker_expenses';

let isSessionActive = null;
let savedBaseSalary = 0;
let expensesCollection = [];
let doughnutChartRef = null;
let barChartRef = null;
let apiAvailable = false;


document.addEventListener('DOMContentLoaded', async function () {
    loadLocalState();
    initializeEventHandlers();
    setDefaultDatePicker();
    evaluateAppRouterState();

    // When running through Flask, synchronize the database.
    await synchronizeWithServer();
});


// ============================================================
// LOCAL STATE
// ============================================================

function loadLocalState() {
    isSessionActive = null;
    savedBaseSalary = 0;
    expensesCollection = [];

    try {
        if (window.sessionStorage) {
            isSessionActive = sessionStorage.getItem(AUTH_KEY) || null;
        }

        if (window.localStorage) {
            const salary = parseFloat(localStorage.getItem(SALARY_KEY));
            savedBaseSalary = Number.isFinite(salary) && salary > 0 ? salary : 0;

            const rawExpenses = localStorage.getItem(EXPENSES_KEY);
            if (rawExpenses) {
                const parsed = JSON.parse(rawExpenses);
                expensesCollection = Array.isArray(parsed) ? parsed : [];
            }
        }
    } catch (error) {
        console.warn('Browser storage is unavailable. Using in-memory data.', error);
    }
}


function saveLocalState() {
    try {
        localStorage.setItem(SALARY_KEY, String(savedBaseSalary));
        localStorage.setItem(EXPENSES_KEY, JSON.stringify(expensesCollection));
    } catch (error) {
        console.warn('Could not save local browser state:', error);
    }
}


// ============================================================
// SERVER SYNCHRONIZATION
// ============================================================

async function synchronizeWithServer() {
    try {
        const healthResponse = await fetch(`${API_BASE}/health`, {
            method: 'GET',
            cache: 'no-store'
        });

        if (!healthResponse.ok) {
            throw new Error('API health check failed.');
        }

        apiAvailable = true;

        const [expensesResponse, settingsResponse] = await Promise.all([
            fetch(`${API_BASE}/expenses`, { cache: 'no-store' }),
            fetch(`${API_BASE}/settings`, { cache: 'no-store' })
        ]);

        if (!expensesResponse.ok || !settingsResponse.ok) {
            throw new Error('Unable to load server data.');
        }

        const serverExpenses = await expensesResponse.json();
        const serverSettings = await settingsResponse.json();

        if (Array.isArray(serverExpenses)) {
            expensesCollection = serverExpenses;
        }

        const serverSalary = Number(serverSettings.salary);
        if (Number.isFinite(serverSalary) && serverSalary > 0) {
            savedBaseSalary = serverSalary;
        }

        saveLocalState();
        evaluateAppRouterState();
    } catch (error) {
        apiAvailable = false;
        console.info('Backend API unavailable; using browser-local persistence.');
    }
}


// ============================================================
// ROUTING / SCREENS
// ============================================================

function evaluateAppRouterState() {
    if (!isSessionActive) {
        showScreen('screen-login');
        return;
    }

    if (savedBaseSalary <= 0) {
        showScreen('screen-income');
        return;
    }

    showScreen('screen-tracker');
    syncAnalyticsWorkspace();
}


function showScreen(screenId) {
    document.querySelectorAll('.screen-view').forEach(function (view) {
        view.classList.remove('active');
    });

    const target = document.getElementById(screenId);
    if (target) {
        target.classList.add('active');
    }
}


function setDefaultDatePicker() {
    const picker = document.getElementById('exp-date');
    if (picker && !picker.value) {
        picker.valueAsDate = new Date();
    }
}


// ============================================================
// FORM EVENT HANDLERS
// ============================================================

function initializeEventHandlers() {
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
        loginForm.addEventListener('submit', handleLogin);
    }

    const incomeForm = document.getElementById('income-form');
    if (incomeForm) {
        incomeForm.addEventListener('submit', handleIncome);
    }

    const expenseForm = document.getElementById('expense-form');
    if (expenseForm) {
        expenseForm.addEventListener('submit', handleExpense);
    }

    const logoutButton = document.getElementById('logout-btn');
    if (logoutButton) {
        logoutButton.addEventListener('click', handleLogout);
    }
}


function handleLogin(event) {
    event.preventDefault();

    const email = document.getElementById('login-email');
    const password = document.getElementById('login-pass');

    if (!email || !email.value.trim() || !password || !password.value) {
        alert('Please enter your email and password.');
        return;
    }

    try {
        sessionStorage.setItem(AUTH_KEY, 'authorized');
        isSessionActive = 'authorized';
    } catch (error) {
        // If sessionStorage is unavailable, keep an in-memory session.
        isSessionActive = 'authorized';
    }

    evaluateAppRouterState();
}


async function handleIncome(event) {
    event.preventDefault();

    const input = document.getElementById('salary-input');
    const income = input ? parseFloat(input.value) : NaN;

    if (!Number.isFinite(income) || income <= 0) {
        alert('Please enter a valid monthly income greater than ₹0.');
        return;
    }

    savedBaseSalary = income;
    saveLocalState();

    if (apiAvailable) {
        try {
            const response = await fetch(`${API_BASE}/settings`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ salary: income })
            });

            if (!response.ok) {
                throw new Error('Salary could not be saved to server.');
            }
        } catch (error) {
            console.warn('Server salary save failed; local copy retained.', error);
        }
    }

    evaluateAppRouterState();
}


async function handleExpense(event) {
    event.preventDefault();

    const titleElement = document.getElementById('exp-title');
    const amountElement = document.getElementById('exp-amount');
    const categoryElement = document.getElementById('exp-category');
    const dateElement = document.getElementById('exp-date');

    const title = titleElement ? titleElement.value.trim() : '';
    const amount = amountElement ? parseFloat(amountElement.value) : NaN;
    const category = categoryElement ? categoryElement.value : '';
    const date = dateElement ? dateElement.value : '';

    if (!title || !Number.isFinite(amount) || amount <= 0 || !category || !date) {
        setStatus('Please complete all transaction fields correctly.', true);
        return;
    }

    const payload = { title, amount, category, date };

    try {
        let savedExpense = null;

        if (apiAvailable) {
            const response = await fetch(`${API_BASE}/expenses`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.error || 'Server rejected the transaction.');
            }

            savedExpense = await response.json();
        }

        if (savedExpense) {
            expensesCollection.push(savedExpense);
        } else {
            expensesCollection.push({
                id: Date.now(),
                ...payload
            });
        }

        saveLocalState();

        const form = document.getElementById('expense-form');
        if (form) form.reset();
        setDefaultDatePicker();

        setStatus('Transaction saved successfully.', false);
        syncAnalyticsWorkspace();
    } catch (error) {
        console.error('Transaction save failed:', error);
        setStatus(error.message || 'Transaction could not be saved.', true);
    }
}


async function handleLogout() {
    if (!confirm('Are you sure you want to log out and clear the current workspace?')) {
        return;
    }

    try {
        sessionStorage.removeItem(AUTH_KEY);
    } catch (error) {
        // Ignore storage errors.
    }

    isSessionActive = null;
    savedBaseSalary = 0;
    expensesCollection = [];
    apiAvailable = false;

    try {
        localStorage.removeItem(SALARY_KEY);
        localStorage.removeItem(EXPENSES_KEY);
    } catch (error) {
        // Ignore storage errors.
    }

    destroyCharts();
    clearStatus();
    evaluateAppRouterState();
}


// ============================================================
// ANALYTICS
// ============================================================

function isCurrentMonth(dateString) {
    const date = new Date(`${dateString}T00:00:00`);
    const now = new Date();

    return (
        date.getFullYear() === now.getFullYear() &&
        date.getMonth() === now.getMonth()
    );
}


function syncAnalyticsWorkspace() {
    const tableBody = document.getElementById('ledger-body-target');
    if (!tableBody) return;

    tableBody.innerHTML = '';

    let monthlyTotal = 0;
    const categoryTotals = {};

    expensesCollection.forEach(function (row) {
        const amount = Number(row.amount) || 0;
        const title = String(row.title || 'Untitled');
        const category = String(row.category || 'Other');
        const date = String(row.date || '');

        if (isCurrentMonth(date)) {
            monthlyTotal += amount;
            categoryTotals[category] = (categoryTotals[category] || 0) + amount;
        }

        const tr = document.createElement('tr');

        tr.innerHTML = `
            <td><strong>${escapeHTML(title)}</strong></td>
            <td>
                <span class="category-badge">${escapeHTML(category)}</span>
            </td>
            <td>${escapeHTML(date)}</td>
            <td class="text-right expense-value">-₹${toIndianRupeeStr(amount)}</td>
            <td class="text-center">
                <button class="btn-delete-row" type="button" data-id="${Number(row.id)}">Delete</button>
            </td>
        `;

        const deleteButton = tr.querySelector('.btn-delete-row');
        if (deleteButton) {
            deleteButton.addEventListener('click', function () {
                dropTransactionRow(Number(row.id));
            });
        }

        tableBody.appendChild(tr);
    });

    if (expensesCollection.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" class="empty-ledger">
                    No transaction statements logged yet.
                </td>
            </tr>
        `;
    }

    const retained = savedBaseSalary - monthlyTotal;

    const salaryOutput = document.getElementById('out-salary');
    const wastedOutput = document.getElementById('out-wasted');
    const retainedOutput = document.getElementById('out-retained');
    const retainedMetric = document.getElementById('retained-metric');

    if (salaryOutput) salaryOutput.textContent = toIndianRupeeStr(savedBaseSalary);
    if (wastedOutput) wastedOutput.textContent = toIndianRupeeStr(monthlyTotal);
    if (retainedOutput) retainedOutput.textContent = toIndianRupeeStr(retained);

    if (retainedMetric) {
        retainedMetric.classList.toggle('negative', retained < 0);
    }

    renderVisualAnalyticsGraphics(categoryTotals, monthlyTotal);
}


async function dropTransactionRow(targetId) {
    try {
        if (apiAvailable) {
            const response = await fetch(`${API_BASE}/expenses/${encodeURIComponent(targetId)}`, {
                method: 'DELETE'
            });

            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.error || 'Transaction could not be deleted.');
            }
        }

        expensesCollection = expensesCollection.filter(function (item) {
            return Number(item.id) !== Number(targetId);
        });

        saveLocalState();
        syncAnalyticsWorkspace();
    } catch (error) {
        console.error('Delete failed:', error);
        alert(error.message || 'Transaction could not be deleted.');
    }
}


// Keep compatibility with any existing inline calls.
window.dropTransactionRow = dropTransactionRow;


// ============================================================
// CHARTS
// ============================================================

function renderVisualAnalyticsGraphics(categoryDataMap, monthlyExpenseTotal) {
    const doughnutCanvas = document.getElementById('chart-doughnut');
    const barCanvas = document.getElementById('chart-bar');
    const emptyMessage = document.getElementById('doughnut-empty');

    if (!doughnutCanvas || !barCanvas) return;

    if (typeof Chart === 'undefined') {
        console.warn('Chart.js is unavailable. Dashboard values will still work.');
        if (emptyMessage) {
            emptyMessage.textContent = 'Charts require an internet connection to load Chart.js.';
            emptyMessage.classList.add('visible');
        }
        return;
    }

    if (emptyMessage) {
        emptyMessage.classList.toggle(
            'visible',
            Object.keys(categoryDataMap).length === 0
        );
    }

    destroyCharts();

    doughnutChartRef = new Chart(doughnutCanvas.getContext('2d'), {
        type: 'doughnut',
        data: {
            labels: Object.keys(categoryDataMap),
            datasets: [{
                data: Object.values(categoryDataMap),
                backgroundColor: [
                    '#6366f1', '#10b981', '#f59e0b', '#ef4444',
                    '#06b6d4', '#8b5cf6', '#ec4899', '#14b8a6'
                ],
                borderWidth: 2,
                borderColor: '#1f2937'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        color: '#9ca3af',
                        font: { size: 10 }
                    }
                }
            },
            cutout: '65%'
        }
    });

    barChartRef = new Chart(barCanvas.getContext('2d'), {
        type: 'bar',
        data: {
            labels: ['Monthly Income', 'Monthly Expenses'],
            datasets: [{
                data: [savedBaseSalary, monthlyExpenseTotal],
                backgroundColor: ['#10b981', '#ef4444'],
                borderRadius: 4,
                barThickness: 35
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    ticks: { color: '#9ca3af' },
                    grid: { display: false }
                },
                y: {
                    beginAtZero: true,
                    ticks: {
                        color: '#9ca3af'
                    },
                    grid: {
                        color: '#374151'
                    }
                }
            },
            plugins: {
                legend: { display: false }
            }
        }
    });
}


function destroyCharts() {
    if (doughnutChartRef) {
        doughnutChartRef.destroy();
        doughnutChartRef = null;
    }

    if (barChartRef) {
        barChartRef.destroy();
        barChartRef = null;
    }
}


// ============================================================
// HELPERS
// ============================================================

function toIndianRupeeStr(amount) {
    return new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(Number(amount) || 0);
}


function escapeHTML(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}


function setStatus(message, isError) {
    const status = document.getElementById('expense-status');
    if (!status) return;

    status.textContent = message || '';
    status.className = `status-message ${message ? 'visible' : ''} ${isError ? 'error' : 'success'}`;
}


function clearStatus() {
    setStatus('', false);
}
