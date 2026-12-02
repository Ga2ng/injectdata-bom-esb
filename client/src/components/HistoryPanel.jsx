import { useState } from 'react';
import { exportHistoryToExcel } from '../utils/excelExporter.js';

function formatDateTime(isoString) {
  if (!isoString) return '-';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString('id-ID');
}

function renderHistoryBadge(status) {
  if (status === 'Success') {
    return (
      <span className="badge" style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #86efac', fontWeight: 'bold' }}>
        ✓ Sukses
      </span>
    );
  }
  if (status.includes('Sesuai') || status === 'Completed (All Items Exist/Excluded)' || status === 'Completed (All Items Exist)') {
    return (
      <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', fontWeight: 'bold' }}>
        ℹ️ Lengkap &amp; Sesuai
      </span>
    );
  }
  if (status.includes('Qty Beda')) {
    return (
      <span className="badge" style={{ background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a', fontWeight: 'bold' }}>
        ⚠️ Lengkap (Qty Beda)
      </span>
    );
  }
  if (status.includes('Exist') || status.includes('Completed')) {
    return (
      <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', fontWeight: 'bold' }}>
        ℹ️ Sudah Lengkap
      </span>
    );
  }
  if (status === 'Partial Success') {
    return (
      <span className="badge" style={{ background: '#fef9c3', color: '#a16207', border: '1px solid #fde047', fontWeight: 'bold' }}>
        ⚠️ Sebagian Sukses
      </span>
    );
  }
  if (status === 'Dry Run Completed') {
    return (
      <span className="badge" style={{ background: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe', fontWeight: 'bold' }}>
        🔍 Dry Run
      </span>
    );
  }
  return <span className="badge badge-error">❌ {status}</span>;
}

export function HistoryPanel({ historyList = [], onRefresh }) {
  const [expandedId, setExpandedId] = useState(null);
  const [filterStatus, setFilterStatus] = useState('ALL'); // ALL | Success | Exist | Failed

  const toggleExpand = (id) => {
    setExpandedId(expandedId === id ? null : id);
  };

  const filteredHistory = historyList.filter((item) => {
    if (filterStatus === 'ALL') return true;
    if (filterStatus === 'Success') return item.status === 'Success' || item.status === 'Partial Success';
    if (filterStatus === 'Exist') return item.status.includes('Exist') || item.status.includes('Completed');
    if (filterStatus === 'Failed') return item.status === 'Failed' || item.status === 'Error';
    return true;
  });

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">📜 HISTORY (Riwayat Injeksi Menu)</h2>
          <span style={{ fontSize: '12px', color: '#6b7280' }}>
            Rekap hasil rapi eksekusi menu: bahan yang ditambahkan, recheck Qty yang sudah ada di web, dan status menu
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            style={{ padding: '4px 8px', fontSize: '12px', borderRadius: '4px', border: '1px solid #cbd5e1' }}
          >
            <option value="ALL">Semua Riwayat ({historyList.length})</option>
            <option value="Success">Bahan Baru Ditambahkan</option>
            <option value="Exist">Sudah Lengkap di Web</option>
            <option value="Failed">Hanya Gagal</option>
          </select>
          {historyList.length > 0 && (
            <button
              type="button"
              className="btn"
              style={{ padding: '4px 10px', fontSize: '12px', background: '#f0fdf4', color: '#15803d', borderColor: '#86efac', fontWeight: 'bold' }}
              onClick={() => exportHistoryToExcel(filteredHistory)}
              title="Download riwayat injeksi ini ke file Excel (.xls)"
            >
              📊 Export ke Excel
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              className="btn"
              style={{ padding: '4px 8px', fontSize: '12px' }}
              onClick={onRefresh}
            >
              🔄 Refresh
            </button>
          )}
        </div>
      </div>

      <div style={{ maxHeight: '380px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '6px' }}>
        {filteredHistory.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
            Belum ada riwayat eksekusi injeksi menu yang tercatat.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #cbd5e1' }}>
                <th style={{ padding: '8px 12px' }}>Waktu</th>
                <th style={{ padding: '8px 12px' }}>Nama Menu</th>
                <th style={{ padding: '8px 12px', textAlign: 'center' }}>Status</th>
                <th style={{ padding: '8px 12px', textAlign: 'center' }}>Ditambahkan</th>
                <th style={{ padding: '8px 12px', textAlign: 'center' }}>Sudah Ada</th>
                <th style={{ padding: '8px 12px', textAlign: 'center' }}>🛡️ Excluded</th>
                <th style={{ padding: '8px 12px', textAlign: 'center' }}>Gagal</th>
                <th style={{ padding: '8px 12px', textAlign: 'right' }}>Rincian</th>
              </tr>
            </thead>
            <tbody>
              {filteredHistory.map((item) => {
                const isExpanded = expandedId === item.id;
                const details = item.details || {};

                // Filter bahan excluded vs bahan yang sudah ada
                const explicitExcluded = Array.isArray(details.excludedIngredients) ? details.excludedIngredients : [];
                const legacyExcluded = (details.skippedIngredients || []).filter((s) => s.alasan && s.alasan.toLowerCase().includes('exclude'));
                const allExcluded = explicitExcluded.length > 0 ? explicitExcluded : legacyExcluded;
                const excludedCount = Number(item.excluded_count) || allExcluded.length;

                const alreadyOnWeb = (details.skippedIngredients || []).filter((s) => !s.alasan || !s.alasan.toLowerCase().includes('exclude'));
                const alreadyOnWebCount = explicitExcluded.length > 0 ? (item.skipped_count || 0) : alreadyOnWeb.length;

                return (
                  <>
                    <tr
                      key={item.id}
                      style={{
                        borderBottom: '1px solid #e2e8f0',
                        background: isExpanded ? '#f1f5f9' : '#fff',
                      }}
                    >
                      <td style={{ padding: '8px 12px', color: '#64748b', fontSize: '12px' }}>
                        {formatDateTime(item.executed_at)}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <div style={{ fontWeight: 'bold' }}>
                          {item.menu_no ? `#${item.menu_no} - ` : ''}{item.menu_name}
                        </div>
                        {details.menuDisplayName && details.menuDisplayName !== item.menu_name && (
                          <div style={{ fontSize: '11px', color: '#64748b' }}>
                            Resep: {details.menuDisplayName}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                        {renderHistoryBadge(item.status)}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'center', color: '#15803d', fontWeight: 'bold' }}>
                        +{item.added_count}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'center', color: '#0369a1', fontWeight: alreadyOnWebCount > 0 ? 'bold' : 'normal' }}>
                        {alreadyOnWebCount}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                        {excludedCount > 0 ? (
                          <span style={{ background: '#fef3c7', color: '#b45309', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', fontSize: '11px' }}>
                            🛡️ {excludedCount}
                          </span>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>0</span>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'center', color: item.failed_count > 0 ? '#b91c1c' : '#64748b' }}>
                        {item.failed_count}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '2px 8px', fontSize: '11px' }}
                          onClick={() => toggleExpand(item.id)}
                        >
                          {isExpanded ? 'Tutup ▲' : 'Lihat Bahan ▼'}
                        </button>
                      </td>
                    </tr>

                    {/* Rincian Expandable per Menu */}
                    {isExpanded && (
                      <tr style={{ background: '#f8fafc', borderBottom: '2px solid #cbd5e1' }}>
                        <td colSpan="8" style={{ padding: '12px 16px' }}>
                          <div style={{ fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            {/* Bahan yang berhasil ditambahkan */}
                            {details.addedIngredients && details.addedIngredients.length > 0 && (
                              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '8px 12px', borderRadius: '4px' }}>
                                <strong style={{ color: '#15803d' }}>✓ Bahan yang Baru Ditambahkan ke Web ({details.addedIngredients.length}):</strong>
                                <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                                  {details.addedIngredients.map((b, bIdx) => (
                                    <li key={bIdx}>
                                      <b>{b.bahan || b.item}</b> &mdash; Qty: {b.gramasi ?? b.qty} {b.satuan || b.unit || ''}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {/* Bahan yang berhasil diedit / diperbarui gramasinya */}
                            {details.updatedIngredients && details.updatedIngredients.length > 0 && (
                              <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '8px 12px', borderRadius: '4px' }}>
                                <strong style={{ color: '#047857' }}>✏️ Bahan yang Berhasil Diedit &amp; Diperbarui Gramasinya ({details.updatedIngredients.length}):</strong>
                                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '6px', fontSize: '11px', background: '#fff' }}>
                                  <thead>
                                    <tr style={{ background: '#d1fae5', borderBottom: '1px solid #a7f3d0' }}>
                                      <th style={{ padding: '4px 8px', textAlign: 'left' }}>Nama Bahan</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'right' }}>Qty Lama (ESB)</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'right' }}>Qty Baru (Target JSON)</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'center' }}>Satuan</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'center' }}>Status Edit</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {details.updatedIngredients.map((u, uIdx) => (
                                      <tr key={uIdx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                                        <td style={{ padding: '4px 8px', fontWeight: 'bold' }}>{u.bahan}</td>
                                        <td style={{ padding: '4px 8px', textAlign: 'right', color: '#b45309' }}>{u.oldQty}</td>
                                        <td style={{ padding: '4px 8px', textAlign: 'right', fontWeight: 'bold', color: '#15803d' }}>{u.newQty}</td>
                                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>{u.satuan}</td>
                                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                                          <span style={{ color: '#15803d', fontWeight: 'bold', background: '#dcfce7', padding: '1px 6px', borderRadius: '3px' }}>
                                            ✓ Berhasil Diperbarui
                                          </span>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {/* Bahan yang sudah ada di web & Hasil Recheck Qty */}
                            {alreadyOnWeb.length > 0 && (
                              <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', padding: '8px 12px', borderRadius: '4px' }}>
                                <strong style={{ color: '#0369a1' }}>
                                  ℹ️ Bahan yang Sudah Ada di Web &amp; Hasil Recheck Qty ({alreadyOnWeb.length}):
                                </strong>
                                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '6px', fontSize: '11px', background: '#fff' }}>
                                  <thead>
                                    <tr style={{ background: '#e0f2fe', borderBottom: '1px solid #bae6fd' }}>
                                      <th style={{ padding: '4px 8px', textAlign: 'left' }}>Bahan</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'right' }}>Qty di ESB</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'right' }}>Target JSON</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'center' }}>Satuan</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'center' }}>Hasil Recheck</th>
                                      <th style={{ padding: '4px 8px', textAlign: 'left' }}>Keterangan</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {alreadyOnWeb.map((b, bIdx) => {
                                      const isSame = b.isQtySame !== false;
                                      const webQty = b.webQty !== undefined && b.webQty !== null ? b.webQty : '-';
                                      const targetQty = b.gramasi ?? b.qty ?? '-';
                                      const unit = b.satuan || b.webUom || '';
                                      return (
                                        <tr key={bIdx} style={{ borderBottom: '1px solid #e2e8f0', background: isSame ? '#fff' : '#fffbeb' }}>
                                          <td style={{ padding: '4px 8px', fontWeight: 'bold' }}>{b.bahan || b.item}</td>
                                          <td style={{ padding: '4px 8px', textAlign: 'right', fontWeight: 'bold', color: isSame ? '#334155' : '#b45309' }}>
                                            {webQty}
                                          </td>
                                          <td style={{ padding: '4px 8px', textAlign: 'right', fontWeight: 'bold', color: '#15803d' }}>
                                            {targetQty}
                                          </td>
                                          <td style={{ padding: '4px 8px', textAlign: 'center' }}>{unit}</td>
                                          <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                                            {isSame ? (
                                              <span style={{ color: '#15803d', fontWeight: 'bold' }}>✓ Qty Sesuai</span>
                                            ) : (
                                              <span style={{ color: '#b45309', fontWeight: 'bold', background: '#fef3c7', padding: '1px 5px', borderRadius: '3px' }}>
                                                ⚠️ Qty Beda!
                                              </span>
                                            )}
                                          </td>
                                          <td style={{ padding: '4px 8px', color: '#64748b' }}>{b.alasan || 'Sudah ada di web'}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {/* Bahan yang di-exclude */}
                            {allExcluded.length > 0 && (
                              <div style={{ background: '#fffbeb', border: '1px solid #fde68a', padding: '8px 12px', borderRadius: '4px' }}>
                                <strong style={{ color: '#b45309' }}>🛡️ Bahan yang Di-Exclude / Dilewati Aturan ({allExcluded.length}):</strong>
                                <div style={{ marginTop: '4px', color: '#92400e' }}>
                                  {allExcluded.map((b, bIdx) => (
                                    <span key={bIdx} style={{ display: 'inline-block', background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: '3px', padding: '2px 6px', margin: '2px 4px 2px 0', fontSize: '11px' }}>
                                      {b.bahan || b.item || b}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Item di ESB yang TIDAK ADA di JSON / Terdeteksi Duplikat di ESB */}
                            {((details.extraWebItems && details.extraWebItems.length > 0) || (details.duplicateWebItems && details.duplicateWebItems.length > 0)) && (
                              <div style={{ background: '#fff7ed', border: '1px solid #fdba74', padding: '8px 12px', borderRadius: '4px', color: '#9a3412' }}>
                                {details.duplicateWebItems && details.duplicateWebItems.length > 0 && (
                                  <div style={{ marginBottom: details.extraWebItems?.length ? '6px' : 0 }}>
                                    <strong>⚠️ Peringatan Bahan DOUBLE / Duplikat di ESB ({details.duplicateWebItems.length}):</strong>{' '}
                                    {details.duplicateWebItems.map((d) => `${d.bahan} (${d.count}x)`).join(', ')}
                                  </div>
                                )}
                                {details.extraWebItems && details.extraWebItems.length > 0 && (
                                  <div>
                                    <strong>🔍 Item Ada di ESB tapi TIDAK ADA di JSON ({details.extraWebItems.length}):</strong>{' '}
                                    {details.extraWebItems.map((e) => `${e.bahan} (${e.qty ?? '-'} ${e.satuan || ''})`.trim()).join(', ')}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Bahan yang gagal / tidak ditemukan persis di ESB */}
                            {details.failedIngredients && details.failedIngredients.length > 0 && (
                              <div style={{ color: '#b91c1c', background: '#fee2e2', border: '1px solid #fecaca', padding: '8px 12px', borderRadius: '4px' }}>
                                <strong>⚠️ Tidak Dimasukkan / Gagal ({details.failedIngredients.length}):</strong>
                                {details.failedIngredients.map((f, fIdx) => (
                                  <div key={fIdx} style={{ marginTop: '2px' }}>• {f.bahan || 'Menu'}: {f.error}</div>
                                ))}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

