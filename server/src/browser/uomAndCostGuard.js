/**
 * Modul Konversi Satuan (HPP JSON <-> BOM ESB) & Proteksi Lonjakan Harga BOM (#msbomheadform-bomcosttotal).
 * Dipisah ke file tersendiri agar modular, mudah diaudit, dan hemat token.
 */

const WEIGHT_UNITS = new Set(['GR', 'KG']);
const VOLUME_UNITS = new Set(['ML', 'L']);
const METRIC_UNITS = new Set(['GR', 'KG', 'ML', 'L']);
const COUNT_UNITS = new Set(['PCS', 'PORSI', 'SLICE', 'LEMBAR', 'HELAI', 'PACK', 'SASET', 'BOX', 'BOTOL', 'CUP']);

/**
 * Parse angka format ESB / Indonesia / Internasional dengan akurat:
 * - "24138"      -> 24138
 * - "24.113,99"  -> 24113.99
 * - "24,138.99"  -> 24138.99
 * - "24.138"     -> 24138
 * - "24,138"     -> 24138
 */
export function parseEsbNumber(raw) {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;

  const str = String(raw).replace(/[^\d.,-]/g, '').trim();
  if (!str) return 0;

  const lastDot = str.lastIndexOf('.');
  const lastComma = str.lastIndexOf(',');

  let normalized = str;
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) {
      // Format Indonesia: "24.113,99"
      normalized = str.replace(/\./g, '').replace(',', '.');
    } else {
      // Format Internasional: "24,113.99"
      normalized = str.replace(/,/g, '');
    }
  } else if (lastComma >= 0) {
    // Hanya koma: cek apakah ribuan "24,138" atau desimal "24,5"
    if (/^-?\d{1,3}(,\d{3})+$/.test(str)) {
      normalized = str.replace(/,/g, '');
    } else {
      normalized = str.replace(',', '.');
    }
  } else if (lastDot >= 0) {
    // Hanya titik: cek apakah ribuan Indonesia "24.138" atau desimal "24.5"
    if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
      normalized = str.replace(/\./g, '');
    }
  }

  const num = parseFloat(normalized);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Normalisasi sinonim/typo satuan di JSON maupun ESB
 */
export function normalizeUnitToken(rawUnit) {
  const u = String(rawUnit || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!u || u === '1' || u === '-') return '';
  if (u === 'GRAM' || u === 'G' || u === 'GRM') return 'GR';
  if (u === 'KILOGRAM' || u === 'KILO') return 'KG';
  if (u === 'MILLILITER' || u === 'MILI') return 'ML';
  if (u === 'LTR' || u === 'LITER') return 'L';
  if (u === 'PROSI' || u === 'PRS') return 'PORSI';
  if (u === 'BUTIR' || u === 'BTR' || u === 'BH' || u === 'BUAH' || u === 'BIJI') return 'PCS';
  if (u === 'PCK' || u === 'BUNGKUS' || u === 'BKS') return 'PACK';
  if (u === 'SACHET') return 'SASET';
  return u;
}

function roundQty(val) {
  return Math.round(val * 10000) / 10000;
}

function toMetricBase(qty, normUnit) {
  if (normUnit === 'KG') return { base: 'GR', val: qty * 1000 };
  if (normUnit === 'GR') return { base: 'GR', val: qty };
  if (normUnit === 'L') return { base: 'ML', val: qty * 1000 };
  if (normUnit === 'ML') return { base: 'ML', val: qty };
  return null;
}

/**
 * Konversi Qty dari satuan HPP JSON ke satuan BOM ESB bila memungkinkan secara logis & matematis.
 * Jika mentok tidak bisa dikonversi (misal 30 GR -> PCS tanpa info @gram), kembalikan ok: false!
 */
