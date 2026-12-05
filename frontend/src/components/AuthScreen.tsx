import React, { useState } from "react";
import { CloudUpload, Lock, ShieldCheck, AlertCircle } from "lucide-react";
import { api, setToken } from "../api/client";
import type { UserSummary } from "../types/api";

interface Props {
  needsSetup: boolean;
  onAuthenticated: (user: UserSummary) => void;
}

export const AuthScreen: React.FC<Props> = ({ needsSetup, onAuthenticated }) => {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [projectName, setProjectName] = useState("Default Media Project");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (needsSetup) {
        const res = await api.initialSetup({
          email,
          full_name: fullName,
          password,
          default_project_name: projectName,
        });
        setToken(res.access_token);
        onAuthenticated(res.user);
      } else {
        const res = await api.login(email, password);
        setToken(res.access_token);
        onAuthenticated(res.user);
      }
    } catch (err: any) {
      setError(err?.message || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FB] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200/80 shadow-sm p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
            <CloudUpload className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Media Storage</h1>
            <p className="text-xs text-slate-500">FOMM-D Self-Hosted BaaS</p>
          </div>
        </div>

        <h2 className="text-xl font-semibold text-slate-900 mb-1">
          {needsSetup ? "Initial Administrator Setup" : "Sign in to your account"}
        </h2>
        <p className="text-sm text-slate-500 mb-6">
          {needsSetup
            ? "Create the first administrator account. No default passwords are shipped."
            : "Access your self-hosted media library, API keys, and storage settings."}
        </p>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-700"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {needsSetup && (
            <div>
              <label htmlFor="full-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                Administrator Full Name
              </label>
              <input
                id="full-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Alex Morgan"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          )}

          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@media.local"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-medium text-slate-700 mb-1.5">
              Password {needsSetup && <span className="text-slate-400">(minimum 12 characters)</span>}
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={needsSetup ? 12 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {needsSetup && (
            <div>
              <label htmlFor="project-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                Initial Project Name
              </label>
              <input
                id="project-name"
                type="text"
                required
                minLength={2}
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium text-sm py-2.5 px-4 flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            {needsSetup ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            {loading ? "Please wait..." : needsSetup ? "Complete Setup & Sign In" : "Sign In"}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between">
          <span>100% Local &amp; Offline Ready</span>
          <span>API v1</span>
        </div>
      </div>
    </div>
  );
};
