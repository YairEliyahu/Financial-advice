'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { labels, productName } from '../../../shared/labels';

const BreakdownChart = dynamic(
  () => import('../../components/BreakdownChart').then((mod) => mod.BreakdownChart),
  { loading: () => <div className="chart-frame" aria-hidden="true" /> },
);
import { AnimatedNumber } from '../../components/AnimatedNumber';
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { TableSkeleton } from '../../components/TableSkeleton';
import { usePortfolio } from '../../hooks/useAppData';
import { formatCount, formatIls, formatPercent } from '../../lib/format';
import type { PortfolioBreakdown, PortfolioRow } from '../../lib/endpoints';

const text = labels.portfolio;

type SortKey = 'name' | 'amount' | 'clients' | 'holdings' | 'share';
type SortDir = 'asc' | 'desc';
type SortState = { key: SortKey; dir: SortDir };

const DEFAULT_SORT: SortState = { key: 'amount', dir: 'desc' };

function defaultDir(key: SortKey): SortDir {
  return key === 'name' ? 'asc' : 'desc';
}

function compareRows(left: PortfolioRow, right: PortfolioRow, sort: SortState): number {
  const dir = sort.dir === 'asc' ? 1 : -1;
  let result = 0;
  if (sort.key === 'name') result = left.name.localeCompare(right.name, 'he', { sensitivity: 'base' });
  else if (sort.key === 'amount') result = left.amountAgorot - right.amountAgorot;
  else if (sort.key === 'clients') result = left.clientCount - right.clientCount;
  else if (sort.key === 'holdings') result = left.holdingCount - right.holdingCount;
  else result = left.percent - right.percent;
  if (result === 0) result = left.name.localeCompare(right.name, 'he', { sensitivity: 'base' });
  return result * dir;
}

