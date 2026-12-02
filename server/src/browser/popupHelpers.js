/**
 * Helper kecil untuk popup & isi Qty di ESB (dipisah dari bomInjector.js agar mudah dirawat).
 */

/**
 * Klik tombol OK pada popup notifikasi/validasi ESB (SweetAlert, Bootbox, modal alert).
 * TIDAK menyentuh popup pencarian produk (#ModalDialogContainer).
 * @returns {Promise<boolean>} true jika ada popup OK yang diklik
 */
export async function dismissOkPopup(page) {
  return await page
    .evaluate(() => {
      const isVisible = (el) => el && el.offsetParent !== null;
      const okText = /^(ok|oke|yes|ya|close|tutup)$/i;

      const direct = document.querySelectorAll(
        '.swal2-confirm, .sweet-alert button.confirm, .bootbox .btn-primary, .bootbox .btn-success'
      );
      for (const btn of direct) {
        if (isVisible(btn)) {
          btn.click();
          return true;
        }
      }

      const modals = document.querySelectorAll('.modal.in:not(#ModalDialogContainer), .bootstrap-dialog.in');
      for (const m of modals) {
        if (!isVisible(m)) continue;
        const btns = Array.from(m.querySelectorAll('button, a.btn'));
        const ok =
          btns.find((b) => okText.test((b.innerText || '').trim())) ||
          btns.find((b) => b.classList.contains('btn-primary'));
        if (ok) {
          ok.click();
          return true;
        }
      }
      return false;
    })
    .catch(() => false);
}

/**
 * Isi kolom Qty dengan mengetik seperti manual, lalu commit (input + change + Tab/blur)
 * agar nilai tidak hilang atau ter-reset saat fokus berpindah / scroll ke tombol Save.
 */
export async function typeQtyValue(locator, value) {
  const strVal = String(value);
  await locator.scrollIntoViewIfNeeded().catch(() => null);
  await locator.click({ clickCount: 3 }).catch(() => null);
  await locator.fill('');
  await locator.type(strVal, { delay: 25 });
  await locator
    .evaluate((el, v) => {
      if (!el.value || parseFloat(String(el.value).replace(/,/g, '')) !== parseFloat(v)) {
        el.value = v;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (window.$) {
        try {
          window.$(el).trigger('input').trigger('change');
        } catch {}
      }
      el.blur();
    }, strVal)
    .catch(() => null);
}

/**
 * Pastikan nilai Qty pada baris Input terakhir masih terisi utuh tepat sebelum klik Save.
 * Jika sempat hilang/kosong karena mask ESB, isi ulang otomatis.
 */
export async function ensureLastPendingQtyIntact(page, expectedQty) {
  if (expectedQty === null || expectedQty === undefined) return;
  const isIntact = await page
    .evaluate((exp) => {
      const qInput = document.querySelector('input.bomDetailQtyInput, input[name*="QtyInput"]');
      if (!qInput) return true;
      const raw = String(qInput.value || '').replace(/,/g, '').trim();
      const num = parseFloat(raw);
      return !Number.isNaN(num) && Math.abs(num - Number(exp)) < 0.0001;
    }, expectedQty)
    .catch(() => true);

  if (!isIntact) {
    const qtyLocator = page.locator('input.bomDetailQtyInput, input[name*="QtyInput"]').first();
    if ((await qtyLocator.count()) > 0) {
      await typeQtyValue(qtyLocator, expectedQty);
    }
  }
}
