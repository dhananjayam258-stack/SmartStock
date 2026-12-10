import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency } from '../utils/calculations';
import type { EmployeePermissions, EmployeeRecord } from '../types/smartstock';

const PERMISSION_LABELS: { key: keyof EmployeePermissions; label: string; desc: string }[] = [
  { key: 'can_view_inventory', label: 'View Inventory', desc: 'Inspect stock levels & products' },
  { key: 'can_edit_inventory', label: 'Edit Inventory', desc: 'Add, update & restock products' },
  { key: 'can_bill', label: 'Billing & POS', desc: 'Generate bills & invoices' },
  { key: 'can_view_own_sales', label: 'View Own Sales', desc: 'See personal bills & totals' },
  { key: 'can_manage_customers', label: 'Manage Customers', desc: 'Create & edit customer profiles' },
  { key: 'can_record_payments', label: 'Record Payments', desc: 'Collect pending customer dues' },
  { key: 'can_process_returns', label: 'Process Returns', desc: 'Cancel invoices & issue refunds' },
  { key: 'can_view_reports', label: 'View Reports', desc: 'Access shop-wide analytics & reports' },
];

const DEFAULT_PERMS: EmployeePermissions = {
  can_view_inventory: true,
  can_edit_inventory: false,
  can_bill: true,
  can_view_own_sales: true,
  can_manage_customers: true,
  can_record_payments: true,
  can_process_returns: false,
  can_view_reports: false,
};

