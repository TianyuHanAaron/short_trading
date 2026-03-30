"use client";

import { useState } from "react";

export function LogoutButton() {
  const [pending, setPending] = useState(false);

  async function handleLogout() {
    setPending(true);
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/";
  }

  return (
    <button className="button secondary" type="button" disabled={pending} onClick={handleLogout}>
      {pending ? "Signing out..." : "Sign out"}
    </button>
  );
}
