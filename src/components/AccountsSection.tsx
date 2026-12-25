import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import type { Account, AccountType, AppState } from '../types';
import { formatCurrency, formatPercent, formatSignedCurrency } from '../lib/format';
import { computeHoldingMetrics, formatShares } from '../lib/holdings';
import { slugifyOwner } from '../lib/stateSplit';
import {
  lookupKingCountyProperty,
  type KingCountyPropertyResult,
} from '../lib/property';

interface AccountsSectionProps {
  state: AppState;
  allAccounts: Account[];
  ownerOptions: string[];
  selectedOwner: string;
  onUpdateAccountType: (accountId: string, type: AccountType) => void;
  onUpdateAccountOwner: (accountId: string, owner: string) => void;
  onUpdateAccountPretax: (accountId: string, pretax: boolean) => void;
  onAddOwner: (name: string) => boolean;
  onRenameDefaultOwner: (name: string) => boolean;
  onDeleteOwner: (name: string) => boolean;
  defaultOwnerName: string;
  onAddManualAccount: (account: Omit<Account, 'id' | 'balanceDate' | 'isManual'>) => void;
  onUpdateManualAccount: (
    accountId: string,
    patch: Partial<Pick<Account, 'name' | 'balance' | 'propertyMeta'>>
  ) => void;
  onDeleteManualAccount: (accountId: string) => void;
  onOpenSync?: () => void;
}