function ariaSort(sort: SortState, key: SortKey): 'ascending' | 'descending' | 'none' {
  if (sort.key !== key) return 'none';
  return sort.dir === 'asc' ? 'ascending' : 'descending';
}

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
        <div className="segmented seg" role="tablist" aria-label={text.title}>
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
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const sortedRows = useMemo(
    () => [...data.rows].sort((left, right) => compareRows(left, right, sort)),
    [data.rows, sort],
  );

  useEffect(() => {
    setSort(DEFAULT_SORT);
  }, [data.dimension]);

  if (data.rows.length === 0) {
    return <p className="empty">{text.empty}</p>;
  }
  const max = Math.max(...data.rows.map((row) => row.amountAgorot), 1);

  function toggleSort(key: SortKey) {
    setSort((current) =>
      current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: defaultDir(key) },
    );
  }
  return (
    <>
      <section className="kpi-grid portfolio-kpis" aria-label={text.title}>
        <article className="panel tile portfolio-kpi-amount">
          <p className="kpi-label">
            {text.amount}
            <HelpTip text={data.explanation} />
          </p>
          <p className="kpi-value">
            <AnimatedNumber
              value={data.totalAgorot / 100}
              format={(value) => (Math.abs(value - data.totalAgorot / 100) < 0.005 ? data.totalLabel : formatIls(value))}
            />
          </p>
        </article>
        <article className="panel tile">
          <p className="kpi-label">
            {text.clients}
            <HelpTip text={data.clientsExplanation} />
          </p>
          <p className="kpi-value"><AnimatedNumber value={data.totalClients} format={(value) => formatCount(Math.round(value))} /></p>
        </article>
        <article className="panel tile">
          <p className="kpi-label">
            {text.holdings}
            <HelpTip text={data.holdingsExplanation} />
          </p>
          <p className="kpi-value"><AnimatedNumber value={data.totalHoldings} format={(value) => formatCount(Math.round(value))} /></p>
        </article>
        <article className="panel tile">
          <p className="kpi-label">
            {text.share}
            <HelpTip text={data.shareExplanation} />
          </p>
          <p className="kpi-value"><AnimatedNumber value={data.totalPercent} format={formatPercent} /></p>
        </article>
      </section>
      <section className="panel rise portfolio-board">
      <BreakdownChart
        rows={data.rows.map((row) => ({ name: row.name, value: row.amountAgorot, label: row.amountLabel }))}
      />
      <ul className="share-list">
        {data.rows.map((row) => (
          <li key={row.id}>
            <div className="share-meta">
              <DrillLink row={row} dimension={data.dimension} />
              <strong className="num">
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
      </section>
      <section className="panel rise portfolio-table-card">
      <div className="sort-mobile portfolio-sort">
        <label htmlFor="portfolio-sort">{text.sort}</label>
        <select
          id="portfolio-sort"
          value={sort.key}
          onChange={(event) => {
            const key = event.target.value as SortKey;
            setSort({ key, dir: defaultDir(key) });
          }}
        >
          <option value="name">{nameLabel}</option>
          <option value="amount">{text.amount}</option>
          <option value="clients">{text.clients}</option>
          <option value="holdings">{text.holdings}</option>
          <option value="share">{text.share}</option>
        </select>
        <button
          type="button"
          className="btn"
          onClick={() => setSort((current) => ({ ...current, dir: current.dir === 'asc' ? 'desc' : 'asc' }))}
        >
          {sort.dir === 'asc' ? <ArrowUp size={18} aria-hidden="true" /> : <ArrowDown size={18} aria-hidden="true" />}
          {sort.dir === 'asc' ? text.sortAsc : text.sortDesc}
        </button>
      </div>
      <div className="table-scroll">
        <table className="data-table portfolio-table">
          <thead>
            <tr>
              <SortHeader label={nameLabel} column="name" sort={sort} onSort={toggleSort} />
              <SortHeader label={text.amount} column="amount" sort={sort} onSort={toggleSort} help={data.explanation} />
              <SortHeader label={text.clients} column="clients" sort={sort} onSort={toggleSort} help={data.clientsExplanation} />
              <SortHeader label={text.holdings} column="holdings" sort={sort} onSort={toggleSort} help={data.holdingsExplanation} />
              <SortHeader label={text.share} column="share" sort={sort} onSort={toggleSort} help={data.shareExplanation} />
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => (
              <tr key={row.id}>
                <td data-label={nameLabel}>
                  <DrillLink row={row} dimension={data.dimension} />
                </td>
                <td className="num tabular-nums" data-label={text.amount}>{row.amountLabel}</td>
                <td className="num tabular-nums" data-label={text.clients}>{formatCount(row.clientCount)}</td>
                <td className="num tabular-nums" data-label={text.holdings}>{formatCount(row.holdingCount)}</td>
                <td className="num tabular-nums" data-label={text.share}>{formatPercent(row.percent)}</td>
              </tr>
            ))}
            <tr className="total-row">
              <td data-label={nameLabel}>{text.total}</td>
              <td className="num tabular-nums" data-label={text.amount}>{data.totalLabel}</td>
              <td className="num tabular-nums" data-label={text.clients}>{formatCount(data.totalClients)}</td>
              <td className="num tabular-nums" data-label={text.holdings}>{formatCount(data.totalHoldings)}</td>
              <td className="num tabular-nums" data-label={text.share}>{formatPercent(data.totalPercent)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      </section>
    </>
  );
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
  help,
}: {
  label: string;
  column: SortKey;
  sort: SortState;
  onSort: (key: SortKey) => void;
  help?: string;
}) {
  const active = sort.key === column;
  return (
    <th aria-sort={ariaSort(sort, column)}>
      <span className="portfolio-th">
        <button type="button" className={active ? 'is-active' : undefined} onClick={() => onSort(column)}>
          {label}
          {active ? (
            sort.dir === 'asc' ? <ArrowUp size={15} aria-hidden="true" /> : <ArrowDown size={15} aria-hidden="true" />
          ) : (
            <ArrowUpDown size={15} aria-hidden="true" />
          )}
        </button>
        {help ? <HelpTip text={help} /> : null}
      </span>
    </th>
  );
}

function DrillLink({ row, dimension }: { row: PortfolioRow; dimension: 'company' | 'product' }) {
  const href =
    dimension === 'company' ? `/clients?manufacturerId=${row.id}` : `/clients?productId=${row.id}`;
  return <Link href={href}>{row.name}</Link>;
}
