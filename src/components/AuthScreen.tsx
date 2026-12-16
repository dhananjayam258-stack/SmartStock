import React, { useState } from 'react';
import { Store, ShieldCheck, KeyRound, UserCheck, ArrowRight, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

type AuthTab = 'owner-login' | 'owner-register' | 'employee-login';
type EmployeeLoginMode = 'pin' | 'password';

export function AuthScreen({ onOpenAdmin }: { onOpenAdmin?: () => void }) {
  const { loginOwner, registerOwner, loginOwnerWithGoogle, loginEmployeeWithPin, loginEmployeeWithPassword } =
    useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<AuthTab>('owner-login');
  const [empMode, setEmpMode] = useState<EmployeeLoginMode>('pin');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Owner login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Owner register state
  const [regOwnerName, setRegOwnerName] = useState('');
  const [regShopName, setRegShopName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regAddress, setRegAddress] = useState('');
  const [regGstin, setRegGstin] = useState('');

  // Employee login state
  const [joinCode, setJoinCode] = useState('');
  const [empName, setEmpName] = useState('');
  const [empPin, setEmpPin] = useState('');
  const [empIdCode, setEmpIdCode] = useState('');
  const [empPassword, setEmpPassword] = useState('');

  const handleOwnerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await loginOwner(loginEmail.trim(), loginPassword);
      showToast('Signed in to your shop workspace.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOwnerRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await registerOwner({
        ownerName: regOwnerName.trim(),
        shopName: regShopName.trim(),
        email: regEmail.trim(),
        password: regPassword,
        phone: regPhone.trim(),
        address: regAddress.trim(),
        gstin: regGstin.trim(),
      });
      showToast('Shop workspace created. Starting with a clean inventory.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await loginOwnerWithGoogle();
      showToast('Signed in with Google.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Sign-In cancelled or failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmployeeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (empMode === 'pin') {
        await loginEmployeeWithPin({
          joinCode: joinCode.trim().toUpperCase(),
          employeeName: empName.trim(),
          pin: empPin.trim(),
        });
      } else {
        await loginEmployeeWithPassword({
          employeeId: empIdCode.trim().toUpperCase(),
          password: empPassword,
        });
      }
      showToast('Shift session started. Welcome back.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Employee sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Context Panel */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#16A34A] flex items-center justify-center">
                <Store className="w-5 h-5 text-white" />
              </div>
              <span className="text-xl font-bold tracking-tight font-display">SmartStock</span>
            </div>

            <h1 className="mt-8 text-3xl font-bold leading-tight tracking-tight [text-wrap:balance]">
              Complete retail operations in one synchronized system.
            </h1>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              Every POS invoice, stock deduction, supplier purchase, expense, customer credit balance, and staff shift
              updates your ledger atomically in real time.
            </p>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-800 space-y-4 text-sm text-slate-300">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-white">Atomic Stock Synchronization</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Prevents negative inventory and automatically logs every movement.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-white">Owner-Controlled Join Codes & PINs</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Shop join codes and staff PINs stay visible exclusively to owners for controlled onboarding.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <UserCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-white">Verified Staff Shift Logs</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Server-timestamped login, logout, session duration, and sales attribution.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 flex flex-col justify-center">
          {/* Segmented Role / Action Tabs */}
          <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg mb-6" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'owner-login'}
              onClick={() => {
                setTab('owner-login');
                setErrorMsg(null);
              }}
              className={`flex-1 py-2 px-3 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'owner-login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Owner Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'owner-register'}
              onClick={() => {
                setTab('owner-register');
                setErrorMsg(null);
              }}
              className={`flex-1 py-2 px-3 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'owner-register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Shop
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'employee-login'}
              onClick={() => {
                setTab('employee-login');
                setErrorMsg(null);
              }}
              className={`flex-1 py-2 px-3 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'employee-login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Employee Sign In
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700"
            >
              {errorMsg}
            </div>
          )}

          {tab === 'owner-login' && (
            <form onSubmit={handleOwnerLogin} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Sign in to your shop</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Access business overview, inventory, POS billing, and team controls.
                </p>
              </div>

              <div>
                <label htmlFor="owner-login-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Email Address
                </label>
                <input
                  id="owner-login-email"
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="owner@yourshop.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              <div>
                <label htmlFor="owner-login-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Password
                </label>
                <input
                  id="owner-login-password"
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                Sign In as Owner
              </button>

              <div className="relative py-2">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white px-3 text-slate-500">or continue with</span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleGoogleLogin}
                className="w-full py-2.5 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                Sign In with Google
              </button>
            </form>
          )}

          {tab === 'owner-register' && (
            <form onSubmit={handleOwnerRegister} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Create your SmartStock shop</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Starts with a clean, empty inventory and zero financial records.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-owner-name" className="block text-sm font-medium text-slate-700 mb-1">
                    Owner Name *
                  </label>
                  <input
                    id="reg-owner-name"
                    type="text"
                    required
                    value={regOwnerName}
                    onChange={(e) => setRegOwnerName(e.target.value)}
                    placeholder="Rajesh Verma"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
                <div>
                  <label htmlFor="reg-shop-name" className="block text-sm font-medium text-slate-700 mb-1">
                    Shop Name *
                  </label>
                  <input
                    id="reg-shop-name"
                    type="text"
                    required
                    value={regShopName}
                    onChange={(e) => setRegShopName(e.target.value)}
                    placeholder="Verma Supermart"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700 mb-1">
                    Email Address *
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="rajesh@vermasupermart.com"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
                <div>
                  <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700 mb-1">
                    Password * (min 6 chars)
                  </label>
                  <input
                    id="reg-password"
                    type="password"
                    required
                    minLength={6}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Create password"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-phone" className="block text-sm font-medium text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    id="reg-phone"
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
                <div>
                  <label htmlFor="reg-gstin" className="block text-sm font-medium text-slate-700 mb-1">
                    GSTIN (optional)
                  </label>
                  <input
                    id="reg-gstin"
                    type="text"
                    value={regGstin}
                    onChange={(e) => setRegGstin(e.target.value)}
                    placeholder="27AABCU9603R1ZM"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A] font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="reg-address" className="block text-sm font-medium text-slate-700 mb-1">
                  Shop Address
                </label>
                <input
                  id="reg-address"
                  type="text"
                  value={regAddress}
                  onChange={(e) => setRegAddress(e.target.value)}
                  placeholder="42 Market Road, Sector 4"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Store className="w-4 h-4" />}
                Create Shop Account
              </button>
            </form>
          )}

          {tab === 'employee-login' && (
            <form onSubmit={handleEmployeeLogin} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Employee Shift Sign In</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Enter the Shop Join Code, your name, and your PIN shared by your shop owner, or use your Employee ID.
                </p>
              </div>

              <div className="flex gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setEmpMode('pin');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    empMode === 'pin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Join Code + Name + PIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmpMode('password');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    empMode === 'password' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Employee ID + Password
                </button>
              </div>

              {empMode === 'pin' ? (
                <>
                  <div>
                    <label htmlFor="emp-join-code" className="block text-sm font-medium text-slate-700 mb-1">
                      Shop Join Code
                    </label>
                    <input
                      id="emp-join-code"
                      type="text"
                      required
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                      placeholder="SS-XXXXXX"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg font-mono uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-name-input" className="block text-sm font-medium text-slate-700 mb-1">
                      Your Name (or Employee ID)
                    </label>
                    <input
                      id="emp-name-input"
                      type="text"
                      required
                      value={empName}
                      onChange={(e) => setEmpName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-pin-input" className="block text-sm font-medium text-slate-700 mb-1">
                      Login PIN
                    </label>
                    <input
                      id="emp-pin-input"
                      type="password"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={empPin}
                      onChange={(e) => setEmpPin(e.target.value)}
                      placeholder="4-6 digit PIN"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label htmlFor="emp-id-input" className="block text-sm font-medium text-slate-700 mb-1">
                      Employee ID
                    </label>
                    <input
                      id="emp-id-input"
                      type="text"
                      required
                      value={empIdCode}
                      onChange={(e) => setEmpIdCode(e.target.value.toUpperCase())}
                      placeholder="EMP-1001"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-pwd-input" className="block text-sm font-medium text-slate-700 mb-1">
                      Password
                    </label>
                    <input
                      id="emp-pwd-input"
                      type="password"
                      required
                      value={empPassword}
                      onChange={(e) => setEmpPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                Start Shift & Sign In
              </button>
            </form>
          )}

          {onOpenAdmin && (
            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Platform administrator access</span>
              <button
                type="button"
                onClick={onOpenAdmin}
                className="font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4"
              >
                Admin Login
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
