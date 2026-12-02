import { exportReportToCsv, exportReportToExcel } from '../utils/excelExporter.js';

export function PrintoutReportPanel({ report }) {
  if (!report || !report.results || report.results.length === 0) {
    return null;
  }

  // Fungsi print khusus RESULT ONLY ke PDF tanpa elemen web dashboard
  const handlePrintPdfResultOnly = () => {
    const formattedDate = new Date(report.executedAt).toLocaleString('id-ID');

    // Buat dokumen popup khusus hanya berisi data tabel result
    const printWindow = window.open('', '_blank', 'width=850,height=700');
    if (!printWindow) {
      alert('Mohon izinkan pop-up di browser untuk mengunduh/mencetak PDF.');
      return;
    }

    const htmlContent = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Laporan_Hasil_BOM_${report.results[0]?.menuName ? report.results[0].menuName.replace(/[^a-zA-Z0-9]/g, '_') : 'Result'}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1e293b; margin: 0; padding: 10px; font-size: 13px; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-end; }
    .title { font-size: 18px; font-weight: bold; color: #0f172a; margin: 0; }
    .meta { font-size: 12px; color: #64748b; margin-top: 4px; }
    .menu-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; margin-bottom: 16px; page-break-inside: avoid; }
    .menu-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; }
    .menu-name { font-size: 15px; font-weight: bold; color: #1e40af; }
    .badge { padding: 3px 8px; border-radius: 4px; font-size: 11px; font-weight: bold; }
    .badge-success { background: #dcfce7; color: #15803d; }
    .badge-error { background: #fee2e2; color: #b91c1c; }
    .summary-text { font-size: 12px; color: #475569; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; }
    th { background: #f8fafc; font-weight: bold; color: #334155; }
    .text-right { text-align: right; }
    .skipped-box { margin-top: 8px; font-size: 11px; color: #64748b; background: #f8fafc; padding: 6px 8px; border-radius: 4px; border: 1px dashed #cbd5e1; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">Laporan Hasil Injeksi BOM ESB ERP</h1>
      <div class="meta">Waktu Eksekusi: ${formattedDate} | Total Menu: ${report.totalMenus}</div>
    </div>
  </div>

  ${report.results.map((res) => {
    let badgeClass = 'badge-error';
    let badgeStyle = 'background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca;';
    let badgeLabel = res.status;

    if (res.status === 'Success') {
      badgeClass = 'badge-success';
      badgeStyle = 'background: #dcfce7; color: #15803d; border: 1px solid #86efac;';
      badgeLabel = '✓ Sukses Ditambahkan';
    } else if (res.status.includes('Sesuai') || res.status === 'Completed (All Items Exist/Excluded)' || res.status === 'Completed (All Items Exist)') {
      badgeClass = 'badge-info';
      badgeStyle = 'background: #e0f2fe; color: #0369a1; border: 1px solid #7dd3fc; font-weight: bold;';
      badgeLabel = 'ℹ️ Lengkap & Sesuai';
    } else if (res.status.includes('Qty Beda')) {
      badgeClass = 'badge-warning';
      badgeStyle = 'background: #fef3c7; color: #b45309; border: 1px solid #fde68a; font-weight: bold;';
      badgeLabel = '⚠️ Lengkap (Qty Beda)';
    } else if (res.status.includes('Exist') || res.status.includes('Completed')) {
      badgeClass = 'badge-info';
      badgeStyle = 'background: #e0f2fe; color: #0369a1; border: 1px solid #7dd3fc; font-weight: bold;';
      badgeLabel = 'ℹ️ Sudah Lengkap';
    } else if (res.status === 'Partial Success') {
      badgeClass = 'badge-warning';
      badgeStyle = 'background: #fef9c3; color: #a16207; border: 1px solid #fde047; font-weight: bold;';
      badgeLabel = '⚠️ Sebagian Sukses';
    } else if (res.status === 'Dry Run Completed') {
      badgeClass = 'badge-info';
      badgeStyle = 'background: #f5f3ff; color: #6d28d9; border: 1px solid #ddd6fe;';
      badgeLabel = '🔍 Dry Run';
    }

    return `
    <div class="menu-box">
      <div class="menu-head">
        <span class="menu-name">${res.menuNo ? '#' + res.menuNo + ' - ' : ''}${res.menuName}</span>
        <span class="badge ${badgeClass}" style="${badgeStyle}">${badgeLabel}</span>
      </div>
      <div class="summary-text">
        Total Bahan di JSON: <b>${res.totalIngredients}</b> &nbsp;|&nbsp;
        Bahan Baru Ditambahkan: <b style="color: #15803d">${res.addedIngredients?.length || 0}</b> &nbsp;|&nbsp;
        Bahan Diedit (Gramasi Diperbarui): <b style="color: #047857">${res.updatedIngredients?.length || 0}</b> &nbsp;|&nbsp;
        Sudah Sesuai (Rechecked): <b style="color: #0369a1">${res.skippedIngredients?.length || 0}</b> &nbsp;|&nbsp;
        Dilewati (Exclude): <b style="color: #b45309">${res.excludedIngredients?.length || 0}</b>
        ${res.failedIngredients?.length > 0 ? ` &nbsp;|&nbsp; Gagal: <b style="color:#b91c1c">${res.failedIngredients.length}</b>` : ''}
      </div>

      ${res.updatedIngredients && res.updatedIngredients.length > 0 ? `
        <div style="margin-top: 8px; border: 1px solid #a7f3d0; background: #ecfdf5; padding: 6px; border-radius: 4px;">
          <b style="color: #047857">✏️ Bahan yang Berhasil Diedit &amp; Diperbarui Gramasinya:</b>
          <table style="margin-top: 4px;">
            <thead>
              <tr style="background: #d1fae5;">
                <th style="width: 35px">No</th>
                <th>Nama Bahan</th>
                <th class="text-right" style="width: 120px">Qty Lama (ESB)</th>
                <th class="text-right" style="width: 130px">Qty Baru (Target)</th>
                <th style="width: 80px">Satuan</th>
                <th style="width: 120px">Status</th>
              </tr>
            </thead>
            <tbody>
              ${res.updatedIngredients.map((item, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td><b>${item.bahan || item.item}</b></td>
                  <td class="text-right" style="color: #b45309">${item.oldQty}</td>
                  <td class="text-right" style="color: #15803d; font-weight: bold;">${item.newQty}</td>
                  <td>${item.satuan || '-'}</td>
                  <td style="color: #15803d; font-weight: bold;">✓ Diperbarui</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${res.addedIngredients && res.addedIngredients.length > 0 ? `
        <table>
          <thead>
            <tr>
              <th style="width: 35px">No</th>
              <th>Nama Bahan Baru</th>
              <th class="text-right" style="width: 120px">Gramasi / Qty</th>
              <th style="width: 80px">Satuan</th>
            </tr>
          </thead>
          <tbody>
            ${res.addedIngredients.map((item, idx) => `
              <tr>
                <td>${idx + 1}</td>
                <td><b>${item.bahan || item.item}</b></td>
                <td class="text-right"><b>${item.gramasi ?? item.qty}</b></td>
                <td>${item.satuan || item.unit || '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      ` : '<div style="font-size: 11px; color: #64748b; margin-top: 4px;"><i>Tidak ada bahan baru yang ditambahkan (semua bahan sudah terdaftar di web atau mode Dry Run).</i></div>'}

      ${res.skippedIngredients && res.skippedIngredients.length > 0 ? `
        <div class="skipped-box" style="margin-top: 8px; border: 1px solid #bae6fd; background: #f0f9ff;">
          <b style="color: #0369a1">📋 Bahan yang Sudah Ada di Web &amp; Hasil Recheck Qty:</b>
          <table style="width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 11px; background: #fff;">
            <thead>
              <tr style="background: #e0f2fe;">
                <th style="padding: 3px 6px; text-align: left;">Bahan</th>
                <th style="padding: 3px 6px; text-align: right;">Qty di ESB</th>
                <th style="padding: 3px 6px; text-align: right;">Target JSON</th>
                <th style="padding: 3px 6px; text-align: center;">Satuan</th>
                <th style="padding: 3px 6px; text-align: center;">Hasil Recheck</th>
              </tr>
            </thead>
            <tbody>
              ${res.skippedIngredients.map(item => {
                const isSame = item.isQtySame !== false;
                return `
                <tr style="background: ${isSame ? '#fff' : '#fffbeb'}">
                  <td style="padding: 3px 6px;"><b>${item.bahan || item.item}</b></td>
                  <td style="padding: 3px 6px; text-align: right; color: ${isSame ? '#334155' : '#b45309'}; font-weight: bold;">${item.webQty !== undefined && item.webQty !== null ? item.webQty : '-'}</td>
                  <td style="padding: 3px 6px; text-align: right; color: #15803d; font-weight: bold;">${item.gramasi ?? item.qty ?? '-'}</td>
                  <td style="padding: 3px 6px; text-align: center;">${item.satuan || item.webUom || '-'}</td>
                  <td style="padding: 3px 6px; text-align: center; font-weight: bold; color: ${isSame ? '#15803d' : '#b45309'};">
                    ${isSame ? '✓ Qty Sesuai' : '⚠️ Qty Beda!'}
                  </td>
                </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${res.excludedIngredients && res.excludedIngredients.length > 0 ? `
        <div class="skipped-box" style="border-color: #f59e0b; background: #fffbeb;">
          <b style="color: #b45309">🛡️ Bahan yang dilewati karena aturan Exclude:</b><br>
          ${res.excludedIngredients.map(item => item.bahan || item.item).join(', ')}
        </div>
      ` : ''}

      ${res.skippedIngredients && res.skippedIngredients.length > 0 ? `
        <div class="skipped-box">
          <b>Bahan yang dilewati karena sudah ada di ESB:</b><br>
          ${res.skippedIngredients.map(item => item.bahan || item.item).join(', ')}
        </div>
      ` : ''}
    </div>
    `;
  }).join('')}

  <script>
    // Otomatis buka dialog Save as PDF / Print
    window.onload = function() {
      window.print();
    };
  </script>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  return (
    <section className="card" style={{ border: '2px solid #2563eb', background: '#f8fafc' }}>
      <div className="card-header" style={{ borderBottom: '1px solid #cbd5e1', paddingBottom: '8px' }}>
        <div>
          <h2 className="card-title" style={{ color: '#1e40af' }}>
            🖨️ Hasil Eksekusi BOM Menu
          </h2>
          <span style={{ fontSize: '12px', color: '#64748b' }}>
            Waktu: {new Date(report.executedAt).toLocaleString('id-ID')} | Total Menu: {report.totalMenus}
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-success"
            style={{ padding: '6px 14px', fontSize: '13px', fontWeight: 'bold', background: '#16a34a', color: '#fff', border: 'none' }}
            onClick={() => exportReportToExcel(report)}
            title="Download hasil injeksi ke format Excel (.xls multi-sheet lengkap dengan format dan warna)"
          >
            📊 Download Excel (.xls)
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '6px 14px', fontSize: '13px', fontWeight: 'bold' }}
            onClick={handlePrintPdfResultOnly}
            title="Cetak atau simpan hasil injeksi ke PDF"
          >
            📄 Download PDF
          </button>
          <button
            type="button"
            className="btn"
            style={{ padding: '6px 12px', fontSize: '13px', background: '#fff' }}
            onClick={() => exportReportToCsv(report)}
            title="Download data bahan mentah ke CSV"
          >
            📑 CSV
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '12px' }}>
        {report.results.map((res, idx) => {
          let badgeEl = <span className="badge badge-error">❌ {res.status}</span>;
          if (res.status === 'Success') {
            badgeEl = <span className="badge badge-success" style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #86efac', fontWeight: 'bold' }}>✓ Sukses Ditambahkan</span>;
          } else if (res.status.includes('Sesuai') || res.status === 'Completed (All Items Exist/Excluded)' || res.status === 'Completed (All Items Exist)') {
            badgeEl = <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', fontWeight: 'bold' }}>ℹ️ Lengkap &amp; Sesuai</span>;
          } else if (res.status.includes('Qty Beda')) {
            badgeEl = <span className="badge" style={{ background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a', fontWeight: 'bold' }}>⚠️ Lengkap (Qty Beda)</span>;
          } else if (res.status.includes('Exist') || res.status.includes('Completed')) {
            badgeEl = <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', fontWeight: 'bold' }}>ℹ️ Sudah Lengkap</span>;
          } else if (res.status === 'Partial Success') {
            badgeEl = <span className="badge" style={{ background: '#fef9c3', color: '#a16207', border: '1px solid #fde047', fontWeight: 'bold' }}>⚠️ Sebagian Sukses</span>;
          } else if (res.status === 'Dry Run Completed') {
            badgeEl = <span className="badge" style={{ background: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe' }}>🔍 Dry Run</span>;
          }

          return (
            <div
              key={idx}
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '6px',
                padding: '12px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontWeight: 'bold', fontSize: '14px' }}>
                  {res.menuNo ? `#${res.menuNo} - ` : ''}
                  {res.menuName}
                </span>
                {badgeEl}
              </div>

              {/* Summary Counts */}
              <div style={{ display: 'flex', gap: '12px', fontSize: '12px', marginBottom: '8px', color: '#475569', flexWrap: 'wrap' }}>
                <span>Total Bahan di JSON: <strong>{res.totalIngredients}</strong></span>
                <span style={{ color: '#15803d' }}>Berhasil Ditambahkan: <strong>{res.addedIngredients?.length || 0}</strong></span>
                <span style={{ color: '#047857' }}>Bahan Diedit (Gramasi): <strong>{res.updatedIngredients?.length || 0}</strong></span>
                <span style={{ color: '#0369a1' }}>Sudah Sesuai: <strong>{res.skippedIngredients?.length || 0}</strong></span>
                <span style={{ color: '#b45309' }}>Dilewati (Exclude): <strong>{res.excludedIngredients?.length || 0}</strong></span>
                {res.failedIngredients?.length > 0 && (
                  <span style={{ color: '#b91c1c' }}>Gagal: <strong>{res.failedIngredients.length}</strong></span>
                )}
              </div>

              {/* Rincian Bahan yang Berhasil Diedit / Diperbarui Gramasinya */}
              {res.updatedIngredients && res.updatedIngredients.length > 0 && (
                <div style={{ marginTop: '8px', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '8px', borderRadius: '4px' }}>
                  <div style={{ fontSize: '12px', fontWeight: '600', color: '#047857', marginBottom: '4px' }}>
                    ✏️ Bahan yang Berhasil Diedit &amp; Diperbarui Gramasinya ({res.updatedIngredients.length}):
                  </div>
                  <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse', background: '#fff' }}>
                    <thead>
                      <tr style={{ background: '#d1fae5' }}>
                        <th style={{ padding: '4px 8px', border: '1px solid #a7f3d0', textAlign: 'left' }}>Nama Bahan</th>
                        <th style={{ padding: '4px 8px', border: '1px solid #a7f3d0', textAlign: 'right' }}>Qty Lama (ESB)</th>
                        <th style={{ padding: '4px 8px', border: '1px solid #a7f3d0', textAlign: 'right' }}>Qty Baru (Target)</th>
                        <th style={{ padding: '4px 8px', border: '1px solid #a7f3d0', textAlign: 'center' }}>Satuan</th>
                        <th style={{ padding: '4px 8px', border: '1px solid #a7f3d0', textAlign: 'center' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {res.updatedIngredients.map((item, uIdx) => (
                        <tr key={uIdx}>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0' }}><b>{item.bahan || item.item}</b></td>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0', textAlign: 'right', color: '#b45309' }}>{item.oldQty}</td>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 'bold', color: '#15803d' }}>
                            {item.newQty}
                          </td>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0', textAlign: 'center' }}>{item.satuan || '-'}</td>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0', textAlign: 'center' }}>
                            <span style={{ color: '#15803d', fontWeight: 'bold', background: '#dcfce7', padding: '1px 6px', borderRadius: '3px' }}>
                              ✓ Diperbarui
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Rincian Bahan yang Berhasil Ditambahkan */}
              {res.addedIngredients && res.addedIngredients.length > 0 && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ fontSize: '12px', fontWeight: '600', color: '#15803d', marginBottom: '4px' }}>
                    ✓ Bahan yang Baru Ditambahkan ke Web:
                  </div>
                  <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse', border: '1px solid #e2e8f0' }}>
                    <thead>
                      <tr style={{ background: '#f1f5f9' }}>
                        <th style={{ padding: '4px 8px', border: '1px solid #e2e8f0' }}>Nama Bahan</th>
                        <th style={{ padding: '4px 8px', border: '1px solid #e2e8f0', textAlign: 'right' }}>Gramasi / Qty</th>
                        <th style={{ padding: '4px 8px', border: '1px solid #e2e8f0' }}>Satuan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {res.addedIngredients.map((item, iIdx) => (
                        <tr key={iIdx}>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0' }}>{item.bahan || item.item}</td>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 'bold' }}>
                            {item.gramasi ?? item.qty}
                          </td>
                          <td style={{ padding: '4px 8px', border: '1px solid #e2e8f0' }}>{item.satuan || item.unit || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Bahan yang sudah ada di web & Hasil Recheck Qty */}
              {res.skippedIngredients && res.skippedIngredients.length > 0 && (
                <div style={{ marginTop: '8px', background: '#f0f9ff', border: '1px solid #bae6fd', padding: '8px', borderRadius: '4px' }}>
                  <div style={{ fontSize: '12px', fontWeight: '600', color: '#0369a1', marginBottom: '4px' }}>
                    📋 Bahan Sudah Ada di Web &amp; Hasil Recheck Qty ({res.skippedIngredients.length}):
                  </div>
                  <table style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse', background: '#fff' }}>
                    <thead>
                      <tr style={{ background: '#e0f2fe' }}>
                        <th style={{ padding: '3px 6px', textAlign: 'left', border: '1px solid #bae6fd' }}>Bahan</th>
                        <th style={{ padding: '3px 6px', textAlign: 'right', border: '1px solid #bae6fd' }}>Qty di ESB</th>
                        <th style={{ padding: '3px 6px', textAlign: 'right', border: '1px solid #bae6fd' }}>Target JSON</th>
                        <th style={{ padding: '3px 6px', textAlign: 'center', border: '1px solid #bae6fd' }}>Satuan</th>
                        <th style={{ padding: '3px 6px', textAlign: 'center', border: '1px solid #bae6fd' }}>Hasil Recheck</th>
                      </tr>
                    </thead>
                    <tbody>
                      {res.skippedIngredients.map((item, sIdx) => {
                        const isSame = item.isQtySame !== false;
                        return (
                          <tr key={sIdx} style={{ background: isSame ? '#fff' : '#fffbeb' }}>
                            <td style={{ padding: '3px 6px', border: '1px solid #e2e8f0' }}><b>{item.bahan || item.item}</b></td>
                            <td style={{ padding: '3px 6px', textAlign: 'right', border: '1px solid #e2e8f0', fontWeight: 'bold', color: isSame ? '#334155' : '#b45309' }}>
                              {item.webQty !== undefined && item.webQty !== null ? item.webQty : '-'}
                            </td>
                            <td style={{ padding: '3px 6px', textAlign: 'right', border: '1px solid #e2e8f0', fontWeight: 'bold', color: '#15803d' }}>
                              {item.gramasi ?? item.qty ?? '-'}
                            </td>
                            <td style={{ padding: '3px 6px', textAlign: 'center', border: '1px solid #e2e8f0' }}>{item.satuan || item.webUom || '-'}</td>
                            <td style={{ padding: '3px 6px', textAlign: 'center', border: '1px solid #e2e8f0', fontWeight: 'bold', color: isSame ? '#15803d' : '#b45309' }}>
                              {isSame ? '✓ Qty Sesuai' : '⚠️ Qty Beda!'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Bahan yang di-exclude */}
              {res.excludedIngredients && res.excludedIngredients.length > 0 && (
                <div style={{ marginTop: '8px', fontSize: '11px', color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', padding: '6px 8px', borderRadius: '4px' }}>
                  <strong>🛡️ Bahan yang dilewati karena aturan Exclude ({res.excludedIngredients.length}):</strong>{' '}
                  {res.excludedIngredients.map((item) => item.bahan || item.item).join(', ')}
                </div>
              )}

              {/* Bahan yang dilewati */}
              {res.skippedIngredients && res.skippedIngredients.length > 0 && (
                <div style={{ marginTop: '8px', fontSize: '11px', color: '#64748b' }}>
                  <strong>Bahan yang sudah ada sebelumnya di ESB (dilewati):</strong>{' '}
                  {res.skippedIngredients.map((item) => item.bahan || item.item).join(', ')}
                </div>
              )}

              {/* Item di ESB yang TIDAK ADA di JSON / Duplikat di ESB */}
              {((res.extraWebItems && res.extraWebItems.length > 0) || (res.duplicateWebItems && res.duplicateWebItems.length > 0)) && (
                <div style={{ marginTop: '8px', fontSize: '12px', color: '#9a3412', background: '#fff7ed', border: '1px solid #fdba74', padding: '6px 8px', borderRadius: '4px' }}>
                  {res.duplicateWebItems && res.duplicateWebItems.length > 0 && (
                    <div style={{ marginBottom: res.extraWebItems?.length ? '4px' : 0 }}>
                      <strong>⚠️ Peringatan Bahan DOUBLE di ESB ({res.duplicateWebItems.length}):</strong>{' '}
                      {res.duplicateWebItems.map((d) => `${d.bahan} (${d.count}x)`).join(', ')}
                    </div>
                  )}
                  {res.extraWebItems && res.extraWebItems.length > 0 && (
                    <div>
                      <strong>🔍 Item di ESB tapi TIDAK ADA di JSON ({res.extraWebItems.length}):</strong>{' '}
                      {res.extraWebItems.map((e) => `${e.bahan} (${e.qty ?? '-'} ${e.satuan || ''})`.trim()).join(', ')}
                    </div>
                  )}
                </div>
              )}

              {/* Bahan yang tidak dimasukkan / gagal */}
              {res.failedIngredients && res.failedIngredients.length > 0 && (
                <div style={{ marginTop: '8px', fontSize: '12px', color: '#b91c1c', background: '#fee2e2', padding: '6px', borderRadius: '4px' }}>
                  <strong>⚠️ Tidak Dimasukkan (Tidak Ada Nama Persis di ESB) / Gagal:</strong>
                  {res.failedIngredients.map((fail, fIdx) => (
                    <div key={fIdx}>• {fail.bahan || 'Menu'}: {fail.error}</div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