export function convertQtyBetweenUnits(targetQtyRaw, jsonUnitRaw, esbUomRaw) {
  const targetQty = Number(targetQtyRaw);
  if (!Number.isFinite(targetQty) || targetQty <= 0) {
    return { ok: false, convertedQty: null, mode: 'invalid', reason: `Nilai Qty tidak valid (${targetQtyRaw})` };
  }

  const rawEsb = String(esbUomRaw || '').toUpperCase().replace(/\s+/g, ' ').trim();
  const jsonUnit = normalizeUnitToken(jsonUnitRaw);

  // Jika salah satu satuan kosong, anggap 1:1 namun tetap dikawal oleh cek bomCostTotal
  if (!rawEsb || !jsonUnit) {
    return { ok: true, convertedQty: targetQty, mode: 'same', note: 'Satuan kosong, pakai Qty langsung' };
  }

  // 1. Cek apakah UOM ESB memiliki informasi kemasan/porsi eksplisit "@<angka><satuan>"
  // Contoh nyata di ESB: "PORSI @30 GR", "PORSI @50GR", "PORSI @35 ML", "PORSI @5 PCS", "PORSI @ 6PCS"
  const atMatch = rawEsb.match(/^([A-Z]+)?\s*@\s*(\d+(?:[.,]\d+)?)\s*([A-Z]+)?$/i);
  if (atMatch) {
    const prefixUnit = normalizeUnitToken(atMatch[1] || 'PORSI');
    const packSize = parseFloat(String(atMatch[2]).replace(',', '.'));
    const packSubUnit = normalizeUnitToken(atMatch[3] || '');

    // Jika JSON memang sudah dalam satuan prefix-nya (mis. JSON: 1 PORSI, ESB: PORSI @50GR) -> langsung 1:1!
    if (jsonUnit === prefixUnit) {
      return {
        ok: true,
        convertedQty: targetQty,
        mode: 'same',
        note: `Satuan sama-sama ${prefixUnit} (${rawEsb})`,
      };
    }

    // Jika JSON dalam satuan isi kemasannya (mis. JSON: 30 GR, ESB: PORSI @30 GR => 30 / 30 = 1 PORSI!)
    if (packSize > 0 && packSubUnit) {
      if (jsonUnit === packSubUnit) {
        const conv = roundQty(targetQty / packSize);
        if (conv > 0 && conv <= 50) {
          return {
            ok: true,
            convertedQty: conv,
            mode: 'converted',
            note: `Dikonversi ${targetQty} ${jsonUnit} -> ${conv} (${rawEsb})`,
          };
        }
      }

      // Cek konversi metrik ke sub-unit @ (mis. JSON GR/ML <-> @GR/@ML/@KG)
      const jsonMetric = toMetricBase(targetQty, jsonUnit);
      const packMetric = toMetricBase(packSize, packSubUnit);
      if (jsonMetric && packMetric && packMetric.val > 0) {
        const conv = roundQty(jsonMetric.val / packMetric.val);
        if (conv > 0 && conv <= 50) {
          return {
            ok: true,
            convertedQty: conv,
            mode: 'converted',
            note: `Dikonversi metrik ${targetQty} ${jsonUnit} -> ${conv} (${rawEsb})`,
          };
        }
      }
    }

    return {
      ok: false,
      convertedQty: null,
      mode: 'incompatible',
      reason: `Satuan HPP (${targetQty} ${jsonUnit}) tidak dapat dikonversi aman ke "${rawEsb}"`,
    };
  }

  // 2. UOM ESB murni tanpa "@"
  const esbUnit = normalizeUnitToken(rawEsb);

  if (jsonUnit === esbUnit) {
    return { ok: true, convertedQty: targetQty, mode: 'same', note: `Satuan sesuai (${esbUnit})` };
  }

  // Konversi dalam sesama Metrik Berat & Volume (KG <-> GR, L <-> ML, serta GR <-> ML 1:1 untuk saus/cairan)
  if (METRIC_UNITS.has(jsonUnit) && METRIC_UNITS.has(esbUnit)) {
    const jBase = toMetricBase(targetQty, jsonUnit);
    // Konversi jBase.val (GR atau ML) ke esbUnit
    let conv = jBase.val;
    if (esbUnit === 'KG' || esbUnit === 'L') {
      conv = roundQty(jBase.val / 1000);
    } else {
      conv = roundQty(jBase.val);
    }
    return {
      ok: true,
      convertedQty: conv,
      mode: jsonUnit === esbUnit ? 'same' : 'converted',
      note: `Konversi metrik ${targetQty} ${jsonUnit} -> ${conv} ${esbUnit}`,
    };
  }

  // PINCH ke GR (1 PINCH lada/garam ≈ 1 GR, hanya untuk angka kecil <= 5)
  if (jsonUnit === 'PINCH' && esbUnit === 'GR' && targetQty <= 5) {
    return {
      ok: true,
      convertedQty: targetQty,
      mode: 'converted',
      note: `Konversi ${targetQty} PINCH -> ${targetQty} GR`,
    };
  }
  if (jsonUnit === 'GR' && esbUnit === 'PINCH' && targetQty <= 5) {
    return {
      ok: true,
      convertedQty: targetQty,
      mode: 'converted',
      note: `Konversi ${targetQty} GR -> ${targetQty} PINCH`,
    };
  }

  // Sesama satuan hitung satuan kecil (contoh di ESB: TAHU SUTRA (PORSI), di JSON: 1 PCS -> 1:1 hanya jika angka kecil <= 5)
  const SMALL_COUNT = new Set(['PCS', 'PORSI', 'SLICE', 'LEMBAR', 'HELAI']);
  if (SMALL_COUNT.has(jsonUnit) && SMALL_COUNT.has(esbUnit) && targetQty <= 5) {
    return {
      ok: true,
      convertedQty: targetQty,
      mode: 'converted',
      note: `Penyesuaian satuan hitung kecil ${targetQty} ${jsonUnit} -> ${targetQty} ${esbUnit}`,
    };
  }

  // MENTOK TIDAK BISA DIKONVERSI!
  // Contoh paling krusial: HPP JSON "30 GR" tapi di ESB "PCS" / "PORSI" (atau sebaliknya ESB "100 GR" tapi JSON "4 PCS")!
  return {
    ok: false,
    convertedQty: null,
    mode: 'incompatible',
    reason: `Beda satuan yang tidak bisa dikonversi pasti: HPP JSON (${targetQty} ${jsonUnitRaw}) vs ESB (${rawEsb})`,
  };
}

