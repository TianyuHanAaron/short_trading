import { hasOperatorAuth } from "@mvp/config";
import { LoginForm } from "../../components/login-form";

export default async function LoginPage({
  searchParams
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const nextPath = next && next.startsWith("/") ? next : "/";

  return (
    <main className="page narrow-page">
      <section className="hero">
        <span className="eyebrow">Operator Access</span>
        <h1>Sign in before approving live orders.</h1>
        <p>
          Live execution, approvals, and broker account views are protected behind a signed operator
          session. Keep this account limited to trusted operators.
        </p>
      </section>
      <section className="card">
        {hasOperatorAuth() ? (
          <LoginForm nextPath={nextPath} />
        ) : (
          <p className="muted">
            Operator auth is not configured yet. Set <code>OPERATOR_PASSWORD</code> and{" "}
            <code>SESSION_SECRET</code> in <code>.env</code> to enable login.
          </p>
        )}
      </section>
    </main>
  );
}
