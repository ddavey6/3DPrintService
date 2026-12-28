import { useEffect, useState } from 'react';
import { formatCad } from '@cv3dp/core';
import { api, type AdminPrinterInfo } from '../../api/client.ts';

export function AdminPrintersPage() {
  const [printers, setPrinters] = useState<AdminPrinterInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getPrinters()
      .then((res) => setPrinters(res.printers))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load printers.'));
  }, []);

  if (error) return <div className="callout callout-danger">{error}</div>;

  return (
    <div className="stack-lg">
      <div>
        <h1>Printers</h1>
        <p className="small muted">
          Workshop printer records. Live read-only Bambu Lab MQTT monitoring is planned for the Stage 5 PoC.
        </p>
      </div>

      <div className="grid-2">
        {printers.map((p) => {
          const depPerHr =
            p.usefulHours > 0
              ? Math.round((p.purchaseCostCents - p.residualValueCents) / p.usefulHours)
              : 0;
          return (
            <div key={p.id} className="panel stack-sm">
              <div className="row-between">
                <h2>{p.name}</h2>
                <span className="badge badge-ok">{p.availabilityStatus}</span>
              </div>
              <p className="small muted">{p.notes}</p>
              <ul className="spec-list">
                <li>
                  <span className="spec-label">Single-nozzle volume</span>
                  <span className="spec-value">
                    {p.buildVolumeSingle.x}×{p.buildVolumeSingle.y}×{p.buildVolumeSingle.z} mm
                  </span>
                </li>
                {p.buildVolumeDual && (
                  <li>
                    <span className="spec-label">Dual-nozzle intersection</span>
                    <span className="spec-value">
                      {p.buildVolumeDual.x}×{p.buildVolumeDual.y}×{p.buildVolumeDual.z} mm
                    </span>
                  </li>
                )}
                <li>
                  <span className="spec-label">Enclosure / Chamber</span>
                  <span className="spec-value">
                    {p.isEnclosed ? `Yes (${p.maxChamberTempC} °C)` : 'Open frame'}
                  </span>
                </li>
                <li>
                  <span className="spec-label">AMS</span>
                  <span className="spec-value">{p.amsModel ?? 'External spool'}</span>
                </li>
                <li>
                  <span className="spec-label">Est. power / Depreciation</span>
                  <span className="spec-value">
                    {p.wattsEstimate} W · {formatCad(depPerHr)}/hr
                  </span>
                </li>
              </ul>
              <div className="xsmall soft">
                Supported: {p.supportedMaterials.join(', ')}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
