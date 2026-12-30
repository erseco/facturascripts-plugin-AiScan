/**
 * This file is part of AiScan plugin for FacturaScripts.
 * Copyright (C) 2026 Ernesto Serrano <info@ernesto.es>
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * GENERATED FILE: do not edit Assets/JS/aiscan-workflow.js by hand. Edit the
 * fragments in Assets/JS/workflow/ and run `make js` (issue #137).
 */

'use strict';

(() => {
    // ── State ──────────────────────────────────────────────────────────
    const state = {
        documents: [],
        currentIndex: 0,
        importMode: null,
        updateStockPurchaseData: false,
        codpago: null,
        partyType: 'supplier',
        useHistory: false,
        availableProviders: [],
        // Provider/model pairs the user can analyze with (#89)
        availableModels: [],
        defaultProvider: null,
        defaultModel: null,
        // Provider/model configured as the plugin default, for the badge (#89)
        configuredDefault: null,
        extractionPrompt: null,
        maxParallelRequests: 5,
        selectedIndices: new Set(),
        selectionAnchorIndex: null,
        sortField: 'upload_order',
        queueLocked: false,
        // Modo depuración / mock (sin IA)
        debugMode: !!(window.aiscanDebugMode),
        mockFixtures: Array.isArray(window.aiscanMockFixtures) ? window.aiscanMockFixtures.slice() : [],
        mockFixture: window.aiscanMockFixture || '',
        // Skip AI scan and open empty editable review panel (#67)
        manualEntryOnly: false,
    };

    const PARTY_SUPPLIER = 'supplier';
    const PARTY_CREDITOR = 'creditor';

    const STATUS = {
        PENDING: 'pending',
        ANALYZING: 'analyzing',
        ANALYZED: 'analyzed',
        NEEDS_REVIEW: 'needs_review',
        DISCARDED: 'discarded',
        READY: 'ready',
        IMPORTED: 'imported',
        FAILED: 'failed',
    };

    const STATUS_LABELS = {
        pending: {cls: 'text-bg-secondary', icon: 'fa-clock'},
        analyzing: {cls: 'text-bg-info', icon: 'fa-spinner fa-spin'},
        analyzed: {cls: 'text-bg-primary', icon: 'fa-check'},
        needs_review: {cls: 'text-bg-warning', icon: 'fa-exclamation-triangle'},
        discarded: {cls: 'text-bg-dark', icon: 'fa-ban'},
        ready: {cls: 'text-bg-success', icon: 'fa-check-circle'},
        imported: {cls: 'text-bg-success', icon: 'fa-file-invoice'},
        failed: {cls: 'text-bg-danger', icon: 'fa-times-circle'},
    };

    const MIN_AUTOCOMPLETE_QUERY_LENGTH = 2;
    const AUTOCOMPLETE_OPTION_SELECTOR = '[data-autocomplete-option]';

    // ── Helpers ────────────────────────────────────────────────────────

    // Issue #135: un 4xx/5xx no se puede tratar como una respuesta buena. Si trae
    // JSON se devuelve marcado como error (los llamantes ya miran success/error);
    // si no, se lanza para que lo recoja el catch de quien llama.
    async function readJsonResponse(response) {
        let data = null;
        try {
            data = await response.json();
        } catch (e) {
            data = null;
        }
        if (response.ok && data !== null) {
            return data;
        }
        const message = data && data.error
            ? data.error
            : trans('aiscan-request-failed', {'%status%': String(response.status)});
        if (!response.ok && data && typeof data === 'object') {
            return {...data, success: false, error: message};
        }
        throw new Error(message);
    }

    // Issue #135: durante el análisis en paralelo, cada documento que terminaba
    // repintaba el formulario del documento abierto y borraba lo que el usuario
    // estaba escribiendo. Solo se repinta el documento que ha cambiado.
    function resolveReviewRefresh(changedDoc, current, modalOpen) {
        if (!current || (changedDoc && changedDoc !== current)) {
            return 'skip';
        }
        const reviewable = [STATUS.ANALYZING, STATUS.ANALYZED, STATUS.NEEDS_REVIEW, STATUS.FAILED];
        if (!reviewable.includes(current.status)) {
            return 'skip';
        }
        return modalOpen ? 'defer' : 'render';
    }

    let formTokenCounter = 0;

    // Issue #129: el servidor rechaza un token ya usado, así que cada petición
    // lleva el token de la página con un sufijo distinto (solo se firma la
    // primera parte del token).
    function withFormToken(url) {
        const token = window.aiscanFormToken || '';
        if (!token) {
            return url;
        }
        formTokenCounter += 1;
        const separator = url.indexOf('?') === -1 ? '?' : '&';
        return url + separator + 'multireqtoken=' + encodeURIComponent(token + formTokenCounter);
    }

    function apiFetch(url, options) {
        return fetch(withFormToken(url), options);
    }

    function trans(key, replacements) {
        let value = key;
        if (window.i18n && typeof window.i18n.trans === 'function') {
            value = window.i18n.trans(key);
        }
        if (value === key && window.aiscanI18n && window.aiscanI18n[key]) {
            value = window.aiscanI18n[key];
        }
        if (value === key) {
            return key;
        }
        if (replacements) {
            Object.entries(replacements).forEach(([k, v]) => {
                value = value.replaceAll(k, v == null ? '' : String(v));
            });
        }
        return value;
    }

    function escapeHtml(value) {
        const div = document.createElement('div');
        div.textContent = value == null ? '' : String(value);
        return div.innerHTML;
    }

    function escapeAttr(value) {
        return escapeHtml(value).replace(/"/g, '&quot;');
    }

    function checkTotalMismatch(data) {
        if (!data?.invoice?.total || !data?.lines?.length) {
            return null;
        }
        const invoiceTotal = parseFloat(data.invoice.total) || 0;
        let calcTotal = 0;
        for (const line of data.lines) {
            const qty = parseFloat(line.cantidad ?? line.quantity ?? 1);
            const price = parseFloat(line.pvpunitario ?? line.unit_price ?? 0);
            const dto = parseFloat(line.dtopor ?? line.discount ?? 0);
            const tax = parseFloat(line.iva ?? line.tax_rate ?? 0);
            const irpf = parseFloat(line.irpf ?? 0);
            const base = qty * price * (1 - dto / 100);
            calcTotal += base + base * (tax / 100) - base * (irpf / 100);
        }
        const diffCents = Math.round(calcTotal * 100) - Math.round(invoiceTotal * 100);
        if (diffCents !== 0) {
            return {
                message: trans('aiscan-total-mismatch', {
                    '%calculated%': fmtNumber(calcTotal),
                    '%invoice%': fmtNumber(invoiceTotal),
                }),
                isRounding: Math.abs(diffCents) <= 5,
            };
        }
        return null;
    }

    function filterOutDynamicWarnings(data) {
        const staticValidationErrors = Array.isArray(data?._validation_errors) ? data._validation_errors : [];
        const dynamicWarnings = [
            data?._total_mismatch_warning,
            trans('aiscan-missing-supplier-tax-id'),
            trans('aiscan-supplier-name-required'),
        ].filter(Boolean);
        return staticValidationErrors.filter(message => !dynamicWarnings.includes(message));
    }

    function getValidationWarnings(data) {
        const warnings = filterOutDynamicWarnings(data);
        const totalMismatch = checkTotalMismatch(data);
        if (totalMismatch) {
            warnings.push(totalMismatch.message);
        }

        // Issue #78: always surface blocking identity errors in the warnings list.
        getBlockingImportErrors(data).forEach(msg => {
            if (msg && !warnings.includes(msg)) {
                warnings.push(msg);
            }
        });

        return warnings;
    }

    /**
     * Vital fields required before marking ready / importing (#78).
     * Mirrors SchemaValidator::getImportBlockingErrors().
     */
    function getBlockingImportErrors(data) {
        const errors = [];
        if (!data || typeof data !== 'object') {
            return errors;
        }

        const invoice = data.invoice || {};
        const supplier = data.supplier || {};
        const number = String(invoice.number ?? '').trim();
        const issueDate = String(invoice.issue_date ?? '').trim();
        const matchedId = String(supplier.matched_supplier_id ?? '').trim();
        const name = String(supplier.name ?? '').trim();
        const taxId = String(supplier.tax_id ?? '').trim();

        if (!number) {
            errors.push(trans('aiscan-missing-required-invoice-field', {
                '%field%': trans('number'),
            }));
        }
        if (!issueDate) {
            errors.push(trans('aiscan-missing-required-invoice-field', {
                '%field%': trans('date'),
            }));
        }

        if (!matchedId) {
            if (!name) {
                errors.push(trans('aiscan-supplier-name-required'));
            }
            if (!taxId) {
                errors.push(trans('aiscan-missing-supplier-tax-id'));
            }
        }

        return errors;
    }

    function canMarkDocReady(data) {
        return getBlockingImportErrors(data).length === 0;
    }

    /**
     * If a previously approved doc loses vital fields, revoke READY (#78).
     * @returns {boolean} true when status/decision changed
     */
    function revokeReadyIfBlocked(doc, data) {
        if (!doc || doc.status !== STATUS.READY) {
            return false;
        }
        if (canMarkDocReady(data || doc.extractedData)) {
            return false;
        }
        doc.status = STATUS.NEEDS_REVIEW;
        doc.reviewDecision = null;
        return true;
    }

    function renderValidationWarningsHtml(validationErrors) {
        if (validationErrors.length === 0) {
            return '';
        }

        return `
            <strong class="small"><i class="fa-solid fa-triangle-exclamation me-1"></i>${escapeHtml(trans('aiscan-validation-warnings'))}</strong>
            <ul class="mb-0 small">${validationErrors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
        `;
    }

    function updateValidationWarnings() {
        const container = document.getElementById('aiscan-validation-warnings');
        const doc = currentDoc();
        if (!container || !doc?.extractedData) {
            updateMarkReadyButton();
            return;
        }

        const data = collectFormData(doc.extractedData);
        const validationErrors = getValidationWarnings(data);
        if (validationErrors.length === 0) {
            container.className = 'd-none';
            container.innerHTML = '';
        } else {
            container.className = 'alert alert-danger py-2';
            container.innerHTML = renderValidationWarningsHtml(validationErrors);
        }

        updateMarkReadyButton(data);
    }

    function updateMarkReadyButton(dataOverride) {
        const btn = document.getElementById('aiscan-mark-ready-btn');
        const hint = document.getElementById('aiscan-mark-ready-hint');
        const doc = currentDoc();
        const data = dataOverride
            || (doc?.extractedData ? collectFormData(doc.extractedData) : null);
        const blocking = getBlockingImportErrors(data);
        const canReady = blocking.length === 0;

        if (doc && data) {
            // Keep extractedData in sync with the form before status checks.
            doc.extractedData = data;
            if (revokeReadyIfBlocked(doc, data)) {
                renderSidebar();
            }
        }

        if (!btn) {
            return;
        }

        // Issue #127: show that the invoice is already marked as ready.
        const isReady = canReady && doc?.status === STATUS.READY;
        btn.disabled = !canReady || isReady;
        btn.title = canReady
            ? ''
            : (trans('aiscan-cannot-mark-ready') || blocking.join(' '));
        btn.innerHTML = `<i class="fa-solid fa-check me-1"></i>${escapeHtml(
            trans(isReady ? 'aiscan-marked-ready' : 'aiscan-mark-ready'))}`;

        if (hint) {
            if (canReady) {
                hint.classList.add('d-none');
                hint.innerHTML = '';
            } else {
                hint.classList.remove('d-none');
                const list = blocking.map(e => `<li>${escapeHtml(e)}</li>`).join('');
                hint.innerHTML = `
                    <strong class="small"><i class="fa-solid fa-ban me-1"></i>${escapeHtml(trans('aiscan-cannot-mark-ready'))}</strong>
                    <ul class="mb-1 small">${list}</ul>
                    <p class="mb-0 small text-muted">${escapeHtml(trans('aiscan-rescan-hint'))}</p>
                `;
            }
        }
    }

    function checkInBatchDuplicate(doc) {
        const inv = doc.extractedData?.invoice;
        if (!inv?.number) {
            return null;
        }
        const supplierId = doc.extractedData?.supplier?.matched_supplier_id || '';
        for (const other of state.documents) {
            if (other === doc || !other.extractedData?.invoice?.number) {
                continue;
            }
            const otherInv = other.extractedData.invoice;
            const otherSupplier = other.extractedData.supplier?.matched_supplier_id || '';
            if (
                otherInv.number === inv.number
                && otherInv.issue_date === inv.issue_date
                && otherSupplier === supplierId
                && Math.abs((otherInv.total || 0) - (inv.total || 0)) < 0.02
                && (other.status === STATUS.ANALYZED || other.status === STATUS.READY || other.status === STATUS.NEEDS_REVIEW)
            ) {
                return trans('aiscan-duplicate-in-batch', {'%name%': other.originalName});
            }
        }
        return null;
    }

    function currentDoc() {
        return state.documents[state.currentIndex] || null;
    }

    function applySelectionRange(selectedIndices, sortedIndices, anchorIndex, targetIndex, checked) {
        const anchorPos = sortedIndices.indexOf(anchorIndex);
        const targetPos = sortedIndices.indexOf(targetIndex);
        if (anchorPos === -1 || targetPos === -1) {
            return false;
        }

        const start = Math.min(anchorPos, targetPos);
        const end = Math.max(anchorPos, targetPos);

        for (let position = start; position <= end; position++) {
            const index = sortedIndices[position];
            if (checked) {
                selectedIndices.add(index);
            } else {
                selectedIndices.delete(index);
            }
        }

        return true;
    }

    function resolveAutocompleteKeyAction(key, isOpen, activeIndex, itemCount) {
        if (!isOpen || itemCount < 1) {
            return null;
        }

        if (key === 'ArrowDown') {
            return {
                type: 'highlight',
                index: Math.min(itemCount - 1, activeIndex < 0 ? 0 : activeIndex + 1),
                preventDefault: true,
            };
        }

        if (key === 'ArrowUp') {
            return {
                type: 'highlight',
                index: Math.max(0, activeIndex < 0 ? itemCount - 1 : activeIndex - 1),
                preventDefault: true,
            };
        }

        if (key === 'Enter' || key === 'Tab') {
            return {
                type: 'select',
                index: activeIndex < 0 ? 0 : Math.min(activeIndex, itemCount - 1),
                moveFocus: key === 'Tab',
                preventDefault: true,
            };
        }

        if (key === 'Escape') {
            return {type: 'close', preventDefault: true};
        }

        return null;
    }

    // ── Autocomplete ───────────────────────────────────────────────────
    // Issue #147: piezas comunes de los buscadores de producto (predeterminado,
    // modal y línea) y de proveedor, que antes repetía cada uno.

    function autocompleteNoResultsHtml() {
        return `<div class="list-group-item small text-muted">${escapeHtml(trans('aiscan-no-results'))}</div>`;
    }

    // Botones de resultado de producto. Con idPrefix son opciones navegables con
    // el teclado (role="option" + id para aria-activedescendant).
    function buildProductOptionsHtml(items, idPrefix = '', extraClass = '') {
        return items.map((item, index) => {
            const aria = idPrefix
                ? ` id="${idPrefix}-option-${index}" role="option" aria-selected="false" data-autocomplete-option="1"`
                : '';
            const cls = extraClass ? ' ' + extraClass : '';
            return `<button type="button" class="list-group-item list-group-item-action small py-1${cls}"${aria} data-ref="${escapeAttr(item.referencia)}" data-desc="${escapeAttr(item.description)}">
                    <strong>${escapeHtml(item.referencia)}</strong> <span class="text-muted">${escapeHtml(item.description)}</span>
                </button>`;
        }).join('');
    }

    // Busca en una acción de AiScanInvoice y descarta las respuestas que llegan
    // tarde: solo la última consulta resuelve con resultados, las anteriores con
    // null (también si fallan), para no pintar una lista vieja encima de la nueva.
    function createLatestSearch(action) {
        let requestId = 0;
        return query => {
            const current = ++requestId;
            return apiFetch('AiScanInvoice?' + new URLSearchParams({action, query}))
                .then(readJsonResponse)
                .then(data => {
                    if (current !== requestId) {
                        return null;
                    }
                    return Array.isArray(data.results) ? data.results : [];
                })
                .catch(error => {
                    if (current !== requestId) {
                        return null;
                    }
                    throw error;
                });
        };
    }

    function closeAutocomplete(resultsDiv, input) {
        resultsDiv.innerHTML = '';
        resultsDiv.classList.add('d-none');
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }

    // Marca la opción activa y la anuncia con aria-activedescendant.
    function highlightAutocompleteOption(resultsDiv, input, activeIndex) {
        const options = Array.from(resultsDiv?.querySelectorAll(AUTOCOMPLETE_OPTION_SELECTOR) || []);
        options.forEach((option, index) => {
            const isActive = index === activeIndex;
            option.classList.toggle('active', isActive);
            option.setAttribute('aria-selected', isActive ? 'true' : 'false');
            if (isActive && input) {
                input.setAttribute('aria-activedescendant', option.id);
            }
            if (isActive && typeof option.scrollIntoView === 'function') {
                option.scrollIntoView({block: 'nearest'});
            }
        });
        if (input && (activeIndex < 0 || !options[activeIndex])) {
            input.removeAttribute('aria-activedescendant');
        }
        return options;
    }

    // Issue #147: datos del proveedor elegido, venga de la búsqueda, de la
    // desambiguación, del alta o de un CIF que ya existía.
    function applySelectedSupplier(supplier, selected, matchStatus) {
        return Object.assign(supplier, {
            matched_supplier_id: selected.id,
            matched_name: selected.name,
            match_status: matchStatus,
            name: selected.name,
            tax_id: selected.tax_id || '',
            codpago: selected.codpago || '',
        });
    }

    // ── Initialization ─────────────────────────────────────────────────

    document.addEventListener('DOMContentLoaded', init);

    function init() {
        const providerSelect = document.getElementById('aiscan-provider-select');
        if (providerSelect && providerSelect.value) {
            state.availableModels = Array.from(providerSelect.options)
                .filter(o => o.value)
                .map(o => ({
                    provider: o.value,
                    model: o.dataset ? (o.dataset.model || '') : '',
                    label: o.textContent,
                }));
            state.availableProviders = state.availableModels
                .map(c => c.provider)
                .filter((p, i, all) => all.indexOf(p) === i);
            const initial = selectedModelChoice();
            state.defaultProvider = initial.provider;
            state.defaultModel = initial.model;
            // The view preselects the configured default, so this is it.
            state.configuredDefault = initial;
        }
        bindUploadStep();
        bindReviewStep();
        bindImportStep();
        bindSplitHandle();
    }

    // ── Step 1: Upload ─────────────────────────────────────────────────

    function bindUploadStep() {
        const dropZone = document.getElementById('aiscan-drop-zone');
        const fileInput = document.getElementById('aiscan-file-input');
        const uploadBtn = document.getElementById('aiscan-upload-btn');

        if (!dropZone || !fileInput) {
            return;
        }

        dropZone.addEventListener('click', () => {
            if (isUploadQueueLocked()) {
                return;
            }
            fileInput.click();
        });
        // Issue #135: la zona de subida también se abre con el teclado.
        dropZone.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') {
                return;
            }
            e.preventDefault();
            if (!isUploadQueueLocked()) {
                fileInput.click();
            }
        });
        dropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            if (isUploadQueueLocked()) {
                return;
            }
            dropZone.classList.add('aiscan-drag-over');
        });
        dropZone.addEventListener('dragleave', (e) => {
            if (!dropZone.contains(e.relatedTarget)) {
                dropZone.classList.remove('aiscan-drag-over');
            }
        });
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.classList.remove('aiscan-drag-over');
            if (e.dataTransfer.files.length > 0) {
                onFilesSelected(e.dataTransfer.files);
            }
        });

        fileInput.addEventListener('change', () => {
            if (fileInput.files.length > 0) {
                onFilesSelected(fileInput.files);
            }
        });

        uploadBtn.addEventListener('click', startUploadAndAnalyze);

        document.querySelectorAll('input[name="import_mode"]').forEach(radio => {
            radio.addEventListener('change', () => {
                state.importMode = radio.value;
                document.getElementById('aiscan-import-mode-error')?.classList.add('d-none');
            });
        });

        // Forma de pago solo en revisión (#57). Aquí solo se fija el valor por defecto.
        state.codpago = window.aiscanDefaultCodpago || '';

        const partyTypeSelect = document.getElementById('aiscan-party-type-select');
        if (partyTypeSelect) {
            state.partyType = normalizePartyType(partyTypeSelect.value);
            partyTypeSelect.addEventListener('change', () => {
                state.partyType = normalizePartyType(partyTypeSelect.value);
            });
        } else {
            state.partyType = PARTY_SUPPLIER;
        }

        const historyCheckbox = document.getElementById('use-history');
        if (historyCheckbox) {
            historyCheckbox.addEventListener('change', () => {
                state.useHistory = historyCheckbox.checked;
            });
        }

        bindMockDebugControls();

        dropZoneDefaultHtml = dropZone.innerHTML;

        const fileListBody = document.getElementById('aiscan-file-list-body');
        if (fileListBody) {
            fileListBody.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-aiscan-remove-file]');
                if (!btn) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                const index = parseInt(btn.getAttribute('data-aiscan-remove-file'), 10);
                if (Number.isInteger(index)) {
                    applyRemoveSelectedFile(index);
                    renderSelectedFiles();
                }
            });
        }
    }

    /**
     * Controles de modo depuración (proveedor mock + fixture).
     * Solo visibles cuando AiScanSettings.debug_mode está activo.
     */
    function bindMockDebugControls() {
        const panel = document.getElementById('aiscan-mock-panel');
        if (!panel || !state.debugMode) {
            return;
        }
        panel.classList.remove('d-none');

        const fixtureSelect = document.getElementById('aiscan-mock-fixture-select');
        const nextBtn = document.getElementById('aiscan-mock-next-fixture');
        const providerSelect = document.getElementById('aiscan-provider-select');

        if (fixtureSelect) {
            if (state.mockFixtures.length && !state.mockFixture) {
                state.mockFixture = state.mockFixtures[0];
            }
            fixtureSelect.innerHTML = state.mockFixtures.map(name =>
                `<option value="${escapeAttr(name)}"${name === state.mockFixture ? ' selected' : ''}>${escapeHtml(name)}</option>`
            ).join('');
            fixtureSelect.addEventListener('change', () => {
                state.mockFixture = fixtureSelect.value;
            });
        }

        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                if (!state.mockFixtures.length) {
                    return;
                }
                const idx = state.mockFixtures.indexOf(state.mockFixture);
                const next = state.mockFixtures[(idx + 1) % state.mockFixtures.length];
                state.mockFixture = next;
                if (fixtureSelect) {
                    fixtureSelect.value = next;
                }
                // Prefer mock provider when cycling fixtures
                if (providerSelect) {
                    const hasMock = Array.from(providerSelect.options).some(o => o.value === 'mock');
                    if (hasMock) {
                        providerSelect.value = 'mock';
                        state.defaultProvider = 'mock';
                    }
                }
                const label = document.getElementById('aiscan-mock-current-label');
                if (label) {
                    label.textContent = next;
                }
            });
        }

        if (providerSelect) {
            providerSelect.addEventListener('change', () => {
                const mockBox = document.getElementById('aiscan-mock-fixture-box');
                if (mockBox) {
                    mockBox.classList.toggle('d-none', providerSelect.value !== 'mock');
                }
            });
            // Initial visibility
            const mockBox = document.getElementById('aiscan-mock-fixture-box');
            if (mockBox) {
                mockBox.classList.toggle('d-none', providerSelect.value !== 'mock');
            }
        }
    }

    function normalizePartyType(value) {
        const normalized = String(value || '').toLowerCase().trim();
        if (normalized === PARTY_CREDITOR || normalized === 'acreedor') {
            return PARTY_CREDITOR;
        }
        return PARTY_SUPPLIER;
    }

    function isCreditorPartyType(value) {
        return normalizePartyType(value) === PARTY_CREDITOR;
    }

    function applyPartyTypeToSupplier(supplier, partyType) {
        const target = supplier && typeof supplier === 'object' ? supplier : {};
        const normalized = normalizePartyType(partyType);
        target.party_type = normalized;
        target.is_creditor = normalized === PARTY_CREDITOR;
        return target;
    }

    function resolveDocPartyType(doc) {
        if (doc?.extractedData?.supplier?.party_type) {
            return normalizePartyType(doc.extractedData.supplier.party_type);
        }
        if (doc?.extractedData?.supplier && Object.prototype.hasOwnProperty.call(doc.extractedData.supplier, 'is_creditor')) {
            return doc.extractedData.supplier.is_creditor ? PARTY_CREDITOR : PARTY_SUPPLIER;
        }
        if (doc?._partyType) {
            return normalizePartyType(doc._partyType);
        }
        return normalizePartyType(state.partyType);
    }



    let dropZoneDefaultHtml = '';

    function isUploadQueueLocked() {
        return !!state.queueLocked;
    }

    function setUploadQueueLocked(locked) {
        state.queueLocked = !!locked;
    }

    function applySelectedFiles(fileList) {
        if (isUploadQueueLocked()) {
            return state.documents;
        }
        const incoming = Array.from(fileList || []);
        if (incoming.length === 0) {
            return state.documents;
        }
        state.documents = mergeSelectedFiles(state.documents, incoming, state.partyType);
        return state.documents;
    }

    function applyRemoveSelectedFile(index) {
        if (isUploadQueueLocked()) {
            return state.documents;
        }
        state.documents = removeSelectedFile(state.documents, index);
        return state.documents;
    }

    function applyUploadedFileMeta(doc, uploaded) {
        if (!doc || !uploaded) {
            return doc;
        }
        if (uploaded.tmp_file) {
            doc.tmpFile = uploaded.tmp_file;
        }
        if (uploaded.mime_type) {
            doc.mimeType = uploaded.mime_type;
        }
        if (uploaded.original_name) {
            doc.originalName = uploaded.original_name;
        }
        if (uploaded.size != null && uploaded.size !== '') {
            const size = Number(uploaded.size);
            if (Number.isFinite(size)) {
                doc.size = size;
            }
        }
        return doc;
    }

    function previewAsPdf(doc) {
        if (!doc) {
            return false;
        }
        const originalType = doc.file && doc.file.type ? String(doc.file.type) : '';
        if (originalType.indexOf('image/') === 0) {
            return false;
        }
        return (doc.mimeType || '') === 'application/pdf';
    }

    function createPendingDocument(file, index, partyType) {
        return {
            index,
            file,
            originalName: file.name,
            mimeType: file.type,
            size: file.size,
            objectUrl: URL.createObjectURL(file),
            tmpFile: null,
            status: STATUS.PENDING,
            extractedData: null,
            error: null,
            reviewDecision: null,
            _partyType: partyType,
        };
    }

    function mergeSelectedFiles(existingDocs, incomingFiles, partyType) {
        const docs = Array.isArray(existingDocs) ? existingDocs.slice() : [];
        Array.from(incomingFiles || []).forEach(file => {
            if (!file) {
                return;
            }
            docs.push(createPendingDocument(file, docs.length, partyType));
        });
        return docs;
    }

    function removeSelectedFile(docs, index) {
        const next = Array.isArray(docs) ? docs.slice() : [];
        if (!Number.isInteger(index) || index < 0 || index >= next.length) {
            return next;
        }
        const [removed] = next.splice(index, 1);
        if (removed?.objectUrl) {
            URL.revokeObjectURL(removed.objectUrl);
        }
        next.forEach((doc, i) => {
            doc.index = i;
        });
        return next;
    }

    function buildSelectedFileListHtml(docs) {
        return (Array.isArray(docs) ? docs : []).map((doc, i) => {
            const file = doc.file || {};
            const name = doc.originalName || file.name || '';
            const type = doc.mimeType || file.type || '';
            const size = doc.size ?? file.size ?? 0;
            const icon = type === 'application/pdf' ? 'fa-file-pdf text-danger' : 'fa-file-image text-primary';
            const sizeMb = (size / 1024 / 1024).toFixed(2);
            const removeLabel = trans('aiscan-remove-file', {'%name%': name});
            const locked = isUploadQueueLocked();
            const disabledAttr = locked ? ' disabled aria-disabled="true"' : '';
            return `<div class="list-group-item py-1 px-2 d-flex align-items-center justify-content-between" role="listitem">
                <div class="d-flex align-items-center min-width-0">
                    <i class="fa-solid ${icon} me-2" aria-hidden="true"></i>
                    <span class="text-truncate small">${escapeHtml(name)}</span>
                </div>
                <div class="d-flex align-items-center ms-2">
                    <span class="text-muted small me-2" style="white-space:nowrap">${sizeMb} MB</span>
                    <button type="button" class="btn btn-sm btn-outline-danger py-0 px-1 aiscan-remove-file"
                        data-aiscan-remove-file="${i}" aria-label="${escapeAttr(removeLabel)}" title="${escapeAttr(removeLabel)}"${disabledAttr}>
                        <i class="fa-solid fa-trash" aria-hidden="true"></i>
                    </button>
                </div>
            </div>`;
        }).join('');
    }

    function renderSelectedFiles() {
        const dropZone = document.getElementById('aiscan-drop-zone');
        const fileListEl = document.getElementById('aiscan-file-list');
        const fileListBody = document.getElementById('aiscan-file-list-body');
        const fileCount = document.getElementById('aiscan-file-count');
        const uploadBtn = document.getElementById('aiscan-upload-btn');
        const fileInput = document.getElementById('aiscan-file-input');
        const count = state.documents.length;
        const locked = isUploadQueueLocked();

        if (dropZone) {
            dropZone.classList.toggle('aiscan-queue-locked', locked);
            dropZone.setAttribute('aria-disabled', locked ? 'true' : 'false');
            if (count === 0) {
                dropZone.innerHTML = dropZoneDefaultHtml;
            } else {
                const hint = locked ? trans('aiscan-uploading-file') : trans('aiscan-add-more-files');
                dropZone.innerHTML = `
                    <div>
                        <div class="fs-3 mb-2 text-success"><i class="fa-solid fa-check-circle"></i></div>
                        <div class="fw-semibold">${escapeHtml(trans('aiscan-files-selected', {'%count%': String(count)}))}</div>
                        <div class="small text-muted mt-2">${escapeHtml(hint)}</div>
                    </div>
                `;
            }
        }

        if (fileListEl && fileListBody) {
            if (count === 0) {
                fileListEl.classList.add('d-none');
                fileListBody.innerHTML = '';
            } else {
                fileListEl.classList.remove('d-none');
                fileListBody.setAttribute(
                    'aria-label',
                    trans('aiscan-files-selected', {'%count%': String(count)})
                );
                fileListBody.innerHTML = buildSelectedFileListHtml(state.documents);
            }
        }
        if (fileCount) {
            fileCount.textContent = count
                ? trans('aiscan-files-selected', {'%count%': String(count)})
                : '';
        }
        if (fileInput) {
            fileInput.disabled = locked;
        }
        if (uploadBtn && !locked) {
            uploadBtn.disabled = count === 0;
        }
    }

    function onFilesSelected(fileList) {
        if (isUploadQueueLocked()) {
            const lockedInput = document.getElementById('aiscan-file-input');
            if (lockedInput) {
                lockedInput.value = '';
            }
            return;
        }
        const incoming = Array.from(fileList || []);
        if (incoming.length === 0) {
            return;
        }

        applySelectedFiles(incoming);
        renderSelectedFiles();

        const fileInput = document.getElementById('aiscan-file-input');
        if (fileInput) {
            fileInput.value = '';
        }
    }

    async function startUploadAndAnalyze() {
        if (!state.importMode) {
            const errorEl = document.getElementById('aiscan-import-mode-error');
            if (errorEl) {
                errorEl.classList.remove('d-none');
            }
            return;
        }

        const uploadBtn = document.getElementById('aiscan-upload-btn');
        setUploadQueueLocked(true);
        renderSelectedFiles();
        uploadBtn.disabled = true;
        uploadBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin me-1"></i>${escapeHtml(trans('aiscan-uploading-file'))}`;

        // Save user's model choice BEFORE upload (buildProviderSelect will rebuild the dropdown)
        const userSelectedChoice = selectedModelChoice();

        // Upload in chunks to avoid PHP max_file_uploads limit
        const chunkSize = 10;
        const docs = state.documents;
        let firstData = null;

        try {
            for (let start = 0; start < docs.length; start += chunkSize) {
                const chunk = docs.slice(start, start + chunkSize);
                const formData = new FormData();
                chunk.forEach((doc, i) => {
                    formData.append('invoice_files[]', doc.file);
                    formData.append('client_indices[]', String(start + i));
                });
                const convertToPdf = document.getElementById('aiscan-convert-to-pdf');
                formData.append('convert_to_pdf', convertToPdf && convertToPdf.checked ? '1' : '0');

                const response = await apiFetch('AiScanInvoice?action=upload', {
                    method: 'POST',
                    body: formData,
                });
                const data = await readJsonResponse(response);

                if (!data.success) {
                    throw new Error(data.error || trans('aiscan-no-file-uploaded'));
                }

                if (!firstData) {
                    firstData = data;
                    state.availableProviders = data.available_providers || [data.provider];
                    state.availableModels = data.available_models || [];
                    state.extractionPrompt = data.extraction_prompt || '';
                    state.maxParallelRequests = data.max_parallel_requests || 5;
                    state.defaultProvider = userSelectedChoice.provider;
                    state.defaultModel = userSelectedChoice.model;
                    if (data.provider) {
                        state.configuredDefault = {provider: data.provider, model: data.model || ''};
                    }
                }

                const uploadedFiles = data.files || [];
                uploadedFiles.forEach(uf => {
                    const idx = start + uf.client_index;
                    const doc = docs[idx];
                    if (doc) {
                        applyUploadedFileMeta(doc, uf);
                    }
                });

                if (data.errors && data.errors.length > 0) {
                    data.errors.forEach(err => {
                        const idx = start + err.client_index;
                        const doc = docs[idx];
                        if (doc) {
                            doc.status = STATUS.FAILED;
                            doc.error = err.error;
                        }
                    });
                }
            }

            buildProviderSelect();

            // Force manual entry when no AI provider is available (#67).
            const providers = state.availableProviders || [];
            if (!providers.length) {
                state.manualEntryOnly = true;
                const manualCb = document.getElementById('aiscan-manual-entry');
                if (manualCb) {
                    manualCb.checked = true;
                }
            }

            showStep('review');
            state.currentIndex = 0;
            renderCurrentDocument();

            if (state.manualEntryOnly) {
                openAllAsManualEntry(trans('aiscan-scan-failed-no-provider'));
            } else {
                analyzeAllPending();
            }
        } catch (error) {
            setUploadQueueLocked(false);
            renderSelectedFiles();
            uploadBtn.disabled = false;
            updateUploadButtonLabel();
            alert(error.message);
        }
    }

    /**
     * Open the review panel for every uploaded document with an empty editable
     * payload (no AI call). Used when the user chooses manual entry or when
     * no provider/API key is configured.
     */
    function openAllAsManualEntry(message) {
        const msg = message || trans('aiscan-scan-failed-manual-entry');
        state.documents.forEach(doc => {
            if (!doc.tmpFile || doc.status === STATUS.FAILED) {
                return;
            }
            applyManualEntryFallback(doc, {
                message: msg,
                scanFailureCode: 'manual_entry',
            });
        });
        if (document.getElementById('aiscan-review') || document.getElementById('aiscan-preview-area')) {
            renderCurrentDocument();
        }
    }

    /**
     * Empty extraction shell matching the server-side schema so the review
     * form and import pipeline work without a prior successful scan.
     */
    function buildEmptyExtractedData(message) {
        const warning = message || '';
        return {
            document_type: null,
            supplier: {
                name: null,
                tax_id: null,
                email: null,
                phone: null,
                website: null,
                address: null,
            },
            customer: {
                name: null,
                tax_id: null,
                address: null,
            },
            invoice: {
                number: null,
                issue_date: null,
                due_date: null,
                currency: null,
                subtotal: null,
                tax_amount: null,
                withholding_amount: null,
                total: null,
                summary: null,
                payment_terms: null,
            },
            taxes: [],
            lines: [],
            confidence: {
                supplier_name: 0,
                supplier_tax_id: 0,
                invoice_number: 0,
                issue_date: 0,
                total: 0,
                lines: 0,
            },
            warnings: warning ? [warning] : [],
            _validation_errors: [],
            _provider: null,
            _scan_failed: true,
        };
    }

    /**
     * Apply controlled scan-failure / manual-entry payload: keep the document
     * reviewable and importable instead of STATUS.FAILED.
     */
    function applyManualEntryFallback(doc, options) {
        const opts = options || {};
        const message = opts.message || trans('aiscan-scan-failed-manual-entry');
        const data = opts.data && typeof opts.data === 'object'
            ? opts.data
            : buildEmptyExtractedData(message);

        if (!Array.isArray(data.warnings)) {
            data.warnings = [];
        }
        if (message && !data.warnings.includes(message)) {
            data.warnings.unshift(message);
        }
        data._scan_failed = true;

        doc.extractedData = data;
        doc.scanFailed = true;
        doc.scanFailedMessage = message;
        doc.scanFailureCode = opts.scanFailureCode || data._scan_failure_code || 'unknown';
        doc.error = null;
        finalizeAnalyzedDoc(doc);
        // Always require review when scan did not populate fields.
        doc.status = STATUS.NEEDS_REVIEW;
    }

    /**
     * Handle analyze API response: success, multi-invoice, or scan_failed.
     * Returns true when the document was finalized (including manual fallback).
     */
    function applyAnalyzeResponse(doc, data) {
        if (data && data.scan_failed) {
            applyManualEntryFallback(doc, {
                message: data.message || trans('aiscan-scan-failed-manual-entry'),
                data: data.data,
                scanFailureCode: data.scan_failure_code || 'unknown',
            });
            return true;
        }

        if (data && data.error) {
            throw new Error(data.error);
        }

        if (data && data._multi_invoice && Array.isArray(data.invoices) && data.invoices.length > 1) {
            handleMultiInvoiceResponse(doc, data.invoices);
            return true;
        }

        if (!data || !data.data) {
            throw new Error(trans('aiscan-scan-failed-invalid-response'));
        }

        doc.extractedData = data.data;
        doc.scanFailed = false;
        doc.scanFailedMessage = null;
        doc.scanFailureCode = null;
        doc.error = null;
        finalizeAnalyzedDoc(doc);
        return true;
    }

    async function analyzeAllPending() {
        const choice = selectedModelChoice();
        const concurrency = state.maxParallelRequests;
        const queue = state.documents.filter(d => d.tmpFile && d.status !== STATUS.FAILED);

        let running = 0;
        let nextIdx = 0;

        function refreshUI(changedDoc) {
            renderSidebar();
            const cur = currentDoc();
            const openModal = document.querySelector('.modal.show');
            const action = resolveReviewRefresh(changedDoc, cur, !!openModal);
            if (action === 'defer') {
                // Issue #135: repintar con un modal abierto lo destruye y deja el
                // fondo bloqueando la página; se espera a que se cierre, con un
                // único aviso aunque terminen varios análisis mientras tanto.
                if (!openModal.dataset.aiscanRefreshPending) {
                    openModal.dataset.aiscanRefreshPending = '1';
                    openModal.addEventListener('hidden.bs.modal', () => {
                        delete openModal.dataset.aiscanRefreshPending;
                        refreshUI(currentDoc());
                    }, {once: true});
                }
            } else if (action === 'render') {
                renderPreview(cur);
                renderReviewPanel(cur);
            }
        }

        async function analyzeOne(doc) {
            doc.status = STATUS.ANALYZING;
            doc.analyzingChoice = choice;
            refreshUI(doc);

            try {
                const params = buildAnalyzeParams(doc, {
                    import_mode: state.importMode,
                    use_history: state.useHistory ? '1' : '0',
                    supplier_id: '',
                    provider: choice.provider,
                    model: choice.model,
                });

                const response = await apiFetch('AiScanInvoice?' + params.toString());
                let data;
                try {
                    data = await response.json();
                } catch (parseError) {
                    applyManualEntryFallback(doc, {
                        message: trans('aiscan-scan-failed-invalid-response'),
                        scanFailureCode: 'invalid_json',
                    });
                    refreshUI(doc);
                    return;
                }

                // Controlled AI failure from backend (#67)
                if (data && data.scan_failed) {
                    applyManualEntryFallback(doc, {
                        message: data.message || trans('aiscan-scan-failed-manual-entry'),
                        data: data.data,
                        scanFailureCode: data.scan_failure_code || 'unknown',
                    });
                    refreshUI(doc);
                    return;
                }

                if (data && data.error) {
                    // Unexpected hard error without scan_failed flag: still open manual panel.
                    applyManualEntryFallback(doc, {
                        message: data.error || trans('aiscan-scan-failed-manual-entry'),
                        scanFailureCode: 'unknown',
                    });
                    refreshUI(doc);
                    return;
                }

                // Multi-invoice: the AI found several invoices in one document
                if (data._multi_invoice && Array.isArray(data.invoices) && data.invoices.length > 1) {
                    handleMultiInvoiceResponse(doc, data.invoices);
                    refreshUI(doc);
                    return;
                }

                if (!data || !data.data) {
                    applyManualEntryFallback(doc, {
                        message: trans('aiscan-scan-failed-invalid-response'),
                        scanFailureCode: 'invalid_json',
                    });
                    refreshUI(doc);
                    return;
                }

                doc.extractedData = data.data;
                doc.scanFailed = false;
                doc.scanFailedMessage = null;
                doc.scanFailureCode = null;
                doc.error = null;

                if (state.useHistory && doc.extractedData?.supplier?.matched_supplier_id && !doc._historyAnalyzed) {
                    doc._historyAnalyzed = true;
                    const reParams = buildAnalyzeParams(doc, {
                        import_mode: state.importMode,
                        use_history: '1',
                        supplier_id: doc.extractedData.supplier.matched_supplier_id,
                        provider: choice.provider,
                        model: choice.model,
                    });
                    const reResponse = await apiFetch('AiScanInvoice?' + reParams.toString());
                    // Issue #135: si el reanálisis con historial falla, se conserva la primera extracción.
                    const reData = reResponse.ok ? await reResponse.json().catch(() => null) : null;
                    if (reData && reData.scan_failed) {
                        // Keep first extraction; history re-scan failure is non-blocking.
                    } else if (reData && reData.success && reData.data) {
                        doc.extractedData = reData.data;
                        doc.scanFailed = false;
                    }
                }

                finalizeAnalyzedDoc(doc);
            } catch (error) {
                // Network/transport errors: open empty editable panel instead of FAILED.
                applyManualEntryFallback(doc, {
                    message: error && error.message
                        ? error.message
                        : trans('aiscan-scan-failed-network'),
                    scanFailureCode: 'network_error',
                });
            }

            refreshUI(doc);
        }

        return new Promise(resolve => {
            function scheduleNext() {
                while (running < concurrency && nextIdx < queue.length) {
                    const doc = queue[nextIdx++];
                    running++;
                    analyzeOne(doc).then(() => {
                        running--;
                        if (running === 0 && nextIdx >= queue.length) {
                            resolve();
                        } else {
                            scheduleNext();
                        }
                    });
                }
                if (queue.length === 0) {
                    resolve();
                }
            }
            scheduleNext();
        });
    }

    /**
     * Apply post-analysis checks to a single analyzed document.
     */
    function finalizeAnalyzedDoc(doc) {
        if (!doc.extractedData) {
            doc.extractedData = {};
        }
        doc.extractedData.supplier = applyPartyTypeToSupplier(
            doc.extractedData.supplier || {},
            doc._partyType || state.partyType
        );
        doc._partyType = resolveDocPartyType(doc);
        // Issue #56: confianza 0 en campos vacíos (p. ej. CIF no detectado)
        sanitizeExtractedConfidence(doc.extractedData);

        const warnings = filterOutDynamicWarnings(doc.extractedData);
        let needsReview = warnings.length > 0;

        // Server-side duplicate: invoice already exists in FS
        if (doc.extractedData?._duplicate) {
            needsReview = true;
        }

        // In-batch duplicate: same invoice already analyzed in this batch
        const batchDup = checkInBatchDuplicate(doc);
        if (batchDup && !warnings.includes(batchDup)) {
            warnings.push(batchDup);
            needsReview = true;
        }

        // CIF/NIF o nombre de proveedor vacío (sin match): forzar revisión (#56 / #78)
        const matchedId = String(doc.extractedData?.supplier?.matched_supplier_id ?? '').trim();
        if (!matchedId) {
            const taxId = String(doc.extractedData?.supplier?.tax_id ?? '').trim();
            if (!taxId) {
                needsReview = true;
                const missingTaxMsg = trans('aiscan-missing-supplier-tax-id');
                if (missingTaxMsg && !warnings.includes(missingTaxMsg)) {
                    warnings.push(missingTaxMsg);
                }
            }
            const supplierName = String(doc.extractedData?.supplier?.name ?? '').trim();
            if (!supplierName) {
                needsReview = true;
                const missingNameMsg = trans('aiscan-supplier-name-required');
                if (missingNameMsg && !warnings.includes(missingNameMsg)) {
                    warnings.push(missingNameMsg);
                }
            }
        }

        // In total mode, generate synthetic lines for validation
        if (state.importMode === 'total' && !doc.extractedData.lines?.length) {
            doc.extractedData.lines = buildTotalLines(doc.extractedData);
        }

        // Check if calculated total matches AI total
        const totalMismatch = checkTotalMismatch(doc.extractedData);
        if (totalMismatch) {
            doc.extractedData._total_mismatch_warning = totalMismatch.message;
            if (!totalMismatch.isRounding) {
                needsReview = true;
            }
        } else {
            delete doc.extractedData._total_mismatch_warning;
        }

        doc.extractedData._validation_errors = warnings;
        doc.status = needsReview ? STATUS.NEEDS_REVIEW : STATUS.ANALYZED;
    }

    function sanitizeExtractedConfidence(data) {
        if (!data || typeof data !== 'object') {
            return;
        }
        data.confidence = data.confidence && typeof data.confidence === 'object'
            ? data.confidence
            : {};
        const supplier = data.supplier || {};
        const invoice = data.invoice || {};
        const pairs = [
            ['supplier_name', supplier.name],
            ['supplier_tax_id', supplier.tax_id],
            ['invoice_number', invoice.number],
            ['issue_date', invoice.issue_date],
            ['total', invoice.total],
        ];
        pairs.forEach(([key, value]) => {
            const resolved = resolveFieldConfidence(value, data.confidence[key]);
            if (resolved !== null) {
                data.confidence[key] = resolved;
            } else if (value == null || (typeof value === 'string' && value.trim() === '')) {
                data.confidence[key] = 0;
            }
        });
    }

    /**
     * Handle a multi-invoice response from one uploaded document.
     *
     * The original document entry is updated with the first invoice, and
     * additional entries are inserted into state.documents for each
     * subsequent invoice found.
     */
    function handleMultiInvoiceResponse(originalDoc, invoices) {
        const docIndex = state.documents.indexOf(originalDoc);

        // Build entries for each detected invoice
        const newDocs = invoices.map((invoiceData, i) => {
            const pageRange = invoiceData.page_range || null;
            const invoiceNum = invoiceData.invoice?.number || '';
            const suffix = invoices.length > 1
                ? ` [${i + 1}/${invoices.length}${pageRange ? ' p.' + pageRange : ''}]`
                : '';

            if (i === 0) {
                // Reuse the original document entry for the first invoice
                originalDoc.extractedData = invoiceData;
                originalDoc.originalName = originalDoc.originalName + suffix;
                originalDoc._multiInvoiceSource = true;
                finalizeAnalyzedDoc(originalDoc);
                return null; // sentinel, already updated in-place
            }

            // Create new document entries for additional invoices
            return {
                index: docIndex + i,
                file: originalDoc.file,
                originalName: originalDoc.originalName.replace(/ \[1\/.*$/, '') + suffix,
                mimeType: originalDoc.mimeType,
                size: originalDoc.size,
                objectUrl: originalDoc.objectUrl,
                tmpFile: originalDoc.tmpFile,
                status: STATUS.PENDING,
                extractedData: invoiceData,
                error: null,
                reviewDecision: null,
                _multiInvoiceSource: true,
            };
        });

        // Insert additional documents right after the original
        const toInsert = newDocs.filter(d => d !== null);
        if (toInsert.length > 0) {
            // Issue #135: refreshUI() ya no repinta documentos ajenos, así que el
            // documento abierto tiene que seguir siendo el mismo tras insertar.
            const openDoc = currentDoc();
            state.documents.splice(docIndex + 1, 0, ...toInsert);
            // Re-index all documents
            state.documents.forEach((d, i) => { d.index = i; });
            if (openDoc && state.documents.indexOf(openDoc) !== -1) {
                state.currentIndex = state.documents.indexOf(openDoc);
            }
        }

        // Finalize status for the newly inserted documents
        toInsert.forEach(doc => {
            finalizeAnalyzedDoc(doc);
        });
    }

    // ── Step 2: Review ─────────────────────────────────────────────────

    function bindReviewStep() {
        document.getElementById('aiscan-reanalyze-btn')?.addEventListener('click', () => reanalyzeCurrentDoc());
        bindReanalyzeMenu();
        document.getElementById('aiscan-discard-btn')?.addEventListener('click', discardCurrentDoc);

        document.getElementById('aiscan-sort-by')?.addEventListener('change', (e) => {
            state.sortField = e.target.value;
            renderSidebar();
        });

        document.getElementById('aiscan-select-all')?.addEventListener('change', (e) => {
            if (e.target.checked) {
                state.documents.forEach((_, i) => state.selectedIndices.add(i));
            } else {
                state.selectedIndices.clear();
            }
            state.selectionAnchorIndex = null;
            renderSidebar();
        });

        document.getElementById('aiscan-bulk-apply')?.addEventListener('click', applyBulkAction);

        document.getElementById('aiscan-proceed-import-btn')?.addEventListener('click', () => {
            if (!state.importMode) {
                alert(trans('aiscan-import-mode-required'));
                return;
            }
            persistCurrentFormState();

            // Issue #78: revoke READY docs that lost vital fields after approval.
            let revoked = false;
            state.documents.forEach(doc => {
                if (revokeReadyIfBlocked(doc, doc.extractedData)) {
                    revoked = true;
                }
            });
            if (revoked) {
                renderSidebar();
                renderCurrentDocument();
                updateImportButton();
                alert(trans('aiscan-cannot-mark-ready'));
                return;
            }

            openImportStep();
        });

        const manualEntryCheckbox = document.getElementById('aiscan-manual-entry');
        if (manualEntryCheckbox) {
            manualEntryCheckbox.addEventListener('change', () => {
                state.manualEntryOnly = !!manualEntryCheckbox.checked;
                updateUploadButtonLabel();
            });
            state.manualEntryOnly = !!manualEntryCheckbox.checked;
        }
        updateUploadButtonLabel();
    }

    function updateUploadButtonLabel() {
        const uploadBtn = document.getElementById('aiscan-upload-btn');
        if (!uploadBtn || uploadBtn.querySelector('.fa-spinner')) {
            // Keep spinner text while uploading; only update idle labels.
            return;
        }
        const label = state.manualEntryOnly
            ? trans('aiscan-upload-manual-entry')
            : trans('aiscan-upload-and-analyze');
        const icon = state.manualEntryOnly
            ? 'fa-keyboard'
            : 'fa-cloud-arrow-up';
        uploadBtn.innerHTML = `<i class="fa-solid ${icon} me-1"></i>${escapeHtml(label)}`;
    }

    // ── Sidebar ────────────────────────────────────────────────────────

    function getSortedIndices() {
        const indices = state.documents.map((_, i) => i);
        const field = state.sortField;

        indices.sort((a, b) => {
            const da = state.documents[a];
            const db = state.documents[b];
            let va, vb;

            switch (field) {
                case 'supplier':
                    va = da.extractedData?.supplier?.name || '';
                    vb = db.extractedData?.supplier?.name || '';
                    break;
                case 'number':
                    va = da.extractedData?.invoice?.number || '';
                    vb = db.extractedData?.invoice?.number || '';
                    break;
                case 'date':
                    va = da.extractedData?.invoice?.issue_date || '';
                    vb = db.extractedData?.invoice?.issue_date || '';
                    break;
                case 'total':
                    va = parseFloat(da.extractedData?.invoice?.total) || 0;
                    vb = parseFloat(db.extractedData?.invoice?.total) || 0;
                    return va - vb;
                case 'status':
                    va = da.reviewDecision || da.status;
                    vb = db.reviewDecision || db.status;
                    break;
                default:
                    return a - b;
            }
            return String(va).localeCompare(String(vb));
        });

        return indices;
    }

    function renderSidebar() {
        const listEl = document.getElementById('aiscan-sidebar-list');
        const countersEl = document.getElementById('aiscan-status-counters');
        if (!listEl) {
            return;
        }

        const sorted = getSortedIndices();
        const total = state.documents.length;
        const ready = state.documents.filter(d => d.status === STATUS.READY).length;
        const analyzed = state.documents.filter(d => d.status === STATUS.ANALYZED).length;
        const analyzing = state.documents.filter(d => d.status === STATUS.ANALYZING).length;
        const discarded = state.documents.filter(d => d.status === STATUS.DISCARDED).length;
        const needsReview = state.documents.filter(d => d.status === STATUS.NEEDS_REVIEW).length;
        const failed = state.documents.filter(d => d.status === STATUS.FAILED).length;
        const pending = state.documents.filter(d => d.status === STATUS.PENDING).length;

        if (countersEl) {
            countersEl.querySelectorAll('[data-bs-toggle="tooltip"]').forEach(el => {
                const tip = bootstrap.Tooltip.getInstance(el);
                if (tip) {
                    tip.dispose();
                }
            });

            const legend = [
                {cls: 'text-bg-secondary', icon: 'fa-clock', count: pending, label: trans('aiscan-status-pending')},
                {cls: 'text-bg-info', icon: 'fa-spinner', count: analyzing, label: trans('aiscan-status-analyzing')},
                {cls: 'text-bg-primary', icon: 'fa-check', count: analyzed, label: trans('aiscan-status-analyzed')},
                {cls: 'text-bg-warning', icon: 'fa-exclamation-triangle', count: needsReview, label: trans('aiscan-status-needs_review')},
                {cls: 'text-bg-success', icon: 'fa-check-circle', count: ready, label: trans('aiscan-status-ready')},
                {cls: 'text-bg-dark', icon: 'fa-ban', count: discarded, label: trans('aiscan-status-discarded')},
                {cls: 'text-bg-danger', icon: 'fa-times-circle', count: failed, label: trans('aiscan-status-failed')},
            ];
            countersEl.innerHTML = legend.map(s =>
                `<span class="badge ${s.cls}${s.count === 0 ? ' opacity-25' : ''}" data-bs-toggle="tooltip" data-bs-placement="bottom" title="${escapeAttr(s.label)}"><i class="fa-solid ${s.icon} me-1"></i>${s.count}</span>`
            ).join('') + `<span class="text-muted small fw-semibold">${ready + discarded} / ${total}</span>`;

            countersEl.querySelectorAll('[data-bs-toggle="tooltip"]').forEach(el => {
                new bootstrap.Tooltip(el, {trigger: 'hover'});
            });
        }

        listEl.innerHTML = sorted.map(i => {
            const doc = state.documents[i];
            const invoice = doc.extractedData?.invoice || {};
            const supplier = doc.extractedData?.supplier || {};
            const info = STATUS_LABELS[doc.status] || STATUS_LABELS.pending;
            const isActive = i === state.currentIndex;
            const isSelected = state.selectedIndices.has(i);
            const invoiceNum = invoice.number || doc.originalName;
            const supplierName = supplier.name || '-';
            const dateStr = invoice.issue_date || '-';
            const totalStr = invoice.total != null ? fmtNumber(parseFloat(invoice.total) || 0) : '-';

            return `<div class="list-group-item${isActive ? ' active' : ''}" data-doc-index="${i}">
                <div class="d-flex align-items-start">
                    <input type="checkbox" class="form-check-input me-2 mt-1 aiscan-row-check"
                        data-index="${i}" ${isSelected ? 'checked' : ''}>
                    <div class="flex-grow-1" style="min-width:0">
                        <div class="d-flex justify-content-between align-items-center">
                            <span class="text-truncate fw-semibold">${escapeHtml(invoiceNum)}</span>
                            <span class="badge ${info.cls} ms-1" style="white-space:nowrap">
                                <i class="fa-solid ${info.icon}"></i>
                            </span>
                        </div>
                        <div class="text-muted text-truncate">${escapeHtml(supplierName)}</div>
                        <div class="d-flex justify-content-between small text-muted">
                            <span>${escapeHtml(dateStr)}</span>
                            <span>${escapeHtml(totalStr)}</span>
                        </div>
                    </div>
                </div>
            </div>`;
        }).join('');

        // Bind clicks
        listEl.querySelectorAll('.list-group-item').forEach(item => {
            item.addEventListener('click', (e) => {
                if (e.target.classList.contains('aiscan-row-check')) {
                    return;
                }
                const idx = parseInt(item.dataset.docIndex);
                navigateTo(idx);
            });
        });

        listEl.querySelectorAll('.aiscan-row-check').forEach(cb => {
            let shiftPressed = false;

            cb.addEventListener('click', (e) => {
                shiftPressed = e.shiftKey;
            });

            cb.addEventListener('change', () => {
                const index = parseInt(cb.dataset.index, 10);
                const usedRangeSelection = shiftPressed
                    && state.selectionAnchorIndex !== null
                    && applySelectionRange(
                        state.selectedIndices,
                        sorted,
                        state.selectionAnchorIndex,
                        index,
                        cb.checked
                    );

                if (!usedRangeSelection) {
                    if (cb.checked) {
                        state.selectedIndices.add(index);
                    } else {
                        state.selectedIndices.delete(index);
                    }
                }

                shiftPressed = false;
                state.selectionAnchorIndex = index;
                updateSelectAll();

                if (usedRangeSelection) {
                    renderSidebar();
                    return;
                }
            });
        });

        updateImportButton();
    }

    function updateSelectAll() {
        const selectAll = document.getElementById('aiscan-select-all');
        if (selectAll) {
            selectAll.checked = state.selectedIndices.size > 0
                && state.selectedIndices.size === state.documents.length;
            selectAll.indeterminate = state.selectedIndices.size > 0
                && state.selectedIndices.size < state.documents.length;
        }
    }


    // ── Bulk Actions ───────────────────────────────────────────────────

    function applyBulkAction() {
        const actionSelect = document.getElementById('aiscan-bulk-action');
        const action = actionSelect?.value;
        if (!action || state.selectedIndices.size === 0) {
            return;
        }

        persistCurrentFormState();

        const toReanalyze = [];

        state.selectedIndices.forEach(i => {
            const doc = state.documents[i];
            if (!doc) {
                return;
            }

            switch (action) {
                case 'approve':
                    if (
                        (doc.status === STATUS.ANALYZED || doc.status === STATUS.NEEDS_REVIEW)
                        && canMarkDocReady(doc.extractedData)
                    ) {
                        doc.reviewDecision = 'approved';
                        doc.status = STATUS.READY;
                    }
                    break;
                case 'discard':
                    if (doc.status !== STATUS.PENDING && doc.status !== STATUS.ANALYZING) {
                        doc.reviewDecision = 'discarded';
                        doc.status = STATUS.DISCARDED;
                    }
                    break;
                case 'reanalyze-lines':
                case 'reanalyze-total':
                    if (doc.tmpFile && doc.status !== STATUS.ANALYZING) {
                        toReanalyze.push(doc);
                    }
                    break;
            }
        });

        state.selectedIndices.clear();
        state.selectionAnchorIndex = null;
        if (actionSelect) {
            actionSelect.value = '';
        }
        updateSelectAll();
        renderSidebar();
        renderCurrentDocument();

        if (toReanalyze.length > 0) {
            const modeOverride = action === 'reanalyze-total' ? 'total' : 'lines';
            reanalyzeDocs(toReanalyze, modeOverride);
        }
    }

    // ── Import Button Gate ─────────────────────────────────────────────

    function updateImportButton() {
        const btn = document.getElementById('aiscan-proceed-import-btn');
        if (!btn) {
            return;
        }

        const hasReady = state.documents.some(d =>
            d.status === STATUS.READY && d.extractedData && canMarkDocReady(d.extractedData)
        );
        btn.disabled = !hasReady;
        btn.title = hasReady ? '' : trans('aiscan-mark-ready');
    }

    // ── Navigation & Rendering ─────────────────────────────────────────

    function navigateTo(index) {
        if (index < 0 || index >= state.documents.length) {
            return;
        }
        persistCurrentFormState();
        state.currentIndex = index;
        renderCurrentDocument();
    }

    function renderCurrentDocument() {
        const doc = currentDoc();
        if (!doc) {
            return;
        }

        renderPreview(doc);
        renderReviewPanel(doc);
        renderSidebar();
    }

    function nextRotation(current, delta) {
        return (((current || 0) + delta) % 360 + 360) % 360;
    }

    /**
     * Draws the preview image rotated on a canvas, always from the original
     * file, so the zoom and pan keep working on the rotated image (#117).
     */
    function renderRotatedImage(img, doc) {
        const deg = doc.previewRotation || 0;
        if (!deg) {
            img.src = doc.objectUrl;
            return;
        }
        const source = new Image();
        source.onload = () => {
            const sideways = deg % 180 !== 0;
            const canvas = document.createElement('canvas');
            canvas.width = sideways ? source.naturalHeight : source.naturalWidth;
            canvas.height = sideways ? source.naturalWidth : source.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.translate(canvas.width / 2, canvas.height / 2);
            ctx.rotate(deg * Math.PI / 180);
            ctx.drawImage(source, -source.naturalWidth / 2, -source.naturalHeight / 2);
            img.src = canvas.toDataURL();
        };
        source.src = doc.objectUrl;
    }

    /**
     * Los navegadores móviles (Chrome Android, Safari iOS) no traen visor de PDF
     * embebido: el iframe acaba mostrando su propio "descargar" (#150).
     */
    function canInlinePdf() {
        return typeof navigator === 'undefined' || navigator.pdfViewerEnabled !== false;
    }

    function buildPdfPreviewHtml(doc, inlineSupported) {
        if (inlineSupported) {
            return `<iframe src="${doc.objectUrl}#navpanes=0&toolbar=1&scrollbar=1" title="${escapeAttr(doc.originalName)}"></iframe>`;
        }

        return `<div class="text-center text-muted p-3 h-100 overflow-auto">
                <a class="btn btn-sm btn-primary mb-2" href="${doc.objectUrl}" target="_blank" rel="noopener"
                   download="${escapeAttr(doc.originalName)}">
                    <i class="fa-solid fa-file-pdf me-1"></i>${escapeHtml(trans('aiscan-open-pdf'))}
                </a>
                <p class="small mb-0">${escapeHtml(trans('aiscan-pdf-preview-unavailable'))}</p>
            </div>`;
    }

    function renderPreview(doc) {
        const area = document.getElementById('aiscan-preview-area');
        const title = document.getElementById('aiscan-preview-title');
        if (!area) {
            return;
        }

        title.textContent = doc.originalName;
        area.innerHTML = '';

        if (previewAsPdf(doc) && doc.objectUrl) {
            area.innerHTML = buildPdfPreviewHtml(doc, canInlinePdf());
        } else if (doc.objectUrl) {
            area.style.position = 'relative';
            area.innerHTML = `
                <div class="aiscan-img-container" style="height:100%;overflow:auto;cursor:grab">
                    <img src="${doc.objectUrl}" alt="${escapeAttr(doc.originalName)}" style="transform-origin:top left;transition:transform 0.2s" class="aiscan-zoom-img">
                </div>
                <div class="position-absolute bottom-0 end-0 m-2 d-flex gap-1" style="z-index:2">
                    <button class="btn btn-sm btn-light shadow-sm aiscan-rotate-left" title="${escapeAttr(trans('aiscan-rotate-left'))}"><i class="fa-solid fa-rotate-left"></i></button>
                    <button class="btn btn-sm btn-light shadow-sm aiscan-rotate-right" title="${escapeAttr(trans('aiscan-rotate-right'))}"><i class="fa-solid fa-rotate-right"></i></button>
                    <button class="btn btn-sm btn-light shadow-sm aiscan-zoom-out" title="Zoom -"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
                    <button class="btn btn-sm btn-light shadow-sm aiscan-zoom-reset" title="Reset"><i class="fa-solid fa-expand"></i></button>
                    <button class="btn btn-sm btn-light shadow-sm aiscan-zoom-in" title="Zoom +"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
                </div>`;
            let zoomLevel = 1;
            const img = area.querySelector('.aiscan-zoom-img');
            const container = area.querySelector('.aiscan-img-container');
            area.querySelector('.aiscan-zoom-in')?.addEventListener('click', () => {
                zoomLevel = Math.min(zoomLevel + 0.25, 4);
                img.style.transform = `scale(${zoomLevel})`;
            });
            area.querySelector('.aiscan-zoom-out')?.addEventListener('click', () => {
                zoomLevel = Math.max(zoomLevel - 0.25, 0.5);
                img.style.transform = `scale(${zoomLevel})`;
            });
            area.querySelector('.aiscan-zoom-reset')?.addEventListener('click', () => {
                zoomLevel = 1;
                img.style.transform = 'scale(1)';
            });
            // Rotate upside-down or sideways photos for review (#117).
            renderRotatedImage(img, doc);
            area.querySelector('.aiscan-rotate-left')?.addEventListener('click', () => {
                doc.previewRotation = nextRotation(doc.previewRotation, -90);
                renderRotatedImage(img, doc);
            });
            area.querySelector('.aiscan-rotate-right')?.addEventListener('click', () => {
                doc.previewRotation = nextRotation(doc.previewRotation, 90);
                renderRotatedImage(img, doc);
            });
            // Drag to pan
            let isDragging = false;
            let startX = 0;
            let startY = 0;
            let scrollLeft = 0;
            let scrollTop = 0;
            container.addEventListener('mousedown', e => {
                isDragging = true;
                container.style.cursor = 'grabbing';
                startX = e.pageX - container.offsetLeft;
                startY = e.pageY - container.offsetTop;
                scrollLeft = container.scrollLeft;
                scrollTop = container.scrollTop;
                e.preventDefault();
            });
            container.addEventListener('mousemove', e => {
                if (!isDragging) {
                    return;
                }
                const x = e.pageX - container.offsetLeft;
                const y = e.pageY - container.offsetTop;
                container.scrollLeft = scrollLeft - (x - startX);
                container.scrollTop = scrollTop - (y - startY);
            });
            container.addEventListener('mouseup', () => {
                isDragging = false;
                container.style.cursor = 'grab';
            });
            container.addEventListener('mouseleave', () => {
                isDragging = false;
                container.style.cursor = 'grab';
            });
        } else {
            area.innerHTML = `<p class="text-muted text-center p-4">${escapeHtml(trans('aiscan-no-preview'))}</p>`;
        }

        const titleEl = document.getElementById('aiscan-preview-title');
        if (titleEl) {
            titleEl.textContent = doc.originalName;
            titleEl.title = doc.originalName;
        }

        renderReanalyzeMenu(doc);

        const statusEl = document.getElementById('aiscan-status');
        const jsonBtn = doc.extractedData
            ? ` <button class="btn btn-outline-secondary btn-sm py-0 px-1 ms-1 aiscan-debug-json-btn" type="button" title="JSON"><i class="fa-solid fa-code"></i></button>`
            : '';
        if (doc.error && !doc.extractedData) {
            statusEl.innerHTML = `<div class="alert alert-danger py-1 px-2 small mb-0">${escapeHtml(doc.error)}${jsonBtn}</div>`;
        } else if (doc.scanFailed && doc.extractedData) {
            const msg = doc.scanFailedMessage || trans('aiscan-scan-failed-manual-entry');
            statusEl.innerHTML = `<div class="alert alert-warning py-1 px-2 small mb-0 d-flex align-items-center justify-content-between"><span><i class="fa-solid fa-triangle-exclamation me-1"></i>${escapeHtml(msg)}</span>${jsonBtn}</div>`;
        } else if (doc.status === STATUS.ANALYZING) {
            statusEl.innerHTML = `<div class="alert alert-info py-1 px-2 small mb-0"><i class="fa-solid fa-spinner fa-spin me-1"></i>${escapeHtml(trans('aiscan-analysis-started', {'%provider%': choiceLabel(modelChoiceForDoc(doc))}))}</div>`;
        } else if (doc.status === STATUS.ANALYZED || doc.status === STATUS.READY || doc.status === STATUS.NEEDS_REVIEW) {
            statusEl.innerHTML = `<div class="alert alert-success py-1 px-2 small mb-0 d-flex align-items-center justify-content-between">${escapeHtml(trans('aiscan-analysis-completed', {'%provider%': choiceLabel(modelChoiceForDoc(doc))}))}${jsonBtn}</div>`;
        } else if (doc.status === STATUS.DISCARDED) {
            statusEl.innerHTML = `<div class="alert alert-dark py-1 px-2 small mb-0"><i class="fa-solid fa-ban me-1"></i>${escapeHtml(trans('aiscan-doc-discarded'))}</div>`;
        } else {
            statusEl.innerHTML = '';
        }

        // Bind JSON debug button
        const debugBtn = statusEl.querySelector('.aiscan-debug-json-btn');
        if (debugBtn) {
            debugBtn.addEventListener('click', () => {
                showJsonDebugModal(doc.extractedData);
            });
        }

        const stateBadge = document.getElementById('aiscan-doc-state-badge');
        if (stateBadge) {
            const info = STATUS_LABELS[doc.status] || STATUS_LABELS.pending;
            stateBadge.className = `badge ${info.cls}`;
            stateBadge.innerHTML = `<i class="fa-solid ${info.icon} me-1"></i>${escapeHtml(trans('aiscan-status-' + doc.status))}`;
        }
    }

    function renderReviewPanel(doc) {
        const review = document.getElementById('aiscan-review');
        if (!review) {
            return;
        }

        if (doc.status === STATUS.DISCARDED) {
            review.innerHTML = `<div class="text-center text-muted p-4"><i class="fa-solid fa-ban fa-2x mb-2"></i><p>${escapeHtml(trans('aiscan-doc-discarded'))}</p></div>`;
            return;
        }

        if (!doc.extractedData) {
            if (doc.status === STATUS.ANALYZING) {
                review.innerHTML = `<div class="text-center p-4"><i class="fa-solid fa-spinner fa-spin fa-2x text-primary mb-2"></i><p class="text-muted">${escapeHtml(trans('aiscan-analyzing'))}</p></div>`;
            } else if (doc.status === STATUS.PENDING) {
                review.innerHTML = `<div class="text-center p-4"><i class="fa-solid fa-clock fa-2x text-secondary mb-2"></i><p class="text-muted">${escapeHtml(trans('aiscan-queued-for-analysis'))}</p></div>`;
            } else if (doc.status === STATUS.FAILED) {
                // Upload failure without a usable file — still offer manual shell if we have tmpFile.
                if (doc.tmpFile) {
                    applyManualEntryFallback(doc, {
                        message: doc.error || trans('aiscan-scan-failed-manual-entry'),
                    });
                    // Fall through by re-entering with extractedData set.
                    renderReviewPanel(doc);
                    return;
                }
                review.innerHTML = `<div class="text-center p-4"><i class="fa-solid fa-times-circle fa-2x text-danger mb-2"></i><p class="text-danger">${escapeHtml(doc.error || trans('aiscan-status-failed'))}</p>
                    <p class="text-muted small mt-2">${escapeHtml(trans('aiscan-scan-failed-manual-entry'))}</p></div>`;
            } else {
                review.innerHTML = `<p class="text-muted mb-0">${escapeHtml(trans('aiscan-initial-review-message'))}</p>`;
            }
            return;
        }

        const data = doc.extractedData;
        const invoice = data.invoice || {};
        const supplier = data.supplier || {};
        const lines = Array.isArray(data.lines) ? data.lines : [];
        const validationErrors = getValidationWarnings(data);
        const confidence = data.confidence || {};

        review.innerHTML = '';

        // Non-blocking banner when automatic scan failed or manual entry was chosen (#67)
        if (doc.scanFailed || data._scan_failed) {
            const msg = doc.scanFailedMessage
                || (Array.isArray(data.warnings) && data.warnings[0])
                || trans('aiscan-scan-failed-manual-entry');
            review.insertAdjacentHTML('beforeend', `
                <div class="alert alert-warning py-2" id="aiscan-scan-failed-banner" role="status">
                    <strong class="small"><i class="fa-solid fa-triangle-exclamation me-1"></i>${escapeHtml(trans('aiscan-manual-entry-title'))}</strong>
                    <p class="mb-0 small">${escapeHtml(msg)}</p>
                </div>
            `);
        }

        review.insertAdjacentHTML('beforeend', `
            <div id="aiscan-validation-warnings" class="${validationErrors.length > 0 ? 'alert alert-danger py-2' : 'd-none'}">
                ${renderValidationWarningsHtml(validationErrors)}
            </div>
        `);

        const aiWarnings = Array.isArray(data.warnings)
            ? data.warnings.filter(w => w && !(doc.scanFailed && w === doc.scanFailedMessage))
            : [];
        if (aiWarnings.length > 0 && !doc.scanFailed) {
            review.insertAdjacentHTML('beforeend', `
                <div class="alert alert-info py-2">
                    <strong class="small"><i class="fa-solid fa-circle-info me-1"></i>${escapeHtml(trans('aiscan-ai-notes'))}</strong>
                    <ul class="mb-0 small">${aiWarnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
                </div>
            `);
        }

        const partyType = resolveDocPartyType(doc);
        const supplierMatched = supplier.match_status === 'matched' || supplier.match_status === 'selected' || supplier.match_status === 'created';
        const badgeLabels = {
            matched: trans('aiscan-detected'),
            selected: trans('aiscan-selected'),
            created: trans('aiscan-supplier-created'),
        };
        const badgeLabel = badgeLabels[supplier.match_status] || badgeLabels.matched;
        const partyBadge = partyType === PARTY_CREDITOR
            ? trans('aiscan-party-type-creditor')
            : trans('aiscan-party-type-supplier');
        const supplierSummary = supplierMatched
            ? ` <span class="text-muted fw-normal ms-2">&middot; ${escapeHtml(supplier.matched_name || supplier.name || '')} (${escapeHtml(supplier.tax_id || '')})</span> <span class="badge text-bg-success ms-1">${escapeHtml(badgeLabel)}</span> <span class="badge text-bg-info ms-1">${escapeHtml(partyBadge)}</span>`
            : (supplier.match_status === 'not_found' ? ` <span class="badge text-bg-warning ms-2">${escapeHtml(trans('aiscan-no-supplier-matched'))}</span> <span class="badge text-bg-info ms-1">${escapeHtml(partyBadge)}</span>` : ` <span class="badge text-bg-info ms-1">${escapeHtml(partyBadge)}</span>`);

        const partyTypeSelectHtml = `
            <div class="mb-2">
                <label class="form-label small mb-1" for="supplier_party_type">${escapeHtml(trans('aiscan-party-type'))}</label>
                <select class="form-select form-select-sm" id="supplier_party_type">
                    <option value="${PARTY_SUPPLIER}"${partyType === PARTY_SUPPLIER ? ' selected' : ''}>${escapeHtml(trans('aiscan-party-type-supplier'))}</option>
                    <option value="${PARTY_CREDITOR}"${partyType === PARTY_CREDITOR ? ' selected' : ''}>${escapeHtml(trans('aiscan-party-type-creditor'))}</option>
                </select>
            </div>`;

        const supplierBody = supplierMatched
            ? `${partyTypeSelectHtml}
                <div class="d-flex gap-2 mb-1">
                    <div style="flex:2">${buildInput(trans('name'), 'supplier_name', supplier.name || '', 'text', null, confidence.supplier_name)}</div>
                    <div style="flex:1">${buildInput(trans('tax-id'), 'supplier_tax_id', supplier.tax_id || '', 'text', null, confidence.supplier_tax_id)}</div>
                </div>
                <div class="d-flex gap-2">
                    <div style="flex:1">${buildInput(trans('email'), 'supplier_email', supplier.email || '')}</div>
                    <div style="flex:1">${buildInput(trans('phone'), 'supplier_phone', supplier.phone || '')}</div>
                </div>
                <input type="hidden" id="supplier_address" value="${escapeAttr(supplier.address || '')}">
                <select id="supplier_match_select" class="d-none"><option value="${escapeAttr(supplier.matched_supplier_id || '')}" selected></option></select>
                ${buildSupplierStatus(supplier)}`
            : `${partyTypeSelectHtml}
                <div class="d-flex gap-2 mb-1">
                    <div style="flex:2">${buildInput(trans('name'), 'supplier_name', supplier.name || '', 'text', null, confidence.supplier_name)}</div>
                    <div style="flex:1">${buildInput(trans('tax-id'), 'supplier_tax_id', supplier.tax_id || '', 'text', null, confidence.supplier_tax_id)}</div>
                </div>
                <div class="d-flex gap-2">
                    <div style="flex:1">${buildInput(trans('email'), 'supplier_email', supplier.email || '')}</div>
                    <div style="flex:1">${buildInput(trans('phone'), 'supplier_phone', supplier.phone || '')}</div>
                </div>
                ${buildTextarea(trans('address'), 'supplier_address', supplier.address || '')}
                ${buildSupplierStatus(supplier)}`;

        review.appendChild(buildSection(trans('aiscan-section-supplier'), supplierBody,
            {collapsed: supplierMatched, headerExtra: supplierSummary}));

        if (supplierMatched && supplier.matched_supplier_id) {
            review.appendChild(buildDefaultProductSection(supplier));
        }

        review.appendChild(buildSection(trans('aiscan-section-invoice'), `
            <div class="d-flex gap-2 mb-1">
                <div style="flex:2">${buildInput(trans('number'), 'invoice_number', invoice.number || '', 'text', null, confidence.invoice_number)}</div>
                <div style="flex:1">${buildInput(trans('date'), 'invoice_issue_date', invoice.issue_date || '', 'date', null, confidence.issue_date)}</div>
                <div style="flex:1">${buildInput(trans('expiration'), 'invoice_due_date', invoice.due_date || '', 'date')}</div>
            </div>
            <div class="d-flex gap-2 mb-1">
                <div style="flex:2">
                    <input class="form-control form-control-sm text-truncate" id="invoice_summary" type="text" value="${escapeAttr(invoice.summary || '')}" placeholder="${escapeAttr(trans('summary'))}">
                </div>
                <div style="flex:1">
                    <label class="form-label small mb-1" for="invoice_codpago">${escapeHtml(trans('aiscan-payment-method'))}</label>
                    ${buildPaymentMethodSelect(resolvePaymentMethod(doc))}
                </div>
            </div>
            ${invoice.payment_terms ? `<input type="hidden" id="invoice_payment_terms" value="${escapeAttr(invoice.payment_terms)}">` : ''}
        `));

        const docMode = doc._importMode || state.importMode;
        if (docMode === 'total') {
            review.appendChild(buildLinesSection(lines.length ? lines : buildTotalLines(data)));
        } else {
            review.appendChild(buildLinesSection(lines));
        }

        // Totals section — always calculated from lines, readonly
        review.appendChild(buildSection(trans('aiscan-section-totals'), `
            <input type="hidden" id="invoice_currency" value="${escapeAttr(invoice.currency || 'EUR')}">
            <div class="d-flex gap-2">
                <div style="flex:1">
                    <div class="mb-2">
                        <label class="form-label small mb-1">${escapeHtml(trans('subtotal'))}</label>
                        <div class="input-group input-group-sm">
                            <span class="input-group-text"><i class="fa-solid fa-euro-sign fa-fw"></i></span>
                            <input class="form-control form-control-sm" id="invoice_subtotal" type="text" readonly value="0,00">
                        </div>
                    </div>
                </div>
                <div style="flex:1">
                    <div class="mb-2">
                        <label class="form-label small mb-1">${escapeHtml(trans('tax-amount'))}</label>
                        <div class="input-group input-group-sm">
                            <span class="input-group-text"><i class="fa-solid fa-euro-sign fa-fw"></i></span>
                            <input class="form-control form-control-sm" id="invoice_tax_amount" type="text" readonly value="0,00">
                        </div>
                    </div>
                </div>
                <div style="flex:1">
                    <div class="mb-2">
                        <label class="form-label small mb-1">${escapeHtml(trans('irpf'))}</label>
                        <div class="input-group input-group-sm">
                            <span class="input-group-text"><i class="fa-solid fa-euro-sign fa-fw"></i></span>
                            <input class="form-control form-control-sm" id="invoice_withholding" type="text" readonly value="0,00">
                        </div>
                    </div>
                </div>
                <div style="flex:1">
                    <div class="mb-2">
                        <label class="form-label small mb-1 fw-bold">${escapeHtml(trans('total'))}</label>
                        <div class="input-group input-group-sm">
                            <span class="input-group-text"><i class="fa-solid fa-euro-sign fa-fw"></i></span>
                            <input class="form-control form-control-sm fw-bold" id="invoice_total" type="text" readonly value="0,00">
                        </div>
                    </div>
                </div>
            </div>
            <div id="aiscan-rounding-alert" class="d-none mt-2"></div>
        `));

        review.insertAdjacentHTML('beforeend', `
            <div id="aiscan-mark-ready-hint" class="alert alert-warning py-2 d-none" role="status"></div>
            <div class="d-flex justify-content-end gap-2 mt-3 mb-2">
                <button type="button" class="btn btn-success" id="aiscan-mark-ready-btn">
                    <i class="fa-solid fa-check me-1"></i>${escapeHtml(trans('aiscan-mark-ready'))}
                </button>
            </div>
        `);

        document.getElementById('aiscan-mark-ready-btn')?.addEventListener('click', markCurrentReady);
        document.getElementById('invoice_codpago')?.addEventListener('change', e => {
            doc._codpago = e.target.value;
        });
        bindSupplierSearch();
        bindReviewFormGate();
        updateMarkReadyButton(data);
    }

    /**
     * Keep mark-ready disabled until vital fields are filled (#78).
     */
    function bindReviewFormGate() {
        const review = document.getElementById('aiscan-review');
        if (!review || review.dataset.markReadyGateBound === '1') {
            return;
        }
        review.dataset.markReadyGateBound = '1';
        review.addEventListener('input', () => {
            updateValidationWarnings();
        });
        review.addEventListener('change', () => {
            updateValidationWarnings();
        });
    }

    let collapseCounter = 0;

    function buildSection(title, bodyHtml, {collapsed = false, headerExtra = ''} = {}) {
        const id = 'aiscan-collapse-' + (++collapseCounter);
        const section = document.createElement('div');
        section.className = 'card mb-2';
        section.innerHTML = `
            <div class="card-header py-1 px-2" role="button" data-bs-toggle="collapse" data-bs-target="#${id}" aria-expanded="${!collapsed}" aria-controls="${id}" style="cursor:pointer">
                <div class="d-flex align-items-center justify-content-between">
                    <span class="small fw-semibold"><i class="fa-solid fa-chevron-${collapsed ? 'right' : 'down'} me-1 aiscan-collapse-icon" style="font-size:0.65rem;transition:transform 0.2s"></i>${escapeHtml(title)}${headerExtra}</span>
                </div>
            </div>
            <div class="collapse ${collapsed ? '' : 'show'}" id="${id}">
                <div class="card-body py-2 px-2">${bodyHtml}</div>
            </div>
        `;
        // Defer event binding until after DOM insertion
        setTimeout(() => {
            const icon = section.querySelector('.aiscan-collapse-icon');
            const collapseEl = section.querySelector('.collapse');
            if (icon && collapseEl) {
                collapseEl.addEventListener('show.bs.collapse', () => {
                    icon.classList.replace('fa-chevron-right', 'fa-chevron-down');
                });
                collapseEl.addEventListener('hide.bs.collapse', () => {
                    icon.classList.replace('fa-chevron-down', 'fa-chevron-right');
                });
            }
        }, 0);
        return section;
    }

    /**
     * Issue #56: umbrales visuales de confianza.
     * < 50% rojo, 50–80% amarillo, ≥ 80% verde.
     * Campo vacío → confianza efectiva 0 (rojo 0%), aunque la IA diga 70%.
     */
    function resolveFieldConfidence(value, confidence) {
        if (value == null || (typeof value === 'string' && value.trim() === '')) {
            return 0;
        }
        if (confidence == null || confidence === '') {
            return null;
        }
        let n = Number(confidence);
        if (!Number.isFinite(n)) {
            return 0;
        }
        if (n > 1 && n <= 100) {
            n = n / 100;
        }
        if (n < 0) {
            return 0;
        }
        if (n > 1) {
            return 1;
        }
        return n;
    }

    function confidenceBadgeClass(confidence) {
        const n = Number(confidence);
        if (!Number.isFinite(n) || n < 0.5) {
            return 'text-bg-danger';
        }
        if (n < 0.8) {
            return 'text-bg-warning';
        }
        return 'text-bg-success';
    }

    function buildConfidenceBadge(value, confidence) {
        const resolved = resolveFieldConfidence(value, confidence);
        if (resolved == null) {
            return '';
        }
        const pct = Math.round(resolved * 100);
        return ` <span class="badge ${confidenceBadgeClass(resolved)}" title="${escapeAttr(trans('confidence'))}">${pct}%</span>`;
    }

    function buildInput(label, id, value, type, step, confidence) {
        const badge = buildConfidenceBadge(value, confidence);
        return `
            <div class="mb-2">
                <label class="form-label small mb-1" for="${id}">${escapeHtml(label)}${badge}</label>
                <input class="form-control form-control-sm" id="${id}" type="${type || 'text'}" ${step ? `step="${step}"` : ''} value="${escapeAttr(value)}">
            </div>
        `;
    }

    function buildTextarea(label, id, value) {
        return `
            <div class="mb-2">
                <label class="form-label small mb-1" for="${id}">${escapeHtml(label)}</label>
                <textarea class="form-control form-control-sm" id="${id}" rows="2">${escapeHtml(value)}</textarea>
            </div>
        `;
    }

    function buildSupplierStatus(supplier) {
        const status = supplier.match_status || 'not_found';
        const variants = {
            ambiguous: {klass: 'warning', text: trans('aiscan-supplier-ambiguous')},
            created: {klass: 'info', text: trans('aiscan-supplier-created-on-save')},
            matched: {klass: 'success', text: trans('aiscan-matched-with', {'%name%': supplier.matched_name || ''})},
            not_found: {klass: 'secondary', text: trans('aiscan-supplier-not-found-on-save')},
        };
        const variant = variants[status] || variants.not_found;

        let select = '';
        if (status === 'ambiguous' && Array.isArray(supplier.candidates) && supplier.candidates.length > 0) {
            select = `
                <div class="mt-2">
                    <select id="supplier_match_select" class="form-select form-select-sm">
                        ${supplier.candidates.map(c => `<option value="${escapeAttr(c.id)}">${escapeHtml(c.name)} (${escapeHtml(c.tax_id || '')})</option>`).join('')}
                    </select>
                </div>
            `;
        }

        const searchBox = `
            <div class="mt-2">
                <div class="input-group input-group-sm">
                    <input type="text" class="form-control" id="aiscan-supplier-search" placeholder="${escapeAttr(trans('search'))}">
                    <button class="btn btn-outline-secondary" type="button" id="aiscan-supplier-search-btn"><i class="fa-solid fa-search"></i></button>
                    <button class="btn btn-outline-primary" type="button" id="aiscan-create-supplier-btn"><i class="fa-solid fa-plus me-1"></i>${escapeHtml(trans('aiscan-create-supplier'))}</button>
                </div>
                <div id="aiscan-supplier-results" class="list-group mt-1" style="max-height:150px;overflow-y:auto"></div>
                <span class="small" id="aiscan-create-supplier-status"></span>
            </div>
        `;

        return `<div class="alert alert-${variant.klass} small mb-0">${escapeHtml(variant.text)}${select}</div>${searchBox}`;
    }

    function formatDefaultProductLabel(referencia, description) {
        const ref = String(referencia || '').trim();
        const desc = String(description || '').trim();
        if (ref && desc) {
            return ref + ' — ' + desc;
        }
        return ref || desc;
    }

    function getDefaultProductPickerEls() {
        return {
            input: document.getElementById('aiscan-default-product-search'),
            clearBtn: document.getElementById('aiscan-default-product-clear'),
            searchBtn: document.getElementById('aiscan-product-search-btn'),
            resultsDiv: document.getElementById('aiscan-product-results'),
            statusEl: document.getElementById('aiscan-default-product-status'),
        };
    }

    /**
     * Issue #76: muestra el producto fijado en el único control de búsqueda,
     * sin campo de referencia ni botón de guardado separados.
     * data-committed-* guarda la selección persistida para poder restaurarla (Esc).
     */
    function setDefaultProductPickerValue(referencia, description, codproveedor) {
        const {input, clearBtn} = getDefaultProductPickerEls();
        if (!input) {
            return;
        }
        const ref = String(referencia || '').trim();
        const desc = String(description || '').trim();
        input.dataset.codproveedor = codproveedor || input.dataset.codproveedor || '';
        input.dataset.referencia = ref;
        input.dataset.description = desc;
        input.dataset.committedRef = ref;
        input.dataset.committedDesc = desc;
        input.value = formatDefaultProductLabel(ref, desc);
        if (clearBtn) {
            clearBtn.classList.toggle('d-none', ref === '');
            clearBtn.disabled = ref === '';
        }
    }

    function buildDefaultProductSection(supplier) {
        const codproveedor = supplier.matched_supplier_id || '';
        const resultsId = 'aiscan-product-results';
        const body = `
            <div class="aiscan-default-product-picker">
                <label class="form-label small mb-1" for="aiscan-default-product-search">${escapeHtml(trans('aiscan-default-product-help'))}</label>
                <div class="input-group input-group-sm">
                    <input type="text"
                        class="form-control"
                        id="aiscan-default-product-search"
                        placeholder="${escapeAttr(trans('aiscan-search-product'))}"
                        autocomplete="off"
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded="false"
                        aria-haspopup="listbox"
                        aria-controls="${resultsId}"
                        data-codproveedor="${escapeAttr(codproveedor)}"
                        data-referencia=""
                        data-description="">
                    <button type="button"
                        class="btn btn-outline-secondary d-none"
                        id="aiscan-default-product-clear"
                        title="${escapeAttr(trans('aiscan-clear-default-product'))}"
                        aria-label="${escapeAttr(trans('aiscan-clear-default-product'))}"
                        disabled>
                        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                    </button>
                    <button type="button"
                        class="btn btn-outline-secondary"
                        id="aiscan-product-search-btn"
                        title="${escapeAttr(trans('aiscan-search-product'))}"
                        aria-label="${escapeAttr(trans('aiscan-search-product'))}">
                        <i class="fa-solid fa-search" aria-hidden="true"></i>
                    </button>
                </div>
                <div id="${resultsId}"
                    class="list-group mt-1 aiscan-default-product-results d-none"
                    role="listbox"
                    style="max-height:150px;overflow-y:auto"></div>
                <div class="small text-muted mt-1" id="aiscan-default-product-status" aria-live="polite"></div>
            </div>
        `;

        const section = buildSection(trans('aiscan-default-product'), body, {collapsed: true});

        setTimeout(() => {
            bindDefaultProductPicker();
            if (codproveedor) {
                loadDefaultProduct(codproveedor);
            }
        }, 0);

        return section;
    }

    async function loadDefaultProduct(codproveedor) {
        try {
            const params = new URLSearchParams({action: 'get-supplier-default-product', codproveedor});
            const response = await apiFetch('AiScanInvoice?' + params.toString());
            const data = await readJsonResponse(response);
            if (data.found) {
                setDefaultProductPickerValue(data.referencia, data.description || '', codproveedor);
                // Issue #69: reaplicar el pin a las líneas del documento actual
                // (incluido modo total con líneas sintéticas).
                const doc = currentDoc();
                if (doc?.extractedData) {
                    doc.extractedData._product_suggestion = {
                        referencia: data.referencia,
                        description: data.description || '',
                        source: 'pinned',
                    };
                    applyPinnedProductToLines(doc, data.referencia);
                    refreshLineProductBadges(doc);
                }
            } else {
                setDefaultProductPickerValue('', '', codproveedor);
            }
        } catch (e) {
            // silent
        }
    }

    /**
     * Issue #69: escribe la referencia fijada en líneas sin producto (o con
     * sugerencia histórica previa), sin pisar un match real del usuario/IA.
     */
    function applyPinnedProductToLines(doc, referencia) {
        if (!doc?.extractedData || !referencia) {
            return;
        }
        if (!Array.isArray(doc.extractedData.lines)) {
            doc.extractedData.lines = [];
        }
        // En modo total sin líneas, generar sintéticas y enlazar el producto.
        const mode = doc._importMode || state.importMode;
        if (mode === 'total' && doc.extractedData.lines.length === 0) {
            doc.extractedData.lines = buildTotalLines(doc.extractedData);
        }
        doc.extractedData.lines = doc.extractedData.lines.map(line => {
            const ref = String(line.referencia || line.sku || '').trim();
            if (ref !== '' && line.referencia_source !== 'history' && line.referencia_source !== 'pinned') {
                return line;
            }
            return {
                ...line,
                referencia: referencia,
                referencia_source: 'pinned',
            };
        });
    }

    function refreshLineProductBadges(doc) {
        // Si el panel de revisión está montado, re-sincronizar hidden inputs de
        // referencia sin re-renderizar todo el formulario (evita perder foco).
        const rows = document.querySelectorAll('#aiscan-lines-body .aiscan-line-row');
        if (!rows.length || !Array.isArray(doc?.extractedData?.lines)) {
            return;
        }
        rows.forEach((row, index) => {
            const line = doc.extractedData.lines[index];
            if (!line) {
                return;
            }
            const refInput = row.querySelector('[data-field="referencia"]');
            if (refInput && line.referencia) {
                refInput.value = line.referencia;
            }
            const badge = row.querySelector('.aiscan-ref-badge');
            if (badge) {
                badge.innerHTML = buildProductMatchBadge(
                    line.referencia || '',
                    line.referencia_source || ''
                );
            }
        });
    }

    /**
     * Issue #76: un solo combobox con búsqueda, selección inmediata y limpieza.
     * ↑/↓ resaltan, Enter selecciona, Esc cierra, el icono de búsqueda está a la derecha.
     */
    function bindDefaultProductPicker() {
        const {input, clearBtn, searchBtn, resultsDiv, statusEl} = getDefaultProductPickerEls();
        if (!input || !searchBtn || !resultsDiv || input.dataset.bound === '1') {
            return;
        }
        input.dataset.bound = '1';

        let timer = null;
        let activeIndex = -1;
        const search = createLatestSearch('search-products');
        const resultsId = resultsDiv.id;

        const setStatus = (message, kind) => {
            if (!statusEl) {
                return;
            }
            statusEl.textContent = message || '';
            statusEl.className = 'small mt-1'
                + (kind === 'success' ? ' text-success' : '')
                + (kind === 'danger' ? ' text-danger' : '')
                + (kind === 'muted' || !kind ? ' text-muted' : '');
        };

        const closeResults = () => {
            closeAutocomplete(resultsDiv, input);
            activeIndex = -1;
        };

        const updateHighlight = () => highlightAutocompleteOption(resultsDiv, input, activeIndex);

        const renderResults = (items) => {
            if (!items.length) {
                resultsDiv.innerHTML = autocompleteNoResultsHtml();
                resultsDiv.classList.remove('d-none');
                input.setAttribute('aria-expanded', 'true');
                activeIndex = -1;
                return;
            }

            resultsDiv.innerHTML = buildProductOptionsHtml(items, resultsId);
            resultsDiv.classList.remove('d-none');
            input.setAttribute('aria-expanded', 'true');
            activeIndex = 0;
            updateHighlight();
        };

        const doSearch = () => {
            const query = input.value.trim();
            if (query.length < MIN_AUTOCOMPLETE_QUERY_LENGTH) {
                closeResults();
                return;
            }

            search(query)
                .then(items => {
                    if (items !== null) {
                        renderResults(items);
                    }
                })
                .catch(closeResults);
        };

        const selectProduct = async (referencia, description) => {
            const ref = String(referencia || '').trim();
            const desc = String(description || '').trim();
            if (!ref) {
                return;
            }

            closeResults();
            setDefaultProductPickerValue(ref, desc, input.dataset.codproveedor || '');
            setStatus('', 'muted');

            const ok = await saveDefaultProduct(ref, desc);
            if (ok) {
                setStatus(trans('aiscan-saved'), 'success');
            }
        };

        input.addEventListener('input', () => {
            // Al editar se deja el valor committed intacto para poder restaurarlo (Esc).
            input.dataset.referencia = '';
            input.dataset.description = '';
            if (clearBtn) {
                const hasCommitted = !!input.dataset.committedRef;
                clearBtn.classList.toggle('d-none', !hasCommitted);
                clearBtn.disabled = !hasCommitted;
            }
            clearTimeout(timer);
            timer = setTimeout(doSearch, 300);
        });

        input.addEventListener('focus', () => {
            // Si hay valor fijado, seleccionar todo para facilitar un nuevo criterio de búsqueda.
            if (input.dataset.committedRef) {
                input.select();
            }
        });

        input.addEventListener('keydown', e => {
            const options = Array.from(resultsDiv.querySelectorAll(AUTOCOMPLETE_OPTION_SELECTOR));
            if (e.key === 'ArrowDown') {
                if (!options.length) {
                    doSearch();
                    return;
                }
                e.preventDefault();
                activeIndex = Math.min(activeIndex + 1, options.length - 1);
                updateHighlight();
                return;
            }
            if (e.key === 'ArrowUp') {
                if (!options.length) {
                    return;
                }
                e.preventDefault();
                activeIndex = Math.max(activeIndex - 1, 0);
                updateHighlight();
                return;
            }
            if (e.key === 'Enter') {
                e.preventDefault();
                if (options[activeIndex]) {
                    selectProduct(options[activeIndex].dataset.ref, options[activeIndex].dataset.desc);
                } else {
                    doSearch();
                }
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                closeResults();
                // Restaurar la selección persistida si se canceló la búsqueda.
                if (input.dataset.committedRef) {
                    setDefaultProductPickerValue(
                        input.dataset.committedRef,
                        input.dataset.committedDesc || '',
                        input.dataset.codproveedor || ''
                    );
                }
            }
        });

        searchBtn.addEventListener('click', () => {
            input.focus();
            doSearch();
        });

        resultsDiv.addEventListener('click', e => {
            const item = e.target.closest(AUTOCOMPLETE_OPTION_SELECTOR);
            if (!item) {
                return;
            }
            selectProduct(item.dataset.ref, item.dataset.desc);
        });

        clearBtn?.addEventListener('click', async () => {
            closeResults();
            const ok = await clearDefaultProduct();
            if (ok) {
                setDefaultProductPickerValue('', '', input.dataset.codproveedor || '');
                setStatus(trans('aiscan-default-product-cleared'), 'success');
                input.focus();
            }
        });
    }

    function resolveDefaultProductSupplierCode() {
        const {input} = getDefaultProductPickerEls();
        const doc = currentDoc();
        return input?.dataset.codproveedor
            || doc?.extractedData?.supplier?.matched_supplier_id
            || '';
    }

    async function saveDefaultProduct(referencia, description) {
        const {input, statusEl} = getDefaultProductPickerEls();
        const doc = currentDoc();
        const codproveedor = resolveDefaultProductSupplierCode();
        const ref = String(referencia || '').trim();
        const desc = String(description || '').trim();

        if (!codproveedor || !ref) {
            if (statusEl) {
                statusEl.textContent = trans('aiscan-supplier-not-found-on-save') || 'Proveedor no resuelto';
                statusEl.className = 'small text-danger mt-1';
            }
            return false;
        }

        if (input) {
            input.dataset.codproveedor = codproveedor;
        }

        try {
            const response = await apiFetch('AiScanInvoice?action=set-supplier-default-product', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    codproveedor,
                    referencia: ref,
                    description: desc,
                }),
            });
            const data = await readJsonResponse(response);
            if (statusEl) {
                statusEl.textContent = data.success ? trans('aiscan-saved') : (data.error || 'Error');
                statusEl.className = data.success ? 'small text-success mt-1' : 'small text-danger mt-1';
            }
            // Issue #69: al guardar el pin, aplicarlo ya a las líneas del review.
            if (data.success && doc?.extractedData) {
                doc.extractedData._product_suggestion = {
                    referencia: ref,
                    description: desc,
                    source: 'pinned',
                };
                applyPinnedProductToLines(doc, ref);
                refreshLineProductBadges(doc);
            }
            return !!data.success;
        } catch (e) {
            if (statusEl) {
                statusEl.textContent = 'Error';
                statusEl.className = 'small text-danger mt-1';
            }
            return false;
        }
    }

    async function clearDefaultProduct() {
        const {statusEl} = getDefaultProductPickerEls();
        const doc = currentDoc();
        const codproveedor = resolveDefaultProductSupplierCode();

        if (!codproveedor) {
            if (statusEl) {
                statusEl.textContent = trans('aiscan-supplier-not-found-on-save') || 'Proveedor no resuelto';
                statusEl.className = 'small text-danger mt-1';
            }
            return false;
        }

        try {
            const response = await apiFetch('AiScanInvoice?action=set-supplier-default-product', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    codproveedor,
                    referencia: '',
                    clear: true,
                }),
            });
            const data = await readJsonResponse(response);
            if (statusEl) {
                statusEl.textContent = data.success
                    ? trans('aiscan-default-product-cleared')
                    : (data.error || 'Error');
                statusEl.className = data.success ? 'small text-success mt-1' : 'small text-danger mt-1';
            }
            if (data.success && doc?.extractedData) {
                if (doc.extractedData._product_suggestion?.source === 'pinned') {
                    delete doc.extractedData._product_suggestion;
                }
            }
            return !!data.success;
        } catch (e) {
            if (statusEl) {
                statusEl.textContent = 'Error';
                statusEl.className = 'small text-danger mt-1';
            }
            return false;
        }
    }

    // Issue #166: la que elige el usuario, la de la ficha del proveedor o la
    // predeterminada de la empresa, por ese orden.
    function resolvePaymentMethod(doc) {
        const supplier = doc.extractedData?.supplier || {};
        // Con varios candidatos, el desplegable arranca en el primero.
        const source = supplier.match_status === 'ambiguous' ? supplier.candidates?.[0] : supplier;
        return doc._codpago || source?.codpago || state.codpago;
    }

    function buildPaymentMethodSelect(selectedCode) {
        const methods = window.aiscanPaymentMethods || [];
        const code = selectedCode || '';
        let options = '';
        for (const m of methods) {
            const sel = m.code === code;
            options += `<option value="${escapeAttr(m.code)}"${sel ? ' selected' : ''}>${escapeHtml(m.description)}</option>`;
        }
        return `<select class="form-select form-select-sm" id="invoice_codpago">${options}</select>`;
    }

    function buildTaxSelect(selectedRate, selectedCode) {
        const taxes = window.aiscanTaxTypes || [];
        const rate = parseFloat(selectedRate) || 0;
        const code = selectedCode || '';
        let options = '<option value="">------</option>';
        let found = false;
        for (const t of taxes) {
            const sel = (code && t.code === code) || (!code && !found && Math.abs(t.rate - rate) < 0.01);
            if (sel) {
                found = true;
            }
            options += `<option value="${escapeAttr(t.code)}"${sel ? ' selected' : ''}>${escapeHtml(t.description)}</option>`;
        }
        return `<select class="form-select form-select-sm" data-field="tax_code" style="width:120px">${options}</select>`;
    }

    // Issue #95: los códigos de excepción de IVA cambiaron en FacturaScripts 2026
    // (ES_PASSIVE_SUBJECT -> ES_84, ES_N1 -> ES_7...). La lista la envía el core
    // para no guardar códigos que el programa ya no reconoce.
    function buildTaxExceptionSelect(selectedCode) {
        const exceptions = window.aiscanTaxExceptions || [];
        const code = selectedCode || '';
        let options = `<option value=""${code === '' ? ' selected' : ''}>------</option>`;
        for (const e of exceptions) {
            const sel = code === e.code ? ' selected' : '';
            options += `<option value="${escapeAttr(e.code)}"${sel}>${escapeHtml(e.description)}</option>`;
        }
        return `<select class="form-select form-select-sm aiscan-modal-excepcioniva">${options}</select>`;
    }

    function buildWithholdingSelect(selectedRate, selectedCode) {
        const types = window.aiscanWithholdingTypes || [];
        const rate = parseFloat(selectedRate) || 0;
        const code = selectedCode || '';
        let options = '<option value="">------</option>';
        for (const t of types) {
            if (!t.code) {
                continue;
            }
            const sel = (code && t.code === code) || (!code && rate > 0 && Math.abs(t.rate - rate) < 0.01);
            options += `<option value="${escapeAttr(t.rate)}"${sel ? ' selected' : ''}>${escapeHtml(t.description)}</option>`;
        }
        return `<select class="form-select form-select-sm" data-field="irpf" style="width:120px">${options}</select>`;
    }

    function initTaxSelects(container) {
        container.querySelectorAll('.aiscan-line-row').forEach(row => {
            const rate = parseFloat(row.dataset.taxRate || 0);
            const taxCode = row.dataset.taxCode || '';
            const irpfCode = row.dataset.irpfCode || '';

            // Sync hidden iva field
            const hiddenTax = row.querySelector('[data-field="iva"]');
            if (hiddenTax) {
                hiddenTax.value = rate;
            }

            // Select tax in modal — prefer code match, fallback to rate match
            const modalTax = row.querySelector('.aiscan-modal-tax');
            if (modalTax) {
                let found = false;
                if (taxCode) {
                    const taxes = window.aiscanTaxTypes || [];
                    const match = taxes.find(t => t.code === taxCode);
                    if (match) {
                        for (const opt of modalTax.options) {
                            if (parseFloat(opt.value) === match.rate) {
                                opt.selected = true;
                                found = true;
                                break;
                            }
                        }
                    }
                }
                if (!found) {
                    for (const opt of modalTax.options) {
                        if (Math.abs(parseFloat(opt.value) - rate) < 0.01) {
                            opt.selected = true;
                            break;
                        }
                    }
                }
            }

            // Select IRPF in modal and sync codretencion + hidden irpf
            const modalIrpf = row.querySelector('.aiscan-modal-irpf');
            const irpfHidden = row.querySelector('[data-field="irpf"]');
            const codretHidden = row.querySelector('[data-field="codretencion"]');
            const irpfVal = parseFloat(irpfHidden?.value) || 0;
            if (modalIrpf && irpfVal > 0) {
                const types = window.aiscanWithholdingTypes || [];
                let match = irpfCode ? types.find(t => t.code === irpfCode) : null;
                if (!match) {
                    match = types.find(t => Math.abs(t.rate - irpfVal) < 0.01);
                }
                if (!match) {
                    // Find closest available rate
                    let closest = null;
                    let minDiff = Infinity;
                    for (const t of types) {
                        const diff = Math.abs(t.rate - irpfVal);
                        if (diff < minDiff) { minDiff = diff; closest = t; }
                    }
                    if (closest && minDiff < 5) { match = closest; }
                }
                if (match) {
                    for (const opt of modalIrpf.options) {
                        if (parseFloat(opt.value) === match.rate) {
                            opt.selected = true;
                            break;
                        }
                    }
                    if (irpfHidden) { irpfHidden.value = match.rate; }
                    if (codretHidden) { codretHidden.value = match.code; }
                } else {
                    // No matching type — reset to 0
                    modalIrpf.selectedIndex = 0;
                    if (irpfHidden) { irpfHidden.value = 0; }
                    if (codretHidden) { codretHidden.value = ''; }
                }
            }
        });
    }

    function fmtNumber(n) {
        return n.toLocaleString(document.documentElement.lang || 'es', {minimumFractionDigits: 2, maximumFractionDigits: 2});
    }

    function localeDecimalSeparator(lang) {
        try {
            const part = new Intl.NumberFormat(lang || 'es').formatToParts(1.5).find(p => p.type === 'decimal');
            return part ? part.value : ',';
        } catch (e) {
            return ',';
        }
    }

    // Issue #135: los importes se pintan con fmtNumber() en el idioma de la página
    // («1.234,56», «1,234.56», «1 234,56»), y el usuario puede teclear el decimal
    // con punto o con coma. Un separador que aparece una sola vez y no agrupa de
    // tres en tres es el decimal, aunque el idioma diga otra cosa.
    function parseLocaleNumber(str, lang) {
        let value = String(str ?? '').replace(/[\s\u00a0\u202f']/g, '');
        if (value === '' || value === '-') {
            return 0;
        }
        const lastComma = value.lastIndexOf(',');
        const lastDot = value.lastIndexOf('.');
        let decimal = null;
        if (lastComma !== -1 && lastDot !== -1) {
            decimal = lastComma > lastDot ? ',' : '.';
        } else if (lastComma !== -1 || lastDot !== -1) {
            const sep = lastComma !== -1 ? ',' : '.';
            const grouped = new RegExp('^-?\\d{1,3}(\\' + sep + '\\d{3})+$').test(value);
            const isLocaleDecimal = sep === localeDecimalSeparator(lang || document.documentElement.lang);
            decimal = (isLocaleDecimal || !grouped) ? sep : null;
        }
        const group = decimal === ',' ? /\./g : /,/g;
        value = value.replace(group, '');
        if (decimal === null) {
            value = value.replace(/[.,]/g, '');
        } else if (decimal === ',') {
            value = value.replace(',', '.');
        }
        return parseFloat(value) || 0;
    }

    // Issue #157: el total de la línea incluye el recargo de equivalencia.
    function lineAmounts({qty = 0, price = 0, discount = 0, tax = 0, irpf = 0, surcharge = 0}) {
        const base = qty * price * (1 - discount / 100);
        const taxAmount = base * (tax / 100);
        const surchargeAmount = base * (surcharge / 100);
        const irpfAmount = base * (irpf / 100);
        return {base, taxAmount, surchargeAmount, irpfAmount, total: base + taxAmount + surchargeAmount - irpfAmount};
    }

    function rowAmounts(row) {
        const num = field => parseFloat(row.querySelector(`[data-field="${field}"]`)?.value || 0);
        return lineAmounts({
            qty: num('cantidad'),
            price: num('pvpunitario'),
            discount: num('dtopor'),
            tax: num('iva'),
            irpf: num('irpf'),
            surcharge: num('recargo'),
        });
    }

    function calcLineTotal(row) {
        const {base, taxAmount, irpfAmount, total} = rowAmounts(row);

        const totalInput = row.querySelector('.aiscan-line-total');
        if (totalInput) {
            totalInput.value = fmtNumber(total);
        }
        const modalTotal = row.querySelector('.aiscan-modal-total');
        if (modalTotal) {
            modalTotal.textContent = fmtNumber(total);
        }
        // Update modal summary if present
        const modalBase = row.querySelector('.aiscan-modal-base');
        if (modalBase) {
            modalBase.textContent = fmtNumber(base);
        }
        const modalTax = row.querySelector('.aiscan-modal-tax-amount');
        if (modalTax) {
            modalTax.textContent = fmtNumber(taxAmount);
        }
        const modalIrpf = row.querySelector('.aiscan-modal-irpf-amount');
        if (modalIrpf) {
            modalIrpf.textContent = fmtNumber(irpfAmount);
        }
    }

    function calcAllLineTotals() {
        let totalBase = 0;
        let totalTax = 0;
        let totalIrpf = 0;
        let totalFinal = 0;
        document.querySelectorAll('#aiscan-lines-body .aiscan-line-row').forEach(row => {
            calcLineTotal(row);
            const amounts = rowAmounts(row);
            totalBase += amounts.base;
            totalTax += amounts.taxAmount;
            totalIrpf += amounts.irpfAmount;
            totalFinal += amounts.total;
        });
        const subtotalEl = document.getElementById('invoice_subtotal');
        if (subtotalEl) { subtotalEl.value = fmtNumber(totalBase); }
        const taxEl = document.getElementById('invoice_tax_amount');
        if (taxEl) { taxEl.value = fmtNumber(totalTax); }
        const irpfEl = document.getElementById('invoice_withholding');
        if (irpfEl) { irpfEl.value = fmtNumber(totalIrpf); }
        const totalEl = document.getElementById('invoice_total');
        if (totalEl) { totalEl.value = fmtNumber(totalFinal); }
        updateValidationWarnings();

        // Detect rounding mismatch with original invoice total
        const roundingAlert = document.getElementById('aiscan-rounding-alert');
        if (roundingAlert) {
            const doc = currentDoc();
            const origTotal = parseFloat(doc?.extractedData?.invoice?.total) || 0;
            const diffCents = Math.round(totalFinal * 100) - Math.round(origTotal * 100);
            if (origTotal > 0 && diffCents !== 0 && Math.abs(diffCents) <= 5) {
                const diff = diffCents / 100;
                roundingAlert.className = 'alert alert-info py-1 px-2 small mt-2';
                roundingAlert.innerHTML = `<i class="fa-solid fa-info-circle me-1"></i>${escapeHtml(trans('aiscan-rounding-diff', {'%diff%': fmtNumber(diff)}))}`;
            } else {
                roundingAlert.className = 'd-none';
                roundingAlert.innerHTML = '';
            }
        }
    }

    function taxCodeToRate(code) {
        const taxes = window.aiscanTaxTypes || [];
        const match = taxes.find(t => t.code === code);
        return match ? match.rate : 0;
    }

    // Issue #157: % de recargo de un impuesto, por código o, sin él, por tipo.
    function taxCodeToSurcharge(code, rate) {
        const taxes = window.aiscanTaxTypes || [];
        const match = taxes.find(t => t.code === code)
            || (code ? null : taxes.find(t => Math.abs(t.rate - (parseFloat(rate) || 0)) < 0.01));
        return match ? (parseFloat(match.surcharge) || 0) : 0;
    }

    // Recargo con el que arranca la línea: el leído del documento o, si la empresa
    // está en recargo de equivalencia, el de su impuesto (lo que grabará el core).
    function initialLineSurcharge(line) {
        const explicit = parseLocaleNumber(line.recargo ?? 0);
        if (explicit > 0) {
            return explicit;
        }
        if (!window.aiscanCompanySurcharge) {
            return 0;
        }
        return taxCodeToSurcharge(line.codimpuesto || line.tax_code || '', line.iva ?? line.tax_rate ?? 0);
    }

    function lineDiscountBase(qty, price) {
        const quantity = Number(qty) || 0;
        const unitPrice = Number(price) || 0;
        return quantity * unitPrice;
    }

    function discountPercentFromAmount(qty, price, amount) {
        const base = lineDiscountBase(qty, price);
        if (Math.abs(base) < 1e-9) {
            return 0;
        }
        return (Number(amount) || 0) / base * 100;
    }

    function discountAmountFromPercent(qty, price, percent) {
        return lineDiscountBase(qty, price) * ((Number(percent) || 0) / 100);
    }

    function formatDiscountValue(value) {
        if (!Number.isFinite(value)) {
            return '0';
        }
        const rounded = Math.round(value * 1e6) / 1e6;
        return String(rounded);
    }

    function syncModalDiscountFields(modal, source) {
        const qty = parseFloat(modal.querySelector('.aiscan-modal-quantity')?.value || 0);
        const price = parseFloat(modal.querySelector('.aiscan-modal-price')?.value || 0);
        const pctEl = modal.querySelector('.aiscan-modal-discount');
        const amtEl = modal.querySelector('.aiscan-modal-discount-amount');
        if (!pctEl || !amtEl) {
            return;
        }
        if (source === 'amount') {
            pctEl.value = formatDiscountValue(discountPercentFromAmount(qty, price, amtEl.value));
            return;
        }
        amtEl.value = formatDiscountValue(discountAmountFromPercent(qty, price, pctEl.value));
    }

    function calcModalPreview(modal) {
        const qty = parseFloat(modal.querySelector('.aiscan-modal-quantity')?.value || 0);
        const price = parseFloat(modal.querySelector('.aiscan-modal-price')?.value || 0);
        const discount = parseFloat(modal.querySelector('.aiscan-modal-discount')?.value || 0);
        const taxCode = modal.querySelector('.aiscan-modal-tax')?.value || '';
        const tax = taxCodeToRate(taxCode);
        const irpf = parseFloat(modal.querySelector('.aiscan-modal-irpf')?.value || 0);
        const surcharge = parseFloat(modal.querySelector('.aiscan-modal-recargo')?.value || 0);
        const {base, taxAmount: taxAmt, irpfAmount: irpfAmt, total} = lineAmounts({
            qty, price, discount, tax, irpf, surcharge,
        });
        const b = modal.querySelector('.aiscan-modal-base');
        if (b) { b.textContent = fmtNumber(base); }
        const t = modal.querySelector('.aiscan-modal-tax-amount');
        if (t) { t.textContent = fmtNumber(taxAmt); }
        const i = modal.querySelector('.aiscan-modal-irpf-amount');
        if (i) { i.textContent = fmtNumber(irpfAmt); }
        const tot = modal.querySelector('.aiscan-modal-total');
        if (tot) { tot.textContent = fmtNumber(total); }
    }

    function syncRowToModal(row, modal) {
        const fields = {
            descripcion: '.aiscan-modal-description',
            cantidad: '.aiscan-modal-quantity',
            pvpunitario: '.aiscan-modal-price',
            dtopor: '.aiscan-modal-discount',
            recargo: '.aiscan-modal-recargo',
        };
        for (const [field, sel] of Object.entries(fields)) {
            const rowInput = row.querySelector(`[data-field="${field}"]`);
            const modalInput = modal.querySelector(sel);
            if (rowInput && modalInput) {
                modalInput.value = rowInput.value;
            }
        }
        syncModalDiscountFields(modal, 'percent');
        const taxRow = row.querySelector('[data-field="codimpuesto"]');
        const taxModal = modal.querySelector('.aiscan-modal-tax');
        if (taxRow && taxModal) {
            taxModal.value = taxRow.value;
        }
        const irpfRow = row.querySelector('[data-field="irpf"]');
        const irpfModal = modal.querySelector('.aiscan-modal-irpf');
        if (irpfRow && irpfModal) {
            irpfModal.value = irpfRow.value;
        }
        const excRow = row.querySelector('[data-field="excepcioniva"]');
        const excModal = modal.querySelector('.aiscan-modal-excepcioniva');
        if (excRow && excModal) {
            excModal.value = excRow.value;
        }
        const supRow = row.querySelector('[data-field="suplido"]');
        const supModal = modal.querySelector('.aiscan-modal-suplido');
        if (supRow && supModal) {
            supModal.value = supRow.value;
        }
    }

    function applyModalToRow(modal, row) {
        const fields = {
            descripcion: '.aiscan-modal-description',
            cantidad: '.aiscan-modal-quantity',
            pvpunitario: '.aiscan-modal-price',
            dtopor: '.aiscan-modal-discount',
            recargo: '.aiscan-modal-recargo',
        };
        for (const [field, sel] of Object.entries(fields)) {
            const el = modal.querySelector(sel);
            if (el) {
                row.querySelector(`[data-field="${field}"]`).value = el.value;
            }
        }
        const taxModal = modal.querySelector('.aiscan-modal-tax');
        if (taxModal) {
            const selectedCode = taxModal.value;
            row.querySelector('[data-field="codimpuesto"]').value = selectedCode;
            const taxes = window.aiscanTaxTypes || [];
            const match = taxes.find(t => t.code === selectedCode);
            row.querySelector('[data-field="iva"]').value = match ? match.rate : 0;
        }
        const irpfModal = modal.querySelector('.aiscan-modal-irpf');
        if (irpfModal) {
            const irpfRate = parseFloat(irpfModal.value) || 0;
            row.querySelector('[data-field="irpf"]').value = irpfRate;
            const types = window.aiscanWithholdingTypes || [];
            const irpfMatch = types.find(t => Math.abs(t.rate - irpfRate) < 0.01);
            row.querySelector('[data-field="codretencion"]').value = irpfMatch ? irpfMatch.code : '';
        }
        const excModal = modal.querySelector('.aiscan-modal-excepcioniva');
        if (excModal) {
            row.querySelector('[data-field="excepcioniva"]').value = excModal.value;
        }
        const supModal = modal.querySelector('.aiscan-modal-suplido');
        if (supModal) {
            row.querySelector('[data-field="suplido"]').value = supModal.value;
        }
        calcAllLineTotals();
    }

    function showJsonDebugModal(data) {
        let modal = document.getElementById('aiscan-json-debug-modal');
        if (!modal) {
            document.body.insertAdjacentHTML('beforeend', `
                <div class="modal fade" id="aiscan-json-debug-modal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
                        <div class="modal-content">
                            <div class="modal-header py-2">
                                <h6 class="modal-title"><i class="fa-solid fa-code fa-fw me-1"></i>JSON</h6>
                                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                            </div>
                            <div class="modal-body p-0">
                                <pre class="m-0 p-3 small" id="aiscan-json-debug-content" style="max-height:70vh;overflow:auto;white-space:pre-wrap;word-break:break-all"></pre>
                            </div>
                            <div class="modal-footer py-1">
                                <button type="button" class="btn btn-sm btn-outline-primary" id="aiscan-json-copy-btn"><i class="fa-solid fa-copy me-1"></i>${escapeHtml(trans('aiscan-copy-json'))}</button>
                                <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${escapeHtml(trans('close'))}</button>
                            </div>
                        </div>
                    </div>
                </div>
            `);
            modal = document.getElementById('aiscan-json-debug-modal');
            document.getElementById('aiscan-json-copy-btn').addEventListener('click', () => {
                const text = document.getElementById('aiscan-json-debug-content').textContent;
                navigator.clipboard.writeText(text).catch(() => {});
            });
        }
        document.getElementById('aiscan-json-debug-content').textContent = JSON.stringify(data, null, 2);
        new bootstrap.Modal(modal).show();
    }

    let productSearchTargetRow = null;

    function ensureProductSearchModal() {
        if (document.getElementById('aiscan-find-product-modal')) {
            return;
        }
        document.body.insertAdjacentHTML('beforeend', `
            <div class="modal fade" id="aiscan-find-product-modal" tabindex="-1" aria-hidden="true">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content">
                        <div class="modal-header py-2">
                            <h6 class="modal-title"><i class="fa-solid fa-book fa-fw me-1"></i>${escapeHtml(trans('aiscan-search-product'))}</h6>
                            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                        </div>
                        <div class="modal-body">
                            <div class="input-group input-group-sm mb-2">
                                <input type="text" class="form-control" id="aiscan-product-modal-input" placeholder="${escapeAttr(trans('search'))}...">
                                <button class="btn btn-outline-secondary" type="button" id="aiscan-product-modal-search-btn"><i class="fa-solid fa-search"></i></button>
                            </div>
                            <div id="aiscan-product-modal-results" class="list-group" style="max-height:250px;overflow-y:auto"></div>
                        </div>
                    </div>
                </div>
            </div>
        `);

        const input = document.getElementById('aiscan-product-modal-input');
        const searchBtn = document.getElementById('aiscan-product-modal-search-btn');
        const resultsDiv = document.getElementById('aiscan-product-modal-results');
        let timer = null;
        const search = createLatestSearch('search-products');

        const doSearch = () => {
            const query = input.value.trim();
            if (query.length < MIN_AUTOCOMPLETE_QUERY_LENGTH) {
                resultsDiv.innerHTML = '';
                return;
            }
            search(query)
                .then(items => {
                    if (items === null) {
                        return;
                    }
                    resultsDiv.innerHTML = items.length
                        ? buildProductOptionsHtml(items, '', 'aiscan-product-modal-pick')
                        : autocompleteNoResultsHtml();
                })
                .catch(() => { resultsDiv.innerHTML = ''; });
        };

        input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(doSearch, 300); });
        searchBtn.addEventListener('click', doSearch);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });

        resultsDiv.addEventListener('click', e => {
            const pick = e.target.closest('.aiscan-product-modal-pick');
            if (!pick || !productSearchTargetRow) {
                return;
            }
            setLineProductMatch(productSearchTargetRow, pick.dataset.ref || '');
            bootstrap.Modal.getInstance(document.getElementById('aiscan-find-product-modal'))?.hide();
            productSearchTargetRow = null;
        });
    }

    function openProductSearchModal(row) {
        ensureProductSearchModal();
        productSearchTargetRow = row;
        const input = document.getElementById('aiscan-product-modal-input');
        const resultsDiv = document.getElementById('aiscan-product-modal-results');
        const desc = row.querySelector('[data-field="descripcion"]')?.value || '';
        input.value = desc;
        resultsDiv.innerHTML = '';
        const modal = new bootstrap.Modal(document.getElementById('aiscan-find-product-modal'));
        modal.show();
        setTimeout(() => { input.select(); }, 300);
        // Auto-search with current description
        if (desc.length >= 2) {
            input.dispatchEvent(new Event('input'));
        }
    }

    function buildLineRow(line, index) {
        const ref = line.referencia || line.sku || '';
        const refSource = line.referencia_source || '';
        const matchBadge = buildProductMatchBadge(ref, refSource);
        const modalId = 'aiscan-line-modal-' + index;
        const resultsId = 'aiscan-line-product-results-' + index;
        const desc = line.descripcion || line.description || '';
        const qty = line.cantidad ?? line.quantity ?? 1;
        const price = line.pvpunitario ?? line.unit_price ?? 0;
        const dto = line.dtopor ?? line.discount ?? 0;
        const dto2 = line.dtopor2 ?? 0;
        const taxRate = line.iva ?? line.tax_rate ?? 0;
        const taxCode = line.codimpuesto || line.tax_code || '';
        const irpfRate = line.irpf ?? 0;
        const irpfCode = line.codretencion || line.irpf_code || '';
        const recargo = initialLineSurcharge(line);
        const excepcion = line.excepcioniva ?? '';
        const suplido = line.suplido && line.suplido !== '0' && line.suplido !== 'false' ? '1' : '0';
        return `<div class="aiscan-line-row d-flex gap-1 align-items-center py-1 border-bottom" data-line-index="${index}" data-tax-rate="${taxRate}" data-tax-code="${escapeAttr(taxCode)}" data-irpf-code="${escapeAttr(irpfCode)}">
            <div class="aiscan-product-cell" style="flex:4;position:relative">
                <div class="input-group input-group-sm">
                    <input class="form-control form-control-sm aiscan-product-autocomplete-input" data-field="descripcion" value="${escapeAttr(desc)}" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-haspopup="listbox" aria-controls="${resultsId}">
                    <input type="hidden" data-field="referencia" value="${escapeAttr(ref)}">
                    <button class="btn btn-info btn-sm aiscan-product-match-btn" type="button" title="${escapeAttr(trans('aiscan-search-product'))}"><i class="fa-solid fa-book fa-fw"></i></button>
                    <span class="input-group-text p-0 px-1 aiscan-ref-badge">${matchBadge}</span>
                </div>
                <div id="${resultsId}" class="list-group position-absolute w-100 shadow-sm d-none aiscan-product-autocomplete-results" role="listbox" style="top:100%;left:0;z-index:1080;max-height:200px;overflow-y:auto"></div>
            </div>
            <input class="form-control form-control-sm aiscan-calc" data-field="cantidad" type="number" step="any" value="${escapeAttr(qty)}" style="width:55px">
            <div class="input-group input-group-sm" style="width:95px">
                <span class="input-group-text p-1"><i class="fa-solid fa-euro-sign fa-fw" style="font-size:0.65rem"></i></span>
                <input class="form-control form-control-sm aiscan-calc" data-field="pvpunitario" type="number" step="any" value="${escapeAttr(price)}">
            </div>
            <div class="input-group input-group-sm" style="width:85px">
                <span class="input-group-text p-1"><i class="fa-solid fa-euro-sign fa-fw" style="font-size:0.65rem"></i></span>
                <input class="form-control form-control-sm fw-bold aiscan-line-total" type="text" readonly value="0,00">
            </div>
            <button type="button" class="btn btn-sm btn-light aiscan-line-detail-btn" data-bs-toggle="modal" data-bs-target="#${modalId}" title="${escapeAttr(trans('aiscan-more-options'))}"><i class="fa-solid fa-ellipsis"></i></button>
            <button type="button" class="btn btn-sm btn-outline-danger aiscan-delete-line" title="${escapeAttr(trans('aiscan-delete-line'))}"><i class="fa-solid fa-trash-can"></i></button>
            <input type="hidden" data-field="dtopor" class="aiscan-calc" value="${escapeAttr(dto)}">
            <input type="hidden" data-field="dtopor2" value="${escapeAttr(dto2)}">
            <input type="hidden" data-field="codimpuesto" value="${escapeAttr(taxCode)}">
            <input type="hidden" data-field="iva" class="aiscan-calc" value="${escapeAttr(taxRate)}">
            <input type="hidden" data-field="recargo" value="${escapeAttr(recargo)}">
            <input type="hidden" data-field="irpf" class="aiscan-calc" value="${escapeAttr(irpfRate)}">
            <input type="hidden" data-field="codretencion" value="${escapeAttr(irpfCode)}">
            <input type="hidden" data-field="excepcioniva" value="${escapeAttr(excepcion)}">
            <input type="hidden" data-field="suplido" value="${escapeAttr(suplido)}">
            <div class="modal fade" id="${modalId}" tabindex="-1" aria-hidden="true">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content">
                        <div class="modal-header py-2" style="cursor:grab">
                            <h6 class="modal-title"><i class="fa-solid fa-pen-to-square fa-fw me-1"></i>${escapeHtml(trans('aiscan-more-options'))}</h6>
                            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                        </div>
                        <div class="modal-body">
                            <div class="row g-2">
                                <div class="col-12">
                                    <label class="form-label small mb-1">${escapeHtml(trans('description'))}</label>
                                    <input type="text" class="form-control form-control-sm aiscan-modal-description" value="${escapeAttr(desc)}">
                                </div>
                                <div class="col-4">
                                    <label class="form-label small mb-1">${escapeHtml(trans('quantity'))}</label>
                                    <input type="number" class="form-control form-control-sm aiscan-modal-quantity" step="any" value="${escapeAttr(qty)}">
                                </div>
                                <div class="col-4">
                                    <label class="form-label small mb-1">${escapeHtml(trans('price'))}</label>
                                    <div class="input-group input-group-sm">
                                        <span class="input-group-text"><i class="fa-solid fa-euro-sign fa-fw"></i></span>
                                        <input type="number" class="form-control aiscan-modal-price" step="any" value="${escapeAttr(price)}">
                                    </div>
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1" for="${modalId}-discount-pct">${escapeHtml(trans('aiscan-discount-percent'))}</label>
                                    <div class="input-group input-group-sm">
                                        <input id="${modalId}-discount-pct" type="number" class="form-control aiscan-modal-discount" min="0" max="100" step="any" value="${escapeAttr(dto)}" aria-describedby="${modalId}-discount-help">
                                        <span class="input-group-text">%</span>
                                    </div>
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1" for="${modalId}-discount-amt">${escapeHtml(trans('aiscan-discount-amount'))}</label>
                                    <div class="input-group input-group-sm">
                                        <span class="input-group-text"><i class="fa-solid fa-euro-sign fa-fw"></i></span>
                                        <input id="${modalId}-discount-amt" type="number" class="form-control aiscan-modal-discount-amount" min="0" step="any" value="">
                                    </div>
                                </div>
                                <div class="col-12">
                                    <div id="${modalId}-discount-help" class="form-text">${escapeHtml(trans('aiscan-discount-amount-help'))}</div>
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1">${escapeHtml(trans('tax'))}</label>
                                    ${buildTaxSelect(taxRate, taxCode).replace('class="form-select form-select-sm" data-field="tax_code"', 'class="form-select form-select-sm aiscan-modal-tax"')}
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1">IRPF</label>
                                    ${buildWithholdingSelect(irpfRate, irpfCode).replace('class="form-select form-select-sm" data-field="irpf"', 'class="form-select form-select-sm aiscan-modal-irpf"')}
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1" for="${modalId}-surcharge">${escapeHtml(trans('surcharge'))}</label>
                                    <div class="input-group input-group-sm">
                                        <input id="${modalId}-surcharge" type="number" class="form-control aiscan-modal-recargo" min="0" max="100" step="any" value="${escapeAttr(recargo)}">
                                        <span class="input-group-text">%</span>
                                    </div>
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1">${escapeHtml(trans('aiscan-tax-exception'))}</label>
                                    ${buildTaxExceptionSelect(excepcion)}
                                </div>
                                <div class="col-6">
                                    <label class="form-label small mb-1">${escapeHtml(trans('aiscan-suplido'))}</label>
                                    <select class="form-select form-select-sm aiscan-modal-suplido">
                                        <option value="0"${suplido === '0' ? ' selected' : ''}>No</option>
                                        <option value="1"${suplido === '1' ? ' selected' : ''}>Si</option>
                                    </select>
                                </div>
                                <div class="col-12">
                                    <hr class="my-1">
                                    <div class="d-flex justify-content-between small">
                                        <span>${escapeHtml(trans('subtotal'))}: <strong class="aiscan-modal-base">0,00</strong></span>
                                        <span>${escapeHtml(trans('tax'))}: <strong class="aiscan-modal-tax-amount">0,00</strong></span>
                                        <span>IRPF: <strong class="aiscan-modal-irpf-amount">0,00</strong></span>
                                        <span class="fw-bold">${escapeHtml(trans('total'))}: <strong class="aiscan-modal-total">0,00</strong></span>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="modal-footer py-1">
                            <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${escapeHtml(trans('cancel'))}</button>
                            <button type="button" class="btn btn-sm btn-primary aiscan-modal-accept">${escapeHtml(trans('accept'))}</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;
    }

    function buildProductMatchBadge(reference, source) {
        if (!reference) {
            return `<span class="badge text-bg-secondary" data-bs-toggle="tooltip" data-bs-placement="top" title="${escapeAttr(trans('aiscan-no-product'))}"><i class="fa-solid fa-unlink"></i></span>`;
        }
        if (source === 'history' || source === 'pinned') {
            const titleKey = source === 'pinned'
                ? 'aiscan-product-suggested-pinned'
                : 'aiscan-product-suggested-history';
            const icon = source === 'pinned' ? 'fa-thumbtack' : 'fa-clock-rotate-left';
            return `<span class="badge text-bg-warning" data-bs-toggle="tooltip" data-bs-placement="top" title="${escapeAttr(trans(titleKey) + ': ' + reference)}"><i class="fa-solid ${icon}"></i></span>`;
        }
        return `<span class="badge text-bg-success" data-bs-toggle="tooltip" data-bs-placement="top" title="${escapeAttr(reference)}"><i class="fa-solid fa-link"></i></span>`;
    }

    function setLineProductMatch(row, reference) {
        const refInput = row?.querySelector('[data-field="referencia"]');
        if (refInput) {
            refInput.value = reference || '';
        }

        const badge = row?.querySelector('.aiscan-ref-badge');
        if (badge) {
            badge.innerHTML = buildProductMatchBadge(reference || '');
            const tooltip = badge.querySelector('[data-bs-toggle="tooltip"]');
            if (tooltip) {
                new bootstrap.Tooltip(tooltip);
            }
        }
    }

    function focusNextLineField(row, currentField) {
        const fields = [
            row?.querySelector('[data-field="descripcion"]'),
            row?.querySelector('[data-field="cantidad"]'),
            row?.querySelector('[data-field="pvpunitario"]'),
            row?.querySelector('.aiscan-line-detail-btn'),
            row?.querySelector('.aiscan-delete-line'),
        ].filter(Boolean);
        const currentIndex = fields.indexOf(currentField);
        const nextField = fields[currentIndex + 1] || null;
        if (nextField && typeof nextField.focus === 'function') {
            nextField.focus();
        }
    }

    function bindLineProductAutocomplete(row) {
        if (!row || row.dataset.productAutocompleteBound === '1') {
            return;
        }

        row.dataset.productAutocompleteBound = '1';

        const input = row.querySelector('.aiscan-product-autocomplete-input');
        const resultsDiv = row.querySelector('.aiscan-product-autocomplete-results');
        if (!input || !resultsDiv) {
            return;
        }

        let timer = null;
        let activeIndex = -1;
        const search = createLatestSearch('search-products');
        const resultsId = resultsDiv.id;

        const closeResults = () => {
            closeAutocomplete(resultsDiv, input);
            activeIndex = -1;
        };

        const renderResults = (items) => {
            if (items.length < 1) {
                closeResults();
                return;
            }

            resultsDiv.innerHTML = buildProductOptionsHtml(items, resultsId);
            resultsDiv.classList.remove('d-none');
            input.setAttribute('aria-expanded', 'true');
            activeIndex = 0;
            highlightAutocompleteOption(resultsDiv, input, activeIndex);
        };

        const doSearch = () => {
            const query = input.value.trim();
            if (query.length < MIN_AUTOCOMPLETE_QUERY_LENGTH) {
                closeResults();
                return;
            }

            search(query)
                .then(items => {
                    if (items !== null) {
                        renderResults(items);
                    }
                })
                .catch(closeResults);
        };

        const selectOption = (option, moveFocus = false) => {
            if (!option) {
                return;
            }

            setLineProductMatch(row, option.dataset.ref || '');
            closeResults();

            if (moveFocus) {
                focusNextLineField(row, input);
            }
        };

        input.addEventListener('input', () => {
            clearTimeout(timer);
            setLineProductMatch(row, '');
            timer = setTimeout(doSearch, 250);
        });

        input.addEventListener('focus', () => {
            if (input.value.trim().length >= MIN_AUTOCOMPLETE_QUERY_LENGTH) {
                clearTimeout(timer);
                timer = setTimeout(doSearch, 0);
            }
        });

        input.addEventListener('keydown', e => {
            const options = Array.from(resultsDiv.querySelectorAll(AUTOCOMPLETE_OPTION_SELECTOR));
            const action = resolveAutocompleteKeyAction(
                e.key,
                !resultsDiv.classList.contains('d-none'),
                activeIndex,
                options.length
            );
            if (!action) {
                return;
            }

            if (action.preventDefault) {
                e.preventDefault();
            }

            if (action.type === 'highlight') {
                activeIndex = action.index;
                highlightAutocompleteOption(resultsDiv, input, activeIndex);
                return;
            }

            if (action.type === 'select') {
                selectOption(options[action.index], action.moveFocus);
                return;
            }

            if (action.type === 'close') {
                closeResults();
            }
        });

        resultsDiv.addEventListener('mousedown', e => {
            if (e.target.closest(AUTOCOMPLETE_OPTION_SELECTOR)) {
                e.preventDefault();
            }
        });

        resultsDiv.addEventListener('click', e => {
            const option = e.target.closest(AUTOCOMPLETE_OPTION_SELECTOR);
            if (!option) {
                return;
            }

            selectOption(option);
        });

        row.addEventListener('focusout', e => {
            if (row.contains(e.relatedTarget)) {
                return;
            }

            setTimeout(() => {
                if (!row.contains(document.activeElement)) {
                    closeResults();
                }
            }, 0);
        });
    }

    function buildTotalLines(data) {
        const invoice = data.invoice || {};
        const taxes = Array.isArray(data.taxes) ? data.taxes : [];
        const desc = invoice.summary || '';
        const withholding = parseFloat(invoice.withholding_amount) || 0;
        const subtotal = parseFloat(invoice.subtotal) || 0;
        const irpfRate = subtotal > 0 && withholding > 0
            ? Math.round((withholding / subtotal) * 10000) / 100
            : 0;
        // Issue #69: si hay producto fijado/sugerido, enlazarlo en líneas sintéticas.
        const pinnedRef = data._product_suggestion?.referencia || '';
        const pinFields = pinnedRef
            ? {referencia: pinnedRef, referencia_source: data._product_suggestion?.source || 'pinned'}
            : {};

        if (taxes.length > 0) {
            return taxes.map(t => ({
                descripcion: desc,
                cantidad: 1,
                pvpunitario: parseFloat(t.base) || 0,
                dtopor: 0,
                iva: parseFloat(t.rate) || 0,
                irpf: irpfRate,
                ...pinFields,
            }));
        }

        const base = subtotal || parseFloat(invoice.total) || 0;
        const taxAmount = parseFloat(invoice.tax_amount) || 0;
        const taxRate = base > 0 && taxAmount > 0
            ? Math.round((taxAmount / base) * 10000) / 100
            : 0;
        return [{
            descripcion: desc,
            cantidad: 1,
            pvpunitario: base,
            dtopor: 0,
            iva: taxRate,
            irpf: irpfRate,
            ...pinFields,
        }];
    }

    function buildLinesSection(lines) {
        const displayLines = lines.length > 0 ? lines : [{descripcion: '', cantidad: 1, pvpunitario: 0, dtopor: 0, iva: 0, irpf: 0}];

        const rows = displayLines.map((line, index) => buildLineRow(line, index)).join('');

        const section = buildSection(trans('aiscan-section-products'), `
            <div class="d-flex gap-1 align-items-center py-1 border-bottom mb-1 small text-muted">
                <div style="flex:4">${escapeHtml(trans('description'))}</div>
                <div style="width:55px">${escapeHtml(trans('quantity-short'))}</div>
                <div style="width:95px">${escapeHtml(trans('price'))}</div>
                <div style="width:85px">${escapeHtml(trans('total'))}</div>
                <div style="width:56px"></div>
            </div>
            <div id="aiscan-lines-body">${rows}</div>
            <button type="button" class="btn btn-outline-secondary btn-sm mt-2" id="aiscan-add-line-btn">
                <i class="fa-solid fa-plus me-1"></i>${escapeHtml(trans('aiscan-add-line'))}
            </button>
        `);

        setTimeout(() => {
            initTaxSelects(section);
            calcAllLineTotals();
            section.querySelectorAll('.aiscan-line-row').forEach(bindLineProductAutocomplete);
            section.querySelectorAll('[data-bs-toggle="tooltip"]').forEach(el => {
                new bootstrap.Tooltip(el);
            });
        }, 0);

        // Make line detail modals draggable by their header
        section.addEventListener('mousedown', e => {
            const header = e.target.closest('.modal-header');
            if (!header) { return; }
            const dialog = header.closest('.modal-dialog');
            if (!dialog) { return; }
            e.preventDefault();
            const startX = e.clientX, startY = e.clientY;
            const rect = dialog.getBoundingClientRect();
            const origLeft = rect.left, origTop = rect.top;
            dialog.style.margin = '0';
            dialog.style.position = 'fixed';
            dialog.style.left = origLeft + 'px';
            dialog.style.top = origTop + 'px';
            header.style.cursor = 'grabbing';
            function onMove(ev) {
                dialog.style.left = (origLeft + ev.clientX - startX) + 'px';
                dialog.style.top = (origTop + ev.clientY - startY) + 'px';
            }
            function onUp() {
                header.style.cursor = '';
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
            }
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        });

        // Save modal state on open, restore on cancel/dismiss
        section.addEventListener('show.bs.modal', e => {
            const modal = e.target;
            if (!modal) { return; }
            // Reset drag position
            const dialog = modal.querySelector('.modal-dialog');
            if (dialog) {
                dialog.style.position = '';
                dialog.style.left = '';
                dialog.style.top = '';
                dialog.style.margin = '';
            }
            // Sync current row values into modal before opening
            const row = modal.closest('.aiscan-line-row');
            if (row) {
                syncRowToModal(row, modal);
            }
            const snapshot = {};
            modal.querySelectorAll('input, select').forEach(el => {
                snapshot[Array.from(el.classList).join('.') || el.type] = el.value;
            });
            modal._snapshot = snapshot;
            modal._accepted = false;
        });
        section.addEventListener('shown.bs.modal', e => {
            const modal = e.target;
            if (modal) {
                calcModalPreview(modal);
            }
        });
        section.addEventListener('hide.bs.modal', e => {
            const modal = e.target;
            if (!modal || modal._accepted) { return; }
            const snapshot = modal._snapshot;
            if (!snapshot) { return; }
            const keys = Object.keys(snapshot);
            let i = 0;
            modal.querySelectorAll('input, select').forEach(el => {
                const key = Array.from(el.classList).join('.') || el.type;
                if (keys[i] === key) {
                    el.value = snapshot[key];
                    i++;
                }
            });
        });

        // Recalculate line totals on any value change
        section.addEventListener('input', e => {
            if (e.target.closest('.aiscan-calc')) {
                calcAllLineTotals();
            }
        });
        // Modal: recalculate preview on input (without syncing to row)
        section.addEventListener('input', e => {
            const modal = e.target.closest('.modal');
            if (modal) {
                if (e.target.classList.contains('aiscan-modal-discount-amount')) {
                    syncModalDiscountFields(modal, 'amount');
                } else if (
                    e.target.classList.contains('aiscan-modal-discount')
                    || e.target.classList.contains('aiscan-modal-quantity')
                    || e.target.classList.contains('aiscan-modal-price')
                ) {
                    syncModalDiscountFields(modal, 'percent');
                }
                calcModalPreview(modal);
                return;
            }
        });
        section.addEventListener('change', e => {
            const modal = e.target.closest('.modal');
            if (modal) {
                // Issue #157: al cambiar el impuesto, el recargo pasa a ser el suyo.
                const surcharge = modal.querySelector('.aiscan-modal-recargo');
                if (e.target.classList.contains('aiscan-modal-tax') && surcharge
                    && (window.aiscanCompanySurcharge || parseFloat(surcharge.value) > 0)) {
                    surcharge.value = taxCodeToSurcharge(e.target.value);
                }
                calcModalPreview(modal);
                return;
            }
            if (e.target.matches('[data-field="iva"]') || e.target.matches('[data-field="irpf"]')) {
                calcAllLineTotals();
            }
        });

        section.addEventListener('click', e => {
            const deleteBtn = e.target.closest('.aiscan-delete-line');
            if (deleteBtn) {
                const row = deleteBtn.closest('.aiscan-line-row');
                if (row && document.querySelectorAll('#aiscan-lines-body .aiscan-line-row').length > 1) {
                    row.remove();
                    calcAllLineTotals();
                }
            }
            const addBtn = e.target.closest('#aiscan-add-line-btn');
            if (addBtn) {
                const container = document.getElementById('aiscan-lines-body');
                const newIndex = container.querySelectorAll('.aiscan-line-row').length;
                container.insertAdjacentHTML('beforeend', buildLineRow(
                    {descripcion: '', cantidad: 1, pvpunitario: 0, dtopor: 0, iva: 0, irpf: 0}, newIndex
                ));
                calcAllLineTotals();
                bindLineProductAutocomplete(container.lastElementChild);
            }

            // Modal accept — sync values to row, then close
            const acceptBtn = e.target.closest('.aiscan-modal-accept');
            if (acceptBtn) {
                const modal = acceptBtn.closest('.modal');
                const row = modal?.closest('.aiscan-line-row');
                if (modal && row) {
                    modal._accepted = true;
                    applyModalToRow(modal, row);
                    bootstrap.Modal.getInstance(modal)?.hide();
                }
            }

            // Product search button — open shared modal
            const matchBtn = e.target.closest('.aiscan-product-match-btn');
            if (matchBtn) {
                const row = matchBtn.closest('.aiscan-line-row');
                openProductSearchModal(row);
            }
        });

        return section;
    }

    function bindSupplierSearch() {
        const searchInput = document.getElementById('aiscan-supplier-search');
        const searchBtn = document.getElementById('aiscan-supplier-search-btn');
        const resultsDiv = document.getElementById('aiscan-supplier-results');
        if (!searchInput || !searchBtn || !resultsDiv) {
            return;
        }

        let timer = null;
        const search = createLatestSearch('search-suppliers');
        const doSearch = () => {
            const query = searchInput.value.trim();
            if (query.length < MIN_AUTOCOMPLETE_QUERY_LENGTH) {
                resultsDiv.innerHTML = '';
                return;
            }
            search(query)
                .then(items => {
                    if (items === null) {
                        return;
                    }
                    if (items.length === 0) {
                        resultsDiv.innerHTML = autocompleteNoResultsHtml();
                        return;
                    }
                    resultsDiv.innerHTML = items.map(s => {
                        const itemParty = normalizePartyType(s.party_type || (s.is_creditor ? PARTY_CREDITOR : PARTY_SUPPLIER));
                        const partyLabel = itemParty === PARTY_CREDITOR
                            ? trans('aiscan-party-type-creditor')
                            : trans('aiscan-party-type-supplier');
                        return `<button type="button" class="list-group-item list-group-item-action small py-1"
                            data-id="${escapeAttr(s.id)}"
                            data-name="${escapeAttr(s.name)}"
                            data-taxid="${escapeAttr(s.tax_id || '')}"
                            data-codpago="${escapeAttr(s.codpago || '')}"
                            data-party-type="${escapeAttr(itemParty)}">
                            <strong>${escapeHtml(s.name)}</strong>
                            <span class="text-muted">${escapeHtml(s.tax_id || '')}</span>
                            <span class="badge text-bg-light ms-1">${escapeHtml(partyLabel)}</span>
                        </button>`;
                    }).join('');
                })
                .catch(() => { resultsDiv.innerHTML = ''; });
        };

        searchInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(doSearch, 300); });
        searchBtn.addEventListener('click', doSearch);
        searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });

        resultsDiv.addEventListener('click', e => {
            const item = e.target.closest('[data-id]');
            if (!item) {
                return;
            }
            const nameInput = document.getElementById('supplier_name');
            const taxIdInput = document.getElementById('supplier_tax_id');
            if (nameInput) {
                nameInput.value = item.dataset.name;
            }
            if (taxIdInput) {
                taxIdInput.value = item.dataset.taxid;
            }

            // Update document supplier data and re-render collapsed
            const doc = currentDoc();
            if (doc?.extractedData?.supplier) {
                applySelectedSupplier(doc.extractedData.supplier, {
                    id: item.dataset.id,
                    name: item.dataset.name,
                    tax_id: item.dataset.taxid,
                    codpago: item.dataset.codpago,
                }, 'selected');
                // Keep the import party type selected by the user (page 1 / review),
                // not the historical type of the matched record. On import, that
                // choice updates Proveedor.acreedor when it differs.
                applyPartyTypeToSupplier(doc.extractedData.supplier, resolveDocPartyType(doc));
                // Issue #71: aprender alias solo en elección explícita del usuario.
                rememberSupplierAlias(doc.extractedData.supplier, item.dataset.id);
            }
            // Issue #53: al elegir proveedor a mano, sugerir producto habitual
            applySupplierProductSuggestion(doc, item.dataset.id).then(() => renderReviewPanel(doc));
        });

        const partyTypeSelect = document.getElementById('supplier_party_type');
        if (partyTypeSelect) {
            partyTypeSelect.addEventListener('change', () => {
                const doc = currentDoc();
                if (!doc) {
                    return;
                }
                const partyType = normalizePartyType(partyTypeSelect.value);
                doc._partyType = partyType;
                if (doc.extractedData) {
                    doc.extractedData.supplier = applyPartyTypeToSupplier(
                        doc.extractedData.supplier || {},
                        partyType
                    );
                }
            });
        }

        // Bind ambiguous supplier dropdown selection
        const matchSelect = document.getElementById('supplier_match_select');
        if (matchSelect && matchSelect.options.length > 1) {
            matchSelect.addEventListener('change', () => {
                const opt = matchSelect.selectedOptions[0];
                if (!opt) {
                    return;
                }
                const doc = currentDoc();
                if (doc?.extractedData?.supplier) {
                    const candidate = doc.extractedData.supplier.candidates.find(c => String(c.id) === opt.value);
                    applySelectedSupplier(doc.extractedData.supplier, candidate, 'selected');
                    // Issue #71: desambiguación = elección explícita
                    rememberSupplierAlias(doc.extractedData.supplier, opt.value);
                }
                applySupplierProductSuggestion(doc, opt.value).then(() => renderReviewPanel(doc));
            });
        }

        // Bind inline create supplier button
        const createBtn = document.getElementById('aiscan-create-supplier-btn');
        if (createBtn) {
            createBtn.addEventListener('click', createSupplierInline);
        }
    }

    /**
     * Issue #71: persiste el alias (fingerprint → codproveedor) solo cuando el
     * usuario elige o crea el proveedor a mano. Nunca se llama tras un auto-match.
     */
    async function rememberSupplierAlias(supplier, codproveedor) {
        if (!codproveedor || !supplier) {
            return;
        }
        try {
            await apiFetch('AiScanInvoice?action=remember-supplier-alias', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    codproveedor,
                    tax_id: supplier.tax_id || '',
                    name: supplier.name || '',
                    email: supplier.email || '',
                    iban: supplier.iban || '',
                }),
            });
        } catch (e) {
            // silent — el alias es best-effort
        }
    }

    /**
     * Issue #53: rellena líneas sin producto con el producto habitual del proveedor.
     */
    async function applySupplierProductSuggestion(doc, codproveedor) {
        if (!doc?.extractedData || !codproveedor) {
            return;
        }
        try {
            const response = await apiFetch(
                'AiScanInvoice?' + new URLSearchParams({
                    action: 'suggest-supplier-products',
                    codproveedor,
                })
            );
            const data = await readJsonResponse(response);
            if (!data.found || !data.referencia) {
                return;
            }
            doc.extractedData._product_suggestion = data;
            if (!Array.isArray(doc.extractedData.lines)) {
                return;
            }
            const source = data.source || 'history';
            doc.extractedData.lines = doc.extractedData.lines.map(line => {
                const ref = String(line.referencia || line.sku || '').trim();
                if (ref !== '' && line.referencia_source !== 'history' && line.referencia_source !== 'pinned') {
                    return line;
                }
                return {
                    ...line,
                    referencia: data.referencia,
                    referencia_source: source === 'pinned' ? 'pinned' : 'history',
                };
            });
        } catch (e) {
            // silent
        }
    }

    async function createSupplierInline() {
        const nameEl = document.getElementById('supplier_name');
        const taxIdEl = document.getElementById('supplier_tax_id');
        const emailEl = document.getElementById('supplier_email');
        const phoneEl = document.getElementById('supplier_phone');
        const statusEl = document.getElementById('aiscan-create-supplier-status');
        const btn = document.getElementById('aiscan-create-supplier-btn');

        const name = nameEl?.value?.trim();
        if (!name) {
            if (statusEl) {
                statusEl.className = 'small text-danger';
                statusEl.textContent = trans('aiscan-supplier-name-required');
            }
            return;
        }

        btn.disabled = true;
        if (statusEl) {
            statusEl.className = 'small text-muted';
            statusEl.textContent = '...';
        }

        try {
            const doc = currentDoc();
            const partyType = resolveDocPartyType(doc);
            const response = await apiFetch('AiScanInvoice?action=create-supplier', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    name,
                    tax_id: taxIdEl?.value?.trim() || '',
                    email: emailEl?.value?.trim() || '',
                    phone: phoneEl?.value?.trim() || '',
                    party_type: partyType,
                    is_creditor: isCreditorPartyType(partyType),
                }),
            });
            const data = await readJsonResponse(response);

            // Issue #134: el CIF ya existe; se enlaza ese proveedor en vez de dejar
            // el documento sin proveedor y obligar a buscarlo a mano.
            if (data.existing_supplier && doc?.extractedData?.supplier) {
                const existing = data.existing_supplier;
                applySelectedSupplier(doc.extractedData.supplier, existing, 'selected');
                applyPartyTypeToSupplier(doc.extractedData.supplier, partyType);
                rememberSupplierAlias(doc.extractedData.supplier, existing.id);
                await applySupplierProductSuggestion(doc, existing.id);
                renderReviewPanel(doc);
                const linkedStatusEl = document.getElementById('aiscan-create-supplier-status');
                if (linkedStatusEl) {
                    linkedStatusEl.className = 'small text-warning';
                    linkedStatusEl.textContent = data.error || '';
                }
                return;
            }

            if (data.error) {
                throw new Error(data.error);
            }

            // Update current document's supplier data
            if (doc?.extractedData?.supplier) {
                applySelectedSupplier(doc.extractedData.supplier, data.supplier, 'created');
                applyPartyTypeToSupplier(
                    doc.extractedData.supplier,
                    data.supplier.party_type || partyType
                );
                doc._partyType = normalizePartyType(data.supplier.party_type || partyType);
                // Issue #71: crear proveedor también es elección explícita
                rememberSupplierAlias(doc.extractedData.supplier, data.supplier.id);
            }

            // Re-render to show collapsed matched state
            renderReviewPanel(doc);

            if (statusEl) {
                statusEl.className = 'small text-success';
                statusEl.textContent = trans('aiscan-supplier-created-success');
            }
        } catch (error) {
            if (statusEl) {
                statusEl.className = 'small text-danger';
                statusEl.textContent = error.message || trans('aiscan-supplier-create-error');
            }
        } finally {
            if (btn) {
                btn.disabled = false;
            }
        }
    }

    function persistCurrentFormState() {
        const doc = currentDoc();
        if (!doc || !doc.extractedData) {
            return;
        }
        doc.extractedData = collectFormData(doc.extractedData);
    }

    function collectFormData(baseData) {
        const data = JSON.parse(JSON.stringify(baseData));

        // Only collect from DOM if the review form is rendered
        if (!document.getElementById('aiscan-review')?.children.length) {
            return data;
        }

        data.invoice = data.invoice || {};
        data.supplier = data.supplier || {};

        data.invoice.number = valOr('invoice_number', data.invoice.number);
        data.invoice.issue_date = valOr('invoice_issue_date', data.invoice.issue_date);
        data.invoice.due_date = valOr('invoice_due_date', data.invoice.due_date);
        data.invoice.currency = valOr('invoice_currency', data.invoice.currency);
        data.invoice.subtotal = parseLocaleNumber(val('invoice_subtotal')) || data.invoice.subtotal || 0;
        data.invoice.tax_amount = parseLocaleNumber(val('invoice_tax_amount')) || data.invoice.tax_amount || 0;
        data.invoice.total = parseLocaleNumber(val('invoice_total')) || data.invoice.total || 0;
        const withholdingEl = document.getElementById('invoice_withholding');
        if (withholdingEl) {
            data.invoice.withholding_amount = parseLocaleNumber(withholdingEl.value);
        }
        data.invoice.summary = valOr('invoice_summary', data.invoice.summary);
        const ptEl = document.getElementById('invoice_payment_terms');
        if (ptEl) {
            data.invoice.payment_terms = ptEl.value;
        }
        data.invoice.codpago = valOr('invoice_codpago', data.invoice.codpago);

        data.supplier.name = valOr('supplier_name', data.supplier.name);
        data.supplier.tax_id = valOr('supplier_tax_id', data.supplier.tax_id);
        data.supplier.email = valOr('supplier_email', data.supplier.email);
        data.supplier.phone = valOr('supplier_phone', data.supplier.phone);
        data.supplier.address = valOr('supplier_address', data.supplier.address);

        const partyTypeEl = document.getElementById('supplier_party_type');
        const partyType = normalizePartyType(partyTypeEl ? partyTypeEl.value : resolveDocPartyType({extractedData: data}));
        applyPartyTypeToSupplier(data.supplier, partyType);

        const selectedSupplier = document.getElementById('supplier_match_select');
        if (selectedSupplier) {
            data.supplier.matched_supplier_id = selectedSupplier.value;
            delete data.supplier.create_if_missing;
        }

        const lineRows = document.querySelectorAll('#aiscan-lines-body .aiscan-line-row');
        if (lineRows.length > 0) {
            data.lines = Array.from(lineRows).map(row => {
                const line = {};
                row.querySelectorAll('[data-field]').forEach(input => {
                    line[input.dataset.field] = input.type === 'number' ? parseFloat(input.value || 0) : input.value;
                });
                return line;
            });
        }

        return data;
    }

    function val(id) {
        return document.getElementById(id)?.value || '';
    }

    function valOr(id, fallback) {
        const el = document.getElementById(id);
        return el ? el.value : (fallback || '');
    }

    function markCurrentReady() {
        persistCurrentFormState();
        const doc = currentDoc();
        if (!doc || !doc.extractedData) {
            return;
        }

        const blocking = getBlockingImportErrors(doc.extractedData);
        if (blocking.length > 0) {
            updateMarkReadyButton(doc.extractedData);
            return;
        }

        if (!doc.extractedData.supplier?.matched_supplier_id) {
            const selectedSupplier = document.getElementById('supplier_match_select');
            if (!selectedSupplier) {
                if (!window.confirm(trans('aiscan-create-new-supplier-confirm'))) {
                    return;
                }
                doc.extractedData.supplier.create_if_missing = true;
            }
        }

        doc.status = STATUS.READY;
        doc.reviewDecision = 'approved';
        renderCurrentDocument();

        // Auto-advance to next unreviewed document
        const nextUnreviewed = state.documents.findIndex(
            (d, i) => i !== state.currentIndex && d.reviewDecision === null
                && d.status !== STATUS.FAILED && d.status !== STATUS.PENDING
                && d.status !== STATUS.ANALYZING
        );
        if (nextUnreviewed >= 0) {
            navigateTo(nextUnreviewed);
        }
    }

    function discardCurrentDoc() {
        const doc = currentDoc();
        if (!doc) {
            return;
        }
        doc.status = STATUS.DISCARDED;
        doc.reviewDecision = 'discarded';
        renderCurrentDocument();

        // Auto-advance to next unreviewed document
        const nextUnreviewed = state.documents.findIndex(
            (d, i) => i !== state.currentIndex && d.reviewDecision === null
                && d.status !== STATUS.FAILED && d.status !== STATUS.PENDING
                && d.status !== STATUS.ANALYZING
        );
        if (nextUnreviewed >= 0) {
            navigateTo(nextUnreviewed);
        }
    }

    async function reanalyzeDocs(docs, modeOverride, choice) {
        const importMode = modeOverride || state.importMode;

        for (const doc of docs) {
            const target = choice || modelChoiceForDoc(doc);
            doc.status = STATUS.ANALYZING;
            doc.analyzingChoice = target;
            doc.error = null;
            doc.reviewDecision = null;
            doc._importMode = importMode;
            renderSidebar();
            if (doc.index === state.currentIndex) {
                renderPreview(doc);
                renderReviewPanel(doc);
            }

            try {
                const params = buildAnalyzeParams(doc, {
                    import_mode: importMode,
                    use_history: state.useHistory ? '1' : '0',
                    supplier_id: doc.extractedData?.supplier?.matched_supplier_id || '',
                    provider: target.provider,
                    model: target.model,
                });

                const response = await apiFetch('AiScanInvoice?' + params.toString());
                const data = await readJsonResponse(response);
                applyAnalyzeResponse(doc, data);
            } catch (error) {
                applyManualEntryFallback(doc, {
                    message: error && error.message
                        ? error.message
                        : trans('aiscan-scan-failed-network'),
                    scanFailureCode: 'network_error',
                });
            }

            renderSidebar();
            if (doc.index === state.currentIndex) {
                renderPreview(doc);
                renderReviewPanel(doc);
            }
        }
    }

    async function reanalyzeCurrentDoc(choice) {
        const doc = currentDoc();
        if (!doc || !doc.tmpFile) {
            return;
        }

        const target = choice || modelChoiceForDoc(doc);
        doc.status = STATUS.ANALYZING;
        doc.analyzingChoice = target;
        doc.error = null;
        doc.reviewDecision = null;
        renderCurrentDocument();

        try {
            const params = buildAnalyzeParams(doc, {
                import_mode: state.importMode,
                use_history: state.useHistory ? '1' : '0',
                supplier_id: doc.extractedData?.supplier?.matched_supplier_id || '',
                provider: target.provider,
                model: target.model,
            });

            const response = await apiFetch('AiScanInvoice?' + params.toString());
            const data = await readJsonResponse(response);
            applyAnalyzeResponse(doc, data);
        } catch (error) {
            applyManualEntryFallback(doc, {
                message: error && error.message
                    ? error.message
                    : trans('aiscan-scan-failed-network'),
                scanFailureCode: 'network_error',
            });
        }

        renderCurrentDocument();
    }

    /**
     * Provider/model currently picked in the analysis selector (#89).
     */
    function selectedModelChoice() {
        const select = document.getElementById('aiscan-provider-select');
        const option = select && select.options ? select.options[select.selectedIndex] : null;
        if (option && option.value) {
            return {provider: option.value, model: option.dataset ? (option.dataset.model || '') : ''};
        }
        return {provider: state.defaultProvider, model: state.defaultModel || ''};
    }

    /**
     * Model a document was last analyzed with, so re-analyzing repeats it
     * instead of silently switching model (#89).
     */
    function modelChoiceForDoc(doc) {
        // While (re)analyzing, report the model in use, not the previous one (#106).
        if (doc && doc.status === STATUS.ANALYZING && doc.analyzingChoice) {
            return doc.analyzingChoice;
        }
        const provider = doc && doc.extractedData ? doc.extractedData._provider : null;
        if (provider) {
            return {provider, model: doc.extractedData._model || ''};
        }
        return selectedModelChoice();
    }

    function sameChoice(a, b) {
        return !!a && !!b && a.provider === b.provider && (a.model || '') === (b.model || '');
    }

    function choiceLabel(choice) {
        const model = choice.model || '';
        const known = (state.availableModels || []).find(c => c.provider === choice.provider && c.model === model);
        if (known) {
            return known.label;
        }
        return model ? `${choice.provider} \u2014 ${model}` : String(choice.provider || '');
    }

    function buildAnalyzeParams(doc, extra) {
        const params = new URLSearchParams({
            action: 'analyze',
            tmp_file: doc.tmpFile || '',
            mime_type: doc.mimeType || '',
            ...extra,
        });
        const provider = extra.provider || state.defaultProvider;
        if (provider === 'mock' && state.mockFixture) {
            params.set('mock_fixture', state.mockFixture);
        }
        return params;
    }

    // ── Step 3: Import ─────────────────────────────────────────────────

    function bindImportStep() {
        document.getElementById('aiscan-back-to-review')?.addEventListener('click', () => {
            showStep('review');
            renderCurrentDocument();
        });
        const updateStockCheckbox = document.getElementById('aiscan-update-stock-purchase-data');
        if (updateStockCheckbox) {
            updateStockCheckbox.checked = state.updateStockPurchaseData;
            updateStockCheckbox.addEventListener('change', () => {
                state.updateStockPurchaseData = updateStockCheckbox.checked;
                buildImportSummary();
            });
        }
        document.getElementById('aiscan-import-all-btn')?.addEventListener('click', executeImport);
    }

    /**
     * Only the invoices marked ready when proceeding go to the import step;
     * the rest stay in review and are neither listed nor sent (#119).
     */
    function openImportStep() {
        state.documents.forEach(doc => {
            doc.inImport = doc.status === STATUS.READY;
        });
        showStep('import');
        buildImportSummary();
    }

    function importDocs() {
        return state.documents.filter(doc => doc.inImport);
    }

    function buildImportSummary() {
        const tbody = document.getElementById('aiscan-import-body');
        if (!tbody) {
            return;
        }

        tbody.innerHTML = state.documents.map((doc, i) => ({doc, i})).filter(({doc}) => doc.inImport).map(({doc, i}, row) => {
            const invoice = doc.extractedData?.invoice || {};
            const supplier = doc.extractedData?.supplier || {};
            const info = STATUS_LABELS[doc.status] || STATUS_LABELS.pending;
            const warnings = Array.isArray(doc.importWarnings) ? doc.importWarnings : [];
            const warningBadge = warnings.length > 0
                ? ` <span class="badge text-bg-warning aiscan-warning-badge" role="button" data-warning-index="${i}" title="${escapeAttr(trans('aiscan-import-warnings'))}" style="cursor:pointer"><i class="fa-solid fa-triangle-exclamation me-1"></i>${warnings.length}</span>`
                : '';
            return `
                <tr>
                    <td>${row + 1}</td>
                    <td>${escapeHtml(doc.originalName)}</td>
                    <td>${escapeHtml(supplier.name || '-')}</td>
                    <td>${escapeHtml(invoice.number || '-')}</td>
                    <td>${escapeHtml(invoice.issue_date || '-')}</td>
                    <td>${escapeHtml(invoice.total != null ? fmtNumber(parseFloat(invoice.total) || 0) : '-')}</td>
                    <td>${doc.status === STATUS.FAILED && doc.error
                        ? `<span class="badge ${info.cls}" role="button" data-bs-toggle="tooltip" data-bs-placement="top" title="${escapeAttr(doc.error)}" data-error="${escapeAttr(doc.error)}" style="cursor:pointer"><i class="fa-solid ${info.icon} me-1"></i>${escapeHtml(trans('aiscan-status-' + doc.status))}</span>`
                        : `<span class="badge ${info.cls}"><i class="fa-solid ${info.icon} me-1"></i>${escapeHtml(trans('aiscan-status-' + doc.status))}</span>`
                    }${warningBadge}</td>
                    <td>${doc.status !== STATUS.DISCARDED && doc.status !== STATUS.FAILED && doc.status !== STATUS.IMPORTED ? `<button class="btn btn-sm btn-outline-danger aiscan-toggle-discard" data-index="${i}"><i class="fa-solid fa-ban"></i></button>` : ''}${doc.status === STATUS.IMPORTED && doc.invoiceId ? `<a href="EditFacturaProveedor?code=${encodeURIComponent(doc.invoiceId)}" class="btn btn-sm btn-outline-primary"><i class="fa-solid fa-eye"></i></a>` : ''}</td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.aiscan-toggle-discard').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.dataset.index);
                const doc = state.documents[idx];
                if (doc) {
                    doc.status = doc.status === STATUS.DISCARDED ? STATUS.READY : STATUS.DISCARDED;
                    buildImportSummary();
                }
            });
        });

        tbody.querySelectorAll('[data-error]').forEach(el => {
            new bootstrap.Tooltip(el);
            el.addEventListener('click', () => {
                showErrorModal(el.dataset.error);
            });
        });

        tbody.querySelectorAll('[data-warning-index]').forEach(el => {
            el.addEventListener('click', () => {
                const doc = state.documents[parseInt(el.dataset.warningIndex, 10)];
                showWarningModal(doc?.importWarnings || []);
            });
        });

        const countEl = document.getElementById('aiscan-import-count');
        if (countEl) {
            const docs = importDocs();
            const importable = docs.filter(d => d.status === STATUS.READY).length;
            countEl.textContent = trans('aiscan-import-count', {'%count%': String(importable), '%total%': String(docs.length)});
        }

        const optionSummaryEl = document.getElementById('aiscan-import-option-summary');
        if (optionSummaryEl) {
            optionSummaryEl.textContent = trans('aiscan-import-option-stock-summary', {
                '%status%': state.updateStockPurchaseData
                    ? trans('aiscan-stock-update-enabled')
                    : trans('aiscan-stock-update-disabled'),
            });
        }
    }

    function showErrorModal(errorText) {
        let modal = document.getElementById('aiscan-error-modal');
        if (!modal) {
            document.body.insertAdjacentHTML('beforeend', `
                <div class="modal fade" id="aiscan-error-modal" tabindex="-1">
                    <div class="modal-dialog modal-dialog-centered">
                        <div class="modal-content">
                            <div class="modal-header py-2">
                                <h6 class="modal-title"><i class="fa-solid fa-circle-exclamation text-danger me-1"></i>Error</h6>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body" id="aiscan-error-modal-body"></div>
                            <div class="modal-footer py-1">
                                <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${escapeHtml(trans('close'))}</button>
                            </div>
                        </div>
                    </div>
                </div>`);
            modal = document.getElementById('aiscan-error-modal');
        }
        document.getElementById('aiscan-error-modal-body').textContent = errorText;
        new bootstrap.Modal(modal).show();
    }

    function showWarningModal(warnings) {
        if (!Array.isArray(warnings) || warnings.length === 0) {
            return;
        }

        let modal = document.getElementById('aiscan-warning-modal');
        if (!modal) {
            document.body.insertAdjacentHTML('beforeend', `
                <div class="modal fade" id="aiscan-warning-modal" tabindex="-1">
                    <div class="modal-dialog modal-dialog-centered">
                        <div class="modal-content">
                            <div class="modal-header py-2">
                                <h6 class="modal-title"><i class="fa-solid fa-triangle-exclamation text-warning me-1"></i>${escapeHtml(trans('aiscan-import-warnings'))}</h6>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body" id="aiscan-warning-modal-body"></div>
                            <div class="modal-footer py-1">
                                <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${escapeHtml(trans('close'))}</button>
                            </div>
                        </div>
                    </div>
                </div>`);
            modal = document.getElementById('aiscan-warning-modal');
        }

        document.getElementById('aiscan-warning-modal-body').innerHTML = `<ul class="mb-0">${warnings.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
        new bootstrap.Modal(modal).show();
    }

    async function executeImport() {
        const importBtn = document.getElementById('aiscan-import-all-btn');
        importBtn.disabled = true;
        importBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin me-1"></i>${escapeHtml(trans('aiscan-importing'))}`;

        const docs = importDocs();

        // Last-chance client gate (#78): demote READY docs missing vital fields.
        docs.forEach(doc => {
            revokeReadyIfBlocked(doc, doc.extractedData);
        });

        const documents = docs.map(doc => {
            const extracted = doc.extractedData ? JSON.parse(JSON.stringify(doc.extractedData)) : null;
            if (extracted && extracted.invoice && !extracted.invoice.codpago) {
                extracted.invoice.codpago = resolvePaymentMethod(doc);
            }
            if (extracted) {
                extracted.supplier = applyPartyTypeToSupplier(
                    extracted.supplier || {},
                    resolveDocPartyType(doc)
                );
            }
            // Only send READY (or discarded/failed) statuses; demoted docs stay needs_review.
            return {
                status: doc.status,
                extracted_data: extracted,
                tmp_file: doc.tmpFile,
                mime_type: doc.mimeType,
                original_name: doc.originalName,
                import_mode: doc._importMode || state.importMode,
                update_stock_purchase_data: state.updateStockPurchaseData,
            };
        });

        try {
            const response = await apiFetch('AiScanInvoice?action=import-batch', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    documents,
                    import_mode: state.importMode,
                    provider: state.defaultProvider,
                    update_stock_purchase_data: state.updateStockPurchaseData,
                }),
            });
            const data = await readJsonResponse(response);

            if (!data.success) {
                throw new Error(data.error || 'Import failed');
            }

            (data.results || []).forEach(result => {
                const doc = docs[result.index];
                if (!doc) {
                    return;
                }
                if (result.status === 'imported') {
                    doc.status = STATUS.IMPORTED;
                    doc.invoiceId = result.invoice_id;
                    doc.importWarnings = result.warnings || [];
                } else if (result.status === 'error') {
                    doc.status = STATUS.FAILED;
                    doc.error = result.error;
                    doc.importWarnings = result.warnings || [];
                } else if (result.status === 'skipped') {
                    doc.status = STATUS.DISCARDED;
                    doc.importWarnings = result.warnings || [];
                }
            });

            buildImportSummary();
            showImportResults(data.results || [], data.batch_id || null);
        } catch (error) {
            alert(error.message);
        } finally {
            importBtn.disabled = false;
            importBtn.innerHTML = `<i class="fa-solid fa-file-import me-1"></i>${escapeHtml(trans('aiscan-import-all'))}`;
        }
    }

    function showImportResults(results, batchId) {
        const imported = results.filter(r => r.status === 'imported');
        const importBtn = document.getElementById('aiscan-import-all-btn');
        const backBtn = document.getElementById('aiscan-back-to-review');
        const countEl = document.getElementById('aiscan-import-count');
        const footer = importBtn?.closest('.card-footer');

        if (imported.length > 0) {
            importBtn.classList.add('d-none');
            if (backBtn) {
                backBtn.classList.add('d-none');
            }
            if (countEl) {
                countEl.classList.add('d-none');
            }

            if (footer) {
                const wrapper = document.createElement('div');
                wrapper.className = 'd-flex align-items-center justify-content-end gap-2 w-100';

                const summary = document.createElement('span');
                summary.className = 'text-success fw-semibold';
                summary.innerHTML = `<i class="fa-solid fa-check-circle me-1"></i>${escapeHtml(trans('aiscan-import-complete'))} (${imported.length})`;
                wrapper.appendChild(summary);

                const link = document.createElement('a');
                if (imported.length === 1) {
                    link.href = 'EditFacturaProveedor?code=' + encodeURIComponent(imported[0].invoice_id);
                } else {
                    link.href = 'ListFacturaProveedor';
                }
                link.className = 'btn btn-primary';
                link.innerHTML = `<i class="fa-solid fa-eye me-1"></i>${escapeHtml(trans('aiscan-view-invoice'))}`;
                wrapper.appendChild(link);

                if (batchId) {
                    const histLink = document.createElement('a');
                    histLink.href = 'EditAiScanImportBatch?code=' + encodeURIComponent(batchId);
                    histLink.className = 'btn btn-outline-info';
                    histLink.innerHTML = `<i class="fa-solid fa-clock-rotate-left me-1"></i>${escapeHtml(trans('aiscan-import-history'))}`;
                    wrapper.appendChild(histLink);
                }

                footer.innerHTML = '';
                footer.appendChild(wrapper);
            }
        }
    }

    // ── UI Navigation ──────────────────────────────────────────────────

    function showStep(step) {
        document.getElementById('aiscan-step-upload').classList.toggle('d-none', step !== 'upload');
        document.getElementById('aiscan-step-review').classList.toggle('d-none', step !== 'review');
        document.getElementById('aiscan-step-import').classList.toggle('d-none', step !== 'import');
    }

    function buildProviderSelect() {
        const select = document.getElementById('aiscan-provider-select');
        if (!select) {
            return;
        }
        select.innerHTML = '';
        (state.availableModels || []).forEach(choice => {
            const opt = document.createElement('option');
            opt.value = choice.provider;
            opt.dataset.model = choice.model || '';
            opt.textContent = choice.label || choiceLabel(choice);
            if (sameChoice(choice, {provider: state.defaultProvider, model: state.defaultModel})) {
                opt.selected = true;
            }
            select.appendChild(opt);
        });
    }

    /**
     * Re-analyze split button: the main button repeats the document's model,
     * the dropdown re-runs it with any other configured model (#89).
     */
    function bindReanalyzeMenu() {
        const menu = document.getElementById('aiscan-reanalyze-menu');
        if (!menu) {
            return;
        }
        menu.addEventListener('click', (e) => {
            const item = e.target.closest('[data-provider]');
            if (!item) {
                return;
            }
            e.preventDefault();
            reanalyzeCurrentDoc({provider: item.dataset.provider, model: item.dataset.model || ''});
        });
    }

    function renderReanalyzeMenu(doc) {
        const menu = document.getElementById('aiscan-reanalyze-menu');
        if (!menu) {
            return;
        }
        // Avoid launching a second analysis while one is running (#120).
        const analyzing = !!doc && doc.status === STATUS.ANALYZING;
        ['aiscan-reanalyze-btn', 'aiscan-reanalyze-menu-btn'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.disabled = analyzing;
            }
        });
        const current = modelChoiceForDoc(doc);
        const configured = state.configuredDefault;
        const items = (state.availableModels || []).map(choice => {
            const isCurrent = sameChoice(choice, current);
            const check = isCurrent
                ? '<i class="fa-solid fa-check text-primary me-2"></i>'
                : '<span class="d-inline-block me-2" style="width:1em"></span>';
            const badge = configured && sameChoice(choice, configured)
                ? ` <span class="badge text-bg-secondary ms-2">${escapeHtml(trans('aiscan-default-model'))}</span>`
                : '';
            return `<li><button type="button" class="dropdown-item" data-provider="${escapeAttr(choice.provider)}" data-model="${escapeAttr(choice.model || '')}">${check}${escapeHtml(choice.label || choiceLabel(choice))}${badge}</button></li>`;
        });

        const toggle = document.getElementById('aiscan-reanalyze-menu-btn');
        if (toggle) {
            toggle.classList.toggle('d-none', items.length < 2);
        }
        if (items.length < 2) {
            menu.innerHTML = '';
            return;
        }

        menu.innerHTML = `<li><h6 class="dropdown-header">${escapeHtml(trans('aiscan-reanalyze-with'))}</h6></li>`
            + items.join('')
            + '<li><hr class="dropdown-divider"></li>'
            + `<li><span class="dropdown-item-text small text-muted">${escapeHtml(trans('aiscan-reanalyze-keeps-mode'))}</span></li>`;
    }

    // ── Split handle ───────────────────────────────────────────────────

    function bindSplitHandle() {
        // Preview / form split handle
        const handle = document.getElementById('aiscan-split-handle');
        const split = document.getElementById('aiscan-split');
        const left = document.getElementById('aiscan-split-left');
        if (handle && split && left) {
            bindResizeHandle(handle, split, left, () => {
                const rect = split.getBoundingClientRect();
                return (offset) => {
                    const pct = Math.min(Math.max((offset / rect.width) * 100, 25), 75);
                    left.style.flexBasis = pct + '%';
                };
            });
        }

        // Sidebar resize handle
        const sidebarHandle = document.getElementById('aiscan-sidebar-handle');
        const layout = document.getElementById('aiscan-review-layout');
        const sidebar = document.getElementById('aiscan-sidebar');
        if (sidebarHandle && layout && sidebar) {
            bindResizeHandle(sidebarHandle, layout, sidebar, () => {
                const rect = layout.getBoundingClientRect();
                return (offset) => {
                    const px = Math.min(Math.max(offset, 200), rect.width * 0.5);
                    sidebar.style.flexBasis = px + 'px';
                };
            });
        }
    }

    function bindResizeHandle(handle, container, target, makeResizer) {
        let dragging = false;
        let resizer = null;

        handle.addEventListener('mousedown', e => {
            e.preventDefault();
            dragging = true;
            resizer = makeResizer();
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
            container.classList.add('aiscan-split-dragging');
        });

        document.addEventListener('mousemove', e => {
            if (!dragging) {
                return;
            }
            const rect = container.getBoundingClientRect();
            const offset = e.clientX - rect.left;
            resizer(offset);
        });

        document.addEventListener('mouseup', () => {
            if (dragging) {
                dragging = false;
                resizer = null;
                document.body.style.cursor = '';
                document.body.style.userSelect = '';
                container.classList.remove('aiscan-split-dragging');
            }
        });
    }

    if (typeof globalThis !== 'undefined' && globalThis.__AISCAN_TEST__) {
        globalThis.__aiscanWorkflowTestHooks = {
            applyAnalyzeResponse,
            applyUploadedFileMeta,
            applyManualEntryFallback,
            applyRemoveSelectedFile,
            applySelectedFiles,
            buildSelectedFileListHtml,
            isUploadQueueLocked,
            mergeSelectedFiles,
            removeSelectedFile,
            setUploadQueueLocked,
            applyPartyTypeToSupplier,
            applyPinnedProductToLines,
            applySelectionRange,
            buildConfidenceBadge,
            buildPdfPreviewHtml,
            canInlinePdf,
            choiceLabel,
            modelChoiceForDoc,
            nextRotation,
            sameChoice,
            applySelectedSupplier,
            buildAnalyzeParams,
            buildProductOptionsHtml,
            checkInBatchDuplicate,
            checkTotalMismatch,
            createLatestSearch,
            escapeAttr,
            escapeHtml,
            formatDiscountValue,
            highlightAutocompleteOption,
            taxCodeToRate,
            taxCodeToSurcharge,
            initialLineSurcharge,
            lineAmounts,
            trans,
            parseLocaleNumber,
            readJsonResponse,
            resolveReviewRefresh,
            withFormToken,
            renderReanalyzeMenu,
            selectedModelChoice,
            buildEmptyExtractedData,
            buildPaymentMethodSelect,
            buildTaxExceptionSelect,
            buildProductMatchBadge,
            buildTotalLines,
            calcAllLineTotals,
            canMarkDocReady,
            checkTotalMismatch,
            revokeReadyIfBlocked,
            collectFormData,
            confidenceBadgeClass,
            discountAmountFromPercent,
            discountPercentFromAmount,
            finalizeAnalyzedDoc,
            getBlockingImportErrors,
            getValidationWarnings,
            handleMultiInvoiceResponse,
            buildImportSummary,
            openImportStep,
            isCreditorPartyType,
            normalizePartyType,
            openAllAsManualEntry,
            previewAsPdf,
            PARTY_CREDITOR,
            PARTY_SUPPLIER,
            renderReviewPanel,
            resolveAutocompleteKeyAction,
            resolveDocPartyType,
            resolveFieldConfidence,
            renderSidebar,
            sanitizeExtractedConfidence,
            STATUS,
            updateMarkReadyButton,
            state,
        };
    }
})();
