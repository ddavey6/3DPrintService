import { formatCad } from '@cv3dp/core';
import { usePublicConfig } from '../context/ConfigContext.tsx';

export function PoliciesPage() {
  const { config } = usePublicConfig();
  const { pricing, business } = config;

  return (
    <div className="stack-lg" style={{ maxWidth: '800px', margin: '0 auto' }}>
      <div className="section-header" style={{ marginBottom: 0 }}>
        <h1>Policies &amp; Terms</h1>
        <p className="muted">
          Clear, configurable policies for {business.businessName} ({business.publicPickupArea}).
        </p>
      </div>

      <section className="panel stack-sm" aria-label="At a glance studio rules">
        <h2>At a Glance — Plain-English Studio Rules</h2>
        <div className="grid-2" style={{ gap: '12px' }}>
          <div className="panel-subtle stack-sm" style={{ gap: '4px' }}>
            <strong className="small">Free Quotes &amp; Review</strong>
            <span className="xsmall muted">Send a ready-to-print 3D file or model link (we don't offer custom CAD design). We review your model and confirm print data before issuing a binding quote.</span>
          </div>
          <div className="panel-subtle stack-sm" style={{ gap: '4px' }}>
            <strong className="small">Local Pickup Only (No Shipping)</strong>
            <span className="xsmall muted">Free pickup in {business.publicPickupArea}. Street address is shared only after deposit and inspection.</span>
          </div>
          <div className="panel-subtle stack-sm" style={{ gap: '4px' }}>
            <strong className="small">Simple Deposits</strong>
            <span className="xsmall muted">
              Standard prints: {pricing.rules.standardDepositPercent}% or {formatCad(pricing.rules.standardDepositMinCents)} (whichever is greater). Special-order filament: {pricing.rules.specialOrderDepositPercent}% or procurement cost. Rush: {pricing.rules.rushDepositPercent}%.
            </span>
          </div>
          <div className="panel-subtle stack-sm" style={{ gap: '4px' }}>
            <strong className="small">BC Cancellation Rights</strong>
            <span className="xsmall muted">Cancel for a refund before printing or special-order filament purchase begins (BC consumer rules apply).</span>
          </div>
          <div className="panel-subtle stack-sm" style={{ gap: '4px' }}>
            <strong className="small">{business.pickupDeadlineDays}-Day Pickup Window</strong>
            <span className="xsmall muted">Completed orders are held for {business.pickupDeadlineDays} days unless we arrange an extension together.</span>
          </div>
          <div className="panel-subtle stack-sm" style={{ gap: '4px' }}>
            <strong className="small">Private Files</strong>
            <span className="xsmall muted">Uploaded models stay private. After 30 days they are eligible for manual removal by the studio.</span>
          </div>
        </div>
      </section>

      <div className="stack">
        {business.policies.map((policy) => (
          <article key={policy.slug} className="policy-item" id={policy.slug}>
            <h2>{policy.title}</h2>
            <p>{policy.content}</p>
          </article>
        ))}
      </div>

      <div className="callout small muted">
        <strong>Note:</strong> Policies shown here are configurable by the business owner in Admin Settings. Local municipal business licensing, GST/PST registration, and consumer contract requirements should be reviewed with qualified BC professionals prior to public commercial launch.
      </div>
    </div>
  );
}
