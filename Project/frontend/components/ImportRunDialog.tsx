'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { labels } from '../../shared/labels';
import { downloadSummaryPdf } from '../lib/summaryPdf';
import { HelpTip } from './HelpTip';

const text = labels.clientImport;
const LEAVE = text.leaveWarning;

export interface ImportAmountRow {
  name: string;
  count: number;
  amountLabel: string;
  shareLabel: string;
  kindLabel?: string;
}

export interface ImportGatheringLine {
  clientId: string;
  clientName: string;
  productName: string;
  dealDate: string;
  scopeLabel: string;
}

export interface ImportReviewLine {
  clientId: string | null;
  name: string;
  reason: string;
}

export interface ImportRunSummary {
  format?: 'template' | 'wide' | 'names';
  clients?: number;
  products?: number;
  createdClients?: number;
  updatedClients?: number;
  createdInstitutions?: number;
  deals?: number;
  aumLabel?: string;
  baseSalaryLabel?: string;
  gatheringScopeLabel?: string;
  outsideLabel?: string;
  byProduct?: ImportAmountRow[];
  byCompany?: ImportAmountRow[];
  gatheringLines?: ImportGatheringLine[];
  approvedFixes?: number;
  editedCells?: number;
  missingIds?: number;
  whitespaceNames?: number;
  reviews?: ImportReviewLine[];
  namesSentence?: string | null;
  managedRuleWarnings?: Array<{ company: string; product: string; count: number }>;
}

interface Running {
  phase: 'running';
  label: string;
  percent: number;
  startedAt: number;
}

interface Failed {
  phase: 'error';
  message: string;
  detail?: string;
}

interface Done {
  phase: 'summary';
  summary: ImportRunSummary;
}

export type ImportRunState = Running | Failed | Done;

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function ImportRunDialog({ state, onRetry }: { state: ImportRunState; onRetry: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const running = state.phase === 'running';

  useEffect(() => {
    const shell = document.querySelector('.shell');
    if (running) {
      shell?.setAttribute('inert', '');
      document.body.dataset.importLock = '1';
      const warn = (event: BeforeUnloadEvent) => {
        event.preventDefault();
        event.returnValue = LEAVE;
      };
      const blockEscape = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
      };
      window.addEventListener('beforeunload', warn);
      window.addEventListener('keydown', blockEscape, true);
      return () => {
        shell?.removeAttribute('inert');
        delete document.body.dataset.importLock;
        window.removeEventListener('beforeunload', warn);
        window.removeEventListener('keydown', blockEscape, true);
      };
    }
    shell?.removeAttribute('inert');
    delete document.body.dataset.importLock;
    document.body.dataset.importSummary = '1';
    return () => {
      delete document.body.dataset.importSummary;
    };
  }, [running]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const node = document.getElementById('import-run-dialog');
    node?.focus();
  }, [state.phase]);

  const title = state.phase === 'summary' ? text.summaryTitle : state.phase === 'error' ? text.nothingSaved : text.running;

  return createPortal(
    <div className="import-run" role="presentation">
      <div
        id="import-run-dialog"
        className="import-run-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-run-title"
        aria-busy={running}
        tabIndex={-1}
      >
        <h2 id="import-run-title">{title}</h2>
        {state.phase === 'running' ? (
          <div className="import-run-progress">
            <p>{state.label}</p>
            <div className="import-run-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent} aria-valuetext={`${state.percent}%`}>
              <span style={{ width: `${state.percent}%` }} />
            </div>
            <p className="import-run-meta">
              {state.percent}% · {text.elapsed} <span dir="ltr">{clock(now - state.startedAt)}</span>
            </p>
            <p className="import-run-warn">{LEAVE}</p>
          </div>
        ) : null}
        {state.phase === 'error' ? (
          <div className="import-run-error">
            <p>{state.message}</p>
            {state.detail && state.detail !== state.message ? <p>{state.detail}</p> : null}
            <button className="btn btn-primary" type="button" onClick={onRetry}>
              {text.retry}
            </button>
          </div>
        ) : null}
        {state.phase === 'summary' ? <SummaryBody summary={state.summary} /> : null}
      </div>
    </div>,
    document.body,
  );
}

function Card({ label, value, help }: { label: string; value: string; help: string }) {
  return (
    <article className="import-run-card">
      <header>
        <h3>{label}</h3>
        <HelpTip text={help} />
      </header>
      <p>{value}</p>
    </article>
  );
}