/**
 * Baca nilai Total BOM Cost langsung dari input #msbomheadform-bomcosttotal di halaman ESB
 */
export async function readBomCostTotal(page) {
  return await page
    .evaluate(() => {
      const el =
        document.querySelector('#msbomheadform-bomcosttotal') ||
        document.querySelector('input[name="MsBOMHeadForm[bomCostTotal]"]') ||
        document.querySelector('input.bomCostTotalSummary');

      if (!el) {
        return { found: false, rawValue: '', rawInitial: '' };
      }
      return {
        found: true,
        rawValue: el.value ?? '',
        rawInitial: el.getAttribute('data-dirrty-initial-value') ?? '',
      };
    })
    .then((res) => {
      if (!res.found) {
        return { found: false, currentCost: 0, initialAttrCost: 0, rawValue: '' };
      }
      const currentCost = parseEsbNumber(res.rawValue);
      const initialAttrCost = parseEsbNumber(res.rawInitial);
      return {
        found: true,
        currentCost,
        initialAttrCost: initialAttrCost || currentCost,
        rawValue: res.rawValue,
      };
    })
    .catch(() => ({ found: false, currentCost: 0, initialAttrCost: 0, rawValue: '' }));
}

/**
 * Evaluasi apakah perubahan 1 bahan atau total BOM memicu lonjakan harga tidak masuk akal (2-3x lipat).
 */
export function evaluateBomCostSpike({
  costBefore,
  costAfter,
  initialEsbCost,
  jsonTotalCost,
  jsonItemCost = 0,
}) {
  if (!Number.isFinite(costAfter) || costAfter <= 0) {
    return { isSpike: false, reason: '' };
  }

  const delta = costAfter - (costBefore || 0);
  const baselineTotal = Math.max(initialEsbCost || 0, jsonTotalCost || 0, costBefore || 0);
  const itemExpected = Number(jsonItemCost) || 0;

  // 1. Cek lonjakan pada 1 item dibanding HPP JSON item tersebut (mis. bumbu Rp 750 tiba-tiba naik Rp 22.500 karena 30 PCS!)
  if (itemExpected > 0 && delta > Math.max(itemExpected * 4.5, 10000)) {
    return {
      isSpike: true,
      delta,
      reason: `Biaya 1 bahan melonjak drastis +Rp ${Math.round(delta).toLocaleString('id-ID')} (HPP bahan di JSON hanya Rp ${Math.round(itemExpected).toLocaleString('id-ID')}; Total BOM ESB: Rp ${Math.round(costBefore).toLocaleString('id-ID')} -> Rp ${Math.round(costAfter).toLocaleString('id-ID')})`,
    };
  }

  // 2. Jika di JSON harga bahan = 0 (misal sub-resep belum ada harga di sheet), tapi di ESB langsung menaikkan > Rp 25.000
  if (itemExpected === 0 && delta > 25000 && baselineTotal > 0 && costAfter >= baselineTotal * 1.8) {
    return {
      isSpike: true,
      delta,
      reason: `Biaya BOM naik ekstrem +Rp ${Math.round(delta).toLocaleString('id-ID')} dari 1 item (Total BOM ESB: Rp ${Math.round(costBefore).toLocaleString('id-ID')} -> Rp ${Math.round(costAfter).toLocaleString('id-ID')})`,
    };
  }

  // 3. Cek lonjakan Total BOM Cost >= 2x lipat dari patokan wajar (initial ESB / total HPP JSON)
  if (baselineTotal >= 3000 && costAfter >= baselineTotal * 2.0 && costAfter - baselineTotal >= 8000) {
    const ratio = (costAfter / baselineTotal).toFixed(2);
    return {
      isSpike: true,
      delta,
      reason: `Total BOM Cost (#msbomheadform-bomcosttotal) melonjak ${ratio}x lipat! (Patokan: Rp ${Math.round(baselineTotal).toLocaleString('id-ID')} -> Menjadi: Rp ${Math.round(costAfter).toLocaleString('id-ID')})`,
    };
  }

  return { isSpike: false, delta, reason: '' };
}