function generateRandomPin(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function EmployeesPage() {
  const { shop, refreshSession } = useAuth();
  const { showToast, confirmAction } = useToast();

  const [joinCode, setJoinCode] = useState(shop?.joinCode || '');
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cRole, setCRole] = useState('Cashier');
  const [cJoinDate, setCJoinDate] = useState(new Date().toISOString().slice(0, 10));
  const [cPassword, setCPassword] = useState('');
  const [cPin, setCPin] = useState(generateRandomPin());
  const [cPerms, setCPerms] = useState<EmployeePermissions>(DEFAULT_PERMS);
  const [savingCreate, setSavingCreate] = useState(false);

  // Edit Modal
  const [editingEmp, setEditingEmp] = useState<EmployeeRecord | null>(null);
  const [eName, setEName] = useState('');
  const [ePhone, setEPhone] = useState('');
  const [eEmail, setEEmail] = useState('');
  const [eRole, setERole] = useState('');
  const [eStatus, setEStatus] = useState<'active' | 'inactive'>('active');
  const [ePerms, setEPerms] = useState<EmployeePermissions>(DEFAULT_PERMS);
  const [savingEdit, setSavingEdit] = useState(false);

  // Reset Credentials Modal
  const [resetEmp, setResetEmp] = useState<EmployeeRecord | null>(null);
  const [rPassword, setRPassword] = useState('');
  const [rPin, setRPin] = useState('');
  const [savingReset, setSavingReset] = useState(false);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ joinCode: string; employees: EmployeeRecord[] }>('/api/employees');
      setJoinCode(res.joinCode);
      setEmployees(res.employees);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load employees.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  const copyText = async (text: string, key: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast(msg);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      showToast('Unable to copy automatically — please copy manually.', 'error');
    }
  };

  const handleRegenerateJoinCode = async () => {
    const ok = await confirmAction({
      title: 'Regenerate Shop Join Code?',
      message:
        'Employees using the Join Code + Name + PIN screen will need the new Join Code going forward. Existing Employee ID + Password logins remain unchanged.',
      confirmLabel: 'Regenerate Code',
    });
    if (!ok) return;

    try {
      const res = await apiRequest<{ joinCode: string }>('/api/employees/join-code/regenerate', {
        method: 'POST',
      });
      setJoinCode(res.joinCode);
      await refreshSession();
      showToast(`New Shop Join Code generated: ${res.joinCode}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to regenerate join code.', 'error');
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCreate(true);
    try {
      const res = await apiRequest<{ employee: EmployeeRecord }>('/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          name: cName,
          phone: cPhone,
          email: cEmail,
          roleTitle: cRole,
          joiningDate: cJoinDate,
          password: cPassword,
          pin: cPin,
          permissions: cPerms,
        }),
      });
      showToast(
        `Created ${res.employee.name} (${res.employee.employeeCode}) · PIN ${res.employee.sharePin}`
      );
      setCreateOpen(false);
      setCName('');
      setCPhone('');
      setCEmail('');
      setCRole('Cashier');
      setCPassword('');
      setCPin(generateRandomPin());
      setCPerms(DEFAULT_PERMS);
      await loadEmployees();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create employee.', 'error');
    } finally {
      setSavingCreate(false);
    }
  };

  const openEditModal = (emp: EmployeeRecord) => {
    setEditingEmp(emp);
    setEName(emp.name);
    setEPhone(emp.phone);
    setEEmail(emp.email);
    setERole(emp.roleTitle);
    setEStatus(emp.status);
    setEPerms({ ...emp.permissions });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setSavingEdit(true);
    try {
      await apiRequest(`/api/employees/${editingEmp.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: eName,
          phone: ePhone,
          email: eEmail,
          roleTitle: eRole,
          status: eStatus,
          permissions: ePerms,
        }),
      });
      showToast(`Updated ${eName}'s profile and permissions.`);
      setEditingEmp(null);
      await loadEmployees();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update employee.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResetCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetEmp) return;
    if (!rPassword.trim() && !rPin.trim()) {
      showToast('Enter a new password or a new 4–6 digit PIN.', 'error');
      return;
    }
    setSavingReset(true);
    try {
      await apiRequest(`/api/employees/${resetEmp.id}/reset-credentials`, {
        method: 'POST',
        body: JSON.stringify({
          password: rPassword.trim() || undefined,
          pin: rPin.trim() || undefined,
        }),
      });
      showToast(`Credentials updated for ${resetEmp.name}.`);
      setResetEmp(null);
      setRPassword('');
      setRPin('');
      await loadEmployees();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reset credentials.', 'error');
    } finally {
      setSavingReset(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Employee Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            Create staff accounts, assign role permissions, and share your private Shop Join Code &amp; employee PINs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCPin(generateRandomPin());
            setCreateOpen(true);
          }}
          className="px-4 py-2.5 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Add Employee
        </button>
      </div>

      {/* Owner-Only Shop Join Code Panel */}
      <div className="bg-white border border-emerald-200 rounded-xl shadow-xs p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#16A34A]">
              <ShieldCheck className="w-4 h-4" />
              <span>Owner-Only Staff Onboarding</span>
            </div>
            <h2 className="text-base font-bold text-slate-900">Shop Join Code for Employee PIN Login</h2>
            <p className="text-xs text-slate-600 max-w-2xl">
              Share this Join Code along with an employee&apos;s exact name and private PIN so they can sign in quickly
              from the Employee Login tab. This Join Code and employee PINs are strictly hidden from employee accounts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 block">
                Shop Join Code
              </span>
              <span className="font-mono text-lg font-bold text-slate-900 tracking-wider">
                {joinCode || '---'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void copyText(joinCode, 'joincode', 'Shop Join Code copied to clipboard.')}
              className="px-3.5 py-2.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedKey === 'joincode' ? (
                <Check className="w-4 h-4 text-[#16A34A]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              Copy Join Code
            </button>

            <button
              type="button"
              onClick={() => void handleRegenerateJoinCode()}
              className="px-3.5 py-2.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              Regenerate
            </button>
          </div>
        </div>
      </div>

      {/* Employees Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading staff accounts...</div>
        ) : employees.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">No employees added yet</p>
            <p className="text-xs text-slate-500">
              Add your first cashier or store manager to assign billing permissions and share their Join Code + PIN.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Role &amp; Joined</th>
                  <th className="py-3 px-4">Owner Share PIN</th>
                  <th className="py-3 px-4 text-right">Bills / Sales</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {employees.map((emp) => {
                  const inviteMsg = `SmartStock Staff Login — Shop: ${shop?.name || ''} | Join Code: ${joinCode} | Name: ${emp.name} | PIN: ${emp.sharePin} | Employee ID: ${emp.employeeCode}`;
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{emp.name}</span>
                          {emp.isOnline && (
                            <span className="text-[11px] font-semibold text-[#16A34A] flex items-center gap-1">
                              <UserCheck className="w-3.5 h-3.5" />
                              Online
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">
                          {emp.employeeCode}
                          {emp.phone ? ` · ${emp.phone}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800">{emp.roleTitle}</div>
                        <div className="text-xs text-slate-500 font-mono">{emp.joiningDate}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 tracking-wider">
                            {emp.sharePin || '----'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                inviteMsg,
                                `invite-${emp.id}`,
                                `Copied Join Code + ${emp.name}'s PIN invite.`
                              )
                            }
                            className="text-xs font-medium text-[#16A34A] hover:underline flex items-center gap-1"
                          >
                            {copiedKey === `invite-${emp.id}` ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            Copy Invite
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatCurrency(emp.totalSales)}
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">{emp.totalBills} bills</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold capitalize ${
                            emp.status === 'active' ? 'text-[#16A34A]' : 'text-red-600'
                          }`}
                        >
                          {emp.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openEditModal(emp)}
                            className="text-xs font-medium text-slate-700 hover:text-slate-900 flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit / Permissions
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetEmp(emp);
                              setRPassword('');
                              setRPin(generateRandomPin());
                            }}
                            className="text-xs font-medium text-[#16A34A] hover:underline flex items-center gap-1"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            Reset PIN/Pass
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Employee Modal */}
      {createOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-bold text-slate-900">Create Employee Account</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateEmployee} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    placeholder="Ravi Kumar"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role Title</label>
                  <input
                    type="text"
                    value={cRole}
                    onChange={(e) => setCRole(e.target.value)}
                    placeholder="Cashier / Store Manager"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={cEmail}
                    onChange={(e) => setCEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Temporary Password *</label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={cPassword}
                    onChange={(e) => setCPassword(e.target.value)}
                    placeholder="Min 4 characters"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Login PIN (4–6 digits, Owner-shared) *
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      pattern="\d{4,6}"
                      value={cPin}
                      onChange={(e) => setCPin(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setCPin(generateRandomPin())}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      Random
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Joining Date</label>
                  <input
                    type="date"
                    value={cJoinDate}
                    onChange={(e) => setCJoinDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">Role Permissions</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {PERMISSION_LABELS.map((p) => (
                    <label
                      key={p.key}
                      className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={cPerms[p.key]}
                        onChange={(e) => setCPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))}
                        className="mt-0.5 rounded border-slate-300 text-[#16A34A] focus:ring-[#16A34A]"
                      />
                      <div>
                        <span className="text-xs font-semibold text-slate-900 block">{p.label}</span>
                        <span className="text-[11px] text-slate-500">{p.desc}</span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCreate}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-lg disabled:opacity-60"
                >
                  {savingCreate ? 'Creating...' : 'Create Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Employee & Permissions Modal */}
      {editingEmp && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                Edit Employee · <span className="font-mono text-slate-600">{editingEmp.employeeCode}</span>
              </h2>
              <button type="button" onClick={() => setEditingEmp(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={eName}
                    onChange={(e) => setEName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role Title</label>
                  <input
                    type="text"
                    value={eRole}
                    onChange={(e) => setERole(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={ePhone}
                    onChange={(e) => setEPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Account Status</label>
                  <select
                    value={eStatus}
                    onChange={(e) => setEStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Active (Login Enabled)</option>
                    <option value="inactive">Inactive (Login Blocked)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={eEmail}
                    onChange={(e) => setEEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">Role Permissions</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {PERMISSION_LABELS.map((p) => (
                    <label
                      key={p.key}
                      className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={ePerms[p.key]}
                        onChange={(e) => setEPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))}
                        className="mt-0.5 rounded border-slate-300 text-[#16A34A] focus:ring-[#16A34A]"
                      />
                      <div>
                        <span className="text-xs font-semibold text-slate-900 block">{p.label}</span>
                        <span className="text-[11px] text-slate-500">{p.desc}</span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingEmp(null)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-lg disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Credentials Modal */}
      {resetEmp && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">Reset Credentials · {resetEmp.name}</h2>
            <p className="text-xs text-slate-500 mt-1">
              Update either password, Join-Code login PIN, or both. Leave blank to keep unchanged.
            </p>

            <form onSubmit={handleResetCredentials} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">New Password (Optional)</label>
                <input
                  type="password"
                  minLength={4}
                  value={rPassword}
                  onChange={(e) => setRPassword(e.target.value)}
                  placeholder="Min 4 characters"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">New 4–6 Digit PIN (Optional)</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    pattern="\d{4,6}"
                    value={rPin}
                    onChange={(e) => setRPin(e.target.value)}
                    placeholder="4–6 digits"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setRPin(generateRandomPin())}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                  >
                    Random
                  </button>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetEmp(null)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingReset}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg disabled:opacity-60"
                >
                  {savingReset ? 'Updating...' : 'Update Credentials'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
