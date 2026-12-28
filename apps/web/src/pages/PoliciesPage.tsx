import { usePublicConfig } from '../context/ConfigContext.tsx';

export function PoliciesPage() {
  const { config } = usePublicConfig();

  return (
    <div className="stack-lg" style={{ maxWidth: '800px', margin: '0 auto' }}>
      <div className="section-header" style={{ marginBottom: 0 }}>
        <h1>Policies &amp; Terms</h1>
        <p className="muted">
          Clear, configurable policies for {config.business.businessName} ({config.business.publicPickupArea}).
        </p>
      </div>

      <div className="stack">
        {config.business.policies.map((policy) => (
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
