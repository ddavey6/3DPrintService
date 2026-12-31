import { useId, useRef } from 'react';
import { usePublicConfig } from '../context/ConfigContext.tsx';

// Qualitative guidance, not engineering ratings. Keep keys aligned with public material codes.
// Reference: Bambu Lab Filament Guide (manufacturer data sheets vary by grade).
const GUIDE: Record<string, { uses: string; qualities: string }> = {
  PLA_BASIC: { uses: 'Decor, organizers, everyday prints', qualities: 'Firm and economical; avoid hot cars and strong impacts.' },
  PLA_MATTE: { uses: 'Gifts, displays, decorative pieces', qualities: 'Smooth, low-shine look that hides layer lines; avoid heat.' },
  PLA_SILK: { uses: 'Trophies, ornaments, display pieces', qualities: 'Glossy, metallic-like finish; best for looks, not stressed parts.' },
  PETG_BASIC_HF: { uses: 'Brackets, clips, practical parts', qualities: 'Tougher in everyday use and better with warmth and moisture than PLA.' },
  PETG_TRANSLUCENT: { uses: 'Light covers, see-through accents', qualities: 'Light passes through; tough like PETG, but not glass-clear.' },
  ABS: { uses: 'Housings, durable indoor parts', qualities: 'Handles impact and higher heat; not ideal for long-term sun exposure.' },
  ASA: { uses: 'Outdoor mounts, garden accessories', qualities: 'Resists sun and weather; handles higher heat than PLA.' },
  PLA_CF: { uses: 'Rigid display parts, light-duty fixtures', qualities: 'Carbon fibre adds stiffness and a textured finish; still limited by PLA’s heat resistance.' },
  PETG_CF: { uses: 'Rigid brackets, functional fixtures', qualities: 'Stiffer than regular PETG; better heat and moisture resistance than PLA.' },
  TPU: { uses: 'Bumpers, soft grips, flexible parts', qualities: 'Rubber-like and bendable; not for parts that must stay rigid.' },
  PC: { uses: 'Tough housings, heat-exposed parts', qualities: 'High heat and impact resistance; suitability depends on the part design.' },
  PA_CF: { uses: 'Demanding jigs, mechanical fixtures', qualities: 'Stiff carbon-fibre nylon with high heat resistance; properties vary with moisture and grade.' },
};

export function FilamentComparison() {
  const { config } = usePublicConfig();
  const materials = config.pricing.rules.materials.filter((material) => material.active);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="btn btn-secondary btn-sm filament-compare-trigger"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <span className="filament-compare-info" aria-hidden="true">i</span>
        Compare filaments
      </button>
      <dialog
        ref={dialog}
        className="filament-compare-dialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onClose={() => trigger.current?.focus()}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="filament-compare-panel">
          <header className="filament-compare-header">
            <h2 id={titleId}>Compare filaments</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </header>
          <div className="filament-compare-content">
            <p id={descriptionId} className="small muted">
              Choose PLA for most indoor prints, PETG for everyday functional parts,
              ASA for outdoor use, or TPU when you need flexibility.
            </p>
            <table className="filament-compare-table">
              <thead>
                <tr><th scope="col">Filament</th><th scope="col">Best for</th><th scope="col">Key qualities</th></tr>
              </thead>
              <tbody>
                {materials.map((material) => {
                  const guide = GUIDE[material.code];
                  return (
                    <tr key={material.code}>
                      <th scope="row">{material.name}</th>
                      <td>{guide?.uses ?? 'Ask us about your project'}</td>
                      <td>{guide?.qualities ?? (material.description || 'We can help you choose.')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="small muted">
              General guidance only. Actual strength and heat resistance depend on the exact filament, print design and conditions.
              Not sure? Tell us what the part will be used for in your quote request and we can recommend a material.
            </p>
          </div>
        </div>
      </dialog>
    </>
  );
}
