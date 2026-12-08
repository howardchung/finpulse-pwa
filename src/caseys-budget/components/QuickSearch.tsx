import { useMemo, useRef, useState } from 'react';
import { Search, Sparkles, X, CreditCard, Wallet, Tag, Info } from 'lucide-react';
import { formatCompactCurrency, type BudgetItem } from '../lib/sheet';
import { QUICK_SEARCH_EXAMPLES, searchBudgetItems } from '../lib/budgetSearch';

interface QuickSearchProps {
  items: BudgetItem[];
}

function typeBadgeClass(type: string): string {
  const lower = type.toLowerCase();
  if (lower === 'business') return 'badge badge-business';
  if (lower === 'personal') return 'badge badge-personal';
  if (lower === 'taxes') return 'badge badge-taxes';
  if (lower === 'saving') return 'badge badge-saving';
  return 'badge badge-neutral';
}

export function QuickSearch({ items }: QuickSearchProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => searchBudgetItems(items, query, 5), [items, query]);
  const topMatch = matches[0] ?? null;
  const runnerUps = matches.slice(1);

  return (
    <section id="search" className="card section-card">
      <div className="section-header">
        <div>
          <h2 className="section-title">Quick Budget Lookup</h2>
          <p className="section-subtitle">
            Type any item or store to find the closest budget line and allowed spend
          </p>
        </div>
      </div>

      <div className="search-input-wrap">
        <Search className="search-icon" size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="search-input"
          placeholder="e.g. coffee, skincare, target, oil change, nails…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search allowed budget for an item"
        />
        {query && (
          <button
            type="button"
            className="search-clear"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {!query.trim() && (
        <div className="chips-row" aria-label="Example searches">
          <span className="chips-label">Try:</span>
          {QUICK_SEARCH_EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="chip"
              onClick={() => setQuery(example)}
            >
              {example}
            </button>
          ))}
        </div>
      )}

      {query.trim() && !topMatch && (
        <div className="empty-state">
          <p>No close budget line item found for &ldquo;{query.trim()}&rdquo;.</p>
          <p className="muted-sm">
            Try a broader term like <strong>dining</strong>, <strong>shopping</strong>,{' '}
            <strong>household</strong>, or <strong>office</strong>.
          </p>
        </div>
      )}

      {topMatch && (
        <div className="search-results">
          <div className="best-match">
            <div className="best-match-top">
              <span className="match-pill">
                <Sparkles size={13} aria-hidden="true" />
                {topMatch.matchReason}
              </span>
              <span className={typeBadgeClass(topMatch.item.type)}>
                {topMatch.item.type || 'General'}
              </span>
            </div>

            <div className="best-match-main">
              <div>
                <h3 className="best-match-name">{topMatch.item.name}</h3>
                {topMatch.item.rocketCategory && (
                  <div className="best-match-cat">
                    <Tag size={13} aria-hidden="true" />
                    <span>Rocket: {topMatch.item.rocketCategory}</span>
                  </div>
                )}
              </div>

              <div className="best-match-amounts">
                <div className="amount-primary">
                  {formatCompactCurrency(topMatch.item.monthly)}
                  <span className="amount-unit">/mo</span>
                </div>
                <div className="amount-secondary">
                  {formatCompactCurrency(topMatch.item.annual)}/yr
                </div>
              </div>
            </div>

            <div className="best-match-meta">
              {topMatch.item.account && (
                <span className="meta-pill">
                  <Wallet size={12} aria-hidden="true" />
                  {topMatch.item.account}
                </span>
              )}
              {topMatch.item.card && (
                <span className="meta-pill">
                  <CreditCard size={12} aria-hidden="true" />
                  {topMatch.item.card}
                </span>
              )}
              {topMatch.item.cadence && (
                <span className="meta-pill">{topMatch.item.cadence}</span>
              )}
              {topMatch.item.discretionary && (
                <span className="meta-pill meta-pill-soft">Discretionary</span>
              )}
            </div>

            {topMatch.item.notes && (
              <div className="item-note">
                <Info size={13} aria-hidden="true" />
                <span>{topMatch.item.notes}</span>
              </div>
            )}
          </div>

          {runnerUps.length > 0 && (
            <div className="runner-ups">
              <div className="runner-ups-label">Other possible matches</div>
              {runnerUps.map(({ item, matchReason }) => (
                <button
                  key={item.id}
                  type="button"
                  className="runner-up-row"
                  onClick={() => setQuery(item.name)}
                >
                  <div className="runner-up-left">
                    <span className="runner-up-name">{item.name}</span>
                    <span className="runner-up-sub">
                      {item.type}
                      {item.rocketCategory ? ` · ${item.rocketCategory}` : ''} · {matchReason}
                    </span>
                  </div>
                  <div className="runner-up-right">
                    <span className="runner-up-amt">{formatCompactCurrency(item.monthly)}/mo</span>
                    <span className="runner-up-yr">{formatCompactCurrency(item.annual)}/yr</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
