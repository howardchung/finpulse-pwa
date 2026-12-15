import React, { useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { AppState, Category, CategoryKind, CategoryRule, RuleAmountSign } from '../types';

interface CategoriesViewProps {
  state: AppState;
  onAddCategory: (cat: Omit<Category, 'id'>) => void;
  onUpdateCategoryBudget: (categoryId: string, monthlyBudget: number | undefined) => void;
  onDeleteCategory: (categoryId: string) => void;
  onAddRule: (rule: Omit<CategoryRule, 'id'>) => void;
  onUpdateRuleCategory: (ruleId: string, categoryId: string) => void;
  onDeleteRule: (ruleId: string) => void;
  onRerunAutoCategorize: () => number;
}

const PRESET_COLORS = [
  '#4f46e5',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#8b5cf6',
  '#ec4899',
  '#f97316',
  '#84cc16',
  '#64748b',
];

function formatRuleDollar(n: number): string {
  return Number.isInteger(n)
    ? `$${n.toLocaleString('en-US')}`
    : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatRuleAmountCondition(rule: CategoryRule): string | null {
  const hasMin = rule.amountMin !== undefined && Number.isFinite(rule.amountMin);
  const hasMax = rule.amountMax !== undefined && Number.isFinite(rule.amountMax);
  if (hasMin && hasMax) {
    if (Math.abs(rule.amountMin! - rule.amountMax!) < 1e-6) {
      return `= ${formatRuleDollar(rule.amountMin!)}`;
    }
    return `${formatRuleDollar(rule.amountMin!)}–${formatRuleDollar(rule.amountMax!)}`;
  }
  if (hasMin) return `≥ ${formatRuleDollar(rule.amountMin!)}`;
  if (hasMax) return `≤ ${formatRuleDollar(rule.amountMax!)}`;
  return null;
}

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  state,
  onAddCategory,
  onUpdateCategoryBudget,
  onDeleteCategory,
  onAddRule,
  onUpdateRuleCategory,
  onDeleteRule,
  onRerunAutoCategorize,
}) => {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [budget, setBudget] = useState('');

  const [rulePattern, setRulePattern] = useState('');
  const [ruleCatId, setRuleCatId] = useState(state.categories[0]?.id || 'groceries');
  const [ruleAccountId, setRuleAccountId] = useState('');
  const [ruleAmountSign, setRuleAmountSign] = useState<'' | RuleAmountSign>('');
  const [ruleAmountMin, setRuleAmountMin] = useState('');
  const [ruleAmountMax, setRuleAmountMax] = useState('');
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [rerunMsg, setRerunMsg] = useState<string | null>(null);
  const [ruleSearch, setRuleSearch] = useState('');

  const catMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  const accountMap = useMemo(
    () => new Map(state.accounts.map((a) => [a.id, a])),
    [state.accounts]
  );

  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    if (!q) return state.rules;
    return state.rules.filter((r) => {
      const catName = (catMap.get(r.categoryId)?.name || r.categoryId).toLowerCase();
      const accName = (r.accountId ? accountMap.get(r.accountId)?.name || r.accountId : '').toLowerCase();
      const signText = r.amountSign || '';
      const amtText = (formatRuleAmountCondition(r) || '').toLowerCase();
      return (
        r.pattern.toLowerCase().includes(q) ||
        catName.includes(q) ||
        accName.includes(q) ||
        signText.includes(q) ||
        amtText.includes(q)
      );
    });
  }, [ruleSearch, state.rules, catMap, accountMap]);

  const handleAddCat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const b = budget.trim() ? Number(budget) : undefined;
    onAddCategory({
      name: name.trim(),
      kind,
      color,
      monthlyBudget: b && Number.isFinite(b) ? b : undefined,
    });
    setName('');
    setBudget('');
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPattern = rulePattern.trim();
    const parsedMin = ruleAmountMin.trim() ? Math.abs(Number(ruleAmountMin)) : undefined;
    const parsedMax = ruleAmountMax.trim() ? Math.abs(Number(ruleAmountMax)) : undefined;
    const validMin = parsedMin !== undefined && Number.isFinite(parsedMin) ? parsedMin : undefined;
    const validMax = parsedMax !== undefined && Number.isFinite(parsedMax) ? parsedMax : undefined;

    if (!trimmedPattern && !ruleAccountId && !ruleAmountSign && validMin === undefined && validMax === undefined) {
      setRuleError('Specify at least a keyword, account, or amount condition.');
      return;
    }
    if (validMin !== undefined && validMax !== undefined && validMin > validMax) {
      setRuleError('Min amount cannot be greater than max amount.');
      return;
    }

    setRuleError(null);
    onAddRule({
      pattern: trimmedPattern,
      categoryId: ruleCatId,
      matchField: 'any',
      ...(ruleAccountId ? { accountId: ruleAccountId } : {}),
      ...(ruleAmountSign ? { amountSign: ruleAmountSign } : {}),
      ...(validMin !== undefined ? { amountMin: validMin } : {}),
      ...(validMax !== undefined ? { amountMax: validMax } : {}),
    });
    setRulePattern('');
    setRuleAccountId('');
    setRuleAmountSign('');
    setRuleAmountMin('');
    setRuleAmountMax('');
  };

  return (
    <div className="grid-2">
      {/* Categories & Monthly Budgets */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Categories & Monthly Budgets</h3>
            <p className="card-subtitle">
              Customize categories and optional monthly spending targets
            </p>
          </div>
        </div>

        <form
          onSubmit={handleAddCat}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            marginBottom: 16,
            padding: 12,
            background: 'var(--surface-subtle)',
            borderRadius: 10,
          }}
        >
          <input
            className="input"
            style={{ flex: '1 1 140px' }}
            placeholder="New category name..."
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <select
            className="select"
            value={kind}
            onChange={(e) => setKind(e.target.value as CategoryKind)}
          >
            <option value="expense">Expense</option>
            <option value="income">Income</option>
            <option value="transfer">Transfer</option>
          </select>
          <input
            type="number"
            className="input"
            style={{ width: 100 }}
            placeholder="Budget $"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            style={{ width: 38, height: 36, border: 'none', background: 'transparent', cursor: 'pointer' }}
            aria-label="Category color"
          />
          <button type="submit" className="btn btn-primary btn-sm">
            <Plus size={14} /> Add
          </button>
        </form>

        <div className="table-wrap">
          <table className="categories-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Type</th>
                <th className="text-right">Monthly Budget</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {state.categories.map((cat) => (
                <tr key={cat.id}>
                  <td style={{ fontWeight: 600 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span className="cat-dot" style={{ background: cat.color }} />
                      {cat.name}
                    </span>
                  </td>
                  <td>
                    <span className="badge">{cat.kind}</span>
                  </td>
                  <td className="text-right">
                    {cat.kind === 'expense' ? (
                      <input
                        type="number"
                        className="input num category-budget-input"
                        style={{ padding: '4px 8px', textAlign: 'right' }}
                        placeholder="—"
                        value={cat.monthlyBudget ?? ''}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          onUpdateCategoryBudget(cat.id, v ? Number(v) : undefined);
                        }}
                      />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="text-right">
                    {cat.id !== 'uncategorized' && cat.id !== 'transfer' && (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => onDeleteCategory(cat.id)}
                        aria-label={`Delete ${cat.name}`}
                      >
                        <Trash2 size={14} color="#ef4444" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Auto-Categorization Rules */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              Auto-Categorization Rules ({state.rules.length})
            </h3>
            <p className="card-subtitle">
              Evaluated top-to-bottom whenever transactions sync or rules are re-run
            </p>
          </div>
          <button
            className="btn btn-sm"
            onClick={() => {
              const count = onRerunAutoCategorize();
              setRerunMsg(`Updated ${count} transaction${count === 1 ? '' : 's'} using your rules.`);
            }}
          >
            <RefreshCw size={13} /> Run Rules Now
          </button>
        </div>

        {rerunMsg && (
          <div className="banner banner-info" style={{ marginBottom: 14 }}>
            {rerunMsg}
          </div>
        )}

        <form
          onSubmit={handleAddRule}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            marginBottom: 16,
            padding: 12,
            background: 'var(--surface-subtle)',
            borderRadius: 10,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              className="input"
              style={{ flex: '1 1 150px' }}
              placeholder="Keyword (optional if account/amount set)"
              value={rulePattern}
              onChange={(e) => {
                setRulePattern(e.target.value);
                if (ruleError) setRuleError(null);
              }}
            />
            <select
              className="select"
              value={ruleCatId}
              onChange={(e) => setRuleCatId(e.target.value)}
            >
              {state.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button type="submit" className="btn btn-primary btn-sm">
              <Plus size={14} /> Add Rule
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <select
              className="select"
              style={{ flex: '1 1 140px', fontSize: 12 }}
              value={ruleAccountId}
              aria-label="Filter by account"
              onChange={(e) => {
                setRuleAccountId(e.target.value);
                if (ruleError) setRuleError(null);
              }}
            >
              <option value="">Any account</option>
              {state.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.institution})
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ fontSize: 12 }}
              value={ruleAmountSign}
              aria-label="Filter by inflow or outflow"
              onChange={(e) => {
                setRuleAmountSign(e.target.value as '' | RuleAmountSign);
                if (ruleError) setRuleError(null);
              }}
            >
              <option value="">Any direction</option>
              <option value="outflow">Outflow (−)</option>
              <option value="inflow">Inflow (+)</option>
            </select>
            <input
              type="number"
              step="0.01"
              min="0"
              className="input num"
              style={{ width: 92, fontSize: 12 }}
              placeholder="Min $"
              aria-label="Minimum dollar amount"
              value={ruleAmountMin}
              onChange={(e) => {
                setRuleAmountMin(e.target.value);
                if (ruleError) setRuleError(null);
              }}
            />
            <input
              type="number"
              step="0.01"
              min="0"
              className="input num"
              style={{ width: 92, fontSize: 12 }}
              placeholder="Max $"
              aria-label="Maximum dollar amount"
              value={ruleAmountMax}
              onChange={(e) => {
                setRuleAmountMax(e.target.value);
                if (ruleError) setRuleError(null);
              }}
            />
          </div>
          {ruleError && (
            <div style={{ fontSize: 12, color: '#ef4444' }}>{ruleError}</div>
          )}
        </form>

        {state.rules.length > 0 && (
          <div style={{ position: 'relative', marginBottom: 12 }}>
            <Search
              size={13}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: '#94a3b8',
              }}
            />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 30 }}
              placeholder="Filter rules by keyword, account, amount, or category..."
              value={ruleSearch}
              onChange={(e) => setRuleSearch(e.target.value)}
            />
          </div>
        )}

        <div className="table-wrap" style={{ maxHeight: 480, overflowY: 'auto' }}>
          <table className="categories-table">
            <thead>
              <tr>
                <th>Match Conditions</th>
                <th>Assign Category</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {state.rules.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                    No rules yet. Add a keyword, account, or amount rule above to automatically categorize transactions.
                  </td>
                </tr>
              ) : filteredRules.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                    No rules match &ldquo;{ruleSearch.trim()}&rdquo;.
                  </td>
                </tr>
              ) : (
                filteredRules.map((rule) => {
                  const hasCat = catMap.has(rule.categoryId);
                  const accountLabel = rule.accountId
                    ? accountMap.get(rule.accountId)?.name || rule.accountId
                    : null;
                  const amountLabel = formatRuleAmountCondition(rule);
                  const ruleDesc =
                    rule.pattern || accountLabel || amountLabel || rule.amountSign || rule.id;
                  return (
                    <tr key={rule.id}>
                      <td className="categories-pattern-cell">
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          {rule.pattern && (
                            <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                              {rule.pattern}
                            </span>
                          )}
                          {accountLabel && (
                            <span className="badge" style={{ fontSize: 11 }}>
                              Acct: {accountLabel}
                            </span>
                          )}
                          {rule.amountSign && (
                            <span className="badge" style={{ fontSize: 11 }}>
                              {rule.amountSign === 'inflow' ? 'Inflow (+)' : 'Outflow (−)'}
                            </span>
                          )}
                          {amountLabel && (
                            <span className="badge" style={{ fontSize: 11 }}>
                              {amountLabel}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ padding: '4px 8px', fontSize: 12, maxWidth: '100%' }}
                          value={rule.categoryId}
                          aria-label={`Category for rule ${ruleDesc}`}
                          onChange={(e) => onUpdateRuleCategory(rule.id, e.target.value)}
                        >
                          {!hasCat && (
                            <option value={rule.categoryId}>{rule.categoryId}</option>
                          )}
                          {state.categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="text-right">
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => onDeleteRule(rule.id)}
                          aria-label={`Delete rule ${ruleDesc}`}
                        >
                          <Trash2 size={14} color="#ef4444" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
