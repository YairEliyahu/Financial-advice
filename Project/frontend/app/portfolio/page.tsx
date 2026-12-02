'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';
import { labels, productName } from '../../../shared/labels';

const BreakdownChart = dynamic(
  () => import('../../components/BreakdownChart').then((mod) => mod.BreakdownChart),
  { loading: () => <div className="chart-frame" aria-hidden="true" /> },
);
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { TableSkeleton } from '../../components/TableSkeleton';
import { usePortfolio } from '../../hooks/useAppData';
import { formatCount, formatPercent } from '../../lib/format';
import type { PortfolioBreakdown, PortfolioRow } from '../../lib/endpoints';

const text = labels.portfolio;

export default function PortfolioPage() {
  return <Shell>{() => <PortfolioBody />}</Shell>;
}

function PortfolioBody() {
  const [dimension, setDimension] = useState<'company' | 'product'>('company');
  const portfolio = usePortfolio({ dimension });
  const data = portfolio.data ?? null;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            {text.title}
            <HelpTip text={data?.explanation ?? text.explanation} />
            <RefetchMark active={portfolio.isFetching && !portfolio.isPending} />
          </h1>
          <p className="summary">{text.explanation}</p>
        </div>
        <div className="segmented" role="tablist" aria-label={text.title}>
          <button
            type="button"
            role="tab"
            aria-selected={dimension === 'company'}
            className={dimension === 'company' ? 'active' : undefined}
            onClick={() => setDimension('company')}
          >
            {text.byCompany}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dimension === 'product'}
            className={dimension === 'product' ? 'active' : undefined}
            onClick={() => setDimension('product')}
          >
            {text.byProduct}
          </button>
        </div>
      </header>
      {!data ? (
        portfolio.error instanceof Error ? (
          <p className="error">{portfolio.error.message}</p>
        ) : (
          <>
            <LoadingIndicator />
            <TableSkeleton />
          </>
        )
      ) : (
        <Breakdown data={data} />
      )}
    </>
  );
}

function Breakdown({ data }: { data: PortfolioBreakdown }) {
  const nameLabel = data.dimension === 'company' ? text.company : text.product;
  if (data.rows.length === 0) {
    return <p className="empty">{text.empty}</p>;
  }
  const max = Math.max(...data.rows.map((row) => row.amountAgorot), 1);
  return (
    <section className="panel rise">
      <BreakdownChart
        rows={data.rows.map((row) => ({ name: row.name, value: row.amountAgorot, label: row.amountLabel }))}
      />
      <ul className="share-list">
        {data.rows.map((row) => (
          <li key={row.id}>
            <div className="share-meta">
              <DrillLink row={row} dimension={data.dimension} />
              <strong>
                {row.amountLabel}
                <HelpTip text={data.explanation} />
              </strong>
            </div>
            <div className="track" aria-hidden="true">
              <span style={{ width: `${(row.amountAgorot / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>{nameLabel}</th>
              <th>
                {text.amount}
                <HelpTip text={data.explanation} />
              </th>
              <th>
                {text.clients}
                <HelpTip text={data.clientsExplanation} />
              </th>
              <th>
                {text.holdings}
                <HelpTip text={data.holdingsExplanation} />
              </th>
              <th>
                {text.share}
                <HelpTip text={data.shareExplanation} />
              </th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id}>
                <td data-label={nameLabel}>
                  <DrillLink row={row} dimension={data.dimension} />
                </td>
                <td className="num" data-label={text.amount}>{row.amountLabel}</td>
                <td className="num" data-label={text.clients}>{formatCount(row.clientCount)}</td>
                <td className="num" data-label={text.holdings}>{formatCount(row.holdingCount)}</td>
                <td className="num" data-label={text.share}>{formatPercent(row.percent)}</td>
              </tr>
            ))}
            <tr className="total-row">
              <td data-label={nameLabel}>{text.total}</td>
              <td className="num" data-label={text.amount}>{data.totalLabel}</td>
              <td className="num" data-label={text.clients}>{formatCount(data.totalClients)}</td>
              <td className="num" data-label={text.holdings}>{formatCount(data.totalHoldings)}</td>
              <td className="num" data-label={text.share}>{formatPercent(data.totalPercent)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DrillLink({ row, dimension }: { row: PortfolioRow; dimension: 'company' | 'product' }) {
  const href =
    dimension === 'company' ? `/clients?manufacturerId=${row.id}` : `/clients?productId=${row.id}`;
  return <Link href={href}>{row.name}</Link>;
}
