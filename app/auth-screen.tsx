"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Eye, EyeOff, Film, FileText, Mail, ShieldCheck } from "lucide-react";

export default function AuthScreen() {
  const [register, setRegister] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (register && password !== confirmation) { setError("As senhas não coincidem."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: register ? "register" : "login", name, email, password }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Não foi possível entrar. Tente novamente.");
      window.location.assign("/");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Não foi possível acessar sua conta.");
      setBusy(false);
    }
  }

  function changeMode() {
    setRegister(value => !value); setError(""); setPassword(""); setConfirmation(""); setShowPassword(false);
  }

  return <main className="auth-layout">
    <aside className="auth-hero" aria-label="Tomada">
      <div className="brand auth-brand">Tomada</div>
      <div className="auth-hero-main">
        <div className="auth-hero-copy"><h1>Seu próximo anúncio começa aqui.</h1><p>Crie o roteiro, grave no seu ritmo e transforme seu vídeo em um criativo pronto para compartilhar.</p></div>
        <div className="auth-illustration" aria-hidden="true">
          <div className="auth-preview"><div className="auth-preview-head"><span className="auth-preview-logo"><Film size={19} /></span><span>Seu anúncio</span><span className="auth-preview-ready"><Check size={13} /> Pronto</span></div>
            <div className="auth-preview-video"><span className="auth-deco-card">Uma ideia.<br />Um anúncio.</span><div className="auth-preview-play"><Film size={37} strokeWidth={1.3} /></div><span className="auth-deco-caption">Crie. Grave. Publique.</span></div>
            <div className="auth-preview-timeline"><i /><i /><i /><i /><i /></div>
          </div>
          <div className="auth-float"><FileText size={21} /><span><strong>Roteiro salvo</strong><small>Continue quando quiser</small></span></div>
        </div>
      </div>
      <div className="auth-hero-footer"><ShieldCheck size={17} /> Seus projetos ficam na sua conta.</div>
    </aside>
    <section className="auth-main">
      <div className="auth-form-wrap">
        <div className="auth-mobile-brand brand">Tomada</div>
        <div className="auth-form-heading"><span className="auth-kicker">ESTÚDIO DE CRIATIVOS</span><h2>{register ? "Crie sua conta" : "Bem-vindo de volta"}</h2>
          <p>{register ? "Comece a organizar e produzir seus anúncios." : "Entre para continuar seus criativos."}</p></div>
        <form className="auth-form" onSubmit={submit}>
          {register && <label className="auth-field">Seu nome<input autoComplete="name" required minLength={2} maxLength={80} placeholder="Como podemos chamar você?" value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>}
          <label className="auth-field">E-mail <div className="auth-input"><Mail size={18} aria-hidden="true" /><input type="email" autoComplete="email" required maxLength={254} placeholder="seu@email.com" value={email} onChange={event => setEmail(event.target.value)} disabled={busy} /></div></label>
          <label className="auth-field">Senha <div className="auth-input"><input type={showPassword ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} required minLength={register ? 8 : 1} maxLength={128} placeholder={register ? "Pelo menos 8 caracteres" : "Sua senha"} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} />
            <button className="auth-show" type="button" aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={20} /> : <Eye size={20} />}</button></div></label>
          {register && <label className="auth-field">Confirme sua senha<input type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={8} maxLength={128} placeholder="Repita a senha" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} /></label>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="primary auth-submit" type="submit" disabled={busy}>{busy ? "Aguarde…" : register ? "Criar minha conta" : "Entrar"}<ArrowRight size={20} aria-hidden="true" /></button>
        </form>
        <div className="auth-switch">{register ? "Já tem uma conta?" : "Ainda não tem uma conta?"} <button type="button" disabled={busy} onClick={changeMode}>{register ? "Entrar" : "Cadastre-se"}</button></div>
        <div className="auth-local"><ShieldCheck size={16} aria-hidden="true" /> Ambiente local do Tomada</div>
      </div>
    </section>
  </main>;
}