function SummaryBody({ summary }: { summary: ImportRunSummary }) {
  const products = summary.byProduct ?? [];
  const companies = summary.byCompany ?? [];
  const gatherings = summary.gatheringLines ?? [];
  const reviews = summary.reviews ?? [];
  const managedWarnings = summary.managedRuleWarnings ?? [];
  const pdfLines = [
    text.summaryTitle,
    `${text.clients}: ${summary.createdClients ?? 0} ${text.newClients} / ${summary.updatedClients ?? 0} ${text.updatedClients}`,
    `${text.products}: ${summary.products ?? 0}`,
    `${text.managedAssets}: ${summary.aumLabel ?? ''}`,
    `${text.outsideAssets}: ${summary.outsideLabel ?? ''}`,
    `${text.salary}: ${summary.baseSalaryLabel ?? ''}`,
    `${text.gatheringScope}: ${summary.gatheringScopeLabel ?? ''} (${summary.deals ?? 0})`,
    ...gatherings.map((line) => `${line.productName} · ${line.dealDate} · ${line.scopeLabel}`),
    ...products.map((row) => `${row.name}: ${row.count} · ${row.amountLabel} · ${row.shareLabel}`),
    ...companies.map((row) => `${row.name}: ${row.count} · ${row.amountLabel} · ${row.kindLabel ?? ''}`),
    ...managedWarnings.map((row) => `${text.managedRuleWarning}: ${row.company} · ${row.product} ${row.count}`),
  ];

  return (
    <div className="import-run-summary">
      {summary.namesSentence ? <p className="import-run-names">{summary.namesSentence}</p> : null}
      {managedWarnings.length > 0 ? (
        <p className="import-rule-warning" data-testid="managed-rule-warning">
          {text.managedRuleWarning}
          {managedWarnings.map((row) => ` · ${row.company} · ${row.product} ${row.count}`).join('')}
        </p>
      ) : null}
      <div className="import-run-cards">
        <Card
          label={text.clients}
          value={`${summary.createdClients ?? 0} ${text.newClients} / ${summary.updatedClients ?? 0} ${text.updatedClients}`}
          help={text.cardHelp.clients}
        />
        <Card label={text.products} value={String(summary.products ?? 0)} help={text.cardHelp.products} />
        <Card label={`${text.managedAssets} (₪)`} value={summary.aumLabel ?? '—'} help={text.cardHelp.aum} />
        <Card label={`${text.outsideAssets} (₪)`} value={summary.outsideLabel ?? '—'} help={text.cardHelp.outside} />
        <Card label={`${text.salary} (₪)`} value={summary.baseSalaryLabel ?? '—'} help={text.cardHelp.salary} />
        <Card
          label={`${text.gatheringScope} (₪)`}
          value={`${summary.gatheringScopeLabel ?? '—'} · ${summary.deals ?? 0}`}
          help={text.cardHelp.scope}
        />
      </div>
      <section>
        <h3>{text.byProduct}</h3>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{text.products}</th>
                <th>{text.count}</th>
                <th>{text.amount}</th>
                <th>{text.share}</th>
              </tr>
            </thead>
            <tbody>
              {products.map((row) => (
                <tr key={row.name}>
                  <td data-label={text.products}>{row.name}</td>
                  <td data-label={text.count}>{row.count}</td>
                  <td data-label={text.amount}>{row.amountLabel}</td>
                  <td data-label={text.share}>{row.shareLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h3>{text.byCompany}</h3>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{text.company}</th>
                <th>{text.count}</th>
                <th>{text.amount}</th>
                <th>{text.companyKind}</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((row) => (
                <tr key={row.name}>
                  <td data-label={text.company}>{row.name}</td>
                  <td data-label={text.count}>{row.count}</td>
                  <td data-label={text.amount}>{row.amountLabel}</td>
                  <td data-label={text.companyKind}>{row.kindLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h3>{text.gatheringsTitle}</h3>
        <p>
          {summary.deals ?? 0} · {gatherings.map((line) => line.productName).join(', ') || '—'}
        </p>
        {gatherings.length > 0 ? (
          <ul className="import-run-gatherings">
            {gatherings.map((line) => (
              <li key={`${line.clientId}-${line.productName}-${line.dealDate}`}>
                <Link href={`/clients?client=${line.clientId}`}>{line.clientName}</Link>
                {` · ${line.productName} · `}
                <span dir="ltr">{line.dealDate}</span>
                {line.scopeLabel ? ` · ${line.scopeLabel}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section>
        <h3>{text.quality}</h3>
        <ul className="import-run-quality">
          <li>
            {text.approvedFixes}: {summary.approvedFixes ?? 0}
          </li>
          <li>
            {text.editedCells}: {summary.editedCells ?? 0}
          </li>
          <li>
            {text.companiesCreated}: {summary.createdInstitutions ?? 0}
          </li>
          <li>
            {text.whitespaceFixed}: {summary.whitespaceNames ?? 0}
          </li>
          <li>
            {text.missingId}: {summary.missingIds ?? 0}
          </li>
        </ul>
        {reviews.length > 0 ? (
          <>
            <p className="inline-note">
              <span>
                {text.reviewClients}: {reviews.length}
              </span>
              <HelpTip text={text.reviewHelp} />
            </p>
            <ul className="import-run-reviews">
              {reviews.map((review) => (
                <li key={`${review.clientId ?? review.name}-${review.reason}`}>
                  {review.clientId ? <Link href={`/clients?client=${review.clientId}`}>{review.name}</Link> : review.name}
                  {`: ${review.reason}`}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      <div className="import-run-actions">
        <Link className="btn btn-primary" href="/dashboard">
          {text.toDashboard}
        </Link>
        <Link className="btn btn-secondary" href="/clients">
          {text.toClients}
        </Link>
        <button className="btn btn-secondary" type="button" onClick={() => void downloadSummaryPdf(pdfLines)}>
          {text.downloadPdf}
        </button>
      </div>
    </div>
  );
}
