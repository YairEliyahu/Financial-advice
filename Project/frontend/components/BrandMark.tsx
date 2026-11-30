import { productName, productTagline } from '../../shared/labels';

export function BrandMark({ phone }: { phone?: string }) {
  return (
    <div className="brand-lockup">
      <strong className="brand-name">{productName}</strong>
      <p className="brand-tagline">{productTagline}</p>
      {phone ? <p className="brand-phone">{phone}</p> : null}
    </div>
  );
}
