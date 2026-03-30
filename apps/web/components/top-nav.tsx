import Link from "next/link";
import { getOptionalOperatorSession } from "../lib/operator-auth";
import { LogoutButton } from "./logout-button";

export async function TopNav() {
  const session = await getOptionalOperatorSession();

  return (
    <header className="top-nav">
      <div className="brand">
        <Link href="/">shortTrading</Link>
        <span className="muted">Short discovery, broker-aware execution, and operator-safe live mode</span>
      </div>
      <div className="nav-rail">
        <nav className="nav-links" aria-label="Primary">
          <Link href="/">Runs</Link>
          <Link href="/screener">Screener</Link>
          <Link href="/approvals">Approvals</Link>
          <Link href="/observability">Observability</Link>
          <Link href="/settings">Settings</Link>
          <Link href="/account">Account</Link>
          <Link href="/positions">Positions</Link>
          <Link href="/orders">Orders</Link>
        </nav>
        {session ? (
          <div className="nav-session" aria-label="Operator session">
            <div className="session-copy">
              <span className="eyebrow">Operator session</span>
              <strong>{session.actorLabel}</strong>
            </div>
            <LogoutButton />
          </div>
        ) : (
          <Link className="button secondary nav-login" href="/login">
            Operator sign in
          </Link>
        )}
      </div>
    </header>
  );
}