export const AccountsSection: React.FC<AccountsSectionProps> = ({
  state,
  allAccounts,
  ownerOptions,
  selectedOwner,
  onUpdateAccountType,
  onUpdateAccountOwner,
  onUpdateAccountPretax,
  onAddOwner,
  onRenameDefaultOwner,
  onDeleteOwner,
  defaultOwnerName,
  onAddManualAccount,
  onUpdateManualAccount,
  onDeleteManualAccount,
  onOpenSync,
}) => {
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [showKingCounty, setShowKingCounty] = useState(false);
  const [showAddUser, setShowAddUser] = useState(false);
  const [showAllAccountsTable, setShowAllAccountsTable] = useState(false);

  // Add user form (new users are maintained in `owners` in user.json)
  const [newUserName, setNewUserName] = useState('');
  const [newUserError, setNewUserError] = useState<string | null>(null);

  // Rename default user form (`defaultOwnerName` in user.json)
  const [renameDefaultName, setRenameDefaultName] = useState(defaultOwnerName);
  const [renameDefaultError, setRenameDefaultError] = useState<string | null>(null);
  useEffect(() => {
    setRenameDefaultName(defaultOwnerName);
  }, [defaultOwnerName]);

  // Two-step delete confirmation for non-default users
  const [confirmingDeleteOwner, setConfirmingDeleteOwner] = useState<string | null>(null);

  // Manual account form
  const [newAccName, setNewAccName] = useState('');
  const [newAccInst, setNewAccInst] = useState('');
  const [newAccType, setNewAccType] = useState<AccountType>('investment');
  const [newAccOwner, setNewAccOwner] = useState<string>(
    selectedOwner === 'All' ? defaultOwnerName : selectedOwner
  );
  const [newAccBalance, setNewAccBalance] = useState('');
  const [newAccPretax, setNewAccPretax] = useState(false);

  // King County property lookup form
  const [kcQuery, setKcQuery] = useState('');
  const [kcLoading, setKcLoading] = useState(false);
  const [kcError, setKcError] = useState<string | null>(null);
  const [kcResults, setKcResults] = useState<KingCountyPropertyResult[]>([]);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  // Inline balance edit for manual accounts
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBalance, setEditingBalance] = useState('');

  // Expandable holdings rows for investment accounts
  const [expandedHoldingsIds, setExpandedHoldingsIds] = useState<Record<string, boolean>>({});
  const toggleAccountHoldings = (accountId: string) => {
    setExpandedHoldingsIds((prev) => ({ ...prev, [accountId]: !prev[accountId] }));
  };

  const handleAddAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(newAccBalance);
    if (!newAccName.trim() || !Number.isFinite(num)) return;
    const signedBal =
      (newAccType === 'credit' || newAccType === 'loan') && num > 0 ? -num : num;
    onAddManualAccount({
      name: newAccName.trim(),
      institution: newAccInst.trim() || 'Manual Account',
      currency: 'USD',
      balance: signedBal,
      type: newAccType,
      owner: newAccOwner,
      ...(newAccPretax ? { pretax: true } : {}),
    });
    setNewAccName('');
    setNewAccInst('');
    setNewAccBalance('');
    setNewAccPretax(false);
    setShowAddAccount(false);
  };

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newUserName.trim();
    if (!name) {
      setNewUserError('Enter a user name.');
      return;
    }
    if (name.toLowerCase() === 'all') {
      setNewUserError('"All" is reserved for the combined view — pick another name.');
      return;
    }
    if (ownerOptions.some((o) => o.toLowerCase() === name.toLowerCase())) {
      setNewUserError(`"${name}" is already a user.`);
      return;
    }
    if (!onAddOwner(name)) {
      setNewUserError(`"${name}" could not be added (already exists?).`);
      return;
    }
    setNewUserName('');
    setNewUserError(null);
    setShowAddUser(false);
  };

  const handleRenameDefaultUser = (e: React.FormEvent) => {
    e.preventDefault();
    const name = renameDefaultName.trim();
    if (!name) {
      setRenameDefaultError('Enter a name for the default user.');
      return;
    }
    if (name.toLowerCase() === 'all') {
      setRenameDefaultError('"All" is reserved for the combined view — pick another name.');
      return;
    }
    if (name.toLowerCase() === defaultOwnerName.toLowerCase()) {
      setRenameDefaultError(`The default user is already named "${defaultOwnerName}".`);
      return;
    }
    const collides = ownerOptions.some(
      (o) =>
        o !== defaultOwnerName &&
        (o.toLowerCase() === name.toLowerCase() || slugifyOwner(o) === slugifyOwner(name))
    );
    if (collides) {
      setRenameDefaultError(`"${name}" conflicts with an existing user.`);
      return;
    }
    if (!onRenameDefaultOwner(name)) {
      setRenameDefaultError(`"${name}" could not be used (already exists?).`);
      return;
    }
    setRenameDefaultError(null);
    setShowAddUser(false);
  };

  const handleKingCountyLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setKcError(null);
    setKcResults([]);
    if (!kcQuery.trim()) return;

    setKcLoading(true);
    try {
      const results = await lookupKingCountyProperty(kcQuery.trim());
      if (results.length === 0) {
        setKcError(
          'No matching King County parcels found. Try just the street number & name (e.g. "400 Broad St") or the 10-digit Parcel ID (PIN).'
        );
      } else {
        setKcResults(results);
      }
    } catch (err) {
      setKcError(err instanceof Error ? err.message : 'King County lookup failed');
    } finally {
      setKcLoading(false);
    }
  };

  const handleAddKingCountyProperty = (prop: KingCountyPropertyResult) => {
    onAddManualAccount({
      name: prop.address || `Parcel ${prop.pin}`,
      institution: 'King County Assessor',
      currency: 'USD',
      balance: prop.totalValue,
      type: 'real_estate',
      propertyMeta: {
        address: prop.address,
        city: prop.city,
        zip: prop.zip,
        pin: prop.pin,
        landValue: prop.landValue,
        improvementValue: prop.improvementValue,
        propertyUse: prop.propertyUse,
        lotSqFt: prop.lotSqFt,
        source: 'king_county',
        lastAssessedAt: prop.fetchedAt,
      },
    });
    setKcResults([]);
    setKcQuery('');
    setShowKingCounty(false);
  };

  const handleRefreshKingCounty = async (acc: Account) => {
    const query = acc.propertyMeta?.pin || acc.propertyMeta?.address;
    if (!query) return;
    setRefreshingId(acc.id);
    try {
      const results = await lookupKingCountyProperty(query);
      if (results.length > 0) {
        const latest = results[0];
        onUpdateManualAccount(acc.id, {
          balance: latest.totalValue,
          propertyMeta: {
            ...(acc.propertyMeta || { address: latest.address, source: 'king_county' }),
            address: latest.address || acc.propertyMeta?.address || '',
            city: latest.city,
            zip: latest.zip,
            pin: latest.pin,
            landValue: latest.landValue,
            improvementValue: latest.improvementValue,
            propertyUse: latest.propertyUse,
            lotSqFt: latest.lotSqFt,
            source: 'king_county',
            lastAssessedAt: latest.fetchedAt,
          },
        });
      }
    } catch {
      // Keep existing balance on network failure
    } finally {
      setRefreshingId(null);
    }
  };

  const handleSaveInlineBalance = (acc: Account) => {
    const num = Number(editingBalance);
    if (!Number.isFinite(num)) return;
    const signedBal =
      (acc.type === 'credit' || acc.type === 'loan') && num > 0 ? -num : num;
    onUpdateManualAccount(acc.id, {
      balance: signedBal,
      // A manual balance edit is newer than the last daily King County pull;
      // keep it until the next daily valuation refresh.
      ...(acc.propertyMeta?.source === 'king_county'
        ? { propertyMeta: { ...acc.propertyMeta, lastAssessedAt: Date.now() } }
        : {}),
    });
    setEditingId(null);
  };

  return (
    <>
      {/* Accounts Breakdown */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Accounts &amp; Real Estate</h3>
            <p className="card-subtitle">
              Assign account owners ({ownerOptions.join(', ')}), look up King County real estate, or add manual accounts
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {onOpenSync && (
              <button className="btn btn-sm" onClick={onOpenSync}>
                <Wallet size={13} /> Sync
              </button>
            )}
            {selectedOwner !== 'All' && (
              <button
                className="btn btn-sm"
                onClick={() => setShowAllAccountsTable((v) => !v)}
              >
                {showAllAccountsTable
                  ? `Showing All (${allAccounts.length})`
                  : `Show All (${allAccounts.length}) to Assign Owners`}
              </button>
            )}
            <button
              className="btn btn-sm"
              onClick={() => {
                setShowAddUser((v) => !v);
                setShowKingCounty(false);
                setShowAddAccount(false);
                setNewUserError(null);
                setRenameDefaultError(null);
                setRenameDefaultName(defaultOwnerName);
                setConfirmingDeleteOwner(null);
              }}
            >
              <UserPlus size={13} /> Add User
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setShowKingCounty((v) => !v);
                setShowAddAccount(false);
                setShowAddUser(false);
              }}
            >
              <Building2 size={13} /> Add Real Estate (King County)
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setShowAddAccount((v) => !v);
                setShowKingCounty(false);
                setShowAddUser(false);
              }}
            >
              <Plus size={13} /> Add Manual Account
            </button>
          </div>
        </div>

        {/* Add User Panel */}
        {showAddUser && (
          <div
            style={{
              padding: 14,
              background: 'var(--surface-subtle)',
              borderRadius: 10,
              marginBottom: 16,
            }}
          >
            <form
              onSubmit={handleAddUser}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                alignItems: 'flex-end',
              }}
            >
            <div className="field">
              <label>New User Name</label>
              <input
                className="input"
                placeholder="e.g., Alex"
                value={newUserName}
                onChange={(e) => {
                  setNewUserName(e.target.value);
                  setNewUserError(null);
                }}
                autoFocus
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">
              <UserPlus size={13} /> Add User
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowAddUser(false)}
              aria-label="Cancel add user"
            >
              <X size={13} />
            </button>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', flexBasis: '100%' }}>
              New users are saved to the owners list in user.json and can then be
              assigned as account owners above.
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontWeight: 600, color: 'var(--text)' }}>Users</span>
                {ownerOptions.map((owner) => {
                  const isDefault = owner.toLowerCase() === defaultOwnerName.toLowerCase();
                  const isConfirming = confirmingDeleteOwner === owner;
                  return (
                    <div
                      key={owner}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>
                        {owner}
                        {isDefault && (
                          <span style={{ color: 'var(--text-muted)' }}> (default)</span>
                        )}
                      </span>
                      {!isDefault &&
                        (isConfirming ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span>
                              Delete {owner}? Their accounts move to {defaultOwnerName}.
                            </span>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                if (onDeleteOwner(owner)) setConfirmingDeleteOwner(null);
                              }}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setConfirmingDeleteOwner(null)}
                              aria-label={`Cancel deleting ${owner}`}
                            >
                              <X size={13} />
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setConfirmingDeleteOwner(owner)}
                            title={`Delete user ${owner}`}
                            aria-label={`Delete user ${owner}`}
                          >
                            <Trash2 size={13} color="#ef4444" />
                          </button>
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
            {newUserError && (
              <div
                className="text-rose"
                style={{ fontSize: 12, fontWeight: 600, flexBasis: '100%' }}
                role="alert"
              >
                {newUserError}
              </div>
            )}
            </form>

            <form
              onSubmit={handleRenameDefaultUser}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                alignItems: 'flex-end',
                marginTop: 14,
                paddingTop: 14,
                borderTop: '1px solid var(--border)',
              }}
            >
              <div className="field">
                <label>Rename Default User (currently “{defaultOwnerName}”)</label>
                <input
                  className="input"
                  placeholder="e.g., Howard"
                  value={renameDefaultName}
                  onChange={(e) => {
                    setRenameDefaultName(e.target.value);
                    setRenameDefaultError(null);
                  }}
                />
              </div>
              <button type="submit" className="btn btn-sm">
                <Pencil size={13} /> Rename Default User
              </button>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', flexBasis: '100%' }}>
                Renaming changes the default owner everywhere (account ownership,
                the top-bar selector, and the synced file name) and is saved to
                defaultOwnerName in user.json.
              </div>
              {renameDefaultError && (
                <div
                  className="text-rose"
                  style={{ fontSize: 12, fontWeight: 600, flexBasis: '100%' }}
                  role="alert"
                >
                  {renameDefaultError}
                </div>
              )}
            </form>
          </div>
        )}

        {/* King County Assessor Lookup Panel */}
        {showKingCounty && (
          <div
            style={{
              padding: 16,
              background: 'var(--surface-subtle)',
              borderRadius: 12,
              marginBottom: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div>
              <strong style={{ fontSize: 14 }}>King County Assessor Property Lookup</strong>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                Fetches official appraised land + building values directly from the public King County GIS Assessor API (no API key needed).
              </div>
            </div>

            <form
              onSubmit={handleKingCountyLookup}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <div style={{ position: 'relative', flex: '1 1 260px' }}>
                <Search
                  size={14}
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
                  style={{ width: '100%', paddingLeft: 32 }}
                  placeholder='Street address (e.g. "400 Broad St, Seattle 98109") or 10-digit PIN'
                  value={kcQuery}
                  onChange={(e) => setKcQuery(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={kcLoading}>
                {kcLoading ? <RefreshCw size={13} className="spin" /> : <Search size={13} />}
                {kcLoading ? 'Searching...' : 'Lookup Assessor Value'}
              </button>
            </form>

            {kcError && (
              <div className="banner banner-error" style={{ padding: '8px 12px', fontSize: 12 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertCircle size={14} /> {kcError}
                </span>
              </div>
            )}

            {kcResults.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>
                  Found {kcResults.length} matching parcel{kcResults.length === 1 ? '' : 's'}:
                </div>
                {kcResults.map((prop) => (
                  <div
                    key={prop.pin + prop.address}
                    style={{
                      background: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {prop.address}
                        {prop.city ? `, ${prop.city}` : ''} {prop.zip}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        PIN: <span className="num">{prop.pin}</span>
                        {prop.propertyUse ? ` · ${prop.propertyUse}` : ''}
                        {prop.lotSqFt > 0 ? ` · ${prop.lotSqFt.toLocaleString()} sq ft lot` : ''}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }} className="num">
                        Land: {formatCurrency(prop.landValue, true)} · Building:{' '}
                        {formatCurrency(prop.improvementValue, true)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Appraised Value</div>
                        <div className="num text-emerald" style={{ fontWeight: 700, fontSize: 16 }}>
                          {formatCurrency(prop.totalValue, true)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleAddKingCountyProperty(prop)}
                      >
                        <Plus size={13} /> Add to Net Worth
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Manual Account Panel */}
        {showAddAccount && (
          <form
            onSubmit={handleAddAccount}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              padding: 14,
              background: 'var(--surface-subtle)',
              borderRadius: 10,
              marginBottom: 16,
              alignItems: 'flex-end',
            }}
          >
            <div className="field">
              <label>Account / Property Name</label>
              <input
                className="input"
                placeholder="e.g., 401(k) or Primary Home"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Institution / Source</label>
              <input
                className="input"
                placeholder="e.g., Fidelity or Manual"
                value={newAccInst}
                onChange={(e) => setNewAccInst(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Type</label>
              <select
                className="select"
                value={newAccType}
                onChange={(e) => setNewAccType(e.target.value as AccountType)}
              >
                <option value="checking">Checking (Asset)</option>
                <option value="savings">Savings (Asset)</option>
                <option value="investment">Investment (Asset)</option>
                <option value="real_estate">Real Estate (Asset)</option>
                <option value="credit">Credit Card (Liability)</option>
                <option value="loan">Loan / Mortgage (Liability)</option>
              </select>
            </div>
            <div className="field">
              <label>Owner</label>
              <select
                className="select"
                value={newAccOwner}
                onChange={(e) => setNewAccOwner(e.target.value)}
              >
                {ownerOptions.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Current Value / Balance ($)</label>
              <input
                type="number"
                step="0.01"
                className="input"
                placeholder="45000"
                value={newAccBalance}
                onChange={(e) => setNewAccBalance(e.target.value)}
                required
              />
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12.5,
                cursor: 'pointer',
                paddingBottom: 6,
              }}
              title="Exempt dividends and interest in this account from the federal tax estimator"
            >
              <input
                type="checkbox"
                checked={newAccPretax}
                onChange={(e) => setNewAccPretax(e.target.checked)}
              />
              Pre-tax
            </label>
            <button type="submit" className="btn btn-primary btn-sm">
              Add Account
            </button>
          </form>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Account / Property</th>
                <th>Owner</th>
                <th>Type</th>
                <th>Tax</th>
                <th className="text-right">Balance / Value</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(showAllAccountsTable ? allAccounts : state.accounts).map((acc) => {
                const isLiab = acc.type === 'credit' || acc.type === 'loan' || acc.balance < 0;
                const isEditing = editingId === acc.id;
                const holdings = acc.holdings || [];
                const isExpanded = Boolean(expandedHoldingsIds[acc.id]) && holdings.length > 0;
                const holdingsTotal = holdings.reduce((s, h) => s + h.marketValue, 0);
                return (
                  <React.Fragment key={acc.id}>
                  <tr>
                    <td>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {acc.name}
                        {acc.propertyMeta?.source === 'king_county' ? (
                          <span className="badge badge-emerald">King County</span>
                        ) : acc.isManual ? (
                          <span className="badge">Manual</span>
                        ) : null}
                        {acc.pretax && (
                          <span
                            className="badge"
                            title="Dividends & interest in this account are exempted from the federal tax estimator"
                          >
                            Pre-tax
                          </span>
                        )}
                        {holdings.length > 0 && (
                          <button
                            type="button"
                            className="badge"
                            style={{
                              cursor: 'pointer',
                              border: 'none',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3,
                            }}
                            onClick={() => toggleAccountHoldings(acc.id)}
                            aria-expanded={isExpanded}
                            aria-label={`Toggle holdings for ${acc.name}`}
                          >
                            {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            {holdings.length} {holdings.length === 1 ? 'holding' : 'holdings'}
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        {acc.institution}
                        {acc.propertyMeta?.pin ? ` · PIN ${acc.propertyMeta.pin}` : ''}
                        {acc.propertyMeta?.landValue !== undefined
                          ? ` · Land ${formatCurrency(acc.propertyMeta.landValue, true)} + Bldg ${formatCurrency(acc.propertyMeta.improvementValue || 0, true)}`
                          : ''}
                      </div>
                    </td>
                    <td>
                      <select
                        className="cat-select"
                        value={acc.owner || defaultOwnerName}
                        onChange={(e) => onUpdateAccountOwner(acc.id, e.target.value)}
                        aria-label={`Owner for ${acc.name}`}
                      >
                        {ownerOptions.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        className="cat-select"
                        value={acc.type}
                        onChange={(e) => onUpdateAccountType(acc.id, e.target.value as AccountType)}
                      >
                        <option value="checking">Checking</option>
                        <option value="savings">Savings</option>
                        <option value="investment">Investment</option>
                        <option value="real_estate">Real Estate</option>
                        <option value="credit">Credit Card</option>
                        <option value="loan">Loan / Mortgage</option>
                        <option value="other">Other</option>
                      </select>
                    </td>
                    <td>
                      {acc.type === 'credit' || acc.type === 'loan' || acc.type === 'real_estate' ? (
                        <span className="text-muted" style={{ fontSize: 12 }}>—</span>
                      ) : (
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 12,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                          title="Exempt dividends & interest in this account from the federal tax estimator"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(acc.pretax)}
                            onChange={(e) => onUpdateAccountPretax(acc.id, e.target.checked)}
                            aria-label={`Pre-tax for ${acc.name}`}
                          />
                          Pre-tax
                        </label>
                      )}
                    </td>
                    <td
                      className={`text-right num ${isLiab ? 'text-rose' : 'text-emerald'}`}
                      style={{ fontWeight: 700 }}
                    >
                      {isEditing ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <input
                            type="number"
                            step="0.01"
                            className="input num"
                            style={{ width: 115, padding: '4px 8px', textAlign: 'right' }}
                            value={editingBalance}
                            onChange={(e) => setEditingBalance(e.target.value)}
                            autoFocus
                          />
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => handleSaveInlineBalance(acc)}
                            aria-label="Save balance"
                          >
                            <Check size={13} />
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel edit"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        formatCurrency(acc.balance)
                      )}
                    </td>
                    <td className="text-right" style={{ whiteSpace: 'nowrap' }}>
                      {acc.propertyMeta?.source === 'king_county' && (
                        <button
                          className="btn btn-ghost btn-sm"
                          title="Refresh appraised value from King County Assessor"
                          onClick={() => handleRefreshKingCounty(acc)}
                          disabled={refreshingId === acc.id}
                          aria-label={`Refresh ${acc.name} from King County`}
                        >
                          <RefreshCw
                            size={14}
                            className={refreshingId === acc.id ? 'spin' : ''}
                          />
                        </button>
                      )}
                      {acc.isManual && !isEditing && (
                        <button
                          className="btn btn-ghost btn-sm"
                          title="Edit value / balance"
                          onClick={() => {
                            setEditingId(acc.id);
                            setEditingBalance(String(Math.abs(acc.balance)));
                          }}
                          aria-label={`Edit ${acc.name}`}
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                      {acc.isManual && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => onDeleteManualAccount(acc.id)}
                          aria-label={`Delete ${acc.name}`}
                        >
                          <Trash2 size={14} color="#ef4444" />
                        </button>
                      )}
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr style={{ background: 'var(--surface-subtle)' }}>
                      <td colSpan={6} style={{ padding: '10px 14px' }}>
                        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                          Holdings in {acc.name} ({holdings.length})
                        </div>
                        <table style={{ width: '100%', fontSize: 12.5 }}>
                          <thead>
                            <tr>
                              <th style={{ padding: '4px 6px' }}>Security</th>
                              <th className="text-right" style={{ padding: '4px 6px' }}>Shares</th>
                              <th className="text-right" style={{ padding: '4px 6px' }}>Market Value</th>
                              <th className="text-right" style={{ padding: '4px 6px' }}>Gain / Loss</th>
                              <th className="text-right" style={{ padding: '4px 6px' }}>Weight</th>
                            </tr>
                          </thead>
                          <tbody>
                            {holdings.map((h) => {
                              const m = computeHoldingMetrics(h, holdingsTotal);
                              return (
                                <tr key={h.id}>
                                  <td style={{ padding: '5px 6px' }}>
                                    <span style={{ fontWeight: 700 }}>{h.symbol || '—'}</span>
                                    <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 11.5 }}>
                                      {h.description}
                                    </span>
                                  </td>
                                  <td className="text-right num" style={{ padding: '5px 6px' }}>
                                    {formatShares(h.shares)}
                                  </td>
                                  <td className="text-right num" style={{ padding: '5px 6px', fontWeight: 600 }}>
                                    {formatCurrency(h.marketValue)}
                                  </td>
                                  <td
                                    className={`text-right num ${
                                      m.gainDollar !== undefined
                                        ? m.gainDollar >= 0
                                          ? 'text-emerald'
                                          : 'text-rose'
                                        : 'text-muted'
                                    }`}
                                    style={{ padding: '5px 6px' }}
                                  >
                                    {m.gainDollar !== undefined
                                      ? `${formatSignedCurrency(m.gainDollar)}${
                                          m.gainPct !== undefined
                                            ? ` (${m.gainPct >= 0 ? '+' : ''}${formatPercent(m.gainPct)})`
                                            : ''
                                        }`
                                      : '—'}
                                  </td>
                                  <td className="text-right num text-muted" style={{ padding: '5px 6px' }}>
                                    {formatPercent(m.allocationPct)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
};
