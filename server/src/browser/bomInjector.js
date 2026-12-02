import { log } from '../events/eventBus.js';
import { getExcludedMaterialsList } from '../database/db.js';
import { dismissOkPopup, ensureLastPendingQtyIntact, typeQtyValue } from './popupHelpers.js';
import { convertQtyBetweenUnits, evaluateBomCostSpike, readBomCostTotal } from './uomAndCostGuard.js';

function checkAbort(signal) {
  if (signal?.aborted) {
    const err = new Error('Injeksi BOM dihentikan oleh pengguna.');
    err.name = 'AbortError';
    throw err;
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Injeksi BOM dihentikan.');
      err.name = 'AbortError';
      return reject(err);
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      const err = new Error('Injeksi BOM dihentikan.');
      err.name = 'AbortError';
      reject(err);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Normalisasi nama bahan untuk perbandingan PERSIS (hanya rapikan spasi & huruf besar,
 * TIDAK membuang kata atau mencocokkan sebagian kata).
 */
function cleanExactProductName(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Ekstrak daftar nama/alias yang valid secara ketat dari satu entri bahan.
 * Mendukung alternatif eksplisit dengan "/" di JSON/ESB (contoh: "PARSLEY CHOP / DRY PARSLEY"
 * atau "RBC / CHICKEN KARAAGE / CHICKEN FILLET"), kecuali pecahan angka ("1/2") atau teks dalam kurung.
 */
function extractExactAliases(rawName) {
  const full = cleanExactProductName(rawName);
  if (!full) return [];

  const aliases = new Set([full]);

  if (full.includes('/') && !/\(.*\/.*\)/.test(full) && !/\d\s*\/\s*\d/.test(full)) {
    const parts = full
      .split('/')
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    for (const p of parts) {
      aliases.add(p);
      const withoutAt = p.replace(/\s*@\s*\d+.*$/, '').trim();
      if (withoutAt) aliases.add(withoutAt);
    }
  } else {
    const withoutAt = full.replace(/\s*@\s*\d+.*$/, '').trim();
    if (withoutAt) aliases.add(withoutAt);
  }

  return Array.from(aliases);
}

/**
 * Pencocokan Bahan KETAT (Strict Exact Match):
 * - "TOAST" vs "PAPER TOAST" => FALSE (DITOLAK!)
 * - "SAMBAL MATAH" vs "TUNA SAMBAL MATAH - PASTRY" => FALSE (DITOLAK!)
 * - "SAMBAL" vs "BASED SAMBAL TERASI" => FALSE (DITOLAK!)
 * - "LADA PUTIH" vs "AGAR-AGAR" => FALSE (DITOLAK!)
 * - "BAWANG MERAH" vs "BAWANG MERAH GORENG" => FALSE (DITOLAK!)
 * - "PARSLEY CHOP / DRY PARSLEY" vs "DRY PARSLEY" => TRUE
 * - "RBC / CHICKEN KARAAGE" vs "RBC / CHICKEN KARAAGE / CHICKEN FILLET" => TRUE
 */
export function isStrictMaterialMatch(name1, name2) {
  const aliases1 = extractExactAliases(name1);
  const aliases2 = extractExactAliases(name2);
  if (aliases1.length === 0 || aliases2.length === 0) return false;

  const set2 = new Set(aliases2);
  for (const a1 of aliases1) {
    if (set2.has(a1)) return true;
  }
  return false;
}

/**
 * Bersihkan semua popup/modal/overlay ESB yang nyangkut HANYA JIKA memang ada modal yang sedang terbuka.
 * JANGAN pernah menekan Escape saat tidak ada modal karena Escape akan menghapus nilai input Qty yang sedang fokus!
 */
export async function closeModalCleanly(page) {
  const hasOpenOverlay = await page
    .evaluate(() => {
      window.onbeforeunload = null;
      return Boolean(
        document.querySelector(
          '.modal.in, .modal.show, .modal-backdrop, .swal2-container, .sweet-overlay, .bootbox'
        )
      );
    })
    .catch(() => false);

  if (!hasOpenOverlay) return;

  await page.evaluate(() => {
    try {
      // Blur elemen input terlebih dahulu agar tidak ter-reset
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }

      const dismissSelectors = [
        '.swal2-confirm',
        '.swal2-close',
        '.sweet-alert button.confirm',
        '.bootbox .btn-primary',
        '.bootbox-close-button',
        '.bootstrap-dialog .btn-default',
        '.bootstrap-dialog .close',
        '#ModalDialogContainer button[data-dismiss="modal"]',
        '#ModalDialog button[data-dismiss="modal"]',
        '.modal.in button[data-dismiss="modal"]',
        '.modal.in .close',
      ];
      for (const sel of dismissSelectors) {
        document.querySelectorAll(sel).forEach((btn) => {
          try {
            if (btn.offsetParent !== null) btn.click();
          } catch {}
        });
      }

      const modals = document.querySelectorAll('#ModalDialogContainer, #ModalDialog, .modal.in, .modal.show, .bootbox');
      modals.forEach((m) => {
        try {
          if (window.$) window.$(m).modal('hide');
          m.classList.remove('in', 'show');
          m.setAttribute('aria-hidden', 'true');
          m.style.display = '';
        } catch {}
      });

      document.querySelectorAll('.modal-backdrop, .sweet-overlay, .swal2-container').forEach((b) => b.remove());
      document.body.classList.remove('modal-open', 'stop-scrolling', 'swal2-shown');
      document.body.style.paddingRight = '';
      document.body.style.overflow = '';
    } catch {}
  }).catch(() => null);
}

/**
 * Pastikan container modal tidak terkunci style display:none atau sisa modal lama sebelum tombol browse diklik
 */
async function ensureModalReadyToOpen(page) {
  await page.evaluate(() => {
    window.onbeforeunload = null;
    const modals = document.querySelectorAll('#ModalDialogContainer, #ModalDialog');
    modals.forEach((m) => {
      if (m.classList.contains('in') || m.classList.contains('show')) {
        try {
          if (window.$) window.$(m).modal('hide');
        } catch {}
        m.classList.remove('in', 'show');
      }
      if (m.style.display === 'none') {
        m.style.display = '';
      }
    });
    document.querySelectorAll('.modal-backdrop').forEach((b) => b.remove());
    document.body.classList.remove('modal-open');
  }).catch(() => null);
}

/**
 * Buka popup pencarian bahan dengan auto-retry (maks 3x) untuk antisipasi web ESB ngelag / klik tidak merespons
 */
async function openBrowseModalWithRetry(page, triggerBrowseClickFn, signal, maxAttempts = 3) {
  const searchBoxSelector = '#ModalDialogBody input#msproductdetail-productname, input#msproductdetail-productname';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    checkAbort(signal);
    await ensureModalReadyToOpen(page);

    const clicked = await triggerBrowseClickFn(attempt);
    if (!clicked) {
      await sleep(700, signal);
      continue;
    }

    try {
      const searchBox = page.locator(searchBoxSelector).first();
      await searchBox.waitFor({ state: 'visible', timeout: 5500 });
      return searchBox;
    } catch {
      log(
        'WARNING',
        'inject_popup_retry',
        `[ANTI-LAG POPUP ${attempt}/${maxAttempts}] Popup pencarian ESB belum muncul / ngelag, membersihkan overlay & mencoba klik ulang...`
      );
      await closeModalCleanly(page);
      await sleep(1000, signal);
    }
  }

  throw new Error('Popup pencarian produk ESB gagal terbuka setelah 3x percobaan (website ESB sedang ngelag/tidak merespons).');
}

/**
 * Cari dan pilih bahan secara ketat di dalam popup dengan retry otomatis (2x percobaan)
 * agar bahan yang sebenarnya ADA di ESB tidak terlewat karena tabel popup lambat / AJAX gagal muat.
 */
async function searchAndSelectStrictWithRetry(page, triggerBrowseClickFn, keyword, exactAliases, targetUnit, signal) {
  const searchBoxSelector = '#ModalDialogBody input#msproductdetail-productname, input#msproductdetail-productname';
  let lastResult = null;
  const samples = [];

  for (let attempt = 1; attempt <= 2; attempt++) {
    checkAbort(signal);

    let searchBox = page.locator(searchBoxSelector).first();
    const isVisible = await searchBox.isVisible().catch(() => false);

    // Jika pada percobaan ke-2 popup tertutup/error/tabel rusak, buka ulang popup dari awal
    if (!isVisible || (attempt === 2 && lastResult?.tableBroken)) {
      await closeModalCleanly(page);
      await sleep(600, signal);
      searchBox = await openBrowseModalWithRetry(page, triggerBrowseClickFn, signal, 3);
    }

    if (attempt === 2) {
      log('INFO', 'inject_search_item_retry', `[CARI ULANG] Memastikan ulang pencarian "${keyword}" di popup ESB agar tidak terlewat karena lag...`);
    }

    await searchBox.click().catch(() => null);
    await searchBox.fill('');
    await sleep(250, signal);

    if (attempt === 1) {
      await searchBox.fill(keyword);
    } else {
      // Pada percobaan ke-2 ketik per karakter agar event keyup/change Yii2 pasti ter-trigger
      await searchBox.type(keyword, { delay: 30 });
    }

    await page.evaluate(() => {
      const inp = document.querySelector('#ModalDialogBody input#msproductdetail-productname, input#msproductdetail-productname');
      if (inp) {
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }).catch(() => null);
    await page.keyboard.press('Enter');

    await waitForModalSearchSettled(page, keyword, exactAliases, signal);

    const res = await selectStrictItemFromModal(page, exactAliases, targetUnit);
    if (res.success) {
      return { ...res, collectedSamples: samples };
    }

    if (Array.isArray(res.sampleFound)) {
      for (const s of res.sampleFound) {
        if (samples.length < 4 && !samples.includes(s)) samples.push(s);
      }
    }

    const isTableMissing = String(res.reason || '').includes('Tabel produk di modal tidak ditemukan');
    lastResult = { ...res, tableBroken: isTableMissing };

    // Jeda singkat sebelum coba cari sekali lagi
    if (attempt === 1) {
      await sleep(600, signal);
    }
  }

  return {
    ...(lastResult || { success: false, reason: 'Tidak ditemukan di ESB' }),
    collectedSamples: samples,
  };
}

/**
 * Tunggu filter AJAX GridView di dalam modal produk selesai memproses kata kunci pencarian
 */
async function waitForModalSearchSettled(page, searchKeyword, allowedExactNames, signal) {
  await sleep(900, signal);
  checkAbort(signal);

  // Tunggu indikator loading GridView hilang dan tabel selesai merender ulang
  await page.waitForFunction(
    ({ keyword, exactList }) => {
      const container = document.querySelector('#tblBrowseProduct, #tblBrowseProduct-container, #ModalDialogBody');
      if (!container) return false;
      if (container.classList.contains('grid-view-loading') || container.querySelector('.grid-view-loading')) {
        return false;
      }

      const input = document.querySelector('#ModalDialogBody input#msproductdetail-productname, input#msproductdetail-productname');
      if (input && input.value.trim().toUpperCase() !== keyword.trim().toUpperCase()) {
        return false;
      }

      const emptyEl = container.querySelector('.empty');
      if (emptyEl) return true;

      const rows = Array.from(container.querySelectorAll('table tbody tr'));
      if (rows.length === 0) return false;

      const rowText = (rows[0].innerText || '').toLowerCase();
      if (rowText.includes('no results') || rowText.includes('tidak ada data') || rowText.includes('tidak ditemukan')) {
        return true;
      }

      // Cek apakah sudah ada baris yang cocok persis
      for (const r of rows) {
        const link = r.querySelector('a.ModalDialogSelect, a[data-return-productname]');
        if (!link) continue;
        const pName = (link.getAttribute('data-return-productname') || '').toUpperCase().replace(/\s+/g, ' ').trim();
        if (exactList.includes(pName)) return true;
      }

      // Jika semua baris mengandung kata pencarian di teksnya, berarti filter AJAX memang sudah selesai (walau bukan exact match)
      const kwUpper = keyword.trim().toUpperCase();
      const anyContainsKeyword = rows.some((r) => {
        const link = r.querySelector('a.ModalDialogSelect, a[data-return-productname]');
        const pName = (link ? link.getAttribute('data-return-productname') || '' : r.innerText || '').toUpperCase();
        return pName.includes(kwUpper);
      });
      return anyContainsKeyword;
    },
    { keyword: searchKeyword, exactList: allowedExactNames },
    { timeout: 6500 }
  ).catch(() => null);

  // Tambahan jeda stabilisasi singkat apabila AJAX baru saja selesai
  await sleep(500, signal);
  checkAbort(signal);

  // Pastikan sekali lagi tidak sedang loading
  await page.waitForFunction(() => {
    const container = document.querySelector('#tblBrowseProduct, #tblBrowseProduct-container, #ModalDialogBody');
    return container && !container.classList.contains('grid-view-loading') && !container.querySelector('.grid-view-loading');
  }, null, { timeout: 4000 }).catch(() => null);
}

/**
 * Pilih bahan di modal HANYA JIKA nama produk SAMA PERSIS dengan salah satu allowedExactNames.
 * TIDAK PERNAH fallback ke baris pertama jika nama tidak sama persis!
 */
async function selectStrictItemFromModal(page, allowedExactNames, targetUnit) {
  return await page.evaluate(({ exactNames, preferredUnit }) => {
    const table = document.querySelector('#tblBrowseProduct table, #tblBrowseProduct-container table, #ModalDialogBody table');
    if (!table) {
      return { success: false, reason: 'Tabel produk di modal tidak ditemukan', sampleFound: [] };
    }

    const rows = Array.from(table.querySelectorAll('tbody tr'));
    if (rows.length === 0) {
      return { success: false, reason: 'Hasil pencarian kosong di ESB', sampleFound: [] };
    }

    const firstRowTxt = (rows[0].innerText || '').toLowerCase();
    if (rows[0].querySelector('.empty') || firstRowTxt.includes('no results') || firstRowTxt.includes('tidak ada data') || firstRowTxt.includes('tidak ditemukan')) {
      return { success: false, reason: 'Bahan tidak ditemukan di master ESB (No results)', sampleFound: [] };
    }

    const exactSet = new Set(exactNames.map((n) => n.toUpperCase().replace(/\s+/g, ' ').trim()));
    const BASE_UNITS = new Set(['GR', 'GRAM', 'ML', 'PCS', 'PORSI', 'PINCH', 'LEMBAR', 'BUTIR', 'SLICE']);
    const prefUnitUpper = String(preferredUnit || '').toUpperCase().trim();

    let bestMatchLink = null;
    let highestUnitScore = -9999;
    const nonMatchingNames = [];

    for (const row of rows) {
      const selectLink = row.querySelector('a.ModalDialogSelect, a[data-return-productname], a:has(.glyphicon-ok)');
      if (!selectLink) continue;

      const actualLink = selectLink.closest('a') || selectLink;
      const rawProdName = actualLink.getAttribute('data-return-productname') || '';
      const cleanProdName = rawProdName.toUpperCase().replace(/\s+/g, ' ').trim();
      const returnUomName = (actualLink.getAttribute('data-return-uomname') || '').toUpperCase().replace(/\s+/g, ' ').trim();
      const returnCategory = (actualLink.getAttribute('data-return-categoryname') || '').toUpperCase().trim();
      const returnSubCategory = (actualLink.getAttribute('data-return-subcategoryname') || '').toUpperCase().trim();

      if (!cleanProdName) continue;

      // GATE UTAMA: WAJIB SAMA PERSIS! (Cek juga alias "/" pada nama di ESB bila ada)
      let isExactNameMatch = exactSet.has(cleanProdName);
      if (!isExactNameMatch && cleanProdName.includes('/') && !/\d\s*\/\s*\d/.test(cleanProdName)) {
        const esbParts = cleanProdName.split('/').map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
        isExactNameMatch = esbParts.some((ep) => exactSet.has(ep));
      }

      if (!isExactNameMatch) {
        if (nonMatchingNames.length < 4 && !nonMatchingNames.includes(rawProdName.trim())) {
          nonMatchingNames.push(`${rawProdName.trim()} (${returnUomName || '-'})`);
        }
        continue;
      }

      // Jika NAMA SUDAH SAMA PERSIS, pilih satuan yang paling kompatibel dengan satuan HPP JSON
      let unitScore = 100;
      const isBulkWarehouseUom =
        returnUomName.includes('CART') ||
        returnUomName.includes('JIRIGEN') ||
        returnUomName.includes('PAIL') ||
        returnUomName.includes('DRG') ||
        returnUomName.includes('SLOP') ||
        returnUomName.includes('BOX') ||
        returnUomName.includes('KRAT') ||
        returnUomName.includes('PACK');

      if (isBulkWarehouseUom) {
        unitScore -= 90;
      }

      const prefIsMetric = ['GR', 'GRAM', 'KG', 'ML', 'L', 'LTR'].includes(prefUnitUpper);
      const esbIsMetric = ['GR', 'GRAM', 'KG', 'ML', 'L', 'LTR'].includes(returnUomName);
      const hasMatchingAtUnit =
        prefUnitUpper &&
        returnUomName.includes('@') &&
        (returnUomName.includes(prefUnitUpper) || (prefUnitUpper === 'GR' && returnUomName.includes('GRAM')));

      if (prefUnitUpper && returnUomName === prefUnitUpper) {
        unitScore += 80;
      } else if (
        (prefUnitUpper === 'GR' && returnUomName === 'GRAM') ||
        (prefUnitUpper === 'GRAM' && returnUomName === 'GR')
      ) {
        unitScore += 75;
      } else if (hasMatchingAtUnit && !isBulkWarehouseUom) {
        // Contoh: HPP 30 GR dan di ESB ada "PORSI @30 GR" -> bisa dikonversi tepat!
        unitScore += 55;
      } else if (prefIsMetric && esbIsMetric) {
        unitScore += 45;
      } else if (!prefIsMetric && !esbIsMetric && BASE_UNITS.has(returnUomName)) {
        unitScore += 35;
      } else if (returnUomName.includes('@')) {
        unitScore -= 40;
      } else if (prefIsMetric !== esbIsMetric) {
        // Penalti bila HPP gram/ml tapi opsi ESB ini PCS/PORSI tanpa @ (agar mendahulukan opsi GR bila ada)
        unitScore -= 35;
      }

      if (returnSubCategory === 'PASAR' || returnCategory === 'PASAR') {
        unitScore += 5;
      }

      if (unitScore > highestUnitScore) {
        highestUnitScore = unitScore;
        bestMatchLink = actualLink;
      }
    }

    if (!bestMatchLink) {
      return {
        success: false,
        reason: 'Tidak ada nama item yang cocok persis di ESB',
        sampleFound: nonMatchingNames,
      };
    }

    const chosenProd = (bestMatchLink.getAttribute('data-return-productname') || '').trim();
    const chosenUom = (bestMatchLink.getAttribute('data-return-uomname') || '').trim();
    bestMatchLink.click();

    return {
      success: true,
      chosenProduct: chosenProd,
      chosenUom,
      chosenLabel: `${chosenProd} (${chosenUom})`,
    };
  }, { exactNames: allowedExactNames, preferredUnit: targetUnit });
}

/**
 * Scan seluruh baris bahan yang sudah terdaftar di form edit BOM (tr[id] yang sudah tersimpan),
 * termasuk rowId, nilai Qty, dan Satuannya untuk proses recheck & anti-double input.
 */
export async function getExistingBomItemsFromPage(page) {
  return await page.evaluate(() => {
    const rows = document.querySelectorAll('tr[id]');
    const items = [];
    rows.forEach((tr) => {
      // Abaikan baris yang sudah dihapus/disembunyikan oleh form ESB
      if (tr.style.display === 'none' || tr.classList.contains('hidden')) return;

      const nameInput = tr.querySelector('input.bomDetailProductName, input[name*="[productDetailName]"], input[name*="[productName]"]');
      if (!nameInput) return;
      if (nameInput.classList.contains('bomDetailProductNameInput')) return;

      const name = nameInput.value ? nameInput.value.trim() : '';
      if (!name) return;

      const qtyInput = tr.querySelector('input.bomDetailQty, input[name*="[qty]"], input[name*="Qty"]');
      let webQty = null;
      if (qtyInput && qtyInput.value !== undefined && qtyInput.value !== '') {
        const cleanedVal = qtyInput.value.replace(/,/g, '').trim();
        const num = parseFloat(cleanedVal);
        webQty = Number.isNaN(num) ? cleanedVal : num;
      }

      const uomInput = tr.querySelector('input.bomDetailUomName, input[name*="[uomName]"], input[name*="Uom"], input.bomDetailUom');
      let webUom = uomInput && uomInput.value ? uomInput.value.trim() : '';
      if (!webUom) {
        const tds = Array.from(tr.querySelectorAll('td'));
        for (const td of tds) {
          const txt = td.innerText ? td.innerText.trim() : '';
          const up = txt.toUpperCase();
          if (
            ['GR', 'GRAM', 'KG', 'ML', 'L', 'LTR', 'PCS', 'PORSI', 'PINCH', 'LEMBAR', 'BUTIR', 'SLICE', 'PACK', 'SASET', 'HELAI'].includes(up) ||
            /^(PORSI|PACK|PCS|BOX|BOTOL|SASET)\s*@/i.test(txt)
          ) {
            webUom = txt;
            break;
          }
        }
      }

      items.push({
        rowId: tr.id,
        name,
        qty: webQty,
        uom: webUom,
      });
    });
    return items;
  });
}

/**
 * Menunggu form edit BOM beserta seluruh baris bahan yang sudah tersimpan selesai dimuat penuh
 */
async function waitForBomDetailTable(page, timeoutMs = 25000) {
  await page.waitForLoadState('load', { timeout: 15000 }).catch(() => null);
  const locator = page.locator('input.bomDetailProductNameInput, a.ModalDialogButton[data-target-productname*="Input"]').first();
  await locator.waitFor({ state: 'visible', timeout: timeoutMs });
}

/**
 * Cari dan klik tombol Edit (pensil) HANYA pada baris menu yang namanya COCOK PERSIS
 * di halaman daftar BOM (https://erp.esb.co.id/bom). Tidak pernah asal klik baris pertama!
 */
async function searchAndClickExactBomMenu(page, searchInput, queryWithoutParens, originalTargetName, signal) {
  await searchInput.click();
  await searchInput.fill('');
  await searchInput.fill(queryWithoutParens);
  await page.evaluate(() => {
    const el = document.querySelector('input[name="MsBOMHeadForm[bomName]"]');
    if (el) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }).catch(() => null);
  await page.keyboard.press('Enter');

  // Tunggu proses filter AJAX GridView selesai
  await sleep(1200, signal);
  checkAbort(signal);
  await page.waitForFunction(() => {
    const gv = document.querySelector('.grid-view');
    return !gv || !gv.classList.contains('grid-view-loading');
  }, null, { timeout: 10000 }).catch(() => null);
  await sleep(1000, signal);
  checkAbort(signal);

  // Cari baris yang kolom nama BOM-nya SAMA PERSIS (case-sensitive diutamakan)
  return await page.evaluate(({ origName, cleanQuery }) => {
    const stripParens = (s) => String(s || '').replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
    const normSpace = (s) => String(s || '').replace(/\s+/g, ' ').trim();

    const targetExact = normSpace(origName);
    const targetNoParens = stripParens(origName) || normSpace(cleanQuery);

    const rows = Array.from(document.querySelectorAll('.grid-view table tbody tr, table tbody tr'));
    if (rows.length === 0) {
      return { clicked: false, reason: 'Tabel daftar BOM kosong', foundMenus: [] };
    }

    const firstTxt = (rows[0].innerText || '').toLowerCase();
    if (rows[0].querySelector('.empty') || firstTxt.includes('no results') || firstTxt.includes('tidak ada data') || firstTxt.includes('tidak ditemukan')) {
      return { clicked: false, reason: 'Hasil pencarian kosong (No results)', foundMenus: [] };
    }

    let exactCaseBtn = null;
    let exactCaseMenuText = '';
    let exactCaseInsensitiveBtn = null;
    let exactCaseInsensitiveMenuText = '';
    const sampleMenus = [];

    for (const tr of rows) {
      const editLink = tr.querySelector('a:has(i.glyphicon-pencil), button:has(i.glyphicon-pencil), a[href*="/bom/update"]');
      if (!editLink) continue;

      const cells = Array.from(tr.querySelectorAll('td')).map((td) => normSpace(td.innerText || ''));
      for (const cellText of cells) {
        if (!cellText) continue;
        if (sampleMenus.length < 5 && cellText.length > 3 && !/^\d+$/.test(cellText) && !sampleMenus.includes(cellText)) {
          sampleMenus.push(cellText);
        }

        const cellNoParens = stripParens(cellText);

        // Prioritas 1: Sama persis termasuk huruf besar/kecil
        if (cellText === targetExact || cellNoParens === targetNoParens) {
          exactCaseBtn = editLink;
          exactCaseMenuText = cellText;
          break;
        }

        // Prioritas 2: Sama persis semua katanya (hanya beda kapitalisasi, tanpa tambahan kata lain)
        if (!exactCaseInsensitiveBtn && (cellText.toUpperCase() === targetExact.toUpperCase() || cellNoParens.toUpperCase() === targetNoParens.toUpperCase())) {
          exactCaseInsensitiveBtn = editLink;
          exactCaseInsensitiveMenuText = cellText;
        }
      }
      if (exactCaseBtn) break;
    }

    const chosenBtn = exactCaseBtn || exactCaseInsensitiveBtn;
    const chosenMenu = exactCaseBtn ? exactCaseMenuText : exactCaseInsensitiveMenuText;

    if (!chosenBtn) {
      return {
        clicked: false,
        reason: 'Tidak ada nama menu yang cocok persis di tabel BOM ESB',
        foundMenus: sampleMenus,
      };
    }

    chosenBtn.scrollIntoView({ block: 'center' });
    chosenBtn.click();
    return {
      clicked: true,
      matchedMenuName: chosenMenu,
    };
  }, { origName: originalTargetName, cleanQuery: queryWithoutParens });
}

/**
 * Alur Eksekusi Injeksi BOM ESB (Strict Matching, Anti-Salah Input & Anti-Double Input)
 */
export async function injectBomMenu(page, menuData, signal, options = {}) {
  checkAbort(signal);

  const DRY_RUN = Boolean(options.dryRun || menuData.dryRun);
  const sourceColumn = menuData.namaSystem ? 'namaSystem' : menuData.systemName ? 'systemName' : 'menuName';
  const systemSearchName = (menuData.namaSystem || menuData.systemName || menuData.menuName || 'Tanpa Nama').trim();
  const menuDisplayName = (menuData.menuName || systemSearchName).trim();
  const rawIngredients = Array.isArray(menuData.ingredients) ? menuData.ingredients : [];
  const menuNo = menuData.menuNo || '';

  // Auto-replace "TOGE PANJANG" -> "tauge panjang" & deduplikasi bahan ganda di JSON agar tidak double input
  const ingredients = [];
  for (const rawIng of rawIngredients) {
    if (!rawIng || !rawIng.bahan) continue;
    const mappedIng = /toge\s*panjang/i.test(rawIng.bahan)
      ? { ...rawIng, bahan: 'tauge panjang' }
      : { ...rawIng };

    const isDupInJson = ingredients.some((prev) => isStrictMaterialMatch(prev.bahan, mappedIng.bahan));
    if (isDupInJson) {
      log('WARNING', 'inject_json_dedup', `[ANTI-DOUBLE JSON] Bahan duplikat "${mappedIng.bahan}" di JSON diabaikan agar tidak double input.`);
      continue;
    }
    ingredients.push(mappedIng);
  }

  // Ambil daftar bahan yang di-exclude dari database
  const excludedMaterials = (getExcludedMaterialsList() || []).map((m) => m.trim()).filter(Boolean);

  log('INFO', 'inject_start', `[Menu #${menuNo}] "${systemSearchName}" (dibaca dari kolom: ${sourceColumn}, ${ingredients.length} bahan unik di JSON). DRY_RUN: ${DRY_RUN}`);

  const stripParentheses = (s) => (s ? String(s).replace(/[()]/g, '').replace(/\s+/g, ' ').trim() : '');

  // Bersihkan segala popup/modal sisa sebelum mulai memproses menu ini
  await closeModalCleanly(page);

  // 1. Cek posisi: jika browser sudah di halaman edit BOM dan cocok PERSIS untuk menu ini, langsung lanjutkan
  const isAlreadyInTargetEditPage = await page.evaluate(({ sysName, dispName }) => {
    const stripP = (s) => String(s || '').replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
    const hasEditElements = Boolean(
      document.querySelector('input.bomDetailProductNameInput') ||
      document.querySelector('#btnSave') ||
      document.querySelector('a.ModalDialogButton[data-target-productname*="Input"]')
    );
    if (!hasEditElements) return false;

    const headInput = document.querySelector('input[name*="bomName"], #msbomhead-bomname, input#bomName');
    if (headInput && headInput.value) {
      const val = headInput.value.replace(/\s+/g, ' ').trim();
      const valNoP = stripP(val);
      return (
        val === sysName.trim() ||
        val === dispName.trim() ||
        valNoP === stripP(sysName) ||
        valNoP === stripP(dispName)
      );
    }
    return false;
  }, { sysName: systemSearchName, dispName: menuDisplayName });

  if (isAlreadyInTargetEditPage) {
    log('INFO', 'inject_pos', `Posisi browser SUDAH BERADA di halaman edit BOM yang tepat untuk "${systemSearchName}".`);
  } else {
    log('INFO', 'inject_nav', 'Navigasi ke https://erp.esb.co.id/bom...');
    await closeModalCleanly(page);
    try {
      await page.goto('https://erp.esb.co.id/bom', { waitUntil: 'domcontentloaded', timeout: 30000 });
    } catch {
      log('WARNING', 'inject_nav_retry', 'Navigasi ke /bom sempat lambat, mencoba muat ulang sekali lagi...');
      await sleep(2000, signal);
      await page.goto('https://erp.esb.co.id/bom', { waitUntil: 'domcontentloaded', timeout: 30000 });
    }
    await sleep(1500, signal);
    await closeModalCleanly(page);

    const cleanSearchQuery = stripParentheses(systemSearchName);
    log('INFO', 'inject_search', `Mencari menu persis di filter ESB: "${cleanSearchQuery}" (Nama asli: "${systemSearchName}")...`);

    const searchInput = page.locator('input[name="MsBOMHeadForm[bomName]"]');
    await searchInput.waitFor({ state: 'visible', timeout: 15000 });

    let clickMenuRes = await searchAndClickExactBomMenu(page, searchInput, cleanSearchQuery, systemSearchName, signal);

    // Jika percobaan pertama gagal karena tabel ESB sempat ngelag, coba cari sekali lagi sebelum menyerah
    if (!clickMenuRes.clicked) {
      log('INFO', 'inject_menu_search_retry', `Mengulang pencarian menu "${cleanSearchQuery}" sekali lagi untuk antisipasi lag tabel ESB...`);
      await sleep(1000, signal);
      clickMenuRes = await searchAndClickExactBomMenu(page, searchInput, cleanSearchQuery, systemSearchName, signal);
    }

    // Fallback ke nama resep HANYA jika berbeda dan tetap wajib cocok persis dengan nama resep tersebut
    if (!clickMenuRes.clicked) {
      const cleanDisplayQuery = stripParentheses(menuDisplayName);
      if (cleanDisplayQuery && cleanDisplayQuery !== cleanSearchQuery) {
        log('INFO', 'inject_search_retry', `Tidak cocok untuk "${cleanSearchQuery}", mencoba nama resep persis: "${cleanDisplayQuery}"...`);
        clickMenuRes = await searchAndClickExactBomMenu(page, searchInput, cleanDisplayQuery, menuDisplayName, signal);
      }
    }

    if (!clickMenuRes.clicked) {
      const sampleInfo = clickMenuRes.foundMenus?.length
        ? ` (Terlihat di tabel: ${clickMenuRes.foundMenus.join(' | ')})`
        : '';
      throw new Error(
        `Menu "${systemSearchName}" tidak ditemukan yang cocok persis di daftar BOM ESB (${clickMenuRes.reason})${sampleInfo}. Dilewati agar tidak salah edit menu lain!`
      );
    }

    log('INFO', 'inject_edit', `Klik tombol Edit pada baris menu yang cocok persis: "${clickMenuRes.matchedMenuName}"...`);
  }

  // 2. Tunggu form input tabel BOM siap & verifikasi ulang header menu di halaman Edit
  await waitForBomDetailTable(page, 25000);
  await sleep(1000, signal);
  checkAbort(signal);

  const headerVerify = await page.evaluate(({ sysName, dispName }) => {
    const stripP = (s) => String(s || '').replace(/[()]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
    const headInput = document.querySelector('input[name*="bomName"], #msbomhead-bomname, input#bomName');
    if (!headInput || !headInput.value) {
      return { ok: true, headerVal: '' };
    }
    const actual = headInput.value.trim();
    const actualNorm = stripP(actual);
    const ok = actualNorm === stripP(sysName) || actualNorm === stripP(dispName);
    return { ok, headerVal: actual };
  }, { sysName: systemSearchName, dispName: menuDisplayName });

  if (!headerVerify.ok) {
    throw new Error(
      `PROTEKSI AKTIF: Halaman BOM yang terbuka ("${headerVerify.headerVal}") TIDAK SAMA dengan target ("${systemSearchName}")! Dibatalkan demi mencegah salah input.`
    );
  }

  // 3. SCAN SELURUH BAHAN YANG SUDAH ADA DI TBODY & BACA TOTAL COST AWAL (#msbomheadform-bomcosttotal)
  const existingItemsOnPage = await getExistingBomItemsFromPage(page);
  const existingSummaryStr = existingItemsOnPage.map((i) => `${i.name} (Qty: ${i.qty ?? '-'} ${i.uom || ''})`.trim()).join(', ');
  log('INFO', 'inject_scan', `[SCAN TBODY] Terdeteksi ${existingItemsOnPage.length} bahan yang sudah tersimpan di web: ${existingSummaryStr || '-'}`);

  const initialCostState = await readBomCostTotal(page);
  const initialEsbCost = initialCostState.initialAttrCost || initialCostState.currentCost || 0;
  const jsonSumCost = ingredients.reduce((acc, item) => acc + (Number(item.harga) || 0), 0);
  const jsonTotalCost = Number(menuData.totalCost) || jsonSumCost || 0;

  if (initialCostState.found) {
    log(
      'INFO',
      'inject_cost_baseline',
      `[CEK HPP AWAL] BOM Cost ESB (#msbomheadform-bomcosttotal): Rp ${Math.round(initialEsbCost).toLocaleString('id-ID')} | HPP JSON: Rp ${Math.round(jsonTotalCost).toLocaleString('id-ID')}`
    );
  }

  // Deteksi bila di web ESB sebelumnya sudah ada duplikat baris bahan yang sama
  const duplicateWebItems = [];
  const seenWebNames = new Map();
  for (const wItem of existingItemsOnPage) {
    const key = cleanExactProductName(wItem.name);
    seenWebNames.set(key, (seenWebNames.get(key) || 0) + 1);
  }
  for (const [dupKey, cnt] of seenWebNames.entries()) {
    if (cnt > 1) {
      duplicateWebItems.push({ bahan: dupKey, count: cnt });
      log('WARNING', 'inject_web_duplicate_detected', `[PERINGATAN DOUBLE DI ESB] Di tabel BOM ESB menu ini terdeteksi bahan "${dupKey}" tercatat ${cnt}x!`);
    }
  }

  const report = {
    menuName: systemSearchName,
    menuDisplayName,
    menuNo,
    dryRun: DRY_RUN,
    totalIngredients: ingredients.length,
    addedIngredients: [],
    updatedIngredients: [],
    skippedIngredients: [],
    excludedIngredients: [],
    failedIngredients: [],
    extraWebItems: [],
    duplicateWebItems,
    status: 'In Progress',
    hasQtyMismatch: false,
  };

  // 4. BANDINGKAN SECARA KETAT: [EXCLUDED] vs [SUDAH ADA & SESUAI] vs [PERLU EDIT GRAMASI] vs [MISSING BARU]
  const missingItems = [];
  const itemsToUpdate = [];
  const claimedRowIds = new Set();

  for (const ing of ingredients) {
    const itemName = (ing.bahan || '').trim();
    const targetQty = ing.gramasi ?? ing.qty;
    const targetUnit = (ing.satuan || ing.unit || '').trim();

    // Cek aturan EXCLUDE secara ketat
    if (excludedMaterials.some((ex) => isStrictMaterialMatch(ex, itemName))) {
      log('INFO', 'inject_skip_exclude', `[EXCLUDE] Bahan "${itemName}" dilewati karena masuk aturan Exclude.`);
      report.excludedIngredients.push({
        bahan: itemName,
        gramasi: targetQty,
        satuan: targetUnit,
        alasan: 'Ditandai Exclude (tidak harus diinject)',
      });
      continue;
    }

    // Cari kecocokan KETAT di tabel web ESB
    const matchedWebItem = existingItemsOnPage.find(
      (webItem) => !claimedRowIds.has(webItem.rowId) && isStrictMaterialMatch(webItem.name, itemName)
    );

    if (matchedWebItem) {
      claimedRowIds.add(matchedWebItem.rowId);
      const webQty = matchedWebItem.qty;
      const webUom = matchedWebItem.uom || targetUnit;

      // Cek kesesuaian & konversi satuan antara HPP JSON vs satuan eksisting di ESB
      const unitConv = convertQtyBetweenUnits(targetQty, targetUnit, matchedWebItem.uom || targetUnit);

      if (!unitConv.ok) {
        // MENTOK TIDAK BISA DIKONVERSI (contoh: di ESB 1 PCS, di HPP 30 GR) -> BIARKAN PATOKAN ESB, JANGAN DIEDIT!
        log(
          'WARNING',
          'inject_keep_esb_uom',
          `[PATOKAN ESB DIPERTAHANKAN] "${itemName}": Di ESB "${webQty} ${webUom}" vs HPP "${targetQty} ${targetUnit}" (${unitConv.reason}). Tidak diedit agar harga tidak melonjak!`
        );
        report.skippedIngredients.push({
          bahan: itemName,
          gramasi: targetQty,
          satuan: targetUnit,
          webQty,
          webUom,
          isQtySame: true,
          alasan: `Patokan ESB dipertahankan (${webQty} ${webUom}) — beda satuan dengan HPP (${targetQty} ${targetUnit})`,
        });
        continue;
      }

      const effectiveTargetQty = unitConv.convertedQty;
      let isQtySame = true;
      if (webQty !== null && effectiveTargetQty !== undefined && effectiveTargetQty !== null) {
        isQtySame = Math.abs(Number(webQty) - Number(effectiveTargetQty)) < 0.0001;
      }

      if (isQtySame) {
        const convInfo = unitConv.mode === 'converted' ? ` (${unitConv.note})` : '';
        log('INFO', 'inject_recheck_qty_match', `[RECHECK QTY SESUAI] "${itemName}" (di ESB: "${matchedWebItem.name}"): Qty ESB ${webQty} ${webUom} == Target ${effectiveTargetQty} ${webUom}${convInfo}`);
        report.skippedIngredients.push({
          bahan: itemName,
          gramasi: targetQty,
          satuan: targetUnit,
          webQty,
          webUom,
          isQtySame: true,
          alasan: `Qty Sesuai: ${webQty} ${webUom}${convInfo}`,
        });
      } else {
        report.hasQtyMismatch = true;
        const convInfo = unitConv.mode === 'converted' ? ` [ Hasil konversi dari ${targetQty} ${targetUnit} ]` : '';
        log('WARNING', 'inject_recheck_qty_diff', `[PERLU EDIT GRAMASI] "${itemName}" (di ESB: "${matchedWebItem.name}"): Qty ESB ${webQty} ${webUom} != Target ${effectiveTargetQty} ${webUom}${convInfo}. Akan diperbaiki...`);
        itemsToUpdate.push({
          ...ing,
          convertedTargetQty: effectiveTargetQty,
          conversionNote: unitConv.note || '',
          oldWebQty: webQty,
          webUom,
          matchedWebItem,
        });
      }
    } else {
      missingItems.push(ing);
    }
  }

  // Deteksi item yang ada di tabel ESB tetapi TIDAK ADA sama sekali di JSON (misal salah input lama / item di luar resep JSON)
  for (const wItem of existingItemsOnPage) {
    if (!claimedRowIds.has(wItem.rowId)) {
      const isExcludedOnWeb = excludedMaterials.some((ex) => isStrictMaterialMatch(ex, wItem.name));
      if (!isExcludedOnWeb) {
        report.extraWebItems.push({
          bahan: wItem.name,
          qty: wItem.qty,
          satuan: wItem.uom || '',
        });
      }
    }
  }

  if (report.extraWebItems.length > 0) {
    const extraStr = report.extraWebItems.map((e) => `${e.bahan} (${e.qty ?? '-'} ${e.satuan})`.trim()).join(', ');
    log('WARNING', 'inject_extra_web_items', `[CEK PERBANDINGAN] Ada ${report.extraWebItems.length} item di ESB yang TIDAK ADA di JSON: ${extraStr}`);
  }

  log(
    'INFO',
    'inject_diff',
    `Hasil Perbandingan Ketat: ${report.skippedIngredients.length} [SESUAI], ${itemsToUpdate.length} [PERLU DIEDIT GRAMASI], ${report.excludedIngredients.length} [EXCLUDE], ${missingItems.length} [BELUM ADA DI ESB], ${report.extraWebItems.length} [ADA DI ESB TAPI TIDAK DI JSON].`
  );

  if (DRY_RUN) {
    log('SUCCESS', 'dry_run_complete', `[DRY RUN SELESAI] Perlu diedit: ${itemsToUpdate.map((m) => `${m.bahan} (${m.oldWebQty} -> ${m.gramasi ?? m.qty})`).join(', ') || '-'}. Belum ada: ${missingItems.map((m) => m.bahan).join(', ') || '-'}`);
    report.status = 'Dry Run Completed';
    report.itemsToUpdatePreview = itemsToUpdate;
    report.missingItemsPreview = missingItems;
    return report;
  }

  if (itemsToUpdate.length === 0 && missingItems.length === 0) {
    log('SUCCESS', 'inject_done', 'Semua bahan di JSON sudah ada dengan benar di ESB dan seluruh Gramasi/Qty SESUAI.');
    report.status = 'Completed (All Items Exist & Sesuai)';
    return report;
  }

  // 5. EDIT BAHAN YANG SUDAH ADA TETAPI GRAMASINYA TIDAK SAMA
  if (itemsToUpdate.length > 0) {
    log('INFO', 'inject_edit_start', `Memulai perbaikan gramasi untuk ${itemsToUpdate.length} bahan yang berbeda...`);

    for (let uIdx = 0; uIdx < itemsToUpdate.length; uIdx++) {
      checkAbort(signal);

      const itemToUp = itemsToUpdate[uIdx];
      const ingName = itemToUp.bahan;
      const newQty = itemToUp.convertedTargetQty ?? itemToUp.gramasi ?? itemToUp.qty;
      const ingUnit = (itemToUp.satuan || itemToUp.unit || '').trim().toUpperCase();
      const oldQty = itemToUp.oldWebQty;
      const targetRowId = itemToUp.matchedWebItem.rowId;
      const copiedEsbName = itemToUp.matchedWebItem.name;
      const copiedEsbUom = itemToUp.matchedWebItem.uom || ingUnit;
      const costBeforeEdit = await readBomCostTotal(page);

      log('INFO', 'inject_editing_item', `[EDIT ${uIdx + 1}/${itemsToUpdate.length}] Memperbaiki "${copiedEsbName}" (JSON: "${ingName}"): Qty lama ${oldQty} -> Qty baru ${newQty} (${copiedEsbUom})...`);

      try {
        const triggerEditRowBrowse = async (attempt) => {
          const hasBtn = await page.evaluate(({ rowId }) => {
            const tr = document.getElementById(rowId);
            if (!tr) return false;
            const btn = tr.querySelector('a.ModalDialogButton, button.ModalDialogButton, a[data-target-productname]');
            if (btn) {
              btn.scrollIntoView({ block: 'center' });
              btn.click();
              return true;
            }
            return false;
          }, { rowId: targetRowId });

          if (!hasBtn && attempt >= 2) {
            const loc = page.locator(`tr[id="${targetRowId}"] a.ModalDialogButton, tr[id="${targetRowId}"] a[data-target-productname]`).first();
            if ((await loc.count()) > 0) {
              await loc.click({ force: true }).catch(() => null);
              return true;
            }
          }
          return hasBtn;
        };

        const rowHasBrowse = await page.evaluate(({ rowId }) => {
          const tr = document.getElementById(rowId);
          return Boolean(tr && tr.querySelector('a.ModalDialogButton, button.ModalDialogButton, a[data-target-productname]'));
        }, { rowId: targetRowId });

        if (rowHasBrowse) {
          log('INFO', 'inject_reselect_search', `Membuka popup & mencari ulang nama persis "${copiedEsbName}"...`);
          await openBrowseModalWithRetry(page, triggerEditRowBrowse, signal, 3);

          const exactAllowedForRow = [cleanExactProductName(copiedEsbName)];
          const reselectRes = await searchAndSelectStrictWithRetry(
            page,
            triggerEditRowBrowse,
            copiedEsbName,
            exactAllowedForRow,
            copiedEsbUom || ingUnit,
            signal
          );

          if (!reselectRes.success) {
            log('WARNING', 'inject_reselect_keep_existing', `Popup tidak mengembalikan exact match untuk "${copiedEsbName}", mempertahankan item baris asli dan memperbarui kolom Qty saja.`);
            await closeModalCleanly(page);
          } else {
            log('INFO', 'inject_reselect_ok', `Item "${reselectRes.chosenLabel}" dipilih ulang dengan tepat.`);
          }

          await sleep(900, signal);
          checkAbort(signal);
        }

        // Input ulang gramasi baru menggunakan selector atribut [id="..."] yang aman untuk ID angka!
        log('INFO', 'inject_reinput_qty', `Mengisi gramasi baru ${newQty} pada baris "${copiedEsbName}" (rowId: ${targetRowId})...`);

        const rowLoc = page.locator(`tr[id="${targetRowId}"]`).first();
        const qtyLoc = rowLoc.locator('input.bomDetailQty, input[name*="[qty]"], input[name*="Qty"]').first();

        if ((await qtyLoc.count()) > 0) {
          await typeQtyValue(qtyLoc, newQty);
        }

        const verified = await page.evaluate(({ rowId, expectedQty }) => {
          const tr = document.getElementById(rowId);
          if (!tr) return { ok: false, reason: 'Baris tr tidak ditemukan' };
          const qtyInput = tr.querySelector('input.bomDetailQty, input[name*="[qty]"], input[name*="Qty"]');
          const nameInput = tr.querySelector('input.bomDetailProductName, input[name*="[productDetailName]"], input[name*="[productName]"]');
          if (!qtyInput) return { ok: false, reason: 'Input Qty tidak ditemukan' };

          qtyInput.value = String(expectedQty);
          qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
          qtyInput.dispatchEvent(new Event('change', { bubbles: true }));
          qtyInput.dispatchEvent(new Event('blur', { bubbles: true }));

          if (window.$) {
            try {
              window.$(qtyInput).val(String(expectedQty)).trigger('input').trigger('change');
            } catch {}
          }

          const valNum = parseFloat(String(qtyInput.value).replace(/,/g, '').trim());
          return {
            ok: !Number.isNaN(valNum) && Math.abs(valNum - Number(expectedQty)) < 0.0001,
            actualVal: qtyInput.value,
            actualName: nameInput ? nameInput.value : '',
          };
        }, { rowId: targetRowId, expectedQty: newQty });

        if (!verified.ok) {
          throw new Error(`Verifikasi nilai Qty gagal (tertulis: "${verified.actualVal}", seharusnya: "${newQty}").`);
        }

        // CEK LONJAKAN HARGA DI #msbomheadform-bomcosttotal SETELAH EDIT QTY!
        await sleep(600, signal);
        const costAfterEdit = await readBomCostTotal(page);
        if (costBeforeEdit.found && costAfterEdit.found) {
          const spikeCheck = evaluateBomCostSpike({
            costBefore: costBeforeEdit.currentCost,
            costAfter: costAfterEdit.currentCost,
            initialEsbCost,
            jsonTotalCost,
            jsonItemCost: itemToUp.harga,
          });

          if (spikeCheck.isSpike) {
            // ROLLBACK OTOMATIS KE NILAI ESB SEMULA (oldQty)!
            log(
              'WARNING',
              'inject_edit_cost_rollback',
              `[PROTEKSI LONJAKAN HPP] Edit "${copiedEsbName}" (${oldQty} -> ${newQty} ${copiedEsbUom}) dibatalkan karena ${spikeCheck.reason}. Mengembalikan ke patokan ESB (${oldQty} ${copiedEsbUom})!`
            );
            if ((await qtyLoc.count()) > 0) {
              await typeQtyValue(qtyLoc, oldQty);
            }
            await page.evaluate(({ rowId, revertQty }) => {
              const tr = document.getElementById(rowId);
              const q = tr && tr.querySelector('input.bomDetailQty, input[name*="[qty]"], input[name*="Qty"]');
              if (q) {
                q.value = String(revertQty);
                q.dispatchEvent(new Event('input', { bubbles: true }));
                q.dispatchEvent(new Event('change', { bubbles: true }));
                q.dispatchEvent(new Event('blur', { bubbles: true }));
              }
            }, { rowId: targetRowId, revertQty: oldQty }).catch(() => null);

            report.skippedIngredients.push({
              bahan: ingName,
              gramasi: itemToUp.gramasi ?? itemToUp.qty,
              satuan: ingUnit,
              webQty: oldQty,
              webUom: copiedEsbUom,
              isQtySame: true,
              alasan: `Dikembalikan ke patokan ESB (${oldQty} ${copiedEsbUom}) karena edit memicu lonjakan harga`,
            });
            await sleep(500, signal);
            continue;
          }
        }

        report.updatedIngredients.push({
          bahan: ingName,
          oldQty,
          newQty,
          satuan: copiedEsbUom || ingUnit,
          status: 'Sukses Diperbarui',
        });

        const existIdx = existingItemsOnPage.findIndex((e) => e.rowId === targetRowId);
        if (existIdx >= 0) {
          existingItemsOnPage[existIdx].qty = newQty;
        }

        log('SUCCESS', 'inject_updated_item', `[BERHASIL EDIT] Gramasi "${copiedEsbName}" berhasil diperbarui: ${oldQty} -> ${newQty} ${ingUnit || copiedEsbUom}!`);
        await sleep(800, signal);
      } catch (upErr) {
        if (upErr.name === 'AbortError' || signal?.aborted) {
          throw upErr;
        }
        log('ERROR', 'inject_update_error', `[GAGAL EDIT] Gagal mengedit gramasi "${ingName}": ${upErr.message}`);
        report.failedIngredients.push({
          bahan: ingName,
          gramasi: newQty,
          satuan: ingUnit,
          error: `Gagal edit Qty: ${upErr.message}`,
        });
        await closeModalCleanly(page);
      }
    }
  }

  // 6. LOOP PENAMBAHAN BAHAN BARU YANG BELUM ADA (DENGAN PROTEKSI KETAT ANTI SALAH ITEM & ANTI DOUBLE INPUT)
  let inputRowHasPendingValidItem = false;
  let pendingQty = null;

  for (let index = 0; index < missingItems.length; index++) {
    checkAbort(signal);

    const ing = missingItems[index];
    const ingName = (ing.bahan || '').trim();
    const ingQty = ing.gramasi ?? ing.qty;
    const ingUnit = (ing.satuan || ing.unit || '').trim().toUpperCase();

    // PROTEKSI ANTI-DOUBLE INPUT: Cek ulang live DOM + daftar yang sudah ditambahkan sebelum memproses
    const liveItemsNow = await getExistingBomItemsFromPage(page);
    const alreadyInLiveTable = liveItemsNow.find((w) => isStrictMaterialMatch(w.name, ingName));
    const alreadyInAddedList = report.addedIngredients.find((a) => isStrictMaterialMatch(a.bahan, ingName) || isStrictMaterialMatch(a.chosenEsbName || '', ingName));

    if (alreadyInLiveTable || alreadyInAddedList) {
      const existingRef = alreadyInLiveTable ? `${alreadyInLiveTable.name} (Qty: ${alreadyInLiveTable.qty})` : alreadyInAddedList.bahan;
      log('WARNING', 'inject_anti_double', `[ANTI-DOUBLE] Bahan "${ingName}" terdeteksi sudah ada di tabel (${existingRef}). Dilewati agar tidak double input!`);
      report.skippedIngredients.push({
        bahan: ingName,
        gramasi: ingQty,
        satuan: ingUnit,
        webQty: alreadyInLiveTable?.qty ?? ingQty,
        webUom: alreadyInLiveTable?.uom || ingUnit,
        isQtySame: true,
        alasan: 'Dicegah Anti-Double Input (Sudah ada di tabel BOM)',
      });
      continue;
    }

    // Jika baris Input saat ini sudah terisi bahan valid dari iterasi sebelumnya, klik Add BOM Detail terlebih dahulu
    if (inputRowHasPendingValidItem) {
      log('INFO', 'inject_add_row', `Menyimpan baris sebelumnya ke tabel (Add BOM Detail) sebelum memproses "${ingName}"...`);
      const prevTrCount = await page.locator('tbody tr').count();
      const addRowBtn = page.locator('#btnAdd, button.btnAdd, a.btnAdd, #btnAddDetail, a.btnAddDetail, a:has-text("Add BOM Detail"), a:has-text("Add Detail")').first();

      if ((await addRowBtn.count()) > 0) {
        await addRowBtn.click();
        await sleep(700, signal);

        // Jika ESB memunculkan popup OK (mis. validasi Qty), tekan OK otomatis lalu isi ulang Qty & klik Add sekali lagi
        if (await dismissOkPopup(page)) {
          log('WARNING', 'inject_ok_popup', '[POPUP OK] Popup ESB muncul setelah Add BOM Detail, otomatis menekan OK dan mengisi ulang Qty...');
          await sleep(600, signal);
          const qtyAgain = page.locator('input.bomDetailQtyInput, input[name*="QtyInput"]').first();
          if (pendingQty !== null && (await qtyAgain.count()) > 0) {
            await typeQtyValue(qtyAgain, pendingQty);
          }
          await addRowBtn.click();
          await sleep(700, signal);
          await dismissOkPopup(page);
        }

        await page.waitForFunction(
          (prev) => document.querySelectorAll('tbody tr').length > prev,
          prevTrCount,
          { timeout: 8000 }
        ).catch(() => null);
      }
      inputRowHasPendingValidItem = false;
      await sleep(900, signal);
      checkAbort(signal);
    }

    // Pastikan baris Input bersih sebelum mulai mencari bahan baru
    await page.evaluate(() => {
      const pInput = document.querySelector('input.bomDetailProductNameInput');
      const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
      if (pInput && pInput.value) pInput.value = '';
      if (qInput && qInput.value) qInput.value = '';
    }).catch(() => null);

    const exactAliases = extractExactAliases(ingName);
    log('INFO', 'inject_adding', `[ADDING ${index + 1}/${missingItems.length}] Mencari bahan persis di ESB: "${ingName}" (Target: ${ingQty} ${ingUnit})...`);

    try {
      const triggerInputBrowse = async (attempt) => {
        if (attempt >= 2) {
          const btnLocator = page.locator('a.ModalDialogButton[data-target-productname*="Input"], a.ModalDialogButton[data-target-productdetailid*="Input"]').first();
          if ((await btnLocator.count()) > 0) {
            await btnLocator.scrollIntoViewIfNeeded().catch(() => null);
            await btnLocator.click({ force: true }).catch(() => null);
            return true;
          }
        }

        const clickedDom = await page.evaluate(() => {
          const btn = document.querySelector('a.ModalDialogButton[data-target-productname*="Input"], a.ModalDialogButton[data-target-productdetailid*="Input"]');
          if (btn) {
            btn.scrollIntoView({ block: 'center' });
            btn.click();
            return true;
          }
          return false;
        });

        if (clickedDom) return true;

        const btnLocator = page.locator('a.ModalDialogButton[data-target-productname*="Input"], a.ModalDialogButton[data-target-productdetailid*="Input"]').first();
        await btnLocator.waitFor({ state: 'attached', timeout: 8000 });
        await btnLocator.click();
        return true;
      };

      // 6a. Buka modal browse pada baris Input dengan auto-retry bila ESB ngelag
      await openBrowseModalWithRetry(page, triggerInputBrowse, signal, 3);

      // Susun kandidat kata kunci pencarian (nama utuh + alias "/" eksplisit jika ada)
      const searchKeywords = [];
      for (const al of exactAliases) {
        if (!searchKeywords.includes(al)) searchKeywords.push(al);
      }

      let selectResult = null;
      const collectedSamples = [];

      for (const keyword of searchKeywords) {
        checkAbort(signal);
        log('INFO', 'inject_type_search', `Mengetik pencarian ketat di #msproductdetail-productname: "${keyword}"...`);

        selectResult = await searchAndSelectStrictWithRetry(
          page,
          triggerInputBrowse,
          keyword,
          exactAliases,
          ingUnit,
          signal
        );

        if (Array.isArray(selectResult.collectedSamples)) {
          for (const s of selectResult.collectedSamples) {
            if (collectedSamples.length < 4 && !collectedSamples.includes(s)) {
              collectedSamples.push(s);
            }
          }
        }

        if (selectResult.success) {
          break;
        }
      }

      // JIKA TIDAK ADA NAMA ITEM YANG SAMA PERSIS DI ESB -> JANGAN DIMASUKKAN SAMA SEKALI!
      if (!selectResult || !selectResult.success) {
        await closeModalCleanly(page);
        const sampleStr = collectedSamples.length > 0
          ? ` (Item mirip di ESB ditolak agar tidak salah input: ${collectedSamples.join(', ')})`
          : '';
        const skipReason = `Bahan "${ingName}" tidak ditemukan yang namanya sama persis di ESB — tidak dimasukkan agar tidak salah input${sampleStr}.`;

        log('WARNING', 'inject_not_found_strict', `[TIDAK DIMASUKKAN] ${skipReason}`);
        report.failedIngredients.push({
          bahan: ingName,
          gramasi: ingQty,
          satuan: ingUnit,
          error: skipReason,
        });
        continue;
      }

      log('INFO', 'inject_uom_chosen', `Pilihan cocok persis terpilih: ${selectResult.chosenLabel}`);
      await sleep(1000, signal);
      checkAbort(signal);

      // 6b. VERIFIKASI ULANG: Pastikan nama yang masuk ke kolom Input benar-benar sesuai JSON & belum duplikat di tabel!
      const inputCheck = await page.evaluate(() => {
        const pInput = document.querySelector('input.bomDetailProductNameInput');
        return pInput ? pInput.value.trim() : '';
      });

      if (inputCheck && !isStrictMaterialMatch(inputCheck, ingName)) {
        // Batalkan dan kosongkan jika yang masuk ke input ternyata tidak sesuai!
        await page.evaluate(() => {
          const pInput = document.querySelector('input.bomDetailProductNameInput');
          const idInput = document.querySelector('input.bomDetailProductDetailIdInput, input[name*="productDetailIdInput"]');
          const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
          if (pInput) pInput.value = '';
          if (idInput) idInput.value = '';
          if (qInput) qInput.value = '';
        });
        throw new Error(`Proteksi aktif: Nama yang masuk ke form ("${inputCheck}") tidak sesuai dengan JSON ("${ingName}"). Dibatalkan!`);
      }

      const duplicateChosenOnWeb = existingItemsOnPage.find(
        (w) => isStrictMaterialMatch(w.name, selectResult.chosenProduct)
      );
      if (duplicateChosenOnWeb) {
        await page.evaluate(() => {
          const pInput = document.querySelector('input.bomDetailProductNameInput');
          const idInput = document.querySelector('input.bomDetailProductDetailIdInput, input[name*="productDetailIdInput"]');
          const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
          if (pInput) pInput.value = '';
          if (idInput) idInput.value = '';
          if (qInput) qInput.value = '';
        });
        log('WARNING', 'inject_anti_double_chosen', `[ANTI-DOUBLE] Item "${selectResult.chosenProduct}" sudah ada di tabel BOM (Qty: ${duplicateChosenOnWeb.qty}). Batal menambahkan duplikat.`);
        report.skippedIngredients.push({
          bahan: ingName,
          gramasi: ingQty,
          satuan: ingUnit,
          webQty: duplicateChosenOnWeb.qty,
          webUom: duplicateChosenOnWeb.uom || ingUnit,
          isQtySame: Math.abs(Number(duplicateChosenOnWeb.qty) - Number(ingQty)) < 0.0001,
          alasan: `Sudah ada di tabel BOM sebagai "${duplicateChosenOnWeb.name}"`,
        });
        continue;
      }

      // 6c. CEK KONVERSI SATUAN & ISI KOLOM QTY DENGAN PENGAWALAN #msbomheadform-bomcosttotal
      const addConv = convertQtyBetweenUnits(ingQty, ingUnit, selectResult.chosenUom || ingUnit);
      if (!addConv.ok) {
        // Contoh: di HPP JSON 30 GR tapi di ESB hanya ada satuan PCS/PORSI tanpa @ -> JANGAN masukkan 30 PCS!
        await page.evaluate(() => {
          const pInput = document.querySelector('input.bomDetailProductNameInput');
          const idInput = document.querySelector('input.bomDetailProductDetailIdInput, input[name*="productDetailIdInput"]');
          const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
          if (pInput) pInput.value = '';
          if (idInput) idInput.value = '';
          if (qInput) qInput.value = '';
        }).catch(() => null);

        const msgUnconv = `Bahan "${ingName}" batal diinput karena beda satuan ekstrem yang tidak bisa dikonversi aman: HPP (${ingQty} ${ingUnit}) vs ESB (${selectResult.chosenUom}) — dicegah agar tidak salah gramasi / HPP melonjak.`;
        log('WARNING', 'inject_add_uom_incompatible', `[CEGAH SALAH SATUAN] ${msgUnconv}`);
        report.failedIngredients.push({
          bahan: ingName,
          gramasi: ingQty,
          satuan: ingUnit,
          error: msgUnconv,
        });
        continue;
      }

      const finalAddQty = addConv.convertedQty;
      const costBeforeAdd = await readBomCostTotal(page);
      const convLabel = addConv.mode === 'converted' ? ` (hasil konversi dari ${ingQty} ${ingUnit})` : '';
      log('INFO', 'inject_fill_qty', `Memasukkan Qty: ${finalAddQty} ${selectResult.chosenUom || ingUnit}${convLabel} untuk "${selectResult.chosenProduct}"...`);

      const qtyInput = page.locator('input.bomDetailQtyInput, input[name*="QtyInput"]').first();
      await qtyInput.waitFor({ state: 'visible', timeout: 10000 });
      await typeQtyValue(qtyInput, finalAddQty);

      // Cek apakah pengisian bahan baru ini memicu lonjakan harga 2-3x lipat di #msbomheadform-bomcosttotal
      await sleep(600, signal);
      const costAfterAdd = await readBomCostTotal(page);
      if (costBeforeAdd.found && costAfterAdd.found) {
        const addSpike = evaluateBomCostSpike({
          costBefore: costBeforeAdd.currentCost,
          costAfter: costAfterAdd.currentCost,
          initialEsbCost,
          jsonTotalCost,
          jsonItemCost: ing.harga,
        });

        if (addSpike.isSpike) {
          await page.evaluate(() => {
            const pInput = document.querySelector('input.bomDetailProductNameInput');
            const idInput = document.querySelector('input.bomDetailProductDetailIdInput, input[name*="productDetailIdInput"]');
            const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
            if (pInput) pInput.value = '';
            if (idInput) idInput.value = '';
            if (qInput) {
              qInput.value = '';
              qInput.dispatchEvent(new Event('input', { bubbles: true }));
              qInput.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }).catch(() => null);

          const spikeMsg = `Input "${selectResult.chosenProduct}" (${finalAddQty} ${selectResult.chosenUom}) dibatalkan otomatis karena memicu lonjakan HPP: ${addSpike.reason}`;
          log('WARNING', 'inject_add_cost_spike_abort', `[PROTEKSI LONJAKAN HPP] ${spikeMsg}`);
          report.failedIngredients.push({
            bahan: ingName,
            gramasi: ingQty,
            satuan: ingUnit,
            error: spikeMsg,
          });
          continue;
        }
      }

      inputRowHasPendingValidItem = true;
      pendingQty = finalAddQty;
      existingItemsOnPage.push({
        rowId: `added_${index}`,
        name: selectResult.chosenProduct,
        qty: finalAddQty,
        uom: selectResult.chosenUom || ingUnit,
      });
      report.addedIngredients.push({
        bahan: ingName,
        chosenEsbName: selectResult.chosenProduct,
        gramasi: finalAddQty,
        satuan: selectResult.chosenUom || ingUnit,
      });

      log('SUCCESS', 'inject_added', `[ADDED TEPAT] Bahan "${selectResult.chosenProduct}" (${selectResult.chosenUom || ingUnit}) berhasil diisi Qty: ${finalAddQty}${convLabel}.`);
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) {
        throw err;
      }
      log('ERROR', 'inject_error', `[GAGAL BAHAN] Gagal memproses bahan "${ingName}": ${err.message}`);
      report.failedIngredients.push({
        bahan: ingName,
        gramasi: ingQty,
        satuan: ingUnit,
        error: err.message,
      });
      await closeModalCleanly(page);
    }
  }

  // 7. SCROLL KE PALING BAWAH DAN KLIK TOMBOL SAVE HANYA JIKA ADA PERUBAHAN VALID
  checkAbort(signal);

  const hasAnyChanges = report.addedIngredients.length > 0 || report.updatedIngredients.length > 0;

  if (hasAnyChanges) {
    log('INFO', 'inject_save', `Perubahan valid terdeteksi (+${report.addedIngredients.length} bahan baru, ${report.updatedIngredients.length} bahan diedit gramasinya). Menyimpan ke ESB...`);
    await closeModalCleanly(page);

    // Jika tidak ada item valid yang menggantung di baris Input terakhir, pastikan baris Input kosong bersih sebelum Save
    if (!inputRowHasPendingValidItem) {
      await page.evaluate(() => {
        const pInput = document.querySelector('input.bomDetailProductNameInput');
        const idInput = document.querySelector('input.bomDetailProductDetailIdInput, input[name*="productDetailIdInput"]');
        const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
        if (pInput) pInput.value = '';
        if (idInput) idInput.value = '';
        if (qInput) qInput.value = '';
      }).catch(() => null);
    } else {
      // Pastikan Qty item terakhir pada baris Input masih utuh sebelum klik Save!
      await ensureLastPendingQtyIntact(page, pendingQty);
    }

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(800, signal);
    if (inputRowHasPendingValidItem) {
      await ensureLastPendingQtyIntact(page, pendingQty);
    }

    // PENGECEKAN TERAKHIR #msbomheadform-bomcosttotal TEPAT SEBELUM KLIK SAVE!
    const finalCostCheck = await readBomCostTotal(page);
    if (finalCostCheck.found) {
      const totalSpike = evaluateBomCostSpike({
        costBefore: initialEsbCost,
        costAfter: finalCostCheck.currentCost,
        initialEsbCost,
        jsonTotalCost,
        jsonItemCost: 0,
      });

      if (totalSpike.isSpike) {
        throw new Error(
          `PROTEKSI HPP AKTIF — BATAL SAVE MENU: ${totalSpike.reason}. Perubahan dibatalkan agar HPP di ESB tidak rusak!`
        );
      }

      log(
        'INFO',
        'inject_cost_verified',
        `[VERIFIKASI HPP AMAN] #msbomheadform-bomcosttotal = Rp ${Math.round(finalCostCheck.currentCost).toLocaleString('id-ID')} (Awal ESB: Rp ${Math.round(initialEsbCost).toLocaleString('id-ID')} | HPP JSON: Rp ${Math.round(jsonTotalCost).toLocaleString('id-ID')}). Lanjut Save...`
      );
    }

    const saveBtn = page.locator('#btnSave, button[type="submit"]:has(i.glyphicon-save)').first();
    await saveBtn.waitFor({ state: 'visible', timeout: 10000 });
    try {
      await saveBtn.click({ timeout: 8000 });
    } catch {
      await closeModalCleanly(page);
      await saveBtn.click({ force: true });
    }
    await sleep(3500, signal);
    await closeModalCleanly(page);
  }

  report.status = report.failedIngredients.length === 0 ? 'Success' : 'Partial Success';
  log(
    'SUCCESS',
    'inject_finish',
    `[SELESAI] Menu "${systemSearchName}" selesai diproses! (+${report.addedIngredients.length} bahan baru tepat, ${report.updatedIngredients.length} gramasi diperbaiki, ${report.skippedIngredients.length} sudah sesuai, ${report.excludedIngredients.length} di-exclude, ${report.failedIngredients.length} tidak ada/dilewati).`
  );

  return report;
}
