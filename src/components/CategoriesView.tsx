import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { AppState, Category, CategoryKind, CategoryRule } from '../types';
import { DEFAULT_RULES } from '../lib/categories';

interface CategoriesViewProps {
  state: AppState;
  onAddCategory: (cat: Omit<Category, 'id'>) => void;
  onUpdateCategoryBudget: (categoryId: string, monthlyBudget: number | undefined) => void;
  onDeleteCategory: (categoryId: string) => void;
  onAddRule: (rule: Omit<CategoryRule, 'id'>) => void;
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

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  state,
  onAddCategory,
  onUpdateCategoryBudget,
  onDeleteCategory,
  onAddRule,
  onDeleteRule,
  onRerunAutoCategorize,
}) => {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [budget, setBudget] = useState('');

  const [rulePattern, setRulePattern] = useState('');
  const [ruleCatId, setRuleCatId] = useState(state.categories[0]?.id || 'groceries');
  const [rerunMsg, setRerunMsg] = useState<string | null>(null);
  const [showDefaultRules, setShowDefaultRules] = useState(false);
  const [defaultRuleSearch, setDefaultRuleSearch] = useState('');

  const catMap = new Map(state.categories.map((c) => [c.id, c]));

  const filteredDefaultRules = useMemo(() => {
    const q = defaultRuleSearch.trim().toLowerCase();
    if (!q) return DEFAULT_RULES;
    return DEFAULT_RULES.filter((r) => {
      const catName = (catMap.get(r.categoryId)?.name || r.categoryId).toLowerCase();
      return r.pattern.toLowerCase().includes(q) || catName.includes(q);
    });
  }, [defaultRuleSearch, state.categories]);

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
    if (!rulePattern.trim()) return;
    onAddRule({
      pattern: rulePattern.trim(),
      categoryId: ruleCatId,
      matchField: 'any',
    });
    setRulePattern('');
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
            <h3 className="card-title">Auto-Categorization Rules</h3>
            <p className="card-subtitle">
              Automatically assign categories whenever SimpleFIN syncs matching merchants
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
            style={{ flex: '1 1 150px' }}
            placeholder="Merchant or keyword (e.g. Trader Joe)"
            value={rulePattern}
            onChange={(e) => setRulePattern(e.target.value)}
            required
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
        </form>

        <div className="table-wrap">
          <table className="categories-table">
            <thead>
              <tr>
                <th>If description / merchant contains</th>
                <th>Assign Category</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {state.rules.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                    No custom rules yet. Built-in rules for 50+ common merchants are active automatically.
                  </td>
                </tr>
              ) : (
                state.rules.map((rule) => {
                  const cat = catMap.get(rule.categoryId);
                  return (
                    <tr key={rule.id}>
                      <td className="categories-pattern-cell" style={{ fontFamily: 'monospace', fontWeight: 600 }}>{rule.pattern}</td>
                      <td>
                        <span className="badge">
                          <span
                            className="cat-dot"
                            style={{ background: cat?.color || '#94a3b8' }}
                          />
                          {cat?.name || rule.categoryId}
                        </span>
                      </td>
                      <td className="text-right">
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => onDeleteRule(rule.id)}
                          aria-label={`Delete rule ${rule.pattern}`}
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

        {/* Expandable Built-in Default Rules */}
        <div
          style={{
            marginTop: 18,
            paddingTop: 14,
            borderTop: '1px solid var(--border)',
          }}
        >
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{
              padding: '4px 0',
              fontWeight: 600,
              fontSize: 13,
              // .btn is white-space: nowrap; this label is long single-line
              // text that overflows narrow cards, so let it wrap.
              whiteSpace: 'normal',
              textAlign: 'left',
              maxWidth: '100%',
            }}
            onClick={() => setShowDefaultRules((v) => !v)}
          >
            {showDefaultRules ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            Built-in Default Rules ({DEFAULT_RULES.length})
            <span className="text-muted" style={{ fontWeight: 400, fontSize: 12 }}>
              — evaluated after your custom rules
            </span>
          </button>

          {showDefaultRules && (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ position: 'relative' }}>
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
                  placeholder="Filter built-in rules by keyword or category..."
                  value={defaultRuleSearch}
                  onChange={(e) => setDefaultRuleSearch(e.target.value)}
                />
              </div>
              <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
                <table className="categories-table">
                  <thead>
                    <tr>
                      <th>Keyword</th>
                      <th>Default Category</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDefaultRules.map((rule) => {
                      const cat = catMap.get(rule.categoryId);
                      return (
                        <tr key={rule.id}>
                          <td className="categories-pattern-cell" style={{ fontFamily: 'monospace', fontSize: 12 }}>{rule.pattern}</td>
                          <td>
                            <span className="badge">
                              <span
                                className="cat-dot"
                                style={{ background: cat?.color || '#94a3b8' }}
                              />
                              {cat?.name || rule.categoryId}
                            </span>
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ fontSize: 11 }}
                              onClick={() => {
                                setRulePattern(rule.pattern);
                                setRuleCatId(rule.categoryId);
                              }}
                            >
                              Override
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
