'use client';

import { labels } from '../../shared/labels';
import { useClientCommissions } from '../hooks/useAppData';
import { formatDate } from '../lib/format';
import type { ClientCommissionDeal, ClientCommissionRow } from '../lib/types';
import { HelpTip } from './HelpTip';
import { LoadingIndicator } from './LoadingIndicator';

const text = labels.clientCard;

function AmountCell({
  kind,
  label,
  note,
  explanation,
}: {
  kind: 'amount' | 'dash' | 'zero';
  label: string | null;
  note: string | null;
  explanation?: string | null;
}) {
  if (kind === 'dash') {
    return (
      <span className="commission-amount">
        —
        {note ? <HelpTip text={note} /> : null}
      </span>
    );
  }
  return (
    <span className="commission-amount">
      {label ?? '₪0.00'}
      {note || explanation ? <HelpTip text={note ?? explanation ?? ''} /> : null}
    </span>
  );
}

export function ClientCommissionTable({ clientId }: { clientId: string }) {
  const query = useClientCommissions(clientId);
  const payload = query.data;

  if (query.isPending) return <LoadingIndicator />;
  if (query.error) {
    return <p className="error">{query.error instanceof Error ? query.error.message : 'טעינת העמלות נכשלה'}</p>;
  }
  if (!payload) return null;

  return (
    <section className="commission-summary" aria-label={text.mainTab} data-testid="client-commission-summary">
      <p className="muted commission-net-note">{text.bothNet}</p>
      {payload.rows.length === 0 ? (
        <p className="empty">{text.noProducts}</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table commission-table">
            <thead>
              <tr>
                <th scope="col">{text.product}</th>
                <th scope="col">{text.company}</th>
                <th scope="col">{text.balance}</th>
                <th scope="col">{text.scopeNet}</th>
                <th scope="col">{text.trailingNet}</th>
              </tr>
            </thead>
            <tbody>
              {payload.rows.map((row) => (
                <tr key={row.key} data-testid={`commission-row-${row.key}`}>
                  <td data-label={text.product}>{row.productName}</td>
                  <td data-label={text.company}>{row.institutionName}</td>
                  <td data-label={text.balance} className="num">
                    {row.balanceLabel ?? '—'}
                  </td>
                  <td data-label={text.scopeNet} className="num">
                    <AmountCell
                      kind={row.scopeKind}
                      label={row.scopeNetLabel}
                      note={row.scopeNote}
                      explanation={payload.totals.scopeExplanation}
                    />
                  </td>
                  <td data-label={text.trailingNet} className="num">
                    <AmountCell
                      kind={row.trailingKind}
                      label={row.trailingNetLabel}
                      note={row.trailingNote}
                      explanation={payload.totals.trailingExplanation}
                    />
                  </td>
                </tr>
              ))}
              <tr className="total-row" data-testid="commission-totals">
                <td data-label={text.totals} colSpan={3}>
                  {text.totals}
                </td>
                <td data-label={text.scopeNet} className="num">
                  <strong>
                    {payload.totals.scopeNetLabel}
                    <HelpTip text={payload.totals.scopeExplanation} />
                  </strong>
                </td>
                <td data-label={text.trailingNet} className="num">
                  <strong>
                    {payload.totals.trailingNetLabel}
                    <HelpTip text={payload.totals.trailingExplanation} />
                  </strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DealBlock({ title, deals }: { title: string; deals: ClientCommissionDeal[] }) {
  if (deals.length === 0) return null;
  return (
    <div className="commission-deals">
      <h5>{title}</h5>
      {deals.map((deal) => (
        <div key={deal.dealId} className="commission-deal" data-testid={`commission-deal-${deal.dealId}`}>
          <p className="meta">
            {deal.statusLabel}
            {deal.absorbedOn ? ` · ${formatDate(deal.absorbedOn)}` : ` · ${formatDate(deal.dealDate)}`}
          </p>
          <p>
            <span>{text.gross}</span>
            <strong>
              {deal.scopeGrossLabel ?? '—'}
              {deal.scopeExplanation ? <HelpTip text={deal.scopeExplanation} /> : null}
            </strong>
          </p>
          {deal.hqRateLabel ? (
            <p>
              <span>
                {text.hq} ({deal.hqRateLabel})
              </span>
            </p>
          ) : null}
          {deal.splitRateLabel ? (
            <p>
              <span>
                {text.split} ({deal.splitRateLabel})
              </span>
            </p>
          ) : null}
          {deal.vatRateLabel ? (
            <p>
              <span>
                {text.vat} ({deal.vatRateLabel})
              </span>
            </p>
          ) : null}
          <p>
            <span>{labels.clientCard.scopeNet}</span>
            <strong>{deal.scopeNetLabel ?? '—'}</strong>
          </p>
          <p>
            <span>{text.received}</span>
            <strong>{deal.receivedLabel}</strong>
          </p>
          <p>
            <span>{text.remaining}</span>
            <strong>{deal.remainingLabel}</strong>
          </p>
          {deal.oneTimeDepositLabel ? (
            <p>
              <span>{text.oneTimeDeposit}</span>
              <strong>{deal.oneTimeDepositLabel}</strong>
            </p>
          ) : null}
          {deal.monthlyDepositLabel ? (
            <p>
              <span>{text.monthlyDeposit}</span>
              <strong>{deal.monthlyDepositLabel}</strong>
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function DetailCard({ row }: { row: ClientCommissionRow }) {
  return (
    <article className="commission-detail-card" data-testid={`commission-detail-${row.key}`}>
      <header>
        <h4>
          {row.productName}
          <span className="meta"> · {row.institutionName}</span>
        </h4>
        {row.statusLabel ? <span className="chip">{row.statusLabel}</span> : null}
      </header>
      <div className="preview commission-detail-grid">
        <p>
          <span>{text.balance}</span>
          <strong>{row.balanceLabel ?? '—'}</strong>
        </p>
        <p>
          <span>{text.scopeNet}</span>
          <strong>
            {row.scopeKind === 'dash' ? '—' : (row.scopeNetLabel ?? '₪0.00')}
            {row.scopeNote ? <HelpTip text={row.scopeNote} /> : null}
          </strong>
        </p>
        <p>
          <span>{text.trailingNet}</span>
          <strong>
            {row.trailingKind === 'dash' ? '—' : (row.trailingNetLabel ?? '₪0.00')}
            {row.trailingNote ? <HelpTip text={row.trailingNote} /> : null}
          </strong>
        </p>
        <p>
          <span>
            {text.gross} · {labels.kind.trailing}
          </span>
          <strong>{row.trailingGrossLabel ?? '—'}</strong>
        </p>
        {row.trailingAnnualRateLabel ? (
          <p>
            <span>
              {text.rate} · {labels.kind.trailing}
            </span>
            <strong>{row.trailingAnnualRateLabel}</strong>
          </p>
        ) : null}
        {row.hqRateLabel ? (
          <p>
            <span>{text.hq}</span>
            <strong>{row.hqRateLabel}</strong>
          </p>
        ) : null}
        {row.splitRateLabel ? (
          <p>
            <span>{text.split}</span>
            <strong>{row.splitRateLabel}</strong>
          </p>
        ) : null}
        {row.vatRateLabel ? (
          <p>
            <span>{text.vat}</span>
            <strong>{row.vatRateLabel}</strong>
          </p>
        ) : null}
        <p>
          <span>{text.oneTimeDeposit}</span>
          <strong>{row.oneTimeDepositLabel ?? '—'}</strong>
        </p>
        <p>
          <span>{text.monthlyDeposit}</span>
          <strong>{row.monthlyDepositLabel ?? '—'}</strong>
        </p>
        <p>
          <span>{text.managementFee}</span>
          <strong>{row.managementFeeLabel ?? '—'}</strong>
        </p>
        <p>
          <span>{text.openOn}</span>
          <strong>{row.openedOn ? formatDate(row.openedOn) : '—'}</strong>
        </p>
        <p>
          <span>{text.closeOn}</span>
          <strong>{row.closedOn ? formatDate(row.closedOn) : '—'}</strong>
        </p>
      </div>
      <DealBlock title={text.deals} deals={row.absorbedDeals} />
      <DealBlock title={text.pendingDeals} deals={row.pendingDeals} />
      {row.history.length > 0 ? (
        <ul className="history-list" aria-label={text.history}>
          {row.history.map((point) => (
            <li key={`${row.key}-${point.asOf}`}>
              <span>{formatDate(point.asOf)}</span>
              <span>{point.balanceLabel ?? '—'}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

export function ClientCommissionDetails({ clientId }: { clientId: string }) {
  const query = useClientCommissions(clientId);
  const payload = query.data;

  if (query.isPending) return <LoadingIndicator />;
  if (query.error) {
    return <p className="error">{query.error instanceof Error ? query.error.message : 'טעינת העמלות נכשלה'}</p>;
  }
  if (!payload) return null;
  if (payload.rows.length === 0) return <p className="empty">{text.noProducts}</p>;

  return (
    <section className="commission-details" aria-label={text.commissionsTab} data-testid="client-commission-details">
      {payload.rows.map((row) => (
        <DetailCard key={row.key} row={row} />
      ))}
    </section>
  );
}
